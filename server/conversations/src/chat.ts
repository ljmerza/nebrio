/**
 * A followed conversation (PROTOCOL 3.4): its entries kept read, numbered changes joined to at most ten a second,
 * pages, and catch-up from a cursor.
 *
 * - `epoch` names one reading of the file. It changes when the file is rewritten and read again (and with the server).
 * - `revision` counts the updates sent within an epoch. Each `chat_update` is one revision; a big change is split
 *   over several, each within the message's limits.
 * - The changes of the last 1,000 revisions are kept (which ids changed, which went), so an app coming back with its
 *   cursor gets only what changed; older than that, or too much, and it gets the latest page again (`reset: true`).
 */
import type { ChatEntry, ChatCursor, ConversationRef } from "../../codec/src/index.ts"
import type { ConversationAt } from "./said.ts"
import type { ChatOp } from "./derive.ts"
import type { Clock, Timer } from "./ports.ts"
import { CHAT_LIMITS, CHAT_PAGE } from "./limits.ts"
import { passingEntry } from "./passing.ts"
import { ConversationReader, type ReaderOptions } from "./reader.ts"

export interface ChatUpdate {
  type: "chat_update"
  conversation: ConversationRef
  epoch: string
  revision: number
  upserts: ChatEntry[]
  removed: string[]
  appends: { id: string; from: number; text: string }[]
}

export interface FollowAnswer {
  epoch: string
  revision: number
  reset: boolean
  entries: ChatEntry[]
  removed: string[]
  reachedStart: boolean
}

type Pending = { kind: "upsert" } | { kind: "remove" } | { kind: "append"; from: number; text: string }

interface LoggedRevision {
  revision: number
  changed: string[]
  removed: string[]
}

export interface Follower {
  send(update: ChatUpdate): void
}

function sizeOf(e: unknown): number {
  return JSON.stringify(e).length
}

export class ChatView {
  readonly conversation: ConversationRef
  readonly reader: ConversationReader
  readonly #clock: Clock
  readonly #timer: Timer
  #revision = 0
  #pending = new Map<string, Pending>()
  #log: LoggedRevision[] = []
  #followers = new Set<Follower>()
  /** Entries told as one of another kind, since theirs doesn't pass: nothing can be added to the end of such a one. */
  #replaced = new Set<string>()
  #cancelFlush: (() => void) | null = null
  #lastFlush = -Infinity
  #reading = true
  #resetToTell = false
  #ready: Promise<void>
  #stopped = false
  /** After each flush. */
  flushed?: () => void
  /** Before each flush: puts into the entries what isn't in the file, so that it goes along at once. */
  adjust?: () => void

