/**
 * How long a session's agent worked (`SessionSummary.agentSeconds`), pure: the turns that ended, as the conversation's reader says, and
 * the turn going on, waits for the person left out.
 */
import type { SessionTimes } from "./ports.ts"

/** A wait for the person as the watcher saw it. Without `to` it goes on. */
export interface Wait {
  from: number
  to?: number
}

const num = (v: number | undefined): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)

/**
 * Whole seconds worked by `until`: now while the turn goes on, or the last sign of a turn whose end the file never
 * told (its process died). Undefined when neither ended turns nor the running one's start are known: never 0 for "not known".
 *
 * The file knows some waits (questions, plans, Codex's approvals) and the watcher sees them all, but only since it
 * started; they overlap, so the longer of the two counts.
 */
export function workedSeconds(times: SessionTimes | undefined, until: number, waits: readonly Wait[]): number | undefined {
  const ended = num(times?.agentSeconds)
  const t = times?.turn
  const start = num(t?.startedAt)
  if (!t || start === undefined) return ended === undefined ? undefined : Math.max(0, Math.floor(ended))
  const said = (num(t.waitedMs) ?? 0) + Math.max(0, until - (num(t.waitingSince) ?? until))
  const seen = waits.reduce((sum, w) => sum + Math.max(0, Math.min(w.to ?? until, until) - Math.max(w.from, start)), 0)
  const running = Math.max(0, until - start - Math.max(said, seen))
  return Math.max(0, Math.floor((ended ?? 0) + running / 1000))
}
