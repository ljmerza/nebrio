/**
 * TOML, as Codex's `config.toml` is written in it: read after TOML 1.0.0 (toml.io/en/v1.0.0), and changed in the text itself (`places.ts`), so all that a
 * change doesn't name stays as somebody wrote it, inside a list and an inline table too.
 *
 * Of TOML 1.1.0 two things are read that change nothing about where a value ends: the escape `\e` and a time without seconds. What else is new in it, a
 * line's end inside an inline table for one, counts as broken here: nobody knows from which version on Codex reads it, and a file that is broken for it
 * isn't written.
 */
import type { Span } from "../ports.ts"
import { define, leadsTo, lineEnd, lineStart, putBehind, Reader, splice, takeOut, Unreadable, type JPath, type Place, type Slot } from "./places.ts"

type Table = Record<string, unknown>
const isTable = (v: unknown): v is Table => typeof v === "object" && v !== null && !Array.isArray(v)

/** The top of the file, or a header with the lines under it. */
export interface Section {
  path: string[]
  /** Under `[[…]]`, itself or a table it is in: there may be several of that name, so none of it is changed from here. */
  listed: boolean
  start: number
  /** Just behind the header's line, or behind the file's byte-order mark. */
  head: number
  /** Where the next header's line begins, or the text's end. */
  end: number
  /** Its own lines: `path` begins under the header, `start` and `end` are those of the whole lines. */
  lines: Slot[]
}
export interface Toml {
  value: Table
  /** The first is the top of the file. */
  sections: Section[]
}

// ---- reading

