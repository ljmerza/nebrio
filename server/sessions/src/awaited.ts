/**
 * What a session set going and waits for (PROTOCOL §11.18, DESIGN §10.31): one set, each thing by its own mark, and one function that makes
 * of it the numbers, the state and the list. Never a counter: what is told twice stands once, and the number is how many are in it.
 *
 * Pure: `waiting.ts` gathers the things, and what is here decides what they mean.
 */
import { awaitedKinds } from "../../../contract/ts/awaited.ts"
import type { AwaitedKind, AwaitedList, AwaitedNow, AwaitedState, AwaitedThing, NotCounted, ShortText } from "../../codec/src/index.ts"
import type { Because, Decided } from "./decide.ts"
import { AWAITED_CALM, AWAITED_ENDED_FOR, AWAITED_LISTED, COUNTS_MOST, COUNTS_WITHOUT_SIGN } from "./limits.ts"

export type EndedState = Exclude<AwaitedState, "running" | "asks_you" | "in_line">

export interface Thing {
  /** Its own mark, the same as long as it is the same: the agent's number, the process, the id of the piece of work. */
  key: string
  kind: AwaitedKind
  /** Guarded. */
  name: ShortText
  state: AwaitedState
  startedAt?: number
  /** There when it has ended. */
  endedAt?: number
  last?: ShortText
  lastAt?: number
  /** Its latest sign of life, of what shows one. */
  signAt?: number
  progress?: { done: number; of: number }
  /** What it runs under, by its mark. */
  under?: string
  /** What it is compared by, as it is kept, and as it is shown. */
  like?: { kept: string; shown: ShortText }
  /** A command left it running and has ended: the agent never hears of its end. */
  leftBehind?: true
  /** Nobody waits for it any more: the session's program is gone. */
  orphan?: true
  /** Its end holds nobody up: of two that are said to have started each other neither waits for the other's rest. */
  quiet?: true
  program?: "claude_code" | "codex" | "copilot"
  helperId?: string
  sessionId?: string
  callId?: string
}

/** What the person said: of this one, and of everything like it in the project. */
export interface Words {
  ofOne(key: string): boolean | undefined
  ofLike(t: Thing): boolean | undefined
}

export interface Weighed {
  thing: Thing
  /** The session waits for it, or for something under it. */
  counts: boolean
  /** It is one of those the numbers are made of: nothing that counts runs under it. */
  leaf: boolean
  whyNot?: NotCounted
}

const ENDS_OF_ITS_OWN: readonly AwaitedKind[] = ["helper", "workflow", "isolated"]
/** Of these the person can say whether they count. A call's end is the MCP server's, and the call is stopped where it is shown. */
const CAN_SAY: readonly AwaitedKind[] = ["agent_program", "announced", "command", "watch"]
export const isOpen = (t: Pick<Thing, "state">): boolean => t.state === "running" || t.state === "asks_you" || t.state === "in_line"

/** When it stops counting by itself; infinite for what has an end of its own, or whose beginning nobody knows. */
function countsUntil(t: Thing): number {
  if (ENDS_OF_ITS_OWN.includes(t.kind)) return Infinity
  const began = t.startedAt
  if (t.kind !== "agent_program" && t.kind !== "announced") return began === undefined ? Infinity : began + COUNTS_WITHOUT_SIGN
  const sign = Math.max(t.signAt ?? -Infinity, began ?? -Infinity)
  return Math.min(sign === -Infinity ? Infinity : sign + COUNTS_WITHOUT_SIGN, began === undefined ? Infinity : began + COUNTS_MOST)
}

/** The things above one, the nearest first; never round in a circle. */
function above(t: Thing, by: ReadonlyMap<string, Thing>): Thing[] {
  const out: Thing[] = []
  for (let up = t.under === undefined ? undefined : by.get(t.under); up && up !== t && !out.includes(up); up = up.under === undefined ? undefined : by.get(up.under)) out.push(up)
  return out
}

/** Why one by itself doesn't count at `at`, whatever runs under it; undefined: it does. */
function whyNotAt(t: Thing, by: ReadonlyMap<string, Thing>, words: Words, at: number): NotCounted | undefined {
  if (ENDS_OF_ITS_OWN.includes(t.kind)) return undefined
  if (t.orphan) return "nobody_told"
  // What was said nearest to it holds: of itself, then of what it runs under.
  for (const x of [t, ...above(t, by)]) {
    if (!CAN_SAY.includes(x.kind)) continue
    const one = words.ofOne(x.key)
    const said = one ?? words.ofLike(x)
    if (said !== undefined) return said ? undefined : one === undefined ? "alike" : "person"
  }
  if (t.leftBehind) return "nobody_told"
  return at >= countsUntil(t) ? "too_long" : undefined
}

