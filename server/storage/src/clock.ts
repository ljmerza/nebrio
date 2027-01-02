/** The clock, handed in so tests can move time. Milliseconds since 1970 on the server's clock (`At`). */
import type { At } from "../../../contract/ts/common.ts"

export interface Clock {
  now(): At
}

export const systemClock: Clock = { now: () => Date.now() }

export const SECOND = 1000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
