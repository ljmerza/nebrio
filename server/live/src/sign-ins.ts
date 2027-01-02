/**
 * An agent's own sign-in ends with the device that began it (SAFETY.md TS-19). The core sees to it by the requests alone, so no piece can forget to.
 */
import { randomBytes } from "node:crypto"
import type { AnyRequest, Dispatcher, RequestType } from "../../codec/src/index.ts"
import { Afterwards, type Call } from "./call.ts"
import type { RequestContext } from "./handlers.ts"
import { SIGN_IN_OVER_MS } from "./limits.ts"
import type { Report, Timer } from "./ports.ts"
import type { Removals } from "./removals.ts"

type Stop = "accounts.signin.stop" | "signin.cancel"

/** The requests that begin one, each with the one that ends it. */
const HOW_IT_STOPS: Partial<Record<RequestType, Stop>> = {
  "accounts.add": "accounts.signin.stop",
  "accounts.signin": "accounts.signin.stop",
  "signin.start": "signin.cancel",
}

/** The attempt a reply names, if it names one. */
export const attemptIn = (reply: unknown): string | undefined => {
  const id = (reply as { ok?: { attemptId?: unknown } } | null | undefined)?.ok?.attemptId
  return typeof id === "string" ? id : undefined
}

/** What of the core it takes to end one. */
interface Through {
  /** Counts as work still going on until it is over. */
  atWork(work: Promise<unknown>): void
  dispatcher: Dispatcher<Call>
  removals: Removals
  report: Report
  safely(fn: () => void, where: string): void
  timer: Timer
}

export class SignIns {
  readonly #o: Through

  constructor(o: Through) {
    this.#o = o
  }

  /**
   * `real` is the handler of a `type` at work for a device; `before` are the attempts there were already. Once it names its attempt, that attempt ends
   * with the device: also when the device was removed meanwhile, and when the answer comes after the request was given up. One that was there before is
   * somebody else's, or is seen to already.
   */
  watch(deviceId: string, type: RequestType, real: Promise<unknown>, before: ReadonlySet<string>): void {
    const stop = HOW_IT_STOPS[type]
    if (stop === undefined) return
    let gone = false
    let attemptId: string | undefined
    const unwatch = this.#o.removals.openUntilRemoved(deviceId, () => {
      gone = true
      if (attemptId !== undefined) this.#end(deviceId, stop, attemptId)
    })
    real.then((reply) => {
      const id = attemptIn(reply)
      if (id === undefined || before.has(id)) return unwatch()
      if (gone) return this.#end(deviceId, stop, id)
      attemptId = id
      this.#o.timer.after(SIGN_IN_OVER_MS, unwatch)
    }, unwatch)
  }

  /** Ends an attempt through the handler an app's request would reach, within this very call. Harmless if it is over (PROTOCOL.md §11.5). */
  #end(deviceId: string, type: Stop, attemptId: string): void {
    const { dispatcher, report, atWork, safely } = this.#o
    const requestId = `core-${randomBytes(9).toString("base64url")}`
    const none = (): never => {
      throw new Error("there is no connection behind this request")
    }
    const after = new Afterwards(safely)
    const ctx: RequestContext = {
      deviceId, connectionId: "", requestId,
      ask: none, follow: none, unfollow: () => false, followChanges: () => null, unfollowChanges: () => false,
      afterAnswer: (fn) => after.add(fn),
    }
    atWork(dispatcher.run({ type, requestId, attemptId } as AnyRequest, { ctx }).then((reply) => {
      if (reply.ok === undefined) report({ kind: "sign_in_not_ended", type })
      after.begin()
    }))
  }
}
