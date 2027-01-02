/**
 * Going through what a settings file means: a value at a path, the same table with an edit made, every text in it.
 */
import type { Edit, Path } from "../ports.ts"

export const isTable = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date)

/** Only what a table itself holds. */
export const own = (t: unknown, key: string | number): unknown => (Array.isArray(t) ? (typeof key === "number" ? t[key] : undefined) : isTable(t) && Object.hasOwn(t, key) ? t[key as string] : undefined)

export function at(v: unknown, p: Path): unknown {
  for (const k of p) v = own(v, k)
  return v
}

export const samePath = (a: Path, b: Path): boolean => a.length === b.length && a.every((k, i) => k === b[i])

/** The table with the edits made, worked out apart from the file's text: what the new text has to mean. */
export function edited(means: Record<string, unknown>, edits: readonly Edit[]): Record<string, unknown> {
  const out = structuredClone(means)
  for (const e of edits) {
    let t: unknown = out
    for (const [i, k] of e.path.slice(0, -1).entries()) {
      const next = own(t, k)
      if (next === undefined) {
        if (e.value === undefined || !isTable(t)) {
          t = undefined
          break
        }
        t = put(t, k, typeof e.path[i + 1] === "number" ? [] : {})
      } else t = next
    }
    const last = e.path.at(-1)!
    if (t === undefined) continue
    if (Array.isArray(t) && typeof last === "number") {
      if (e.value === undefined) t.splice(last, 1)
      else t[last] = structuredClone(e.value)
    } else if (isTable(t)) {
      if (e.value === undefined) delete t[last]
      else put(t, last, structuredClone(e.value))
    } else throw new Error("no place")
  }
  return out
}

function put(t: Record<string, unknown>, k: string | number, v: unknown): unknown {
  Object.defineProperty(t, k, { value: v, enumerable: true, configurable: true, writable: true })
  return v
}

export function eachText(v: unknown, f: (text: string, at: Path) => void, where: Path = []): void {
  if (typeof v === "string") f(v, where)
  else if (Array.isArray(v)) v.forEach((x, i) => eachText(x, f, [...where, i]))
  else if (isTable(v)) for (const [k, x] of Object.entries(v)) eachText(x, f, [...where, k])
}

/** Whether two tables mean the same, whatever the order of their keys. */
export function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]))
  if (!isTable(a) || !isTable(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
}

/** What makes `now` into `to`, table by table: what is the same isn't touched. */
export function differences(now: unknown, to: unknown, where: Path): Edit[] {
  if (equal(now, to)) return []
  if (!isTable(now) || !isTable(to)) return [{ path: where, value: to }]
  return [
    ...Object.keys(now).filter((k) => !Object.hasOwn(to, k)).map((k) => ({ path: [...where, k] })),
    ...Object.entries(to).flatMap(([k, v]) => differences(own(now, k), v, [...where, k])),
  ]
}
