/**
 * Who started each session, over `sessions-state.json` of the storage.
 *
 * - Whoever starts a session tells it once; the first telling stands. Nobody told: not known, and nothing is guessed.
 * - It follows moves (a clear, going back, the other agent, provider or account): the new session keeps who started the old one, and a
 *   session said to be started by the old one is then said to be started by the new one. A copy is another session beside the first, so it
 *   follows nothing.
 * - It is forgotten a month after its session left the list (the storage's `STARTED_BY_FOR`).
 *
 * It says who, for the person to read. Nothing is ever allowed because of it.
 */
import type { StartedBy } from "../../codec/src/index.ts"
import type { Redirect, SessionsStateStore } from "../../storage/src/index.ts"
import { STARTED_BY_FOR } from "../../storage/src/limits.ts"
import { lowerId } from "./accounts.ts"
import { shownName } from "./guard.ts"
import { LENGTHS } from "./limits.ts"

const idOf = (v: unknown, max: number): string | undefined => (typeof v === "string" && v !== "" && v.length <= max && shownName(v, max) === v ? v : undefined)

/** What may be kept and shown of it: a kind the contract has, whole, its name cleaned (NS-5). Else undefined. */
export function startedByOf(v: unknown): StartedBy | undefined {
  const o = v as { kind?: unknown; deviceId?: unknown; deviceName?: unknown; sessionId?: unknown; scheduleId?: unknown } | null | undefined
  switch (o?.kind) {
    case "device": {
      const deviceId = idOf(o.deviceId, LENGTHS.ownId)
      return deviceId !== undefined && typeof o.deviceName === "string" ? { kind: "device", deviceId, deviceName: shownName(o.deviceName, LENGTHS.device) } : undefined
    }
    case "computer":
      return { kind: "computer" }
    case "session": {
      const sessionId = idOf(o.sessionId, LENGTHS.id)
      return sessionId !== undefined ? { kind: "session", sessionId: lowerId(sessionId) } : undefined
    }
    case "schedule": {
      const scheduleId = idOf(o.scheduleId, LENGTHS.ownId)
      return scheduleId !== undefined ? { kind: "schedule", scheduleId } : undefined
    }
    default:
      return undefined
  }
}

/** The moves a session goes on by: every redirect but copies, in the order they were recorded. */
export class Moves {
  readonly steps: { from: string; to: string }[]
  readonly #next = new Map<string, { to: string; order: number }>()
  constructor(redirects: readonly Redirect[]) {
    this.steps = redirects.filter((r) => r.move.how !== "copied").map((r) => ({ from: lowerId(r.from), to: lowerId(r.move.to) }))
    this.steps.forEach((s, order) => this.#next.set(s.from, { to: s.to, order }))
  }

  /** Where a session is now. When its moves go round in a circle, the one recorded last says. */
  newest(id: string): string {
    const path: { to: string; order: number }[] = []
    const seen = new Map([[id, 0]])
    let at = id
    for (let step = this.#next.get(at); step; step = this.#next.get(at)) {
      path.push(step)
      at = step.to
      const from = seen.get(at)
      if (from !== undefined) return path.slice(from).reduce((a, b) => (b.order > a.order ? b : a)).to
      seen.set(at, path.length)
    }
    return at
  }
}

type State = ReturnType<SessionsStateStore["get"]>
type Entry = State["startedBy"][number]
type Draft = { startedBy: Entry[] }

export class Starters {
  readonly #state: SessionsStateStore
  #seen?: { file: State; byId: Map<string, Entry>; startedOf: Map<string, string[]> }

  constructor(state: SessionsStateStore) {
    this.#state = state
  }

  /** The file sorted out; worked out again only when it changed. */
  #sorted() {
    const file = this.#state.get()
    if (this.#seen?.file !== file) {
      const byId = new Map(file.startedBy.map((e) => [e.sessionId, e]))
      const startedOf = new Map<string, string[]>()
      for (const [id, e] of byId) {
        const by = startedByOf(e.by)
        if (by?.kind !== "session" || by.sessionId === id) continue
        const had = startedOf.get(by.sessionId)
        if (had) had.push(id)
        else startedOf.set(by.sessionId, [id])
      }
      this.#seen = { file, byId, startedOf }
    }
    return this.#seen!
  }

