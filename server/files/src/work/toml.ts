/**
 * As much of TOML as lock files are written in: tables, lists of tables, strings, arrays, inline tables. Numbers,
 * dates and the like come out as they stand (`bare`), since nothing here needs them. Tables are maps, so that no name in a
 * file means anything to the program. Goes over the text once; what isn't TOML throws `NotToml`.
 */
export class NotToml extends Error {}

export type Table = Map<string, Value>
export type Value = string | { bare: string } | Value[] | Table

/** Own: a value in a value, and names in a name: no lock file goes near it. */
const DEPTH_MAX = 32
const KEY_PARTS_MAX = 16
const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\", e: "\x1b" }

/** `tick`: called for each thing read, to stop when time is up. */
export function readToml(text: string, tick: () => void = () => {}): Table {
  let i = 0
  const top: Table = new Map()
  let here = top
  const fail = (): never => {
    throw new NotToml()
  }
  /** Spaces; with `lines` line ends and comments too. */
  const skip = (lines: boolean): void => {
    for (;;) {
      const c = text[i]
      if (c === " " || c === "\t" || (lines && (c === "\n" || c === "\r"))) i++
      else if (lines && c === "#") {
        const n = text.indexOf("\n", i)
        i = n < 0 ? text.length : n
      } else return
    }
  }
  const lineEnd = (): void => {
    skip(false)
    if (text[i] === "#") {
      const n = text.indexOf("\n", i)
      i = n < 0 ? text.length : n
    }
    if (i < text.length && text[i] !== "\n" && !(text[i] === "\r" && text[i + 1] === "\n")) fail()
  }
  const string = (): string => {
    const q = text[i]!
    const long = text.startsWith(q.repeat(3), i)
    i += long ? 3 : 1
    if (long) {
      if (text[i] === "\r") i++
      if (text[i] === "\n") i++
    }
    const parts: string[] = []
    let from = i
    for (;;) {
      const c = text[i]
      if (c === undefined || (!long && c === "\n")) return fail()
      if (c === q && (!long || text.startsWith(q.repeat(3), i))) {
        parts.push(text.slice(from, i))
        i += long ? 3 : 1
        // Up to two more belong to what is said.
        for (let n = 0; long && n < 2 && text[i] === q; n++, i++) parts.push(q)
        return parts.join("")
      }
      if (c !== "\\" || q === "'") {
        i++
        continue
      }
      parts.push(text.slice(from, i))
      const e = text[i + 1] ?? ""
      const hex = e === "u" ? 4 : e === "U" ? 8 : 0
      if (hex > 0) {
        const n = text.slice(i + 2, i + 2 + hex)
        const code = parseInt(n, 16)
        if (n.length !== hex || !/^[0-9A-Fa-f]+$/.test(n) || code > 0x10ffff) return fail()
        parts.push(String.fromCodePoint(code))
        i += 2 + hex
      } else if (Object.hasOwn(ESCAPES, e)) {
        parts.push(ESCAPES[e]!)
        i += 2
      } else if (long && /\s/.test(e)) {
        i++
        while (/\s/.test(text[i] ?? "")) i++
      } else return fail()
      from = i
    }
  }
  const key = (): string[] => {
    const out: string[] = []
    for (;;) {
      skip(false)
      if (text[i] === '"' || text[i] === "'") out.push(string())
      else {
        const from = i
        while (/[A-Za-z0-9_-]/.test(text[i] ?? "")) i++
        if (i === from) fail()
        out.push(text.slice(from, i))
      }
      if (out.length > KEY_PARTS_MAX) fail()
      skip(false)
      if (text[i] !== ".") return out
      i++
    }
  }
  /** The table a name leads to, made on the way; of a list of tables its last one. */
  const down = (from: Table, parts: string[]): Table => {
    let t = from
    for (const p of parts) {
      let v = t.get(p)
      if (v === undefined) t.set(p, (v = new Map()))
      if (Array.isArray(v)) v = v.at(-1)
      if (!(v instanceof Map)) return fail()
      t = v
    }
    return t
  }
  const pair = (into: Table, depth: number): void => {
    const k = key()
    if (text[i] !== "=") fail()
    i++
    const at = down(into, k.slice(0, -1))
    if (at.has(k.at(-1)!)) fail()
    at.set(k.at(-1)!, value(depth))
  }
  const value = (depth: number): Value => {
    tick()
    if (depth > DEPTH_MAX) fail()
    skip(false)
    const c = text[i]
    if (c === '"' || c === "'") return string()
    if (c === "[") {
      const out: Value[] = []
      for (i++; ; i++) {
        skip(true)
        if (text[i] === "]") break
        out.push(value(depth + 1))
        skip(true)
        if (text[i] === "]") break
        if (text[i] !== ",") fail()
      }
      i++
      return out
    }
    if (c === "{") {
      const out: Table = new Map()
      for (i++; ; i++) {
        skip(true)
        if (text[i] === "}") break
        pair(out, depth + 1)
        skip(true)
        if (text[i] === "}") break
        if (text[i] !== ",") fail()
      }
      i++
      return out
    }
    const from = i
    while (/[A-Za-z0-9_+.:-]/.test(text[i] ?? "")) i++
    if (i === from) fail()
    return { bare: text.slice(from, i) }
  }

  if (text.startsWith("\ufeff")) i = 1
  for (;;) {
    skip(true)
    tick()
    if (i >= text.length) return top
    if (text[i] !== "[") {
      pair(here, 0)
      lineEnd()
      continue
    }
    const list = text[i + 1] === "["
    i += list ? 2 : 1
    const k = key()
    if (!text.startsWith(list ? "]]" : "]", i)) fail()
    i += list ? 2 : 1
    if (list) {
      const at = down(top, k.slice(0, -1))
      const had = at.get(k.at(-1)!)
      if (had !== undefined && !Array.isArray(had)) fail()
      here = new Map()
      if (had) (had as Value[]).push(here)
      else at.set(k.at(-1)!, [here])
    } else here = down(top, k)
    lineEnd()
  }
}
