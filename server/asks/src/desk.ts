/**
 * Asks and typing, put together: `createDesk` gives what the other parts call (`Desk`), the request handlers for the live core, the hooks'
 * address, and `stillShows` for the given typist.
 */
import type http from "node:http"
import type { Ask, Feature, QueuedMessage, Refusal, RequestOf } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/core.ts"
import type { NewsEvent } from "../../live/src/events.ts"
import type { TerminalsServer, Typist } from "../../terminals/src/index.ts"
import { AskBook, type OpenAsksStore } from "./asks.ts"
import { ChatAsks, withAsks, type StillOpen } from "./chat-asks.ts"
import { fromCodex } from "./codex.ts"
import { ClaudeHooks, type AgentNote, type EditKeeper } from "./hooks/claude.ts"
import { hookHttpHandler, startHookListener } from "./hooks/endpoint.ts"
import type { HooksAt } from "./hooks/settings.ts"
import { Messages, type KeptStore, type TakenStore, type TimesSaid, type Uploads, type WhereWords } from "./messages.ts"
import { HOOK_KEY_CHARS, KEYS_STILL_MS } from "./numbers.ts"
import type { AgentAsk, AgentReply, Codex, Desk, Folders, RuleFiles, Sessions, Terminals, Turned } from "./ports.ts"
import { RefusedCalls, type RefusedStore } from "./refused.ts"
import { MANAGED_FOLDER, rulesInForce } from "./rules.ts"
import { Screens, type Trackers } from "./screen.ts"
import { stopSession } from "./stop.ts"
import { stopToolCall } from "./tool-call-stop.ts"
import type { ToolCallSet } from "./tool-calls.ts"
import { Intents, sessionTypist } from "./typing.ts"
import { newKey, systemClock, systemTimer, type Clock, type Log, type Timer } from "./util.ts"

export interface DeskOptions {
  sessions: Sessions
  /** Storage's stores: `kept`, `refusedCalls`, `remembered`, `waiting`. */
  stores: { kept: KeptStore; refusedCalls: RefusedStore; remembered: TakenStore; waiting: OpenAsksStore }
  /** News for every device: the live core's `tell`. */
  tell(news: NewsEvent): void
  /** A device's message goes to the agent now, with these words: before anything is typed. */
  going?(message: QueuedMessage, deviceId: string): unknown
  /** Where words given to the agent at `since` or later stand in its own file. Without it a stop is taken to have emptied the agent's queue. */
  whereWords?: WhereWords
  /** How often a session has these words of the person's. Without it nothing can be told of a message a server ended over. */
  timesSaid?: TimesSaid
  /** This computer's name, as the person gave it. */
  computerName(): string
  /** A device's own name (for `heldBy` and settlements). */
  deviceName(deviceId: string): string
  /** The settings files whose rules hold for a session on the list (`session.rules`). */
  ruleFiles(sessionId: string): RuleFiles
  /** Where an organisation's settings for Claude Code lie. Default: `MANAGED_FOLDER`. */
  managedFolder?: string
  /** The held terminals: what they show, and their trackers. */
  terminals?: Terminals & Trackers & Partial<Pick<TerminalsServer, "keysAt">>
  /** The given typist, or how to make it with this part's `stillShows`. */
  typist?: Typist | ((stillShows: (terminalId: string) => boolean) => Typist)
  codex?: Codex
  uploads?: Uploads
  fileExists?(path: string): Promise<boolean>
  processRuns?(pid: number): boolean
  pickUp?(sessionId: string): Promise<{ ok: true } | { ok: false; refused: Refusal }>
  copy?(sessionId: string, deviceId: string): Promise<{ ok: true; sessionId: string } | { ok: false; refused: Refusal }>
  hooks?: {
    /** What a hook proves itself with. The same after a restart, or the sessions already running could no longer speak to us. Left out, one is made. */
    key?: string
    /** Off: `claudeSettings()` is null. */
    enabled?(): boolean
    claudeVersion?(): string | undefined
    /** Where hooks are sent when the host serves them itself (else `listenHooks`): the address up to `HOOK_PATH`. */
    url?(): string | null
    checkUid?: boolean
    /** Folders already added to a Claude Code session besides its working folder, when known (for an ask's reason). */
    addedFolders?(sessionId: string): readonly string[] | undefined
    /**
     * The command Claude Code runs at a session's start: it posts what it is given to the hooks' address and prints the answer. It finds address and
     * key itself, since a command line is seen by others. Absent or null: nothing is asked then.
     */
    startCommand?(): string | null
  }
  /** What a session changed: asked before a file tool runs. */
  changes?: EditKeeper
  /** The agent note: its words, its switch, and for whom it isn't. */
  agentNote?: AgentNote
  /** `agentsNoInternet` now, from memory. */
  agentsNoInternet?(): boolean
  /** Where a look-up leads. Absent: a yes to looking is never offered. */
  folders?: Folders
  /** Helpers that become isolated sessions, and the installed program by its whole path. Absent: there is no "always". */
  turned?: { port: Turned; program(): string; /** Of a server whose state folder isn't the usual one: its commands are told. */ state?: string | undefined }
  /**
   * The calls to MCP servers that run: told what the hooks say of them, and asked when one is to be stopped. Without it `session.tool_call.stop`
   * isn't served.
   */
  callsOut?: ToolCallSet
  clock?: Clock
  timer?: Timer
  /** The owner's log: typed fields only. */
  log?: Log
}

