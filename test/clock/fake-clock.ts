/**
 * A clock that goes only when a test says so. It has the two times a program knows: the wall's (`now`), which can be set
 * wrong or jump, and the one since the start (`monotonic`), which only goes forward.
 */
export interface Timer { readonly id: number }

export interface Clock {
  now(): number
  monotonic(): number
  setTimeout(run: () => void, ms: number): Timer
  setInterval(run: () => void, ms: number): Timer
  clear(timer: Timer | undefined): void
}

/** The real one, with the same calls, for what a test can't wait for by hand. */
export const realClock: Clock = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  setTimeout: (run, ms) => wrap(setTimeout(run, ms)),
  setInterval: (run, ms) => wrap(setInterval(run, ms)),
  clear: (timer) => {
    if (timer) clearTimeout(real.get(timer))
  },
}
const real = new WeakMap<Timer, NodeJS.Timeout>()
let realId = 0
function wrap(t: NodeJS.Timeout): Timer {
  const timer = { id: ++realId }
  real.set(timer, t)
  return timer
}

/** The moment the contract's samples stand around, so that made-up times and samples fit together. */
const SAMPLE_DAY = 1_797_238_800_000

interface Waiting { id: number; due: number; run: () => void; every?: number }

export class FakeClock implements Clock {
  #wall: number
  #since = 0
  #ids = 0
  #waiting = new Map<number, Waiting>()

  constructor(startsAt: number = SAMPLE_DAY) {
    this.#wall = startsAt
  }

  now(): number {
    return this.#wall
  }
  monotonic(): number {
    return this.#since
  }
  setTimeout(run: () => void, ms: number): Timer {
    return this.#add({ due: this.#since + Math.max(0, ms), run })
  }
  setInterval(run: () => void, ms: number): Timer {
    if (!(ms > 0)) throw new Error("an interval of no length never lets time go on")
    return this.#add({ due: this.#since + ms, run, every: ms })
  }
  clear(timer: Timer | undefined): void {
    if (timer) this.#waiting.delete(timer.id)
  }
  #add(w: Omit<Waiting, "id">): Timer {
    const id = ++this.#ids
    this.#waiting.set(id, { id, ...w })
    return { id }
  }

  /** How many timers are set: a test sees that nothing was left behind. */
  get waiting(): number {
    return this.#waiting.size
  }
  /** In how many ms the next timer is due; undefined when none is set. */
  get next(): number | undefined {
    const n = this.#first()
    return n && n.due - this.#since
  }
  #first(): Waiting | undefined {
    let first: Waiting | undefined
    for (const w of this.#waiting.values()) if (!first || w.due < first.due || (w.due === first.due && w.id < first.id)) first = w
    return first
  }

  /**
   * Lets `ms` go by. Timers run in the order they are due, those due together in the order they were set, and each sees the
   * clock at its own moment. What a timer sets off (promises, timers it sets itself) is done before the next one runs.
   */
  async advance(ms: number): Promise<void> {
    if (!(ms >= 0)) throw new Error("time doesn't go back; see jump()")
    const end = this.#since + ms
    await settle()
    for (let w = this.#first(); w && w.due <= end; w = this.#first()) {
      this.#go(w.due - this.#since)
      if (w.every) w.due += w.every
      else this.#waiting.delete(w.id)
      w.run()
      await settle()
    }
    this.#go(end - this.#since)
    await settle()
  }
  #go(ms: number): void {
    this.#since += ms
    this.#wall += ms
  }

  /** The wall's clock is set to another time, forward or back; no time goes by and no timer runs. */
  jump(ms: number): void {
    this.#wall += ms
  }

  /**
   * The computer slept: the wall's clock went on, the other stood still, and so did every timer (Linux; on a Mac the same).
   */
  sleep(ms: number): void {
    this.jump(ms)
  }
}

/** Lets everything that is ready to run do so: promises, and what was put on the event loop's next round. */
export const settle = (): Promise<void> => new Promise((done) => setImmediate(done))
