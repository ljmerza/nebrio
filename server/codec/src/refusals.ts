/**
 * Refusals the codec itself makes, and help for handlers to make theirs. Every `says` here is a fixed sentence: nothing
 * from the request, the handler or an error is ever put into a refusal (SAFETY.md CS-45, CS-55).
 */
import type { Refusal, RefusalCause, RetryAdvice } from "../../../contract/ts/common.ts"
import { SEALED_PLACES } from "./limits.ts"
import type { RefusalOf } from "./requests.ts"

/** Fixed sentences, one per cause the codec gives. */
export const SAYS = {
  invalid: "The request couldn't be read.",
  invalidField: "A field of the request isn't right.",
  overTheMost: "That is larger than the server takes.",
  serverTooOld: "Update the server: what the app asks for came later than it.",
  serverBroke: "A fault in the server stopped this.",
  noAnswer: "The server had its time to answer and said nothing.",
  versionMismatch: "The versions of the app and the server don't fit.",
  /** SAFETY.md NS-11: an answer a notification may not give. */
  notFromNotification: "That answer can't be given from a notification; open it in the app.",
  /** PROTOCOL.md §11.12: no internet and another provider don't go together. */
  onlyTheMaker: "Without internet it can only use the agent's own maker, and this start names another provider.",
  /** PROTOCOL.md §11.13, SAFETY.md TS-62: a preset for agents never has the home network. */
  homeNetworkNotForAgents: "Agents never start sessions that reach your home network. Keep this preset for yourself.",
  /** PROTOCOL.md §11.1, SAFETY.md TS-1: the slider's stops, from the contract's own list. */
  notAStop: `It can be ${SEALED_PLACES.join(", ")} or no limit.`,
  /** PROTOCOL.md §11.17: its own browser goes only with all of the internet. */
  noBrowserWithLess: "Its own browser needs all of the internet, and this start reaches less.",
  /** PROTOCOL.md §4.4: above what is asked, which says the rest. */
  needsYes: "This needs your approval.",
} as const

/** The longest `field` a refusal carries (the contract's reader allows 80). */
const FIELD_MAX = 80

/** Turns a reader path (`$.firstMessage.text`) into a refusal's `field` (`firstMessage.text`), or undefined for the root. */
export function fieldOf(path: string): string | undefined {
  let f = path.startsWith("$") ? path.slice(1) : path
  if (f.startsWith(".")) f = f.slice(1)
  if (f === "") return undefined
  return f.length > FIELD_MAX ? f.slice(0, FIELD_MAX) : f
}

export function invalid(path?: string, says?: (typeof SAYS)[keyof typeof SAYS]): RefusalOf<"invalid"> {
  const field = path === undefined ? undefined : fieldOf(path)
  return field === undefined
    ? { cause: "invalid", says: says ?? SAYS.invalid, retry: "no" }
    : { cause: "invalid", says: says ?? SAYS.invalidField, retry: "no", field }
}

export function overTheMost(limit: number, limitUnit: "accounts" | "bytes" | "characters" | "files" | "per_hour" | "schedules" | "waiting", size?: number): RefusalOf<"too_large"> {
  const r: RefusalOf<"too_large"> = { cause: "too_large", says: SAYS.overTheMost, retry: "no", limit, limitUnit }
  if (size !== undefined) r.size = size
  return r
}

/**
 * What is refused whatever is confirmed; `field` is where. No retry: it never will be. `says` is one of the fixed
 * sentences: an answer a notification may not give (SAFETY.md NS-11) unless another is named.
 */
export function forbidden(path?: string, says: (typeof SAYS)[keyof typeof SAYS] = SAYS.notFromNotification): RefusalOf<"forbidden"> {
  const field = path === undefined ? undefined : fieldOf(path)
  return field === undefined
    ? { cause: "forbidden", says, retry: "no" }
    : { cause: "forbidden", says, retry: "no", field }
}

export function serverTooOld(): RefusalOf<"server_too_old"> {
  return { cause: "server_too_old", says: SAYS.serverTooOld, retry: "no", update: "server" }
}

export function serverBroke(retry: RetryAdvice = "now"): RefusalOf<"server_broke"> {
  return { cause: "server_broke", says: SAYS.serverBroke, retry }
}

/** A handler that didn't answer in time. Not an outcome, so a repeat is tried again (PROTOCOL.md §4.2). */
export function noAnswer(): RefusalOf<"server_broke"> {
  return { cause: "server_broke", says: SAYS.noAnswer, retry: "now" }
}

/** `version_mismatch` with which side should update (PROTOCOL.md §2.2, §7). */
export function versionMismatch(update: "app" | "server"): RefusalOf<"version_mismatch"> {
  return { cause: "version_mismatch", says: SAYS.versionMismatch, retry: "no", update }
}

/**
 * Builds a refusal for a handler: `refuse("busy", "The session is working.", "later")`. The cause is kept as its
 * literal type, so a handler's table entry only accepts causes PROTOCOL.md lists for it.
 */
export function refuse<C extends RefusalCause>(cause: C, says: string, retry: RetryAdvice = "no", detail: Omit<Refusal, "cause" | "retry" | "says"> = {}): { refused: RefusalOf<C> } {
  return { refused: { ...detail, cause, says, retry } }
}

/** A handler's success: `ok({ done: true, already: false })`. */
export function ok<T>(value: T): { ok: T } {
  return { ok: value }
}

/**
 * The HTTP status for a refusal in an HTTP body (PROTOCOL.md §2.2 `http.refusal`). `server_broke` with `retry: later`
 * is 503 (STORAGE.md §2.3); a cause this version doesn't know is 400.
 */
export function httpStatusOf(refusal: Pick<Refusal, "cause" | "retry">): number {
  switch (refusal.cause) {
    case "invalid": return 400
    case "device_unknown": case "certificate_needed": return 401
    case "code_wrong": case "forbidden": case "file_refused": return 403
    case "gone": return 404
    case "busy": case "moved": case "no_code_showing": case "not_controllable": case "stale": return 409
    case "code_spent": return 410
    case "too_large": return 413
    case "version_mismatch": return 426
    case "wait_first": case "too_many_codes": return 429
    case "machine_cannot": case "server_too_old": return 501
    case "server_broke": return refusal.retry === "later" ? 503 : 500
    default: return 400
  }
}
