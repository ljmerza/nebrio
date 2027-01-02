/**
 * `continuations.json` (STORAGE §2.6): every arrangement to go on or not, and sign-in rounds already used.
 *
 * Fails safe: missing, damaged or unreadable → no arrangements, so **nothing continues by itself**. A continuation is
 * made only after `claim()` has put it on disk; a stop after the claim and before continuing means no continuation
 * (never two). At most one for each stop. Only `by_itself` without `agentDoes` is claimed: what the agent has promised is the
 * agent's, and where something is left for the person to do, their word comes first. Variants this version doesn't know are kept and never acted on.
 *
 * Limits: an arrangement is dropped once `keepUntil` has passed (the caller sets `ARRANGEMENT_FOR`, or `OFFER_FOR` where it
 * is offered to the person); a claim keeps it as long as the time counts as going round in circles. Sign-in rounds: a day.
 */
import type { ContinuationsFile } from "../../../../contract/ts/storage.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { continuationsShape } from "../shapes.ts"
import { CIRCLE_WITHIN, SIGN_IN_ROUND_FOR } from "../limits.ts"

export const CONTINUATIONS = "continuations.json"

export type Arrangement = ContinuationsFile["arrangements"][number]

/** From when Nebrio itself sends it on; 0: as soon as the way is clear. `null`: it doesn't (also what the agent does by itself, and what this version doesn't know). */
function goesOnAt(a: Arrangement): number | null {
  const c = a.whatNext as { kind?: unknown; at?: unknown }
  if (c.kind !== "by_itself" || a.agentDoes !== undefined) return null
  return typeof c.at === "number" ? c.at : c.at === undefined ? 0 : null
}

function wentOn(a: Arrangement, from: number): boolean {
  return a.claimedAt !== undefined || (from > 0 && a.continuedAt.some((t) => t >= from))
}

export class ContinuationsStore extends OverFile<JsonStore<ContinuationsFile>> {
  static async open(folder: StateFolder): Promise<ContinuationsStore> {
    return new ContinuationsStore(
      await JsonStore.open<ContinuationsFile>(folder, {
        file: CONTINUATIONS,
        mode: 0o600,
        shape: continuationsShape,
        empty: () => ({ format: 1, arrangements: [], signInRounds: [] }),
        limit: (d, now) => {
          keepWhere(d.arrangements, (a) => a.keepUntil > now)
          keepWhere(d.signInRounds, (r) => now - r.at < SIGN_IN_ROUND_FOR)
        },
      }),
    )
  }

  get(sessionId: string): Arrangement | undefined {
    const now = this.store.folder.clock.now()
    return this.store.get().arrangements.find((a) => a.sessionId === sessionId && a.keepUntil > now)
  }

  list(): readonly Arrangement[] {
    const now = this.store.folder.clock.now()
    return this.store.get().arrangements.filter((a) => a.keepUntil > now)
  }

  /**
   * Records the arrangement for a session (one per session). For the same stop, the continuations already made are
   * kept; for a new stop the caller passes its own `continuedAt` (the looping guard's run).
   */
  arrange(a: Arrangement): Promise<void> {
    return this.store.update((d) => {
      const i = d.arrangements.findIndex((x) => x.sessionId === a.sessionId)
      const next = structuredClone(a)
      if (i >= 0) {
        const cur = d.arrangements[i]!
        if (cur.stopId === a.stopId && cur.claimedAt !== undefined) next.claimedAt = cur.claimedAt
        if (cur.stopId === a.stopId) next.continuedAt = [...new Set([...cur.continuedAt, ...a.continuedAt])].sort((x, y) => x - y)
        d.arrangements.splice(i, 1)
      }
      d.arrangements.push(next)
    })
  }

  /** Removes a session's arrangement (the session replied, went, or was taken off). */
  remove(sessionId: string): Promise<boolean> {
    return this.store.update((d) => {
      const n = d.arrangements.length
      keepWhere(d.arrangements, (a) => a.sessionId !== sessionId)
      return d.arrangements.length !== n
    })
  }

  /** Arrangements whose moment has come (one that waits for the way to be clear is among them: whether it is, the caller knows) and that weren't continued yet: only those known to go on by themselves. */
  due(now: number): readonly Arrangement[] {
    return this.list().filter((a) => {
      const at = goesOnAt(a)
      return at !== null && at <= now && !wentOn(a, at)
    })
  }

  /**
   * Claims the continuation of `sessionId`'s stop `stopId` at `at`; resolves `true` once on disk, and only then may the
   * session be continued. `false` when there is no arrangement to go on for it, its moment hasn't come, or it was already
   * continued. A rejection (the disk failed) means: don't continue.
   */
  claim(sessionId: string, stopId: string, at: number): Promise<boolean> {
    return this.store.update((d) => {
      const a = d.arrangements.find((x) => x.sessionId === sessionId && x.stopId === stopId && x.keepUntil > at)
      if (!a) return false
      const w = goesOnAt(a)
      if (w === null || w > at || wentOn(a, w)) return false
      a.continuedAt.push(at)
      a.claimedAt = at
      a.keepUntil = Math.max(a.keepUntil, at + CIRCLE_WITHIN)
      return true
    })
  }

  /** Whether `sessionId` was already continued after sign-in occurrence `occurrence`. */
  continuedAfterSignIn(occurrence: string, sessionId: string): boolean {
    return this.store.get().signInRounds.some((r) => r.occurrence === occurrence && r.continued.includes(sessionId))
  }

  /** Claims continuing `sessionId` after a sign-in; `true` once on disk, `false` if already done in that round. */
  claimSignInRound(occurrence: string, sessionId: string, at: number): Promise<boolean> {
    return this.store.update((d) => {
      let r = d.signInRounds.find((x) => x.occurrence === occurrence)
      if (!r) {
        r = { occurrence, continued: [], at }
        d.signInRounds.push(r)
      }
      if (r.continued.includes(sessionId)) return false
      r.continued.push(sessionId)
      return true
    })
  }
}