export interface DeskServer {
  readonly desk: Desk
  /** For `core.serve`. */
  readonly handlers: Handlers
  /** For `core.offer(...features)`: what this part does for them. The core announces `scheduled_messages` once the schedules are there too. */
  readonly features: Feature[]
  /** The agent note can be told: there are words for it, and a command that asks at a session's start. */
  readonly tellsNote: boolean
  /**
   * What the chat can't read in the agent's files: hand `settledBy` to the conversations, and serve `withAsks(handlers)` in place of their chat
   * handlers.
   */
  readonly chat: StillOpen & Pick<ChatAsks, "settledBy"> & { withAsks<H extends Pick<Handlers, "chat.follow" | "chat.page" | "chat.unfollow">>(handlers: H): H }
  /** For the given typist (`createTypist(terminals, { stillShows })`) when it is made elsewhere. */
  stillShows(terminalId: string): boolean
  /** Serves the hooks' path on the host's own loopback listener; false for other paths. */
  readonly hookHttp: (req: http.IncomingMessage, res: http.ServerResponse) => boolean
  /** Starts a loopback listener for the hooks (the port is a setting). The key belongs into files of the owner's alone. */
  listenHooks(o: { port: number; host?: "127.0.0.1" | "::1" }): Promise<{ port: number } & HooksAt>
  /** Told when an ask should be announced (still open at its `announceAt`). */
  onAnnounce(fn: (ask: Ask) => void): () => void
  /** Waits until sending is quiet. */
  idle(): Promise<void>
  /** Lets go of everything: timers, listeners. */
  stop(): Promise<void>
}

