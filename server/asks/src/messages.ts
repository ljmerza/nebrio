/**
 * From the person's words to the agent (PROTOCOL §6.3): `message.send`, `queue.*` and `session.stop`. Some words can't
 * go at once. Those wait here (`kept-messages.json`, through a restart too) or in the agent's own queue, and whichever
 * of them doesn't get typed in the end goes back to the person as `message_returned` (VS-26).
 *
 * For each session everything runs in one lane, a thing at a time. That alone keeps the order: what waits goes in the
 * order it was written, and nothing sent now gets in front.
 *
 * The answer to a notification (`ifStill`, PROTOCOL §10.5) is a special case. It was written to a line the person
 * saw, so once the agent has said more it is out of place: it goes now or comes back (`moved_on`), and doesn't wait in
 * any line. Only picking up a finished session, or copying it, is waited for, and then the agent's last word is looked
 * at again.
 *
 * **Never twice, and never lost without a word**, wherever the server ends. Before the first key a message stands on the disk with how far it got
 * (`onItsWay`), one sent directly too, and it leaves the disk only after its id is remembered as taken. So whoever finds one there after a start knows
 * that a server ended over it, and looks (`#lookFor`): in the conversation and the agent's queue it has arrived; in the box it still wants its Enter;
 * without an Enter it can't have arrived, and goes like any other; and where nobody can tell, it stays with the session as `may_have_arrived`, for the
 * person to send again or take back.
 */
import { stat } from "node:fs/promises"
import type {
  AttachmentRef, Later, QueuedMessage, Refusal, RequestOf, Reply, SendResult,
} from "../../codec/src/index.ts"
import type { NewsEvent } from "../../live/src/events.ts"
import type { OnItsWay } from "../../../contract/ts/storage.ts"
import type { AskBook } from "./asks.ts"
import { carried, clearedJustNow, whyNotHere, ownTurnOver, ownTurnRuns, resolveForSend, stateKind } from "./resolve.ts"
import { boxHolds, cleanWords, wordsDigest, type Step } from "../../terminals/src/index.ts"
import { ARRIVED_LOOK_MS, BOX_DRAWN_MS, CLEAR_WAIT_MS, JUST_STARTED_MS, MESSAGE_MAX, READ_SETTLE_MS, REMEMBERED_MAX, RETURN_AFTER_MS, STOP_HELD_MS, STOP_LOOK_MS, STOP_LOST_MS, STOP_WAITS_MS, SWEEP_MS } from "./numbers.ts"
import type { Codex, HeldTerminal, Known, Sessions, Terminals } from "./ports.ts"
import type { SessionTypist } from "./typing.ts"
import { errorName, newId, type Clock, type Log, type Timer } from "./util.ts"

/** Commands that sweep the conversation: they wait for the turn to end (PROTOCOL §6.3 step 3). */
const SWEEPING = new Set(["/clear", "/compact", "/exit", "/new", "/quit", "/reset", "/resume", "/rewind"])

interface KeptMessage { sessionId: string; deviceId: string; ordinal: number; queued: QueuedMessage; returnAt?: number; onItsWay?: OnItsWay }
type LaterWent = { sessionId: string; messageId: string; sentAt: number; heldBecause: string }

/** The store's surface (server/storage `KeptMessagesStore`). */
export interface KeptStore {
  list(sessionId?: string): readonly KeptMessage[]
  find(sessionId: string, messageId: string): KeptMessage | undefined
  keep(m: Omit<KeptMessage, "ordinal">): Promise<number>
  change(sessionId: string, messageId: string, fn: (q: QueuedMessage) => void): Promise<void>
  setOnItsWay(sessionId: string, messageId: string, how: OnItsWay | undefined): Promise<void>
  move(from: string, to: string, messageIds: readonly string[]): Promise<void>
  take(sessionId: string, messageId: string, later?: LaterWent): Promise<{ queued: QueuedMessage } | null>
  setReturnAt(sessionId: string, at: number | undefined): Promise<void>
  dueForReturn(now: number): readonly KeptMessage[]
}

/** Messages already taken, by device and message id (server/storage `RememberedStore`). */
export interface TakenStore {
  messageTaken(deviceId: string, messageId: string): unknown | undefined
  rememberMessage(deviceId: string, messageId: string, result: unknown): Promise<unknown>
}

/** Uploads arrive through another part; this one only asks where each is. */
export interface Uploads {
  state(uploadId: string): { kind: "complete"; path: string } | { kind: "incomplete" } | { kind: "missing" }
}

export interface MessagesOptions {
  sessions: Sessions
  asks: AskBook
  kept: KeptStore
  taken: TakenStore
  typist?: SessionTypist
  codex?: Codex
  uploads?: Uploads
  /** Whether a file on the server is there (default: `stat`). */
  fileExists?(path: string): Promise<boolean>
  /** Whether a process still runs: the watcher looks only every couple of seconds. Left out: what it says holds. */
  processRuns?(pid: number): boolean
  /** Picks a finished session up so it can be written to. Kept messages then go when `Desk.flush` is called. */
  pickUp?(sessionId: string): Promise<{ ok: true } | { ok: false; refused: Refusal }>
  /** Goes on in a copy of a session the server can only watch. Kept messages go to the copy by `Desk.flush`. */
  copy?(sessionId: string, deviceId: string): Promise<{ ok: true; sessionId: string } | { ok: false; refused: Refusal }>
  /** The held terminals: which question a menu asks, and when words left in a box are gone. */
  terminals?: Terminals
  /** When the session was last heard from by hook. */
  heardAt?(sessionId: string): number | undefined
  tell(news: NewsEvent): void
  deviceName(deviceId: string): string
  clock: Clock
  timer: Timer
  log: Log
  /** A device's message goes to the agent now, with these words: before anything is typed, whoever put it there. What it returns is waited for. */
  going?(message: QueuedMessage, deviceId: string): unknown
  whereWords?: WhereWords
  timesSaid?: TimesSaid
  /** How often ended sessions and messages set for a time are looked at. */
  sweepMs?: number
  /** How long a message that followed a clear waits for the terminal to show the new session (default `CLEAR_WAIT_MS`). */
  clearWaitMs?: number
}

/**
 * A session reached by a move whose terminal, the old session's, doesn't show it yet: what is kept for it waits
 * until the sessions' piece knows that terminal as this session's, and comes back at `until`.
 */
interface TerminalWait {
  /** None when the old session was in no terminal the server knew: then the wait ends once the new session is known. */
  terminalId: string | undefined
  /** The old session. */
  from: string
  /** The messages that came by the move and wait for it. */
  ids: Set<string>
  cancel: () => void
}

type Held = NonNullable<QueuedMessage["heldBecause"]>

/** Reasons that say the person must look at something: told only while it is so. */
const LOOK_AT: ReadonlySet<string> = new Set(["words_in_terminal", "trust_question"])

/** What came of one try to hand a message over. */
type Attempt =
  | { kind: "delivered"; how: "agent_queue" | "typed" }
  | { kind: "wait"; why?: Held }
  /** Only for a Reply: more was said before the first key. Nothing was typed. */
  | { kind: "moved_on" }
  | { kind: "refused"; refusal: Refusal }
  | { kind: "return"; why: "copy_unwanted" | "refused_by_agent"; says: string }
  /** It goes on in a copy, made just now: the message is for the copy. */
  | { kind: "copied"; to: string }
  /** The finished session is being picked up: the message waits for it. */
  | { kind: "picked_up" }
  /** That it is on its way couldn't be written down. Nothing was typed. */
  | { kind: "not_written" }

/** In the conversation, still in the agent's own queue, or in neither. */
export type WhereWords = (sessionId: string, words: string, since: number) => Promise<"neither" | "queued" | "said">

/**
 * How often the person's side of a session has just these words, said or waiting in the agent's own queue; `more`: something may follow them, as the files
 * of a message to Codex do. Null: it can't be read.
 */
export type TimesSaid = (sessionId: string, words: string, more: boolean) => Promise<number | null>

interface AgentQueued {
  queued: QueuedMessage
  /** A stop was pressed since: what became of it is being looked for. */
  stopped?: true
  /** Told when a stop empties the queue with this in it: the agent never read it. */
  lost?: () => void
}

