/** A clock that only the test moves. */
import type { Clock, Timer } from "../../src/ports.ts"

export class TestClock {
  t: number
  zone: string
  #n = 0
  readonly #timers = new Map<number, { at: number; fn: () => void }>()
  constructor(at: number | string, zone = "Europe/London") {
    this.t = typeof at === "string" ? Date.parse(at) : at
    this.zone = zone
  }
  readonly clock: Clock = { now: () => this.t, timeZone: () => this.zone } as Clock
  readonly timer = {
    after: (ms: number, fn: () => void) => {
      const n = ++this.#n
      this.#timers.set(n, { at: this.t + Math.max(0, ms), fn })
      return () => void this.#timers.delete(n)
    },
  } as Timer

  /** Moves the clock on, ringing each timer at its own moment; `settle` runs after each, so what it began is through before time goes on. */
  async on(ms: number, settle: () => Promise<unknown>): Promise<void> {
    const end = this.t + ms
    await settle()
    for (;;) {
      const next = [...this.#timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
      if (!next) break
      this.#timers.delete(next[0])
      this.t = Math.max(this.t, next[1].at)
      next[1].fn()
      await settle()
    }
    this.t = end
  }
  async to(at: string, settle: () => Promise<unknown>): Promise<void> {
    await this.on(Date.parse(at) - this.t, settle)
  }
  /** The computer slept, or its clock was set: no timer ran meanwhile. */
  jump(at: number | string): void {
    this.t = typeof at === "string" ? Date.parse(at) : at
  }
  get waiting(): number {
    return this.#timers.size
  }
}
