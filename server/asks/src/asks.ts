/**
 * The open asks of every session, whichever agent asked and however (a hook waiting, Codex's server, a dialog on a
 * terminal's screen). No clock ends one: it stands until somebody answers it or its agent waits no more. It is kept on disk while it is open, so that
 * after a restart it is taken up again as the one it was, with its id and the moment it was asked. An ask is settled once, by whoever answers first anywhere — the terminal included — and
 * `ask_settled` says by whom (PROTOCOL §6.4, DESIGN §4.4). Settled asks are taken out of the session's `asks` part at once.
 *
 * Handlers here: `ask.answer`, `ask.allow_many`.
 */
import type { Ask, AskReply, AskSettlement, Refusal, RequestOf, Reply } from "../../codec/src/index.ts"
import type { NewsEvent } from "../../live/src/events.ts"
import type { AskKept } from "../../storage/src/index.ts"
import { chatId, type ChatAsks } from "./chat-asks.ts"
import { FOLLOW_CLEARED_MS, FROM_BEFORE_MS, SETTLED_KEPT_MAX, SETTLED_KEPT_MS } from "./numbers.ts"
import type { Sessions } from "./ports.ts"
import { answersFit, notFromNotification, offered, outcomeOf, parseRule, within } from "./ask-build.ts"
import { movedSays } from "./resolve.ts"
import type { Clock, Log, Timer } from "./util.ts"

export type DeliverResult =
  | { ok: true }
  /** Settled meanwhile elsewhere (the terminal), or the agent stopped waiting. */
  | { ok: false; why: "already" | "gone" }
  /** The answer can't reach the agent from here: answer it at the terminal. */
  | { ok: false; why: "not_controllable"; howAtTerminal: string }

/** Who settled it, as the server knows it. A device is named by the caller; `ask_settled` names it `other_device`. */
export type Settler = { by: "device"; deviceId: string; deviceName: string } | { by: "computer" | "nobody" | "rule" }

export interface OpenAsk {
  ask: Ask
  agent: "claude_code" | "codex"
  source: "codex" | "gate" | "hook" | "screen"
  /** Hands the person's reply to the agent. Called at most once at a time. */
  deliver(reply: AskReply): Promise<DeliverResult>
  /** Told once, when it is settled however (to let go of a hook, a timer, a Codex request). */
  ended?(settled: AskSettlement, reply: AskReply | undefined): void
  /** The agent's own id of the call it asks about, when that is certain. */
  callId?: string
  /** For screen asks: the showing it was read from. */
  showingId?: string
  /** For hook asks: the tool and its exact input, to match `PostToolUse` and screen dialogs. */
  match?: { tool: string; inputKey: string; helperId?: string; words?: string }
}

/** An answer of a device's on its way to the agent. */
interface BeingSettled {
  readonly over: Promise<unknown>
  /** What the agent told of the question meanwhile, the first word of it. */
  heard?: { outcome: AskSettlement["outcome"]; who: Settler }
}

interface Entry extends OpenAsk {
  settling?: BeingSettled
  cancelAnnounce?: () => void
}

/** The open asks on disk (server/storage `WaitingStore`). */
export interface OpenAsksStore {
  asks(): readonly AskKept[]
  keep(a: AskKept): Promise<void>
  forget(askId: string): Promise<void>
}
export type { AskKept }

export interface AskBookOptions {
  store: OpenAsksStore
  sessions: Sessions
  clock: Clock
  timer: Timer
  tell(news: NewsEvent): void
  log: Log
  /** What the chat shows of asks whose call is known. */
  chat?: ChatAsks
  /** This computer's name, for the word that something was answered at it. */
  computerName(): string
}

export class AskBook {
  readonly #o: AskBookOptions
  readonly #open = new Map<string, Entry>()
  readonly #settled = new Map<string, { sessionId: string; settled: AskSettlement; until: number }>()
  readonly #settledListeners = new Set<(sessionId: string, askId: string) => void>()
  readonly #announce = new Set<(ask: Ask) => void>()
  /** The folders in which each session may look without asking (PROTOCOL §6.4, VS-10). In memory: a restart asks again. */
  readonly #lookups = new Map<string, Set<string>>()
  /** The same of conversations just cleared, until the one that goes on from each is known. */
  readonly #cleared = new Map<string, { folders: Set<string>; until: number }>()
  /** Standing rules agreed to for one session alone: the agent keeps them in its memory, so only here can they be told (`session.rules`). */
  readonly #rules = new Map<string, Set<string>>()

