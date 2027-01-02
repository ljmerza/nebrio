/**
 * One unit of the picture as it goes out: what every connection holds of it, and the newer value that waits for its moment, if one does.
 *
 * How long a newer value may wait depends on what is different in it (`Pace`), and is counted from the last time the unit was sent. So the first
 * change after a quiet while goes at once, and of a hundred quick ones the latest goes when the time is up. A value that may not wait goes at once,
 * and what waited has no more to say. A value that is what everybody holds is not sent, and takes away what waited.
 */
import { isDeepStrictEqual } from "node:util"
import type { SealedStatus, SessionSummary, SpeechStatus } from "../../codec/src/index.ts"
import { AGENT_SECONDS_MS, REPO_FACTS_MS, SHOWN_IN_MINUTES_MS, SHOWN_IN_SECONDS_MS } from "./limits.ts"
import { timeSince, type Clock, type Timer } from "./ports.ts"

/** How long the change from `held` to `next` may wait after the last send; 0: not at all. */
export type Pace<T> = (held: T, next: T) => number

/** What an event says beside its unit: who changed it, which device was paired. It is of that moment, so nobody holds it and no snapshot has it. */
export type Beside = Record<string, unknown>

/** What all units of one picture share. */
export interface UnitTime {
  clock: Clock
  timer: Timer
  /** Does it now, or as soon as the snapshot that is being taken has gone. */
  whenUnlocked(op: () => void): void
}

export class Unit<T> {
  readonly #time: UnitTime
  readonly #send: (value: T, beside: Beside, before: T | undefined) => void
  readonly #pace: Pace<T>
  #held: { value: T; since: number } | undefined
  #waiting: { value: T; due: number; cancel: () => void } | undefined

  /** `send` is called with a value once everybody is to hold it; `before` is what they held. */
  constructor(time: UnitTime, send: (value: T, beside: Beside, before: T | undefined) => void, pace: Pace<T> = () => 0) {
    this.#time = time
    this.#send = send
    this.#pace = pace
  }

  /** What every connection holds; undefined before the first value. */
  get held(): T | undefined {
    return this.#held?.value
  }

  get waits(): boolean {
    return this.#waiting !== undefined
  }

  /** The newest value. With something beside it, it goes at once. `anyway`: also when everybody holds it, for what is said beside it. */
  put(value: T, beside: Beside = {}, anyway = false): void {
    const held = this.#held
    if (held === undefined || anyway) return this.#go(value, beside)
    if (isDeepStrictEqual(held.value, value)) return this.drop()
    const wait = Object.keys(beside).length > 0 ? 0 : this.#pace(held.value, value)
    if (timeSince(this.#time.clock, held.since) >= wait) return this.#go(value, beside)
    const due = held.since + wait
    if (this.#waiting?.due === due) this.#waiting.value = value
    else this.#wait(value, due)
  }

  /** What waits is not sent any more. */
  drop(): void {
    this.#waiting?.cancel()
    this.#waiting = undefined
  }

  #wait(value: T, due: number): void {
    this.drop()
    const mine = { value, due, cancel: this.#time.timer.after(due - this.#time.clock.now(), () => this.#time.whenUnlocked(() => {
      if (this.#waiting === mine) this.#go(mine.value, {})
    })) }
    this.#waiting = mine
  }

  #go(value: T, beside: Beside): void {
    this.drop()
    const before = this.#held?.value
    // Held first: whoever hears of it may look at once.
    this.#held = { value, since: this.#time.clock.now() }
    this.#send(value, beside, before)
  }
}

// =====================================================================================================================
// The paces: what may wait (PROTOCOL.md §3.3, §9), and how long.

/** The fields in which two values of one unit differ. */
function differing<T extends object>(a: T, b: T): (keyof T)[] {
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>
  return [...fields].filter((f) => !isDeepStrictEqual(a[f], b[f]))
}

/** Whether they differ in nothing but these. */
const onlyIn = <T extends object>(a: T, b: T, ...fields: (keyof T)[]): boolean => differing(a, b).every((f) => fields.includes(f))

