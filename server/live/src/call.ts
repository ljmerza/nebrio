/** One call of a handler, an app's or the core's own: what the core keeps beside what the handler is given. */
import type { RequestContext } from "./handlers.ts"

export interface Call {
  readonly ctx: RequestContext
  /** The handler's own promise, which may outlast its deadline, and what it came to. */
  real?: Promise<unknown>
  value?: unknown
}

/** What is to be done once the answer has gone: until then it is kept, in its order, and after that done at once. */
export class Afterwards {
  readonly #safely: (fn: () => void, where: string) => void
  #kept: (() => void)[] | undefined = []

  constructor(safely: (fn: () => void, where: string) => void) {
    this.#safely = safely
  }

  add(fn: () => void): void {
    if (this.#kept) this.#kept.push(fn)
    else this.#safely(fn, "after_answer")
  }

  begin(): void {
    const kept = this.#kept
    this.#kept = undefined
    for (const fn of kept ?? []) this.#safely(fn, "after_answer")
  }
}
