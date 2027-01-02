/**
 * Which session a request means (PROTOCOL §6.3 step 1): the session itself, the new one of a conversation cleared
 * a moment ago (when the request follows clears), or a refusal `moved` / `gone`.
 */
import type { Refusal, SessionMove } from "../../codec/src/index.ts"
import { movedSays as saysMoved } from "../../conversations/src/index.ts"
import { FOLLOW_CLEARED_MS } from "./numbers.ts"
import type { Known, Sessions } from "./ports.ts"
import type { Clock } from "./util.ts"

export type Resolved = { kind: "here"; id: string; known: Known } | { kind: "moved"; move: SessionMove; toAgent?: string | undefined } | { kind: "gone" }

export function whichSession(sessions: Sessions, clock: Clock, id: string, o: { followCleared: boolean }): Resolved {
  const move = sessions.movedTo(id)
  if (move) {
    // A clear is followed even when the old one stays listed (`old: "still_there"`): the message is meant for the new one.
    if (o.followCleared && move.how === "cleared" && clock.now() - move.at < FOLLOW_CLEARED_MS) {
      const known = sessions.get(move.to)
      if (known) return { kind: "here", id: move.to, known }
    }
    // A copy leaves the old one as it was: it is still there to write to.
    if (move.old === "still_there") {
      const known = sessions.get(id)
      if (known) return { kind: "here", id, known }
    }
    const agent = sessions.get(move.to)?.summary.agent
    return { kind: "moved", move, ...(agent !== undefined ? { toAgent: agent } : {}) }
  }
  const known = sessions.get(id)
  return known ? { kind: "here", id, known } : { kind: "gone" }
}

/**
 * Step 1 for `message.send`: as `whichSession` following clears, and besides a clear is followed from
 * the moment it is recorded, even while the new session isn't known yet
 * (`follows`: the message is kept for it and waits).
 */
export type ResolvedForSend = Resolved | { kind: "follows"; id: string; from: string }

export function resolveForSend(sessions: Sessions, clock: Clock, id: string): ResolvedForSend {
  const move = sessions.movedTo(id)
  if (move && move.how === "cleared" && clock.now() - move.at < FOLLOW_CLEARED_MS && move.to !== id && !sessions.get(move.to)) {
    return { kind: "follows", id: move.to, from: id }
  }
  // An app that heard of the clear stands on the new session already, and may be faster than the look that finds it.
  if (!move && !sessions.get(id)) {
    const from = clearedJustNow(sessions, clock, id)
    if (from !== undefined) return { kind: "follows", id, from }
  }
  return whichSession(sessions, clock, id, { followCleared: true })
}

/** The session this one began from, if that was by a clear a moment ago. */
export function clearedJustNow(sessions: Sessions, clock: Clock, id: string): string | undefined {
  const began = sessions.clearedFrom?.(id)
  return began && clock.now() - began.at < FOLLOW_CLEARED_MS ? began.from : undefined
}

/** Where it went on, in the sentences of PROTOCOL §3.5. */
export function movedSays(move: SessionMove, toAgent?: string): string {
  return saysMoved(move.how, toAgent === "codex" ? true : toAgent === "claude_code" ? false : undefined)
}

export const GONE_SAYS = "This session has left the computer's list."

/** The refusal for a session that isn't here. */
export function whyNotHere(r: Exclude<Resolved, { kind: "here" }>): { refused: Refusal & { cause: "gone" | "moved" } } {
  if (r.kind === "moved") return { refused: { cause: "moved", says: movedSays(r.move, r.toAgent), retry: "no", moved: r.move } }
  return { refused: { cause: "gone", says: GONE_SAYS, retry: "no" } }
}

/** Whether something still carries the session: a terminal, a process or a job. */
export function carried(k: Known): boolean {
  return k.terminalId !== undefined || k.pid !== undefined || k.jobId !== undefined
}

/** The session's state word (`asks_you`, `under_way`, `at_rest`), or "unknown" for one this version doesn't know. */
export function stateKind(k: Known): string {
  const s = k.summary.state as { kind?: unknown }
  return typeof s.kind === "string" ? s.kind : "unknown"
}

/** What a session is at work with once its own turn is over: something it set going (PROTOCOL §11.18). */
const SET_GOING: ReadonlySet<unknown> = new Set(["helpers", "isolated", "set_going", "watching"])
const waits = (k: Known): boolean => stateKind(k) === "under_way" && SET_GOING.has((k.summary.state as { because?: unknown }).because)

/** Whether the session's own turn runs. At work for a reason this version doesn't know counts as that. */
export const ownTurnRuns = (k: Known): boolean => stateKind(k) === "under_way" && !waits(k)

/** Whether its own turn is over and nothing is asked: what it set going may run on, and holds up no message. */
export const ownTurnOver = (k: Known): boolean => stateKind(k) === "at_rest" || waits(k)