const BLANKS = /[ \t]*/y
/** To the line's end; what can't be seen isn't allowed in one, but for a tab. */
const COMMENT = /#[^\x00-\x08\x0a-\x1f\x7f]*/y
const LINE_END = /\r?\n/y
const BARE = /[A-Za-z0-9_-]+/y
/** What can't be seen, but for tabs and line ends. */
const UNSEEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/
/** The four kinds of text, those over several lines first, since they begin as the others do. Up to two quotes may stand right before the closing three. */
const TEXTS: readonly { pattern: RegExp; quotes: 1 | 3; escapes: boolean }[] = [
  { pattern: /"""[^"\\]*(?:(?:\\[^]|""?(?!"))[^"\\]*)*"{3,5}/y, quotes: 3, escapes: true },
  { pattern: /'''[^]*?'{3,5}/y, quotes: 3, escapes: false },
  { pattern: /"[^"\\\n]*(?:\\[^\n][^"\\\n]*)*"/y, quotes: 1, escapes: true },
  { pattern: /'[^'\n]*'/y, quotes: 1, escapes: false },
]
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', "\\": "\\", b: "\b", e: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t" }

/** Days and times stay the words they are: nothing here reckons with one. */
const TIME = /\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d(?::\d\d(?:\.\d+)?)?/y
const NUMBER = /0x[0-9A-Fa-f]+(?:_[0-9A-Fa-f]+)*|0o[0-7]+(?:_[0-7]+)*|0b[01]+(?:_[01]+)*|[+-]?(?:0|[1-9]\d*(?:_\d+)*)(?:\.\d+(?:_\d+)*)?(?:[eE][+-]?\d+(?:_\d+)*)?/y
const WORDS: Readonly<Record<string, unknown>> = { "+inf": Infinity, "+nan": NaN, "-inf": -Infinity, "-nan": NaN, false: false, inf: Infinity, nan: NaN, true: true }
const WORD = /[+-]?[a-z]+/y

/** Null: it can't be read whole. */
export function parseToml(text: string): Toml | null {
  try {
    return new TomlReader(text).all()
  } catch (e) {
    if (e instanceof Unreadable) return null
    throw e
  }
}

/** How a table came to be, which decides who may still add to it. One that is there only since a header went through it has no word yet. */
type Made = "by_header" | "in_a_line" | "with_dots"

class TomlReader {
  readonly #r: Reader
  readonly #made = new Map<object, Made>()

  constructor(text: string) {
    this.#r = new Reader(text)
  }

  all(): Toml {
    const r: Reader = this.#r
    const value: Table = {}
    const top: Section = { path: [], listed: false, start: 0, head: r.at, end: r.text.length, lines: [] }
    const sections = [top]
    let table = value
    for (;;) {
      r.match(BLANKS)
      if (r.over) return { value, sections }
      const at = r.at
      const start = lineStart(r.text, at)
      const now = sections.at(-1)!
      if (r.takes("[")) {
        const many = r.takes("[")
        const path = this.#name()
        if (!r.takes(many ? "]]" : "]")) r.fail()
        this.#endOfLine()
        table = this.#under(value, path, many)
        now.end = start
        sections.push({ path, listed: many || sections.some((s) => s.listed && leadsTo(s.path, path)), start, head: r.at, end: r.text.length, lines: [] })
      } else if (!r.sees("#") && !r.sees("\n") && !r.sees("\r")) {
        const line = this.#pair(table)
        this.#endOfLine()
        now.lines.push({ ...line, start, end: r.at })
      } else this.#endOfLine()
    }
  }

  #endOfLine(): void {
    const r: Reader = this.#r
    r.match(BLANKS)
    r.match(COMMENT)
    if (r.match(LINE_END) === undefined && !r.over) r.fail()
  }
  /** Between the pieces of a list, which may go over several lines. */
  #gap(): void {
    const r: Reader = this.#r
    do {
      r.match(BLANKS)
      r.match(COMMENT)
    } while (r.match(LINE_END) !== undefined)
  }

  /** A name, or several with dots between them. */
  #name(): string[] {
    const r: Reader = this.#r
    const path: string[] = []
    do {
      r.match(BLANKS)
      path.push(this.#text(1) ?? r.match(BARE) ?? r.fail())
      r.match(BLANKS)
    } while (r.takes("."))
    return path
  }

  /** `name = value`, put into `table`. */
  #pair(table: Table): Slot {
    const r: Reader = this.#r
    const start = r.at
    const path = this.#name()
    if (!r.takes("=")) r.fail()
    r.match(BLANKS)
    const at = this.#value()
    let into = table
    for (const name of path.slice(0, -1)) {
      if (!Object.hasOwn(into, name)) this.#newTable(into, name, "with_dots")
      const next: unknown = into[name]
      // Dots add only to what dots made: a table with a header of its own, or in one line, is closed to them.
      if (!isTable(next) || this.#made.get(next) !== "with_dots") r.fail()
      into = next
    }
    const last = path.at(-1)!
    if (Object.hasOwn(into, last)) r.fail()
    define(into, last, at.value)
    return { path, start, end: at.end, at }
  }

  #newTable(into: Table, name: string, made?: Made): Table {
    const table = {}
    if (made) this.#made.set(table, made)
    define(into, name, table)
    return table
  }

  /** The table that a header's lines go into. */
  #under(root: Table, path: readonly string[], many: boolean): Table {
    const r: Reader = this.#r
    let into = root
    for (const name of path.slice(0, -1)) {
      const is: unknown = Object.hasOwn(into, name) ? into[name] : this.#newTable(into, name)
      // Of several tables of one name a header means the last.
      const next: unknown = Array.isArray(is) ? is.at(-1) : is
      if (!isTable(next) || this.#made.get(is as object) === "in_a_line") r.fail()
      into = next
    }
    const last = path.at(-1)!
    if (many) {
      if (!Object.hasOwn(into, last)) define(into, last, [])
      const list: unknown = into[last]
      if (!Array.isArray(list) || this.#made.has(list)) r.fail()
      list.push({})
      return list.at(-1) as Table
    }
    if (!Object.hasOwn(into, last)) return this.#newTable(into, last, "by_header")
    const there: unknown = into[last]
    if (!isTable(there) || this.#made.has(there)) r.fail()
    this.#made.set(there, "by_header")
    return there
  }

  #value(): Place {
    const r: Reader = this.#r
    const start = r.at
    if (r.takes("[")) {
      const holds = r.pieces("]", true, () => this.#gap(), (i) => {
        const at = this.#value()
        return { path: [i], start: at.start, end: at.end, at }
      })
      return this.#inALine({ start, end: r.at, value: holds.map((s) => s.at.value), holds })
    }
    if (r.takes("{")) {
      const table = {}
      const holds = r.pieces("}", false, () => void r.match(BLANKS), () => this.#pair(table))
      return this.#inALine({ start, end: r.at, value: table, holds })
    }
    const value = this.#text(3) ?? this.#text(1) ?? r.match(TIME) ?? this.#number() ?? this.#word()
    return { start, end: r.at, value }
  }
  #inALine(p: Place): Place {
    this.#made.set(p.value as object, "in_a_line")
    return p
  }

  #number(): number | undefined {
    const digits = this.#r.match(NUMBER)
    return digits === undefined ? undefined : Number(digits.replaceAll("_", ""))
  }
  #word(): unknown {
    const word = this.#r.match(WORD) ?? ""
    return Object.hasOwn(WORDS, word) ? WORDS[word] : this.#r.fail()
  }

  #text(quotes: 1 | 3): string | undefined {
    const r: Reader = this.#r
    for (const kind of TEXTS) {
      if (kind.quotes !== quotes) continue
      const found = r.match(kind.pattern)
      if (found === undefined) continue
      if (UNSEEN.test(found)) r.fail()
      const inner = found.slice(quotes, -quotes)
      // A line's end right behind the opening three is no part of the text.
      const plain = quotes === 3 ? inner.replace(/^\r?\n/, "") : inner
      return kind.escapes ? this.#unescaped(plain) : plain
    }
    return undefined
  }
  #unescaped(text: string): string {
    // A character by its number, a line's end that is to be left out with the blanks behind it, or one letter.
    return text.replace(/\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|([ \t]*\r?\n[ \t\r\n]*)|([^]))/g, (_all, four?: string, eight?: string, gap?: string, letter?: string) => {
      if (gap !== undefined) return ""
      if (letter !== undefined) return ESCAPES[letter] ?? this.#r.fail()
      const code = Number.parseInt((four ?? eight)!, 16)
      return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? this.#r.fail() : String.fromCodePoint(code)
    })
  }
}

// ---- writing a value

/** A change that has no place in the text, or a value that TOML has no words for. */
export class TomlEditError extends Error {}

/** JSON's escapes are TOML's too; it asks for one more. */
const quoted = (s: string): string => JSON.stringify(s).replaceAll("\x7f", "\\u007F")
export const tomlKey = (name: string): string => (/^[A-Za-z0-9_-]+$/.test(name) ? name : quoted(name))
const dotted = (path: JPath): string => path.map((k) => tomlKey(String(k))).join(".")

/** On one line. */
export function tomlValue(v: unknown): string {
  if (typeof v === "string") return quoted(v)
  if (typeof v === "boolean") return String(v)
  if (typeof v === "number") return String(v).replace("Infinity", "inf").replace("NaN", "nan")
  if (Array.isArray(v)) return `[${v.map(tomlValue).join(", ")}]`
  if (!isTable(v)) throw new TomlEditError("TOML has no word for that")
  const pairs = Object.entries(v).map(([k, x]) => `${tomlKey(k)} = ${tomlValue(x)}`)
  return pairs.length === 0 ? "{}" : `{ ${pairs.join(", ")} }`
}

// ---- changing

const BESIDE = /[ \t]*#[^\r\n]*/y

function read(text: string, path: JPath): Toml {
  const p = parseToml(text)
  if (!p || path.length === 0) throw new TomlEditError(p ? "no path" : "broken")
  return p
}

/** The line that holds a path, or all of it that isn't a header's. */
function lineOf(p: Toml, path: JPath): { section: Section; line: Slot; rest: JPath } | undefined {
  for (const section of p.sections) {
    const line = section.lines.find((l) => leadsTo([...section.path, ...l.path], path))
    if (line) return { section, line, rest: path.slice(section.path.length + line.path.length) }
  }
  return undefined
}

/** Puts `value` at a path. A new table gets a header of its own at the file's end, as a person would write it. */
export function tomlSet(text: string, path: JPath, value: unknown): string {
  const p = read(text, path)
  const held = lineOf(p, path)
  if (held) {
    if (held.section.listed) throw new TomlEditError("one of several of that name")
    return splice(text, within(text, held.line.at, held.rest, value))
  }
  if (p.sections.some((s) => s.listed && leadsTo(s.path, path)) || path.some((k) => typeof k === "number")) throw new TomlEditError("no such place in a list")
  const names = path as string[]
  // A table over several lines makes way for what is to stand there.
  if (p.sections.some((s) => [s, ...s.lines.map((l) => ({ path: [...s.path, ...l.path] }))].some((x) => leadsTo(path, x.path)))) return tomlSet(tomlRemove(text, path), path, value)
  if (isTable(value)) return section(text, names, Object.entries(value))
  const parent = names.slice(0, -1)
  const own = p.sections.find((s) => s.path.length === parent.length && leadsTo(s.path, parent))
  if (own) return withLine(text, own, own.lines.at(-1)?.end ?? (own === p.sections[0] ? beforeHeaders(text, p) : own.head), names, value)
  // A table made by dots alone can't have a header as well: the new line goes beside those that made it.
  for (const s of p.sections) {
    const beside = s.path.length < parent.length ? s.lines.findLast((l) => leadsTo(parent, [...s.path, ...l.path])) : undefined
    if (beside) return withLine(text, s, beside.end, names, value)
  }
  return section(text, parent, [[names.at(-1)!, value]])
}

/** Where the first line of the file's top goes: before the first header, and before the comment right above that, which is the header's. */
function beforeHeaders(text: string, p: Toml): number {
  const [top, first] = p.sections
  return first ? Math.max(top!.head, /(?:[ \t]*#[^\n]*\n)*$/.exec(text.slice(0, first.start))!.index) : text.length
}

function withLine(text: string, s: Section, at: number, path: string[], value: unknown): string {
  const end = lineEnd(text)
  const before = text.slice(0, at)
  // The first line of the top is kept apart from what comes under it.
  const apart = s.path.length === 0 && s.lines.length === 0 && at < text.length ? end : ""
  return `${before}${before === "" || before.endsWith("\n") ? "" : end}${dotted(path.slice(s.path.length))} = ${tomlValue(value)}${end}${apart}${text.slice(at)}`
}

function section(text: string, path: string[], pairs: [string, unknown][]): string {
  const end = lineEnd(text)
  const before = text === "" ? "" : `${text}${text.endsWith("\n") ? "" : end}${end}`
  return `${before}[${dotted(path)}]${end}${pairs.map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}${end}`).join("")}`
}

/** Changes a value that stands behind a name, at a place in it. */
function within(text: string, at: Place, rest: JPath, value: unknown): Span[] {
  if (rest.length === 0) return [{ from: at.start, to: at.end, put: tomlValue(value) }]
  const held = at.holds?.find((s) => leadsTo(s.path, rest))
  if (held) return within(text, held.at, rest.slice(held.path.length), value)
  const list = Array.isArray(at.value)
  if (!at.holds || (list ? rest.length > 1 || rest[0] !== at.holds.length : rest.some((k) => typeof k === "number"))) throw new TomlEditError("no such place")
  const words = list ? tomlValue(value) : `${dotted(rest)} = ${tomlValue(value)}`
  const last = at.holds.at(-1)
  // An inline table goes on in its line, even behind a list that takes several.
  if (last) return list ? putBehind(text, at, last, BESIDE, () => words) : [{ from: last.end, to: last.end, put: `, ${words}` }]
  if (text.slice(at.start + 1, at.end - 1).trim() === "") return [{ from: at.start, to: at.end, put: list ? `[${words}]` : `{ ${words} }` }]
  // A comment alone in the list stays before what comes.
  return [{ from: lineStart(text, at.end - 1), to: lineStart(text, at.end - 1), put: `  ${words}${lineEnd(text)}` }]
}

/** Takes out what stands at a path, with everything under it; what isn't there needs no taking out. */
export function tomlRemove(text: string, path: JPath): string {
  const p = read(text, path)
  const held = lineOf(p, path)
  if (held && held.rest.length > 0) {
    if (held.section.listed) throw new TomlEditError("one of several of that name")
    const less = splice(text, takenOut(text, held.line.at, held.rest))
    // Where dots made a table there may be more of it.
    return less === text || typeof path.at(-1) === "number" ? less : tomlRemove(less, path)
  }
  const out: Span[] = []
  for (const s of p.sections) {
    if (s.path.length > 0 && leadsTo(path, s.path)) out.push(whole(text, s))
    else if (!s.listed) for (const l of s.lines) if (leadsTo(path, [...s.path, ...l.path])) out.push({ from: l.start, to: l.end, put: "" })
  }
  const less = splice(text, out)
  // With the last header go the empty lines before it.
  return p.sections.length > 1 && out.at(-1)?.to === text.length ? less.replace(/\n(?:[ \t]*\r?\n)+$/, "\n") : less
}

function takenOut(text: string, at: Place, rest: JPath): Span[] {
  const through = at.holds?.find((s) => s.path.length < rest.length && leadsTo(s.path, rest))
  if (through) return takenOut(text, through.at, rest.slice(through.path.length))
  const slot = at.holds?.find((s) => leadsTo(rest, s.path))
  if (!slot) return []
  return at.holds!.length === 1 && !Array.isArray(at.value) ? [{ from: at.start, to: at.end, put: "{}" }] : takeOut(text, at, slot)
}

/** A header with its own lines and the empty ones behind them. A comment further down, above the next header, is that one's and stays. */
function whole(text: string, s: Section): Span {
  const last = s.lines.at(-1)?.end ?? s.head
  return { from: s.start, to: last + /^(?:[ \t]*\r?\n)*/.exec(text.slice(last, s.end))![0].length, put: "" }
}