export function createDesk(o: DeskOptions): DeskServer {
  const clock = o.clock ?? systemClock
  const timer = o.timer ?? systemTimer
  const log: Log = o.log ?? (() => {})
  const sessions = o.sessions
  const intents = new Intents(sessions)
  const rawTypist = typeof o.typist === "function" ? o.typist(intents.stillShows) : o.typist
  const typist = rawTypist ? sessionTypist(rawTypist, intents) : undefined
  const drives = (sid: string) => o.codex?.drives(sid) ?? false

  const chatAsks = new ChatAsks()
  const asks = new AskBook({ store: o.stores.waiting, sessions, clock, timer, tell: o.tell, log, chat: chatAsks, computerName: o.computerName })
  let messages!: Messages
  const refused = new RefusedCalls({ store: o.stores.refusedCalls, sessions, clock, log, sayToAgent: (sid, words) => messages.say(sid, words) })
  const key = o.hooks?.key ?? newKey(HOOK_KEY_CHARS)
  let listener: { port: number; url: string; close(): Promise<void> } | undefined
  let screens!: Screens
  const soundsAt = (sessionId: string, at: number): number => {
    const id = sessions.get(sessionId)?.terminalId
    const keysAt = id === undefined ? undefined : o.terminals?.keysAt?.(id)
    // A clock that was set back says nothing.
    return keysAt === undefined || keysAt > clock.now() ? at : Math.max(at, keysAt + KEYS_STILL_MS)
  }
  const hooks = new ClaudeHooks({
    sessions, asks, refused, clock, timer, log, soundsAt,
    at: () => {
      if (o.hooks?.enabled && !o.hooks.enabled()) return null
      const url = o.hooks?.url?.() ?? listener?.url ?? null
      return url === null ? null : { url, key }
    },
    ...(o.hooks?.claudeVersion ? { claudeVersion: o.hooks.claudeVersion } : {}),
    attached: (sid, path) => messages.attached(sid, path),
    stands: (askId) => screens.stands(askId),
    pressAnswer: (ask, reply) => screens.pressAnswer(ask, reply),
    pressOutside: (ask, label, reply) => screens.pressOutside(ask, label, reply),
    ...(o.hooks?.addedFolders ? { addedFolders: o.hooks.addedFolders } : {}),
    ...(o.hooks?.startCommand ? { startCommand: o.hooks.startCommand } : {}),
    ...(o.changes ? { changes: o.changes } : {}),
    ...(o.agentNote ? { note: o.agentNote } : {}),
    ...(o.agentsNoInternet ? { noInternet: o.agentsNoInternet } : {}),
    ...(o.folders ? { folders: o.folders } : {}),
    ...(o.turned ? { turned: o.turned } : {}),
    ...(o.callsOut ? { callsOut: o.callsOut } : {}),
    heldTerminal: (id) => o.terminals?.list().find((t) => t.terminalId === id),
  })
  screens = new Screens({ sessions, ...(o.terminals ? { terminals: o.terminals, trackers: o.terminals } : {}), ...(typist ? { typist } : {}), asks, hooks, drives, say: (sid, words) => messages.say(sid, words, true), clock, timer, log, soundsAt })
  messages = new Messages({
    sessions, asks, kept: o.stores.kept, taken: o.stores.remembered,
    ...(typist ? { typist } : {}),
    ...(o.codex ? { codex: o.codex } : {}),
    ...(o.uploads ? { uploads: o.uploads } : {}),
    ...(o.fileExists ? { fileExists: o.fileExists } : {}),
    ...(o.processRuns ? { processRuns: o.processRuns } : {}),
    ...(o.pickUp ? { pickUp: o.pickUp } : {}),
    ...(o.copy ? { copy: o.copy } : {}),
    ...(o.terminals ? { terminals: o.terminals } : {}),
    ...(o.going ? { going: o.going } : {}),
    ...(o.whereWords ? { whereWords: o.whereWords } : {}),
    ...(o.timesSaid ? { timesSaid: o.timesSaid } : {}),
    heardAt: (sid) => hooks.heardAt(sid),
    tell: o.tell, deviceName: o.deviceName, clock, timer, log,
  })

  // A session whose terminal changes: its screen is looked at again; its refused calls are shown.
  const seen = new Set<string>()
  const cautions = new Map<string, unknown>()
  const unsub = sessions.onChange((sid, k) => {
    if (!k) {
      seen.delete(sid)
      cautions.delete(sid)
      asks.sessionOver(sid)
      return
    }
    hooks.takeUp(k)
    if (k.terminalId) screens.look(k.terminalId)
    else if (k.pid === undefined) hooks.programWent(sid)
    // A helper may ask before anything is known of it but its kind: once its task is, the ask says whose it is.
    for (const { ask } of asks.of(sid)) {
      const purpose = ask.helper && k.activity?.helpers.find((h) => h.helperId === ask.helper!.id)?.purpose
      if (purpose && purpose.text !== ask.helper!.purpose.text) asks.update(ask.id, (a) => void (a.helper!.purpose = purpose))
    }
    asks.takeOver(sid)
    // Another caution is another agreement: a yes to looking was given under the old one (PROTOCOL §6.4).
    if (cautions.has(sid) && cautions.get(sid) !== k.summary.caution) asks.lookupsEnd(sid)
    cautions.set(sid, k.summary.caution)
    // Codex tells of no end: what its program held in memory went when nobody drives it any more.
    if (k.summary.agent === "codex" && !drives(sid)) asks.sessionOver(sid)
    // Refused calls are kept on disk; the count is told once for each session seen (after a restart too).
    if (!seen.has(sid)) {
      seen.add(sid)
      refused.publish(sid)
    }
  })
  for (const k of sessions.list()) {
    hooks.takeUp(k)
    if (k.terminalId) screens.look(k.terminalId)
    seen.add(k.id)
    cautions.set(k.id, k.summary.caution)
    refused.publish(k.id)
  }

  const who = (deviceId: string) => ({ deviceId, deviceName: o.deviceName(deviceId) })

  const desk: Desk = {
    claudeSettings: () => hooks.settings(),
    agentAsked: (ask: AgentAsk, answer: (reply: AgentReply) => void) =>
      fromCodex({ asks, refused, sessions, clock, log, soundsAt }, ask, answer),
    flush: (sessionId: string) => {
      void messages.flush(sessionId)
    },
    follow: (from: string, to: string) => {
      refused.follow(from, to)
      void messages.follow(from, to)
    },
  }

  const handlers: Handlers = {
    "message.send": (req, ctx) => messages.send(req, ctx),
    "queue.hold": (req, ctx) => messages.hold(req, ctx),
    "queue.change": (req, ctx) => messages.change(req, ctx),
    "queue.remove": (req, ctx) => messages.remove(req, ctx),
    "queue.release": (req) => messages.release(req),
    "ask.answer": (req, ctx) => asks.answer(req, who(ctx.deviceId)),
    "ask.allow_many": (req, ctx) => asks.allowMany(req, who(ctx.deviceId)),
    "menu.choose": (req, ctx) => screens.choose(req, who(ctx.deviceId)),
    "session.stop": (req: RequestOf<"session.stop">, ctx) => stopSession({ sessions, asks, messages, ...(typist ? { typist } : {}), ...(o.codex ? { codex: o.codex } : {}), clock, timer, log }, req, who(ctx.deviceId)),
    "session.rules": (req) => rulesInForce({ sessions, clock, log, files: o.ruleFiles, managedFolder: o.managedFolder ?? MANAGED_FOLDER, agreed: (sid) => asks.rulesOf(sid), looksAllowedIn: (sid) => asks.looksAllowedIn(sid) }, req),
    "refused.list": (req) => refused.list(req),
    "refused.dismiss": (req) => refused.dismiss(req),
    "refused.let_through": (req) => refused.letThrough(req),
  }
  if (o.callsOut) {
    const parts = { sessions, asks, messages, calls: o.callsOut, clock, log, lost: new Set<string>() }
    handlers["session.tool_call.stop"] = (req) => stopToolCall(parts, req)
  }

  const hookHttp = hookHttpHandler(hooks, { key, log, ...(o.hooks?.checkUid !== undefined ? { checkUid: o.hooks.checkUid } : {}) })

  return {
    desk,
    handlers,
    features: ["edit_queued", "refused_calls", "scheduled_messages"],
    get tellsNote() {
      return hooks.tellsNote
    },
    chat: { settledBy: chatAsks.settledBy, stillOpen: chatAsks.stillOpen, onChange: chatAsks.onChange, withAsks: (h) => withAsks(h, chatAsks) },
    stillShows: intents.stillShows,
    hookHttp,
    async listenHooks(l) {
      if (listener) await listener.close()
      listener = await startHookListener(hookHttp, l)
      return { port: listener.port, url: listener.url, key }
    },
    onAnnounce: (fn) => asks.onAnnounce(fn),
    idle: () => messages.idle(),
    async stop() {
      // First, while everything a message in mid-typing needs still works.
      await messages.stop()
      unsub()
      screens.stop()
      asks.stop()
      if (listener) await listener.close()
      listener = undefined
    },
  }
}
