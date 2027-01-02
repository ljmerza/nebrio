/**
 * One-use tickets for `GET /v1/view/<ticket>` (PROTOCOL §2.4, CS-43): for `LINKS.ticketMs`, once, only for the device that asked. A ticket holds no
 * path but the file itself, opened when the yes was given, or bytes in memory: there is nothing left to exchange. A file nobody fetched is closed.
 */
import { randomBytes } from "node:crypto"
import type { FileHandle } from "node:fs/promises"
import type { Clock, Timer } from "./ports.ts"
import { LINKS } from "./values.ts"

export interface Ticketed {
  deviceId: string
  /** The open file; or the bytes themselves, for a side of a comparison, which may be no file at all. */
  what: FileHandle | Uint8Array
  size: number
  mime: string
  /** Its name, for what is kept and not looked at: a patch, sent as an attachment. */
  attachment?: string
}

const inMemory = (t: Ticketed): number => (t.what instanceof Uint8Array ? t.what.length : 0)

/** A side of a comparison that is a picture, as a page gets it. */
export function pictureTicket(to: Tickets, deviceId: string, s: { mime: string; bytes: Uint8Array }): { ticket: string; mime: string; size: number } {
  const size = s.bytes.length
  return { ticket: to.issue({ deviceId, what: s.bytes, size, mime: s.mime }), mime: s.mime, size }
}

export class Tickets {
  /** By their words, the oldest first. */
  readonly #out = new Map<string, Ticketed & { until: number; cancel: () => void }>()
  readonly #clock: Clock
  readonly #timer: Timer

  constructor(clock: Clock, timer: Timer) {
    this.#clock = clock
    this.#timer = timer
  }

  /** The word of a ticket for `t`, whose file is the ticket's to close from now on. */
  issue(t: Ticketed): string {
    const ticket = `vt_${randomBytes(24).toString("base64url")}`
    this.#out.set(ticket, { ...t, until: this.#clock.now() + LINKS.ticketMs, cancel: this.#timer.after(LINKS.ticketMs, () => this.#drop(ticket)) })
    let held = [...this.#out.values()].reduce((sum, x) => sum + inMemory(x), 0)
    for (const [old, x] of this.#out) {
      if (held <= LINKS.ticketBytes || old === ticket) break
      if (inMemory(x) === 0) continue
      held -= inMemory(x)
      this.#drop(old)
    }
    return ticket
  }

  /** What a ticket is for, once and in its time; the caller closes the file. Another device's try doesn't use it up. */
  take(ticket: string, deviceId: string): Ticketed | null {
    const t = this.#out.get(ticket)
    if (!t || t.deviceId !== deviceId) return null
    if (this.#clock.now() > t.until) return this.#drop(ticket)
    t.cancel()
    this.#out.delete(ticket)
    return t
  }

  #drop(ticket: string): null {
    const t = this.#out.get(ticket)
    this.#out.delete(ticket)
    t?.cancel()
    if (t && !(t.what instanceof Uint8Array)) void t.what.close().catch(() => {})
    return null
  }

  get size(): number {
    return this.#out.size
  }

  close(): void {
    for (const ticket of [...this.#out.keys()]) this.#drop(ticket)
  }
}
