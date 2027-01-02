/** Small things of a session's card that are worked out from its record alone. */
import { readRowId } from "./accounts.ts"
import type { Decided } from "./decide.ts"
import { AGENT_TIME_EVERY, SHORT_ID } from "./limits.ts"
import type { Dossier } from "./dossier.ts"
import type { SummaryInput } from "./summary.ts"
import { workedSeconds } from "./worked.ts"

/** Whether one version of a program comes before another: `2.1.99` before `2.1.345`, its numbers read as numbers (ECMA-402, `numeric`). */
const versions = new Intl.Collator("en", { numeric: true })
export const isOlder = (version: string, than: string): boolean => versions.compare(version, than) < 0

/** A name from Claude Code's process file or job. */
export function otherName(r: Dossier): SummaryInput["otherName"] {
  const f = r.carrier.procFile
  if (f?.name) return { text: f.name, source: f.nameSource === "user" || f.nameSource === "given" ? "given" : "agent" }
  const j = r.carrier.job
  if (j?.name) return { text: j.name, source: "agent" }
  if (j?.initialPrompt) return { text: j.initialPrompt, source: "first_message" }
  return undefined
}

/**
 * Short and unique among `others`: the id's first letters and digits, as many as needed. Of two with one id, the one called by its account
 * too ends in the account's last ones.
 */
export function shortId(r: Dossier, others: readonly Dossier[]): string {
  const plain = (x: string) => x.replace(/[^A-Za-z0-9]/g, "").toLowerCase()
  const ids = others.filter((x) => x.own !== r.own).map((x) => plain(x.own))
  const mine = plain(r.own)
  let s = mine.slice(0, SHORT_ID.most) || r.own.slice(0, SHORT_ID.most)
  for (let n: number = SHORT_ID.least; n <= SHORT_ID.most; n++) {
    if (ids.some((o) => o.startsWith(mine.slice(0, n)))) continue
    s = mine.slice(0, n) || s
    break
  }
  const { accountId } = readRowId(r.id)
  if (accountId === undefined) return s
  const tails = others.filter((x) => x.own === r.own).map((x) => plain(readRowId(x.id).accountId ?? ""))
  const tail = plain(accountId)
  let n = Math.min(SHORT_ID.accountLeast, tail.length)
  while (n < Math.min(SHORT_ID.accountMost, tail.length) && tails.some((t) => t.endsWith(tail.slice(-n)))) n++
  return s.slice(0, SHORT_ID.most - n) + tail.slice(tail.length - n)
}

/** Keeps the turn's waits for the person (`since` where it began before this server did), for the card's clock and for the agent's time. Gives the turn as the card says it. */
export function turnNow(r: Dossier, state: Decided, now: number, since = now): { open: boolean; turn?: { startedAt: number; waitedSeconds: number; waitingSince?: number } } {
  const open = state.kind === "under_way" ? state.because === "main" : state.kind === "asks_you" && state.turnOpen
  const startedAt = state.kind === "at_rest" ? undefined : state.turnStartedAt
  if (r.waits.turnStartedAt !== startedAt && startedAt !== undefined) r.waits = { turnStartedAt: startedAt, accum: 0 }
  const waiting = state.kind === "asks_you" && open
  // It began to wait before this server was started: from then on, but not from before the turn.
  const from = Math.max(since, startedAt ?? since)
  if (waiting) r.waits.since ??= from
  else if (r.waits.since !== undefined) {
    r.waits.accum += Math.max(0, now - r.waits.since)
    r.waits.since = undefined
  }
  noteWait(r, waiting, now, from)
  if (!open || startedAt === undefined) return { open }
  const turn = { startedAt, waitedSeconds: Math.floor(r.waits.accum / 1000) }
  return { open, turn: r.waits.since === undefined ? turn : { ...turn, waitingSince: r.waits.since } }
}

function noteWait(r: Dossier, waiting: boolean, now: number, from: number): void {
  const last = r.waitSpans.at(-1)
  const going = last && last.to === undefined ? last : undefined
  if (waiting && !going) r.waitSpans.push({ from })
  else if (!waiting && going) going.to = now
  const start = r.times?.turn?.startedAt
  if (r.waitSpans.length > 1 && start !== undefined) r.waitSpans = r.waitSpans.filter((w) => w.to === undefined || w.to > start)
}

/** The agent's time now; `r.worked` holds what the card says, renewed when the turn changed or a minute has gone. */
export function agentTime(r: Dossier, turnOpen: boolean, now: number): number | undefined {
  const t = r.times
  // A turn that is over though the file has it open: up to its last sign (its process died, or its end isn't written yet).
  const until = turnOpen ? now : Math.min(now, Math.max(r.said?.stirredAt ?? -Infinity, r.news?.claim?.at ?? -Infinity, t?.turn?.startedAt ?? -Infinity))
  const seconds = workedSeconds(t, until, r.waitSpans)
  const of = JSON.stringify([turnOpen, t?.turn?.startedAt, t?.agentSeconds])
  if (!r.worked || r.worked.of !== of || now - r.worked.at >= AGENT_TIME_EVERY || now < r.worked.at) r.worked = { seconds, at: now, of }
  return seconds
}

/** The agent's own playful word for what it does, the first one of a turn. */
export function workingWord(r: Dossier, state: Decided, turnOpen: boolean, seen: string | undefined): string | undefined {
  const startedAt = state.kind === "at_rest" ? undefined : state.turnStartedAt
  if (!turnOpen) r.word = undefined
  if (state.kind !== "under_way" || state.because === "isolated") return undefined
  if (state.because === "main" && seen && (!r.word || r.word.turnStartedAt !== startedAt)) r.word = { turnStartedAt: startedAt, word: seen }
  return r.word?.turnStartedAt === startedAt ? r.word?.word : undefined
}
