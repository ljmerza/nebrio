/**
 * The terminals the server holds: which there are, what their screens show and since when, and which session each was started for. Which
 * session one shows now is worked out by the watcher (from Claude Code's files, the news and the start) and kept here for whoever types.
 */
import { lowerId } from "../accounts.ts"
import type { WhatScreenSays } from "../decide.ts"
import type { HeldTerminal, ShownIn, Terminals } from "../ports.ts"

/** An agent's own id for a conversation, with its account's behind an `@` where two have the same. A path is none (NS-6). */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}(@[A-Za-z0-9][A-Za-z0-9_-]{0,127})?$/

/** Which moment something was seen at, as `later` orders it. */
export interface Moment {
  now: number
  era: number
  /** Counts everything that is seen. */
  seq(): number
}

interface Seen {
  kind: WhatScreenSays["kind"]
  working?: boolean
  menu?: string
  since: number
  era: number
  seq: number
  fromWorking?: boolean
}

export class HeldTerminals {
  readonly #source: Terminals
  readonly #berths?: ShownIn
  #all = new Map<string, HeldTerminal>()
  /** The session each was started for: said once, meant from then on, whatever it is called since. */
  readonly #startedFor = new Map<string, { told: string; id: string }>()
  readonly #screens = new Map<string, Seen>()
  readonly #shows = new Map<string, string>()
  readonly #followers = new Map<string, Set<(sessionId: string) => void>>()
  /** The sessions that whoever types into a terminal just now means. */
  readonly #meant = new Map<string, Set<{ id: string }>>()

  constructor(source: Terminals, berths?: ShownIn) {
    this.#source = source
    this.#berths = berths
  }

  /** Takes what is there and keeps up. `changed`: a terminal is another now, or gone (`now` null). Returns how to stop. */
  start(changed: (before: HeldTerminal | undefined, now: HeldTerminal | null) => void): () => void {
    const stop = this.#source.onChange((id, now) => {
      const before = this.#all.get(id)
      if (now) this.#all.set(id, now)
      else this.#forget(id)
      changed(before, now)
    })
    for (const t of this.#source.list()) this.#all.set(t.terminalId, t)
    return stop
  }

  #forget(id: string): void {
    this.#all.delete(id)
    this.#startedFor.delete(id)
    this.#screens.delete(id)
    this.#shows.delete(id)
  }

  all(): HeldTerminal[] {
    return [...this.#all.values()]
  }
  get(terminalId: string): HeldTerminal | undefined {
    return this.#all.get(terminalId)
  }

  /** The session it was started for. `nameNow`: what a session told by that name is called now. */
  startedFor(t: HeldTerminal, nameNow: (id: string) => string): string | undefined {
    if (t.startedFor === undefined || !SESSION_ID.test(t.startedFor)) return undefined
    const told = lowerId(t.startedFor)
    let f = this.#startedFor.get(t.terminalId)
    if (f?.told !== told) this.#startedFor.set(t.terminalId, (f = { told, id: nameNow(told) }))
    return f.id
  }

  /** Sessions are called otherwise now. */
  renamed(names: ReadonlyMap<string, string>): void {
    for (const f of this.#startedFor.values()) f.id = names.get(f.id) ?? f.id
    for (const all of this.#meant.values()) for (const m of all) m.id = names.get(m.id) ?? m.id
    for (const [t, id] of this.#shows) if (names.has(id)) this.shows(t, names.get(id)!)
  }

  /** The screen, with when it became so: a change between working and quiet, or to another menu. */
  screenFor(t: HeldTerminal, at: Moment): WhatScreenSays {
    const s = t.screen
    const working = s.kind === "box" ? s.working : undefined
    const menu = s.kind === "menu" ? JSON.stringify(s.menu) : undefined
    let seen = this.#screens.get(t.terminalId)
    if (!seen || seen.kind !== s.kind || seen.working !== working || seen.menu !== menu) {
      seen = { kind: s.kind, working, menu, since: at.now, era: at.era, seq: at.seq(), fromWorking: seen ? seen.kind === "box" && seen.working === true : undefined }
      this.#screens.set(t.terminalId, seen)
    }
    const v: WhatScreenSays = { kind: s.kind, since: seen.since, era: seen.era, seq: seen.seq }
    if (seen.fromWorking !== undefined) v.fromWorking = seen.fromWorking
    if (s.kind === "box") {
      v.working = s.working
      if (s.workingWord) v.workingWord = s.workingWord
    }
    if (s.kind === "menu") v.menu = s.menu
    return v
  }

  /** It shows this session now, or none that is known. Whoever holds its screen open is told when that is another. */
  shows(terminalId: string, sessionId: string | undefined): void {
    const before = this.#shows.get(terminalId)
    if (before === sessionId) return
    if (sessionId === undefined) this.#shows.delete(terminalId)
    else this.#shows.set(terminalId, sessionId)
    this.#berths?.setSession(terminalId, sessionId ?? null)
    if (before !== undefined && sessionId !== undefined) for (const f of [...(this.#followers.get(terminalId) ?? [])]) f(sessionId)
  }

  shown(terminalId: string): string | undefined {
    return this.#shows.get(terminalId)
  }

  /** Whoever begins to type for a session says so; what it gives back is called when it has done. */
  means(terminalId: string, sessionId: string): () => void {
    const all = this.#meant.get(terminalId) ?? new Set()
    const m = { id: sessionId }
    this.#meant.set(terminalId, all.add(m))
    return () => {
      all.delete(m)
      if (all.size === 0 && this.#meant.get(terminalId) === all) this.#meant.delete(terminalId)
    }
  }

  /** Whether it still shows every session somebody types there for (VS-23). Asked before every key. */
  stillShows(terminalId: string): boolean {
    const t = this.#all.get(terminalId)
    if (!t || t.ended) return false
    const now = this.#shows.get(terminalId)
    return [...(this.#meant.get(terminalId) ?? [])].every((m) => m.id === now)
  }

  onOtherSession(terminalId: string, told: (sessionId: string) => void): () => void {
    const all = this.#followers.get(terminalId) ?? new Set()
    this.#followers.set(terminalId, all.add(told))
    return () => {
      all.delete(told)
      if (all.size === 0) this.#followers.delete(terminalId)
    }
  }
}

