/**
 * Where a session gets the folder it works in, and one a command started is written down with its id (DESIGN §10.2, SAFETY TS-2, TS-111). The place
 * itself was taken by the line, in one step; here its session's id gets on disk, before anything of it is made: whoever starts the server again
 * finds an entry whose session is there, or one that nothing was made for.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import type { Copies } from "./copies.ts"
import type { PlaceAsked, Places, PlaceTaken, SessionEnded } from "../../box/src/halves.ts"
import type { Refused } from "../../box/src/refused.ts"

/** Told once, of the first session made in it. A refusal: nothing is made. */
export type Named = (sessionId: string) => Promise<Refused | null>

export class Placing implements Places {
  readonly #copies: () => Copies
  /** Which start this is for: the starting piece makes the id, and names nobody with it. */
  readonly #claims = new AsyncLocalStorage<{ named: Named; sessionId?: string }>()
  onEnded: (e: SessionEnded) => void = () => {}

  constructor(copies: () => Copies) {
    this.#copies = copies
  }

  /** Whatever is started in `f` holds the place that was taken for it. */
  /** Whether this start is one the line gave a place and memory already. */
  get claimed(): boolean {
    return this.#claims.getStore() !== undefined
  }
  claim<T>(named: Named, f: () => Promise<T>): Promise<T> {
    return this.#claims.run({ named }, f)
  }

  async takePlace(p: PlaceAsked): Promise<PlaceTaken | Refused> {
    const claim = this.#claims.getStore()
    if (claim && claim.sessionId === undefined) {
      claim.sessionId = p.sessionId
      const no = await claim.named(p.sessionId)
      if (no) return no
    }
    return p.onCopy ? this.#copies().make({ sessionId: p.sessionId, folder: p.folder, signal: p.signal, disk: p.disk }) : { folder: p.folder }
  }
  ended(e: SessionEnded): void {
    this.onEnded(e)
  }
}