/** What came of the server's own words, typed now or not at all. */
export type SaidNow =
  | { kind: "said" }
  /** Nothing was typed: the session isn't in a terminal the server types in, or that has ended. */
  | { kind: "ended" | "no_terminal" }
  /** Nothing was typed: `still` said no, the terminal was busy, a question came up, or its screen can't be read. */
  | { kind: "busy" | "question" | "unreadable" }
  | { kind: "words"; terminalWords?: { text: string; digest: string } }

/** Codex's server is there and said no to the words: nothing of them stands anywhere. */
export const CODEX_NOT_TAKEN = "Codex said no to this message, so it wasn't sent. If a turn is running, wait for its end and send it again."

/** What the app puts beside the words when nobody can tell whether the agent has them. */
export const MAY_HAVE_ARRIVED = "Look at the session before you send this again: the agent may have it. The server stopped while it was handing it over, and can't find out what became of it."

const RETURN_SAYS = {
  clear_not_finished: "The terminal didn't show the new session in time, so your message wasn't sent. Send it again.",
  copy_unwanted: "The session can only be watched from here, so your message wasn't sent.",
  moved_on: "More was said since that notification, so your reply wasn't sent.",
  queue_emptied_by_stop: "Stopping the agent emptied its queue, so your message wasn't sent.",
  refused_by_agent: "The agent turned your message down, so it wasn't sent.",
  may_have_arrived: MAY_HAVE_ARRIVED,
  session_ended: "The session ended and wasn't resumed, so your message wasn't sent.",
} as const

/** The words are put into the session's box by the app (PROTOCOL §10.5). */
const saidMore = (k: Known): string => `${k.summary.name.text.text} has said more since that notification, so your reply wasn't sent.`

export class Messages {
  readonly #o: MessagesOptions
  readonly #lanes = new Map<string, Promise<unknown>>()
  readonly #agentQueue = new Map<string, AgentQueued[]>()
  /** Files the person sent to a session: reading them is allowed without asking. */
  readonly #attached = new Map<string, Set<string>>()
  readonly #stops: (() => void)[] = []
  /** What was last handed to the sessions' piece, so the same isn't handed again (a change it tells back would come round). */
  readonly #published = new Map<string, string>()
  #sweepCancel: (() => void) | undefined
  #stopped = false
  /** The last terminal each session was known in (an old session may have lost it by the time a message comes). */
  readonly #lastTerminal = new Map<string, string>()
  readonly #terminalWaits = new Map<string, TerminalWait>()
  /** Terminals whose box a message waits for, since their agent has only just been started. */
  readonly #startingIn = new Set<string>()
  /** Replies waiting for a session being picked up: the moment their notification showed, by session and message. */
  readonly #replies = new Map<string, number>()
  /** Messages sent directly and being handed over now, by session and message: on the disk, and in no list. */
  readonly #handing = new Set<string>()
  /** Since when one that an earlier server left on its way is being looked for. */
  readonly #looking = new Map<string, number>()

  constructor(o: MessagesOptions) {
    this.#o = o
    this.#stops.push(o.asks.onSettled((sid) => this.pump(sid)))
    this.#stops.push(o.sessions.onChange((sid, k) => this.#sessionChanged(sid, k)))
    if (o.terminals) this.#stops.push(o.terminals.onChange((id, now) => void (now ? this.#terminalChanged(now) : this.#startingIn.delete(id))))
    // Kept messages survive a restart: show them again and let them go when they may.
    for (const sid of new Set(o.kept.list().map((m) => m.sessionId))) {
      this.publish(sid)
      this.pump(sid)
    }
    this.#scheduleSweep()
  }

  /** Nothing new is begun. What is being typed gets a moment to come to its end; what doesn't is on the disk, and looked for after the next start. */
  async stop(): Promise<void> {
    this.#stopped = true
    let over!: () => void
    const time = new Promise<void>((r) => (over = r))
    const end = setTimeout(over, STOP_WAITS_MS)
    await Promise.race([this.idle(), time])
    clearTimeout(end)
    for (const s of this.#stops.splice(0)) s()
    this.#sweepCancel?.()
    for (const w of this.#terminalWaits.values()) w.cancel()
    this.#terminalWaits.clear()
  }

  /** Waits until every lane is quiet (tests). */
  async idle(): Promise<void> {
    for (;;) {
      const all = [...this.#lanes.values()]
      if (all.length === 0) return
      await Promise.allSettled(all)
    }
  }

  attached(sessionId: string, path: string): boolean {
    return this.#attached.get(sessionId)?.has(path) ?? false
  }

  // ---- lanes

  #lane<T>(sessionId: string, job: () => Promise<T>): Promise<T> {
    const before = this.#lanes.get(sessionId) ?? Promise.resolve()
    const run = before.then(job, job)
    const tail = run.catch(() => {})
    this.#lanes.set(sessionId, tail)
    void tail.then(() => {
      if (this.#lanes.get(sessionId) === tail) this.#lanes.delete(sessionId)
    })
    return run
  }

  // ---- what the session's card shows

  publish(sessionId: string): void {
    const known = this.#o.sessions.get(sessionId)
    const queue: QueuedMessage[] = []
    const agentQ = this.#agentQueue.get(sessionId) ?? []
    for (const a of agentQ) queue.push(structuredClone(a.queued))
    let behind = false
    for (const m of this.#o.kept.list(sessionId)) {
      if (this.#handing.has(replyKey(sessionId, m.queued.messageId))) continue
      const q = structuredClone(m.queued)
      q.where = "kept_by_server"
      q.changeable = m.onItsWay?.step !== "enter" || m.onItsWay.unsure === true
      if (m.onItsWay?.unsure) {
        q.heldBecause = "may_have_arrived"
      } else if (q.later && !this.#due(q.later as Later, known)) {
        q.heldBecause = "later"
      } else if (behind) {
        q.heldBecause = "behind_held"
      } else {
        const why = this.#blockedBy(sessionId, known, q.text)
        q.heldBecause = q.heldBy ? q.heldBecause ?? why ?? "behind_held" : why ?? q.heldBecause ?? "turn_running"
        if (q.heldBy) behind = true
      }
      if (q.heldBecause === undefined) delete q.heldBecause
      queue.push(q)
    }
    const canEdit = agentQ.length > 0 ? false : null
    const key = JSON.stringify([queue, canEdit])
    if (this.#published.get(sessionId) === key) return
    if (queue.length === 0 && canEdit === null) this.#published.delete(sessionId)
    else this.#published.set(sessionId, key)
    this.#o.sessions.part(sessionId, "queue", queue.length > 0 ? queue : null)
    // The agent's own queue can't be changed from here (not knowing is "can't").
    this.#o.sessions.part(sessionId, "canEditQueued", canEdit)
  }

  /** Why nothing may be typed to the session now, or null (PROTOCOL §6.3 step 3, VS-7). */
  #blockedBy(sessionId: string, known: Known | undefined, text: string): Held | null {
    if (this.#o.asks.anyOpen(sessionId)) return "ask_open"
    const menu = this.#menuWhy(known)
    if (menu) return menu
    if (known && isSweeping(text) && ownTurnRuns(known)) return "turn_running"
    // The clear is still under way: the terminal doesn't show this session yet.
    if (this.#terminalWaits.has(sessionId) && !this.#terminalReady(sessionId)) return "turn_running"
    return null
  }

  /** Whether the agent in a terminal has only just been started: as last told, its box isn't drawn yet. */
  #starting(terminalId: string): boolean {
    return this.#o.terminals?.list().find((t) => t.terminalId === terminalId)?.screen.kind === "starting"
  }

  /** A message waits for a starting terminal's box: it goes once that is told, or at once if it was told meanwhile. */
  #awaitBox(sid: string, terminalId: string): Attempt {
    if (this.#starting(terminalId)) this.#startingIn.add(terminalId)
    else this.#o.timer.after(JUST_STARTED_MS, () => this.pump(sid))
    return { kind: "wait", why: "turn_running" }
  }

  /** Whether a menu waits, and whether it is the question about trusting the folder. */
  #menuWhy(known: Known | undefined): "menu_open" | "trust_question" | null {
    const screen = known?.terminalId === undefined ? undefined : this.#o.terminals?.list().find((t) => t.terminalId === known.terminalId)?.screen
    if (screen?.kind === "menu" && screen.which === "trust") return "trust_question"
    return known?.summary.menu ? "menu_open" : null
  }

  /** Words left in the box are gone (nobody else would say so: the session itself didn't change): what they held goes. */
  #terminalChanged(now: HeldTerminal): void {
    if (now.screen.kind !== "starting" && this.#startingIn.delete(now.terminalId)) {
      for (const k of this.#o.sessions.list()) if (k.terminalId === now.terminalId) this.pump(k.id)
      return
    }
    if (now.screen.kind !== "box" || now.screen.words !== undefined) return
    for (const k of this.#o.sessions.list()) {
      if (k.terminalId === now.terminalId && this.#o.kept.list(k.id).some((m) => m.queued.heldBecause === "words_in_terminal")) this.pump(k.id)
    }
  }

  // ---- a Reply from a notification: only if nothing was said since (NS-13)

  /** Until what the session said by now has been read. */
  async #readUp(sid: string): Promise<void> {
    const heard = this.#o.heardAt?.(sid)
    const ms = heard === undefined ? 0 : heard + READ_SETTLE_MS - this.#o.clock.now()
    if (ms > 0) await new Promise<void>((resolve) => this.#o.timer.after(Math.min(ms, READ_SETTLE_MS), resolve))
  }

  /** Whether nothing was said in the session since `at`; `not_known` when the server can't say when it last was. */
  #still(sid: string, at: number): "moved_on" | "not_known" | "yes" {
    const last = this.#o.sessions.get(sid)?.summary.lastReadableAt
    return last === undefined ? "not_known" : last > at ? "moved_on" : "yes"
  }

  // ---- after a clear: the old session's terminal, until it shows the new one

  /** The terminal a session is in, or was last known in. */
  #terminalOf(sessionId: string): string | undefined {
    return this.#o.sessions.get(sessionId)?.terminalId ?? this.#lastTerminal.get(sessionId)
  }

  /** The sessions the sessions' piece knows in a terminal now. */
  #shownIn(terminalId: string): string[] {
    return this.#o.sessions.list().filter((k) => k.terminalId === terminalId).map((k) => k.id)
  }

  /**
   * For a message that reached `sid` by a move from `from`: whether it must wait for the old session's terminal to show
   * the new one (`wait`), is refused because that terminal shows a third session (`other`), or goes as always (`go`).
   */
  #afterMove(sid: string, from: string, known: Known | undefined): { kind: "go" } | { kind: "other" } | { kind: "wait"; terminalId: string | undefined } {
    const w = this.#terminalWaits.get(sid)
    const tid = w ? w.terminalId : this.#terminalOf(from)
    // Not known yet: kept for it, waiting for the old session's terminal, or for the sessions' piece to know it at all.
    if (!known && !tid) return { kind: "wait", terminalId: undefined }
    // Shown in a terminal of its own (that one, or another): typed there as always.
    if (!tid || known?.terminalId !== undefined) return { kind: "go" }
    const shown = this.#shownIn(tid)
    if (shown.includes(sid)) return { kind: "go" }
    if (shown.some((id) => id !== from && id !== sid)) return { kind: "other" }
    return { kind: "wait", terminalId: tid }
  }

  /** Whether a session waiting after a clear is now known in the old session's terminal (and the wait ends). */
  #terminalReady(sid: string): boolean {
    const w = this.#terminalWaits.get(sid)
    if (!w) return true
    const k = this.#o.sessions.get(sid)
    if (w.terminalId === undefined ? k === undefined : k?.terminalId !== w.terminalId) return false
    w.cancel()
    this.#terminalWaits.delete(sid)
    this.#o.log({ event: "clear_terminal_ready" })
    return true
  }

