/**
 * Since when a session stands still for the person (`waitsSince`, PROTOCOL §6.3). A question says itself when it was asked. A menu says nothing, so
 * the first moment it was seen is kept, on disk too: it is the same moment after a restart of the server, and when a question that was an ask
 * goes on as the terminal's own menu.
 */
import type { WaitingStore } from "../../storage/src/index.ts"
import type { Decision } from "./decide.ts"
import type { Dossier } from "./dossier.ts"
import { SINCE_LOOKED_FOR } from "./limits.ts"
import { whole } from "./ports.ts"

export interface SinceOptions {
  store: Pick<WaitingStore, "setSince" | "sinceOf" | "store">
  now(): number
  /** Waits for a write, and tells when it failed. */
  written(p: Promise<unknown>): void
}

export class Since {
  readonly #o: SinceOptions
  readonly #startedAt: number

  constructor(o: SinceOptions) {
    this.#o = o
    this.#startedAt = o.now()
  }

  /** Since when it waits, or undefined where it doesn't. */
  of(r: Dossier, d: Decision, now: number): number | undefined {
    if (d.dialogCloses) return undefined
    const kept = r.waitsSince ?? this.#o.store.sinceOf(r.id)
    if (d.state.kind !== "asks_you") {
      // Its screen isn't read yet, or not again: that says nothing. Right after a start its terminal may not even be there.
      const terminal = r.carrier.terminal
      if (terminal && !terminal.ended && terminal.screen.kind === "starting") return undefined
      if (kept !== undefined && (r.waitsSince !== undefined || !this.#looksStill())) this.#keep(r, undefined)
      return undefined
    }
    const asked = (r.parts.asks ?? []).map((a) => a.openedAt)
    const said = d.state.by === "question_in_words" ? r.said?.lastReadableAt : undefined
    const since = whole(Math.min(now, asked.length > 0 ? Math.min(...asked) : (said ?? kept ?? now)))
    if (since !== r.waitsSince || since !== this.#o.store.sinceOf(r.id)) this.#keep(r, since)
    return since
  }

  /** The same where it began before this server was started; what begins now is dated by whoever sees it. */
  fromBefore(since: number | undefined): number | undefined {
    return since !== undefined && since < this.#startedAt ? since : undefined
  }

  /** It is off the list. */
  over(r: Dossier): void {
    if (r.waitsSince !== undefined || !this.#looksStill()) this.#keep(r, undefined)
  }

  /** What is kept of sessions that didn't come back after a start. */
  sweep(listed: (sessionId: string) => boolean): void {
    if (this.#looksStill()) return
    for (const { sessionId } of this.#o.store.store.get().since) if (!listed(sessionId)) this.#o.written(this.#o.store.setSince(sessionId, undefined))
  }

  #looksStill(): boolean {
    return this.#o.now() - this.#startedAt < SINCE_LOOKED_FOR
  }

  #keep(r: Dossier, at: number | undefined): void {
    r.waitsSince = at
    if (this.#o.store.sinceOf(r.id) !== at) this.#o.written(this.#o.store.setSince(r.id, at))
  }
}
