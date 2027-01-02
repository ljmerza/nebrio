/**
 * New names for sessions (`session.rename`). The agent keeps the name, so it is told in its own terminal, with its own command. While it
 * can't take one (a question is open, somebody's words stand in the box) the name waits on disk and stands on the card as coming. Only the
 * newest asked for counts; one whose session ends first is dropped, and whoever writes the chat is told.
 */
import type { KeptMessagesStore } from "../../storage/src/index.ts"
import { NAME_TRIED_EVERY } from "./limits.ts"
import { errorName, storageWhy, whole, type Typing } from "./ports.ts"
import type { Known } from "./sessions.ts"
import type { Shared } from "./shared.ts"

export type RenameAnswer = "cannot" | "later" | "now"

export interface NamesOptions {
  shared: Shared
  kept: Pick<KeptMessagesStore, "pendingName" | "setPendingName" | "store">
  typing: Typing
  get(sessionId: string): Known | undefined
  /** Whoever types into a terminal for a session says so (VS-23). */
  means(terminalId: string, sessionId: string): () => void
  /** What waits is another now. */
  changed(sessionId: string): void
  /** The session ended before it took the name. */
  notTaken?(sessionId: string, name: string): void
  stopped(): boolean
}

/** A question of the agent's own is open: what is typed now would be an answer to it. */
const isAsked = (k: Known): boolean => {
  const s = k.summary.state as { kind: string; by?: string }
  return s.kind === "asks_you" && s.by !== "question_in_words"
}

export class Names {
  readonly #o: NamesOptions
  /** One try at a time for each session. */
  readonly #trying = new Map<string, Promise<RenameAnswer>>()
  #next?: () => void

  constructor(o: NamesOptions) {
    this.#o = o
  }

  waiting(sessionId: string): string | undefined {
    return this.#o.kept.pendingName(sessionId)?.name
  }

  /** `name`: as it is to be, on one line. Throws when it can't be kept. */
  async ask(k: Known, name: string): Promise<RenameAnswer> {
    if (!canTake(k)) return "cannot"
    await this.#o.kept.setPendingName(k.id, name, whole(this.#o.shared.now()))
    this.#o.changed(k.id)
    let answer = await this.#try(k.id)
    // The try under way was for an older one.
    if (answer === "now" && this.waiting(k.id) === name) answer = await this.#try(k.id)
    this.#again()
    return answer
  }

  #try(id: string): Promise<RenameAnswer> {
    const under = this.#trying.get(id)
    if (under) return under
    const p = this.#give(id).finally(() => this.#trying.delete(id))
    this.#trying.set(id, p)
    return this.#o.shared.track(p)
  }

  async #give(id: string): Promise<RenameAnswer> {
    const k = this.#o.get(id)
    const name = this.waiting(id)
    if (name === undefined) return "now"
    if (!k || !canTake(k)) {
      await this.#take(id, name)
      return "cannot"
    }
    if (isAsked(k)) return "later"
    const done = this.#o.means(k.terminalId!, id)
    try {
      const is = await this.#o.typing.say(k.terminalId!, { text: `/rename ${name}` })
      if (is.outcome === "not_done") return "later"
      // Also when nobody could see what came of it: typed twice it might stand in the conversation. The card says the agent's own word.
      await this.#take(id, name)
      return "now"
    } catch (e) {
      this.#o.shared.report({ kind: "name_failed", errorName: errorName(e) })
      return "later"
    } finally {
      done()
    }
  }

  /** It waits no more, if it is still that one. */
  async #take(id: string, name: string): Promise<boolean> {
    try {
      // Another may have been asked for since, also one whose writing is still under way.
      const was = await this.#o.kept.store.update((d) => {
        const i = d.pendingNames.findIndex((p) => p.sessionId === id && p.name === name)
        if (i >= 0) d.pendingNames.splice(i, 1)
        return i >= 0
      })
      if (!was) return false
    } catch (e) {
      this.#o.shared.report({ kind: "storage_failed", what: "kept_messages", why: storageWhy(e) })
    }
    this.#o.changed(id)
    return true
  }

  /** After everything was looked at: tries what waits, and drops what waits for a session that ended. */
  look(): void {
    for (const { sessionId: id, name } of this.#o.kept.store.get().pendingNames) {
      const k = this.#o.get(id)
      if (k && canTake(k)) {
        if (!isAsked(k)) void this.#try(id)
      } else if (!this.#trying.has(id)) {
        const p = this.#take(id, name).then((was) => {
          if (was) this.#o.notTaken?.(id, name)
          return "cannot" as const
        })
        this.#trying.set(id, p.finally(() => this.#trying.delete(id)))
        void this.#o.shared.track(p)
      }
    }
    this.#again()
  }

  #again(): void {
    if (this.#next || this.#o.stopped() || this.#o.kept.store.get().pendingNames.length === 0) return
    this.#next = this.#o.shared.timer.after(NAME_TRIED_EVERY, () => {
      this.#next = undefined
      this.look()
    })
  }

  stop(): void {
    this.#next?.()
    this.#next = undefined
  }

  /** Sessions are called otherwise now, or went on as another. */
  async renamed(names: ReadonlyMap<string, string>): Promise<void> {
    if (!this.#o.kept.store.get().pendingNames.some((p) => names.has(p.sessionId))) return
    await this.#o.kept.store.update((d) => {
      for (const p of d.pendingNames) p.sessionId = names.get(p.sessionId) ?? p.sessionId
      // Of two for one session the newest counts.
      const newest = new Map([...d.pendingNames].sort((a, b) => a.askedAt - b.askedAt).map((p) => [p.sessionId, p]))
      d.pendingNames = [...newest.values()]
    })
  }
}

/** Only Claude Code takes a name, and only where the server types. */
export const canTake = (k: Known): boolean => k.summary.agent === "claude_code" && k.terminalId !== undefined
