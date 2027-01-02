/** What the parts of the watcher share: one clock, one order of what is seen, one log, and what is still under way. */
import { eachOf } from "../../conversations/src/index.ts"
import type { Claim } from "./decide.ts"
import { errorName, Steady, type Clock, type Report, type Timer } from "./ports.ts"

export class Shared {
  readonly steady: Steady
  readonly timer: Timer
  readonly report: Report
  #seq = 0
  readonly #pending = new Set<Promise<unknown>>()

  constructor(clock: Clock, timer: Timer, report: Report) {
    this.timer = timer
    this.report = report
    this.steady = new Steady(clock, (byMs) => report({ kind: "clock_set_back", byMs }))
  }

  now(): number {
    return this.steady.now()
  }
  get era(): number {
    return this.steady.era
  }
  seq(): number {
    return ++this.#seq
  }

  claim(source: Claim["source"], kind: Claim["kind"], at: number): Claim {
    return { source, kind, at, era: this.era, seq: this.seq() }
  }

  /** Remembers what is under way until it is done, whatever becomes of it. */
  track<T>(p: Promise<T>): Promise<T> {
    this.#pending.add(p)
    p.finally(() => this.#pending.delete(p)).catch(() => {})
    return p
  }
  get pending(): readonly Promise<unknown>[] {
    return [...this.#pending]
  }

  /** So many at a time; one that fails costs only itself. */
  async each<T>(xs: readonly T[], atOnce: number, fn: (x: T) => Promise<void>): Promise<void> {
    await eachOf(xs, atOnce, (x) => fn(x).catch((e) => this.report({ kind: "conversation_failed", errorName: errorName(e) })))
  }
}
