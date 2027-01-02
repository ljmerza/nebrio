/**
 * The helpers one Codex session waits for (DESIGN §10.31), told to the sessions' piece, which alone counts them. A set by the ids of their threads:
 * heard of twice a helper is in it once, and no late word brings back one that has ended; only new work given to it does.
 *
 * What happened while the connection was gone isn't said again. So after a new connection nothing is told until it is known who runs: not known isn't none.
 */
import type { HelperEnd, HelperNews, HelperNow } from "../ports.ts"
import { CALLS_REMEMBERED } from "../numbers.ts"
import { Few } from "./few.ts"

type Distributive<T> = T extends unknown ? Omit<T, "agent" | "at" | "sessionId"> : never
export type HelperBody = Distributive<HelperNews>
export type HelperSeen = Omit<HelperNow, "kind">

export class Helpers {
  readonly #tell: (body: HelperBody, at: number) => void
  readonly #runs = new Map<string, HelperNow>()
  readonly #over = new Few(CALLS_REMEMBERED)
  /** What gave a helper work, each counted once: items by their ids, turns by theirs. */
  readonly #given = new Few(CALLS_REMEMBERED)
  #known = false

  constructor(tell: (body: HelperBody, at: number) => void) {
    this.#tell = tell
  }

  /** Whether it has been said who runs since the last connection was made. */
  get known(): boolean {
    return this.#known
  }
  get running(): HelperNow[] {
    return [...this.#runs.values()]
  }

  /** It runs. `by`: what gave it work; without it, or said again, one that has ended stays so. */
  runs(helper: HelperSeen, at: number, by?: string): void {
    const fresh = by !== undefined && !this.#given.has(by)
    if (by !== undefined) this.#given.add(by)
    const has = this.#runs.get(helper.helperId)
    if (has) {
      // Its name may come after its first turn.
      if (has.name === undefined && helper.name !== undefined) this.#put({ ...has, name: helper.name }, at)
      return
    }
    if (this.#over.has(helper.helperId) && !fresh) return
    this.#over.delete(helper.helperId)
    this.#put({ kind: "helper", ...helper }, at)
  }

  #put(helper: HelperNow, at: number): void {
    this.#runs.set(helper.helperId, helper)
    if (this.#known) this.#tell({ kind: "runs", helper }, at)
  }

  /** It is over; the first word on how is the one that counts. */
  ended(helperId: string, how: HelperEnd, at: number): void {
    this.#over.add(helperId)
    if (this.#runs.delete(helperId)) this.#tell({ kind: "ended", helperId, how }, at)
  }

  /** Now it is known who runs, and is said whole. */
  now(at: number): void {
    this.#known = true
    this.#tell({ kind: "now", helpers: this.running }, at)
  }

  /** Codex can't be heard any more. Who ran is remembered, to be asked about. */
  lost(at: number): void {
    if (!this.#known) return
    this.#known = false
    this.#tell({ kind: "not_known" }, at)
  }
}
