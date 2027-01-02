/**
 * Who has a place at the listener (PROTOCOL.md §3.1, SAFETY.md CS-24). Two counts that know nothing of each other: **strangers**, every connection
 * that hasn't yet proved to be a device's, by the address it comes from; and each **device's own**, from the moment one of its requests was judged good.
 *
 * A newcomer always gets a place. Where the strangers' are all taken it is taken back from one of them: at the newcomer's own address if that has
 * its fill, else at the address that has the most; there the one that asks for nothing, and among those the one here longest. So somebody
 * who holds every place loses one to a phone that comes home, and not the other way round.
 */
import { CONNECTIONS_PER_DEVICE_MAX, STRANGERS_MAX, STRANGERS_PER_SOURCE_MAX } from "./values.ts"

export class Places<T> {
  /** In the order they came. */
  readonly #strangers = new Map<T, string>()
  readonly #devices = new Map<T, string>()
  readonly #busy: (who: T) => boolean

  /** `busy`: whether a request of it is under way. */
  constructor(busy: (who: T) => boolean) {
    this.#busy = busy
  }

  #count(where: Map<T, string>): Map<string, number> {
    const n = new Map<string, number>()
    for (const key of where.values()) n.set(key, (n.get(key) ?? 0) + 1)
    return n
  }

  /** Gives `who` a stranger's place. Whoever is returned has lost its own and must go. */
  enter(who: T, source: string): T | null {
    const bySource = this.#count(this.#strangers)
    let from: string | null = null
    if ((bySource.get(source) ?? 0) >= STRANGERS_PER_SOURCE_MAX) from = source
    else if (this.#strangers.size >= STRANGERS_MAX) for (const [s, n] of bySource) if (from === null || n > bySource.get(from)!) from = s
    let out: T | null = null
    if (from !== null) {
      const there = [...this.#strangers].filter(([, s]) => s === from).map(([t]) => t)
      out = there.find((t) => !this.#busy(t)) ?? there[0]!
      this.#strangers.delete(out)
    }
    this.#strangers.set(who, source)
    return out
  }

  /** It is this device's: it leaves the strangers' count. One more than a device may have goes on being counted there. */
  prove(who: T, deviceId: string): void {
    if (!this.#strangers.has(who) || (this.#count(this.#devices).get(deviceId) ?? 0) >= CONNECTIONS_PER_DEVICE_MAX) return
    this.#strangers.delete(who)
    this.#devices.set(who, deviceId)
  }

  leave(who: T): void {
    this.#strangers.delete(who)
    this.#devices.delete(who)
  }

  counts(): { strangers: number; devices: number } {
    return { strangers: this.#strangers.size, devices: this.#devices.size }
  }
}