/** Every thing with whether it counts. `again`: when one of them stops counting by itself. */
export function weigh(things: readonly Thing[], words: Words, now: number): { all: Weighed[]; again?: number } {
  const by = new Map(things.map((t) => [t.key, t]))
  const whys = new Map<string, NotCounted | undefined>()
  let again: number | undefined
  for (const t of by.values()) {
    if (!isOpen(t)) continue
    whys.set(t.key, whyNotAt(t, by, words, now))
    const until = countsUntil(t)
    if (until !== Infinity && until > now && (again === undefined || until < again)) again = until
  }
  const holding = new Set<string>()
  for (const [key, why] of whys) if (why === undefined) for (const up of above(by.get(key)!, by)) if (isOpen(up)) holding.add(up.key)
  const all = [...by.values()].map((thing): Weighed => {
    if (!isOpen(thing)) return { thing, counts: false, leaf: false }
    const holds = holding.has(thing.key)
    const whyNot = whys.get(thing.key)
    if (holds) return { thing, counts: true, leaf: false }
    return whyNot === undefined ? { thing, counts: true, leaf: true } : { thing, counts: false, leaf: false, whyNot }
  })
  return again === undefined ? { all } : { all, again }
}

function becauseOf(kinds: readonly AwaitedKind[]): Because {
  const only = (...of: AwaitedKind[]) => kinds.every((k) => of.includes(k))
  return only("helper", "workflow") ? "helpers" : only("isolated") ? "isolated" : only("watch") ? "watching" : "set_going"
}

export interface Waits {
  awaited: AwaitedNow
  /** What a session at rest by its own turn is at work for; undefined: nothing holds it. */
  because?: Because
  all: Weighed[]
  /** When this is another though nothing new comes. */
  again?: number
}

export interface WaitsInput {
  things: readonly Thing[]
  words: Words
  now: number
  /** When each was first seen to have ended, on the clock as it is now. */
  seenEndedAt(key: string): number | undefined
  /** When the session's newest turn began: from then on the agent has heard of what ended before. */
  turnBeganAt?: number
  /** Its program is gone: nobody takes anything up. */
  over: boolean
  /** When the person last wrote: what ended badly before that is known to them. */
  personWroteAt?: number
}

/** The numbers, and what holds a session at work: made together from the one set, so that they never say different things (TS-143). */
export function waitsFor(i: WaitsInput): Waits {
  const { all, again: until } = weigh(i.things, i.words, i.now)
  let again = until
  const counted = byKind(all.filter((w) => w.leaf))
  const out: Waits = { awaited: { counted, alsoRuns: byKind(all.filter((w) => w.whyNot !== undefined)), ...endedOf(i) }, all }
  if (counted.length > 0) out.because = becauseOf(counted.map((c) => c.kind))
  else if (!i.over) {
    const last = lastEnded(i)
    if (last) {
      out.because = becauseOf([last.kind])
      again = Math.min(again ?? Infinity, last.at + AWAITED_CALM)
    }
  }
  if (again !== undefined) out.again = again
  return out
}

/** Each kind that is among them with how many, in the contract's order. */
const byKind = (of: readonly Weighed[]): { kind: AwaitedKind; count: number }[] =>
  awaitedKinds.flatMap((kind) => {
    const count = of.filter((w) => w.thing.kind === kind).length
    return count > 0 ? [{ kind, count }] : []
  })

/** The last of those that counted until they ended, where the agent may still begin a turn because of it. */
function lastEnded(i: WaitsInput): { kind: AwaitedKind; at: number } | undefined {
  const by = new Map(i.things.map((t) => [t.key, t]))
  let last: { kind: AwaitedKind; at: number } | undefined
  for (const t of i.things) {
    if (isOpen(t) || t.endedAt === undefined || t.quiet) continue
    // A time from a clock that was set back since says nothing: then it is over at once.
    const at = Math.min(t.endedAt, i.seenEndedAt(t.key) ?? i.now)
    if (i.now < at || i.now - at >= AWAITED_CALM || (i.turnBeganAt !== undefined && i.turnBeganAt >= at) || (last && last.at >= at)) continue
    if (whyNotAt(t, by, i.words, at) === undefined) last = { kind: t.kind, at }
  }
  return last
}

