/**
 * The one editor of JSON with comments and the one of TOML, as the writers of the agents' settings use them: what a text means, and which pieces of it
 * change for an edit. Nothing else in the text moves (SAFETY AS-23).
 */
import type { Edit, Span, TextEditor, TextEditors } from "../ports.ts"
import { jsonRemove, jsonSet, newJsonFile } from "../text/jsonc.ts"
import { tomlSet } from "../text/toml.ts"
import { getIn, isObj, parseDoc, setIn, tomlEdit, type Obj } from "./doc.ts"
import { claudeParses, codexParses } from "./parses.ts"

const json: TextEditor = {
  read(text) {
    if (text.trim() === "") return {}
    const v = claudeParses(text) ? parseDoc("json", text) : null
    if (!v) throw new Error("not read")
    return v
  },
  spans: (text, edits) => between(text, edits.reduce(jsonEdit, text)),
}

const toml: TextEditor = {
  read(text) {
    const v = codexParses(text) ? parseDoc("toml", text) : null
    if (!v) throw new Error("not read")
    return v
  },
  spans: (text, edits) => between(text, edits.reduce(tomlEdited, text)),
}

export const EDITORS: TextEditors = { json, toml }

function jsonEdit(text: string, e: Edit): string {
  const now = json.read(text)
  const path = [...e.path]
  if (e.value === undefined) return getIn(now, path) === undefined ? text : jsonRemove(text, path)
  return jsonSet(text.trim() === "" ? newJsonFile({}) : text, path, e.value)
}

function tomlEdited(text: string, e: Edit): string {
  const now = toml.read(text)
  // Up to a list the way is made of names; what changes in the list is found from what it held and what it is to hold.
  const at = e.path.findIndex((k) => typeof k === "number")
  const path = e.path.slice(0, at < 0 ? undefined : at) as string[]
  const old = getIn(now, path)
  return withParents(now, tomlEdit(text, path, old, at < 0 ? e.value : inList(old, e.path.slice(at), e.value)), path)
}

/**
 * A table that was there only by what was in it is gone with the last of it: its bare header stays, so the file means that change alone and the
 * person can go on under it. An inline `{}` would forbid that.
 */
function withParents(was: Obj, text: string, path: string[]): string {
  const means = toml.read(text)
  for (let n = path.length - 1; n > 0; n--) {
    const parent = path.slice(0, n)
    if (isObj(getIn(was, parent)) && getIn(means, parent) === undefined) return tomlSet(text, parent, {})
  }
  return text
}

function inList(v: unknown, path: Edit["path"], value: unknown): unknown {
  const [k, ...rest] = path
  if (k === undefined) return value
  if (Array.isArray(v) && typeof k === "number") {
    const out = [...(v as unknown[])]
    const next = inList(out[k], rest, value)
    if (next === undefined) out.splice(k, 1)
    else out[k] = next
    return out
  }
  if (!isObj(v) || typeof k !== "string") throw new Error("no place")
  return setIn(v as Obj, [k], inList(v[k], rest, value))
}

/** What differs between two texts, as one piece: what is the same before it and after it isn't touched. */
function between(from: string, to: string): Span[] {
  if (from === to) return []
  const most = Math.min(from.length, to.length)
  let a = 0
  while (a < most && from[a] === to[a]) a++
  let b = 0
  while (b < most - a && from[from.length - 1 - b] === to[to.length - 1 - b]) b++
  return [{ from: a, to: from.length - b, put: to.slice(a, to.length - b) }]
}
