/**
 * Give these functions how a schedule repeats, a moment and a zone, and they answer with the moment it goes next, the one it has missed, or the words for it
 * (PROTOCOL §10.2). The hour a person set is one on the wall of the server's zone; everything that comes back is a moment. What time it is now, the caller says.
 */
import type { ScheduleWhen } from "../../codec/src/index.ts"
import { listed } from "./says.ts"
import { AROUND_A_CHANGE, DAY, FURTHEST_DAY, DAY_LEFT_OUT, HOUR, MINUTE, SECOND } from "./values.ts"

/** The forms that go again and again. */
export type Repeating = Extract<ScheduleWhen, { kind: "daily" | "days" | "weekdays" }>
export const repeats = (w: { kind: string }): w is Repeating => w.kind === "daily" || w.kind === "weekdays" || w.kind === "days"

// All that a schedule wants of a zone is how far its clocks stand from UTC at a moment, so that alone is asked for: Node writes it out
// ("7/1/2026, GMT+05:45"). No date is taken apart and put together again.
const DISTANCE = /GMT(?:([+-])(\d\d):(\d\d)(?::(\d\d))?)?$/
/** The writer of each zone met; making one costs more than all the questions a schedule asks of it. */
const writers = new Map<string, Intl.DateTimeFormat>()
function writerOf(zone: string): Intl.DateTimeFormat {
  const kept = writers.get(zone)
  if (kept) return kept
  const made = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
  writers.set(zone, made)
  return made
}

function aheadOfUtc(at: number, zone: string): number {
  const [, side, hours = 0, minutes = 0, seconds = 0] = DISTANCE.exec(writerOf(zone).format(at))!
  const far = Number(hours) * HOUR + Number(minutes) * MINUTE + Number(seconds) * SECOND
  return side === "-" ? -far : far
}

/**
 * The zone to go by. Where the one named isn't in this Node's own list (a system whose zones are newer than Node, a `TZ` with rules written out) it is
 * the one Node itself goes by here: the hour the person reads at the computer, and not Greenwich's, at which nobody who set a time meant it.
 */
export function zoneToGoBy(named: string | undefined): string {
  try {
    if (named && writerOf(named)) return named
  } catch {
    // Not in its list.
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

/** What the wall shows at a moment, to the second, held as if it were UTC: then days and weeks can be counted without the zone. */
export const localAt = (at: number, zone: string): number => at - (at % SECOND) + aheadOfUtc(at, zone)

/** "HH:MM" of a moment in the zone. */
export const hourAndMinute = (at: number, zone: string): string => new Date(localAt(at, zone)).toISOString().slice(11, 16)

/**
 * The moment of a wall-clock time (given as if UTC). A time a day skips or has twice goes 24 hours after the same time of the day
 * before, which is what the offset from before the change gives: a skipped 01:30 goes at 02:30, a repeated one at the first of the two (RFC 5545
 * §3.3.5). Null on a day the place left out.
 */
export function momentOf(local: number, zone: string): number | null {
  const before = aheadOfUtc(local - AROUND_A_CHANGE, zone)
  const after = aheadOfUtc(local + AROUND_A_CHANGE, zone)
  if (localAt(local - before, zone) === local) return local - before
  if (localAt(local - after, zone) === local) return local - after
  return after - before >= DAY_LEFT_OUT ? null : local - before
}

const goesOn = (w: Repeating, isoDay: number): boolean => w.kind === "daily" || (w.kind === "weekdays" ? isoDay <= 5 : w.days.includes(isoDay))

/** The first moment after `after` (never `after` itself), or null when there is none: a form without a day. */
export function nextMoment(w: Repeating, after: number, zone: string): number | null {
  const [h, m] = w.time.split(":").map(Number) as [number, number]
  const today = Math.floor(localAt(after, zone) / DAY) * DAY
  // From yesterday (a time just before midnight can fall after it, past a gap); a week and a day left out beyond.
  for (let i = -1; i <= FURTHEST_DAY; i++) {
    const day = today + i * DAY
    if (!goesOn(w, new Date(day).getUTCDay() || 7)) continue
    const at = momentOf(day + h * HOUR + m * MINUTE, zone)
    if (at !== null && at > after) return at
  }
  return null
}

/** From `first` (a moment, or anything before one) up to `now`: the latest moment, the only one that can still go; null: none came. */
export function latestMissed(w: Repeating, first: number, now: number, zone: string): number | null {
  // A week and a day hold at least one moment of every form.
  let got: number | null = null
  for (let t = Math.max(first, now - 8 * DAY) - 1; ; ) {
    const n = nextMoment(w, t, zone)
    if (n === null || n > now) return got
    got = t = n
  }
}

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

/** How often, in words that begin a sentence: "Daily at 23:40". */
export function whenWords(w: ScheduleWhen, zone: string): string {
  switch (w.kind) {
    case "daily": return `Daily at ${w.time}`
    case "weekdays": return `Monday to Friday at ${w.time}`
    case "days": return `Every ${listed([...w.days].sort((a, b) => a - b).map((d) => DAY_NAMES[d - 1]!))} at ${w.time}`
    case "at": return `Once, on ${new Date(localAt(w.at, zone)).toISOString().slice(0, 10)} at ${hourAndMinute(w.at, zone)},`
    case "limit_lifts": return "Once, when the limit lifts,"
    default: return "At its time"
  }
}
/** When that is, inside a sentence: "at 23:40". */
export function atWords(w: ScheduleWhen, zone: string): string {
  if (repeats(w)) return `at ${w.time}`
  return w.kind === "at" ? `at ${hourAndMinute(w.at, zone)}` : "then"
}
