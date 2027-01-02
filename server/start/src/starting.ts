/**
 * Starts that are going on: each begins once however often it is asked for, and one whose agent asks whether to trust the folder waits in its
 * terminal, for as long as it takes, until the same request comes again with the person's yes, or somebody answers it on the session's card or at the
 * computer (PROTOCOL §6.3). The yes goes in only if the agent still asks in the words the person saw, about the folder they saw (VS-12).
 */
import { randomUUID } from "node:crypto"
import { trustDigest, type ModelRef } from "../../codec/src/index.ts"
import type { Started } from "./claude.ts"
import { NEW, ok, refuse, within, type Core, type Ctx, type Refusal, type Reply } from "./core.ts"
import { trustRefused } from "./folders.ts"
import { SAYS } from "./says.ts"

export type StartResult =
  /** `modelNow`: on the model that is standard now, another than it had. `handedOver`: it goes on from a text of what was said. */
  | { kind: "started"; sessionId: string; asks: boolean; modelNow?: ModelRef; handedOver?: true }
  | { kind: "trust"; wait: TrustWait }
  | { kind: "refused"; reply: Refusal }
  /** There isn't memory for one more isolated session now, and nothing of this one was made (DESIGN §10.34). */
  | { kind: "no_memory" }
  /** It stands in the line for that, and begins by itself. */
  | { kind: "waits"; sessionId: string; waitId: string }
  | { kind: "slow" }
export const no = (reply: Refusal): StartResult => ({ kind: "refused", reply })

export type TrustSaid = { questionId: string; digest: string }

/** What a start that waits for the person's yes is for. */
export interface WaitsFor {
  /** What the request was for: a yes for one thing starts no other. */
  key: string
  /** The session that is to come back or go on; absent: a new one. */
  sessionId?: string
  /** What its terminal was started for: keys go in only while it shows no other. */
  startedFor?: string
  deviceId: string
  says: string
  /** How the person starts it at the computer, where only they can answer. */
  command: string
  /** What must hold right before the yes goes in; null: it does. */
  before(ctx: Ctx): Reply | null
  /** Looks at the terminal again and does the rest. */
  then(): Promise<StartResult>
  /** A new session, under the id it was given: its card stands there from now on, so that the question isn't bound to the request it came with. */
  begins?: { sessionId: string; there(): Promise<void> }
}
export interface TrustWait extends WaitsFor {
  questionId: string
  terminalId: string
  folder: string
  words: string
  yes: number
  /** Its yes went in; what comes of it isn't known yet. */
  pressed: boolean
}

export class Starting {
  readonly #c: Core
  readonly #going = new Map<string, Promise<StartResult>>()
  /** Starts that ended well: the same press within `twiceMs` gets the same session. */
  readonly #recent = new Map<string, { res: Extract<StartResult, { kind: "started" | "waits" }>; at: number }>()
  readonly #waits = new Map<string, TrustWait>()
  /** Questions that got their yes: the same request again hears what came of it. */
  readonly #answered = new Map<string, { res: Promise<StartResult>; doneAt?: number }>()

  constructor(c: Core) {
    this.#c = c
  }

