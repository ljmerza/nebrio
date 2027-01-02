/** A made-up app's copy of one followed conversation, kept as PROTOCOL 3.4 says an app keeps it. */
import type { ChatCursor, ChatEntry } from "../../codec/src/index.ts"
import type { ChatUpdate, FollowAnswer } from "../src/chat.ts"

/** An app's copy of one conversation, as the app keeps it (PROTOCOL 3.4). */
export class App {
  entries = new Map<string, ChatEntry>()
  cursor: ChatCursor | null = null
  reachedStart = false
  /** Something didn't fit (a gap, another epoch, an append of another length): follow again with the cursor. */
  stale = false
  updates = 0
  catchUps = 0
  resets = 0
  gaps = 0

  lowest(): number {
    let low = Infinity
    for (const e of this.entries.values()) low = Math.min(low, e.order)
    return low
  }
  #lastOrder(): number {
    let hi = 0
    for (const e of this.entries.values()) hi = Math.max(hi, e.order)
    return hi
  }

  followed(a: FollowAnswer): void {
    if (a.reset) this.resets++
    else this.catchUps++
    if (a.reset) {
      this.entries.clear()
      this.reachedStart = a.reachedStart
    } else if (a.reachedStart) this.reachedStart = true
    const low = this.entries.size ? this.lowest() : -Infinity
    for (const e of a.entries) if (a.reset || this.reachedStart || e.order >= low) this.entries.set(e.id, structuredClone(e))
    for (const id of a.removed) this.entries.delete(id)
    this.cursor = { epoch: a.epoch, revision: a.revision, lastOrder: this.#lastOrder() }
    this.stale = false
  }

  update(u: ChatUpdate): void {
    this.updates++
    if (this.stale) return
    if (!this.cursor || u.epoch !== this.cursor.epoch || u.revision !== this.cursor.revision + 1) {
      this.gaps++
      this.stale = true
      return
    }
    const low = this.reachedStart ? -Infinity : this.lowest()
    for (const e of u.upserts) if (this.entries.has(e.id) || e.order >= low) this.entries.set(e.id, structuredClone(e))
    for (const id of u.removed) this.entries.delete(id)
    for (const a of u.appends) {
      const e = this.entries.get(a.id)
      if (!e) continue
      if (e.kind !== "reply" || e.markdown.length !== a.from) {
        this.stale = true
        return
      }
      e.markdown += a.text
    }
    this.cursor = { epoch: u.epoch, revision: u.revision, lastOrder: this.#lastOrder() }
  }

  paged(p: { entries: ChatEntry[]; reachedStart: boolean }): void {
    for (const e of p.entries) if (!this.entries.has(e.id)) this.entries.set(e.id, structuredClone(e))
    if (p.reachedStart) this.reachedStart = true
  }

  sorted(): ChatEntry[] {
    return [...this.entries.values()].sort((a, b) => a.order - b.order)
  }
}

