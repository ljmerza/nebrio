/**
 * Codex's versions: read from what the program prints, and compared. Nothing else is read from that output.
 */
import { VERSION_TEXT_MAX } from "../numbers.ts"

export interface Version {
  major: number
  minor: number
  patch: number
  /** As printed, e.g. `0.164.0` or `0.170.0-alpha.2`. */
  text: string
}

/**
 * The oldest Codex that is driven. What this server says to it, and what it takes for an answer, can be held against something anybody can read again:
 * 0.164.0 is the lowest release whose source is public at a tag of its own (`rust-v0.164.0`) and whose types the program itself wrote down
 * (recorded). Of an older one there are only notes of single tries. An answer to an ask could then go to another
 * command than the one the person read, and no source would say so beforehand.
 *
 * Whoever wants an older one driven measures it first: the shared server and its socket (2.1, 2.2), a turn from start to end (4.4), an open ask that is
 * sent again to whoever joins anew (5).
 */
export const OLDEST_DRIVEN = "0.164.0"
/** The newest that the facts describe (looked at on 2026-12-24). Newer ones are driven as well: what they say that isn't known is passed over. */
export const NEWEST_KNOWN = "0.169.0"

const VERSION = /(?:^|[\s/v])(\d{1,4})\.(\d{1,4})\.(\d{1,6})(-[0-9A-Za-z.-]{1,40})?(?=$|[\s);,])/

/** Finds the first version somewhere in a text, such as `0.163.0` behind `codex-cli `, `0.169.0` in a `userAgent` like `client/0.169.0 (…)`, or `0.164.0` alone. */
export function parseVersion(text: string | null | undefined): Version | undefined {
  if (typeof text !== "string" || text.length > VERSION_TEXT_MAX) return undefined
  const m = VERSION.exec(text)
  if (!m) return undefined
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3])
  return { major, minor, patch, text: `${major}.${minor}.${patch}${m[4] ?? ""}` }
}

/** Out of what `codex --version` prints (`codex-cli 0.163.0`), the version. What else stands there doesn't matter. */
export function parseCliVersion(said: string): Version | undefined {
  for (const line of said.split(/\r?\n/)) {
    const t = line.trim()
    if (/^codex(-cli)?\s/i.test(t)) return parseVersion(t.replace(/^codex(-cli)?/i, ""))
  }
  return undefined
}

/** Negative when a is older than b. A pre-release counts as older than its release. */
export function compareVersions(a: Version | string, b: Version | string): number {
  const x = typeof a === "string" ? parseVersion(a) : a
  const y = typeof b === "string" ? parseVersion(b) : b
  if (!x || !y) return 0
  if (x.major !== y.major) return x.major - y.major
  if (x.minor !== y.minor) return x.minor - y.minor
  if (x.patch !== y.patch) return x.patch - y.patch
  const xp = x.text.includes("-")
  const yp = y.text.includes("-")
  return xp === yp ? 0 : xp ? -1 : 1
}

export type VersionStanding = "known" | "newer" | "too_old"

export function standing(v: Version): VersionStanding {
  if (compareVersions(v, OLDEST_DRIVEN) < 0) return "too_old"
  if (compareVersions(v, NEWEST_KNOWN) > 0) return "newer"
  return "known"
}
