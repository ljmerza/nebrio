/**
 * Holds the Kotlin readers and writers against the TypeScript ones, without a Kotlin compiler: which fields each message
 * and each named part has, whether a field may be left out, its kind, its smallest and largest, and its words.
 *
 * How: both sides are flattened to one set of lines for each named reader (`readProvider` here and there), such as
 * `name: text ..40` or `why? word a|b|c`. A reader that only one side has a name for is read as part of whoever uses it. The
 * Kotlin is read by its regular way of writing (`str("name", max = 40)`, `optObj("x") { … }`, `when (tag()) { "a" -> … }`);
 * a reader written in another way shows as a difference, never as silence.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { behind, shapeOf, type Reader } from "./ts/read.ts"

type Lines = Set<string>
interface Part { lines: Lines; refs: Set<string> }

// ---- Kotlin text

const kotlinFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? kotlinFiles(join(dir, e.name)) : e.name.endsWith(".kt") ? [join(dir, e.name)] : []))

/** Comments out, strings kept. */
function bare(text: string): string {
  let out = ""
  for (let i = 0; i < text.length; ) {
    if (text.startsWith("/*", i)) {
      let depth = 1
      i += 2
      while (depth && i < text.length) {
        if (text.startsWith("/*", i)) { depth++; i += 2 }
        else if (text.startsWith("*/", i)) { depth--; i += 2 }
        else i++
      }
    } else if (text.startsWith("//", i)) while (i < text.length && text[i] !== "\n") i++
    else if (text[i] === '"') {
      const from = i++
      while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1
      out += text.slice(from, ++i)
    } else if (text[i] === "'") {
      const m = /^'(\\u....|\\.|.)'/.exec(text.slice(i, i + 9))!
      out += "' '"
      i += m[0].length
    } else out += text[i++]
  }
  return out
}
/** From an opening bracket to just after the one that closes it. */
function closing(t: string, at: number): number {
  let depth = 0
  for (let i = at; i < t.length; i++) {
    if (t[i] === '"') { i++; while (t[i] !== '"') i += t[i] === "\\" ? 2 : 1; continue }
    if ("([{".includes(t[i])) depth++
    else if (")]}".includes(t[i]) && --depth === 0) return i + 1
  }
  throw new Error("a bracket isn't closed")
}

export interface Kotlin {
  text: string
  functions: Map<string, string>
  words: Map<string, string[]>
  limits: Map<string, number>
  files: Map<string, string>
}

