/**
 * The session files of STORAGE §2.6: `redirects.json` (90 days), `sessions-state.json` (limits as in its type) and
 * `refused-calls.json` (50 per session, 7 days) and `waiting.json` (until it is settled). All: missing or damaged → none.
 */
import type { RedirectsFile, SessionsStateFile, RefusedCallsFile, WaitingFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepNewest, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { redirectsShape, sessionsStateShape, refusedCallsShape, waitingShape } from "../shapes.ts"
import { COMPUTER_WENT_DOWN_FOR, COMPUTER_WENT_DOWN_MOST, OPEN_FOR, REDIRECT_FOR, REFUSED_FOR, REFUSED_MOST, REPORTED_FOR, STARTED_BY_FOR } from "../limits.ts"

// ---------------------------------------------------------------------------------------------------------------------
// redirects.json

export const REDIRECTS = "redirects.json"
export type Redirect = RedirectsFile["redirects"][number]

export class RedirectsStore extends OverFile<JsonStore<RedirectsFile>> {
  static async open(folder: StateFolder): Promise<RedirectsStore> {
    return new RedirectsStore(
      await JsonStore.open<RedirectsFile>(folder, {
        file: REDIRECTS,
        mode: 0o600,
        shape: redirectsShape,
        empty: () => ({ format: 1, redirects: [] }),
        limit: (d, now) => keepWhere(d.redirects, (r) => now - r.move.at < REDIRECT_FOR),
      }),
    )
  }

  /** Where `from` went, if it moved (one step). */
  get(from: string): Redirect | undefined {
    return this.store.get().redirects.find((r) => r.from === from)
  }

  /** Every step from `from` to where the conversation is now (empty if it never moved). Stops at a loop. */
  chain(from: string): Redirect[] {
    const out: Redirect[] = []
    const seen = new Set([from])
    let r = this.get(from)
    while (r && !seen.has(r.move.to)) {
      out.push(r)
      seen.add(r.move.to)
      r = this.get(r.move.to)
    }
    if (r) out.push(r)
    return out
  }

  /** Records a move (replacing an earlier one from the same session). */
  add(r: Redirect): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.redirects, (x) => x.from !== r.from)
      d.redirects.push(structuredClone(r))
    })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// sessions-state.json

export const SESSIONS_STATE = "sessions-state.json"
export type OpenSession = SessionsStateFile["open"][number]

function limitSessionsState(d: SessionsStateFile, now: number): void {
  keepWhere(d.open, (o) => now - o.latestUseAt < OPEN_FOR)
  keepWhere(d.computerWentDown, (c) => now - c.at < COMPUTER_WENT_DOWN_FOR)
  keepNewest(d.computerWentDown, COMPUTER_WENT_DOWN_MOST, (c) => c.at)
  keepWhere(d.reported, (r) => now - r.at < REPORTED_FOR)
  keepWhere(d.startedBy, (s) => s.leftAt === undefined || now - s.leftAt < STARTED_BY_FOR)
}

export class SessionsStateStore extends OverFile<JsonStore<SessionsStateFile>> {
  static async open(folder: StateFolder): Promise<SessionsStateStore> {
    return new SessionsStateStore(
      await JsonStore.open<SessionsStateFile>(folder, {
        file: SESSIONS_STATE,
        mode: 0o600,
        shape: sessionsStateShape,
        empty: () => ({ format: 1, takenOff: [], open: [], computerWentDown: [], reported: [], goOnSwitch: [], startedBy: [] }),
        limit: limitSessionsState,
      }),
    )
  }

  get(): Readonly<SessionsStateFile> {
    return this.store.get()
  }

  isTakenOff(sessionId: string): boolean {
    return this.get().takenOff.some((t) => t.sessionId === sessionId)
  }

  takeOff(sessionId: string, at: number): Promise<void> {
    return this.store.update((d) => {
      if (!d.takenOff.some((t) => t.sessionId === sessionId)) d.takenOff.push({ sessionId, at })
    })
  }

  /** Back on the list (used again), or its conversation file is gone. */
  forgetTakenOff(sessionIds: string[]): Promise<void> {
    const ids = new Set(sessionIds)
    return this.store.update((d) => keepWhere(d.takenOff, (t) => !ids.has(t.sessionId)))
  }

