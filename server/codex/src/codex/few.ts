/** Remembers the newest `most`. */
export class Few extends Set<string> {
  readonly #most: number
  constructor(most: number) {
    super()
    this.#most = most
  }
  override add(v: string): this {
    super.add(v)
    if (this.size > this.#most) this.delete(this.values().next().value!)
    return this
  }
}
