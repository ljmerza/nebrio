/**
 * What the readers of JSON with comments and of TOML have in common: a value with its place in the text, and how a list's or a table's pieces are read,
 * put in and taken out where they stand. A change is a few pieces of text put in the place of others; whatever no piece names stays byte for byte
 * (SAFETY AS-23), the comments with it.
 */
import type { Span } from "../ports.ts"

/** The way to a value: names, and numbers in a list. */
export type JPath = (string | number)[]

/** A value, and where it stands. */
export interface Place {
  start: number
  /** Just behind it. */
  end: number
  value: unknown
  /** What it holds, in the text's own order: a list's, or a table's between its braces. */
  holds?: Slot[]
}

/** One piece of a list or a table: for a table its name, too. */
export interface Slot {
  /** One step, or in TOML several with a dot between them. */
  path: JPath
  start: number
  end: number
  at: Place
  /** Where the comma behind it stands. */
  comma?: number
}

/** A text can't be read, or a change has no place in it. */
export class Unreadable extends Error {}

/** Settings go some ten deep. A text made of brackets alone is given up long before the program's own stack is. */
const DEEPEST = 200

/** Goes through a text from its beginning; a byte-order mark is no part of what it says. */
export class Reader {
  readonly text: string
  at: number
  #deep = 0

  constructor(text: string) {
    this.text = text
    this.at = text.startsWith("\uFEFF") ? 1 : 0
  }

  get over(): boolean {
    return this.at >= this.text.length
  }
  fail(): never {
    throw new Unreadable(`not understood at ${this.at}`)
  }
  sees(word: string): boolean {
    return this.text.startsWith(word, this.at)
  }
  /** Goes past `word` if it stands here. */
  takes(word: string): boolean {
    const here = this.sees(word)
    if (here) this.at += word.length
    return here
  }
  /** Goes past what `pattern` (a sticky one) finds here. */
  match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.text)?.[0]
    if (found !== undefined) this.at += found.length
    return found
  }

  /** The pieces up to `close`, with a comma between any two. `last`: whether one may stand behind the last, too. */
  pieces(close: "]" | "}", last: boolean, blank: () => void, piece: (index: number) => Slot): Slot[] {
    if (++this.#deep > DEEPEST) this.fail()
    const out: Slot[] = []
    for (;;) {
      blank()
      const before = out.at(-1)
      if ((last || before?.comma === undefined) && this.takes(close)) break
      if (before && before.comma === undefined) this.fail()
      const slot = piece(out.length)
      out.push(slot)
      blank()
      if (this.takes(",")) slot.comma = this.at - 1
    }
    this.#deep--
    return out
  }
}

/** Sets a name as the table's own, whatever it is: `__proto__` is a name like any other. */
export function define(table: object, name: string, value: unknown): void {
  Object.defineProperty(table, name, { value, configurable: true, enumerable: true, writable: true })
}

export const leadsTo = (from: JPath, to: JPath): boolean => from.length <= to.length && from.every((k, i) => k === to[i])

/** The text with its pieces put in. None may lie over another; of two at one place the first named comes first. */
export function splice(text: string, pieces: readonly Span[]): string {
  let out = ""
  let done = 0
  for (const p of pieces.toSorted((a, b) => a.from - b.from)) {
    out += text.slice(done, p.from) + p.put
    done = p.to
  }
  return out + text.slice(done)
}

/** How the text ends its lines. */
export const lineEnd = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n")
/** Where the line begins that `at` is in. */
export const lineStart = (text: string, at: number): number => text.lastIndexOf("\n", at - 1) + 1
/** What stands before the first word of that line. */
export const indentAt = (text: string, at: number): string => /^[ \t]*/.exec(text.slice(lineStart(text, at), at))![0]
export const onOneLine = (text: string, p: Place): boolean => !text.slice(p.start, p.end).includes("\n")

/** What finds the comments that end on the line they begin on, with the blanks before them: a sticky pattern. */
export type LineComment = RegExp

/**
 * Puts a piece behind the last one of a list or table, laid out as the others are: on their line, or on one of its own below them, past a comment that
 * belongs to the last one. `write` is told what stands before the piece on its line, or null where all is on one line.
 */
export function putBehind(text: string, into: Place, last: Slot, comment: LineComment, write: (indent: string | null) => string): Span[] {
  const put = (at: number, words: string): Span => ({ from: at, to: at, put: words })
  const comma = last.comma === undefined ? [put(last.end, ",")] : []
  const behind = last.comma === undefined ? last.end : last.comma + 1
  if (onOneLine(text, into)) return [...comma, put(behind, ` ${write(null)}`)]
  const indent = indentAt(text, last.start)
  comment.lastIndex = behind
  return [...comma, put(behind + (comment.exec(text)?.[0].length ?? 0), `${lineEnd(text)}${indent}${write(indent)}`)]
}

/** Takes one piece out with the comma that went with it, and the lines it had for itself. A comment beside it stays. */
export function takeOut(text: string, from: Place, slot: Slot): Span[] {
  const i = from.holds!.indexOf(slot)
  const before = from.holds![i - 1]
  if (slot.comma === undefined && before) {
    // The last: the comma before it goes, and with it whatever is empty between the two.
    if (text.slice(before.comma! + 1, slot.start).trim() === "") return [{ from: before.comma!, to: slot.end, put: "" }]
    return [{ from: before.comma!, to: before.comma! + 1, put: "" }, wholeLines(text, slot.start, slot.end, false)]
  }
  return [wholeLines(text, slot.start, slot.comma === undefined ? slot.end : slot.comma + 1, i + 1 < from.holds!.length)]
}

/** The piece itself; its whole lines where nothing else stands on them, or else, where another follows, the blanks between the two. */
function wholeLines(text: string, from: number, to: number, more: boolean): Span {
  const begins = lineStart(text, from)
  const alone = /^[ \t]*(?:\r?\n|$)/.exec(text.slice(to))
  if (alone && text.slice(begins, from).trim() === "") return { from: begins, to: to + alone[0].length, put: "" }
  return { from, to: alone || !more ? to : to + /^[ \t]*/.exec(text.slice(to))![0].length, put: "" }
}
