/**
 * The core's numbers, each in one place with what it rests on. What has a constant in the codec is that one:
 * the protocol's number, the largest frames, how long a handler may take, a repeat is known and a yes is good.
 */
import { limits, type RequestType } from "../../codec/src/index.ts"
import type { closeCodes } from "../../../contract/ts/server-model.ts"

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS

// ---- the connection ----------------------------------------------------------------------------------------------------

/** The slow way's answer takes 10 s at the most, and then the app has one small frame to send, for which there are 2 more. With 10 at both ends whoever just got through would be hung up on. */
export const HELLO_DEADLINE_MS = 12 * SECOND_MS
/** Home routers forget a quiet connection after some minutes; 40 s stays well inside, and is 90 short sends an hour. */
export const BEAT_MS = 40 * SECOND_MS
/** Two beats missed and 10 s for the slow way. */
export const SILENCE_MS = 90 * SECOND_MS
/** After its `tick` an app hears something within this (PROTOCOL.md §3.1): it asks whether the connection still lives, and may ask as often as it likes. */
export const TICK_ANSWER_MS = SECOND_MS
/** One whole picture, which a poor network takes half a minute for, and what changes behind it in that time, 2 MiB at the busiest. Whoever is further behind is there sooner with a new picture. */
export const BACKLOG_MAX_BYTES = limits.SERVER_FRAME_MAX_BYTES + 2 * 1024 * 1024

type CloseCode = (typeof closeCodes)[number]

/** By who acts next: with 41xx the app comes again by itself, with 43xx the person must. The way in has the others. */
export const CLOSE = {
  /** The server restarts or is updated. */
  stopping: 4110,
  /** More is queued than `BACKLOG_MAX_BYTES`. */
  tooFarBehind: 4120,
  /** Nothing heard for `SILENCE_MS`, or no `hello` within `HELLO_DEADLINE_MS`. */
  silent: 4130,
  /** The app speaks another protocol number. */
  versions: 4320,
  /** A frame from the app over its limit: not even its `requestId` may be trusted (PROTOCOL.md §1.7). */
  moreThanAFrame: 1009,
  /** Something broke here, or the first frame was another than `hello` (PROTOCOL.md §3.1). */
  broke: 1011,
} as const satisfies Record<string, CloseCode>

// ---- how often a unit is sent ------------------------------------------------------------------------------------------

/** How often a session's activity is told: it shows seconds. Its turn, its running calls, what it waits for and what is being fetched or built, too. */
export const SHOWN_IN_SECONDS_MS = SECOND_MS
/** Battery news and devices coming and going (PROTOCOL.md §3.3). */
export const SHOWN_IN_MINUTES_MS = MINUTE_MS
/** A session's repository facts: nobody waits for them (three slow ways). */
export const REPO_FACTS_MS = 30 * SECOND_MS
/** A session's working time alone. Ours: it is shown in minutes. */
export const AGENT_SECONDS_MS = MINUTE_MS
/** A look at a repository: a followed target's view is sent at most so often, */
export const CHANGES_VIEW_MS = 2 * SECOND_MS
/** and a connection follows at most so many. */
export const CHANGES_FOLLOWED_MAX = 4

/** So many notices of the server's own files go in one `server_changed` (`ts/frames.ts`); the rest in the next. */
export const NOTICES_MAX = 10

// ---- inside the server -------------------------------------------------------------------------------------------------

/**
 * How long a request that was answered at its deadline may still keep the next one about the same session waiting. Ours: doing two things to one
 * session at once is worse than waiting, and a handler that hangs must not shut the session for good. A minute outlasts every request but a push, which holds nothing up.
 */
export const ORDER_HOLD_MS = MINUTE_MS
/** How often the computer's time zone is read again. Ours: whoever travels finds the times right within a minute, and it costs nothing. */
export const TIME_ZONE_CHECK_MS = MINUTE_MS
/** Longer than any sign-in lasts (15 minutes without progress): after this it is over, whatever became of it. Ours. */
export const SIGN_IN_OVER_MS = 60 * MINUTE_MS

/** How long a handler may take (PROTOCOL.md §4.3): a little less than the app waits, so that it hears an answer before it gives up. */
export function handlerDeadlineMs(type: RequestType): number {
  if (type === "sealed.work.push") return limits.PUSH_HANDLER_DEADLINE_MS
  return limits.SLOW_REQUESTS.includes(type) ? limits.SLOW_HANDLER_DEADLINE_MS : limits.HANDLER_DEADLINE_MS
}
