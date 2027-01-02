/**
 * Which devices were removed, and what ends with one (SAFETY.md TS-6, TS-24, NS-15, NS-18): what it has open, and whoever asked to be told.
 */

export class Removals {
  readonly #safely: (fn: () => void, where: string) => void
  /** Removed and not paired again since. A list that still names one, sent meanwhile, isn't that. */
  readonly #removed = new Set<string>()
  /** What each device has open. An object for each call: the same `end` may be handed in twice. */
  readonly #open = new Map<string, Set<{ end: () => void }>>()
  readonly #listeners = new Set<{ tell: (deviceId: string) => void }>()

  /** `safely` runs a piece's own function: one that throws keeps nothing else from ending. */
  constructor(safely: (fn: () => void, where: string) => void) {
    this.#safely = safely
  }

  has(deviceId: string): boolean {
    return this.#removed.has(deviceId)
  }

  /** It was paired; true if it had been removed before. */
  paired(deviceId: string): boolean {
    return this.#removed.delete(deviceId)
  }

  /** See `LiveCore.openUntilRemoved`. */
  openUntilRemoved(deviceId: string, end: () => void): () => void {
    if (this.has(deviceId)) {
      this.#safely(end, "device_removed")
      return () => {}
    }
    const it = { end }
    const its = this.#open.get(deviceId) ?? new Set()
    this.#open.set(deviceId, its.add(it))
    return () => {
      its.delete(it)
      if (its.size === 0 && this.#open.get(deviceId) === its) this.#open.delete(deviceId)
    }
  }

  onRemoved(tell: (deviceId: string) => void): () => void {
    const it = { tell }
    this.#listeners.add(it)
    return () => void this.#listeners.delete(it)
  }

  /**
   * Removes it. `core` is what the core itself has to end, before anything of the pieces does, and is told whether this is news. Whoever asked hears of it last,
   * and once for each removal, so that a terminal's last frame is there when the way in closes it.
   */
  remove(deviceId: string, core: (news: boolean) => void): void {
    // First of all: from here on nothing new of it is kept, whatever the calls below do.
    const news = !this.has(deviceId)
    this.#removed.add(deviceId)
    core(news)
    const its = this.#open.get(deviceId)
    this.#open.delete(deviceId)
    // Taken out one by one: ending one may end (and take back) another.
    for (const it of its ?? []) {
      its!.delete(it)
      this.#safely(it.end, "device_removed")
    }
    if (news) for (const { tell } of [...this.#listeners]) this.#safely(() => tell(deviceId), "device_removed")
  }
}
