/**
 * Up to two threads that look (NS-3): a look that goes past its time is ended with its thread, whatever it is in the middle
 * of, and what it had told by then is what there is. What a person waits for goes before what is only kept up to date.
 */
import { Worker } from "node:worker_threads"
import type { ChangePlace } from "../../../codec/src/index.ts"
import { errorWord, type Timer } from "../ports.ts"
import { LOOK, REPO } from "../values.ts"
import type { Job, Result } from "./jobs.ts"
import type { Told } from "../thread.ts"

export type Answer<K extends Job["kind"]> =
  | { kind: "done"; result: Result<K> }
  /** Ended at its time; `places` as far as it had come. */
  | { kind: "over"; places?: ChangePlace[] }
  /** It never got its turn. */
  | { kind: "busy" }
  | { kind: "failed"; why: string }

/** What another program of the same kind is asked: its own job, with how long it may take. */
export interface AnyJob {
  kind: string
  ms: number
}

interface Waiting {
  job: AnyJob
  /** A person waits for it. */
  urgent: boolean
  done: (a: Answer<Job["kind"]>) => void
  cancel: () => void
}

interface Thread {
  worker: Worker
  now?: { id: number; job: AnyJob; done: (a: Answer<Job["kind"]>) => void; places?: ChangePlace[]; cancel: () => void }
  idle?: () => void
}

export interface PoolOptions {
  timer: Timer
  /** The module a thread begins in: it calls `changesThread` or `workThread` with the cleaner (`guard.ts`). */
  program: URL
  threads?: number
  /** How long after its own time a look is ended by force. */
  graceMs?: number
  /** How long a job waits for its turn at most. */
  waitMs?: number
  report?(why: string): void
}

export class Pool {
  readonly #o: PoolOptions
  readonly #threads: Thread[] = []
  /** In the order they were asked. */
  readonly #waiting = new Set<Waiting>()
  #id = 0
  #closed = false

  constructor(o: PoolOptions) {
    this.#o = o
  }

  ask<J extends Job>(job: J, o: { urgent: boolean }): Promise<Answer<J["kind"]>> {
    return this.#ask(job, o) as Promise<Answer<J["kind"]>>
  }

  /** A job of another program (`PoolOptions.program`), whose results are `R`. */
  askFor<R>(job: AnyJob, o: { urgent: boolean }): Promise<{ kind: "done"; result: R } | { kind: "over" } | { kind: "busy" } | { kind: "failed"; why: string }> {
    return this.#ask(job, o) as Promise<never>
  }

  #ask(job: AnyJob, o: { urgent: boolean }): Promise<Answer<Job["kind"]>> {
    return new Promise((resolve) => {
      if (this.#closed) return resolve({ kind: "busy" })
      const tooLong = (): void => {
        this.#waiting.delete(w)
        resolve({ kind: "busy" })
      }
      const w: Waiting = { job, urgent: o.urgent, done: resolve, cancel: this.#o.timer.after(this.#o.waitMs ?? LOOK.waitMs, tooLong) }
      this.#waiting.add(w)
      this.#next()
    })
  }

  /** Threads there now (tests: nothing is left running). */
  get threads(): number {
    return this.#threads.length
  }

  #next(): void {
    while (this.#waiting.size > 0) {
      const t = this.#threads.find((x) => !x.now) ?? (this.#threads.length < (this.#o.threads ?? LOOK.threads) ? this.#start() : undefined)
      if (!t) return
      const all = [...this.#waiting]
      const w = all.find((x) => x.urgent) ?? all[0]!
      this.#waiting.delete(w)
      w.cancel()
      this.#give(t, w)
    }
  }

  #start(): Thread {
    // Nothing of the server's own environment or arguments goes along.
    const worker = new Worker(this.#o.program, {
      env: {}, execArgv: [], argv: [], resourceLimits: { maxOldGenerationSizeMb: REPO.threadMb, maxYoungGenerationSizeMb: REPO.threadYoungMb },
    })
    const t: Thread = { worker }
    this.#threads.push(t)
    worker.on("message", (m: Told) => {
      const n = t.now
      if (!n || m.id !== n.id) return
      if (m.kind === "began") {
        n.cancel()
        n.cancel = this.#o.timer.after(n.job.ms + (this.#o.graceMs ?? LOOK.graceMs), () => this.#end(t))
      } else if (m.kind === "part") n.places = m.places as ChangePlace[]
      else this.#finish(t, m.kind === "done" ? { kind: "done", result: m.result as never } : { kind: "failed", why: m.why })
    })
    // Out of memory, or broken: the thread is gone, the server isn't.
    worker.on("error", (e) => this.#lost(t, errorWord(e)))
    worker.on("exit", () => this.#lost(t, "exit"))
    return t
  }

  #give(t: Thread, w: Waiting): void {
    t.idle?.()
    delete t.idle
    t.worker.ref()
    const id = ++this.#id
    t.now = { id, job: w.job, done: w.done, cancel: this.#o.timer.after(LOOK.threadStartMs, () => this.#end(t)) }
    t.worker.postMessage({ id, job: w.job })
  }

  #finish(t: Thread, a: Answer<Job["kind"]>): void {
    const n = t.now
    if (!n) return
    delete t.now
    n.cancel()
    t.worker.unref()
    t.idle = this.#o.timer.after(LOOK.threadIdleMs, () => this.#drop(t))
    n.done(a)
    this.#next()
  }

  #drop(t: Thread): void {
    const i = this.#threads.indexOf(t)
    if (i >= 0) this.#threads.splice(i, 1)
    t.idle?.()
    void t.worker.terminate()
  }

  #end(t: Thread): void {
    const n = t.now
    if (!n) return
    delete t.now
    this.#drop(t)
    n.done({ kind: "over", ...(n.places ? { places: n.places } : {}) })
    this.#next()
  }

  #lost(t: Thread, why: string): void {
    const n = t.now
    delete t.now
    n?.cancel()
    const known = this.#threads.includes(t)
    this.#drop(t)
    if (!known) return
    if (n) {
      this.#o.report?.(why)
      n.done(why === "ERR_WORKER_OUT_OF_MEMORY" && n.places ? { kind: "over", places: n.places } : { kind: "failed", why })
    }
    this.#next()
  }

  async close(): Promise<void> {
    this.#closed = true
    for (const w of this.#waiting) {
      w.cancel()
      w.done({ kind: "busy" })
    }
    this.#waiting.clear()
    const all = this.#threads.splice(0)
    for (const t of all) {
      const n = t.now
      delete t.now
      n?.cancel()
      t.idle?.()
      n?.done({ kind: "busy" })
    }
    await Promise.all(all.map((t) => t.worker.terminate()))
  }
}