  /** Notes a conversation open now (replacing what was noted for it). */
  keepForRestart(o: OpenSession): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.open, (x) => x.sessionId !== o.sessionId)
      d.open.push({ ...o })
    })
  }

  /** It isn't open any more, by whatever ended it but the computer's restart. */
  forgetOpen(sessionId: string): Promise<void> {
    return this.store.update((d) => keepWhere(d.open, (x) => x.sessionId !== sessionId))
  }

  noteComputerWentDown(sessionId: string, at: number): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.computerWentDown, (c) => c.sessionId !== sessionId)
      d.computerWentDown.push({ sessionId, at })
    })
  }

  reported(sessionId: string, outcome: string, at: number): Promise<void> {
    return this.store.update((d) => {
      if (!d.reported.some((r) => r.sessionId === sessionId && r.outcome === outcome)) d.reported.push({ sessionId, outcome, at })
    })
  }

  goOnSwitch(sessionId: string): boolean | undefined {
    return this.get().goOnSwitch.find((c) => c.sessionId === sessionId)?.on
  }

  setGoOnSwitch(sessionId: string, on: boolean | undefined): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.goOnSwitch, (c) => c.sessionId !== sessionId)
      if (on !== undefined) d.goOnSwitch.push({ sessionId, on })
    })
  }

  /** The sessions listed now: those that left are forgotten a month later, and one that came back stays. */
  listIs(sessionIds: Iterable<string>, now: number): Promise<void> {
    const there = new Set(sessionIds)
    return this.store.update((d) => {
      for (const s of d.startedBy) {
        if (there.has(s.sessionId)) delete s.leftAt
        else s.leftAt ??= now
      }
    })
  }

  update<R>(fn: (d: SessionsStateFile) => R): Promise<R> {
    return this.store.update(fn)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// refused-calls.json

export const REFUSED_CALLS = "refused-calls.json"
export type RefusedCall = RefusedCallsFile["calls"][number]

function limitRefusedCalls(d: RefusedCallsFile, now: number): void {
  keepWhere(d.calls, (c) => now - c.at < REFUSED_FOR)
  keepNewest(d.calls, REFUSED_MOST, (c) => c.at, (c) => c.sessionId)
}

export class RefusedCallsStore extends OverFile<JsonStore<RefusedCallsFile>> {
  static async open(folder: StateFolder): Promise<RefusedCallsStore> {
    return new RefusedCallsStore(
      await JsonStore.open<RefusedCallsFile>(folder, {
        file: REFUSED_CALLS,
        mode: 0o600,
        shape: refusedCallsShape,
        empty: () => ({ format: 1, calls: [] }),
        limit: limitRefusedCalls,
      }),
    )
  }

  /** A session's refused calls within the limits, newest first. */
  list(sessionId: string): readonly RefusedCall[] {
    const now = this.store.folder.clock.now()
    return this.store
      .get()
      .calls.filter((c) => c.sessionId === sessionId && now - c.at < REFUSED_FOR)
      .sort((a, b) => b.at - a.at)
      .slice(0, REFUSED_MOST)
  }

  add(c: RefusedCall): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.calls, (x) => !(x.sessionId === c.sessionId && x.id === c.id))
      d.calls.push(structuredClone(c))
    })
  }

  /** Marks one dismissed. Resolves false if it isn't there. */
  dismiss(sessionId: string, id: string, at: number): Promise<boolean> {
    return this.#mark(sessionId, id, (c) => {
      c.dismissed ??= at
    })
  }

  letThrough(sessionId: string, id: string, at: number): Promise<boolean> {
    return this.#mark(sessionId, id, (c) => {
      c.letThrough = at
    })
  }

  #mark(sessionId: string, id: string, fn: (c: RefusedCall) => void): Promise<boolean> {
    return this.store.update((d) => {
      const c = d.calls.find((x) => x.sessionId === sessionId && x.id === id)
      if (!c) return false
      fn(c)
      return true
    })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// waiting.json

export const WAITING = "waiting.json"
export type AskKept = WaitingFile["asks"][number]

/** What waits for the person. Nothing here goes by its age: a question waits as long as its agent's program lives. */
export class WaitingStore extends OverFile<JsonStore<WaitingFile>> {
  static async open(folder: StateFolder): Promise<WaitingStore> {
    return new WaitingStore(
      await JsonStore.open<WaitingFile>(folder, { file: WAITING, mode: 0o600, shape: waitingShape, empty: () => ({ format: 1, since: [], asks: [] }), limit: () => {} }),
    )
  }

  asks(): readonly AskKept[] {
    return this.store.get().asks
  }
  sinceOf(sessionId: string): number | undefined {
    return this.store.get().since.find((s) => s.sessionId === sessionId)?.at
  }

  /** Keeps an open question, in place of what was kept of it. */
  keep(a: AskKept): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.asks, (x) => x.ask.id !== a.ask.id)
      d.asks.push(structuredClone(a))
    })
  }
  /** It is settled, or nobody asks it any more. */
  forget(askId: string): Promise<void> {
    return this.store.update((d) => keepWhere(d.asks, (x) => x.ask.id !== askId))
  }
  /** Sessions called otherwise from now on. */
  renamed(names: ReadonlyMap<string, string>): Promise<void> {
    return this.store.update((d) => {
      for (const s of d.since) s.sessionId = names.get(s.sessionId) ?? s.sessionId
    })
  }
  /** The session stands still for the person since then; undefined: it doesn't any more. */
  setSince(sessionId: string, at: number | undefined): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.since, (s) => s.sessionId !== sessionId)
      if (at !== undefined) d.since.push({ sessionId, at })
    })
  }
}
