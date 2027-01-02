/**
 * Helpers that only carry an isolated session's report (PROTOCOL §11.3). They are known by the ticket of the call that was turned, with the
 * agent's own ids in it, and never by a name: any helper may be called so.
 *
 * One is left out of the activity and the board as soon as its session, or its entry in the line, is there; until then it is the one row.
 */
import type { TurnedCallsStore } from "../../storage/src/index.ts"
import type { GoBetweens, Turned } from "./ports.ts"
import { helperKey } from "./tool-calls.ts"

export type Tickets = Pick<TurnedCallsStore, "list">

/** Over the storage's tickets. */
export function turnedCalls(tickets: Tickets): GoBetweens {
  return {
    of(sessionId, helper) {
      const id = helperKey(helper.helperId)
      // Bound to its helper at the first step; before that the call that started it tells.
      const c = tickets.list().find((t) => t.askedIn === sessionId && ((t.goBetween !== undefined && helperKey(t.goBetween) === id) || (helper.callId !== undefined && t.toolUseId === helper.callId)))
      if (!c) return undefined
      const out: Turned = {}
      if (c.sessionId !== undefined) out.sessionId = c.sessionId
      else if (c.waitId !== undefined) out.waitId = c.waitId
      return out
    },
  }
}