  /** What stood open when the server last stopped and wasn't taken up again yet. */
  readonly #before: Map<string, AskKept>
  #stopped = false
  readonly #noMore: () => void

  constructor(o: AskBookOptions) {
    this.#o = o
    this.#before = new Map(o.store.asks().map((a) => [a.ask.id, structuredClone(a)]))
    this.#noMore = o.timer.after(FROM_BEFORE_MS, () => this.forgetBefore(() => true))
  }

  // ---- what stood open before this server started

  /** The questions of a session from before, the oldest first. */
  before(sessionId: string): AskKept[] {
    return [...this.#before.values()].filter((a) => a.ask.sessionId === sessionId).sort((a, b) => a.ask.openedAt - b.ask.openedAt)
  }
  /** Those were settled while nobody here saw it, or stand somewhere else now. */
  forgetBefore(which: (a: AskKept) => boolean): void {
    for (const [id, a] of [...this.#before]) {
      if (!which(a)) continue
      this.#before.delete(id)
      this.#written(this.#o.store.forget(id))
    }
  }
  #written(p: Promise<void>): void {
    p.catch(() => this.#o.log({ event: "open_asks_not_kept" }))
  }

  // ---- reading

  get(askId: string): OpenAsk | undefined {
    return this.#open.get(askId)
  }

  of(sessionId: string): OpenAsk[] {
    return [...this.#open.values()].filter((e) => e.ask.sessionId === sessionId)
  }

  all(): OpenAsk[] {
    return [...this.#open.values()]
  }

  /** Whether an ask (any) is open for the session: messages wait behind it (PROTOCOL §6.3 step 3). */
  anyOpen(sessionId: string): boolean {
    for (const e of this.#open.values()) if (e.ask.sessionId === sessionId) return true
    return false
  }

  /** Whether an answer to it is on its way now. */
  answering(askId: string): boolean {
    return this.#open.get(askId)?.settling !== undefined
  }

  settledOf(askId: string): AskSettlement | undefined {
    const s = this.#settled.get(askId)
    if (!s) return undefined
    if (s.until < this.#o.clock.now()) {
      this.#settled.delete(askId)
      return undefined
    }
    return s.settled
  }

  /** The folders in which the session may look without asking, by the alphabet. */
  looksAllowedIn(sessionId: string): string[] {
    this.takeOver(sessionId)
    return [...(this.#lookups.get(sessionId) ?? [])].sort()
  }

  /** The rules agreed to for this session alone, the oldest first. */
  rulesOf(sessionId: string): string[] {
    return [...(this.#rules.get(sessionId) ?? [])]
  }

  // ---- listening

  onSettled(fn: (sessionId: string, askId: string) => void): () => void {
    this.#settledListeners.add(fn)
    return () => this.#settledListeners.delete(fn)
  }

  /** Told at an ask's `announceAt` if it is still open then (one settled at the keyboard before that is never announced). */
  onAnnounce(fn: (ask: Ask) => void): () => void {
    this.#announce.add(fn)
    return () => this.#announce.delete(fn)
  }

  // ---- changing

  add(a: OpenAsk): void {
    const e: Entry = { ...a }
    this.#open.set(a.ask.id, e)
    // The one it was: its device was told of it then, and isn't told a second time.
    const again = this.#before.delete(a.ask.id)
    // What a screen shows is read from it again.
    if (a.source !== "screen") {
      const { ask, agent, source: from, callId, match } = a
      this.#written(this.#o.store.keep({ ask: structuredClone(ask), agent, from, ...(callId !== undefined ? { callId } : {}), ...(match ? { match: { ...match } } : {}) }))
    }
    this.#o.chat?.opened(a.ask)
    this.#o.log({ event: again ? "ask_taken_up" : "ask_opened", kind: a.ask.kind, by: a.source })
    const wait = Math.max(0, a.ask.announceAt - this.#o.clock.now())
    if (!again || wait > 0) e.cancelAnnounce = this.#o.timer.after(wait, () => {
      if (this.#open.get(a.ask.id) !== e) return
      this.#o.log({ event: "ask_announced", kind: a.ask.kind })
      for (const fn of this.#announce) fn(e.ask)
    })
    this.#publish(a.ask.sessionId)
  }

  /** Changes an open ask: whose it is became known, or what it can be answered with. */
  update(askId: string, fn: (ask: Ask) => void): void {
    const e = this.#open.get(askId)
    if (!e) return
    fn(e.ask)
    this.#publish(e.ask.sessionId)
  }

  /** Its hook has gone, and it stands on the agent's own screen alone: only the dialog's own yes and no can be pressed there, nothing that allows more. */
  onScreenAlone(askId: string): void {
    const e = this.#open.get(askId)
    if (!e || this.#stopped) return
    if (e.ask.kind === "tool") {
      e.ask.ruleOffers = []
      e.ask.answers = e.ask.answers.filter((a) => a !== "allow_always" && a !== "allow_lookups")
      delete e.ask.looksIn
    }
    const inChat = chatNameOf(e)
    if (inChat !== undefined) this.#o.chat?.left(inChat)
    this.#publish(e.ask.sessionId)
  }

  /**
   * Settles an open ask, once: the first to call wins, and whoever comes later gets null. Takes it off the session, tells every
   * device, and lets what waited behind it go.
   *
   * What the agent does tells the computer's answer. While a device's own is on its way that may be word of just that one (a helper starts at the key,
   * before the dialog was seen to go), so it is kept until the way is over: `#carry` then says whose it was.
   */
  settle(askId: string, outcome: AskSettlement["outcome"], who: Settler, reply?: AskReply): AskSettlement | null {
    const underWay = this.#open.get(askId)?.settling
    if (underWay && who.by === "computer") {
      underWay.heard ??= { outcome, who }
      return null
    }
    return this.#settleNow(askId, outcome, who, reply)
  }

  #settleNow(askId: string, outcome: AskSettlement["outcome"], who: Settler, reply?: AskReply): AskSettlement | null {
    const e = this.#open.get(askId)
    // A server that stops lets go of every hook: that settles nothing.
    if (!e || this.#stopped) return null
    this.#open.delete(askId)
    if (e.source !== "screen") this.#written(this.#o.store.forget(askId))
    e.cancelAnnounce?.()
    const now = this.#o.clock.now()
    const settled: AskSettlement = who.by === "device" ? { outcome, by: "this_device", deviceName: who.deviceName, at: now } : { outcome, by: who.by, at: now }
    this.#settled.set(askId, { sessionId: e.ask.sessionId, settled, until: now + SETTLED_KEPT_MS })
    this.#forgetOld(now)
    const inChat = chatNameOf(e)
    if (inChat !== undefined) this.#o.chat?.settled(inChat, settled)
    this.#o.log({ event: "ask_settled", kind: e.ask.kind, outcome, by: settled.by, ms: Math.max(0, now - e.ask.openedAt) })
    this.#publish(e.ask.sessionId)
    const told = settled.by === "this_device" ? { ...settled, by: "other_device" as const } : (settled as AskSettlement & { by: "computer" | "nobody" | "rule" })
    try {
      this.#o.tell({ type: "ask_settled", sessionId: e.ask.sessionId, askId, settled: told })
    } catch {
      this.#o.log({ event: "ask_settled_not_told" })
    }
    try {
      e.ended?.(settled, reply)
    } catch {
      this.#o.log({ event: "ask_end_failed" })
    }
    for (const fn of this.#settledListeners) fn(e.ask.sessionId, askId)
    return settled
  }

  /**
   * Takes a device's answer to the agent and settles the ask by what came of it. `settled` is null where nothing did: it is still open, or it went
   * meanwhile with its session.
   */
  async #carry(e: Entry, reply: AskReply, who: Settler, as: AskReply = reply): Promise<{ result: DeliverResult; settled: AskSettlement | null }> {
    const { id } = e.ask
    const outcome = outcomeOf(as)
    let result: DeliverResult = { ok: false, why: "gone" }
    const run = e.deliver(reply)
    const underWay: BeingSettled = (e.settling = { over: run.catch(() => {}) })
    try {
      result = await run
    } finally {
      delete e.settling
      const { heard } = underWay
      // The agent did the other thing: whoever answered that, it wasn't this device.
      if (heard && !(result.ok && agrees(heard.outcome, outcome))) this.#settleNow(id, heard.outcome, heard.who)
    }
    if (result.ok) this.#settleNow(id, outcome, who, as)
    // Answered at the terminal while this one was on its way, and nobody has told what became of it.
    else if (result.why === "already") this.#settleNow(id, "gone", { by: "computer" })
    return { result, settled: this.#open.has(id) ? null : (this.settledOf(id) ?? null) }
  }

  /** A stop refuses what stands open first, as the person's no. */
  async refuseFor(askId: string, note: string, who: { deviceId: string; deviceName: string }): Promise<void> {
    const e = this.#open.get(askId)
    if (e && !e.settling) await this.#carry(e, { kind: "refuse", note }, { by: "device", ...who }).catch(() => {})
  }

  /** Every open ask of a session goes (it ended, it was cleared): settled `gone`, whatever is on its way. */
  goneFor(sessionId: string, who: Settler = { by: "computer" }): void {
    for (const e of [...this.#open.values()]) if (e.ask.sessionId === sessionId) this.#settleNow(e.ask.id, "gone", who)
    this.forgetBefore((a) => a.ask.sessionId === sessionId)
  }

  /** It ended or was started anew: what was agreed to for this session alone is over. */
  sessionOver(sessionId: string): void {
    this.lookupsEnd(sessionId)
    this.#rules.delete(sessionId)
  }

  /** It was cleared: the person works on in the same session, so where they let it look goes with it (PROTOCOL §6.4). */
  sessionCleared(sessionId: string): void {
    const folders = new Set(this.looksAllowedIn(sessionId))
    this.sessionOver(sessionId)
    const now = this.#o.clock.now()
    for (const [id, c] of this.#cleared) if (c.until < now) this.#cleared.delete(id)
    if (folders.size > 0) this.#cleared.set(sessionId, { folders, until: now + FOLLOW_CLEARED_MS })
  }

  /** Takes what the conversation it went on from was allowed to look into, once. Under another caution it would be another agreement. */
  takeOver(sessionId: string): void {
    if (this.#cleared.size === 0) return
    const { sessions, clock } = this.#o
    const from = sessions.clearedFrom?.(sessionId)?.from
    const had = from === undefined ? undefined : this.#cleared.get(from)
    if (from === undefined || !had) return
    this.#cleared.delete(from)
    const [was, is] = [from, sessionId].map((id) => sessions.get(id)?.summary.caution)
    if (had.until < clock.now() || (was !== undefined && is !== undefined && was !== is)) return
    this.#lookups.set(sessionId, new Set([...had.folders, ...(this.#lookups.get(sessionId) ?? [])]))
    this.#o.log({ event: "lookups_follow" })
  }

  /** The yeses to looking are over: with the session, or by another caution. */
  lookupsEnd(sessionId: string): void {
    this.takeOver(sessionId)
    if (this.#lookups.delete(sessionId)) this.#o.log({ event: "lookups_end" })
  }

  #forgetOld(now: number): void {
    if (this.#settled.size < SETTLED_KEPT_MAX) return
    for (const [id, s] of this.#settled) if (s.until < now) this.#settled.delete(id)
  }

  #publish(sessionId: string): void {
    const asks = [...this.#open.values()]
      .filter((e) => e.ask.sessionId === sessionId)
      .map((e) => e.ask)
      // Most urgent first: the main agent's before helpers', then the oldest.
      .sort((a, b) => (a.helper ? 1 : 0) - (b.helper ? 1 : 0) || a.openedAt - b.openedAt)
    this.#o.sessions.part(sessionId, "asks", asks.length > 0 ? structuredClone(asks) : null)
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // ask.answer

  async answer(req: RequestOf<"ask.answer">, who: { deviceId: string; deviceName: string }): Promise<Reply<"ask.answer">> {
    for (;;) {
      const e = this.#open.get(req.askId)
      if (!e) return this.#notOpen(req.askId, req.sessionId)
      if (e.ask.sessionId !== req.sessionId && !this.#sameChain(req.sessionId, e.ask.sessionId)) return gone()
      // Another answer is on its way: wait for it, then look again (two phones at once: one wins).
      if (e.settling) {
        await e.settling.over
        continue
      }
      const bad = this.#check(e.ask, req.digest, req.reply, req.via)
      if (bad) return { refused: bad } as Reply<"ask.answer">
      return this.#deliver(e, req.reply, who)
    }
  }

  async #deliver(e: Entry, reply: AskReply, who: { deviceId: string; deviceName: string }): Promise<Reply<"ask.answer">> {
    const { result, settled } = await this.#carry(e, reply, { by: "device", ...who })
    if (settled?.by !== "this_device") {
      if (settled) return alreadySettled(settled, this.#o.computerName())
      if (!result.ok && result.why === "not_controllable") return { refused: { cause: "not_controllable", says: "This can only be answered at the terminal now.", retry: "no", howAtTerminal: result.howAtTerminal } }
      return gone()
    }
    if (reply.kind === "allow_always" && reply.scope === "session") this.#rules.set(e.ask.sessionId, (this.#rules.get(e.ask.sessionId) ?? new Set()).add(reply.rule))
    if (reply.kind === "allow_lookups") if (e.ask.kind === "tool" && e.ask.looksIn !== undefined) await this.#allowLookups(e.ask.sessionId, e.ask.looksIn, who)
    return { ok: { settled } }
  }

  /**
   * From now on the session may look in `folder` and beneath it, and the look-ups there that already wait go too, the helpers' included, each settled
   * by itself. An ask has `looksIn` only when its tool only looks and nothing closed lies in that place, so its folder is all there is to compare.
   */
  async #allowLookups(sessionId: string, folder: string, who: { deviceId: string; deviceName: string }): Promise<void> {
    const folders = this.#lookups.get(sessionId) ?? new Set<string>()
    this.#lookups.set(sessionId, folders)
    // One that lies in another says nothing more.
    for (const f of folders) if (within(f, folder)) folders.delete(f)
    folders.add(folder)
    for (const other of [...this.#open.values()]) {
      if (other.ask.sessionId !== sessionId || other.ask.kind !== "tool" || other.ask.looksIn === undefined || !within(other.ask.looksIn, folder) || other.settling) continue
      await this.#carry(other, { kind: "allow_once" }, { by: "device", ...who }, { kind: "allow_lookups" }).catch(() => {})
    }
  }

  /** Why an answer may not be given, or null (PROTOCOL §6.4, §10.5, NS-11, NS-13, VS-1, VS-8, VS-10). */
  #check(ask: Ask, digest: string, reply: AskReply, via: string): Refusal | null {
    if (digest !== ask.digest) return { cause: "invalid", says: "That isn't the question that is open now.", retry: "no", field: "digest" }
    if (via === "notification" || via === "widget") {
      const says = notFromNotification(ask, reply)
      if (says !== null) return { cause: "forbidden", says, retry: "no" }
    }
    if (!(ask.answers as string[]).includes(reply.kind)) return { cause: "invalid", says: "That answer doesn't fit this question.", retry: "no", field: "reply" }
    if (reply.kind === "allow_lookups" && !(ask.kind === "tool" && ask.looksIn !== undefined)) return { cause: "invalid", says: "That answer doesn't fit this question.", retry: "no", field: "reply" }
    if (reply.kind === "allow_always") {
      if (ask.kind !== "tool" || !offered(ask.ruleOffers, reply.rule, reply.scope)) return { cause: "invalid", says: "That rule isn't one offered.", retry: "no", field: "reply" }
      if (ask.tool !== "shell" && !parseRule(reply.rule)) return { cause: "invalid", says: "That rule isn't one offered.", retry: "no", field: "reply" }
    }
    if (reply.kind === "answer" && (ask.kind !== "question" || !answersFit(ask.questions, reply))) {
      return { cause: "invalid", says: "That answer doesn't fit this question.", retry: "no", field: "reply" }
    }
    return null
  }

  #notOpen(askId: string, sessionId: string): Reply<"ask.answer"> {
    const s = this.settledOf(askId)
    if (s && s.outcome !== "gone") return alreadySettled(s, this.#o.computerName())
    const move = this.#o.sessions.movedTo(sessionId)
    if (!s && move && !this.#o.sessions.get(sessionId)) {
      return { refused: { cause: "moved", says: movedSays(move, this.#o.sessions.get(move.to)?.summary.agent), retry: "no", moved: move } }
    }
    return gone()
  }

  #sameChain(asked: string, owner: string): boolean {
    const m = this.#o.sessions.movedTo(asked)
    return m !== null && m.to === owner
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // ask.allow_many (VS-3)

  async allowMany(req: RequestOf<"ask.allow_many">, who: { deviceId: string; deviceName: string }): Promise<Reply<"ask.allow_many">> {
    const results: { askId: string; result: "allowed" | "already_settled" | "gone" | "not_eligible"; settled?: AskSettlement }[] = []
    for (const item of req.items) {
      const e = this.#open.get(item.askId)
      if (!e) {
        const s = this.settledOf(item.askId)
        results.push(s && s.outcome !== "gone" ? { askId: item.askId, result: "already_settled", settled: s } : { askId: item.askId, result: "gone" })
        continue
      }
      const a = e.ask
      if (a.sessionId !== item.sessionId || a.kind !== "tool" || !a.whole || a.cleaned || a.digest !== item.digest || !(a.answers as string[]).includes("allow_once") || e.settling) {
        results.push({ askId: item.askId, result: "not_eligible" })
        continue
      }
      const { result, settled } = await this.#carry(e, { kind: "allow_once" }, { by: "device", ...who }).catch(() => ({ result: { ok: false, why: "gone" } as DeliverResult, settled: null }))
      if (settled) results.push({ askId: a.id, result: settled.by === "this_device" ? "allowed" : "already_settled", settled })
      else results.push({ askId: a.id, result: !result.ok && result.why === "not_controllable" ? "not_eligible" : "gone" })
    }
    return { ok: { results } }
  }

  /** Lets go of every timer. What is open stays open, on disk. */
  stop(): void {
    this.#stopped = true
    this.#noMore()
    for (const e of this.#open.values()) e.cancelAnnounce?.()
  }
}

/** Whether what the agent did is what the device said. That the question went says neither. */
function agrees(did: AskSettlement["outcome"], said: AskSettlement["outcome"]): boolean {
  return did === "gone" || did.startsWith("refused") === said.startsWith("refused")
}

/** How the chat names an ask, or undefined for a question or a plan whose call isn't certain. */
function chatNameOf(e: OpenAsk): string | undefined {
  if (e.ask.kind === "tool" || e.ask.kind === "outside") return e.ask.id
  return e.callId === undefined ? undefined : chatId(e.callId)
}

export function gone(): { refused: Refusal & { cause: "gone" } } {
  return { refused: { cause: "gone", says: "That question isn't open any more.", retry: "no" } }
}

/** `already_settled`, saying by whom (the phone shows "settled on the computer" and nothing is pressed). */
function alreadySettled(s: AskSettlement, computer: string): { refused: Refusal & { cause: "already_settled" } } {
  let says: string
  switch (s.by) {
    case "computer":
      says = `Somebody at ${computer} was quicker: this one has its answer.`
      break
    case "this_device":
    case "other_device":
      says = `${s.deviceName ?? "Another device"} was quicker: this one has its answer.`
      break
    case "nobody":
      says = "It was denied, as no answer came while it could wait."
      break
    case "rule":
      says = "One of your rules has answered this one."
      break
    default:
      says = "This one has its answer."
  }
  // The device that settled it is named as another device: the asking device learns from its own answer.
  const settled: AskSettlement = s.by === "this_device" ? { ...s, by: "other_device" } : s
  return { refused: { cause: "already_settled", says, retry: "no", settled } }
}
