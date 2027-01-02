/**
 * What Claude Code's hooks tell and ask (recorded), and what each means: `AgentNews` for the sessions, asks, refused calls.
 *
 * - A hook that hears nothing in time never means yes: every one but the gate is then passed over, and the agent asks by itself (VS-1).
 * - What only tells is answered at once. Before a tool runs, the files piece may keep the file as it was; that ends within the hook's second.
 * - A `PermissionRequest` is held until it is answered (VS-1). Its dialog shows in the terminal at the same time; whichever is answered first counts.
 *   Where the hook goes and the dialog stays (this server was started anew, or Claude Code let its hook go after `HOOK_HELD_DAYS`), the ask stays
 *   too (`left`): a device then answers it by pressing on that dialog.
 * - Calls to MCP servers are told to the set of running calls (`callsOut`) as they begin, wait, are allowed and end, always after the news for the
 *   sessions: nothing of what they were given (TS-99), and nothing judged here (TS-100).
 * - `SessionStart` is asked by a command, since Claude Code calls no `http` hook there: it posts what it was given to the same address and prints
 *   the answer. The agent note goes only to a session known to be one the server holds (NS-21); the text of "always" to every one it holds for.
 * - What helpers may do while "always" is on is in `gate.ts`; the gate's own address is `gate()`.
 */
import type { Ask, AskReply, ShortText } from "../../../codec/src/index.ts"
import {
  claudeAction, claudeQuestions, claudeRuleOffers, claudeWhy, hookAnswerFor, lookedAt, aboutPlan, aboutQuestions, aboutTool, within, type AskFrame,
} from "../ask-build.ts"
import type { AskBook, AskKept, DeliverResult } from "../asks.ts"
import { LOOKING_TOOLS } from "../lists.ts"
import {
  BEFORE_EDIT_MS, YES_SHOWS_WITHIN_MS, ID_MAX, LOOKS_IN_MAX, MAY_LOOK_MS, NOTE_WORDS_MAX, PERMISSION_TIMEOUT_S, REMEMBERED_MAX, SHORT_PURPOSE,
} from "../numbers.ts"
import { outsideAsk, type Outside } from "../outside.ts"
import type { Stands } from "../screen.ts"
import type { AgentNews, Folders, HeldCall, HeldTerminal, Known, ListedTask, LookPlace, Sessions, Turned } from "../ports.ts"
import { callKey, type RefusedCalls } from "../refused.ts"
import { ownTurnRuns } from "../resolve.ts"
import { backgroundCalls, firstText, listedTasks, toolServerCall, type ToolCallSaid, type ToolCallSet } from "../tool-calls.ts"
import { canonical, errorName, newId, sha256, short, onOneLine, type Clock, type Log, type Timer } from "../util.ts"
import { allow, deny, NOTHING, obj, tellAgent, type Json } from "./answers.ts"
import { Helpers, NOT_DECIDED } from "./gate.ts"
import { readPlan as readPlanFile } from "./plan.ts"
import { claudeSettings, isGateTool, type HooksAt } from "./settings.ts"

/** An agent's own timer runs out within so many seconds of what it was told. */
const LET_GO_WITHIN_S = 60

const WITH_INTERNET = /\bwith\s+the\s+internet,?\s+but\s+never\s+the\s+home\s+network\b/g

/** Why a call goes on without a question: words for the agent, which has to know what it may and how far that reaches. */
const LET_THROUGH = "The person has read this call, which was refused before, and allows it this once."
const lookedInto = (folder: string): string => `The person lets this session look into ${folder} and what lies beneath it, until the session ends. That covers looking alone.`
const ATTACHED = "The person sent you this file along with a message, so you may read it without asking. That goes for this file alone."

/** What answers one hook call. `answer` is false once the connection has gone. */
export interface HookOut {
  answer(json: Record<string, unknown>): boolean
  readonly closed: boolean
  onClose(fn: () => void): void
}

/** What the files piece does with file tools. */
export interface EditKeeper {
  /** Awaited before `PreToolUse` is answered. Every tool is handed in; the keeper passes over those that write no named file. */
  beforeEdit(call: { sessionId: string; folder?: string; tool: string; input: unknown; callId?: string }): Promise<void>
  /** The call was refused and won't run. */
  notEdited?(call: { sessionId: string; callId: string }): Promise<void>
  /** A session began, with its folder and how. */
  sessionBegan?(news: { sessionId: string; folder?: string; how?: "cleared" | "condensed" | "new" | "picked_up" }): Promise<void>
}

/** The agent note (DESIGN §9.7): the words are the program's, the switch the isolated sessions' piece's. */
export interface AgentNote {
  /** The program's words, asked for at each start. Empty, or over `NOTE_WORDS_MAX` words: nothing is told. */
  text(): string | null | undefined
  /** Whether it is on now, from memory. */
  on(): boolean
  /** Whoever started the session knows that nobody is there to agree. */
  notFor?(who: { sessionId: string; terminalId: string }): boolean
}

/** Where a `SessionStart` came from, as the command says. */
export interface StartedIn {
  terminalId?: string
  pid?: number
}

