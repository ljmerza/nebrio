/**
 * When the server looks for what is new (PROTOCOL §9): ten minutes after it starts and then every eight hours, each a random part of up to an hour later,
 * for its own release, the phone app in it, and the three programs it keeps current, all at one go.
 */
import { randomInt } from "node:crypto"
import { RELEASE_LOOK } from "../numbers.ts"
import type { Log, Timer } from "../ports.ts"
import type { AppOffers } from "./app-offer.ts"
import type { ReleaseSource } from "./releases.ts"
import type { SelfUpdate } from "./self-update.ts"

export interface LooksOptions {
  timer: Timer
  releases?: ReleaseSource
  selfUpdate: () => SelfUpdate
  appOffers: () => AppOffers
  agents: () => Promise<void>
  /** A number from 0 up to and without `below`. */
  random?: (below: number) => number
  log?: Log
}

export class Looks {
  readonly #o: LooksOptions
  #cancel: (() => void) | null = null
  #release: Promise<void> | null = null
  #stopped = false

  constructor(o: LooksOptions) {
    this.#o = o
  }

  start(): void {
    this.#arm(RELEASE_LOOK.firstMs)
  }
  stop(): void {
    this.#stopped = true
    this.#cancel?.()
  }

  #arm(ms: number): void {
    if (this.#stopped) return
    const later = (this.#o.random ?? ((below) => randomInt(below)))(RELEASE_LOOK.spreadMs)
    this.#cancel = this.#o.timer.after(ms + later, () => {
      this.#arm(RELEASE_LOOK.everyMs)
      // The agents don't wait for a release that comes slowly, and neither failing keeps the other from being looked for.
      void Promise.all([this.release(), this.#o.agents().catch(() => this.#o.log?.("agent_look_failed"))])
    })
  }

  /** Looks for a release now; one look for whoever asks meanwhile. Nothing at all is fetched while the person has it off. */
  release(): Promise<void> {
    this.#release ??= this.#lookForRelease()
      .catch(() => this.#o.log?.("release_look_failed"))
      .finally(() => (this.#release = null))
    return this.#release
  }
  async #lookForRelease(): Promise<void> {
    const own = this.#o.selfUpdate()
    if (this.#stopped || !this.#o.releases || !own.looks()) return
    own.looking()
    const found = await this.#o.releases.latest()
    // The app first: the server may be another one afterwards.
    await this.#o.appOffers().take(found)
    await own.take(found)
  }
}
