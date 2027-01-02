/**
 * One settings file as an editable document, JSON with comments (Claude Code) or TOML (Codex). Every change is made in the text itself (AS-23) and
 * then read again: the new text must hold exactly the values meant, every other value unchanged; otherwise nothing is written (`DocEditError`).
 */
import { isDeepStrictEqual } from "node:util"
import { jsonRemove, jsonSet, newJsonFile, parseJsonc, type JPath } from "../text/jsonc.ts"
import { define } from "../text/places.ts"
import { parseToml, tomlRemove, tomlSet } from "../text/toml.ts"

export type Obj = Record<string, unknown>
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)

export class DocEditError extends Error {}

export type DocFormat = "json" | "toml"

interface Format {
  /** What a new file begins as. */
  empty: () => string
  read: (text: string) => unknown
  remove: (text: string, path: JPath) => string
  /** At a list's own length it adds to it. */
  set: (text: string, path: JPath, value: unknown) => string
}
const FORMATS: Readonly<Record<DocFormat, Format>> = {
  json: { empty: () => newJsonFile({}), read: (text) => parseJsonc(text)?.value, remove: jsonRemove, set: jsonSet },
  toml: { empty: () => "", read: (text) => parseToml(text)?.value, remove: tomlRemove, set: tomlSet },
}

/** Equal in every value; the order of a table's names says nothing, and `nan` (TOML has it) is itself. */
export const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b)

/** Reads a settings file's text: a table at the top, or null when broken. */
export function parseDoc(format: DocFormat, text: string): Obj | null {
  const v = FORMATS[format].read(text)
  return isObj(v) ? v : null
}

export function getIn(o: unknown, path: JPath): unknown {
  let at = o
  for (const k of path) {
    if (typeof k === "number" ? !Array.isArray(at) : !isObj(at) || !Object.hasOwn(at, k)) return undefined
    at = (at as Obj)[k]
  }
  return at
}

/** A copy of `o` with `value` at `path` (undefined: removed). Tables on the way are made. */
export function setIn(o: Obj, path: string[], value: unknown): Obj {
  const copy = { ...o }
  const [k, ...rest] = path
  if (k === undefined || (value === undefined && getIn(o, path) === undefined)) return copy
  const inner = Object.hasOwn(o, k) && isObj(o[k]) ? o[k] : {}
  const next = rest.length === 0 ? value : setIn(inner, rest, value)
  if (next === undefined) delete copy[k]
  else define(copy, k, next)
  return copy
}

/** The text with `value` at `path` (undefined removes it), changing as little as it can. */
export function editDoc(format: DocFormat, text: string | null, path: string[], value: unknown): string {
  const before = text === null ? {} : parseDoc(format, text)
  if (before === null) throw new DocEditError("broken")
  const out = change(FORMATS[format], text ?? FORMATS[format].empty(), path, getIn(before, path), value)
  const after = parseDoc(format, out)
  const meant = setIn(before, path, value)
  if (after === null || !(same(after, meant) || (format === "toml" && value === undefined && emptied(meant, path).some((m) => same(after, m))))) throw new DocEditError("the edit didn't hold")
  return out
}

/** Several edits one after another. */
export function editDocMany(format: DocFormat, text: string | null, edits: { path: string[]; value: unknown }[]): string {
  return edits.reduce<string | null>((t, e) => editDoc(format, t, e.path, e.value), text) ?? FORMATS[format].empty()
}

/**
 * What else a removal may mean in TOML: `[mcp_servers.db]` alone makes `mcp_servers` too, so with the last thing under it a table goes that nobody
 * wrote. From the removed value upwards, each table that is empty now may be gone; nothing else may.
 */
function emptied(meant: Obj, path: string[]): Obj[] {
  const out: Obj[] = []
  for (let n = path.length - 1; n > 0; n--) {
    const table = getIn(out.at(-1) ?? meant, path.slice(0, n))
    if (!isObj(table) || Object.keys(table).length > 0) break
    out.push(setIn(out.at(-1) ?? meant, path.slice(0, n), undefined))
  }
  return out
}

/** Goes down to what differs, so the rest of a table or list keeps its layout, its comments and, in TOML, its dates. */
function change(f: Format, text: string, path: JPath, old: unknown, value: unknown): string {
  if (same(old, value)) return text
  if (value === undefined) return f.remove(text, path)
  if (Array.isArray(old) && Array.isArray(value)) return changeList(f, text, path, old, value)
  if (!isObj(old) || !isObj(value)) return f.set(text, path, value)
  let out = text
  for (const k of new Set([...Object.keys(old), ...Object.keys(value)])) out = change(f, out, [...path, k], getIn(old, [k]), getIn(value, [k]))
  // A table that TOML's text made only by what was under it went with that; one that is to be there empty is written.
  return Object.keys(value).length === 0 && getIn(f.read(out), path) === undefined ? f.set(out, path, {}) : out
}

function changeList(f: Format, text: string, path: JPath, old: unknown[], value: unknown[]): string {
  const less = old.length - value.length
  let from = 0
  while (from < value.length && from < old.length && same(old[from], value[from])) from++
  let out = text
  // Fewer: they are taken out where the two begin to differ, so that what comes behind stays as it is.
  for (let n = 0; n < less; n++) out = f.remove(out, [...path, from])
  const now = less > 0 ? old.toSpliced(from, less) : old
  value.forEach((v, i) => void (out = i < now.length ? change(f, out, [...path, i], now[i], v) : f.set(out, [...path, i], v)))
  return out
}

export const tomlEdit = (text: string, path: string[], old: unknown, value: unknown): string => change(FORMATS.toml, text, path, old, value)