  constructor(o: { at: ConversationAt; conversation: ConversationRef; clock: Clock; timer: Timer; reader?: Omit<ReaderOptions, "caughtUp" | "changed" | "keepEntries" | "reset"> }) {
    this.conversation = o.conversation
    this.#clock = o.clock
    this.#timer = o.timer
    this.reader = new ConversationReader(o.at, {
      ...o.reader,
      keepEntries: true,
      changed: (ops) => this.#ops(ops),
      reset: () => this.#reset(),
      caughtUp: () => this.#caughtUp(),
    })
    this.#ready = this.reader.start().then(() => {
      // No file yet: whatever is written later is told change by change.
      if (this.#reading && !this.reader.exists) this.#reading = false
    })
  }

  /** Something outside the file changed. */
  poke(): void {
    this.#schedule()
  }

  /** Resolves once the file has been read to its end the first time. */
  ready(): Promise<void> {
    return this.#ready
  }

  get epoch(): string {
    return this.reader.epoch
  }
  get revision(): number {
    return this.#revision
  }
  get followers(): number {
    return this.#followers.size
  }

  stop(): void {
    this.#stopped = true
    this.#cancelFlush?.()
    this.#cancelFlush = null
    this.reader.stop()
    this.#followers.clear()
  }

  // ---------------------------------------------------------------- changes

  #ops(ops: ChatOp[]): void {
    if (this.#reading) return // a first reading (or a reading again) is told as a whole, not change by change
    for (const op of ops) {
      const prev = this.#pending.get(op.id)
      if (op.op === "upsert") this.#pending.set(op.id, { kind: "upsert" })
      else if (op.op === "remove") this.#pending.set(op.id, { kind: "remove" })
      else if (!prev) this.#pending.set(op.id, { kind: "append", from: op.from, text: op.text })
      else if (prev.kind === "append" && prev.from + prev.text.length === op.from) prev.text += op.text
      else if (prev.kind === "append") this.#pending.set(op.id, { kind: "upsert" })
      // after an upsert or a removal an append changes nothing more
    }
    this.#schedule()
  }

  #reset(): void {
    this.#reading = true
    this.#pending.clear()
    this.#replaced.clear()
    this.#log = []
    this.#revision = 0
    this.#resetToTell = true
  }

  #caughtUp(): void {
    if (!this.#reading) return
    this.#reading = false
    if (this.#resetToTell) this.#schedule()
  }

  #unschedule(): void {
    this.#cancelFlush?.()
    this.#cancelFlush = null
  }

  #schedule(): void {
    if (this.#cancelFlush || this.#stopped) return
    const wait = Math.max(0, this.#lastFlush + CHAT_LIMITS.joinMs - this.#clock.now())
    this.#cancelFlush = this.#timer.after(wait, () => {
      this.#cancelFlush = null
      this.flush()
    })
  }

  /** Sends what waits now (also before answering a follow, so the answer and the updates after it join exactly). */
  flush(): void {
    this.#unschedule()
    if (this.#reading) return
    if (this.#resetToTell) {
      // The file was read again: say so with the new epoch; followers follow again and get the latest page.
      this.#resetToTell = false
      this.#pending.clear()
      this.#emit([], [], [])
    }
    this.adjust?.()
    this.reader.tell()
    this.#unschedule() // what that brought goes out now
    if (this.#pending.size === 0) {
      this.flushed?.()
      return
    }
    const d = this.reader.deriver
    let upserts: ChatEntry[] = []
    let removed: string[] = []
    let appends: ChatUpdate["appends"] = []
    let bytes = 0
    const out = () => {
      if (!upserts.length && !removed.length && !appends.length) return
      this.#emit(upserts, removed, appends)
      upserts = []
      removed = []
      appends = []
      bytes = 0
    }
    // In order of the entries, so an app applying one update at a time never sees a later entry before an earlier one.
    const items = [...this.#pending.entries()]
    this.#pending.clear()
    items.sort((a, b) => (d.entry(a[0])?.order ?? Infinity) - (d.entry(b[0])?.order ?? Infinity))
    for (const [id, p] of items) {
      const e = d.entry(id)
      if (p.kind === "remove" || !e) {
        if (removed.length >= CHAT_LIMITS.maxPerUpdate) out()
        removed.push(id)
        continue
      }
      if (p.kind === "append" && !this.#replaced.has(id)) {
        const size = p.text.length
        if (appends.length >= CHAT_LIMITS.maxPerUpdate || bytes + size > CHAT_LIMITS.maxChars) out()
        appends.push({ id, from: p.from, text: p.text })
        bytes += size
        continue
      }
      const size = sizeOf(e)
      if (upserts.length >= CHAT_LIMITS.maxPerUpdate || (bytes + size > CHAT_LIMITS.maxChars && bytes > 0)) out()
      upserts.push(this.#passing(e))
      bytes += size
    }
    out()
    this.#lastFlush = this.#clock.now()
    this.flushed?.()
  }

  #passing(e: ChatEntry): ChatEntry {
    const sent = passingEntry(e)
    if (sent.kind !== e.kind) this.#replaced.add(e.id)
    else this.#replaced.delete(e.id)
    return sent
  }

  #emit(upserts: ChatEntry[], removed: string[], appends: ChatUpdate["appends"]): void {
    this.#revision++
    this.#log.push({ revision: this.#revision, changed: [...upserts.map((e) => e.id), ...appends.map((a) => a.id)], removed })
    if (this.#log.length > CHAT_LIMITS.keptRevisions) this.#log.splice(0, this.#log.length - CHAT_LIMITS.keptRevisions)
    const update: ChatUpdate = { type: "chat_update", conversation: this.conversation, epoch: this.epoch, revision: this.#revision, upserts, removed, appends }
    for (const f of [...this.#followers]) {
      try {
        f.send(update)
      } catch {
        this.#followers.delete(f)
      }
    }
  }

  // ---------------------------------------------------------------- following

  /** Answers a follow and adds the follower: updates after this answer go to it. */
  async follow(cursor: ChatCursor | undefined, follower: Follower): Promise<FollowAnswer> {
    await this.#ready
    this.flush()
    const answer = this.answerFor(cursor)
    this.#followers.add(follower)
    return answer
  }

  unfollow(follower: Follower): boolean {
    return this.#followers.delete(follower)
  }

  /** What a follow with this cursor gets now. */
  answerFor(cursor: ChatCursor | undefined): FollowAnswer {
    const d = this.reader.deriver
    if (cursor && cursor.epoch === this.epoch && cursor.revision <= this.#revision && !this.#reading && !this.#resetToTell) {
      const oldest = this.#log.length ? this.#log[0]!.revision : this.#revision + 1
      if (cursor.revision === this.#revision || cursor.revision >= oldest - 1) {
        // Whatever happened to an entry since: it is there as it is now, or it is gone.
        const since = this.#log.filter((r) => r.revision > cursor.revision)
        const touched = [...new Set(since.flatMap((r) => [...r.changed, ...r.removed]))]
        const entries = touched.map((id) => d.entry(id)).filter((e) => e !== undefined)
        const removed = touched.filter((id) => d.entry(id) === undefined)
        let bytes = 0
        for (const e of entries) bytes += sizeOf(e)
        if (entries.length <= CHAT_LIMITS.maxFollowEntries && removed.length <= CHAT_LIMITS.maxFollowEntries && bytes <= 2 * CHAT_LIMITS.maxChars) {
          entries.sort((a, b) => a.order - b.order)
          const ids = d.idsInOrder()
          return {
            epoch: this.epoch,
            revision: this.#revision,
            reset: false,
            entries: entries.map((e) => this.#passing(e)),
            removed,
            // True only when what is sent holds the very first entry (or there is none).
            reachedStart: ids.length === 0 || entries.some((e) => e.id === ids[0]),
          }
        }
      }
    }
    const page = this.pageBefore(Infinity, CHAT_PAGE)
    return { epoch: this.epoch, revision: this.#revision, reset: true, entries: page.entries, removed: [], reachedStart: page.reachedStart }
  }

  /** The entries before `before` (an order), at most `limit`, the newest of them; within the size limit. */
  pageBefore(before: number, limit: number): { entries: ChatEntry[]; reachedStart: boolean } {
    const d = this.reader.deriver
    const ids = d.idsInOrder()
    const out: ChatEntry[] = []
    let bytes = 0
    let i = ids.findLastIndex((id) => d.entry(id)!.order < before)
    for (; i >= 0 && out.length < limit; i--) {
      const e = d.entry(ids[i]!)!
      const size = sizeOf(e)
      if (out.length > 0 && bytes + size > 2 * CHAT_LIMITS.maxChars) break
      bytes += size
      out.push(this.#passing(e))
    }
    out.reverse()
    return { entries: out, reachedStart: i < 0 }
  }

  async page(before: number, limit: number): Promise<{ entries: ChatEntry[]; reachedStart: boolean }> {
    await this.#ready
    return this.pageBefore(before, limit)
  }
}
