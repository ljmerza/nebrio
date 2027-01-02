/** What was read of a file, kept as long as the file stays as it was: by its path, with the size and the time it had then. */
export class Kept<T> {
  readonly #most: number
  readonly #files = new Map<string, { as: string; read: Promise<T> }>()

  /** `most`: so many files, those asked for last. */
  constructor(most: number) {
    this.#most = most
  }

  /** What was read of this file, or else what `read` gives now. Whatever fails is asked for anew. */
  of(path: string, facts: { mtimeMs: number; size: number }, read: () => Promise<T>): Promise<T> {
    const as = `${facts.size}/${facts.mtimeMs}`
    const had = this.#files.get(path)
    const one = had?.as === as ? had : { as, read: read() }
    // A map gives its entries as they came in: whoever is asked for goes to the end, and the first goes when there are too many.
    this.#files.delete(path)
    this.#files.set(path, one)
    if (this.#files.size > this.#most) this.#files.delete(this.#files.keys().next().value!)
    one.read.catch(() => {
      if (this.#files.get(path) === one) this.#files.delete(path)
    })
    return one.read
  }
}