  /** The sessions a session started, as far as anybody told. */
  startedOf(sessionId: string): readonly string[] {
    return this.#sorted().startedOf.get(sessionId) ?? []
  }

  /** Who started it, as it may be shown. */
  get(sessionId: string): StartedBy | undefined {
    return startedByOf(this.#sorted().byId.get(sessionId)?.by)
  }

  /** Keeps who started a session. False when something else is known of it already: that stands. */
  async tell(sessionId: string, by: StartedBy, at: number, moves: Moves): Promise<boolean> {
    return this.#state.update((d) => {
      const had = d.startedBy.find((e) => e.sessionId === sessionId)
      if (had) return JSON.stringify(startedByOf(had.by)) === JSON.stringify(by)
      d.startedBy.push({ sessionId, by, at })
      settle(d, moves, at)
      return true
    })
  }

  /** `from` goes on as `to`: `to` was started by whoever started `from`, whatever was told of it meanwhile. */
  async moved(from: string, to: string, at: number, moves: Moves): Promise<void> {
    if (from === to || !this.#state.get().startedBy.some((e) => e.sessionId === from || (e.by as { sessionId?: string }).sessionId === from)) return
    await this.#state.update((d) => {
      const a = d.startedBy.find((e) => e.sessionId === from)
      const b = d.startedBy.find((e) => e.sessionId === to)
      if (a && b) b.by = structuredClone(a.by)
      else if (a) d.startedBy.push({ sessionId: to, by: structuredClone(a.by), at: a.at })
      settle(d, moves, at)
    })
  }

  /** At the start: moves recorded just before the server stopped are followed too. Writes only when something changes. */
  async followLateMoves(at: number, moves: Moves): Promise<void> {
    const draft = structuredClone(this.#state.get())
    settle(draft, moves, at)
    if (JSON.stringify(draft) !== JSON.stringify(this.#state.get())) await this.#state.update((d) => settle(d, moves, at))
  }

  /**
   * Notes who is on the list, and since when the others are off it. `leftAt` says when one would have left by itself, for what happened
   * while the server was away. Writes only when something changes.
   */
  async listIs(at: number, listed: (sessionId: string) => boolean, leftAt: (sessionId: string) => number | undefined): Promise<void> {
    const next = (e: Entry): number | undefined => {
      if (listed(e.sessionId)) return undefined
      const had = e.leftAt === undefined || e.leftAt > at ? undefined : e.leftAt // a time to come was written before the clock went back
      return had ?? Math.min(at, leftAt(e.sessionId) ?? at)
    }
    const over = (e: Entry) => e.leftAt !== undefined && at - e.leftAt >= STARTED_BY_FOR
    if (this.#state.get().startedBy.every((e) => next(e) === e.leftAt && !over(e))) return
    await this.#state.update((d) => {
      d.startedBy = d.startedBy.filter((e) => !over(e) || listed(e.sessionId))
      for (const e of d.startedBy) {
        const left = next(e)
        if (left === undefined) delete e.leftAt
        else e.leftAt = left
      }
    })
  }
}

/** What moved goes on: who started it is handed on where nothing is known, and names of starters are the newest ones. */
function settle(d: Draft, moves: Moves, at: number): void {
  const byId = new Map(d.startedBy.map((e) => [e.sessionId, e]))
  for (let again = true; again; ) {
    again = false
    for (const { from, to } of moves.steps) {
      const a = byId.get(from)
      if (!a || byId.has(to)) continue
      const e: Entry = { sessionId: to, by: structuredClone(a.by), at }
      byId.set(to, e)
      d.startedBy.push(e)
      again = true
    }
  }
  for (const e of d.startedBy) {
    const by = e.by as { kind: string; sessionId?: unknown }
    if (by.kind !== "session" || typeof by.sessionId !== "string") continue
    const now = moves.newest(lowerId(by.sessionId))
    if (now !== moves.newest(e.sessionId)) by.sessionId = now // never "started by itself", under whatever name
  }
}