export interface HookOptions {
  sessions: Sessions
  asks: AskBook
  refused: RefusedCalls
  clock: Clock
  timer: Timer
  log: Log
  /** Where hooks are sent and the key they bring, or null while this is switched off. */
  at(): HooksAt | null
  /** The Claude Code version installed, when known: what its settings may name. */
  claudeVersion?(): string | undefined
  /** Whether the person attached this file to a message of the session (reading it is then allowed, VS-1). */
  attached(sessionId: string, path: string): boolean
  /** How an open ask stands on the screen of the terminal the server holds for its session; undefined where it holds none. */
  stands(askId: string): Stands | undefined
  /** Answers on the terminal's own dialog, for an ask Claude Code no longer waits on by hook. */
  pressAnswer(ask: Ask, reply: AskReply): Promise<DeliverResult>
  /** The same for a question of the gate's: `label` is how the dialog names the call. */
  pressOutside(ask: Ask, label: string, reply: AskReply): Promise<DeliverResult>
  /** Folders already added to the session besides its working folder, when the host knows them. */
  addedFolders?(sessionId: string): readonly string[] | undefined
  readPlan?(transcriptPath: string | undefined): Promise<string | undefined>
  changes?: EditKeeper
  note?: AgentNote
  /** `agentsNoInternet` now, from memory: the note and the text of "always" then name only what is allowed. */
  noInternet?(): boolean
  /** Where a look-up leads. Absent: nobody can say, and a yes to looking is never offered. */
  folders?: Folders
  /** Helpers that become isolated sessions, and the installed program by its whole path. Absent: there is no "always". */
  turned?: { port: Turned; program(): string; state?: string | undefined }
  /** The set of running calls to MCP servers. Absent: nothing is told of them. */
  callsOut?: Pick<ToolCallSet, "hearToolCall">
  /** A terminal the server holds, by its id. */
  heldTerminal?(terminalId: string): HeldTerminal | undefined
  /** The command that asks at `SessionStart`, or null while there is none. Never holds the key: others see it. */
  startCommand?(): string | null
  /** From when a device may sound for a question of this session asked at `at` (DESIGN §4.4). */
  soundsAt?(sessionId: string, at: number): number
}

type HookState = "answered" | "hook" | "left"

interface Held {
  askId: string
  sessionId: string
  helperId?: string
  inputKey: string
  tool: string
  /** The call it asks about, when that is certain. */
  callId?: string
  state: HookState
  openedAt: number
  /** Its call's end was told already: how the ask is settled says nothing more of the call. */
  callOver?: boolean
  /** Seen on a terminal's screen as a permission dialog. */
  seenAt?: number
  /** Forgets the call, telling the files piece it didn't run. */
  notRun(): void
  /** Another hook of Claude Code's asks the very same. */
  join(out: HookOut): void
}

export class ClaudeHooks {
  readonly #o: HookOptions
  /** Sessions heard from by hook: their dialogs are asks already (no second ask from the screen). */
  readonly #hooked = new Map<string, number>()
  readonly #held = new Map<string, Held>()
  /** Questions told by a hook that aren't asks yet, by session and call: what is asked about is looked at first, and that takes its time. */
  readonly #opening = new Map<string, Hooks>()
  /** Calls asked about and not yet run, by session and call: a `PermissionRequest` carries no id of its own (recorded). */
  readonly #calls = new Map<string, Map<string, string>>()
  /** Calls begun and not yet done, by session, each with its own id: what a `PermissionRequest` can be told apart by. */
  readonly #begun = new Map<string, Map<string, { key: string; asked: boolean; helperId?: string }>>()
  /** The latest calls that ended, by session: their beginning, told late, brings none of them back. */
  readonly #over = new Map<string, Set<string>>()
  readonly #helpers: Helpers | undefined
  /** The open questions of the gate, by the call's id. */
  readonly #outside = new Map<string, { askId: string; sessionId: string; helperId?: string }>()

