/**
 * The isolated part of a session's card, from its three sources: the record on disk, what the parts that run it hand in, and what changes
 * while it runs. Every text in it is guarded (`sealedOf`), and the door's counting goes out only now and then.
 */
import type { Decided } from "./decide.ts"
import { REACHED_EVERY } from "./limits.ts"
import type { RecordSource, Report } from "./ports.ts"
import type { Dossier } from "./dossier.ts"
import type { Parts } from "./sessions.ts"
import { joinSealed, sealedOf } from "./summary.ts"

/** The whole part as it is now; what of it can't be said is told to the log once, by its name. */
export function isolatedPart(r: Dossier, records: RecordSource, report: Report): Parts["sealed"] | undefined {
  const of = [records.get(r.id), r.parts.sealed, r.parts.sealedRun]
  if (r.sealed?.of.every((x, i) => x === of[i])) return r.sealed.is
  const bad = new Set<string>()
  const whole = joinSealed(...(of as Parameters<typeof joinSealed>))
  const is = whole && sealedOf(whole, (field) => bad.add(field))
  for (const field of bad) if (!r.sealed?.bad.includes(field)) report({ kind: "part_ignored", part: `sealed.${field}`, why: "bad_value" })
  r.sealed = { of, is, bad: [...bad] }
  return is
}

/**
 * The part as the card says it now. The door counts all the time; what it reached goes out at the end of a turn, once a minute while it
 * works, and when it ended, and what it tried only at a turn's end and at its own (PROTOCOL §9).
 */
export function isolatedNow(r: Dossier, sealed: Parts["sealed"] | undefined, state: Decided, open: boolean, now: number): Parts["sealed"] | undefined {
  if (!sealed) {
    r.counted = undefined
    return undefined
  }
  const was = r.counted
  const ended = sealed.overBecause !== undefined
  const hold = was !== undefined && state.kind !== "at_rest" && !(was.open && !open) && !(ended && !was.ended)
  const again = !hold || was.reached === undefined || now - was.at >= REACHED_EVERY || now < was.at
  const reached = again ? sealed.reached : was.reached
  const tried = hold ? was.tried : sealed.tried
  r.counted = { at: again && reached !== was?.reached ? now : (was?.at ?? now), open, ended, reached, tried }
  if (reached === sealed.reached && tried === sealed.tried) return sealed
  const out = { ...sealed }
  if (reached) out.reached = reached
  else delete out.reached
  if (tried) out.tried = tried
  else delete out.tried
  return out
}
