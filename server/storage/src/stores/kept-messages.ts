/**
 * `kept-messages.json` (STORAGE §2.6): messages held by the server until an ask is settled or a turn ends, names
 * waiting to be given, and a short record of messages set for later that went (7 days).
 *
 * A message is kept only once it is on disk: answer `delivered: "kept"` after `keep()` resolves, never before. A message
 * leaves the file only when it was sent or returned (`take()`). Before its first key goes in, `onItsWay` is written beside it, so
 * that a server that starts after one that ended in the middle looks for it and never types it again. Missing → empty; damaged → set aside, owner told, empty:
 * the sending device still holds every kept message (`OutboxMessage.State.KeptByServer`) until it is in the chat.
 */
import type { KeptMessagesFile } from "../../../../contract/ts/storage.ts"
import type { QueuedMessage } from "../../../../contract/ts/sessions.ts"
import { JsonStore, keepWhere, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { keptMessagesShape } from "../shapes.ts"
import { LATER_SENT_FOR } from "../limits.ts"

export const KEPT_MESSAGES = "kept-messages.json"

export type Kept = KeptMessagesFile["messages"][number]
export type PendingName = KeptMessagesFile["pendingNames"][number]
export type LaterSent = KeptMessagesFile["laterSent"][number]
export type OnItsWay = NonNullable<Kept["onItsWay"]>

export class KeptMessagesStore extends OverFile<JsonStore<KeptMessagesFile>> {
  static async open(folder: StateFolder): Promise<KeptMessagesStore> {
    const store = await JsonStore.open<KeptMessagesFile>(folder, {
      file: KEPT_MESSAGES,
      mode: 0o600,
      shape: keptMessagesShape,
      empty: () => ({ format: 1, messages: [], pendingNames: [], laterSent: [] }),
      limit: (d, now) => keepWhere(d.laterSent, (s) => now - s.sentAt < LATER_SENT_FOR),
      onLost: (_read, how) => ({ kind: "kept_messages_lost", ...how }),
    })
    return new KeptMessagesStore(store)
  }

  /** Whether the file was found damaged (or unreadable) at start, so its messages are with the devices only. */
  get lost(): boolean {
    return this.store.lost
  }

  /** What waits for one session, or for all. First written, first in the list. */
  list(sessionId?: string): readonly Kept[] {
    const all = this.store.get().messages.filter((m) => sessionId === undefined || m.sessionId === sessionId)
    return [...all].sort((a, b) => a.ordinal - b.ordinal)
  }

  find(sessionId: string, messageId: string): Kept | undefined {
    return this.store.get().messages.find((m) => m.sessionId === sessionId && m.queued.messageId === messageId)
  }

  /**
   * Keeps a message; resolves with its ordinal (after every message kept before it) once on disk. A message id already
   * kept for that session is not kept twice: its existing ordinal is returned.
   */
  keep(m: { sessionId: string; deviceId: string; queued: QueuedMessage; returnAt?: number; onItsWay?: OnItsWay }): Promise<number> {
    return this.store.update((d) => {
      const cur = d.messages.find((x) => x.sessionId === m.sessionId && x.queued.messageId === m.queued.messageId)
      if (cur) return cur.ordinal
      const ordinal = nextOrdinal(d)
      const e: Kept = { sessionId: m.sessionId, deviceId: m.deviceId, ordinal, queued: structuredClone(m.queued) }
      if (m.returnAt !== undefined) e.returnAt = m.returnAt
      if (m.onItsWay) e.onItsWay = structuredClone(m.onItsWay)
      d.messages.push(e)
      return ordinal
    })
  }

  /** How far a message got on its way to the agent; `undefined`: nothing of it stands there. Throws if it isn't kept. */
  setOnItsWay(sessionId: string, messageId: string, how: OnItsWay | undefined): Promise<void> {
    return this.store.update((d) => {
      const x = d.messages.find((m) => m.sessionId === sessionId && m.queued.messageId === messageId)
      if (!x) throw new Error("not kept")
      if (how) x.onItsWay = structuredClone(how)
      else delete x.onItsWay
    })
  }

  /**
   * These messages are `to`'s from now on, behind what it has: in one write, so that none is ever in both. The conversation in which one on its way is
   * to be looked for stays the one it was typed in.
   */
  move(from: string, to: string, messageIds: readonly string[]): Promise<void> {
    return this.store.update((d) => {
      for (const id of messageIds) {
        const i = d.messages.findIndex((m) => m.sessionId === from && m.queued.messageId === id)
        if (i < 0) continue
        const e = d.messages.splice(i, 1)[0]!
        if (d.messages.some((m) => m.sessionId === to && m.queued.messageId === id)) continue
        if (e.onItsWay) e.onItsWay.in ??= from
        delete e.returnAt
        d.messages.push({ ...e, sessionId: to, ordinal: nextOrdinal(d) })
      }
    })
  }

  /** Changes a kept message (held, changed, released). Throws if it isn't kept. */
  change(sessionId: string, messageId: string, fn: (q: QueuedMessage) => void): Promise<void> {
    return this.store.update((d) => {
      const x = d.messages.find((m) => m.sessionId === sessionId && m.queued.messageId === messageId)
      if (!x) throw new Error("not kept")
      fn(x.queued)
    })
  }

  /**
   * Removes a message that was sent or handed back; resolves with it (null if it wasn't kept) once on disk. `later`: it was set for later and has gone,
   * which is written down in the same step.
   */
  take(sessionId: string, messageId: string, later?: LaterSent): Promise<Kept | null> {
    return this.store.update((d) => {
      if (later) d.laterSent.push({ ...later })
      const i = d.messages.findIndex((m) => m.sessionId === sessionId && m.queued.messageId === messageId)
      if (i < 0) return null
      return d.messages.splice(i, 1)[0]!
    })
  }

  /** When a session ended and wasn't picked up: hand its messages back at `at` (or `undefined`: it was picked up). */
  setReturnAt(sessionId: string, at: number | undefined): Promise<void> {
    return this.store.update((d) => {
      for (const m of d.messages) {
        if (m.sessionId !== sessionId) continue
        if (at === undefined) delete m.returnAt
        else m.returnAt = at
      }
    })
  }

  /** Those that have waited long enough and go back to the person now, first written first. */
  dueForReturn(now: number): readonly Kept[] {
    return this.list().filter((m) => m.returnAt !== undefined && m.returnAt <= now)
  }

  /** A name asked for while the agent couldn't take one: only the newest per session is kept. */
  setPendingName(sessionId: string, name: string, askedAt: number): Promise<void> {
    return this.store.update((d) => {
      keepWhere(d.pendingNames, (p) => p.sessionId !== sessionId)
      d.pendingNames.push({ sessionId, name, askedAt })
    })
  }

  pendingName(sessionId: string): PendingName | undefined {
    return this.store.get().pendingNames.find((p) => p.sessionId === sessionId)
  }

  /** Records that a message set for later went (kept seven days). */
  laterWent(s: LaterSent): Promise<void> {
    return this.store.update((d) => {
      d.laterSent.push({ ...s })
    })
  }

  laterSent(sessionId?: string): readonly LaterSent[] {
    return this.store.get().laterSent.filter((s) => sessionId === undefined || s.sessionId === sessionId)
  }
}

const nextOrdinal = (d: KeptMessagesFile): number => d.messages.reduce((mx, x) => Math.max(mx, x.ordinal + 1), 0)
