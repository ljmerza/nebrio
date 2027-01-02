/**
 * Every request of the contract has exactly one answerer. The pieces' handler tables are put side by side under their
 * names; a type with none, or with two, stops the start with a message naming the type and the pieces. A `null` entry
 * in a piece's table means "not this part" and doesn't count.
 */
import { REQUEST_TYPES, type RequestType } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"

export class AnswererError extends Error {
  readonly missing: RequestType[]
  readonly twice: { type: string; pieces: string[] }[]
  readonly unknown: { type: string; piece: string }[]
  constructor(missing: RequestType[], twice: { type: string; pieces: string[] }[], unknown: { type: string; piece: string }[]) {
    const parts: string[] = []
    if (missing.length) parts.push(`no answerer for ${missing.join(", ")}`)
    for (const t of twice) parts.push(`${t.type} answered by ${t.pieces.join(" and ")}`)
    for (const u of unknown) parts.push(`${u.piece} answers ${u.type}, which the contract doesn't have`)
    super(`The server can't start: ${parts.join("; ")}.`)
    this.name = "AnswererError"
    this.missing = missing
    this.twice = twice
    this.unknown = unknown
  }
}

export interface Joined {
  /** One table to serve. */
  handlers: Handlers
  /** Who answers each type. */
  answerers: Record<RequestType, string>
}

/**
 * Joins the tables; throws `AnswererError` unless every type has exactly one answerer. `partMissing`: a piece couldn't start, so its requests are
 * served by nobody, and the live core says that this server can't.
 */
export function joinAnswerers(tables: Record<string, Handlers | null | undefined>, partMissing = false): Joined {
  const by = new Map<string, string[]>()
  const unknown: { type: string; piece: string }[] = []
  const known = new Set<string>(REQUEST_TYPES)
  const handlers: Record<string, unknown> = {}
  for (const [piece, table] of Object.entries(tables)) {
    if (!table) continue
    for (const [type, h] of Object.entries(table)) {
      if (typeof h !== "function") continue
      if (!known.has(type)) {
        unknown.push({ type, piece })
        continue
      }
      const list = by.get(type) ?? []
      list.push(piece)
      by.set(type, list)
      handlers[type] = h
    }
  }
  const missing = REQUEST_TYPES.filter((t) => !by.has(t))
  const twice = [...by].filter(([, p]) => p.length > 1).map(([type, pieces]) => ({ type, pieces }))
  if ((missing.length && !partMissing) || twice.length || unknown.length) throw new AnswererError(missing, twice, unknown)
  const answerers = Object.fromEntries(REQUEST_TYPES.map((t) => [t, by.get(t)?.[0] ?? "nobody: its part didn't start"])) as Record<RequestType, string>
  return { handlers: handlers as Handlers, answerers }
}
