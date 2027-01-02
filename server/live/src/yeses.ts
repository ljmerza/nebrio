/**
 * The person's explicit yes (PROTOCOL.md §4.4) for a request while it runs. The codec's `createYeses` makes, binds and uses up the tokens; here is
 * what only the core can know:
 * - a yes given holds until its request ends, so a handler asks again just before it does what can't be undone: the same questions pass, others
 *   (what would happen has changed meanwhile, SAFETY.md TS-65) are asked anew, and none passes once the device was removed;
 * - a request that came to nothing (`busy`, `server_broke`) and is sent again as it was, with the same `requestId`, still has its yes for as long as
 *   that was good: the person answered this very thing, and it wasn't done.
 */
import { createYeses, limits, requestMayAskFor, REQUEST_CONFIRMATION, type AnyRequest, type ConfirmationKind, type Question, type RefusalOf } from "../../codec/src/index.ts"
import type { Clock, NewSecretId, Report } from "./ports.ts"

/** The yeses of one request while it runs. */
export interface Asking {
  /** `undefined`: every question has its yes. Otherwise the answer that asks. */
  ask(questions: readonly Question[]): RefusalOf<"needs_confirmation"> | undefined
  /** The kinds that had their yes. */
  readonly kinds: ReadonlySet<ConfirmationKind>
  /** The request is answered; `done`: with an outcome. */
  end(done: boolean): void
}

export interface AskingByDevice {
  begin(deviceId: string, request: AnyRequest): Asking
  forget(deviceId: string): void
}

/** What was shown, but for what stands at stake at that moment, as in the codec. */
const shown = (q: Question): string => JSON.stringify([q.kind, q.says, q.command ?? null, q.warning ?? null])

export function createAsking(o: { clock: Clock; newId: NewSecretId; isRemoved: (deviceId: string) => boolean; report: Report }): AskingByDevice {
  const yeses = createYeses({ clock: o.clock, newId: o.newId })
  /** Until when each token is good. */
  const goodUntil = new Map<string, number>()
  /** Yeses of requests that came to nothing, by device and request. */
  const unspent = new Map<string, Map<string, { given: Map<string, ConfirmationKind>; until: number }>>()

  function begin(deviceId: string, request: AnyRequest): Asking {
    const mine = unspent.get(deviceId)
    const kept = mine?.get(request.requestId)
    mine?.delete(request.requestId)
    const given = new Map(kept && kept.until > o.clock.now() ? kept.given : [])
    // The token is this one's own or none: the codec's `once` lets no other fields come under one requestId.
    let until = given.size > 0 ? kept!.until : o.clock.now() + limits.YES_LIFE_MS
    let asked: string | undefined

    return {
      ask(questions) {
        if (questions.length === 0) return undefined
        for (const q of questions) {
          if (requestMayAskFor(request, q.kind)) continue
          o.report({ kind: "yes_not_its_own", type: request.type })
          throw new Error("not a yes this request can ask for")
        }
        const kinds = questions.map((q) => q.kind).join(" ")
        if (asked !== undefined && asked !== kinds) {
          o.report({ kind: "yes_asked_in_parts", type: request.type })
          throw new Error("all the yeses of a request are asked for at once")
        }
        asked = kinds
        const removed = o.isRemoved(deviceId)
        if (!removed && questions.every((q) => given.has(shown(q)))) return undefined
        const now = o.clock.now()
        for (const [id, t] of goodUntil) if (t <= now) goodUntil.delete(id)
        const refusal = yeses.ask(deviceId, request, questions)
        if (refusal === undefined) {
          for (const q of questions) given.set(shown(q), q.kind)
          for (const id of request.confirmed ?? []) until = Math.min(until, goodUntil.get(id) ?? until)
          return undefined
        }
        if (removed) yeses.forget(deviceId)
        else goodUntil.set(refusal.confirmation!.id, refusal.confirmation!.expiresAt)
        return refusal
      },
      get kinds() {
        return new Set(given.values())
      },
      end(done) {
        if (done || given.size === 0 || o.isRemoved(deviceId)) return
        const now = o.clock.now()
        const all = unspent.get(deviceId) ?? new Map()
        for (const [id, u] of all) if (u.until <= now) all.delete(id)
        unspent.set(deviceId, all.set(request.requestId, { given, until }))
      },
    }
  }

  return {
    begin,
    forget(deviceId) {
      yeses.forget(deviceId)
      unspent.delete(deviceId)
    },
  }
}

/**
 * The yes this very request can't be done without, where the request alone tells. Whether a change of the choices gives agents more, or somebody is
 * signed in to an account already, depends on what there was: its owner knows. `answered` is the `ok` of a request that was done, where that tells more: a
 * restart that went on as another session did so with another account.
 */
export function yesNeeded(request: AnyRequest, answered?: unknown): ConfirmationKind | undefined {
  switch (request.type) {
    case "sealed.limit.set": return request.limit.kind === "no_limit" ? "sealed_no_limit" : undefined
    case "isolated_note.set": return request.note === "always" ? "isolated_always" : undefined
    case "sealed.kept.discard": return request.what.kind === "copies" && request.what.sessionIds.length > 0 ? "discard_copies" : undefined
    case "isolated_choices.change": return request.change.kind === "old_copies" && request.change.days !== undefined ? "discard_copies" : undefined
    case "accounts.signin": return request.where.kind === "isolated" ? "isolated_signin" : undefined
    case "session.restart": return (answered as { sessionId?: unknown } | undefined)?.sessionId !== undefined ? (request.runsOn !== undefined ? "other_entry" : "other_account") : undefined
    case "session.move_agent": return request.tell.what === "nothing" ? undefined : "hand_over"
    case "session.move_to": return "other_entry"
    case "agent.update.switch": return request.on ? "agent_upkeep_on" : undefined
    case "folders.allow": return (answered as { already?: unknown } | undefined)?.already === false ? "allow_folder" : undefined
    default: return (REQUEST_CONFIRMATION as Partial<Record<string, ConfirmationKind>>)[request.type]
  }
}
