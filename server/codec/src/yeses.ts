/**
 * Getting a yes from a person, and making sure it counts for one thing only (PROTOCOL.md §4.4, §11.17).
 *
 * It counts for the device that was asked, for the same request to the last field, for what the words said would
 * happen, for five minutes and one use. If the state of things has moved so that other words would be shown, they are
 * shown, and the old yes is worth nothing (SAFETY.md TS-65). The same goes for whatever else arrives as `confirmed`:
 * the answer is a question.
 *
 * Two yeses for one request are asked for in turn, the later question carrying the earlier answer; a device may also
 * send all at once.
 *
 * They live in memory. The server starts again, and so does the asking.
 */
import { createHash } from "node:crypto"
import type { AtStake, Confirmation, ConfirmationKind, DeviceId, Refusal } from "../../../contract/ts/common.ts"
import { requestDigest } from "./inbound.ts"
import { YES_LIFE_MS, YESES_PER_DEVICE_MAX } from "./limits.ts"
import type { Clock, NewSecretId } from "./ports.ts"
import { SAYS } from "./refusals.ts"
import { requestMayAskFor, type AnyRequest, type RefusalOf } from "./requests.ts"

/** What needs a yes, as the person is shown it. */
export interface Question {
  kind: ConfirmationKind
  /** What will happen. */
  says: string
  /** The exact command or change, whole. */
  command?: string
  warning?: string
  /**
   * For `skip_asking_mode`: what it means here and now. The yes isn't bound to it: a session at work changes files between the question and the
   * answer, and a person who was asked again for each would never get through.
   */
  atStake?: AtStake
}

export interface Yeses {
  /**
   * `undefined`: every one of `questions` has its yes, and all of them are used up now: go on. Otherwise the refusal
   * that asks for the first that has none; nothing is used up then. `questions` in the order in which they are asked.
   */
  ask(deviceId: DeviceId, request: AnyRequest, questions: readonly Question[]): RefusalOf<"needs_confirmation"> | undefined
  /** A device was removed: none of its yeses is good. */
  forget(deviceId: DeviceId): void
}

interface Offered {
  id: string
  /** The request's fields. */
  request: string
  /** What was shown, and what had a yes when it was. */
  shown: string[]
  /** The tokens of those that had one: used up together with this. */
  carries: string[]
  expiresAt: number
}

/** The one thing that was shown. The parts are written as JSON, so no two different questions run into one text. */
const shownDigest = (q: Question): string => createHash("sha256").update(JSON.stringify([q.kind, q.says, q.command ?? null, q.warning ?? null])).digest("hex")

export function createYeses(options: { clock: Clock; newId: NewSecretId }): Yeses {
  const { clock, newId } = options
  const devices = new Map<DeviceId, Map<string, Offered>>()

  function ask(deviceId: DeviceId, request: AnyRequest, questions: readonly Question[]): RefusalOf<"needs_confirmation"> | undefined {
    for (const q of questions) {
      if (!requestMayAskFor(request, q.kind)) throw new Error(`${request.type} doesn't ask for ${q.kind}`)
    }
    const now = clock.now()
    const digest = requestDigest(request)
    const offered = devices.get(deviceId) ?? new Map<string, Offered>()
    for (const [id, o] of offered) if (o.expiresAt <= now) offered.delete(id)
    const given = (request.confirmed ?? []).map((id) => offered.get(id)).filter((o) => o !== undefined && o.request === digest) as Offered[]
    const yes = new Set(given.flatMap((o) => o.shown))
    const next = questions.find((q) => !yes.has(shownDigest(q)))
    if (next === undefined) {
      for (const o of given) for (const id of [o.id, ...o.carries]) offered.delete(id)
      return undefined
    }
    const fresh: Offered = { id: newId(), request: digest, shown: [...yes, shownDigest(next)], carries: given.flatMap((o) => [o.id, ...o.carries]), expiresAt: now + YES_LIFE_MS }
    offered.set(fresh.id, fresh)
    // Oldest first, as a Map keeps them.
    for (const id of offered.keys()) {
      if (offered.size <= YESES_PER_DEVICE_MAX) break
      offered.delete(id)
    }
    devices.set(deviceId, offered)
    const confirmation: Confirmation = { id: fresh.id, kind: next.kind, says: next.says, expiresAt: fresh.expiresAt }
    if (next.command !== undefined) confirmation.command = next.command
    if (next.warning !== undefined) confirmation.warning = next.warning
    if (next.atStake !== undefined) confirmation.atStake = next.atStake
    return { cause: "needs_confirmation", says: SAYS.needsYes, retry: "no", confirmation } satisfies Refusal & { cause: "needs_confirmation" }
  }

  return {
    ask,
    forget(deviceId) {
      devices.delete(deviceId)
    },
  }
}
