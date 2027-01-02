/**
 * Moments as Claude Code writes them in words (recorded): an hour alone, with minutes, with month and day before it
 * (`Aug 31, 4pm`) or with the year too (`Aug 31, 2027, 10:45pm`), usually with the zone's name in round brackets behind. Read to the minute; what
 * can't be read is `undefined`, never a guess: a session goes on by it.
 */
import { DAY, MINUTE } from "./limits.ts"

/** A time of day just past is meant so: the sentence was written before it, and is read after. */
const JUST_PAST = 5 * MINUTE

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

/** What the clocks of a zone show at a moment, as if that were UTC's; whole seconds. Undefined for a zone Node doesn't know. */
function shownIn(zone: string | undefined, at: number): number | undefined {
  try {
    // Swedish writes a moment as ISO 8601 does: `2027-08-31 22:45:00`.
    const words = new Intl.DateTimeFormat("sv-SE", { ...(zone ? { timeZone: zone } : {}), dateStyle: "short", timeStyle: "medium" }).format(at)
    return Date.parse(`${words.replace(" ", "T")}Z`)
  } catch {
    return undefined
  }
}

/** The moment at which a zone's clocks show this. */
function whenShown(zone: string | undefined, y: number, mo: number, d: number, h: number, mi: number): number | undefined {
  const wanted = Date.UTC(y, mo, d, h, mi)
  let at = wanted
  // Off by the zone's distance from UTC, and once more where its clocks were changed in between.
  for (let look = 0; look < 2; look++) {
    const shows = shownIn(zone, at)
    if (shows === undefined) return undefined
    at += wanted - shows
  }
  return at
}

/** The wall date in a zone at `utcMs`. */
function wallDate(zone: string | undefined, utcMs: number): { y: number; mo: number; d: number } | undefined {
  const shows = shownIn(zone, utcMs)
  if (shows === undefined) return undefined
  const t = new Date(shows)
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth(), d: t.getUTCDate() }
}

/**
 * The next moment after `now` that `<time>` or `<time> (<zone>)` can mean. A limit's end lies ahead, or a few minutes
 * back at the most. Undefined: not a time this can read.
 */
export function readMoment(words: string, now: number, defaultZone?: string): number | undefined {
  const m = /^\s*(?:(?<mon>[A-Za-z]{3})[a-z]*\.?\s+(?<day>\d{1,2})(?:,\s*(?<year>\d{4}))?,?\s+(?:at\s+)?)?(?<h>\d{1,2})(?::(?<mi>\d{2}))?\s*(?<ap>am|pm)?\s*(?:\((?<zone>[^)]{1,64})\))?\s*$/i.exec(words)
  if (!m?.groups) return undefined
  const g = m.groups
  let h = Number(g.h)
  const mi = g.mi ? Number(g.mi) : 0
  if (mi > 59) return undefined
  if (g.ap) {
    if (h < 1 || h > 12) return undefined
    h = (h % 12) + (g.ap.toLowerCase() === "pm" ? 12 : 0)
  } else if (h > 23 || !g.mi) return undefined
  const zone = g.zone?.trim() || defaultZone
  if (g.zone && shownIn(zone, now) === undefined) return undefined
  if (g.mon) {
    const mo = MONTHS.indexOf(g.mon.slice(0, 3).toLowerCase())
    if (mo < 0) return undefined
    const day = Number(g.day)
    if (day < 1 || day > 31) return undefined
    const today = wallDate(zone, now)
    if (!today) return undefined
    let y = g.year ? Number(g.year) : today.y
    let at = whenShown(zone, y, mo, day, h, mi)
    // No year is said. If the date would then be over for more than a day, the coming year's is meant, as limits end soon.
    if (!g.year && at !== undefined && at < now - DAY) {
      y += 1
      at = whenShown(zone, y, mo, day, h, mi)
    }
    return at
  }
  const today = wallDate(zone, now)
  if (!today) return undefined
  const at = whenShown(zone, today.y, today.mo, today.d, h, mi)
  // A time of day already past (by more than a few minutes) is tomorrow's. The day after a month's last is the next month's first.
  return at !== undefined && at < now - JUST_PAST ? whenShown(zone, today.y, today.mo, today.d + 1, h, mi) : at
}

/** Finds `resets <when>` (or `at <when>`) in a sentence and reads it. */
export function momentIn(text: string, now: number, after: RegExp = /\b(?:resets|reset at|at)\s+/i): number | undefined {
  const re = new RegExp(after.source + /((?:[A-Za-z]{3}[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?,?\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)?(?:\s*\([^)]{1,64}\))?)/.source, "gi")
  let found: number | undefined
  for (const m of text.matchAll(re)) {
    const at = readMoment(m[1]!, now)
    if (at !== undefined) found = at
  }
  return found
}

/** `YYYY-MM-DD` of a moment in the server's own zone. */
export function dayInZone(ms: number, zone?: string): string {
  const d = wallDate(zone, ms) ?? { y: new Date(ms).getFullYear(), mo: new Date(ms).getMonth(), d: new Date(ms).getDate() }
  return `${String(d.y).padStart(4, "0")}-${String(d.mo + 1).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`
}

/** The first moment of a server-calendar day. */
export function whenDayBegins(day: string, zone?: string): number {
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number]
  return whenShown(zone, y, mo - 1, d, 0, 0) ?? Date.UTC(y, mo - 1, d)
}

/** The day `n` days after `day`. */
export function addDays(day: string, n: number): string {
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, mo - 1, d + n))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`
}
