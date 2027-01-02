/**
 * Words this part hands to a session it started: they are kept on disk first and stay there until the agent has them (VS-26). Typing them is the
 * asks' piece's, which also answers `message.send` and `queue.*`; `flush` tells it that this session may take its words now.
 */
import type { Core } from "./core.ts"
import type { QueuedMessage } from "../../codec/src/index.ts"

export interface FirstMessage {
  messageId: string
  text: string
  attachments: unknown[]
  /** Put there by a schedule. */
  scheduleId?: string
  /** The moment it was set for: the asks' piece writes down of such a one that it went. */
  at?: number
}

export class Words {
  readonly #c: Core

  constructor(c: Core) {
    this.#c = c
  }

  /** Once for each message id. Throws where it can't be written down: then nobody may believe that it is kept. */
  async keep(sessionId: string, deviceId: string, m: FirstMessage, asks = false): Promise<void> {
    await this.#c.o.storage.kept.keep({
      sessionId, deviceId,
      queued: {
        messageId: m.messageId, text: m.text, attachments: m.attachments as QueuedMessage["attachments"], writtenAt: this.#c.o.clock.now(), where: "kept_by_server",
        changeable: true, ...(asks ? { heldBecause: "menu_open" as const } : {}), ...(m.scheduleId !== undefined ? { scheduleId: m.scheduleId } : {}),
        ...(m.at !== undefined ? { later: { kind: "at" as const, at: m.at } } : {}),
      },
    })
  }
  /** The same where nobody can be told any more: the session is there already. */
  async first(sessionId: string, deviceId: string, m: FirstMessage | undefined, asks: boolean): Promise<void> {
    if (m) await this.keep(sessionId, deviceId, m, asks).catch(() => this.#c.report({ kind: "store_failed", what: "kept_messages" }))
    this.#c.o.desk.flush(sessionId)
  }
}
