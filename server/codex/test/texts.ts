/**
 * Stand-ins for the one editor of JSON with comments and the one of TOML, small but honest: they read a text whole, and an edit touches nothing beside
 * itself. Each edit is made on the text the one before it left; what is given back is the one piece in which the two texts differ.
 */
import type { Edit, Path, Span, TextEditor, TextEditors } from "../src/ports.ts"
import { readToml } from "./toml.ts"

function spansOf(edit: (text: string, e: Edit) => string): TextEditor["spans"] {
  return (text, edits) => {
    const to = edits.reduce(edit, text)
    if (to === text) return []
    let a = 0
    while (a < text.length && a < to.length && text[a] === to[a]) a++
    let b = 0
    while (b < text.length - a && b < to.length - a && text[text.length - 1 - b] === to[to.length - 1 - b]) b++
    return [{ from: a, to: text.length - b, put: to.slice(a, to.length - b) }] satisfies Span[]
  }
}

// ---- JSON with comments

interface Node {
  from: number
  to: number
  value?: unknown
  members?: { key: string; from: number; node: Node }[]
  items?: Node[]
}

function parse(s: string): Node {
  let i = 0
  const fail = (): never => {
    throw new Error("json_broken")
  }
  const blank = (): void => {
    const m = /(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y
    m.lastIndex = i
    i += m.exec(s)![0].length
  }
  const word = (): string => {
    const m = /"(?:[^"\\\u0000-\u001f]|\\.)*"/y
    m.lastIndex = i
    const w = m.exec(s)?.[0] ?? fail()
    i += w.length
    return JSON.parse(w) as string
  }
  const value = (): Node => {
    blank()
    const from = i
    if (s[i] === "{") {
      i++
      const members: Node["members"] = []
      for (blank(); s[i] !== "}"; blank()) {
        const at = i
        const key = word()
        blank()
        if (s[i++] !== ":" || members.some((m) => m.key === key)) fail()
        members.push({ key, from: at, node: value() })
        blank()
        if (s[i] === ",") i++
        else if (s[i] !== "}") fail()
      }
      return { from, to: ++i, members }
    }
    if (s[i] === "[") {
      i++
      const items: Node[] = []
      for (blank(); s[i] !== "]"; blank()) {
        items.push(value())
        blank()
        if (s[i] === ",") i++
        else if (s[i] !== "]") fail()
      }
      return { from, to: ++i, items }
    }
    if (s[i] === '"') return { value: word(), from, to: i }
    const m = /true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y
    m.lastIndex = i
    const w = m.exec(s)?.[0] ?? fail()
    i += w.length
    return { from, to: i, value: JSON.parse(w) }
  }
  const root = value()
  blank()
  return i === s.length ? root : fail()
}

const means = (n: Node): unknown => (n.members ? Object.fromEntries(n.members.map((m) => [m.key, means(m.node)])) : n.items ? n.items.map(means) : n.value)
const nested = (path: Path, value: unknown): unknown => path.reduceRight<unknown>((v, k) => (typeof k === "number" ? [v] : { [k]: v }), value)

function editJson(text: string, e: Edit): string {
  if (!text.trim()) return e.value === undefined ? text : `${JSON.stringify(nested(e.path, e.value), null, 2)}\n`
  let n = parse(text)
  for (const [i, k] of e.path.entries()) {
    const all: { from: number; node: Node }[] = n.members ?? n.items!.map((node) => ({ from: node.from, node }))
    const at = n.members ? n.members.findIndex((m) => m.key === k) : (k as number) < all.length ? (k as number) : -1
    const rest = e.path.slice(i + 1)
    if (at < 0) {
      if (e.value === undefined) return text
      const lines = /\n[ \t]*/g
      const before = all.length ? text.slice(n.from, all[0]!.from).match(lines)?.at(-1) : undefined
      const put = (n.members ? `${JSON.stringify(k)}: ` : "") + JSON.stringify(nested(rest, e.value))
      if (all.length) return text.slice(0, all.at(-1)!.node.to) + (before ? `,${before}` : ", ") + put + text.slice(all.at(-1)!.node.to)
      return text.slice(0, n.from + 1) + put + text.slice(n.to - 1)
    }
    if (rest.length > 0) {
      n = all[at]!.node
      continue
    }
    if (e.value !== undefined) return text.slice(0, all[at]!.node.from) + JSON.stringify(e.value) + text.slice(all[at]!.node.to)
    if (at + 1 < all.length) return text.slice(0, all[at]!.from) + text.slice(all[at + 1]!.from)
    return text.slice(0, at > 0 ? all[at - 1]!.node.to : all[at]!.from) + text.slice(all[at]!.node.to)
  }
  throw new Error("no place")
}