export function readKotlin(root: string): Kotlin {
  const files = new Map(kotlinFiles(root).map((p) => [p.slice(root.length + 1), bare(readFileSync(p, "utf8"))]))
  const text = [...files.values()].join("\n")
  const functions = new Map<string, string>()
  for (const t of files.values())
    for (const m of t.matchAll(/^(?:internal |private )?(?:inline )?fun (?:<[^>]*> )?(?:Val|Obj)\.(\w+)\(([^)]*)\)[^=\n{]*(=|\{)/gm)) {
      let at = m.index! + m[0].length
      let end: number
      if (m[3] === "{") { at--; end = closing(t, at) }
      else {
        while (/\s/.test(t[at])) at++
        const brace = t.slice(at).search(/[({]/) + at
        const line = t.indexOf("\n", at)
        end = brace < line ? closing(t, brace) : line
        // `obj { … }` may follow a call's own brackets, as in `when (x) { … }`.
        while (/^[ .]*(\w+)?\s*\{/.test(t.slice(end, end + 40)) || /^\??\.\w+\(/.test(t.slice(end, end + 40))) end = closing(t, end + t.slice(end).search(/[({]/))
      }
      functions.set(m[1], t.slice(at, end))
    }
  // Enums with wire words, by name and by Outer.Inner.
  const enums = new Map<string, string[]>()
  for (const t of files.values())
    for (const m of t.matchAll(/enum class (\w+)\(val \w+: String\)\s*\{/g)) {
      const body = t.slice(m.index! + m[0].length - 1, closing(t, m.index! + m[0].length - 1))
      const words = [...body.split(";")[0].matchAll(/\b[A-Z]\w*\("([^"]*)"\)/g)].map((w) => w[1]).filter(Boolean)
      // The names it stands in.
      let outer = ""
      for (const o of t.matchAll(/(?:interface|class|object) (\w+)/g)) {
        if (o.index! >= m.index!) break
        let at = o.index! + o[0].length
        if (t[at] === "(") at = closing(t, at)
        const open = at + t.slice(at).search(/[{\n]/) // a body begins on the line where the head ends
        if (t[open] !== "{") continue
        if (open < m.index! && closing(t, open) > m.index!) outer += o[1] + "."
      }
      enums.set(outer + m[1], words)
    }
  const words = new Map<string, string[]>()
  for (const [f, t] of files) {
    if (!f.startsWith("wire/")) continue
    const inObject = /object (V\d?)\b/.exec(t)?.[1]
    for (const m of t.matchAll(/val (\w+) = (?:Known\(([^)]*)\)\.words|Words\(([\w.]+)\.entries|Words\(arrayOf\(([^)]*)\))/g)) {
      const name = inObject && t.indexOf("object " + inObject) < m.index! ? `${inObject}.${m[1]}` : m[1]
      if (m[2] !== undefined) words.set(name, [...m[2].matchAll(/"([^"]*)"/g)].map((w) => w[1]))
      else if (m[4] !== undefined) {
        const from = m[4].split(",")[0].trim().split(".").slice(0, -1) // the enum the listed words are of
        const body = new RegExp(`enum class ${from.at(-1)}\\(val \\w+: String\\)\\s*\\{([^}]*)\\}`, "g")
        const all = enums.get(from.join(".")) ?? [...enums].find(([n]) => n.endsWith("." + from.join(".")))?.[1] ?? []
        const listed = m[4].split(",").map((w) => w.trim().split(".").at(-1)!)
        for (const b of text.matchAll(body)) {
          const wire = listed.map((w) => new RegExp(`\\b${w}\\("([^"]*)"\\)`).exec(b[1])?.[1])
          if (wire.every((w) => w !== undefined && all.includes(w))) words.set(name, wire as string[])
        }
        if (!words.has(name)) throw new Error(`kotlin ${f}: the words of ${name} aren't found`)
      } else {
        const e = enums.get(m[3]) ?? [...enums].find(([k]) => k.endsWith("." + m[3]))?.[1]
        if (!e) throw new Error(`kotlin ${f}: no enum with wire words named ${m[3]}`)
        words.set(name, e)
      }
    }
  }
  const limits = new Map([...text.matchAll(/const val ([A-Z_]+)(?:: \w+)? = ([\d_]+)\b/g)].map((m) => [m[1], Number(m[2].replaceAll("_", ""))]))
  return { text, functions, words, limits, files }
}

const span = (min?: number, max?: number) => (min || max !== undefined ? ` ${min || ""}..${max ?? ""}` : "")

/** Splits a call's arguments at its own commas. */
function args(inside: string): string[] {
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < inside.length; i++) {
    if (inside[i] === '"') { i++; while (inside[i] !== '"') i += inside[i] === "\\" ? 2 : 1; continue }
    if ("([{".includes(inside[i])) depth++
    else if (")]}".includes(inside[i])) depth--
    else if (inside[i] === "," && !depth) { out.push(inside.slice(from, i).trim()); from = i + 1 }
  }
  out.push(inside.slice(from).trim())
  return out.filter(Boolean)
}

/** Lines of one piece of Kotlin reader code. `named`: readers both sides know. */
function kotlinPart(k: Kotlin, code: string, named: Set<string>, seen: string[] = []): Part {
  const part: Part = { lines: new Set(), refs: new Set() }
  const take = (p: Part) => { p.lines.forEach((l) => part.lines.add(l)); p.refs.forEach((r) => part.refs.add(r)) }
  const number = (s: string | undefined): number | undefined => {
    if (s === undefined) return undefined
    const limit = /^Limits\.(\w+)$/.exec(s)?.[1]
    const n = limit ? k.limits.get(limit) : Number(s.replaceAll("_", "").replace(/L$/, ""))
    if (n === undefined || Number.isNaN(n)) throw new Error(`a limit that isn't a number: ${s}`)
    return n
  }
  const bounds = (a: string[], order: string[]) => {
    const got: Record<string, number | undefined> = {}
    a.forEach((x, i) => { const m = /^(\w+) = (.*)$/s.exec(x); if (m) got[m[1]] = number(m[2]); else got[order[i]] = number(x) })
    return got
  }
  const wordsOf = (s: string): string => {
    const known = /^Known\((.*)\)\.words$/s.exec(s)
    const w = known ? [...known[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]) : k.words.get(s)
    if (!w) throw new Error(`words that aren't there: ${s}`)
    return [...w].sort().join("|")
  }
  /** What comes after a value was taken out: `.readX()`, `.str(max = 3)`, `{ … }` of a list. */
  const what = (rest: string): string => {
    rest = rest.replace(/^\s*val \w+ = /, "")
    const m = /^\s*\??\.?\s*(\w+)\s*(\(|\{)/.exec(rest)
    if (!m) return "anything"
    const open = m[0].length - 1
    const inside = m[2] === "(" ? rest.slice(open + 1, closing(rest, open) - 1) : ""
    const a = args(inside)
    const block = () => { const b = m[2] === "{" ? open : rest.indexOf("{", closing(rest, open)); return rest.slice(b + 1, closing(rest, b) - 1).trim() }
    switch (m[1]) {
      case "str": { const b = bounds(a, ["max", "min"]); return "text" + span(b.min, b.max) }
      case "long": case "int": { const b = bounds(a, ["min", "max"]); return "whole" + span(b.min === undefined ? undefined : b.min, b.max) + (b.min === undefined ? " any" : "") }
      case "bool": return "yes_no"
      case "word": case "enumWord": return "word " + wordsOf(a[0])
      case "jsonText": return "anything"
      case "list": case "units": {
        const max = a.find((x) => !x.startsWith("fallback"))
        const b = block()
        return `${m[1] === "units" ? "each" : "list"}${span(undefined, number(max))} of ${what(b)}`
      }
      case "obj": { take(kotlinPart(k, block(), named, seen)); return "object" }
      default: return reader(m[1], a)
    }
  }
  const reader = (name: string, a: string[] = []): string => {
    if (/^[A-Z]/.test(name)) return what(a[0]) // a value class around one value: `SessionId(str(max = 128))`
    if (named.has(name)) { part.refs.add(name); return name }
    if (name === "readActivityMap") { part.refs.add("readSessionActivity"); return "map of readSessionActivity" } // written by hand: each entry stands for itself
    const f = k.functions.get(name)
    if (!f) throw new Error(`a reader that isn't there: ${name}`)
    if (/^\s*units\(/.test(f)) return what(f.trim().replace(/\bmax\b(?! =)/, a[0] ?? "1"))
    if (seen.includes(name)) return "object"
    seen.push(name)
    if (/^\s*(list|str|int)\((?!")/.test(f)) return what(f.trim())
    take(kotlinPart(k, f, named, seen))
    return "object"
  }
  const calls = /(?<![\w.])(?:([A-Za-z]\w*)|(\w+))\(/g
  let i = 0
  while (i < code.length) {
    if (code[i] === '"') {
      // A tag's branch: "word" -> …  (also "a", "b" -> …)
      const end = (() => { let j = i + 1; while (code[j] !== '"') j += code[j] === "\\" ? 2 : 1; return j + 1 })()
      if (/^\s*(?:->|,\s*"[^"]*"\s*->)/.test(code.slice(end, end + 80))) part.lines.add(`= ${code.slice(i + 1, end - 1)}`)
      i = end
      continue
    }
    const at = code.slice(i)
    const only = /^tag\(\) != "([^"]*)"/.exec(at)
    if (only) part.lines.add(`= ${only[1]}`)
    const m = /^(\w+)\s*(?:<[^<>()]*>)?\(\s*("([^"]*)"|)/.exec(at)
    if (!m || /[\w]/.test(code[i - 1] ?? "")) { i++; continue }
    const open = i + at.indexOf("(")
    const end = closing(code, open)
    const a = args(code.slice(open + 1, end - 1).replace(/^name(?=, )/, m[3] ? `"${m[3]}"` : "name"))
    const field = m[3]
    const optional = /^(opt|nullable)/.test(m[1])
    const put = (kind: string, opt = false) => part.lines.add(`${field}${opt ? "?" : ""}: ${kind}`)
    const rest = code.slice(end)
    const own = field !== undefined && m[2] !== ""
    if (own && /^(str|optStr)$/.test(m[1])) { const b = bounds(a.slice(1), ["max", "min"]); put("text" + span(b.min, b.max), optional) }
    else if (own && /^(long|optLong|int|optInt)$/.test(m[1])) { const b = bounds(a.slice(1), ["min", "max"]); put("whole" + span(b.min, b.max) + (b.min === undefined ? " any" : ""), optional) }
    else if (own && /^(at|optAt)$/.test(m[1])) put("whole", optional)
    else if (own && /^(bool|optBool)$/.test(m[1])) put("yes_no", optional)
    else if (own && /^(word|optWord|enumWord|optEnumWord)$/.test(m[1])) put("word " + wordsOf(a[1]), optional)
    else if (own && /^(lit|litTrue|litInt)$/.test(m[1])) part.lines.add(`${field}: exactly`)
    else if (own && /^(flag)$/.test(m[1])) part.lines.add(`${field}: yes_no`)
    else if (own && m[1] === "tag") part.lines.add(`${field}: tag`)
    else if (own && m[1] === "unknownKind") { /* the tag's name again */ }
    else if (own && /^(obj|optObj)$/.test(m[1])) { put("object", optional) /* its fields follow and are read as they come */ }
    else if (own && m[1] === "list") { const b = rest.slice(rest.indexOf("{") + 1, closing(rest, rest.indexOf("{")) - 1).trim(); put(`list${span(undefined, number(a[1]))} of ${what(b)}`) ; i = end + closing(rest, rest.indexOf("{")); continue }
    else if (own && /^(req|opt|nullable|optNullable)$/.test(m[1])) {
      // `opt("x")?.readX()`, `(optNullable("x") as? Val)?.readX()`, `nullable("x")?.long(0)`
      const after = rest.replace(/^ as\? Val\)/, "")
      const kind = what(after)
      part.lines.add(`${field}${m[1] === "opt" || m[1] === "optNullable" ? "?" : ""}: ${/ullable/.test(m[1]) ? "or none, " : ""}${kind}`)
      const used = /^\s*\??\.?\s*(list|units|obj)\s*(\(|\{)/.exec(after)
      if (used) { // its block has been read: go past it
        let past = end + (rest.length - after.length) + used[0].length - 1
        past = closing(code, past)
        if (used[2] === "(") past = closing(code, code.indexOf("{", past))
        i = past
        continue
      }
      const call = /^\s*\??\.\w+\(/.exec(after)
      i = call ? closing(code, end + (rest.length - after.length) + call[0].length - 1) : end
      continue
    } else if (m[1] === "tag" && !a.length) part.lines.add("kind: tag")
    else if (m[1] === "optFrom" && field) part.lines.add(`${field}?: or none, text`)
    else if (m[1] === "optChoice" && field) part.lines.add(`${field}?: or none, text${span(undefined, number(a[1]))}`)
    else if (m[1] === "pairs" && field) part.lines.add(`${field}: list${span(undefined, number(a[1]))} of object`)
    else if (m[1] === "day" && field) part.lines.add(`${field}: text 10..10`)
    else if (m[1] === "time" && !a.length) part.lines.add("time: text 5..5")
    else if (k.functions.has(m[1]) && /^(read\w+|[a-z]\w*)$/.test(m[1]) && !/^(obj|list|units|str|int|long|bool|word|enumWord|opt|req|nullable|at|flag|tag|has|finish|ignoreRest|jsonText|fail)$/.test(m[1])) { const got = reader(m[1], a); if (got !== "object" && named.has(got)) part.lines.add(`… ${got}`) }
    i = own ? end : open + 1
  }
  return part
}

// ---- TypeScript shapes

function tsKind(r: Reader<unknown>, named: Map<Reader<unknown>, string>, part: Part, top = false): string {
  for (let next: Reader<unknown> | undefined = r; next && !named.has(r); next = behind(next)) if (named.has(next)) r = next
  const name = named.get(r)
  if (name && !top) { part.refs.add(name); return name }
  const s = shapeOf(r)
  if (!s) throw new Error("a reader without a shape")
  switch (s.is) {
    case "text": return "text" + span(s.min, s.max)
    case "whole": return "whole" + span(s.min, s.max) + (s.min === undefined ? " any" : "")
    case "number": return "number"
    case "yes_no": return "yes_no"
    case "anything": return "anything"
    case "exactly": return "exactly"
    case "word": return "word " + [...s.words].sort().join("|")
    case "map": return "map of " + tsKind(s.item, named, part)
    case "list": return `${s.each ? "each" : "list"}${span(undefined, s.max)} of ${tsKind(s.item, named, part)}`
    case "or_null": return "or none, " + tsKind(s.inner, named, part)
    case "object":
      for (const [k, v] of Object.entries(s.req)) part.lines.add(`${k}: ${tsKind(v, named, part)}`)
      for (const [k, v] of Object.entries(s.opt)) part.lines.add(`${k}?: ${tsKind(v, named, part).replace(/^exactly$/, "yes_no")}`)
      return "object"
    case "union":
      for (const [k, v] of Object.entries(s.variants)) {
        const inner: Part = { lines: new Set(), refs: part.refs }
        const variant = tsKind(v, named, inner)
        if (variant !== "object") part.lines.add(`… ${variant}`)
        inner.lines.delete(`${s.tag}: exactly`)
        inner.lines.forEach((l) => part.lines.add(l))
        part.lines.add(`= ${k}`)
      }
      part.lines.add(`${s.tag}: tag`)
      return "object"
    case "flag":
      for (const v of [s.yes, s.no]) {
        const inner: Part = { lines: new Set(), refs: part.refs }
        tsKind(v, named, inner)
        inner.lines.delete(`${s.field}: exactly`)
        inner.lines.forEach((l) => part.lines.add(l))
      }
      part.lines.add(`${s.field}: yes_no`)
      return "object"
  }
  throw new Error("a shape this check doesn't know")
}

/** What differs between the two sides for each message and each named part, one line each. */
export function compareKotlin(root: string, registry: Record<string, any>, modules: Record<string, any>): { differences: string[]; compared: number } {
  const differences: string[] = []
  const k = readKotlin(root)
  // Readers that both sides have a name for. An object only: a name for a plain text says nothing.
  const named = new Map<Reader<unknown>, string>()
  for (const [n, v] of Object.entries(modules)) if (/^read[A-Z]/.test(n) && typeof v === "function" && k.functions.has(n) && ["object", "union", "flag"].includes(shapeOf(v)?.is ?? "")) named.set(v, n)
  const names = new Set(named.values())
  let compared = 0
  const hold = (what: string, mine: () => Part, theirs: () => Part) => {
    compared++
    let a: Part, b: Part
    try { a = mine(); b = theirs() } catch (e) { differences.push(`${what}: ${(e as Error).message}`); return }
    for (const l of a.lines) if (!b.lines.has(l)) differences.push(`${what}: ts has \`${l}\`, kotlin doesn't`)
    for (const l of b.lines) if (!a.lines.has(l)) differences.push(`${what}: kotlin has \`${l}\`, ts doesn't`)
  }
  const ts = (r: Reader<unknown>, drop: RegExp = /^$/): Part => {
    const p: Part = { lines: new Set(), refs: new Set() }
    const kind = tsKind(r, named, p)
    if (kind !== "object") p.lines.add(`… ${kind}`)
    for (const l of [...p.lines]) if (drop.test(l)) p.lines.delete(l)
    return p
  }
  for (const [r, n] of named) hold(n, () => { const p: Part = { lines: new Set(), refs: new Set() }; tsKind(r, named, p, true); return p }, () => kotlinPart(k, k.functions.get(n)!, names, [n]))

  // Events, requests and frames: the branch of their `type` in the Kotlin dispatchers.
  const branch = (fn: string, type: string): string | undefined => {
    const t = k.functions.get(fn) ?? ""
    const m = new RegExp(`"${type.replaceAll(".", "\\.")}" -> `).exec(t)
    if (!m) return undefined
    const from = m.index + m[0].length
    if (t[from] === "{") return t.slice(from, closing(t, from))
    let end = from + t.slice(from).search(/[({]/)
    end = closing(t, end)
    while (/^\s*\{|^\??\.\w+\(/.test(t.slice(end))) end = closing(t, end + t.slice(end).search(/[({]/))
    return t.slice(from, end)
  }
  const code = (part: Part, drop: RegExp): Part => { for (const l of [...part.lines]) if (drop.test(l)) part.lines.delete(l); return part }
  const frame = /^(type|seq|requestId|confirmed)\??: /
  // Writers: `JsonOut` helpers, and the bodies in which each request has its branch.
  const helpers = new Map<string, string>()
  const writers: string[] = []
  for (const t of k.files.values()) for (const m of t.matchAll(/fun (?:JsonOut\.)?(\w+)\([^\n]*?\)(?:: String)? *(?:= *(?:obj|objField|arrField|write|JsonOut)|\{)/g)) {
    if (!/fun JsonOut\.|fun writeRequest/.test(m[0])) continue
    const body = t.slice(m.index! + m[0].length - 1, closing(t, t.indexOf("{", m.index!)))
    const head = /objField\("(\w+)"\)/.exec(t.slice(m.index!, t.indexOf("{", m.index!)))?.[1] ?? /arrField\("(\w+)"\)/.exec(t.slice(m.index!, t.indexOf("{", m.index!)))?.[1]
    helpers.set(m[1], (head ? `objField("${head}") ` : "") + body)
    if (/^writeRequest\d?$/.test(m[1])) writers.push(body)
  }
  const written = (code: string, into: Set<string>, seen: Set<string>) => {
    for (const m of code.matchAll(/\b(\w+)\((?:"(\w+)")?/g)) {
      if (m[2] && /^(str|opt|num|bool|nul|chars|rawJson|objField|arrField|strings|key0|attachments|attachmentList|conversation|choice|pairs)$/.test(m[1])) into.add(m[2])
      const h = helpers.get(m[1])
      if (h && !seen.has(m[1]) && !/^(obj|arr|item)$/.test(m[1])) { seen.add(m[1]); written(h, into, seen) }
    }
  }
  const fieldNames = (r: Reader<unknown>, seen: Set<Reader<unknown>>): string[] => {
    if (seen.has(r)) return []
    seen.add(r)
    const s = shapeOf(r)!
    switch (s.is) {
      case "object": return [...Object.entries(s.req), ...Object.entries(s.opt)].flatMap(([n, v]) => [n, ...fieldNames(v, seen)])
      case "union": return [s.tag, ...Object.values(s.variants).flatMap((v) => fieldNames(v, seen))]
      case "flag": return [...fieldNames(s.yes, seen), ...fieldNames(s.no, seen)]
      case "list": case "map": return fieldNames(s.item, seen)
      case "or_null": return fieldNames(s.inner, seen)
      default: return []
    }
  }
  for (const [type, e] of Object.entries(registry)) {
    if (e.kind === "event") {
      const b = branch("readEventBody", type) ?? branch("readEventBody2", type) ?? branch("readEventBody3", type)
      if (!b) differences.push(`${type}: no event of this name in kotlin`)
      else hold(type, () => ts(e.read, frame), () => code(kotlinPart(k, b, names), frame))
    } else if (e.kind === "request") {
      const b = branch("readRequest", type) ?? branch("readRequest2", type) ?? branch("readRequest3", type)
      if (!b) { differences.push(`${type}: no request of this name in kotlin`); continue }
      const local = (t: string) => t // helpers inside `readRequest3` are plain fields, written out here
        .replace(/\bsid\(\)/g, 'str("sessionId", max = 128)').replace(/\baccount\(\)/g, 'str("accountId", min = 1, max = 64)')
        .replace(/\battempt\(\)/g, 'str("attemptId", min = 1, max = 64)').replace(/\bdigest\(\)/g, 'str("digest", min = 64, max = 64)')
        .replace(/\bagent\(\)/g, 'enumWord("agent", V.agent)').replace(/\bproviderKind\(\)/g, 'enumWord("kind", V.checkKind)')
      hold(`${type} (asked)`, () => ts(e.request, frame), () => code(kotlinPart(k, local(b), names), frame))
      // What is written: every field's name, however deep, and no other.
      hold(`${type} (written)`, () => {
        const p: Part = { lines: new Set(), refs: new Set() }
        for (const n of fieldNames(e.request, new Set())) if (!/^(type|requestId|confirmed)$/.test(n)) p.lines.add(n)
        return p
      }, () => {
        const c = new RegExp(`data class (\\w+)\\((?:(?!data class)[\\s\\S])*?override val type = "${type.replaceAll(".", "\\.")}"`).exec(k.text)?.[1]
        const p: Part = { lines: new Set(), refs: new Set() }
        for (const w of writers) {
          const m = new RegExp(`\\bis (?:\\w+, is )*${c}\\b[^\\n>]*-> `).exec(w)
          if (!m) continue
          const from = m.index + m[0].length
          const line = w.indexOf("\n", from)
          const brace = from + w.slice(from).search(/\{|\n/)
          const end = w[brace] === "{" && brace < line ? closing(w, brace) : line
          written(w.slice(from, Math.max(end, line)), p.lines, new Set())
          return p
        }
        throw new Error("nothing writes it")
      })
      // The answer: `is TheClass, is Another -> …`
      const cls = new RegExp(`data class (\\w+)\\((?:(?!data class)[\\s\\S])*?override val type = "${type.replaceAll(".", "\\.")}"`).exec(k.text)?.[1]
      const all = [...k.text.matchAll(/(?:private |internal )?fun resultOf\d?\([^{]*\{/g)].map((m) => k.text.slice(m.index!, closing(k.text, m.index! + m[0].length - 1)))
      let found: string | undefined
      for (const t of all) {
        const m = cls && new RegExp(`\\bis ${cls}\\b[^\\n]*? -> `).exec(t)
        if (!m) continue
        const from = m.index + m[0].length
        let end = from + t.slice(from).search(/[({]/)
        end = closing(t, end)
        while (/^\s*\{/.test(t.slice(end))) end = closing(t, end + t.slice(end).search(/\{/))
        found = t.slice(from, end)
      }
      if (!found) { differences.push(`${type}: no answer of it is read in kotlin`); continue }
      const answer = shapeOf(e.answer) as any
      const f = found.replace(/^v\.changeTaken\(\)/, 'v.obj { enumWord("turnUnderway", runningTurnWords) }').replace(/^v\./, "")
      hold(`${type} (answered)`, () => ts(answer.opt.ok), () => {
        const p: Part = { lines: new Set(), refs: new Set() }
        const m = /^(\w+)\(\)$/.exec(f.trim())
        if (m && names.has(m[1])) { p.lines.add(`… ${m[1]}`); return p }
        return m ? kotlinPart(k, k.functions.get(m[1]) ?? "", names) : kotlinPart(k, f, names)
      })
    }
  }
  // A list of words that have a type in Kotlin is read as that type, or the build fails where nothing here compiles.
  const typed = new Set([...k.text.matchAll(/\bval (\w+) = Words\(/g)].map((m) => m[1]))
  for (const m of k.text.matchAll(/\blist\([^)]*\) \{ word\(V[23]?\.(\w+)\) \}/g)) if (typed.has(m[1])) differences.push(`a list of \`${m[1]}\` is read as text; \`enumWord\` gives the type`)
  return { differences, compared }
}
