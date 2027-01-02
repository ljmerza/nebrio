/**
 * The word before a session's end, for Codex. It isn't known whether Codex takes up a word steered into a running turn before
 * that turn ends, so both ways are open: into the turn, and, when the turn ended without it, as a message of its own. It arrives once: it carries an
 * id Codex gives back with the message, and before it is sent a second time the conversation is looked at.
 */
import { randomUUID } from "node:crypto"
import { WORD_PATIENCE_MS, WORD_SENDS_MAX } from "../numbers.ts"
import type { CodexOutcome } from "../ports.ts"

export interface WordPort {
  /** The session is still held here, and isn't being ended. */
  there(): boolean
  /** The turn running now. */
  turn(): string | undefined
  send(words: string, id: string): Promise<CodexOutcome & { queued?: boolean }>
  /** Whether it stands in the last turns. */
  taken(words: string, id: string): Promise<"no" | "unknown" | "yes">
}

export class Word {
  readonly id = `nebrio-end-${randomUUID()}`
  readonly #port: WordPort
  #now?: Promise<boolean>
  #arrived = false
  /** Sent, and not seen to arrive: the turn it went into, and until when that turn is waited for. */
  #sent?: { into?: string; until: number }
  #sends = 0
  #wake: () => void = () => {}

  constructor(port: WordPort) {
    this.#port = port
  }

  /** True once it has arrived; false: not now (asking again never sends one twice that arrived). */
  type(words: string): Promise<boolean> {
    this.#now ??= this.#type(words).finally(() => (this.#now = undefined))
    return this.#now
  }

  /** Codex says the message with this id was taken up. */
  heard(id: unknown): void {
    if (id !== this.id) return
    this.#arrived = true
    this.#wake()
  }

  /** The turn ended, or the session has gone: it is looked at again. */
  look(): void {
    this.#wake()
  }

  async #type(words: string): Promise<boolean> {
    for (;;) {
      if (this.#arrived) return true
      if (!this.#port.there()) return false
      const woken = new Promise<void>((r) => (this.#wake = r))
      if (this.#sent) {
        const t = await this.#port.taken(words, this.id)
        if (t === "yes") this.#arrived = true
        if (this.#arrived) return true
        if (t === "unknown" || !this.#port.there()) return false
        const left = this.#sent.until - Date.now()
        if (this.#sent.into !== undefined && this.#port.turn() === this.#sent.into && left > 0) {
          await within(woken, left)
          continue
        }
        if (this.#sends >= WORD_SENDS_MAX) return false
      }
      const into = this.#port.turn()
      const before = this.#sent
      this.#sent = { into, until: Date.now() + WORD_PATIENCE_MS }
      this.#sends++
      const r = await this.#port.send(words, this.id)
      if (r.outcome === "not_done") {
        this.#sent = before
        this.#sends--
        return this.#arrived
      }
      if (r.outcome === "not_known") return this.#arrived
      // A turn of its own begins with it; one that was running has only been handed it, and is waited for however long it takes.
      if (!r.queued) this.#arrived = true
      else this.#sent = { into: into ?? this.#port.turn(), until: Infinity }
    }
  }
}

function within(p: Promise<void>, ms: number): Promise<void> {
  if (ms === Infinity) return p
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    t.unref()
    void p.then(() => {
      clearTimeout(t)
      resolve()
    })
  })
}