  constructor(o: HookOptions) {
    this.#o = o
    if (o.note && this.#noteNow() === null) o.log({ event: "agent_note_unusable" })
    if (o.turned) {
      this.#helpers = new Helpers({
        turned: o.turned.port, program: o.turned.program, state: o.turned.state, clock: o.clock, log: o.log,
        ask: (call, d, label) => this.#askOutside(call, d, label),
        allowed: (callId) => this.#outsideOver(callId, "allowed_once"),
        noInternet: () => o.noInternet?.() ?? false,
      })
    }
  }

  /** The note as it is to be told now, or null when there is none to tell. */
  #noteNow(): string | null {
    const note = this.#o.note
    if (!note) return null
    try {
      const said = note.text()?.trim() ?? ""
      const text = this.#o.noInternet?.() ? said.replace(WITH_INTERNET, "without the internet") : said
      return text !== "" && text.split(/\s+/).length <= NOTE_WORDS_MAX ? text : null
    } catch (e) {
      this.#o.log({ event: "agent_note_failed", why: errorName(e) })
      return null
    }
  }

  /** Whether the note can be told at all: there are words, and a command that asks for them. */
  get tellsNote(): boolean {
    return this.#noteNow() !== null && (this.#o.startCommand?.() ?? null) !== null
  }

  /** When a session was last heard from by hook. */
  heardAt(sessionId: string): number | undefined {
    return this.#hooked.get(sessionId)
  }

  /** The JSON for `--settings`, or null while switched off. */
  settings(): Record<string, unknown> | null {
    const at = this.#o.at()
    if (!at) return null
    const turned = this.#o.turned?.port
    return claudeSettings({
      at,
      version: this.#o.claudeVersion?.(),
      startCommand: this.#o.startCommand?.() ?? null,
      gate: turned?.on() ?? false,
      workflowsOff: turned?.workflowsOff() ?? false,
    })
  }

  hooked(sessionId: string): boolean {
    return this.#hooked.has(sessionId)
  }

  /** The asks of a session whose dialogs the screen is matched against: held on a hook, or left to the screen. */
  heldFor(sessionId: string): { askId: string; state: HookState; seenAt?: number }[] {
    return [...this.#held.values()].filter((h) => h.sessionId === sessionId).map((h) => ({ askId: h.askId, state: h.state, ...(h.seenAt !== undefined ? { seenAt: h.seenAt } : {}) }))
  }

  /** The screen showed this ask's dialog. */
  seenOnScreen(askId: string): void {
    const h = this.#held.get(askId)
    if (h && h.seenAt === undefined) h.seenAt = this.#o.clock.now()
  }

  /**
   * The dialog left the screen. While the hook was still open and unanswered, the person said yes at the terminal (a no closes the hook at once:
   * recorded); without a hook it was answered there, and nobody saw how. `Screens` calls this only after the dialog stayed away a moment.
   */
  dialogLeft(askId: string): void {
    const h = this.#held.get(askId)
    if (!h) return
    if (h.state === "left") this.#o.asks.settle(askId, "gone", { by: "computer" })
    else if (h.state === "hook" && h.seenAt !== undefined) this.#o.asks.settle(askId, "allowed_once", { by: "computer" })
  }

  // ---- asks without a hook

  /** Takes up what a session asked before this server was started: its dialog still stands in its terminal, without a hook. */
  takeUp(k: Known): void {
    const kept = this.#o.asks.before(k.id).filter((a) => a.from !== "codex")
    if (kept.length === 0) return
    // Where the server doesn't hold the terminal, the agent itself says that it waits.
    if (k.terminalId === undefined && !waitsUnseen(k)) return
    for (const a of kept) this.#withoutHook(a)
  }

  #withoutHook(a: AskKept): void {
    const ask = structuredClone(a.ask)
    const { id, sessionId } = ask
    const words = a.match?.words
    const helperId = ask.helper?.id
    this.#held.set(id, { askId: id, sessionId, openedAt: ask.openedAt, inputKey: a.match?.inputKey ?? "", tool: a.match?.tool ?? "", state: "left", join: () => {}, notRun: () => {}, ...(helperId !== undefined ? { helperId } : {}), ...(a.callId !== undefined ? { callId: a.callId } : {}) })
    const outside = a.from === "gate" && a.callId !== undefined ? a.callId : undefined
    if (outside !== undefined) this.#outside.set(outside, { askId: id, sessionId, ...(helperId !== undefined ? { helperId } : {}) })
    this.#o.asks.add({
      ask, agent: a.agent, source: outside !== undefined ? "gate" : "hook",
      ...(a.callId !== undefined ? { callId: a.callId } : {}),
      ...(a.match ? { match: a.match } : {}),
      deliver: (reply) => (outside !== undefined ? this.#o.pressOutside(ask, words ?? "()", reply) : this.#o.pressAnswer(ask, reply)),
      ended: (settled) => {
        this.#held.delete(id)
        if (outside === undefined) return
        this.#outside.delete(outside)
        if (settled.outcome !== "allowed_once") this.#helpers?.callEnded(sessionId, outside)
      },
    })
    this.#o.asks.onScreenAlone(id)
  }

  /** Nothing carries the session any more: what stood on its screen without a hook went with it. */
  programWent(sessionId: string): void {
    for (const h of [...this.#held.values()]) if (h.sessionId === sessionId && h.state === "left") this.#o.asks.settle(h.askId, "gone", { by: "computer" })
  }

  /** Its hook went without an answer from here. Whether the question went with it, its terminal shows; where nobody can look, how long it was held. */
  #hookWent(h: Held): void {
    if (h.state !== "hook") return
    const stands = this.#o.stands(h.askId)
    const letGo = this.#o.clock.now() - h.openedAt >= (PERMISSION_TIMEOUT_S - LET_GO_WITHIN_S) * 1000
    if (stands === "no" || (stands === undefined && !letGo)) return void this.#o.asks.settle(h.askId, "refused", { by: "computer" })
    h.state = "left"
    this.#o.asks.onScreenAlone(h.askId)
    this.#o.log({ event: "ask_without_hook" })
    // Its own menu is on the screen and can be answered there: that stands in its place.
    if (stands === "as_menu") this.#o.asks.settle(h.askId, "gone", { by: "computer" })
  }

  /** One hook call. Never throws; every path answers. */
  async take(body: unknown, out: HookOut, from: StartedIn = {}): Promise<void> {
    try {
      await this.#take(body, out, from)
    } catch (e) {
      this.#o.log({ event: "hook_failed", why: errorName(e) })
      out.answer({})
    }
  }

  async #take(body: unknown, out: HookOut, from: StartedIn): Promise<void> {
    const said = whose(body)
    if (!said) return void out.answer(NOTHING)
    const { b, sessionId, event } = said
    this.#hooked.set(sessionId, this.#o.clock.now())
    if (event === "PermissionRequest") return this.#permission(sessionId, b, out)
    if (event === "PreToolUse") {
      // Told first: what comes after this call must not be heard before it.
      this.#after(sessionId, event, b)
      return this.#beforeTool(sessionId, b, out)
    }
    if (event === "SessionStart") {
      out.answer(this.#began(sessionId, b, from))
      return this.#after(sessionId, event, b, from)
    }
    const helpers = this.#helpers
    if (helpers && (event === "SubagentStart" || event === "SubagentStop")) {
      const answer = event === "SubagentStart" ? await helpers.helperBegan(sessionId, b) : await helpers.helperEnds(sessionId, b)
      out.answer(answer)
      if (answer.decision === undefined) return this.#after(sessionId, event, b)
      // Sent back, it hasn't ended; what runs is told all the same.
      return this.#hear({ ...this.#news(sessionId, b), kind: "helper_goes_on", helperId: String(b.agent_id), ...whatRuns(b) })
    }
    if (helpers && (event === "PostToolUse" || event === "Stop" || event === "UserPromptSubmit")) {
      const records = helpers.records(sessionId, event, b)
      const gone = out.answer(records.answer)
      this.#after(sessionId, event, b)
      if (gone) await records.told()
      return
    }
    out.answer(NOTHING)
    this.#after(sessionId, event, b)
  }

  /** The gate's own address: what becomes of a call for a helper. Without a decision nothing runs (TS-130). */
  async gate(body: unknown, out: HookOut): Promise<void> {
    const said = whose(body)
    if (!said || said.event !== "PreToolUse") return void out.answer(deny(NOT_DECIDED))
    const answer = this.#helpers ? await this.#helpers.gate(said.sessionId, said.b) : NOTHING
    out.answer(answer)
    this.#denied(said.sessionId, said.b, answer)
  }

  /** A call that was denied here won't run: nothing more is heard of it. */
  #denied(sessionId: string, b: Json, answer: Json): void {
    if (obj(answer.hookSpecificOutput).permissionDecision !== "deny" || typeof b.tool_use_id !== "string") return
    this.#callOver(sessionId, b.tool_use_id)
    if (this.#isToolServers(b)) this.#call(sessionId, b, { kind: "ended", callId: b.tool_use_id })
  }

  async #beforeTool(sessionId: string, b: Json, out: HookOut): Promise<void> {
    const limit = (await this.#helpers?.limit(sessionId, b)) ?? null
    if (limit) {
      out.answer(limit)
      return this.#denied(sessionId, b, limit)
    }
    // The gate answers for these on its own address; a yes of another kind has no say there.
    if (isGateTool(b.tool_name) && this.#helpers?.holds(sessionId)) return void out.answer(NOTHING)
    const [, agreed] = await Promise.all([this.#o.changes && this.#beforeEdit(this.#o.changes, sessionId, b), this.#agreed(sessionId, b)])
    // A connection that has gone uses up no let-through.
    out.answer(out.closed ? NOTHING : (agreed && allow(agreed())) || NOTHING)
  }

  // ---- the files piece

  /** Lets the files piece keep the file as it is, before the tool may run. Never fails, and takes `BEFORE_EDIT_MS` at most. */
  async #beforeEdit(changes: EditKeeper, sessionId: string, b: Json): Promise<void> {
    if (typeof b.tool_name !== "string") return
    const callId = typeof b.tool_use_id === "string" ? b.tool_use_id : undefined
    const call = { sessionId, tool: b.tool_name, input: b.tool_input, ...(typeof b.cwd === "string" ? { folder: b.cwd } : {}), ...(callId ? { callId } : {}) }
    if (callId && changes.notEdited) {
      const calls = this.#calls.get(sessionId) ?? new Map<string, string>()
      this.#calls.set(sessionId, calls)
      calls.set(callOf(b), callId)
      if (calls.size > REMEMBERED_MAX) calls.delete(calls.keys().next().value!)
    }
    let cancel = () => {}
    const late = new Promise<"late">((resolve) => {
      cancel = this.#o.timer.after(BEFORE_EDIT_MS, () => resolve("late"))
    })
    try {
      if ((await Promise.race([changes.beforeEdit(call), late])) === "late") this.#o.log({ event: "before_edit_late" })
    } catch (e) {
      this.#o.log({ event: "before_edit_failed", why: errorName(e) })
    } finally {
      cancel()
    }
  }

  #notEdited(sessionId: string, callId: string): void {
    const changes = this.#o.changes
    if (!changes?.notEdited) return
    void (async () => changes.notEdited!({ sessionId, callId }))().catch((e) => this.#o.log({ event: "not_edited_failed", why: errorName(e) }))
  }

  #sessionBegan(news: { sessionId: string; folder?: string; how: "cleared" | "condensed" | "new" | "picked_up" }): void {
    const changes = this.#o.changes
    if (!changes?.sessionBegan) return
    void (async () => changes.sessionBegan!(news))().catch((e) => this.#o.log({ event: "session_began_failed", why: errorName(e) }))
  }

  // ---- what a session is told at its start

  #began(sessionId: string, b: Json, from: StartedIn): Json {
    const how = howBegan(b)
    // Started anew or picked up: what was agreed to for the rest of the session is over (PROTOCOL §6.4). A cleared one goes on from the one before.
    if (how === "new" || how === "picked_up") this.#o.asks.sessionOver(sessionId)
    try {
      const always = this.#helpers?.sessionBegan(sessionId, how) ?? NOTHING
      if (always !== NOTHING) {
        this.#o.log({ event: "agent_note_told", kind: "always" })
        return always
      }
    } catch (e) {
      this.#o.log({ event: "always_failed", why: errorName(e) })
    }
    return this.#noteFor(sessionId, b, from)
  }

  /**
   * The note for a session that begins, is cleared or was condensed (NS-21), else `{}`. Only for one known to be the agent of a terminal
   * the server holds: its berth and its very process. A `claude -p` the agent itself runs has the berth's name in its environment too,
   * but isn't that process. Whatever isn't known counts against it. Answered from memory; nothing of the call goes into it.
   */
  #noteFor(sessionId: string, b: Json, from: StartedIn): Json {
    const note = this.#o.note
    if (!note) return NOTHING
    if (b.source !== "startup" && b.source !== "clear" && b.source !== "compact") return NOTHING
    if (b.agent_id !== undefined || from.terminalId === undefined || from.pid === undefined) return NOTHING
    try {
      const words = note.on() ? this.#noteNow() : null
      if (words === null || !this.#isIn(from)) return NOTHING
      if (this.#o.sessions.get(sessionId)?.summary.sealed || note.notFor?.({ sessionId, terminalId: from.terminalId })) return NOTHING
      this.#o.log({ event: "agent_note_told" })
      return tellAgent("SessionStart", words)
    } catch (e) {
      this.#o.log({ event: "agent_note_failed", why: errorName(e) })
      return NOTHING
    }
  }

  /** The same, and no when it can't be told. */
  #surelyIn(from: StartedIn): from is Required<StartedIn> {
    try {
      return this.#isIn(from)
    } catch {
      return false
    }
  }

  /** Whether the script ran in the very agent of a terminal the server holds. */
  #isIn(from: StartedIn): from is Required<StartedIn> {
    if (from.terminalId === undefined || from.pid === undefined) return false
    const t = this.#o.heldTerminal?.(from.terminalId)
    return t !== undefined && !t.ended && t.agent === "claude_code" && t.pid === from.pid
  }

  // ---- calls to MCP servers

  /** Told after the news for the sessions. Whatever goes wrong with it costs the agent nothing. */
  #call(sessionId: string, b: Json, said: ToolCallSaid, at?: number): void {
    const set = this.#o.callsOut
    if (!set) return
    try {
      set.hearToolCall({ ...this.#news(sessionId, b), ...(at !== undefined ? { at } : {}), ...said })
    } catch (e) {
      this.#o.log({ event: "tool_call_not_told", kind: said.kind, why: errorName(e) })
    }
  }

  /** The hook's own tool is an MCP server's. */
  #isToolServers(b: Json): boolean {
    return typeof b.tool_name === "string" && toolServerCall(b.tool_name) !== undefined
  }

  #callOver(sessionId: string, callId: string): void {
    this.#begun.get(sessionId)?.delete(callId)
    const over = this.#over.get(sessionId) ?? new Set<string>()
    this.#over.set(sessionId, over)
    over.add(callId)
    if (over.size > REMEMBERED_MAX) over.delete(over.values().next().value!)
  }

  /** A turn, or a helper, is over, and with it every call of its own that waited: none of them is asked about any more. */
  #begunOver(sessionId: string, helperId: string | undefined): void {
    const begun = this.#begun.get(sessionId)
    for (const [id, c] of begun ?? []) if (c.helperId === helperId) begun!.delete(id)
  }

  // ---- events that only tell

  #news(sessionId: string, b: Json): { agent: "claude_code"; sessionId: string; at: number; path?: string } {
    const n: { agent: "claude_code"; sessionId: string; at: number; path?: string } = { agent: "claude_code", sessionId, at: this.#o.clock.now() }
    if (typeof b.transcript_path === "string") n.path = b.transcript_path
    return n
  }

  #hear(news: AgentNews): void {
    try {
      this.#o.sessions.hear(news)
    } catch (e) {
      this.#o.log({ event: "hear_failed", why: errorName(e) })
    }
  }

  #after(sessionId: string, event: string, b: Json, from: StartedIn = {}): void {
    const base = this.#news(sessionId, b)
    const helperId = typeof b.agent_id === "string" ? b.agent_id : undefined
    switch (event) {
      case "SessionStart": {
        const how = howBegan(b)
        const n: AgentNews = { ...base, kind: "began", how }
        if (typeof b.model === "string") n.model = b.model
        if (typeof b.cwd === "string") n.folder = b.cwd
        // After a clear the calls in the background go on in the new conversation: told by the process both are in.
        if (this.#surelyIn(from)) Object.assign(n, { pid: from.pid, terminalId: from.terminalId })
        this.#hear(n)
        this.#sessionBegan({ sessionId, how, ...(n.folder !== undefined ? { folder: n.folder } : {}) })
        break
      }
      case "UserPromptSubmit": {
        // Fires for a prompt that only queues too (recorded): a turn begins only if none of its own runs.
        const k = this.#o.sessions.get(sessionId)
        if (!k || !ownTurnRuns(k)) this.#hear({ ...base, kind: "turn_began" })
        break
      }
      case "PreToolUse": {
        const tool = typeof b.tool_name === "string" ? b.tool_name : "tool"
        const input = obj(b.tool_input)
        const n: AgentNews = { ...base, kind: "step", tool, summary: stepSummary(tool, input) }
        if (helperId) n.helperId = helperId
        this.#hear(n)
        if (typeof b.tool_use_id === "string") {
          const begun = this.#begun.get(sessionId) ?? new Map<string, { key: string; asked: boolean; helperId?: string }>()
          this.#begun.set(sessionId, begun)
          // Told twice, or after its end: it is still the one call, asked about or over.
          if (!begun.has(b.tool_use_id) && !this.#over.get(sessionId)?.has(b.tool_use_id)) {
            begun.set(b.tool_use_id, { key: callOf(b), asked: false, ...(helperId ? { helperId } : {}) })
          }
          if (begun.size > REMEMBERED_MAX) begun.delete(begun.keys().next().value!)
          if (this.#isToolServers(b)) this.#call(sessionId, b, { kind: "begins", callId: b.tool_use_id, name: tool, ...(helperId ? { helperId } : {}) })
        }
        break
      }
      case "PostToolUse":
      case "PostToolUseFailure": {
        // A call that ran after its dialog: said yes at the terminal (or the hook's own yes, already settled).
        const key = inputKey(String(b.tool_name ?? ""), obj(b.tool_input), helperId)
        this.#calls.get(sessionId)?.delete(callOf(b))
        // The same call may be made again in one reply, its ask opening once the first has ended: word of the first, late,
        // says nothing about the ask of the second.
        const callId = typeof b.tool_use_id === "string" ? b.tool_use_id : undefined
        if (callId !== undefined) this.#callOver(sessionId, callId)
        if (callId !== undefined && isGateTool(b.tool_name)) {
          const became = obj(b.tool_response).agentId
          if (event === "PostToolUse" && typeof became === "string") this.#helpers?.callBecame(sessionId, callId, became)
          this.#helpers?.callEnded(sessionId, callId)
          this.#outsideOver(callId, event === "PostToolUse" ? "allowed_once" : "refused")
        }
        const open = [...this.#held.values()].filter((h) => h.sessionId === sessionId && h.inputKey === key && (h.state === "hook" || h.state === "left"))
        const ran = open.find((h) => callId !== undefined && h.callId === callId) ?? open.find((h) => callId === undefined || h.callId === undefined)
        if (callId !== undefined && this.#isToolServers(b)) {
          // Allowed where nobody here saw it: from when it ran is the agent's own measure, or isn't said. It is told before the end, for
          // the end alone would leave the wait for the yes in it.
          const ms = b.duration_ms
          if (ran?.callId === callId && typeof ms === "number" && ms >= 0 && base.at - ms >= ran.openedAt) this.#call(sessionId, b, { kind: "yes", callId }, base.at - ms)
          // The hook comes also when the call was only moved to the background: its first text says so, and the set judges it (TS-100).
          const text = event === "PostToolUse" ? firstText(b.tool_response) : undefined
          this.#call(sessionId, b, { kind: "ended", callId, ...(text !== undefined ? { text } : {}) })
        }
        if (event === "PostToolUse" && b.tool_name === "TaskStop") {
          const taskId = obj(b.tool_response).task_id ?? obj(b.tool_input).task_id
          if (typeof taskId === "string" && taskId !== "") this.#call(sessionId, b, { kind: "task_ended", taskId })
        }
        if (ran) {
          ran.callOver = true
          this.#o.asks.settle(ran.askId, "allowed_once", { by: "computer" })
        }
        break
      }
      case "PermissionDenied": {
        const tool = typeof b.tool_name === "string" ? b.tool_name : "tool"
        const action = claudeAction(tool, obj(b.tool_input), typeof b.cwd === "string" ? b.cwd : undefined)
        void this.#o.refused.add(sessionId, { tool, action, reason: typeof b.reason === "string" ? b.reason : "", by: "agent_judgement" })
        this.#calls.get(sessionId)?.delete(callOf(b))
        if (typeof b.tool_use_id === "string") {
          this.#callOver(sessionId, b.tool_use_id)
          this.#helpers?.callEnded(sessionId, b.tool_use_id)
          this.#outsideOver(b.tool_use_id, "refused")
          this.#notEdited(sessionId, b.tool_use_id)
          if (this.#isToolServers(b)) this.#call(sessionId, b, { kind: "ended", callId: b.tool_use_id })
        }
        break
      }
      case "Stop": {
        if (helperId) break
        this.#hear({ ...base, kind: "turn_ended", how: "done", ...whatRuns(b) })
        this.#begunOver(sessionId, undefined)
        const running = backgroundCalls(b.background_tasks)
        if (running) this.#call(sessionId, b, { kind: "tasks", tasks: running })
        this.#turnClosed(sessionId, "gone")
        break
      }
      case "StopFailure": {
        // A helper's own turn ended so: the main one goes on.
        if (helperId) {
          this.#helperStopped(base, sessionId, helperId, "gone")
          break
        }
        this.#hear({ ...base, kind: "turn_ended", how: "failed" })
        this.#begunOver(sessionId, undefined)
        this.#turnClosed(sessionId, "gone")
        break
      }
      case "Interrupt": {
        if (helperId) {
          this.#helperStopped(base, sessionId, helperId, "refused")
          break
        }
        const by = ({ user: "person", session: "other_session", system: "agent_software" } as const)[String(b.source) as "user"]
        const n: AgentNews = { ...base, kind: "turn_ended", how: "stopped" }
        if (by) n.by = by
        this.#hear(n)
        this.#begunOver(sessionId, undefined)
        this.#turnClosed(sessionId, "refused")
        break
      }
      case "SubagentStop": {
        if (helperId) this.#helperStopped({ ...base, ...whatRuns(b) }, sessionId, helperId, "gone")
        break
      }
      case "SessionEnd": {
        this.#hear({ ...base, kind: "left" })
        this.#o.asks.goneFor(sessionId)
        if (b.reason === "clear") this.#o.asks.sessionCleared(sessionId)
        else this.#o.asks.sessionOver(sessionId)
        this.#helpers?.sessionLeft(sessionId)
        this.#hooked.delete(sessionId)
        this.#calls.delete(sessionId)
        this.#begun.delete(sessionId)
        this.#over.delete(sessionId)
        break
      }
    }
  }

  #helperStopped(base: Omit<Extract<AgentNews, { kind: "helper_ended" }>, "helperId" | "kind">, sessionId: string, helperId: string, outcome: "gone" | "refused"): void {
    this.#hear({ ...base, kind: "helper_ended", helperId })
    this.#begunOver(sessionId, helperId)
    this.#leftOver(sessionId, helperId, outcome)
    this.#outsideTurnOver(sessionId, helperId, outcome)
  }

  /** The turn ended: a dialog left on the screen that nobody answered by hook was answered there, or went with the turn. */
  #turnClosed(sessionId: string, outcome: "gone" | "refused"): void {
    this.#leftOver(sessionId, undefined, outcome)
    this.#outsideTurnOver(sessionId, undefined, outcome)
  }

  #leftOver(sessionId: string, helperId: string | undefined, outcome: "gone" | "refused"): void {
    for (const h of [...this.#held.values()]) {
      if (h.sessionId === sessionId && h.state === "left" && h.helperId === helperId) this.#o.asks.settle(h.askId, outcome, { by: "computer" })
    }
  }

  // ---- work outside, asked for at the gate (TS-126)

  #askOutside(call: HeldCall, d: Outside, label: string): void {
    const now = this.#o.clock.now()
    const id = newId("ask")
    const f: AskFrame = { id, sessionId: call.sessionId, openedAt: now, announceAt: this.#o.soundsAt?.(call.sessionId, now) ?? now, silence: { then: "waits" } }
    if (call.askedBy !== undefined) f.helper = { id: call.askedBy, purpose: helperPurpose(this.#o.sessions.get(call.sessionId), call.askedBy, undefined) }
    const ask = outsideAsk(f, d)
    this.#outside.set(call.callId, { askId: id, sessionId: call.sessionId, ...(call.askedBy !== undefined ? { helperId: call.askedBy } : {}) })
    this.#o.asks.add({
      ask, agent: "claude_code", source: "gate", callId: call.callId,
      match: { tool: call.tool, inputKey: inputKey(call.tool, call.input, call.askedBy), words: label },
      deliver: (reply) => this.#o.pressOutside(ask, label, reply),
      ended: (settled) => {
        this.#outside.delete(call.callId)
        if (settled.outcome !== "allowed_once") this.#helpers?.callEnded(call.sessionId, call.callId)
      },
    })
  }

  /** What became of the call is seen: it was answered at the terminal, unless a device settled it already. */
  #outsideOver(callId: string, outcome: "allowed_once" | "refused"): void {
    const o = this.#outside.get(callId)
    if (o) this.#o.asks.settle(o.askId, outcome, { by: "computer" })
  }

  #outsideTurnOver(sessionId: string, helperId: string | undefined, outcome: "gone" | "refused"): void {
    for (const [callId, o] of [...this.#outside]) {
      if (o.sessionId !== sessionId || o.helperId !== helperId) continue
      this.#helpers?.callEnded(sessionId, callId)
      this.#o.asks.settle(o.askId, outcome, { by: "computer" })
    }
  }

  // ---- allowed without asking only for what the person agreed to beforehand (VS-1)

  /** Why the person already agreed to this call, or null. The words are asked for only when they are used: that uses up a let-through. */
  async #agreed(sessionId: string, b: Json): Promise<(() => string) | null> {
    const tool = typeof b.tool_name === "string" ? b.tool_name : ""
    if (!tool) return null
    const input = obj(b.tool_input)
    const cwd = typeof b.cwd === "string" ? b.cwd : undefined
    const action = claudeAction(tool, input, cwd)
    const key = callKey(tool, action)
    if (this.#o.refused.isLetThrough(sessionId, key)) return () => (this.#o.refused.useLetThrough(sessionId, key), LET_THROUGH)
    if (tool === "Read" && action.kind === "read" && this.#o.attached(sessionId, action.path)) return () => ATTACHED
    if (this.#o.asks.looksAllowedIn(sessionId).length > 0) {
      const place = await this.#looksInto(sessionId, tool, input, cwd)
      // Asked again: the yes may have ended while the folders were looked at.
      const folder = place && this.#o.asks.looksAllowedIn(sessionId).find((f) => within(place.within, f))
      if (folder) return () => lookedInto(folder)
    }
    return null
  }

  /**
   * The folder a yes to this look-up would be for (LISTS 4, PROTOCOL §6.4): that of a file, or the one that is listed or searched. Null: it doesn't
   * only look, something closed lies there, or it isn't known.
   */
  async #looksInto(sessionId: string, tool: string, input: Json, cwd: string | undefined): Promise<LookPlace | null> {
    const { folders } = this.#o
    const paths = LOOKING_TOOLS.has(tool) ? lookedAt(tool, input, cwd) : null
    if (!folders || !paths) return null
    let cancel = () => {}
    const late = new Promise<null>((resolve) => {
      cancel = this.#o.timer.after(MAY_LOOK_MS, () => resolve(null))
    })
    const reads = tool !== "Glob"
    try {
      const all = Promise.all(paths.map((path) => folders.looksInto(sessionId, { path, reads, ...(cwd !== undefined ? { folder: cwd } : {}) })))
      return await Promise.race([all.then(widest), late])
    } catch (e) {
      this.#o.log({ event: "look_not_judged", why: errorName(e) })
      return null
    } finally {
      cancel()
    }
  }

  /**
   * A device refused this call. A yes at the terminal may have been first all the same, and then the copy must stay: a moment is
   * waited for word that it ran. A no at the terminal itself is left to the files piece, which reads it in the conversation: a copy kept
   * too long does no harm, one gone too soon can't be made again.
   */
  #notRun(sessionId: string, call: string): void {
    const callId = this.#calls.get(sessionId)?.get(call)
    if (callId === undefined) return
    this.#o.timer.after(YES_SHOWS_WITHIN_MS, () => {
      const calls = this.#calls.get(sessionId)
      if (calls?.get(call) !== callId) return
      calls.delete(call)
      this.#notEdited(sessionId, callId)
    })
  }

  // ---- PermissionRequest

  /** Which call is asked about: the one begun with the same words and not asked about yet; undefined when there are several. */
  #askedCall(sessionId: string, b: Json): string | undefined {
    const key = callOf(b)
    const same = [...(this.#begun.get(sessionId) ?? [])].filter(([, c]) => c.key === key && !c.asked)
    if (same.length !== 1) return undefined
    same[0]![1].asked = true
    return same[0]![0]
  }

  async #permission(sessionId: string, b: Json, out: HookOut): Promise<void> {
    const tool = typeof b.tool_name === "string" ? b.tool_name : ""
    // The gate's own question: no permission hook of Nebrio's ever answers it. Its ask on the devices is there already.
    if (!tool || this.#helpers?.isOutside(sessionId, b)) return void out.answer(NOTHING)
    const input = obj(b.tool_input)
    const helperId = typeof b.agent_id === "string" ? b.agent_id : undefined
    // Told by two hooks, it is one question: whichever is answered, both are.
    const twice = [...this.#held.values()].find((h) => h.state === "hook" && h.sessionId === sessionId && h.inputKey === inputKey(tool, input, helperId))
    const opening = JSON.stringify([sessionId, inputKey(tool, input, helperId)])
    const first = twice ?? this.#opening.get(opening)
    if (first) return first.join(out)
    const outs = new Hooks(out)
    this.#opening.set(opening, outs)
    try {
      await this.#ask(sessionId, b, tool, outs)
    } finally {
      this.#opening.delete(opening)
    }
  }

  async #ask(sessionId: string, b: Json, tool: string, outs: Hooks): Promise<void> {
    const input = obj(b.tool_input)
    const cwd = typeof b.cwd === "string" ? b.cwd : undefined
    const helperId = typeof b.agent_id === "string" ? b.agent_id : undefined
    // An agent's asks open one after the other: with a new one, the dialog of an older one that was let go has been answered there.
    for (const h of [...this.#held.values()]) {
      if (h.sessionId === sessionId && h.state === "left" && h.helperId === helperId) this.#o.asks.settle(h.askId, "gone", { by: "computer" })
    }
    const callId = this.#askedCall(sessionId, b)
    const [agreed, looks] = await Promise.all([this.#agreed(sessionId, b), this.#looksInto(sessionId, tool, input, cwd)])
    if (outs.closed) return
    if (agreed) {
      agreed()
      this.#o.log({ event: "ask_allowed_beforehand" })
      return void outs.answer({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } })
    }
    const now = this.#o.clock.now()
    const known = this.#o.sessions.get(sessionId)
    const f: AskFrame = {
      id: newId("ask"),
      sessionId,
      openedAt: now,
      announceAt: this.#o.soundsAt?.(sessionId, now) ?? now,
      silence: { then: "waits" },
    }
    if (helperId) f.helper = { id: helperId, purpose: helperPurpose(known, helperId, b.agent_type) }
    let ask: Ask
    let words: string | undefined
    if (tool === "AskUserQuestion" && claudeQuestions(input)) {
      ask = aboutQuestions(f, claudeQuestions(input)!, { kind: "question", tool, input })
    } else if (tool === "ExitPlanMode") {
      const plan = typeof input.plan === "string" && input.plan.trim() ? input.plan : await (this.#o.readPlan ?? readPlanFile)(typeof b.transcript_path === "string" ? b.transcript_path : undefined)
      if (outs.closed) return
      ask = aboutPlan(f, plan)
    } else {
      const action = claudeAction(tool, input, cwd)
      ask = aboutTool(f, tool, action, { ruleOffers: claudeRuleOffers(tool, input, b.permission_suggestions), why: claudeWhy(b.permission_suggestions, cwd, this.#o.addedFolders?.(sessionId) ?? []), ...(looks && !looks.tooWide && this.#o.asks.looksAllowedIn(sessionId).length < LOOKS_IN_MAX ? { looksIn: looks.within } : {}), digestOf: { kind: "tool", tool, input, folder: cwd ?? null } })
      words = action.kind === "run" ? action.command : action.kind === "fetch" ? action.url : "path" in action ? action.path : undefined
    }
    const held: Held = { askId: ask.id, sessionId, openedAt: now, inputKey: inputKey(tool, input, helperId), tool, state: "hook", join: (o) => outs.join(o), notRun: () => this.#notRun(sessionId, callOf(b)) }
    if (helperId) held.helperId = helperId
    if (callId !== undefined) held.callId = callId
    this.#held.set(ask.id, held)
    const asks = this.#o.asks

    outs.onClose(() => {
      if (held.state !== "hook") return
      // Closed with no answer from here: a no or Esc at the terminal, unless a yes shows up within a moment or the question still stands there.
      this.#o.timer.after(YES_SHOWS_WITHIN_MS, () => this.#hookWent(held))
    })

    const ofToolServer = callId !== undefined && this.#isToolServers(b)
    if (ofToolServer) this.#call(sessionId, b, { kind: "waits", callId })
    asks.add({
      ask,
      agent: "claude_code",
      source: "hook",
      ...(callId !== undefined ? { callId } : {}),
      match: { tool, inputKey: held.inputKey, ...(helperId ? { helperId } : {}), ...(words !== undefined ? { words: onOneLine(words) } : {}) },
      deliver: async (reply) => {
        if (held.state === "hook") {
          if (outs.closed) return { ok: false, why: "already" }
          held.state = "answered"
          if (!outs.answer(hookAnswerFor(ask, input, reply))) return { ok: false, why: "already" }
          if (reply.kind === "refuse") held.notRun()
          return { ok: true }
        }
        if (held.state === "left") return this.#o.pressAnswer(ask, reply)
        return { ok: false, why: "already" }
      },
      ended: (settled) => {
        if (ofToolServer && !held.callOver) {
          // `gone` says nothing of the call: its turn's end, or its own, does.
          if (settled.outcome.startsWith("allowed")) this.#call(sessionId, b, { kind: "yes", callId })
          else if (settled.outcome.startsWith("refused")) this.#call(sessionId, b, { kind: "ended", callId })
        }
        this.#held.delete(ask.id)
        // Settled elsewhere while the hook still waits (a yes at the terminal): let it go with no opinion.
        if (held.state === "hook") {
          held.state = "answered"
          outs.answer(NOTHING)
        }
      },
    })
    if (outs.closed && held.state === "hook") this.#o.timer.after(0, () => this.#hookWent(held))
  }
}

/** The agent says of itself that a dialog waits, in a terminal nobody here can look into. */
function waitsUnseen(k: Known): boolean {
  const { state } = k.summary
  return "kind" in state && state.kind === "asks_you" && state.by === "menu"
}

/** Of the places one call looks at, the one that holds all the others; null when none does, or one of them isn't known. */
function widest(places: (LookPlace | null)[]): LookPlace | null {
  const known = places.filter((p) => typeof p?.within === "string") as LookPlace[]
  if (known.length !== places.length) return null
  return known.find((p) => known.every((other) => within(other.within, p.within))) ?? null
}

/** One question asked by several hooks: one answer for all of them. */
class Hooks implements HookOut {
  readonly #outs: HookOut[]
  readonly #closers: (() => void)[] = []

  constructor(first: HookOut) {
    this.#outs = [first]
  }
  join(out: HookOut): void {
    this.#outs.push(out)
    for (const fn of this.#closers) out.onClose(() => this.closed && fn())
  }
  answer(json: Json): boolean {
    return this.#outs.map((o) => o.answer(json)).includes(true)
  }
  get closed(): boolean {
    return this.#outs.every((o) => o.closed)
  }
  onClose(fn: () => void): void {
    this.#closers.push(fn)
    for (const o of this.#outs) o.onClose(() => this.closed && fn())
  }
}

/** A hook's call, when it says which session and which event it is about. */
function whose(body: unknown): { b: Json; sessionId: string; event: string } | null {
  const b = obj(body)
  const { session_id: sessionId, hook_event_name: event } = b
  return typeof sessionId === "string" && sessionId !== "" && sessionId.length <= ID_MAX && typeof event === "string" ? { b, sessionId, event } : null
}

function howBegan(b: Json): "cleared" | "condensed" | "new" | "picked_up" {
  return ({ startup: "new", resume: "picked_up", clear: "cleared", compact: "condensed" } as const)[String(b.source) as "startup"] ?? "new"
}

/** The list a stop brings, for the sessions; nothing at all where there is none. */
function whatRuns(b: Json): { tasks?: ListedTask[] } {
  const tasks = listedTasks(b.background_tasks)
  return tasks ? { tasks } : {}
}

function inputKey(tool: string, input: Json, helperId: string | undefined): string {
  return canonical({ tool, input, helperId: helperId ?? null })
}

/** One call, told by its words (as `inputKey`), short enough to keep many. */
function callOf(b: Json): string {
  return sha256(inputKey(String(b.tool_name ?? ""), obj(b.tool_input), typeof b.agent_id === "string" ? b.agent_id : undefined))
}

function stepSummary(tool: string, input: Json): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined)
  return s("description") ?? s("command") ?? s("file_path") ?? s("url") ?? s("pattern") ?? s("query") ?? tool
}

function helperPurpose(known: Known | undefined, helperId: string, agentType: unknown): ShortText {
  const h = known?.activity?.helpers.find((x) => x.helperId === helperId)
  if (h) return h.purpose
  return short(typeof agentType === "string" && agentType ? `A sub-agent (${agentType})` : "A sub-agent", SHORT_PURPOSE)
}
