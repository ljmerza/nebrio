/**
 * JSON with comments, as Claude Code reads its settings, `.claude.json` and `.mcp.json`: JSON (RFC 8259), comments from `//` to the line's end or
 * between `/*` and its end, and a comma behind the last piece. A name given twice counts as broken: nobody could say which of the two an edit means.
 *
 * A change is made in the text itself (`places.ts`), so all that it doesn't name stays as somebody wrote it.
 */
import type { Span } from "../ports.ts"
import { define, indentAt, lineEnd, lineStart, onOneLine, putBehind, Reader, splice, takeOut, Unreadable, type JPath, type Place } from "./places.ts"

export type { JPath, Place } from "./places.ts"

const BLANKS = /[ \t\r\n]*/y
const COMMENT = /\/\/[^\n]*|\/\*[^]*?\*\//y
/** Any number, `true`, `false` or `null`, and what looks like one: which of them it is, JSON's own reader says. */
const WORD = /-?[0-9][0-9.eE+-]*|[a-z]+/y
/** Comments behind a piece, on its line. */
const BESIDE = /(?:[ \t]*(?:\/\/[^\r\n]*|\/\*[^\r\n]*?\*\/))*/y

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** Null: it can't be read whole. */
export function parseJsonc(text: string): Place | null {
  const r = new Reader(text)
  try {
    blank(r)
    const all = value(r)
    blank(r)
    return r.over ? all : null
  } catch (e) {
    if (e instanceof Unreadable) return null
    throw e
  }
}

function blank(r: Reader): void {
  do r.match(BLANKS)
  while (r.match(COMMENT) !== undefined)
}

function value(r: Reader): Place {
  const start = r.at
  if (r.takes("[")) {
    const holds = r.pieces("]", true, () => blank(r), (i) => {
      const at = value(r)
      return { path: [i], start: at.start, end: at.end, at }
    })
    return { start, end: r.at, value: holds.map((s) => s.at.value), holds }
  }
  if (r.takes("{")) {
    const table = {}
    const holds = r.pieces("}", true, () => blank(r), () => {
      const from = r.at
      const name = string(r)
      if (Object.hasOwn(table, name)) r.fail()
      blank(r)
      if (!r.takes(":")) r.fail()
      blank(r)
      const at = value(r)
      define(table, name, at.value)
      return { path: [name], start: from, end: at.end, at }
    })
    return { start, end: r.at, value: table, holds }
  }
  const is = r.sees('"') ? string(r) : scalar(r, r.match(WORD))
  return { start, end: r.at, value: is }
}

/** Looked for from quote to quote, not by a pattern: a conversation's history in `.claude.json` may be longer than a pattern can hold. */
function string(r: Reader): string {
  if (!r.sees('"')) r.fail()
  const { text, at } = r
  let end = at
  let slashes: number
  do {
    end = text.indexOf('"', end + 1)
    if (end < 0) r.fail()
    slashes = 0
    while (text[end - 1 - slashes] === "\\") slashes++
  } while (slashes % 2 === 1)
  r.at = end + 1
  return scalar(r, text.slice(at, r.at)) as string
}

function scalar(r: Reader, word: string | undefined): unknown {
  try {
    if (word !== undefined) return JSON.parse(word)
  } catch {
    // No word of JSON's.
  }
  return r.fail()
}

/** What stands at the end of a path. */
export function placeAt(root: Place, path: JPath): Place | undefined {
  return path.reduce<Place | undefined>((at, k) => at?.holds?.find((s) => s.path[0] === k)?.at, root)
}

/** Every string among the values, in the text's own order. */
export function eachString(at: Place, told: (text: string, at: Place, path: JPath) => void, path: JPath = []): void {
  if (typeof at.value === "string") told(at.value, at, path)
  else for (const s of at.holds ?? []) eachString(s.at, told, [...path, ...s.path])
}

// ---- changing

/** A change that has no place in the text. */
export class JsonEditError extends Error {}

/** A settings file that isn't there yet. */
export const newJsonFile = (value: Record<string, unknown>): string => `${JSON.stringify(value, null, 2)}\n`

/** By how much the file's own lines go in from one table to what it holds; two blanks, as Claude Code writes, where nothing shows it. */
function step(text: string, root: Place): string {
  const all = [root]
  for (const p of all) {
    const [first] = p.holds ?? []
    if (first && lineStart(text, first.start) > p.start) {
      const [out, inner] = [indentAt(text, p.start), indentAt(text, first.start)]
      if (inner.length > out.length && inner.startsWith(out)) return inner.slice(out.length)
    }
    for (const s of p.holds ?? []) if (s.at.holds) all.push(s.at)
  }
  return "  "
}

/** The value as it is written behind `indent`; null: on one line. */
function written(text: string, root: Place, value: unknown, indent: string | null): string {
  const lines = JSON.stringify(value, null, indent === null ? undefined : step(text, root))
  if (lines === undefined) throw new JsonEditError("no value of JSON's")
  return lines.replaceAll("\n", `${lineEnd(text)}${indent ?? ""}`)
}

/** Puts `value` at a path, with the tables on the way that aren't there. In a list the number has to be there, or be the next: then it is added. */
export function jsonSet(text: string, path: JPath, value: unknown): string {
  const root = parseJsonc(text)
  if (!root || path.length === 0) throw new JsonEditError(root ? "no path" : "broken")
  let into = root
  for (const [i, k] of path.entries()) {
    const s = into.holds?.find((x) => x.path[0] === k)
    if (s && i < path.length - 1) into = s.at
    else if (s) return splice(text, [{ from: s.at.start, to: s.at.end, put: written(text, root, value, onOneLine(text, into) ? null : indentAt(text, s.start)) }])
    else return splice(text, add(text, root, into, Array.isArray(into.value) && k === into.value.length ? undefined : k, tablesFor(path.slice(i + 1), value)))
  }
  return text
}

/** `value` inside the tables that a path goes through. */
function tablesFor(path: JPath, value: unknown): unknown {
  return path.reduceRight<unknown>((inner, k) => {
    if (typeof k === "number") throw new JsonEditError("no such place in a list")
    const table = {}
    define(table, k, inner)
    return table
  }, value)
}

/** `name`: undefined at the end of a list. */
function add(text: string, root: Place, into: Place, name: string | number | undefined, value: unknown): Span[] {
  if (typeof name === "number" || (name !== undefined && !isTable(into.value)) || !into.holds) throw new JsonEditError("no such place")
  const write = (indent: string | null): string => `${name === undefined ? "" : `${JSON.stringify(name)}: `}${written(text, root, value, indent)}`
  const last = into.holds.at(-1)
  if (last) return putBehind(text, into, last, BESIDE, write)
  // Nothing in it, or a comment alone, which stays before what comes.
  const from = into.start + text.slice(into.start, into.end - 1).trimEnd().length
  const note = from > into.start + 1
  if (note && onOneLine(text, into)) return [{ from, to: into.end - 1, put: ` ${write(null)} ` }]
  const out = indentAt(text, into.start)
  const inner = out + step(text, root)
  const end = lineEnd(text)
  return [{ from, to: into.end - 1, put: `${end}${inner}${write(inner)}${end}${out}` }]
}

/** Takes out what stands at a path; what isn't there needs no taking out. */
export function jsonRemove(text: string, path: JPath): string {
  const root = parseJsonc(text)
  if (!root || path.length === 0) throw new JsonEditError(root ? "no path" : "broken")
  const from = placeAt(root, path.slice(0, -1))
  const s = from?.holds?.find((x) => x.path[0] === path.at(-1))
  return s ? splice(text, takeOut(text, from!, s)) : text
}