const bad = (t: Thing) => t.state === "failed" || t.state === "ended_unknown"

/**
 * What ended since the person last wrote, and how many of it badly: the "12" and the "2" of "2 of 12 failed". As with what runs, one with others
 * under it is those: a command that ended with its twelve builders is twelve. But one that failed though nothing under it did is one of its own.
 */
function endedOf(i: WaitsInput): { ended: number; endedBadly: number } {
  const listed = i.things.filter((t) => endedLately(t, i))
  const over = (of: readonly Thing[]) => new Set(of.map((t) => t.under))
  const [overAny, overBad] = [over(listed), over(listed.filter(bad))]
  const badly = listed.filter((t) => bad(t) && !overBad.has(t.key))
  return { ended: listed.filter((t) => !overAny.has(t.key) || badly.includes(t)).length, endedBadly: badly.length }
}

function endedLately(t: Thing, i: Pick<WaitsInput, "now" | "personWroteAt">): boolean {
  return t.endedAt !== undefined && t.endedAt > (i.personWroteAt ?? -Infinity) && i.now - t.endedAt < AWAITED_ENDED_FOR
}

/** The state as the card says it: the session's own, and where that is over, what it waits for. */
export function stateWith(own: Decided, waits: Pick<Waits, "because"> | undefined): Decided {
  return own.kind === "at_rest" && waits?.because !== undefined ? { kind: "under_way", because: waits.because } : own
}

/** `session.awaited`: what hasn't ended first, the longest first; then what ended since the person last wrote, the latest first. */
export function listOf(all: readonly Weighed[], o: { now: number; personWroteAt?: number; idOf(key: string): string; cantSee: AwaitedList["cantSee"] }): AwaitedList {
  const open = all.filter((w) => isOpen(w.thing)).sort((a, b) => (a.thing.startedAt ?? Infinity) - (b.thing.startedAt ?? Infinity) || order(a, b))
  const ended = all.filter((w) => !isOpen(w.thing) && endedLately(w.thing, o)).sort((a, b) => b.thing.endedAt! - a.thing.endedAt! || order(a, b))
  const rows = [...open, ...ended]
  const there = new Set(rows.map((w) => w.thing.key))
  const under = new Map<string, number>()
  for (const w of rows) if (w.thing.under !== undefined && isOpen(w.thing)) under.set(w.thing.under, (under.get(w.thing.under) ?? 0) + 1)
  return {
    things: rows.slice(0, AWAITED_LISTED).map((w) => rowOf(w, under.get(w.thing.key) ?? 0, there, o.idOf)),
    total: rows.length,
    readAt: o.now,
    cantSee: o.cantSee,
  }
}
/** Two that began in one moment stand in the order they are known in, always the same. */
const order = (a: Weighed, b: Weighed) => (a.thing.key < b.thing.key ? -1 : a.thing.key > b.thing.key ? 1 : 0)

export const plain = (text: string): ShortText => ({ text, cut: false, covered: false, cleaned: false })

function rowOf(w: Weighed, running: number, there: ReadonlySet<string>, idOf: (key: string) => string): AwaitedThing {
  const t = w.thing
  const open = isOpen(t)
  const out: AwaitedThing = { thingId: idOf(t.key), kind: t.kind, name: t.name, state: t.state, counts: w.counts, canSay: canSay(t) }
  if (t.startedAt !== undefined) out.startedAt = t.startedAt
  if (!open) out.endedAt = t.endedAt
  if (w.whyNot) out.whyNot = w.whyNot
  if (out.canSay && t.like) out.alike = t.like.shown
  if (t.last) {
    out.last = t.last
    if (t.lastAt !== undefined) out.lastAt = t.lastAt
  } else if (t.kind === "command" && running > 0) out.last = plain(`${running} ${running === 1 ? "runs" : "run"} under it`)
  if (t.progress) out.progress = t.progress
  if (t.under !== undefined && there.has(t.under)) out.under = idOf(t.under)
  if (t.kind === "agent_program") out.program = t.program ?? "claude_code"
  if (t.helperId !== undefined) out.helperId = t.helperId
  if (t.sessionId !== undefined) out.sessionId = t.sessionId
  if (t.callId !== undefined) out.callId = t.callId
  return out
}

/** Whether the person can say of it whether it counts. */
export const canSay = (t: Thing): boolean => isOpen(t) && !t.orphan && CAN_SAY.includes(t.kind)