/** A unit whose change of these fields alone is shown in minutes. */
export const inMinutes = <T extends object>(...fields: (keyof T)[]): Pace<T> => (a, b) => (onlyIn(a, b, ...fields) ? SHOWN_IN_MINUTES_MS : 0)

/** A list whose entries are the same ones in the same order, each differing in these fields alone. */
export const eachInMinutes = <T extends object>(id: keyof T, ...fields: (keyof T)[]): Pace<T[]> => (a, b) =>
  a.length === b.length && a.every((x, i) => x[id] === b[i][id] && onlyIn(x, b[i], ...fields)) ? SHOWN_IN_MINUTES_MS : 0

/** A state by its kind; one a newer contract has may have none of ours. */
type Kind = { kind?: unknown; because?: unknown }

/** How far the fetching for speech has come, or that it was looked at again. */
export const speechPace: Pace<SpeechStatus> = (a, b) => {
  if (!onlyIn(a, b, "checkedAt", "state")) return 0
  return [a, b].every((s) => (s.state as Kind).kind === "fetching") || isDeepStrictEqual(a.state, b.state) ? SHOWN_IN_SECONDS_MS : 0
}

/** How far the images have come that are being made, or that they were looked at again. */
export const sealedPace: Pace<SealedStatus> = (a, b) => {
  if (!onlyIn(a, b, "checkedAt", "images") || a.images.length !== b.images.length) return 0
  const further = a.images.every((x, i) => {
    const y = b.images[i]
    return isDeepStrictEqual(x, y) || (x.state === "building" && y.state === "building" && onlyIn<Record<string, unknown>>({ ...x }, { ...y }, "progress"))
  })
  return further ? SHOWN_IN_SECONDS_MS : 0
}

/** What of a session may wait, each as long as nobody would miss it. A field that isn't here goes at once. */
const SESSION_MAY_WAIT: Partial<Record<keyof SessionSummary, number>> = {
  agentSeconds: AGENT_SECONDS_MS,
  awaited: SHOWN_IN_SECONDS_MS,
  stirredAt: SHOWN_IN_SECONDS_MS,
  repo: REPO_FACTS_MS,
  callsOut: SHOWN_IN_SECONDS_MS,
  turn: SHOWN_IN_SECONDS_MS,
  workingWord: SHOWN_IN_SECONDS_MS,
}

/** How many calls run, and how much it waits for: of these the fall to nothing is told at once, and so is that it can't be told any more. */
const COUNTS: ((s: SessionSummary) => number)[] = [(s) => s.callsOut?.running ?? 0, (s) => s.awaited?.counted.length ?? 0]

/**
 * Whether the state says nothing new but what the session waits for after its own turn (PROTOCOL.md §11.18). That word follows from the kinds in
 * `awaited` and goes at their pace: else a script that begins and ends work quickly could send every phone an event each time (SAFETY.md TS-140).
 */
function onlyWhatItWaitsFor(a: SessionSummary, b: SessionSummary): boolean {
  const waits = ({ state, awaited }: SessionSummary) => !!awaited?.counted.length && (state as Kind).kind === "under_way" && (state as Kind).because !== "main"
  return waits(a) && waits(b) && onlyIn<Kind>(a.state as Kind, b.state as Kind, "because")
}

/** The shortest wait of what changed: that change takes the others along. */
export const sessionPace: Pace<SessionSummary> = (a, b) => {
  if (COUNTS.some((count) => count(a) > 0 && count(b) === 0)) return 0
  return Math.min(...differing(a, b).map((f) => (f === "state" && onlyWhatItWaitsFor(a, b) ? SHOWN_IN_SECONDS_MS : SESSION_MAY_WAIT[f] ?? 0)))
}

/** An activity is what is being done just now: any newer one is as good a moment later. */
export const activityPace: Pace<unknown> = () => SHOWN_IN_SECONDS_MS