  /** Messages for `sid` wait for the old session's terminal; started once, for the time a clear takes. */
  #awaitTerminal(sid: string, from: string, terminalId: string | undefined, ids: string[]): void {
    let w = this.#terminalWaits.get(sid)
    if (!w) {
      const ms = this.#o.clearWaitMs ?? CLEAR_WAIT_MS
      const cancel = this.#o.timer.after(ms, () => this.#terminalWaitEnded(sid))
      w = { terminalId, from, ids: new Set(), cancel }
      this.#terminalWaits.set(sid, w)
      this.#o.log({ event: "clear_terminal_wait", ms })
    }
    for (const id of ids) w.ids.add(id)
  }

  /** The time a clear takes is over: if the terminal still doesn't show the new session, what came by the move comes back. */
  #terminalWaitEnded(sid: string): void {
    if (this.#stopped) return
    void this.#lane(sid, async () => {
      const w = this.#terminalWaits.get(sid)
      if (!w || this.#terminalReady(sid)) return
      this.#terminalWaits.delete(sid)
      for (const id of w.ids) {
        const m = this.#o.kept.find(sid, id)
        // One open for changing on a device stays; it goes by the usual rules once released.
        if (!m || m.queued.heldBy) continue
        await this.#giveBack(sid, m.queued, "refused_by_agent", RETURN_SAYS.clear_not_finished)
      }
      this.publish(sid)
    }).catch((e) => this.#o.log({ event: "clear_wait_failed", why: errorName(e) }))
    this.pump(sid)
  }

  #due(later: Later, known: Known | undefined): boolean {
    const now = this.#o.clock.now()
    switch (later.kind) {
      case "at":
        return now >= later.at
      case "next_rest":
        return known !== undefined && ownTurnOver(known)
      case "limit_lifts":
        return known !== undefined && known.summary.stop === undefined && !ownTurnRuns(known)
      default:
        // A kind this version doesn't know never goes by itself.
        return false
    }
  }

  // ---- message.send

  async send(req: RequestOf<"message.send">, ctx: { deviceId: string }): Promise<Reply<"message.send">> {
    const r = resolveForSend(this.#o.sessions, this.#o.clock, req.sessionId)
    if (r.kind !== "here" && r.kind !== "follows") return whyNotHere(r)
    const sid = r.id
    const before = this.#sentBefore(sid, ctx.deviceId, req.messageId)
    if (before) return { ok: before }
    if (req.text.length > MESSAGE_MAX) return { refused: { cause: "too_large", says: "That message is longer than the server sends.", retry: "no", limit: MESSAGE_MAX, limitUnit: "characters", size: req.text.length } }
    if (req.text.trim() === "" && req.attachments.length === 0) return { refused: { cause: "invalid", says: "There is nothing to send.", retry: "no", field: "text" } }
    if (req.ifStill && req.later) return { refused: { cause: "invalid", says: "A reply from a notification can't be set for later.", retry: "no", field: "later" } }

    // Uploads first: a message never goes without a file the person attached unless they're told (VS-27).
    const files = await this.#files(req.attachments)
    if (files.kind === "incomplete") return { refused: { cause: "busy", says: "A file is still arriving; the message goes once all have.", retry: "later" } }

    const queued: QueuedMessage = {
      messageId: req.messageId,
      text: req.text,
      attachments: req.attachments.filter((a) => !files.missingRefs.includes(a)),
      writtenAt: this.#o.clock.now(),
      where: "kept_by_server",
      changeable: true,
    }
    if (req.later) queued.later = req.later

    const movedOn = (says: string): Reply<"message.send"> => {
      this.#o.log({ event: "reply_moved_on" })
      return { refused: { cause: "moved_on", says: `${says} It is in the session's box.`, retry: "no" } }
    }
    const askedSince = "This session asks something now that wasn't in that notification, so your reply wasn't sent."

    return this.#lane(sid, async () => {
      // Once more in the session's own queue: the same message may have been on its way while this one waited for its turn.
      const meanwhile = this.#sentBefore(sid, ctx.deviceId, req.messageId)
      if (meanwhile) return { ok: meanwhile }
      if (req.ifStill) await this.#readUp(sid)
      const known = this.#o.sessions.get(sid)
      const result = (delivered: SendResult["delivered"], extra: Partial<SendResult> = {}): SendResult => ({ delivered, sessionId: sid, missing: files.missing, ...extra })
      const keep = async (why: Held): Promise<Reply<"message.send">> => {
        queued.heldBecause = why
        await this.#o.kept.keep({ sessionId: sid, deviceId: ctx.deviceId, queued })
        const res = result(why === "later" ? "later" : "kept")
        await this.#remember(ctx.deviceId, req.messageId, res)
        this.publish(sid)
        this.#o.log({ event: "message_kept", why })
        this.#schedulePump(sid)
        return { ok: res }
      }
      const at = req.ifStill?.lastReadableAt
      if (at !== undefined) {
        // The conversation the person saw was cleared: a Reply to it means nothing in the new one.
        if (sid !== req.sessionId) return movedOn("This conversation was cleared since that notification, so your reply wasn't sent.")
        if (!known) return whyNotHere({ kind: "gone" })
        const s = this.#still(sid, at)
        if (s === "moved_on") return movedOn(saidMore(known))
        if (s === "not_known") return { refused: { cause: "busy", says: "The server can't tell yet whether more was said since; your reply wasn't sent.", retry: "later" } }
      }
      if (req.later && !(known && this.#due(req.later, known))) return keep("later")
      const blocked = this.#blockedBy(sid, known, req.text)
      if (blocked && at !== undefined) {
        if (blocked !== "turn_running") return movedOn(askedSince)
        return { refused: { cause: "busy", says: "The agent is working; your reply wasn't sent.", retry: "no" } }
      }
      if (blocked) return keep(blocked)
      // Others wait already; whoever wrote first goes first.
      const front = this.#o.kept.list(sid).filter((m) => !m.onItsWay?.unsure && !(m.queued.later && !this.#due(m.queued.later as Later, known)))
      if (front.length > 0 && at !== undefined) return { refused: { cause: "busy", says: "Other messages are waiting to go first, so your reply wasn't sent.", retry: "no" } }
      // The server is ending: it goes with the next one.
      if (this.#stopped) return at !== undefined ? { refused: { cause: "busy", says: "The server is ending just now; your reply wasn't sent.", retry: "later" } } : keep("turn_running")
      if (front.length > 0) return keep(front.some((m) => m.queued.heldBy) ? "behind_held" : front[0]!.queued.heldBecause ?? "turn_running")
      // Reached by a move (step 1) while the old session's terminal doesn't show the new one yet, or while the
      // sessions' piece doesn't know the new session at all.
      const from = sid !== req.sessionId ? req.sessionId : clearedJustNow(this.#o.sessions, this.#o.clock, sid)
      if (from !== undefined && !req.later) {
        const m = this.#afterMove(sid, from, known)
        if (m.kind === "other") return { refused: { cause: "busy", says: "The terminal is busy or shows another session now; nothing was typed.", retry: "later" } }
        if (m.kind === "wait") {
          this.#awaitTerminal(sid, from, m.terminalId, [req.messageId])
          return keep("turn_running")
        }
      }
      if (!known) return whyNotHere({ kind: "gone" })

      const a = await this.#attempt(sid, queued, files.paths, { direct: true, deviceId: ctx.deviceId, ...(req.terminalWords ? { replace: req.terminalWords.digest } : {}), allowCopy: req.allowCopy === true, ...(at !== undefined ? { still: () => this.#still(sid, at) === "yes" } : {}) })
      switch (a.kind) {
        case "delivered": {
          const res = result(a.how)
          await this.#arrived(sid, ctx.deviceId, queued, res)
          return { ok: res }
        }
        case "not_written":
          return { refused: { cause: "server_broke", says: "The computer couldn't write your message down first, so nothing was typed. Its disk may be full.", retry: "later" } }
        case "wait":
          if (at !== undefined && a.why === "turn_running") return { refused: { cause: "busy", says: "The agent is only just starting; your reply wasn't sent.", retry: "later" } }
          // A menu came up while the typist looked.
          if (at !== undefined) return movedOn(askedSince)
          return keep(a.why ?? "turn_running")
        case "moved_on":
          return movedOn(saidMore(known))
        case "copied": {
          // Kept for the copy, and sent there once it runs.
          const to = a.to
          queued.heldBecause = "turn_running"
          if (at !== undefined) this.#replies.set(replyKey(to, req.messageId), at)
          await this.#o.kept.keep({ sessionId: to, deviceId: ctx.deviceId, queued })
          const res = result("copied", { copy: to })
          await this.#remember(ctx.deviceId, req.messageId, res)
          this.publish(to)
          this.#schedulePump(to)
          return { ok: res }
        }
        case "picked_up":
          if (at !== undefined) this.#replies.set(replyKey(sid, req.messageId), at)
          return keep("turn_running")
        case "refused":
          return { refused: a.refusal } as Reply<"message.send">
        case "return":
          return { refused: { cause: "not_controllable", says: a.says, retry: "no", howAtTerminal: "Type it in the terminal where the session runs." } }
      }
    })
  }

  /** The same message again (a resend after a drop): the answer it had, since it is sent once. */
  #sentBefore(sid: string, deviceId: string, messageId: string): SendResult | undefined {
    const taken = this.#o.taken.messageTaken(deviceId, messageId) as SendResult | undefined
    if (taken) return taken
    // Also where it went on in a copy, or moved to another conversation.
    const waits = this.#o.kept.find(sid, messageId) ?? this.#o.kept.list().find((m) => m.deviceId === deviceId && m.queued.messageId === messageId)
    return waits && { delivered: waits.queued.later ? "later" : "kept", sessionId: waits.sessionId, missing: [] }
  }

  async #remember(deviceId: string, messageId: string, res: SendResult): Promise<void> {
    if (deviceId === "") return
    try {
      await this.#o.taken.rememberMessage(deviceId, messageId, res)
    } catch {
      this.#o.log({ event: "message_not_remembered" })
    }
  }

  async #files(atts: (AttachmentRef | { kind: string })[]): Promise<{ kind: "incomplete" } | { kind: "ok"; paths: string[]; missing: string[]; missingRefs: unknown[] }> {
    const paths: string[] = []
    const missing: string[] = []
    const missingRefs: unknown[] = []
    for (const a of atts as AttachmentRef[]) {
      if (a.kind === "upload") {
        const s = this.#o.uploads?.state(a.uploadId) ?? { kind: "missing" as const }
        if (s.kind === "incomplete") return { kind: "incomplete" }
        if (s.kind === "complete") paths.push(s.path)
        else {
          missing.push(a.name)
          missingRefs.push(a)
        }
      } else if (a.kind === "server_file") {
        if (await (this.#o.fileExists ?? exists)(a.path)) paths.push(a.path)
        else {
          missing.push(a.name)
          missingRefs.push(a)
        }
      }
    }
    return { kind: "ok", paths, missing, missingRefs }
  }

  /**
   * One try to hand a message to the agent (PROTOCOL §6.3 steps 4–8). Direct: as the request asks. From the pump: a kept
   * message, which never picks a session up or makes a copy by itself.
   */
  async #attempt(sid: string, q: QueuedMessage, files: string[], how: How): Promise<Attempt> {
    const key = replyKey(sid, q.messageId)
    const way = { begun: false, failed: false }
    // A kept one stays in the list until it has gone: whoever sent it would take it for lost.
    if (how.direct) this.#handing.add(key)
    // Where the disk refuses this too, it is looked for like one that a server ended over.
    const undo = (): Promise<unknown> => (how.direct ? this.#o.kept.take(sid, q.messageId) : this.#o.kept.setOnItsWay(sid, q.messageId, undefined)).catch(() => {})
    try {
      const a = await this.#hand(sid, q, files, how, async (step) => {
        try {
          await this.#onItsWay(sid, how.deviceId, q, files, step)
          way.begun = true
        } catch (e) {
          way.failed = true
          throw e
        }
      })
      // Nothing of it stands at the agent. One that was kept waits on as it did; one that was only written down to go goes from the disk.
      if (way.begun && a.kind !== "delivered") await undo()
      return a
    } catch (e) {
      if (!way.failed) throw e
      this.#o.log({ event: "message_not_written", why: errorName(e) })
      if (way.begun) await undo()
      return { kind: "not_written" }
    } finally {
      this.#handing.delete(key)
    }
  }

  /** Written down before a key of it goes in: what it is, how far it gets now, and how often its words stood there before. */
  async #onItsWay(sid: string, deviceId: string, q: QueuedMessage, files: string[], step: Step): Promise<void> {
    const had = this.#o.kept.find(sid, q.messageId)
    const before = await this.#times(sid, q.text, files)
    const way: OnItsWay = { at: this.#o.clock.now(), step, before, ...(files.length > 0 ? { files: [...files] } : {}) }
    if (had) await this.#o.kept.setOnItsWay(sid, q.messageId, way)
    else await this.#o.kept.keep({ sessionId: sid, deviceId, queued: q, onItsWay: way })
  }

  /** How often the agent has these words, as they are typed for this session. */
  async #times(sid: string, text: string, files: readonly string[]): Promise<number | null> {
    const codex = this.#o.codex?.drives(sid) ?? this.#o.sessions.get(sid)?.summary.agent === "codex"
    return (await this.#o.timesSaid?.(sid, codex ? text : cleanWords(withFiles(text, files)), codex && files.length > 0).catch(() => null)) ?? null
  }

  /** The agent has it. First its id counts as taken, then it goes from the disk: the other way round one sent again in between would be typed again. */
  async #arrived(sid: string, deviceId: string, q: QueuedMessage, res: SendResult): Promise<void> {
    if (deviceId !== "" && this.#o.taken.messageTaken(deviceId, q.messageId) === undefined) await this.#remember(deviceId, q.messageId, res)
    await this.#o.kept.take(sid, q.messageId, q.later ? { sessionId: sid, messageId: q.messageId, sentAt: this.#o.clock.now(), heldBecause: "later" } : undefined)
    this.#replies.delete(replyKey(sid, q.messageId))
    this.#looking.delete(replyKey(sid, q.messageId))
  }

  /** The way itself. `step` is waited for before the first key and before the Enter; what it throws goes through, and then neither was pressed. */
  async #hand(sid: string, q: QueuedMessage, files: string[], how: How, step: (before: Step) => Promise<void>): Promise<Attempt> {
    const known = this.#o.sessions.get(sid)
    if (!known) return how.direct ? { kind: "refused", refusal: whyNotHere({ kind: "gone" }).refused } : { kind: "wait" }
    if (how.deviceId !== "") await this.#o.going?.(q, how.deviceId)
    const codex = this.#o.codex
    if (codex?.drives(sid)) {
      await step("enter")
      const r = await codex.send(sid, q.text, files).catch((e) => ({ outcome: "not_known" as const, why: errorName(e) }))
      if (r.outcome === "done") return this.#delivered(sid, q, files, r.queued === true || ownTurnRuns(known) ? "agent_queue" : "typed")
      if (r.outcome === "not_known") {
        this.#o.log({ event: "send_not_known", why: "codex" })
        return this.#delivered(sid, q, files, "typed")
      }
      if (!how.direct) return { kind: "return", why: "refused_by_agent", says: RETURN_SAYS.refused_by_agent }
      return { kind: "refused", refusal: { cause: "busy", says: CODEX_NOT_TAKEN, retry: "later" } }
    }
    const tid = known.terminalId
    if (tid && this.#o.typist && known.summary.control === "types") {
      const working = ownTurnRuns(known)
      const words = withFiles(q.text, files)
      const starting = this.#starting(tid)
      let out = await this.#o.typist.say(sid, tid, { text: words, step, ...(how.replace ? { replace: how.replace } : {}) }, how.still)
      // What stands in the box is this very message: a server put it there and ended before its Enter.
      if (how.begun && out.outcome === "not_done" && out.terminalWords && boxHolds(out.terminalWords.text, cleanWords(words))) {
        await step("enter")
        out = await this.#o.typist.send(sid, tid, out.terminalWords.digest)
      }
      if (out.outcome === "done") return this.#delivered(sid, q, files, working ? "agent_queue" : "typed")
      if (out.outcome === "not_known") {
        // Keys went in; whether they were sent couldn't be seen. Never typed twice.
        this.#o.log({ event: "send_not_known", why: out.why })
        return this.#delivered(sid, q, files, working ? "agent_queue" : "typed")
      }
      switch (out.why) {
        case "terminal_has_words":
          if (!how.direct) return { kind: "wait", why: "words_in_terminal" }
          return {
            kind: "refused",
            refusal: { cause: "terminal_has_words", says: "Someone left words in the terminal's box.", retry: "no", ...(out.terminalWords ? { terminalWords: out.terminalWords } : {}) },
          }
        case "busy":
          if (how.still && !how.still()) return { kind: "moved_on" }
          // Typing there was taken, or the terminal shows another session now (VS-23): nothing typed.
          if (!how.direct) return { kind: "wait" }
          return { kind: "refused", refusal: { cause: "busy", says: "The terminal is busy or shows another session now; nothing was typed.", retry: "later" } }
        case "stale": {
          // The screen isn't the box: a dialog or menu came up meanwhile. Kept until it goes (VS-7).
          const menu = this.#menuWhy(this.#o.sessions.get(sid))
          if (menu === null && starting) return this.#awaitBox(sid, tid)
          return { kind: "wait", why: menu ?? "menu_open" }
        }
        case "gone":
          break
        case "invalid":
          if (!how.direct) return { kind: "return", why: "refused_by_agent", says: RETURN_SAYS.refused_by_agent }
          return { kind: "refused", refusal: { cause: "invalid", says: "There is nothing to send.", retry: "no", field: "text" } }
        default:
          // Its first screen was just being drawn: no two looks agreed yet.
          if (starting && out.why === "not_controllable") return this.#awaitBox(sid, tid)
          if (!how.direct) return { kind: "wait" }
          return { kind: "refused", refusal: { cause: "not_controllable", says: "The terminal's screen can't be read well enough to type.", retry: "no", howAtTerminal: "Type it in the terminal where the session runs." } }
      }
    }
    const now = this.#o.sessions.get(sid) ?? known
    if (this.#runs(now) && !(tid && this.#o.typist && now.summary.control === "types")) {
      // Only watched: the server can't type there (PROTOCOL §6.3 step 6).
      if (!how.direct) return { kind: "return", why: "copy_unwanted", says: RETURN_SAYS.copy_unwanted }
      if (how.allowCopy && this.#o.copy) {
        const c = await this.#o.copy(sid, how.deviceId)
        if (!c.ok) return { kind: "refused", refusal: c.refused }
        return { kind: "copied", to: c.sessionId }
      }
      return {
        kind: "refused",
        refusal: { cause: "not_controllable", says: "This session runs where the server can't type.", retry: "no", howAtTerminal: now.summary.howToStop ? "Type it in the terminal where the session runs." : "Type it where the session runs." },
      }
    }
    // Finished: writing to it picks it up first, and the message waits for it.
    if (!how.direct) return { kind: "wait" }
    if (!this.#o.pickUp) return { kind: "refused", refusal: { cause: "not_controllable", says: "This session has finished and can't be resumed from here.", retry: "no", howAtTerminal: "Resume the session at the computer." } }
    const p = await this.#o.pickUp(sid)
    if (!p.ok) return { kind: "refused", refusal: p.refused }
    return { kind: "picked_up" }
  }

  /** Carried by something that is really there: of one that has just ended the watcher may still name the process. */
  #runs(k: Known): boolean {
    return carried(k) && !(k.terminalId === undefined && k.jobId === undefined && this.#o.processRuns?.(k.pid!) === false)
  }

  #delivered(sid: string, q: QueuedMessage, files: string[], how: "agent_queue" | "typed", lost?: () => void): Attempt {
    if (files.length > 0) {
      const set = this.#attached.get(sid) ?? new Set<string>()
      for (const f of files) set.add(f)
      this.#attached.set(sid, set)
    }
    if (how === "agent_queue") {
      const list = this.#agentQueue.get(sid) ?? []
      list.push({ queued: { messageId: q.messageId, text: q.text, attachments: q.attachments, writtenAt: q.writtenAt, where: "agent_queue", changeable: false }, ...(lost ? { lost } : {}) })
      this.#agentQueue.set(sid, list)
      this.publish(sid)
    }
    this.#o.log({ event: "message_delivered", outcome: how })
    return { kind: "delivered", how }
  }

  // ---- the pump: kept messages go when they may, in order

  #schedulePump(sid: string): void {
    this.#o.timer.after(0, () => this.pump(sid))
  }

  pump(sid: string): void {
    if (this.#stopped) return
    void this.#lane(sid, () => this.#pumpNow(sid)).catch((e) => this.#o.log({ event: "pump_failed", why: errorName(e) }))
  }

  async #pumpNow(sid: string): Promise<void> {
    for (let guard = 0; guard < REMEMBERED_MAX && !this.#stopped; guard++) {
      const known = this.#o.sessions.get(sid)
      if (this.#o.kept.list(sid).length === 0 || !known) break
      // What an earlier server left on its way comes first: nothing goes in front of it, and its box may hold it still.
      if (!(await this.#lookForAll(sid))) break
      const list = this.#o.kept.list(sid).filter((m) => !m.onItsWay?.unsure)
      if (list.length === 0) break
      // After a clear: nothing is typed until the old session's terminal is known as this one's.
      if (!this.#terminalReady(sid)) break
      const m = list.find((x) => !(x.queued.later && !this.#due(x.queued.later as Later, known)) || x.queued.heldBy)
      if (!m || m.queued.heldBy) break
      if (this.#blockedBy(sid, known, m.queued.text)) break
      const files = await this.#files(m.queued.attachments as AttachmentRef[])
      if (files.kind === "incomplete") break
      if (files.missing.length > 0) this.#o.log({ event: "kept_message_file_gone", count: files.missing.length })
      const at = this.#replies.get(replyKey(sid, m.queued.messageId))
      if (at !== undefined) await this.#readUp(sid)
      const still = at === undefined ? "yes" : this.#still(sid, at)
      if (still === "not_known") break
      const a: Attempt = still === "moved_on" ? { kind: "moved_on" } : await this.#attempt(sid, m.queued, files.paths, { direct: false, deviceId: m.deviceId, begun: m.onItsWay !== undefined, ...(at !== undefined ? { still: () => this.#still(sid, at) === "yes" } : {}) })
      if (a.kind === "moved_on") {
        await this.#giveBack(sid, m.queued, "refused_by_agent", RETURN_SAYS.moved_on)
        continue
      }
      if (a.kind === "delivered") {
        await this.#arrived(sid, m.deviceId, m.queued, { delivered: a.how, sessionId: sid, missing: files.missing })
        this.publish(sid)
        continue
      }
      if (a.kind === "return") {
        await this.#giveBack(sid, m.queued, a.why, a.says)
        continue
      }
      if (a.kind === "wait") {
        const was = m.queued.heldBecause
        // Nothing to look at any more: only busy.
        const why = a.why ?? (was !== undefined && LOOK_AT.has(was) ? "turn_running" : was)
        if (why !== undefined && why !== was) {
          await this.#o.kept.change(sid, m.queued.messageId, (q) => {
            q.heldBecause = why
          }).catch(() => {})
        }
      }
      break
    }
    this.publish(sid)
  }

  /** Everything an earlier server left on its way in this session. False: something is still being looked for, and nothing else goes meanwhile. */
  async #lookForAll(sid: string): Promise<boolean> {
    for (const m of this.#o.kept.list(sid)) {
      if (!m.onItsWay) continue
      const is = await this.#lookFor(sid, m, m.onItsWay)
      if (is === "waits") return false
      if (is !== "gone") continue
      this.publish(sid)
    }
    return true
  }

  /**
   * One that was on its way when a server ended. `gone`: it has left the disk, since the agent has it or it went back. `free`: no Enter was pressed, so it
   * goes like any other. `unsure`: nobody can tell. `waits`: not looked at long enough, or something stands before the box.
   */
  async #lookFor(sid: string, m: KeptMessage, way: OnItsWay): Promise<"free" | "gone" | "unsure" | "waits"> {
    const key = replyKey(sid, m.queued.messageId)
    const found = await this.#times(way.in ?? sid, m.queued.text, way.files ?? [])
    if (found !== null && way.before !== null && found > way.before) {
      const there = await this.#o.whereWords?.(way.in ?? sid, m.queued.text, way.at).catch(() => undefined)
      const how = there === "queued" && way.in === undefined ? "agent_queue" : "typed"
      this.#o.log({ event: "message_found", outcome: how })
      this.#delivered(sid, m.queued, way.files ?? [], how)
      await this.#arrived(sid, m.deviceId, m.queued, { delivered: how, sessionId: sid, missing: [] })
      return "gone"
    }
    if (way.unsure) return "unsure"
    if (way.step !== "enter") return "free"
    const known = this.#o.sessions.get(sid)
    let sees = true
    const began = this.#looking.get(key) ?? this.#o.clock.now()
    this.#looking.set(key, began)
    const again = (): "waits" => {
      this.#o.timer.after(STOP_LOOK_MS, () => this.pump(sid))
      return "waits"
    }
    if (known?.terminalId !== undefined && way.in === undefined && !(this.#o.codex?.drives(sid) ?? false)) {
      // A dialog hides the box. Once it is settled, the session tells of itself.
      if (this.#o.asks.anyOpen(sid) || this.#menuWhy(known)) return "waits"
      const screen = this.#o.terminals?.list().find((t) => t.terminalId === known.terminalId)?.screen
      sees = screen?.kind === "box"
      const stands = screen?.kind === "box" && screen.words !== undefined && boxHolds(screen.words, cleanWords(withFiles(m.queued.text, way.files ?? []))) ? screen.words : undefined
      if (stands !== undefined && this.#o.typist) {
        const working = ownTurnRuns(known)
        const out = await this.#o.typist.send(sid, known.terminalId, wordsDigest(stands))
        if (out.outcome === "not_done") return again()
        this.#o.log({ event: "message_sent_off" })
        const how = working ? "agent_queue" : "typed"
        this.#delivered(sid, m.queued, way.files ?? [], how)
        await this.#arrived(sid, m.deviceId, m.queued, { delivered: how, sessionId: sid, missing: [] })
        return "gone"
      }
    }
    if (this.#o.clock.now() - began < (sees ? ARRIVED_LOOK_MS : BOX_DRAWN_MS)) return again()
    this.#looking.delete(key)
    this.#o.log({ event: "message_may_have_arrived" })
    // A repeating or timed message: its schedule keeps account of what became of it, and tells the person. (A session's first words by a schedule have
    // no moment of their own, and nobody waits for them any more: those stay with the session.)
    if (m.queued.scheduleId !== undefined && m.queued.later !== undefined) {
      await this.#giveBack(sid, m.queued, "may_have_arrived")
      return "gone"
    }
    await this.#o.kept.setOnItsWay(sid, m.queued.messageId, { ...way, unsure: true })
    return "unsure"
  }

  async #giveBack(sid: string, q: QueuedMessage, why: "copy_unwanted" | "may_have_arrived" | "queue_emptied_by_stop" | "refused_by_agent" | "session_ended", says?: string): Promise<void> {
    if (why !== "queue_emptied_by_stop") await this.#o.kept.take(sid, q.messageId)
    this.#replies.delete(replyKey(sid, q.messageId))
    this.#o.log({ event: "message_returned", why })
    if (q.messageId.startsWith("srv-")) return
    try {
      this.#o.tell({ type: "message_returned", sessionId: sid, messageId: q.messageId, text: q.text, attachments: q.attachments, why, says: says ?? RETURN_SAYS[why] })
    } catch {
      this.#o.log({ event: "message_returned_not_told" })
    }
  }

  // ---- ended sessions, messages for a time

  #scheduleSweep(): void {
    if (this.#stopped) return
    this.#sweepCancel = this.#o.timer.after(this.#o.sweepMs ?? SWEEP_MS, () => {
      void this.sweep().finally(() => this.#scheduleSweep())
    })
  }

  /** Looks at every session with kept messages: hand back those of sessions that ended a while ago, send those whose time came. */
  async sweep(): Promise<void> {
    const now = this.#o.clock.now()
    const sessions = new Set(this.#o.kept.list().map((m) => m.sessionId))
    for (const sid of sessions) {
      const known = this.#o.sessions.get(sid)
      const ended = !known || (!carried(known) && !(this.#o.codex?.drives(sid) ?? false))
      const msgs = this.#o.kept.list(sid)
      const pending = msgs.some((m) => m.returnAt !== undefined)
      if (ended && !pending) await this.#o.kept.setReturnAt(sid, now + RETURN_AFTER_MS)
      else if (!ended && pending) await this.#o.kept.setReturnAt(sid, undefined)
      if (!ended && msgs.some((m) => m.queued.later)) this.pump(sid)
    }
    for (const m of this.#o.kept.dueForReturn(now)) {
      const known = this.#o.sessions.get(m.sessionId)
      if (known && (carried(known) || this.#o.codex?.drives(m.sessionId))) continue
      await this.#lane(m.sessionId, async () => {
        if (!this.#o.kept.find(m.sessionId, m.queued.messageId)) return
        const is = m.onItsWay && (await this.#lookFor(m.sessionId, m, m.onItsWay))
        if (is === "gone" || is === "waits") return
        await this.#giveBack(m.sessionId, m.queued, is === "unsure" ? "may_have_arrived" : "session_ended")
      })
      this.publish(m.sessionId)
    }
  }

  #sessionChanged(sid: string, k: Known | null): void {
    if (k?.terminalId) this.#lastTerminal.set(sid, k.terminalId)
    if (!k) {
      const q = this.#agentQueue.get(sid)
      if (q) this.#agentQueue.delete(sid)
      if (this.#o.kept.list(sid).length > 0) this.publish(sid)
      return
    }
    // Its own turn is over: the agent has taken what it held in its own queue.
    const held = this.#agentQueue.get(sid) ?? []
    if (!ownTurnRuns(k) && held.some((a) => !a.stopped) && stateKind(k) !== "asks_you") this.#queueIs(sid, held.filter((a) => a.stopped))
    if (this.#o.kept.list(sid).length > 0) {
      this.publish(sid)
      this.pump(sid)
    }
  }

  // ---- queue.* (PROTOCOL §6.3)

  #find(req: { sessionId: string; messageId: string }): { kind: "kept"; sid: string; q: QueuedMessage } | { kind: "agent"; sid: string } | { kind: "no"; reply: { refused: Refusal } } {
    const r = resolveForSend(this.#o.sessions, this.#o.clock, req.sessionId)
    // Kept messages of a session that ended are still theirs to change or take back.
    const sid = r.kind === "here" || r.kind === "follows" ? r.id : req.sessionId
    const k = this.#o.kept.find(sid, req.messageId) ?? (sid !== req.sessionId ? this.#o.kept.find(req.sessionId, req.messageId) : undefined)
    if (k) return { kind: "kept", sid: k.sessionId, q: k.queued }
    if ((this.#agentQueue.get(sid) ?? []).some((a) => a.queued.messageId === req.messageId)) return { kind: "agent", sid }
    if (r.kind !== "here" && r.kind !== "follows") return { kind: "no", reply: whyNotHere(r) }
    return { kind: "no", reply: { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } }
  }

  async hold(req: RequestOf<"queue.hold">, ctx: { deviceId: string }): Promise<Reply<"queue.hold">> {
    const f = this.#find(req)
    if (f.kind === "no") return f.reply as Reply<"queue.hold">
    if (f.kind === "agent") return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } }
    return this.#lane(f.sid, async () => {
      const cur = this.#o.kept.find(f.sid, req.messageId)
      if (!cur) return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } as Reply<"queue.hold">
      if (beingLookedFor(cur)) return { refused: LOOKED_FOR } as Reply<"queue.hold">
      const by = cur.queued.heldBy
      if (by && by.deviceId === ctx.deviceId) return { ok: { done: true, already: true } }
      if (by && !req.takeOver) return { refused: { cause: "busy", says: `${by.deviceName} is changing this message.`, retry: "no" } }
      await this.#o.kept.change(f.sid, req.messageId, (q) => {
        q.heldBy = { deviceId: ctx.deviceId, deviceName: this.#o.deviceName(ctx.deviceId), since: this.#o.clock.now() }
      })
      this.publish(f.sid)
      return { ok: { done: true, already: false } }
    })
  }

  async change(req: RequestOf<"queue.change">, ctx: { deviceId: string }): Promise<Reply<"queue.change">> {
    if (req.text.length > MESSAGE_MAX) return { refused: { cause: "too_large", says: "That message is longer than the server sends.", retry: "no", limit: MESSAGE_MAX, limitUnit: "characters", size: req.text.length } }
    const f = this.#find(req)
    if (f.kind === "no") return f.reply as Reply<"queue.change">
    if (f.kind === "agent") return { refused: { cause: "machine_cannot", says: "A message in the agent's own queue can't be changed from here.", retry: "no" } }
    if (req.text.trim() === "" && f.q.attachments.length === 0) return { refused: { cause: "invalid", says: "There is nothing to send.", retry: "no", field: "text" } }
    return this.#lane(f.sid, async () => {
      const cur = this.#o.kept.find(f.sid, req.messageId)
      if (!cur) return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } as Reply<"queue.change">
      const by = cur.queued.heldBy
      if (by && by.deviceId !== ctx.deviceId) return { refused: { cause: "busy", says: `${by.deviceName} is changing this message.`, retry: "no" } }
      if (beingLookedFor(cur)) return { refused: LOOKED_FOR } as Reply<"queue.change">
      await this.#o.kept.change(f.sid, req.messageId, (q) => {
        q.text = req.text
        delete q.heldBy
        if (cur.onItsWay) delete q.heldBecause
      })
      // The person wants it sent, whatever became of it before.
      if (cur.onItsWay) await this.#o.kept.setOnItsWay(f.sid, req.messageId, undefined)
      // Written anew in the app, where the session is seen as it is: an ordinary message now.
      this.#replies.delete(replyKey(f.sid, req.messageId))
      this.publish(f.sid)
      this.#schedulePump(f.sid)
      return { ok: { done: true, already: false } }
    })
  }

  async remove(req: RequestOf<"queue.remove">, ctx: { deviceId: string }): Promise<Reply<"queue.remove">> {
    const f = this.#find(req)
    if (f.kind === "no") return f.reply as Reply<"queue.remove">
    if (f.kind === "agent") return { refused: { cause: "machine_cannot", says: "A message in the agent's own queue can't be taken back from here.", retry: "no" } }
    return this.#lane(f.sid, async () => {
      const cur = this.#o.kept.find(f.sid, req.messageId)
      if (!cur) return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } as Reply<"queue.remove">
      const by = cur.queued.heldBy
      if (by && by.deviceId !== ctx.deviceId) return { refused: { cause: "busy", says: `${by.deviceName} is changing this message.`, retry: "no" } }
      if (beingLookedFor(cur)) return { refused: LOOKED_FOR } as Reply<"queue.remove">
      const taken = await this.#o.kept.take(f.sid, req.messageId)
      this.#replies.delete(replyKey(f.sid, req.messageId))
      this.publish(f.sid)
      this.#schedulePump(f.sid)
      if (!taken) return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } as Reply<"queue.remove">
      return { ok: { text: taken.queued.text, attachments: taken.queued.attachments as AttachmentRef[] } }
    })
  }

  async release(req: RequestOf<"queue.release">): Promise<Reply<"queue.release">> {
    const f = this.#find(req)
    if (f.kind === "no") return f.reply as Reply<"queue.release">
    if (f.kind === "agent") return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } }
    return this.#lane(f.sid, async () => {
      const cur = this.#o.kept.find(f.sid, req.messageId)
      if (!cur) return { refused: { cause: "gone", says: "It had already gone to the agent.", retry: "no" } } as Reply<"queue.release">
      if (!cur.queued.heldBy) return { ok: { done: true, already: true } }
      await this.#o.kept.change(f.sid, req.messageId, (q) => {
        delete q.heldBy
      })
      this.publish(f.sid)
      this.#schedulePump(f.sid)
      return { ok: { done: true, already: false } }
    })
  }

  // ---- what other parts of this part hand over

  /**
   * Plain words from the server to the agent (a let-through): sent like a message, kept while it can't be typed. `theirs`: the person wrote them, with a
   * no, so they come back where they can't go.
   */
  async say(sessionId: string, words: string, theirs = false): Promise<void> {
    const queued: QueuedMessage = { messageId: newId(theirs ? "note" : "srv"), text: words, attachments: [], writtenAt: this.#o.clock.now(), where: "kept_by_server", changeable: true }
    await this.#lane(sessionId, async () => {
      const known = this.#o.sessions.get(sessionId)
      let blocked: Held | null = this.#blockedBy(sessionId, known, words) ?? (this.#stopped || this.#o.kept.list(sessionId).some((m) => !m.onItsWay?.unsure) ? "turn_running" : null)
      if (!blocked && known) {
        const a = await this.#attempt(sessionId, queued, [], { direct: false, deviceId: "" })
        if (a.kind === "delivered") return this.#arrived(sessionId, "", queued, { delivered: a.how, sessionId, missing: [] })
        if (a.kind === "wait" && a.why) blocked = a.why
      }
      queued.heldBecause = blocked ?? "turn_running"
      await this.#o.kept.keep({ sessionId, deviceId: "", queued })
      this.publish(sessionId)
    })
  }

  /** One thing at a time with everything that is sent to this session. */
  inTurn<T>(sessionId: string, job: () => Promise<T>): Promise<T> {
    return this.#lane(sessionId, job)
  }

  /**
   * The server's own words, typed at once or not at all: never kept, never waiting behind what is, and no session is picked up
   * for them. To be called within `inTurn`. `still` is asked up to the first key; `lost` when a stop emptied the agent's queue of them.
   */
  async sayNow(sessionId: string, words: string, o: { still(): boolean; lost(): void }): Promise<SaidNow> {
    const known = this.#o.sessions.get(sessionId)
    const tid = known?.terminalId
    if (!known || !tid || !this.#o.typist || known.summary.control !== "types") return { kind: "no_terminal" }
    const working = ownTurnRuns(known)
    const out = await this.#o.typist.say(sessionId, tid, { text: words }, o.still)
    if (out.outcome === "not_done") {
      if (out.why === "terminal_has_words") return { kind: "words", ...(out.terminalWords ? { terminalWords: out.terminalWords } : {}) }
      if (out.why === "stale") return { kind: "question" }
      return { kind: out.why === "busy" ? "busy" : out.why === "gone" ? "ended" : "unreadable" }
    }
    // Keys went in; whether they were sent couldn't be seen. Never typed twice.
    if (out.outcome === "not_known") this.#o.log({ event: "send_not_known", why: out.why })
    const queued: QueuedMessage = { messageId: newId("srv"), text: words, attachments: [], writtenAt: this.#o.clock.now(), where: "kept_by_server", changeable: false }
    this.#delivered(sessionId, queued, [], working ? "agent_queue" : "typed", o.lost)
    return { kind: "said" }
  }

  /**
   * The turn was stopped. What the stop emptied from the agent's own queue comes back (PROTOCOL §6.5); what the agent had already taken in, or takes
   * up next, doesn't: given back as not sent, it would be sent twice.
   */
  emptiedByStop(sessionId: string): void {
    for (const a of this.#agentQueue.get(sessionId) ?? []) {
      if (a.stopped) continue
      a.stopped = true
      void this.#afterStop(sessionId, a).catch((e) => this.#o.log({ event: "after_stop_failed", why: errorName(e) }))
    }
  }

  async #afterStop(sid: string, a: AgentQueued): Promise<void> {
    const where = this.#o.whereWords
    const without = (): AgentQueued[] => (this.#agentQueue.get(sid) ?? []).filter((x) => x !== a)
    const began = this.#o.clock.now()
    let gone: number | undefined
    while (where && !this.#stopped) {
      const w = await where(sid, a.queued.text, a.queued.writtenAt).catch(() => "neither" as const)
      const now = this.#o.clock.now()
      if (w === "said" || (w === "queued" && now - began >= STOP_HELD_MS)) return this.#queueIs(sid, without())
      gone = w === "neither" ? (gone ?? now) : undefined
      if (gone !== undefined && now - gone >= STOP_LOST_MS) break
      await new Promise<void>((res) => this.#o.timer.after(STOP_LOOK_MS, res))
    }
    if (this.#stopped) return
    this.#queueIs(sid, without())
    a.lost?.()
    await this.#giveBack(sid, a.queued, "queue_emptied_by_stop")
  }

  /** What the agent's own queue holds of ours from now on. */
  #queueIs(sid: string, list: AgentQueued[]): void {
    if (list.length > 0) this.#agentQueue.set(sid, list)
    else this.#agentQueue.delete(sid)
    this.publish(sid)
  }

  /** Messages kept or waiting for `from` follow to `to` (Desk.follow). */
  async follow(from: string, to: string): Promise<void> {
    if (from === to) return
    // The old session's terminal, before it can be forgotten; the new session's messages wait for it.
    const tid = this.#terminalOf(from)
    if (tid) this.#lastTerminal.set(from, tid)
    await this.#lane(from, async () => {
      const moved = this.#o.kept.list(from).filter((m) => !m.queued.later).map((m) => m.queued.messageId)
      // Kept messages that follow are never typed while that terminal is anybody else's: they wait with the rest.
      if (moved.length > 0 && tid && this.#o.sessions.get(to)?.terminalId === undefined && !this.#shownIn(tid).includes(to)) {
        this.#awaitTerminal(to, from, tid, moved)
      }
      for (const m of this.#o.kept.list(from)) {
        // A Reply was to the conversation as it was (NS-13): it doesn't follow.
        if (this.#replies.has(replyKey(from, m.queued.messageId))) await this.#giveBack(from, m.queued, "refused_by_agent", RETURN_SAYS.moved_on)
      }
      await this.#o.kept.move(from, to, this.#o.kept.list(from).map((m) => m.queued.messageId))
      const files = this.#attached.get(from)
      if (files) this.#attached.set(to, new Set([...(this.#attached.get(to) ?? []), ...files]))
      // The agent's own queue went with the old conversation's program: whatever it held is its now.
      this.#agentQueue.delete(from)
    })
    this.publish(from)
    this.publish(to)
    this.pump(to)
  }

  /** Kept messages go now if they can (Desk.flush): after a start, a pick-up, a clear, a trust question answered. */
  async flush(sessionId: string): Promise<void> {
    if (this.#o.kept.list(sessionId).some((m) => m.returnAt !== undefined)) await this.#o.kept.setReturnAt(sessionId, undefined)
    this.pump(sessionId)
  }
}

/**
 * What is typed for a message with files: its words, then a line for each file. An `@` before a path has Claude Code read that file, and a path with
 * a blank in it goes in quotes (`facts/terminal.md` 3.5). How a quotation mark would be written inside those isn't recorded: such a path stands there
 * as it is, for the agent to open. Whoever types sees to it that no mention is the last thing in the box (`typing.ts`).
 */
function withFiles(words: string, paths: readonly string[]): string {
  const lines = words.trim() ? [words] : []
  for (const path of paths) {
    const blank = /\s/.test(path)
    lines.push(blank && path.includes('"') ? path : blank ? `@"${path}"` : `@${path}`)
  }
  return lines.length > 0 ? lines.join("\n") : words
}

/** For the seconds in which the server looks whether the agent has it, nobody can take it back. */
const beingLookedFor = (m: KeptMessage): boolean => m.onItsWay?.step === "enter" && m.onItsWay.unsure !== true
const LOOKED_FOR: Refusal = { cause: "busy", says: "The server is finding out whether the agent has this message. Try again in half a minute.", retry: "later" }

interface How {
  /** As the request asks, and not yet kept. */
  direct: boolean
  deviceId: string
  replace?: string
  allowCopy?: boolean
  still?: () => boolean
  /** An earlier server had begun with it: the words in the box may be its own. */
  begun?: boolean
}

function replyKey(sessionId: string, messageId: string): string {
  return `${sessionId}\0${messageId}`
}

function isSweeping(text: string): boolean {
  const first = text.trim().split(/\s+/)[0] ?? ""
  return SWEEPING.has(first.toLowerCase())
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export { RETURN_SAYS }
