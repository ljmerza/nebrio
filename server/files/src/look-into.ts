/**
 * Where an agent's look-up leads, and whether the person may be offered to stop being asked about that folder (PROTOCOL §6.4, "What one yes to
 * looking covers"). The agent reads by itself and by its own rules; here is only judged how far one yes of the person's may reach.
 *
 * - Every link is followed first. A closed place (LISTS 1), a name of a secret (LISTS 2) or a folder of a program's under a dot in the home folder
 *   means: ask each time. So does whatever isn't known.
 * - A search reads what lies beneath without naming it, so the folder is gone through for such names. That ends after `entries` names or `ms`, and a
 *   folder that isn't known to its end is one that isn't known.
 */
import * as path from "node:path"
import { readdir } from "node:fs/promises"
import type { Judge } from "./judge.ts"
import { CLOSED_ANYWHERE, HOME_CLOSED, containsClosedRun, secretName } from "./names.ts"
import { LOOK_INTO } from "./values.ts"

export interface LookedInto {
  within: string
  /** Home, or a folder home lies in. */
  tooWide: boolean
}

/** `own`: the folder the session works in, open to it even under a dot. `reads`: what is in the files is read, not only their names. */
export async function looksInto(judge: Judge, asked: string, o: { reads: boolean; own?: string }): Promise<LookedInto | null> {
  if (!path.isAbsolute(asked) || asked.includes("\0") || judge.alwaysClosed(asked) !== null) return null
  // A Mac would ask its user about some folders: nobody sits there to answer.
  const led = await judge.resolveOpen(asked, false)
  if (led.kind !== "ok" || judge.alwaysClosed(led.real) !== null) return null
  const folder = led.stat.isDirectory()
  const within = folder ? led.real : path.dirname(led.real)
  if (holds(within, judge.home)) return { within, tooWide: true }
  if (judge.programsOwn(led.real, o.own) || judge.alwaysClosed(within) !== null) return null
  if (folder && !(await nothingClosedBeneath(judge, within, o.reads))) return null
  return { within, tooWide: false }
}

const holds = (folder: string, p: string): boolean => {
  const [f, inner] = [folder.toLowerCase(), p.toLowerCase()]
  return f === "/" || inner === f || inner.startsWith(`${f}/`)
}

async function nothingClosedBeneath(judge: Judge, top: string, reads: boolean): Promise<boolean> {
  for (const place of [...judge.closedPlaces(), ...HOME_CLOSED.map((p) => path.join(judge.home, p))]) if (holds(top, place)) return false
  if (!reads) return true
  const until = performance.now() + LOOK_INTO.ms
  const folders = [top]
  let seen = 0
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    // One that can't be read by this user can't be searched by the agent either, but then the search says so and nothing is lost by asking.
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => null)
    if (entries === null) return false
    seen += entries.length
    if (seen > LOOK_INTO.entries || performance.now() > until) return false
    const parts = path.relative(top, dir).split("/")
    for (const e of entries) {
      if (secretName(e.name) || containsClosedRun([...parts, e.name], CLOSED_ANYWHERE)) return false
      // A search doesn't follow links, so what they lead to isn't beneath.
      if (e.isDirectory()) folders.push(path.join(dir, e.name))
    }
  }
  return true
}
