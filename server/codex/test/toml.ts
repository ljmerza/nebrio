/**
 * A stand-in for the reader of TOML that this part is handed. The real one lies in `upkeep`, which is built beside this part, so nothing here may use it;
 * joined to it, this part is tried in `program`. It reads all of TOML 1.0 that a `config.toml` has, whole or not at all, or a test could take a file for
 * good that the real one refuses.
 */
export class TomlBroken extends Error {}
type Table = Record<string, unknown>

/** Without a prototype: a key named `__proto__` or `constructor` is only a key. */
const table = (): Table => Object.create(null) as Table
const isTable = (v: unknown): v is Table => typeof v === "object" && v !== null && !Array.isArray(v)
const broken = (): never => {
  throw new TomlBroken()
}

const GAP = /[ \t]*/y
const REST = /[ \t]*(?:#[^\n]*)?(?:\n|$)/y
const BETWEEN = /(?:[ \t\n]|#[^\n]*)*/y
const BARE = /[\w-]+/y
const LITERAL = /'[^'\n]*'/y
const BASIC = /"(?:[^"\\\n]|\\[^\n])*"/y
/** Up to two quotes may stand before the three that end it. */
const LITERALS = /'''(?:'{0,2}[^'])*'{3,5}/y
const BASICS = /"""(?:"{0,2}(?:[^"\\]|\\[\s\S]))*"{3,5}/y
const NUMBER = /(?:0x[\da-fA-F](?:_?[\da-fA-F])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*|[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?)(?=[\s,\]}#]|$)/y
/** Kept as the text it is. */
const DATE = /(?:\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d:\d\d(?:\.\d+)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d:\d\d(?:\.\d+)?)(?=[\s,\]}#]|$)/y
const WORDS: Readonly<Record<string, unknown>> = { false: false, inf: Infinity, nan: NaN, true: true, "+inf": Infinity, "-inf": -Infinity }
const WORD = /[+-]?[a-z]+(?=[\s,\]}#]|$)/y
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" }

const unescaped = (s: string): string =>
  s.replace(/\\(?:u([\da-fA-F]{4})|U([\da-fA-F]{8})|([\s\S]))/g, (_all, four?: string, eight?: string, one?: string) => (one === undefined ? String.fromCodePoint(parseInt(four ?? eight!, 16)) : (ESCAPES[one] ?? broken())))

export function readToml(text: string): Table {
  const s = text.replaceAll("\r\n", "\n")
  let i = 0
  const take = (what: RegExp): string | undefined => {
    what.lastIndex = i
    const m = what.exec(s)?.[0]
    i += m?.length ?? 0
    return m
  }
  const sign = (c: string): boolean => s.startsWith(c, i) && (i += c.length) > 0

  const root = table()
  /** How a table came to be, as nobody may add to it in another way later; one only passed through has no entry. */
  const made = new Map<unknown, "dots" | "header" | "whole">()

  const string = (): string | undefined => {
    const lines = take(LITERALS) ?? take(BASICS)
    if (lines !== undefined) {
      const inside = lines.slice(3, -3).replace(/^\n/, "")
      return lines[0] === "'" ? inside : unescaped(inside.replace(/\\[ \t]*\n\s*/g, ""))
    }
    const line = take(LITERAL)
    return line !== undefined ? line.slice(1, -1) : ((q) => q && unescaped(q.slice(1, -1)))(take(BASIC))
  }
  const key = (): string[] => {
    const path: string[] = []
    do {
      take(GAP)
      path.push(take(BARE) ?? string() ?? broken())
      take(GAP)
    } while (sign("."))
    return path
  }
  const pair = (into: Table): void => {
    const path = key()
    if (!sign("=")) broken()
    let at = into
    for (const k of path.slice(0, -1)) {
      if (at[k] === undefined) made.set((at[k] = table()), "dots")
      if (made.get(at[k]) !== "dots") broken()
      at = at[k] as Table
    }
    take(GAP)
    if (at[path.at(-1)!] !== undefined) broken()
    at[path.at(-1)!] = value()
  }
  const value = (): unknown => {
    if (sign("[")) {
      const list: unknown[] = []
      made.set(list, "whole")
      for (take(BETWEEN); !sign("]"); take(BETWEEN)) {
        list.push(value())
        take(BETWEEN)
        if (!sign(",") && s[i] !== "]") broken()
      }
      return list
    }
    if (sign("{")) {
      const t = table()
      take(GAP)
      if (!sign("}")) {
        do pair(t)
        while ((take(GAP), sign(",")))
        if (!sign("}")) broken()
      }
      const shut = (x: unknown): void => {
        made.set(x, "whole")
        if (isTable(x)) Object.values(x).forEach(shut)
      }
      shut(t)
      return t
    }
    const said = string() ?? take(DATE)
    if (said !== undefined) return said
    const number = take(NUMBER)
    if (number !== undefined) return Number(number.replaceAll("_", ""))
    const word = take(WORD) ?? ""
    return Object.hasOwn(WORDS, word) ? WORDS[word] : broken()
  }
  /** The table that a header opens. */
  const header = (): Table => {
    const many = sign("[")
    const path = key()
    if (!sign(many ? "]]" : "]")) broken()
    let at = root
    for (const k of path.slice(0, -1)) {
      const next = (at[k] ??= table())
      if (made.get(next) === "whole") broken()
      at = (Array.isArray(next) ? next.at(-1) : isTable(next) ? next : broken()) as Table
    }
    const last = path.at(-1)!
    if (many) {
      const list = (at[last] ??= [])
      if (!Array.isArray(list) || made.has(list)) return broken()
      list.push(table())
      return list.at(-1) as Table
    }
    const t = (at[last] ??= table())
    if (!isTable(t) || made.has(t)) return broken()
    made.set(t, "header")
    return t
  }

  let at = root
  for (take(BETWEEN); i < s.length; take(BETWEEN)) {
    if (sign("[")) at = header()
    else pair(at)
    if (take(REST) === undefined) broken()
  }
  return root
}