  going(key: string): Promise<StartResult> | undefined {
    return this.#going.get(key)
  }
  recent(key: string): Extract<StartResult, { kind: "started" }> | undefined {
    const r = this.#lately(key)
    return r?.kind === "started" ? r : undefined
  }
  #lately(key: string): Extract<StartResult, { kind: "started" | "waits" }> | undefined {
    const r = this.#recent.get(key)
    return r && this.#c.o.clock.now() - r.at <= this.#c.t.twiceMs ? r.res : undefined
  }
  /** Its agent asks whether to trust the folder, and nobody has answered yet: the question again, and no second terminal. */
  standing(key: string): Extract<StartResult, { kind: "trust" }> | undefined {
    for (const wait of this.#waits.values()) if (wait.key === key && !wait.pressed && this.#c.alive(wait.terminalId)) return { kind: "trust", wait }
    return undefined
  }
  forget(key: string): void {
    this.#recent.delete(key)
  }
  #remember(key: string, res: StartResult): void {
    const now = this.#c.o.clock.now()
    for (const [k, v] of this.#recent) if (now - v.at > this.#c.t.twiceMs) this.#recent.delete(k)
    if (res.kind === "started" || res.kind === "waits") this.#recent.set(key, { res, at: now })
  }

  /** Runs a start once for each key: a second press while it runs joins it. Past `ms` the caller hears `slow`, and it goes on. */
  once(key: string, run: () => Promise<StartResult>, ms = this.#c.t.startAnswerMs): Promise<StartResult> {
    const had = this.#lately(key) ?? this.standing(key)
    return had ? Promise.resolve(had) : this.inTime(this.#going.get(key) ?? this.#begin(key, run), ms)
  }
  #begin(key: string, run: () => Promise<StartResult>): Promise<StartResult> {
    const p = run().catch((e: unknown): StartResult => {
      this.#c.report({ kind: "start_failed", agent: "claude_code", why: e instanceof Error ? e.name : "error" })
      return no(refuse("server_broke", SAYS.startBroke, "later"))
    }).then((res) => {
      this.#remember(key, res)
      this.#going.delete(key)
      return res
    })
    this.#going.set(key, p)
    this.#c.background(p)
    return p
  }
  inTime(p: Promise<StartResult>, ms = this.#c.t.startAnswerMs): Promise<StartResult> {
    return within<StartResult, StartResult>(p, ms, { kind: "slow" })
  }

  // ---- trust

  /** The question is put to the person, or isn't: then the terminal has ended, and what is said names what only they can do at the computer. */
  async asks(terminalId: string, folder: string, s: Extract<Started, { kind: "trust" }>, w: WaitsFor): Promise<StartResult> {
    const refused = await this.#refused(folder, s.words, w.command, s.whole)
    if (refused) {
      await this.#c.endTerminal(terminalId)
      return no(refused)
    }
    const wait: TrustWait = { ...w, questionId: `tq-${randomUUID()}`, terminalId, folder, words: s.words, yes: s.yes, pressed: false }
    this.#waits.set(wait.questionId, wait)
    await w.begins?.there()
    return { kind: "trust", wait }
  }
  async #refused(folder: string, words: string, command: string, whole?: string): Promise<Refusal | null> {
    const why = await trustRefused(folder, this.#c.o.home, this.#c.o.folders, whole)
    if (!why) return null
    if (why !== "reaches") return refuse("forbidden", why === "home" ? SAYS.trustHome : SAYS.trustKeys)
    return refuse("forbidden", SAYS.trustReaches(words), "no", { howAtTerminal: SAYS.trustAt(command, folder) })
  }

  refusalOf(w: TrustWait): Refusal {
    return refuse("needs_trust", w.says, "no", { trust: { id: w.questionId, folder: w.folder, words: w.words, digest: trustDigest(w.folder, w.words), ...(w.begins ? { sessionId: w.begins.sessionId } : {}) } })
  }

  /** Those of a session that still stand: its own coming back, and any for going on with another account. */
  waitsOf(sessionId: string): TrustWait[] {
    for (const w of this.#waits.values()) if (!this.#c.alive(w.terminalId)) this.#over(w)
    return [...this.#waits.values()].filter((w) => w.sessionId === sessionId)
  }
  #over(w: TrustWait): void {
    this.#waits.delete(w.questionId)
  }
  /** The person went another way: the question goes, and the terminal with it. */
  async dropHold(waits: readonly TrustWait[]): Promise<void> {
    for (const w of waits) {
      this.#over(w)
      await this.#c.endTerminal(w.terminalId)
    }
  }

  /**
   * `trust` in a request. Undefined: that question isn't there any more, or was about something else, so the request is an ordinary one and the agent
   * asks again.
   */
  async said(trust: TrustSaid, key: string, ctx: Ctx): Promise<StartResult | Reply | undefined> {
    const before = this.#answered.get(trust.questionId)
    if (before && (before.doneAt === undefined || this.#c.o.clock.now() - before.doneAt <= this.#c.t.twiceMs)) return this.inTime(before.res)
    const w = this.#waits.get(trust.questionId)
    if (!w || w.key !== key || !this.#c.alive(w.terminalId)) return undefined
    const not = w.before(ctx)
    if (not) return not
    const pressed = await this.#c.onTerminal(w.terminalId, w.startedFor ?? NEW, () => this.#press(w, trust.digest))
    return pressed ?? this.inTime(this.#rest(w))
  }

  /** Gives the agent the yes. Null: it is given. */
  async #press(w: TrustWait, digest: string): Promise<StartResult | null> {
    const tr = this.#c.o.terminals.tracker(w.terminalId)
    if (!tr || tr.ended) return no(refuse("busy", SAYS.diedAtStart("claude_code"), "later"))
    // Two at once: the other has it.
    if (w.pressed || this.#answered.has(w.questionId)) return null
    if (this.#waits.get(w.questionId) !== w) return no(refuse("busy", SAYS.trustWent, "now"))
    // Answered in the terminal itself, whatever its picture still shows: no key goes in, and it isn't ended.
    const there = (): boolean => this.#c.fileSession(w.terminalId) !== undefined
    if (there()) return null
    const sh = tr.showing
    const asked = sh?.menu.trust
    if (!sh || !asked) {
      await this.dropHold([w])
      return no(refuse("busy", SAYS.trustWent, "now"))
    }
    if (asked.words !== w.words || trustDigest(w.folder, asked.words) !== digest) {
      // Other words: nothing is answered, and the person is asked with these.
      this.#over(w)
      return this.asks(w.terminalId, w.folder, { kind: "trust", showingId: sh.id, words: asked.words, yes: asked.yes, ...(asked.place?.what === "repository" ? { whole: asked.place.path } : {}) }, w)
    }
    // The folder may have become part of something larger since it was shown.
    const refused = await this.#refused(w.folder, w.words, w.command, asked.place?.what === "repository" ? asked.place.path : undefined)
    if (refused) {
      await this.dropHold([w])
      return no(refused)
    }
    w.pressed = true
    const pressed = await this.#c.typist.press(w.terminalId, sh.id, { kind: "pick", index: asked.yes })
    if (pressed.outcome !== "not_done" || there()) return null
    await this.dropHold([w])
    return no(refuse("busy", SAYS.trustChanged, "now"))
  }

  /** What is left to do after the yes, once, for every request that asks after it. */
  #rest(w: TrustWait): Promise<StartResult> {
    const had = this.#answered.get(w.questionId)
    if (had) return had.res
    this.#over(w)
    this.#recent.delete(w.key)
    const now = (): number => this.#c.o.clock.now()
    for (const [k, v] of this.#answered) if (v.doneAt !== undefined && now() - v.doneAt > this.#c.t.twiceMs) this.#answered.delete(k)
    const kept: { res: Promise<StartResult>; doneAt?: number } = { res: this.#going.get(w.key) ?? this.#begin(w.key, () => w.then()) }
    this.#answered.set(w.questionId, kept)
    this.#c.background(kept.res.then((r) => {
      kept.doneAt = now()
      // Nothing came of it: the same request again is a new one.
      if (r.kind !== "started") this.#answered.delete(w.questionId)
    }))
    return kept.res
  }

  /** Somebody answered in the terminal itself: what the server had left to do is done all the same. */
  answeredThere(w: TrustWait): boolean {
    if (w.pressed || !this.#c.alive(w.terminalId) || this.#c.fileSession(w.terminalId) === undefined) return false
    this.#c.background(this.#rest(w))
    return true
  }
  screenChanged(terminalId: string): void {
    for (const w of this.#waits.values()) if (w.terminalId === terminalId) this.answeredThere(w)
  }

  stop(): void {
    this.#waits.clear()
  }

  /** What a start's result is as an answer; `done` words the good one. */
  answer(res: StartResult | Reply, done: (r: Extract<StartResult, { kind: "started" }>) => unknown): Reply {
    if (!("kind" in res)) return res
    switch (res.kind) {
      case "started": return ok(done(res))
      case "trust": return this.refusalOf(res.wait)
      case "refused": return res.reply
      case "no_memory": return refuse("busy", SAYS.noMemory, "later")
      case "waits": return ok({ sessionId: res.sessionId, waits: { waitId: res.waitId, for: "memory" } })
      case "slow": return this.#c.stillStarting()
    }
  }
}