export const json: TextEditor = {
  read(text) {
    if (!text.trim()) return {}
    const v = means(parse(text))
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("json_broken")
    return v as Record<string, unknown>
  },
  spans: spansOf(editJson),
}

// ---- TOML

interface Said {
  from: number
  /** Behind its line's end. */
  to: number
  path: Path
  header?: boolean
  value?: { from: number; to: number }
}
const ok = (s: string): boolean => {
  try {
    readToml(s)
    return true
  } catch {
    return false
  }
}
const keysOf = (t: unknown): string[] => {
  const k = Object.keys(t as object)
  const v = k.length === 1 ? (t as Record<string, unknown>)[k[0]!] : undefined
  return typeof v === "object" && v !== null && !Array.isArray(v) ? [k[0]!, ...keysOf(v)] : k
}

function said(text: string): Said[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const out: Said[] = []
  let at = 0
  let table: Path = []
  for (let i = 0; i < lines.length; i++) {
    const from = at
    let whole = lines[i]!
    at += whole.length
    if (/^\s*(?:#|$)/.test(whole)) continue
    if (/^\s*\[/.test(whole)) {
      table = keysOf(readToml(whole))
      out.push({ from, to: at, path: table, header: true })
      continue
    }
    while (!ok(whole)) {
      whole += lines[++i]
      at += lines[i]!.length
    }
    const eq = /^\s*(?:(?:"[^"]*"|'[^']*'|[\w-]+)\s*\.?\s*)+=\s*/.exec(whole)![0]
    const keys = keysOf(readToml(`${eq}0`))
    let end = whole.trimEnd().length
    for (let j = whole.indexOf("#", eq.length); j >= 0; j = whole.indexOf("#", j + 1)) if (ok(whole.slice(0, j))) {
      end = whole.slice(0, j).trimEnd().length
      break
    }
    out.push({ from, to: at, path: [...table, ...keys], value: { from: from + eq.length, to: from + end } })
  }
  return out
}

const tomlKey = (k: string | number): string => (/^[\w-]+$/.test(String(k)) ? String(k) : JSON.stringify(k))
function tomlValue(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(tomlValue).join(", ")}]`
  if (typeof v === "object" && v !== null) return `{ ${Object.entries(v).map(([k, x]) => `${tomlKey(k)} = ${tomlValue(x)}`).join(", ")} }`
  return typeof v === "string" ? JSON.stringify(v) : String(v)
}
const under = (p: Path, above: Path): boolean => above.every((k, i) => p[i] === k)

function editToml(text: string, e: Edit): string {
  const all = said(text)
  if (e.value === undefined) {
    let out = text
    for (const s of all.filter((s) => under(s.path, e.path)).reverse()) out = out.slice(0, s.from) + out.slice(s.to)
    return out
  }
  const whole = all.find((s) => s.value && under(e.path, s.path))
  if (whole) {
    const now = readToml(`v = ${text.slice(whole.value!.from, whole.value!.to)}`)
    let to: unknown = e.value
    const rest = e.path.slice(whole.path.length)
    if (rest.length) {
      let t = now.v as Record<string | number, unknown>
      for (const k of rest.slice(0, -1)) t = t[k] as typeof t
      t[rest.at(-1)!] = e.value
      to = now.v
    }
    return text.slice(0, whole.value!.from) + tomlValue(to) + text.slice(whole.value!.to)
  }
  const end = text === "" || text.endsWith("\n") ? "" : "\n"
  const heads = all.filter((s) => s.header && s.path.length < e.path.length && under(e.path, s.path)).sort((a, b) => b.path.length - a.path.length)
  if (typeof e.value === "object" && e.value !== null && !Array.isArray(e.value))
    return `${text}${end}\n[${e.path.map(tomlKey).join(".")}]\n${Object.entries(e.value).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}\n`).join("")}`
  const head = heads[0]
  const line = (from: number): string => `${e.path.slice(from).map(tomlKey).join(".")} = ${tomlValue(e.value)}\n`
  const next = head ? all.find((s) => s.header && s.from > head.from) : all.find((s) => s.header)
  const last = all.filter((s) => s.from < (next?.from ?? Infinity)).at(-1)
  const at = last ? last.to : 0
  const put = at > 0 && !text.slice(0, at).endsWith("\n") ? "\n" : ""
  return text.slice(0, at) + put + line(head?.path.length ?? 0) + text.slice(at)
}

/** Without the reader's bare tables: what is given out is compared with ordinary ones. */
const ordinary = (v: unknown): unknown => (Array.isArray(v) ? v.map(ordinary) : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ordinary(x)])) : v)
export const toml: TextEditor = { read: (text) => ordinary(readToml(text)) as Record<string, unknown>, spans: spansOf(editToml) }

export const TEXTS: TextEditors = { json, toml }
