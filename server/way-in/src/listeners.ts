/** Those who want to be told of something: each hears it, in the order they came, whatever trouble one before had with it. */
export class Listeners<T> {
  readonly #all = new Set<(what: T) => void>()

  /** The function returned ends it. */
  add(fn: (what: T) => void): () => void {
    const mine = (what: T): void => fn(what)
    this.#all.add(mine)
    return () => void this.#all.delete(mine)
  }

  tell(what: T): void {
    for (const fn of [...this.#all]) {
      try {
        fn(what)
      } catch {
        // theirs, not ours
      }
    }
  }
}
