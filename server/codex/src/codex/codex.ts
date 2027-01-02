/**
 * Codex sessions driven through Codex's own app-server. Starting, picking up and copying threads,
 * sending (also while a turn runs), stopping, model, effort, caution and name, letting go; what Codex says happens, as
 * `AgentNews` for the watcher; Codex's asks handed to `Desk.agentAsked` and the answers passed back as Codex wants them.
 *
 * Codex's sandbox and approvals are the person's protection: nothing here widens them beyond the caution chosen, what
 * Codex says it took is checked, and anything not understood is refused. Nothing Codex sends is logged.
 */
import fs from "node:fs"
import path from "node:path"
import type { Caution } from "../../../codec/src/index.ts"
import {
  ITEMS_REMEMBERED, LET_GO_MS, QUIET_LOOKS, QUIET_LOOK_LEAST_MS, QUIET_LOOK_MS, QUIET_MS, REQUEST_MS, SECOND, SMALL_REQUEST_MS, START_MS, STOP_MS, TELLS_TOOL_CALLS, TOOL_SERVER_PAGES, TURNS_ASKED, TURNS_REMEMBERED,
} from "../numbers.ts"
import type { AccountsPort, AgentNews, Codex, CodexBegin, CodexOutcome, Desk, HelperEnd, HelperNews, SessionsHear, TerminalStarter, TextEditors, ToolCallNews } from "../ports.ts"
import { quietly } from "../small.ts"
import { toCodex, widerThanChosen, type CodexCaution } from "./caution.ts"
import { Word } from "./last-word.ts"
import { reachRefusal, type CodexBox, type CodexReach } from "./box.ts"
import { Helpers, type HelperSeen } from "./helpers.ts"
import { NotReady, WORDS, type WayToCodex, type WhatWentWrong, type Connected, type LinkOptions } from "./link.ts"
import { toolServerOf, type ToolServerTold } from "./tool-server.ts"
import { OpenAsks } from "./open-asks.ts"
import { isObject, RpcError, type Notification, type ServerRequest } from "./rpc.ts"
import type { CodexProgram } from "./run.ts"
import { AccountGone, Servers, type Place } from "./servers.ts"
import { Calls } from "./tool-calls.ts"
import { CANT_SEE, helperEnd, helpersOf, howEnded, isLimit, saysNoReviewer, saysNoRollout, saysNoThread, saysNoTurn, stepOf } from "./words.ts"
import { FoldersSettings, codexHomeOf } from "../setup/files.ts"

export interface CodexOptions extends LinkOptions {
  /** The person's home folder, where the usual Codex folder is. Absent: this account's own. */
  home?: string
  /** Who watches the sessions: told all that Codex says happens, and which helpers and calls to MCP servers run, which it alone counts. */
  sessions?: SessionsHear
  /** Whether those calls are told; absent: `TELLS_TOOL_CALLS`. */
  tellsToolCalls?: boolean
  /** Codex's asks are handed in here. */
  desk: Desk
  /** The readers of settings texts, for what Codex's own file says of trust and MCP servers. */
  texts: Pick<TextEditors, "toml">
  /** To show a session in a terminal the server holds. Absent: `showInTerminal` can't be honoured. */
  terminals?: TerminalStarter
  clock?: { now(): number }
  /** Join the threads others started on the shared server (Codex's terminal, an editor), to see and drive them. */
  joinOthers?: boolean
  /** A thread joined this way and quiet this long is let go (it is joined again when it next changes). */
  idleLetGoMs?: number
  /** How long after joining again an ask must come back before it counts as gone. */
  resendGraceMs?: number
  /** How long `stop` waits for Codex to say the turn ended. */
  stopWaitMs?: number
  /** Whether this server runs with full rights over the computer (as root): then `skip_asking` is refused (VS-8). */
  isRoot?: () => boolean
  /** Codex's folder, for what its settings say of trust. Absent: `CODEX_HOME` of the program or this server, else `~/.codex`. */
  codexHome?: string
  /** The look before Codex reads a folder's settings: whether they would send its sign-in elsewhere, in words for a person. `home`: the folder of
   *  the account, left out for the usual one. Absent: nobody looks. */
  look?: (r: { folder: string; home?: string }) => Promise<string | undefined>
  /** Codex's own box, for isolated sessions. Absent: Codex can't be started isolated here. */
  box?: Pick<CodexBox, "session">
}

/** A start, with whose account it runs and whether it is isolated. */
export type StartOrder = CodexBegin & {
  /** The account to run with. A new session: absent, the one in use at this moment. One picked up or copied stays with its own: name the one in
   *  its record. Going on with another is `proceedWith`. */
  accountId?: string
  /** In a container, signed in from the closed box and with none of the accounts. */
  isolated?: {
    /** As the contract words it: `internet_only`, `home_network`, or what is held to less, which is refused. */
    reach: string
    /** The name under which its container was made ready, and by which its volume is found again when it is picked up. */
    session: string
  }
}

/** Why `start` refused, with plain words for a person. */
export class CodexRefused extends Error {
  /** `account_gone`: the account was removed; `not_shut`: Codex can't be held to so little; `cannot`: isolated sessions can't run now;
   *  `hand_over`: this Codex can't go on from another account's conversation, so it is to be handed over. */
  readonly why: "account_gone" | "cannot" | "folder_gone" | "forbidden" | "hand_over" | "not_known" | "not_ready" | "not_shut" | "not_yet" | "refused" | "would_ask"
  readonly says: string
  constructor(why: CodexRefused["why"], says: string) {
    super(why)
    this.why = why
    this.says = says
  }
}

/** Codex's own error words are never among them: they aren't a person's words, and they may repeat what was sent. */
const SAY = {
  accountGone: "That account was removed.",
  changeRefused: "Go on with the session as it is, or change this in Codex itself: from here nothing was changed.",
  folderAway: "That folder isn't there any more, so the session can't start there.",
  handOver: "Codex can't go on from another account's conversation by itself. It can be handed over instead.",
  mayHaveGone: "Codex went quiet before it answered. This may have happened or not: look at the session before you do it again.",
  messageRefused: "Codex turned this message away, and nothing of it was read. Send the message once more, or change it first.",
  nameRefused: "The conversation keeps the name it had. Enter this one once more, or another.",
  noBox: "Codex can't be started isolated on this computer.",
  noDefault: "Codex keeps the model this conversation has. Pick a model to change it.",
  noName: "This Codex can't name conversations. Update Codex to name them from here.",
  notDriven: "This Codex session isn't driven from here.",
  notYet: "Send a first message where this conversation was begun. Codex saves none before that, so there is nothing to go on with yet.",
  ownAccount: "This session goes on with its own account. With another one it goes on as a new session.",
  ownPlace: "A session goes on where it began: isolated, or not.",
  root: "This server runs with full rights over the computer, so Codex can't be started without asking.",
  startRefused: "Codex refused to start this session. Check that Codex works on this computer, then try again.",
  stopRefused: "Codex didn't stop the turn. Try again.",
  stopUnconfirmed: "Codex didn't say whether the turn stopped.",
  unattended: "Never asking is only for a session you start yourself.",
  unreachable: "There's no connection to Codex on this computer. It is being made again; once it is there, send this again.",
  wider: "Choose another permission mode for this session: Codex would have done more unasked than the one chosen permits, so nothing was started.",
} as const

interface OpenTurn {
  id?: string
  startedAt: number
}

interface Held {
  id: string
  /** The server it is on, and stays on: one with the folder of its account. */
  link: WayToCodex
  /** Its account; absent: nobody knows of accounts, or it is isolated. */
  accountId?: string
  /** Requests about it under way. */
  using: number
  /** Begun by somebody else, whose own window may still show it. */
  others?: boolean
  /** Being let go: nothing new is said to it. */
  ending?: boolean
  /** Its unsubscribing is under way, after half an hour of quiet. */
  letting?: boolean
  /** Started, picked up or copied by this server (its caution is ours to keep); else joined. */
  mine: boolean
  folder?: string
  /** Its conversation's file on this computer; never one inside a container. */
  path?: string
  caution?: CodexCaution
  model?: string
  effort?: string
  planSent?: boolean
  /** Settings to send with the next `turn/start`, when Codex has no `thread/settings/update`. */
  pending: { model?: string; effort?: string; caution?: CodexCaution }
  hasRollout: boolean
  /** Subscribed on the connection of this round. */
  joinedRound: number
  joining?: Promise<boolean>
  /** Words for the person: it isn't joined again, as its folder's settings would send Codex's sign-in elsewhere by now. */
  whyNotJoined?: string
  turn?: OpenTurn
  starting?: Promise<unknown>
  /** Turns that are over, by their ids, the last few: what still arrives of one doesn't open it again. */
  endedTurnIds: string[]
  items: Map<string, Record<string, unknown>>
  started: Set<string>
  completed: Set<string>
  terminalId?: string
  terminalPid?: number
  wantTerminal: boolean
  /** The person had the turn stopped, from here. */
  stopBy?: "person"
  lastActivity: number
  /** The time of the last turn news told (turn begun, a step, turn ended). */
  lastTurnNewsAt?: number
  stopWaiters: (() => void)[]
  /** Its calls to MCP servers that run. */
  calls: Calls
  /** Its helpers that run. */
  helpers: Helpers
  /** Who of them runs is being asked. */
  looking?: boolean
  /** The turn Codex gave up because of a limit, as its `error` said before the turn's end. */
  limitedTurn?: string
}

export class CodexServer implements Codex {
  #o: CodexOptions
  #servers: Servers
  #held = new Map<string, Held>()
  /** Helper threads, to their parent's session. */
  #helpers = new Map<string, string>()
  /** Threads seen not to be a person's (temporary, internal): never joined again. */
  #ignored = new Set<string>()
  /** Threads of others being joined now (a burst of status changes asks once). */
  #joiningOthers = new Set<string>()
  readonly #asks: OpenAsks
  #listeners = new Set<(n: AgentNews) => void>()
  #picking = new Map<string, Promise<{ sessionId: string; terminalId?: string }>>()
  /** The accounts of sessions that were held here. */
  #accountsOf = new Map<string, string>()
  /** What takes an isolated session's container away, and hears how Codex named itself in it. */
  #containers = new Map<WayToCodex, { named(sessionId: string, file?: string): Promise<void>; end(): Promise<void> }>()
  /** Sessions of ours that were ended here: nobody else has them open. */
  #ended = new Set<string>()
  #words = new Map<Word, string>()
  #ups = new Set<() => void>()
  #sweep?: NodeJS.Timeout
  #closed = false
  #msgN = 0

  readonly #usualHome: string
  readonly cantSee = CANT_SEE

  constructor(o: CodexOptions) {
    this.#o = o
    this.#usualHome = o.codexHome ?? codexHomeOf({ env: { ...process.env, ...o.program?.env }, ...(o.home !== undefined ? { home: o.home } : {}) })
    this.#servers = new Servers(o, {
      up: (link, c) => this.#up(link, c),
      down: (link) => this.#down(link),
      busy: (link) => [...this.#held.values()].some((h) => h.link === link),
    })
    const asks = { desk: o.desk, now: () => this.#now(), report: (p: WhatWentWrong) => this.#report(p), resendGraceMs: o.resendGraceMs }
    this.#asks = new OpenAsks(asks, {
      connection: (id) => this.#held.get(id)?.link.current,
      item: (threadId, itemId, id) => (this.#held.get(threadId.toLowerCase()) ?? this.#held.get(id))?.items.get(itemId) ?? this.#held.get(id)?.items.get(itemId),
      intoTurn: (id, words) => this.#intoTurn(id, words),
      stop: (id) => this.#stopFor(id),
    })
  }

  /** The connection new work goes to. Ask for it each time: with another account in use it is another. */
  get link(): WayToCodex {
    return this.#inUse().work
  }

  /** Every connection open now, of every account. */
  get links(): WayToCodex[] {
    return this.#servers.open()
  }

  /** What Codex's own settings files say, in the folder of the account in use: trust in a folder, and its MCP servers. */
  get files(): FoldersSettings {
    return this.#filesOf(this.#inUse())
  }

  #filesOf(p: Place): FoldersSettings {
    return new FoldersSettings({ codexHome: p.folder ?? this.#usualHome, toml: this.#o.texts.toml })
  }

  #inUse(): Place {
    return this.#servers.place()
  }

  /** Told each time a connection is made. */
  onUp(told: () => void): () => void {
    this.#ups.add(told)
    return () => this.#ups.delete(told)
  }

  // ---- accounts ---------------------------------------------------------------------------------------------------------

  /** Who knows Codex's accounts. Before `open`. Without it there is the usual folder alone. */
  useAccounts(port: AccountsPort): () => void {
    return this.#servers.useAccounts(port)
  }

  /** The folder `link` runs with, as the accounts ask it; undefined: the usual one. */
  servesFolder(): string | undefined {
    return this.#inUse().folder
  }

  /** What a Codex started afresh in a folder says of its sign-in, for `CodexAccounts`: `answered`. */
  accountAnswered(folder: string | undefined, as: string | undefined): void {
    this.#servers.answered(folder, as)
  }

  /** The account a session runs with, for its record; undefined: not held here, isolated, or nobody knows of accounts. */
  accountOf(sessionId: string): string | undefined {
    return this.#held.get(sessionId.toLowerCase())?.accountId
  }

  /**
   * Goes on from a conversation with another account, as a new session; the old one stays as it is, where it is. The caller has the person's yes and has
   * looked at the limit. Codex reads the old file itself. `hand_over`: this Codex can't, and nothing was started.
   */
  async proceedWith(o: Omit<StartOrder, "accountId" | "branchOf" | "isolated" | "pickUp"> & { accountId: string; from: { sessionId: string; file: string } }): Promise<{ sessionId: string; terminalId?: string }> {
    const { from, ...begin } = o
    // Only ever a conversation's file is named to Codex; where it lies is Codex's own to choose.
    if (!path.isAbsolute(from.file) || !from.file.endsWith(".jsonl") || from.file.includes("\0")) throw new CodexRefused("hand_over", SAY.handOver)
    this.#mayStart(begin)
    return this.#start(begin, from)
  }

  // ---- the word before the end ------------------------------------------------------------------------------------------

  /**
   * How a Codex session is told something once before its end, as whoever ends sessions wants it. One for each end: `type` gives true once the
   * word has arrived, and may be asked again after false.
   */
  wordBeforeEnd(sessionId: string): { canType(): boolean; type(words: string): Promise<boolean> } {
    const id = sessionId.toLowerCase()
    const held = (): Held | undefined => {
      const h = this.#closed ? undefined : this.#held.get(id)
      return h?.ending ? undefined : h
    }
    const word = new Word({
      there: () => held() !== undefined,
      turn: () => {
        const h = held()
        return h?.turn ? (h.turn.id ?? "") : undefined
      },
      send: async (words, as) => {
        const h = held()
        return h ? using(h, () => this.#send(h, words, [], as)) : { outcome: "not_done", why: SAY.notDriven }
      },
      taken: async (words, as) => {
        const h = held()
        return h ? using(h, () => this.#taken(h, words, as)) : "unknown"
      },
    })
    return {
      canType: () => held()?.link.current !== undefined,
      type: async (words) => {
        this.#words.set(word, id)
        try {
          return await word.type(words)
        } finally {
          this.#words.delete(word)
        }
      },
    }
  }

  #lookAtWords(id: string): void {
    for (const [w, of] of [...this.#words]) if (of === id) w.look()
  }

  async #taken(h: Held, words: string, as: string): Promise<"no" | "unknown" | "yes"> {
    const c = await this.#joined(h)
    const turns = c && (await this.#lastTurns(h.id, c, true))
    if (!turns) return "unknown"
    // By its id: the same words may stand there from an earlier end. By the words only where Codex gave no id back.
    const is = (x: unknown): boolean =>
      isObject(x) && x.type === "userMessage" && (typeof x.clientId === "string" ? x.clientId === as : Array.isArray(x.content) && x.content.some((p) => isObject(p) && p.text === words))
    return turns.some((t) => Array.isArray(t.items) && t.items.some(is)) ? "yes" : "no"
  }

  #now(): number {
    return this.#o.clock?.now() ?? Date.now()
  }

  #report(p: WhatWentWrong): void {
    quietly(() => this.#o.report?.(p))
  }

  // =================================================================================================================
  // What others call.

  /** `notThere`: this computer has no Codex; missing, it has one that doesn't answer. */
  async ready(): Promise<{ ready: true; version: string } | { ready: false; says: string; notThere?: true }> {
    try {
      const c = await (await this.#forNew(this.#inUse())).ensure()
      return { ready: true, version: (c.serverVersion ?? c.cliVersion).text }
    } catch (e) {
      const says = e instanceof NotReady ? e.says : WORDS.noServer
      return { ready: false, says, ...(says === WORDS.notInstalled ? { notThere: true as const } : {}) }
    }
  }

  /** Connects now (the host may call it at start, so threads running on the shared server are joined). */
  async open(): Promise<void> {
    await this.#forNew(this.#inUse())
    this.#startSweep()
    await this.#servers.joinRunning()
  }

  /** The server for new work at this place, kept while it is sought. */
  async #forNew(p: Place): Promise<WayToCodex> {
    const done = this.#servers.keep()
    try {
      return await this.#servers.forNew(p)
    } finally {
      done()
    }
  }

  drives(sessionId: string): boolean {
    const h = this.#held.get(sessionId.toLowerCase())
    return !!h && !this.#closed
  }

  onNews(told: (news: AgentNews) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }

  /** The folder is there and the caution may be given. Throws `CodexRefused`. */
  #mayStart(o: StartOrder): void {
    let st: fs.Stats | undefined
    try {
      st = fs.statSync(o.folder)
    } catch {
      st = undefined
    }
    if (!st?.isDirectory()) throw new CodexRefused("folder_gone", SAY.folderAway)
    // Inside a container nothing runs with this server's rights.
    if (o.caution === "skip_asking" && !o.isolated && (this.#o.isRoot ?? defaultIsRoot)()) throw new CodexRefused("forbidden", SAY.root)
  }

  async start(o: StartOrder): Promise<{ sessionId: string; terminalId?: string }> {
    // Said before anything else is looked at: never less shut than asked.
    const short = o.isolated && reachRefusal(o.isolated.reach)
    if (short) throw new CodexRefused("not_shut", short)
    this.#mayStart(o)
    if (o.pickUp) {
      const key = o.pickUp.toLowerCase()
      const pickedUpNow = this.#picking.get(key)
      if (pickedUpNow) return pickedUpNow
      const already = this.#held.get(key)
      const p = (already && already.joinedRound > 0 ? this.#pickUpHeld(already, o) : this.#start(o)).finally(() => this.#picking.delete(key))
      this.#picking.set(key, p)
      return p
    }
    return this.#start(o)
  }

  /** NS-17: what Codex would ask at a start in this folder with nobody there, as `schedule.put` refuses it; null when nothing. */
  wouldAsk(folder: string): ReturnType<FoldersSettings["wouldAsk"]> {
    return this.files.wouldAsk(folder)
  }

  /**
   * A start at a set time, with nobody there (NS-17): only in a folder Codex trusts now, and never one that doesn't ask. Refused, it has started
   * and answered nothing. Codex's app-server itself doesn't ask about trust, so this is the only check there is.
   */
  async startUnattended(o: StartOrder): Promise<{ sessionId: string; terminalId?: string }> {
    // The yes for an isolated one named its folder and how it asks.
    if (o.isolated) return this.start(o)
    if (o.caution === "skip_asking") throw new CodexRefused("forbidden", SAY.unattended)
    // One account for all of it, though another be used meanwhile.
    const place = this.#placeFor(o)
    const check = (): void => {
      const r = this.#filesOf(place).wouldAsk(o.folder)
      if (r) throw new CodexRefused(r.cause, r.says)
    }
    check()
    try {
      await this.#forNew(place)
    } catch (e) {
      throw new CodexRefused("not_ready", e instanceof NotReady ? e.says : WORDS.noServer)
    }
    // Finding or starting Codex can take a minute, and trust may have been taken back in it.
    check()
    return this.start({ ...o, ...(place.accountId !== undefined ? { accountId: place.accountId } : {}) })
  }

  /**
   * Picking up a thread held already (twice, or one joined from Codex's own terminal): the same session, now with the
   * caution chosen for it. A caution it can't be given is a refusal: it is never left wider than chosen (VS-8).
   */
  async #pickUpHeld(h: Held, o: StartOrder): Promise<{ sessionId: string; terminalId?: string }> {
    if (o.accountId !== undefined && h.accountId !== undefined && o.accountId !== h.accountId) throw new CodexRefused("refused", SAY.ownAccount)
    // Neither into a container nor out of one.
    if (!!o.isolated !== this.#servers.isIsolated(h.link)) throw new CodexRefused("refused", SAY.ownPlace)
    const cc = toCodex(o.caution)
    const same = h.mine && h.caution && h.caution.sandbox === cc.sandbox && h.caution.approvalPolicy === cc.approvalPolicy && h.caution.approvalsReviewer === cc.approvalsReviewer && h.caution.plan === cc.plan
    if (!same) {
      const r = await this.setCaution(h.id, o.caution)
      if (r.outcome !== "done") throw new CodexRefused(r.outcome === "not_known" ? "not_known" : "refused", r.why)
    }
    return { sessionId: h.id, ...(h.terminalId ? { terminalId: h.terminalId } : {}) }
  }

  /** The account of a start: never one of the server's own choosing (TS-20). Throws `CodexRefused`. */
  #placeFor(o: StartOrder, from?: { sessionId: string }): Place {
    const of = from ? undefined : (o.pickUp ?? o.branchOf?.sessionId)?.toLowerCase()
    const own = of === undefined ? undefined : (this.#held.get(of)?.accountId ?? this.#accountsOf.get(of))
    if (own !== undefined && o.accountId !== undefined && own !== o.accountId) throw new CodexRefused("refused", SAY.ownAccount)
    try {
      return this.#servers.place(o.accountId ?? own ?? (of === undefined ? undefined : this.#servers.usualId()))
    } catch (e) {
      if (e instanceof AccountGone) throw new CodexRefused("account_gone", SAY.accountGone)
      throw e
    }
  }

  async #start(o: StartOrder, from?: { sessionId: string; file: string }): Promise<{ sessionId: string; terminalId?: string }> {
    if (o.isolated) return this.#startIsolated(o, o.isolated)
    const place = this.#placeFor(o, from)
    const done = this.#servers.keep()
    try {
      const led = await this.#led(o.folder, place)
      if (led !== undefined) throw new CodexRefused("forbidden", led)
      let link: WayToCodex
      try {
        link = await this.#servers.forNew(place)
        if (o.pickUp) link = await this.#whereOpen(o.pickUp.toLowerCase(), place, link)
      } catch (e) {
        throw new CodexRefused("not_ready", e instanceof NotReady ? e.says : WORDS.noServer)
      }
      return await this.#startOn(link, o, from)
    } finally {
      done()
    }
  }

  /** Whether this folder's settings would send Codex elsewhere, as they stand now. */
  async #led(folder: string, place: Place | undefined): Promise<string | undefined> {
    return this.#o.look?.({ folder, ...(place?.folder !== undefined ? { home: place.folder } : {}) })
  }

  /** Codex's app-server in a container of this session's own, signed in from the box. Nothing of any account is given to it (TS-53). */
  async #startIsolated(o: StartOrder, iso: NonNullable<StartOrder["isolated"]>): Promise<{ sessionId: string; terminalId?: string }> {
    if (!this.#o.box || this.#closed) throw new CodexRefused("cannot", SAY.noBox)
    let s: Awaited<ReturnType<CodexBox["session"]>>
    try {
      s = await this.#o.box.session({ session: iso.session, reach: iso.reach as CodexReach })
    } catch {
      throw new CodexRefused("not_ready", WORDS.noServer)
    }
    if (!s.ok) throw new CodexRefused("cannot", s.says)
    const { program, named, end } = s
    const link = this.#servers.isolated(async () => program)
    this.#containers.set(link, { named, end })
    try {
      if (this.#closed) throw new CodexRefused("not_ready", WORDS.lost)
      return await this.#startOn(link, o)
    } catch (e) {
      await this.#endContainer(link)
      throw e
    }
  }

  async #endContainer(link: WayToCodex): Promise<void> {
    const inside = this.#containers.get(link)
    if (!inside) return
    this.#containers.delete(link)
    this.#servers.drop(link)
    await inside.end().catch(() => {})
  }

  /** A thread a server of this account has open for somebody is picked up there, whatever its sign-in: never open in two servers at once. */
  async #whereOpen(id: string, place: Place, link: WayToCodex): Promise<WayToCodex> {
    const main = place.main
    const c = main.current
    // One we ended ourselves stays loaded there for half an hour, with nobody in it.
    if (main === link || !c || this.#ended.has(id)) return link
    return (await this.#isLoaded(id, c)) ? main : link
  }
  async #isLoaded(id: string, c: Connected): Promise<boolean> {
    const r = await c.conn.request<Record<string, unknown>>("thread/loaded/list", {}, { timeoutMs: SMALL_REQUEST_MS }).catch(() => undefined)
    return Array.isArray(r?.data) && r.data.some((x) => typeof x === "string" && x.toLowerCase() === id)
  }

  async #startOn(link: WayToCodex, o: CodexBegin, from?: { sessionId: string; file: string }): Promise<{ sessionId: string; terminalId?: string }> {
    let c: Connected
    try {
      c = await link.ensure()
    } catch (e) {
      throw new CodexRefused("not_ready", e instanceof NotReady ? e.says : WORDS.noServer)
    }
    this.#startSweep()
    let cc = toCodex(o.caution)
    const base: Record<string, unknown> = { cwd: o.folder, approvalPolicy: cc.approvalPolicy, approvalsReviewer: cc.approvalsReviewer, sandbox: cc.sandbox }
    if (o.model) base.model = o.model
    let method: "thread/fork" | "thread/resume" | "thread/start"
    let params: Record<string, unknown>
    if (from) {
      // Codex reads the conversation from its file and writes one of its own, in its own folder.
      method = "thread/fork"
      params = { ...base, threadId: from.sessionId, path: from.file }
    } else if (o.pickUp) {
      method = "thread/resume"
      params = { ...base, threadId: o.pickUp, excludeTurns: true }
    } else if (o.branchOf) {
      method = "thread/fork"
      params = { ...base, threadId: o.branchOf.sessionId }
      if (o.branchOf.upTo) params.lastTurnId = o.branchOf.upTo
    } else {
      method = "thread/start"
      // Trust in a folder is the person's to give: without this word Codex may keep it for the folder by itself. An older one ignores it.
      params = { ...base, disableImplicitProjectTrust: true }
    }
    let answer: Record<string, unknown>
    try {
      answer = await this.#call(c, method, params)
    } catch (e) {
      if (e instanceof RpcError && e.kind === "refused" && cc.approvalsReviewer !== "user" && saysNoReviewer(e)) {
        // An older Codex without Codex's own reviewer: asking the person is never wider.
        cc = { ...cc, approvalsReviewer: "user" }
        params.approvalsReviewer = "user"
        try {
          answer = await this.#call(c, method, params)
        } catch (e2) {
          throw this.#startRefusal(e2, !!from)
        }
      } else throw this.#startRefusal(e, !!from)
    }
    const thread = isObject(answer?.thread) ? answer.thread : undefined
    const id = typeof thread?.id === "string" ? thread.id.toLowerCase() : undefined
    if (!id) throw new CodexRefused("not_known", SAY.mayHaveGone)
    if (from && (id === from.sessionId.toLowerCase() || thread?.path === from.file)) {
      // It opened the old one itself: two accounts would write one conversation.
      this.#ignored.add(id)
      c.conn.request("thread/unsubscribe", { threadId: id }, { timeoutMs: LET_GO_MS }).catch(() => {})
      throw new CodexRefused("hand_over", SAY.handOver)
    }
    if (widerThanChosen(cc, answer)) {
      this.#report({ kind: "codex_caution_wider", method })
      // Let go for good: never joined again as somebody else's thread, with Codex's wider settings left on it.
      this.#ignored.add(id)
      c.conn.request("thread/unsubscribe", { threadId: id }, { timeoutMs: LET_GO_MS }).catch(() => {})
      throw new CodexRefused("refused", SAY.wider)
    }
    this.#ignored.delete(id)
    this.#ended.delete(id)
    const h = this.#hold(id, true, link)
    h.joinedRound = c.round
    h.using++
    try {
      return await this.#begun(h, c, o, cc, method, answer)
    } finally {
      h.using--
    }
  }

  /** A thread Codex has just started, picked up or copied, with everything else that was asked for it. */
  async #begun(h: Held, c: Connected, o: CodexBegin, cc: CodexCaution, method: string, answer: Record<string, unknown>): Promise<{ sessionId: string; terminalId?: string }> {
    const id = h.id
    const thread = isObject(answer.thread) ? answer.thread : undefined
    h.folder = typeof thread?.cwd === "string" ? thread.cwd : o.folder
    this.#fileOf(h, thread)
    h.caution = cc
    h.model = typeof answer.model === "string" ? answer.model : o.model
    if (typeof answer.reasoningEffort === "string") h.effort = answer.reasoningEffort
    // Codex writes a rollout with the first turn or the first injected item. So a brand-new thread has none, one that was resumed or forked has.
    h.hasRollout = method !== "thread/start"
    this.#emit(h, { kind: "began", how: o.pickUp ? "picked_up" : "new", ...(h.model ? { model: h.model } : {}) })
    const status = isObject(thread?.status) ? thread.status : undefined
    if (status?.type === "active") this.#turnBegan(h, undefined, this.#now())
    void this.#callsNow(h, c)
    // A new one has none, and one copied has none of the old one's.
    if (method === "thread/resume") void this.#helpersNow(h, c)
    else h.helpers.now(this.#now())
    if (o.effort) {
      h.effort = o.effort
      await this.#settings(h, { effort: o.effort }).catch(() => {})
    }
    if (cc.plan) await this.#settings(h, { caution: cc }).catch(() => {})
    if (o.background) {
      try {
        await this.#call(c, "thread/inject_items", { threadId: id, items: [backgroundItem(o.background)] })
        h.hasRollout = true
      } catch (e) {
        // Without its background the session isn't what was asked for: let it go and say so.
        this.#forget(h, false)
        c.conn.request("thread/unsubscribe", { threadId: id }, { timeoutMs: LET_GO_MS }).catch(() => {})
        throw this.#startRefusal(e)
      }
    }
    if (o.showInTerminal) {
      h.wantTerminal = true
      if (h.hasRollout) await this.#showInTerminal(h)
    }
    return { sessionId: id, ...(h.terminalId ? { terminalId: h.terminalId } : {}) }
  }

  #startRefusal(e: unknown, goingOn = false): CodexRefused {
    if (e instanceof NotReady) return new CodexRefused("not_ready", e.says)
    if (e instanceof RpcError) {
      if (goingOn && (e.kind === "refused" || e.kind === "not_there")) return new CodexRefused("hand_over", SAY.handOver)
      if (e.kind === "refused" && saysNoRollout(e)) return new CodexRefused("not_yet", SAY.notYet)
      if (e.kind === "refused" || e.kind === "not_there") return new CodexRefused("refused", SAY.startRefused)
      return new CodexRefused("not_known", SAY.mayHaveGone)
    }
    return new CodexRefused("not_known", SAY.mayHaveGone)
  }

  async send(sessionId: string, words: string, files: string[]): Promise<CodexOutcome & { queued?: boolean }> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "not_done", why: SAY.notDriven }
    return using(h, () => this.#send(h, words, files, `nebrio-${process.pid}-${++this.#msgN}`))
  }

  async #send(h: Held, words: string, files: string[], clientUserMessageId: string): Promise<CodexOutcome & { queued?: boolean }> {
    const c = await this.#joined(h)
    if (!c) return { outcome: "not_done", why: h.whyNotJoined ?? SAY.unreachable }
    const input = wordsAndFiles(words, files)
    if (h.starting) await h.starting.catch(() => {})
    if (h.turn) {
      // While a turn runs: into it. `turn/steer` is from memory, so a Codex without it gets `turn/start` below.
      const expected = h.turn.id ?? (await this.#currentTurnId(h, c))
      if (expected) {
        try {
          await c.conn.request("turn/steer", { threadId: h.id, expectedTurnId: expected, input, clientUserMessageId }, { timeoutMs: SMALL_REQUEST_MS })
          h.lastActivity = this.#now()
          return { outcome: "done", queued: true }
        } catch (e) {
          if (!(e instanceof RpcError)) return { outcome: "not_known", why: SAY.mayHaveGone }
          if (e.kind === "closed" || e.kind === "timed_out") return { outcome: "not_known", why: SAY.mayHaveGone }
          // `not_there` (an older Codex): turn/start, which Codex blends into the running turn.
          // `refused` (the turn ended meanwhile, or another one runs): a plain turn/start below.
          if (e.kind === "not_there") return this.#turnStart(h, c, input, clientUserMessageId, true)
        }
      }
    }
    return this.#turnStart(h, c, input, clientUserMessageId, false)
  }

  async #turnStart(h: Held, c: Connected, input: unknown[], clientUserMessageId: string, intoRunning: boolean): Promise<CodexOutcome & { queued?: boolean }> {
    const params: Record<string, unknown> = { threadId: h.id, input, clientUserMessageId }
    const pend = h.pending
    if (pend.model) params.model = pend.model
    if (pend.effort) params.effort = pend.effort
    if (pend.caution) {
      params.sandboxPolicy = pend.caution.sandboxPolicy
      params.approvalPolicy = pend.caution.approvalPolicy
      params.approvalsReviewer = pend.caution.approvalsReviewer
    }
    const mode = this.#collaboration(h, pend.caution)
    if (mode) params.collaborationMode = mode
    const runningBefore = h.turn?.id
    const p = c.conn.request<Record<string, unknown>>("turn/start", params, { timeoutMs: REQUEST_MS })
    h.starting = p
    try {
      const r = await p
      if (h.starting === p) h.starting = undefined
      if (pend === h.pending) h.pending = {}
      if (mode) h.planSent = mode.mode === "plan"
      const turn = isObject(r?.turn) ? r.turn : undefined
      const tid = typeof turn?.id === "string" ? turn.id : undefined
      h.lastActivity = this.#now()
      if (tid && !h.endedTurnIds.includes(tid)) {
        // The answer can come after the turn's own notifications: a finished turn is never reopened.
        if (h.turn && !h.turn.id) h.turn.id = tid
        else if (!h.turn) this.#turnBegan(h, tid, this.#now())
        else if (h.turn.id !== tid) intoRunning = false
      }
      // Into a running turn when Codex blended it there (the same turn id back) or this was the fallback for steering.
      const blended = tid !== undefined && runningBefore !== undefined && tid === runningBefore
      return intoRunning || blended ? { outcome: "done", queued: true } : { outcome: "done" }
    } catch (e) {
      if (h.starting === p) h.starting = undefined
      if (e instanceof RpcError && (e.kind === "refused" || e.kind === "not_there")) return { outcome: "not_done", why: SAY.messageRefused }
      return { outcome: "not_known", why: SAY.mayHaveGone }
    }
  }

  #collaboration(h: Held, pendingCaution?: CodexCaution): { mode: string; settings: Record<string, unknown> } | undefined {
    const cc = pendingCaution ?? h.caution
    if (!cc || !h.model) return undefined
    const wantPlan = cc.plan
    if (wantPlan === !!h.planSent) return undefined
    return { mode: wantPlan ? "plan" : "default", settings: { model: h.model, reasoning_effort: h.effort ?? null, developer_instructions: null } }
  }

  async stop(sessionId: string): Promise<CodexOutcome> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "not_done", why: SAY.notDriven }
    return using(h, () => this.#interrupt(h))
  }

  async #interrupt(h: Held): Promise<CodexOutcome> {
    const c = await this.#joined(h)
    if (!c) return { outcome: "not_done", why: h.whyNotJoined ?? SAY.unreachable }
    if (h.starting) await h.starting.catch(() => {})
    if (!h.turn) return { outcome: "done" }
    const turnId = h.turn.id ?? (await this.#currentTurnId(h, c))
    if (!h.turn) return { outcome: "done" }
    if (!turnId) return { outcome: "not_known", why: SAY.stopUnconfirmed }
    h.stopBy = "person"
    const ended = new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(false), this.#o.stopWaitMs ?? STOP_MS)
      t.unref()
      h.stopWaiters.push(() => {
        clearTimeout(t)
        resolve(true)
      })
    })
    try {
      await c.conn.request("turn/interrupt", { threadId: h.id, turnId }, { timeoutMs: SMALL_REQUEST_MS })
    } catch (e) {
      if (e instanceof RpcError && e.kind === "refused" && saysNoTurn(e)) {
        // It had ended already; its own turn/completed says how.
        return { outcome: "done" }
      }
      if (e instanceof RpcError && (e.kind === "refused" || e.kind === "not_there")) {
        h.stopBy = undefined
        return { outcome: "not_done", why: SAY.stopRefused }
      }
      return { outcome: "not_known", why: SAY.stopUnconfirmed }
    }
    if (!h.turn || h.turn.id !== turnId) return { outcome: "done" }
    const ok = await ended
    if (!ok) this.#report({ kind: "codex_turn_unconfirmed" })
    return ok ? { outcome: "done" } : { outcome: "not_known", why: SAY.stopUnconfirmed }
  }

  async setModel(sessionId: string, model: string | null, effort: string | null): Promise<CodexOutcome & { turnUnderway?: "follows" | "keeps_old" }> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "not_done", why: SAY.notDriven }
    if (model === null && effort === null) return { outcome: "not_done", why: SAY.noDefault }
    const change: { model?: string; effort?: string } = {}
    if (model !== null) change.model = model
    if (effort !== null) change.effort = effort
    const r = await using(h, () => this.#settings(h, change))
    if (r.outcome !== "done") return r
    Object.assign(h, change)
    return { outcome: "done", turnUnderway: h.turn ? "keeps_old" : "follows" }
  }

  async setCaution(sessionId: string, caution: Caution): Promise<CodexOutcome> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "not_done", why: SAY.notDriven }
    if (caution === "skip_asking" && !this.#servers.isIsolated(h.link) && (this.#o.isRoot ?? defaultIsRoot)()) return { outcome: "not_done", why: SAY.root }
    const cc = toCodex(caution)
    return using(h, async () => {
      const r = await this.#settings(h, { caution: cc })
      if (r.outcome === "done") {
        h.caution = cc
        h.mine = true
      }
      return r
    })
  }

  /** Model, effort or caution for the next turns: `thread/settings/update` where Codex has it, else with the next `turn/start`. */
  async #settings(h: Held, change: { model?: string; effort?: string; caution?: CodexCaution }): Promise<CodexOutcome> {
    const c = await this.#joined(h)
    if (!c) return { outcome: "not_done", why: h.whyNotJoined ?? SAY.unreachable }
    const params: Record<string, unknown> = { threadId: h.id }
    if (change.model) params.model = change.model
    if (change.effort) params.effort = change.effort
    if (change.caution) {
      params.sandboxPolicy = change.caution.sandboxPolicy
      params.approvalPolicy = change.caution.approvalPolicy
      params.approvalsReviewer = change.caution.approvalsReviewer
      const mode = this.#collaboration({ ...h, model: change.model ?? h.model }, change.caution)
      if (mode) params.collaborationMode = mode
    }
    try {
      await c.conn.request("thread/settings/update", params, { timeoutMs: SMALL_REQUEST_MS })
      if ("collaborationMode" in params) h.planSent = (params.collaborationMode as { mode: string }).mode === "plan"
      return { outcome: "done" }
    } catch (e) {
      if (e instanceof RpcError && e.kind === "not_there") {
        // An older Codex: the override goes with the next turn/start and holds from then on.
        if (change.model) h.pending.model = change.model
        if (change.effort) h.pending.effort = change.effort
        if (change.caution) h.pending.caution = change.caution
        return { outcome: "done" }
      }
      if (e instanceof RpcError && e.kind === "refused") return { outcome: "not_done", why: SAY.changeRefused }
      return { outcome: "not_known", why: SAY.mayHaveGone }
    }
  }

  async rename(sessionId: string, name: string): Promise<CodexOutcome> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "not_done", why: SAY.notDriven }
    return using(h, () => this.#rename(h, name))
  }

  async #rename(h: Held, name: string): Promise<CodexOutcome> {
    const c = await this.#joined(h)
    if (!c) return { outcome: "not_done", why: h.whyNotJoined ?? SAY.unreachable }
    try {
      await c.conn.request("thread/name/set", { threadId: h.id, name }, { timeoutMs: SMALL_REQUEST_MS })
      return { outcome: "done" }
    } catch (e) {
      if (e instanceof RpcError && e.kind === "not_there") return { outcome: "not_done", why: SAY.noName }
      if (e instanceof RpcError && e.kind === "refused") return { outcome: "not_done", why: SAY.nameRefused }
      return { outcome: "not_known", why: SAY.mayHaveGone }
    }
  }

  /** What one MCP server offers in a session driven from here, as Codex's own server tells it, which starts none for it; null: there is none of that name, or it can't be told now. */
  async toolServer(sessionId: string, name: string): Promise<ToolServerTold | null> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return null
    return using(h, async () => {
      const c = await this.#joined(h)
      if (!c) return null
      let cursor: string | undefined
      for (let page = 0; page < TOOL_SERVER_PAGES; page++) {
        const r = await c.conn.request<Record<string, unknown>>("mcpServerStatus/list", { threadId: h.id, ...(cursor !== undefined ? { cursor } : {}) }, { timeoutMs: SMALL_REQUEST_MS }).catch(() => undefined)
        if (!Array.isArray(r?.data)) return null
        const one = r.data.find((x) => isObject(x) && x.name === name)
        if (one) return toolServerOf(one)
        if (typeof r.nextCursor !== "string") return null
        cursor = r.nextCursor
      }
      return null
    })
  }

  async end(sessionId: string): Promise<CodexOutcome> {
    const h = this.#held.get(sessionId.toLowerCase())
    if (!h) return { outcome: "done" }
    h.ending = true
    return using(h, () => this.#end(h)).finally(() => (h.ending = false))
  }

  async #end(h: Held): Promise<CodexOutcome> {
    if (h.turn) {
      const r = await this.#interrupt(h)
      if (r.outcome === "not_done") return r
    }
    const c = h.link.current
    if (c && h.joinedRound === c.round) {
      try {
        await c.conn.request("thread/unsubscribe", { threadId: h.id }, { timeoutMs: LET_GO_MS })
      } catch {
        /* the answer's form isn't settled: ignore it */
      }
    }
    if (h.terminalId) this.#o.terminals?.end(h.terminalId)
    if (!h.others) this.#ended.add(h.id)
    await this.#endContainer(h.link)
    this.#forget(h, true)
    return { outcome: "done" }
  }

  /** Lets go of everything: the connection closes; Codex keeps its threads. Nothing is left running here. */
  close(): void {
    this.#closed = true
    clearInterval(this.#sweep)
    this.#asks.gone()
    this.#servers.close()
    for (const l of [...this.#containers.keys()]) void this.#endContainer(l)
    for (const w of [...this.#words.keys()]) w.look()
  }

  // =================================================================================================================
  // Threads.

  #hold(id: string, mine: boolean, link: WayToCodex): Held {
    let h = this.#held.get(id)
    if (!h) {
      const made: Held = { id, mine, link, calls: new Calls((body, at) => this.#tellCall(made, body, at)), helpers: new Helpers((body, at) => this.#tellHelper(made, body, at)), using: 0, pending: {}, hasRollout: true, joinedRound: 0, endedTurnIds: [], items: new Map(), started: new Set(), completed: new Set(), wantTerminal: false, lastActivity: this.#now(), stopWaiters: [] }
      h = made
      this.#held.set(id, h)
    } else {
      h.link = link
      if (mine) h.mine = true
    }
    h.accountId = this.#servers.placeOf(link)?.accountId
    return h
  }

  #forget(h: Held, tell: boolean): void {
    this.#asks.gone(h.id)
    this.#held.delete(h.id)
    if (h.accountId !== undefined) this.#accountsOf.set(h.id, h.accountId)
    for (const [helper, parent] of this.#helpers) if (parent === h.id) this.#helpers.delete(helper)
    this.#lookAtWords(h.id)
    this.#lost(h)
    if (tell) this.#emit(h, { kind: "left" })
    if (this.#containers.has(h.link)) void this.#endContainer(h.link)
    else this.#servers.tidy()
  }

  /** The connection, with this thread joined on it; null when Codex can't be reached. */
  async #joined(h: Held): Promise<Connected | null> {
    let c: Connected
    try {
      c = await h.link.ensure()
    } catch {
      return null
    }
    if (h.joinedRound === c.round) return c
    const ok = await this.#join(h, c)
    return ok && this.#held.get(h.id) === h ? c : null
  }

  /** Joins (or joins again) a held thread on this connection; settles what was missed while away. */
  #join(h: Held, c: Connected): Promise<boolean> {
    if (h.joining) return h.joining
    // What was known of its calls and helpers was the connection's before.
    this.#lost(h)
    const p = (async () => {
      const params: Record<string, unknown> = { threadId: h.id, excludeTurns: true }
      if (h.mine && h.caution) {
        params.approvalPolicy = h.caution.approvalPolicy
        params.approvalsReviewer = h.caution.approvalsReviewer
        params.sandbox = h.caution.sandbox
      }
      // Codex reads the folder's settings anew where it has to open the thread again; one it still has open goes on with those it began with.
      h.whyNotJoined = undefined
      if (h.mine && h.folder !== undefined && !this.#servers.isIsolated(h.link)) {
        const led = await this.#led(h.folder, this.#servers.placeOf(h.link))
        if (led !== undefined && !(await this.#isLoaded(h.id, c))) {
          h.whyNotJoined = led
          return false
        }
      }
      let answer: Record<string, unknown>
      try {
        answer = await c.conn.request<Record<string, unknown>>("thread/resume", params, { timeoutMs: REQUEST_MS })
      } catch (e) {
        if (e instanceof RpcError && e.kind === "refused" && saysNoRollout(e)) {
          if (!h.hasRollout && h.mine) {
            // A new thread nobody spoke to yet: on a server that restarted, nothing is left of it.
            if (c.mode === "private" || c.round > 1) this.#forget(h, true)
          }
        }
        return false
      }
      if (h.mine && h.caution && widerThanChosen(h.caution, answer)) {
        this.#report({ kind: "codex_caution_wider", method: "thread/resume" })
        // Let go for good: never joined again as somebody else's thread, with Codex's wider settings left on it.
        this.#ignored.add(h.id)
        c.conn.request("thread/unsubscribe", { threadId: h.id }, { timeoutMs: LET_GO_MS }).catch(() => {})
        this.#forget(h, true)
        return false
      }
      h.joinedRound = c.round
      h.hasRollout = true
      const thread = isObject(answer.thread) ? answer.thread : {}
      this.#fileOf(h, thread)
      if (typeof thread.cwd === "string") h.folder = thread.cwd
      if (typeof answer.model === "string") h.model = answer.model
      await this.#followLateMoves(h, c, isObject(thread.status) ? thread.status : undefined)
      this.#asks.joinedAgain(h.id, c.round)
      void this.#callsNow(h, c)
      void this.#helpersNow(h, c)
      return true
    })().finally(() => {
      h.joining = undefined
    })
    h.joining = p
    return p
  }

  /**
   * Where its conversation lies. What an isolated one says of that is a place in its container, named by what runs there: nobody here is to open it on
   * this computer. Its copy is made instead, once it has a name.
   */
  #fileOf(h: Held, thread: Record<string, unknown> | undefined): void {
    const file = typeof thread?.path === "string" ? thread.path : undefined
    const inside = this.#containers.get(h.link)
    if (inside) void inside.named(h.id, file)
    else if (file !== undefined) h.path = file
  }

  /** Codex can't be heard about it any more. */
  #lost(h: Held): void {
    h.calls.lost(this.#now())
    h.helpers.lost(this.#now())
  }

  /** After joining again: a turn that ended while away is told as it ended; one that began is told begun. */
  async #followLateMoves(h: Held, c: Connected, status: Record<string, unknown> | undefined): Promise<void> {
    const active = status?.type === "active"
    if (active && !h.turn) {
      const tid = await this.#currentTurnId(h, c)
      if (!h.turn) this.#turnBegan(h, tid, this.#now())
      return
    }
    if (!active && h.turn && status) {
      const tid = h.turn.id
      const turns = await this.#turnsOf(h, c)
      const t = turns.find((x) => x.id === tid) ?? (tid === undefined ? turns[0] : undefined)
      const how = t ? howEnded(t.status) : undefined
      this.#turnEnded(h, tid, how === "failed" && isLimit(t?.error) ? "wall" : (how ?? "stopped"), this.#now())
    }
  }

  /** Says which calls to MCP servers run, once that is known: at once with no turn going on, else from what Codex has of the turn. */
  async #callsNow(h: Held, c: Connected): Promise<void> {
    const here = (): boolean => this.#held.get(h.id) === h && h.link.current === c && h.joinedRound === c.round && !h.calls.known
    if (!this.#tellsCalls || !here()) return
    if (!h.turn) return h.calls.now(c.round, this.#now(), null)
    const turns = await this.#lastTurns(h.id, c, true)
    // Its end, or the connection's, meanwhile: then that has said what there is to say.
    if (!here() || !h.turn) return
    const on = h.turn.id
    const t = turns?.find((x) => (on !== undefined ? x.id === on : x.status === "inProgress"))
    const whole = t && Array.isArray(t.items) && (t.itemsView === undefined || t.itemsView === "full")
    h.calls.now(c.round, this.#now(), on, whole ? (t.items as unknown[]) : undefined)
  }

  get #tellsCalls(): boolean {
    return (this.#o.tellsToolCalls ?? TELLS_TOOL_CALLS) && this.#o.sessions?.hearToolCall !== undefined
  }

  #tellCall(h: Held, body: Parameters<ConstructorParameters<typeof Calls>[0]>[0], at: number): void {
    if (!this.#tellsCalls) return
    quietly(() => this.#o.sessions?.hearToolCall?.({ agent: "codex", sessionId: h.id, at, ...(h.path ? { path: h.path } : {}), ...body } as ToolCallNews))
  }

  #tellHelper(h: Held, body: Parameters<ConstructorParameters<typeof Helpers>[0]>[0], at: number): void {
    quietly(() => this.#o.sessions?.hearHelpers?.({ agent: "codex", sessionId: h.id, at, ...body } as HelperNews))
  }

  /**
   * Asks Codex who of the helpers still runs. Until it is known that is of all its last turns speak of; from then on of those that seem to run, as the end
   * of one may never be told, and a helper that is waited for has no end by time (DESIGN §10.31).
   */
  async #helpersNow(h: Held, c: Connected): Promise<void> {
    const here = (): boolean => this.#held.get(h.id) === h && h.link.current === c && h.joinedRound === c.round
    if (!this.#o.sessions?.hearHelpers || h.looking || !here() || (h.helpers.known && h.helpers.running.length === 0)) return
    h.looking = true
    try {
      if (!h.helpers.known) {
        const turns = await this.#lastTurns(h.id, c, true)
        if (!turns || !here()) return
        const said = new Map<string, HelperSeen>()
        const items = turns.toReversed().flatMap((t) => (Array.isArray(t.items) ? t.items.filter(isObject) : []))
        for (const s of items.flatMap(helpersOf)) {
          this.#helpers.set(s.helperId, h.id)
          if (s.what === "ended") said.delete(s.helperId)
          else if ((s.what === "began" || s.runs) && !said.has(s.helperId)) said.set(s.helperId, { helperId: s.helperId, ...(s.name !== undefined ? { name: s.name } : {}) })
        }
        for (const s of said.values()) h.helpers.runs(s, this.#now())
      }
      for (const x of h.helpers.running) {
        const how = await this.#helperOver(x.helperId, c)
        if (!here()) return
        // Ended and at work again meanwhile, it is another entry.
        if (how && h.helpers.running.includes(x)) h.helpers.ended(x.helperId, how, this.#now())
      }
      if (!h.helpers.known) h.helpers.now(this.#now())
    } finally {
      h.looking = false
    }
  }

  /** How a helper ended, as Codex has it now; undefined: it runs, hasn't begun yet, or that can't be told. */
  async #helperOver(id: string, c: Connected): Promise<HelperEnd | undefined> {
    let status: unknown
    try {
      const r = await c.conn.request<Record<string, unknown>>("thread/read", { threadId: id }, { timeoutMs: SMALL_REQUEST_MS })
      status = isObject(r?.thread) && isObject(r.thread.status) ? r.thread.status.type : undefined
    } catch (e) {
      if (!(e instanceof RpcError)) return undefined
      // Codex knows no such thread any more.
      if (e.kind === "refused" && saysNoThread(e)) return "ended_unknown"
      if (e.kind !== "not_there") return undefined
    }
    if (status === "active") return undefined
    const last = (await this.#lastTurns(id, c))?.[0]
    if (last === undefined) return status === "notLoaded" || status === "systemError" ? "ended_unknown" : undefined
    return status === undefined && last.status === "inProgress" ? undefined : helperEnd(last.status)
  }

  /** The last turns, newest first; empty when they can't be read. */
  async #turnsOf(h: Held, c: Connected): Promise<Record<string, unknown>[]> {
    return (await this.#lastTurns(h.id, c)) ?? []
  }

  /** `whole`: with everything said in them. Undefined: they can't be read. */
  async #lastTurns(threadId: string, c: Connected, whole = false): Promise<Record<string, unknown>[] | undefined> {
    try {
      const r = await c.conn.request<Record<string, unknown>>("thread/turns/list", { threadId, limit: TURNS_ASKED, ...(whole ? { itemsView: "full" } : {}) }, { timeoutMs: REQUEST_MS })
      if (Array.isArray(r?.data)) return r.data.filter(isObject)
    } catch (e) {
      if (!(e instanceof RpcError && e.kind === "not_there")) return undefined
    }
    try {
      const r = await c.conn.request<Record<string, unknown>>("thread/read", { threadId, includeTurns: true }, { timeoutMs: REQUEST_MS })
      const thread = isObject(r?.thread) ? r.thread : undefined
      if (Array.isArray(thread?.turns)) return thread.turns.filter(isObject).reverse()
    } catch {
      /* not known */
    }
    return undefined
  }

  async #currentTurnId(h: Held, c: Connected): Promise<string | undefined> {
    const turns = await this.#turnsOf(h, c)
    const t = turns.find((x) => x.status === "inProgress")
    const id = typeof t?.id === "string" ? t.id : undefined
    if (id && h.turn && !h.turn.id) h.turn.id = id
    return id
  }

  /** Joins a thread somebody else started (Codex's terminal, an editor), to see it and drive it. Its settings are left alone. */
  async #joinOther(id: string, link: WayToCodex, c: Connected): Promise<void> {
    if (this.#held.has(id) || this.#ignored.has(id) || this.#helpers.has(id) || this.#closed) return
    if (this.#o.joinOthers === false || this.#joiningOthers.has(id)) return
    this.#joiningOthers.add(id)
    try {
      await this.#joinOtherNow(id, link, c)
    } finally {
      this.#joiningOthers.delete(id)
    }
  }

  async #joinOtherNow(id: string, link: WayToCodex, c: Connected): Promise<void> {
    let answer: Record<string, unknown>
    try {
      answer = await c.conn.request<Record<string, unknown>>("thread/resume", { threadId: id, excludeTurns: true }, { timeoutMs: REQUEST_MS })
    } catch {
      return // `no rollout found`: not yet; tried again at its next change
    }
    if (this.#held.has(id) || this.#ignored.has(id)) return
    const thread = isObject(answer.thread) ? answer.thread : {}
    const parent = typeof thread.parentThreadId === "string" ? thread.parentThreadId.toLowerCase() : undefined
    const source = thread.source
    const notPerson = thread.ephemeral === true || (isObject(source) && !("custom" in source)) || source === "exec" || source === "mcp"
    const ph = parent ? this.#held.get(parent) : undefined
    if (ph) {
      this.#helpers.set(id, ph.id)
      if (isObject(thread.status) && thread.status.type === "active") ph.helpers.runs({ helperId: id }, this.#now())
      return
    }
    if (parent || notPerson) {
      this.#ignored.add(id)
      c.conn.request("thread/unsubscribe", { threadId: id }, { timeoutMs: LET_GO_MS }).catch(() => {})
      return
    }
    const h = this.#hold(id, false, link)
    h.others = true
    h.joinedRound = c.round
    this.#fileOf(h, thread)
    if (typeof thread.cwd === "string") h.folder = thread.cwd
    if (typeof answer.model === "string") h.model = answer.model
    const status = isObject(thread.status) ? thread.status : undefined
    if (status?.type === "active") {
      const tid = await this.#currentTurnId(h, c)
      if (!h.turn) this.#turnBegan(h, tid, this.#now())
    }
    void this.#callsNow(h, c)
    void this.#helpersNow(h, c)
  }

  #up(link: WayToCodex, c: Connected): void {
    if (this.#closed) return
    c.conn.onNotification((n) => this.#notice(link, c, n))
    c.conn.onServerRequest((r) => this.#serverRequest(link, c, r))
    for (const h of [...this.#held.values()]) if (h.link === link && h.joinedRound !== c.round) void this.#join(h, c)
    for (const f of [...this.#ups]) quietly(f)
    if (this.#o.joinOthers !== false && c.mode === "shared") {
      c.conn
        .request<Record<string, unknown>>("thread/loaded/list", {}, { timeoutMs: SMALL_REQUEST_MS })
        .then((r) => {
          const ids = Array.isArray(r?.data) ? r.data.filter((x): x is string => typeof x === "string") : []
          for (const id of ids) void this.#joinOther(id.toLowerCase(), link, c)
        })
        .catch(() => {})
    }
  }

  #down(link: WayToCodex): void {
    if (this.#closed) return
    if (!this.#servers.isIsolated(link)) for (const h of this.#held.values()) if (h.link === link) this.#lost(h)
    if (!this.#servers.isIsolated(link)) return this.#servers.tidy() // Open asks stay: Codex sends them again when this server joins again.
    // Its container has ended, and with it what ran there. It isn't started again by itself.
    for (const h of [...this.#held.values()]) {
      if (h.link !== link) continue
      if (h.turn) this.#turnEnded(h, h.turn.id, "stopped", this.#now())
      this.#forget(h, true)
    }
  }

  #startSweep(): void {
    if (this.#sweep || this.#closed) return
    this.#sweep = setInterval(() => {
      const quiet = this.#o.idleLetGoMs ?? QUIET_MS
      for (const h of [...this.#held.values()]) {
        const c = h.link.current
        if (c) void this.#helpersNow(h, c)
        if (h.helpers.running.length > 0) continue
        if (h.mine || h.turn || h.letting || h.using || this.#now() - h.lastActivity < quiet) continue
        if (this.#asks.in(h.id)) continue
        this.#dropHold(h)
      }
    }, Math.min(QUIET_LOOK_MS, Math.max(QUIET_LOOK_LEAST_MS, (this.#o.idleLetGoMs ?? QUIET_MS) / QUIET_LOOKS)))
    this.#sweep.unref()
  }

  #leave(h: Held): void {
    this.#lost(h)
    this.#held.delete(h.id)
    this.#servers.tidy()
  }

  /** A quiet thread of somebody else's: given up once Codex knows, unless something happened in it meanwhile. */
  #dropHold(h: Held): void {
    const c = h.link.current
    if (!c || h.joinedRound !== c.round) return this.#leave(h)
    const since = h.lastActivity
    h.letting = true
    void c.conn
      .request("thread/unsubscribe", { threadId: h.id }, { timeoutMs: LET_GO_MS })
      .catch(() => {})
      .then(() => {
        h.letting = false
        if (this.#held.get(h.id) !== h) return
        if (!h.turn && !h.using && h.lastActivity === since) return this.#leave(h)
        if (h.joinedRound !== c.round) return
        h.joinedRound = 0
        void this.#join(h, c)
      })
  }

  // =================================================================================================================
  // What Codex says happens.

  #emit(h: Held, body: DistributiveBody, at = this.#now()): void {
    // The watcher orders a session's turn news by time: what Codex says about turns never goes back in time here.
    if (body.kind === "turn_began" || body.kind === "turn_ended" || (body.kind === "step" && !body.helperId)) {
      at = Math.max(at, h.lastTurnNewsAt ?? 0)
      h.lastTurnNewsAt = at
    }
    const news = { agent: "codex", sessionId: h.id, at, ...(h.folder ? { folder: h.folder } : {}), ...(h.path ? { path: h.path } : {}), ...(h.terminalId ? { terminalId: h.terminalId } : {}), ...(h.terminalPid ? { pid: h.terminalPid } : {}), ...body } as AgentNews
    h.lastActivity = Math.max(h.lastActivity, this.#now())
    quietly(() => this.#o.sessions?.hear(news))
    for (const l of [...this.#listeners]) quietly(() => l(news))
  }

  #turnBegan(h: Held, turnId: string | undefined, at: number): void {
    if (turnId && h.endedTurnIds.includes(turnId)) return
    if (h.turn) {
      if (!h.turn.id && turnId) h.turn.id = turnId
      if (!turnId || h.turn.id === turnId) return
      // Codex has one turn at a time: that one is over, though nobody said so.
      h.calls.afterTurn(h.turn.id, at)
    }
    h.turn = { id: turnId, startedAt: at }
    h.stopBy = undefined
    this.#emit(h, { kind: "turn_began" }, at)
    if (h.wantTerminal && !h.terminalId) {
      h.hasRollout = true
      void this.#showInTerminal(h)
    }
  }

  #turnEnded(h: Held, turnId: string | undefined, how: "done" | "failed" | "stopped" | "wall", at: number): void {
    // Its calls first, whichever turn it is: Codex may end one without a word on the calls it waited for.
    h.calls.afterTurn(turnId, at)
    if (turnId) {
      if (h.endedTurnIds.includes(turnId)) return
      h.endedTurnIds.push(turnId)
      if (h.endedTurnIds.length > TURNS_REMEMBERED) h.endedTurnIds.splice(0, h.endedTurnIds.length - TURNS_REMEMBERED)
    }
    if (h.turn && turnId && h.turn.id && h.turn.id !== turnId) return // an older turn's late end
    const by = h.stopBy && how === "stopped" ? h.stopBy : undefined
    h.turn = undefined
    h.stopBy = undefined
    h.items.clear()
    h.started.clear()
    h.completed.clear()
    this.#asks.turnEnded(h.id, turnId)
    this.#emit(h, { kind: "turn_ended", how, ...(by ? { by } : {}) }, at)
    // Where it couldn't be told what ran in the middle of the turn, it can now.
    const c = h.link.current
    if (c) {
      void this.#callsNow(h, c)
      void this.#helpersNow(h, c)
    }
    // Where its conversation couldn't be copied out of its container yet.
    void this.#containers.get(h.link)?.named(h.id)
    for (const w of h.stopWaiters.splice(0)) w()
    this.#lookAtWords(h.id)
  }

  /** Which session held on this server a notification is about, and the helper when it came from a helper's thread. */
  #whose(link: WayToCodex, params: Record<string, unknown>): { h: Held; helperId?: string } | undefined {
    // `conversationId`: the older requests (`execCommandApproval`, `applyPatchApproval`) name the thread so.
    const raw =
      typeof params.threadId === "string"
        ? params.threadId
        : isObject(params.thread) && typeof params.thread.id === "string"
          ? params.thread.id
          : typeof params.conversationId === "string"
            ? params.conversationId
            : undefined
    if (!raw) return undefined
    const id = raw.toLowerCase()
    const h = this.#held.get(id)
    if (h) return h.link === link ? { h } : undefined
    const parent = this.#helpers.get(id)
    const ph = parent ? this.#held.get(parent) : undefined
    return ph?.link === link ? { h: ph, helperId: id } : undefined
  }

  #notice(link: WayToCodex, c: Connected, n: Notification): void {
    if (link.current !== c || this.#closed) return
    const p = n.params
    const at = n.emittedAtMs ?? this.#now()
    if (n.method === "thread/status/changed") {
      const raw = typeof p.threadId === "string" ? p.threadId.toLowerCase() : undefined
      const status = isObject(p.status) ? p.status : undefined
      if (!raw || !status) return
      const w = this.#whose(link, p)
      if (!w) {
        // A thread started elsewhere changed: it has a rollout now and can be joined.
        if (status.type !== "notLoaded") void this.#joinOther(raw, link, c)
        return
      }
      if (w.helperId) {
        if (status.type !== "active") w.h.calls.afterTurn(undefined, at, w.helperId)
        return
      }
      w.h.lastActivity = this.#now()
      if (status.type === "notLoaded") {
        w.h.joinedRound = 0
        this.#lost(w.h)
      }
      return
    }
    if (n.method === "serverRequest/resolved") {
      const rid = p.requestId
      if (typeof rid !== "number" && typeof rid !== "string") return
      return this.#asks.resolved(c.round, rid)
    }
    const w = this.#whose(link, p)
    if (!w) return
    const { h, helperId } = w
    switch (n.method) {
      case "turn/started": {
        const turn = isObject(p.turn) ? p.turn : undefined
        const tid = typeof turn?.id === "string" ? turn.id : undefined
        if (helperId) return h.helpers.runs({ helperId, startedAt: at }, at, `turn:${helperId}:${tid ?? ""}`)
        // `emittedAtMs` is to the millisecond; `turn.startedAt` only to the second (it could fall before the last turn's end).
        const startedAt = n.emittedAtMs ?? (typeof turn?.startedAt === "number" ? turn.startedAt * SECOND : at)
        this.#turnBegan(h, tid, startedAt)
        return
      }
      case "turn/completed": {
        const turn = isObject(p.turn) ? p.turn : undefined
        const tid = typeof turn?.id === "string" ? turn.id : undefined
        if (helperId) {
          h.helpers.ended(helperId, helperEnd(turn?.status), at)
          return h.calls.afterTurn(tid, at, helperId)
        }
        const how = howEnded(turn?.status) ?? "failed"
        this.#turnEnded(h, tid, how === "failed" && (isLimit(turn?.error) || (tid !== undefined && h.limitedTurn === tid)) ? "wall" : how, at)
        return
      }
      case "error":
        // The same trouble is told twice, here first. One it tries again after isn't an end.
        if (!helperId && p.willRetry !== true && typeof p.turnId === "string" && isLimit(p.error)) h.limitedTurn = p.turnId
        return
      case "item/started":
      case "item/completed": {
        const item = isObject(p.item) ? p.item : undefined
        const itemId = typeof item?.id === "string" ? item.id : undefined
        if (!item || !itemId) return
        if (item.type === "userMessage") for (const word of [...this.#words.keys()]) word.heard(item.clientId)
        const tid = typeof p.turnId === "string" ? p.turnId : undefined
        if (tid && h.endedTurnIds.includes(tid) && !helperId) return // a late item of a finished turn
        this.#item(h, n.method, item, itemId, tid, helperId, at)
        // After the step: the watcher has to know the turn before a call in it.
        h.calls.item(n.method === "item/completed" ? "completed" : "started", item, { at: Math.min(at, this.#now()), round: c.round, startedAt: p.startedAtMs, ...(tid ? { turnId: tid } : {}), ...(helperId ? { helperId } : {}) })
        return
      }
      case "thread/closed":
      case "thread/deleted":
      case "thread/archived":
        if (!helperId) this.#forget(h, true)
        else {
          h.helpers.ended(helperId, "ended_unknown", at)
          this.#helperEnded(h, helperId, at)
        }
        return
      default:
        return
    }
  }

  #helperEnded(h: Held, helperId: string, at: number): void {
    this.#emit(h, { kind: "helper_ended", helperId }, at)
    h.calls.afterTurn(undefined, at, helperId)
  }

  /** An item's beginning or end as a step of the session, told once from whichever comes first. */
  #item(h: Held, method: "item/completed" | "item/started", item: Record<string, unknown>, itemId: string, tid: string | undefined, helperId: string | undefined, at: number): void {
    if (item.type === "fileChange" || item.type === "commandExecution") {
      // Kept for the asks: a file-change request doesn't name its files.
      h.items.set(itemId, item)
      if (h.items.size > ITEMS_REMEMBERED) h.items.delete(h.items.keys().next().value!)
    }
    this.#helperNews(h, item, at, helperId)
    if (method === "item/completed") {
      h.completed.add(itemId)
      if (item.type === "contextCompaction" && !helperId) this.#emit(h, { kind: "began", how: "condensed" }, at)
      // Its start may come after its end, or never: the step is told once, from whichever came first.
      if (h.started.has(itemId)) return
    } else if (h.started.has(itemId)) return
    h.started.add(itemId)
    const step = stepOf(item)
    if (!step) return
    if (!helperId && !h.turn) this.#turnBegan(h, tid, at)
    this.#emit(h, { kind: "step", tool: step.tool, summary: step.summary, ...(helperId ? { helperId } : {}) }, at)
  }

  /** Helpers (sub-agents): their start and end as Codex's items say. */
  #helperNews(h: Held, item: Record<string, unknown>, at: number, by: string | undefined): void {
    for (const s of helpersOf(item)) {
      const key = `helper:${s.key}`
      this.#helpers.set(s.helperId, h.id)
      // Before what is said once: a helper can be given work again within the same turn.
      if (s.what === "ended") h.helpers.ended(s.helperId, s.how ?? "ended_unknown", at)
      else if (s.what === "began" || s.runs) {
        const seen = { helperId: s.helperId, ...(s.name !== undefined ? { name: s.name } : {}), ...(by !== undefined && by !== s.helperId ? { under: by } : {}) }
        if (s.what === "began") h.helpers.runs({ ...seen, startedAt: at }, at, s.key)
        else h.helpers.runs(seen, at)
      }
      if (s.what === "seen" || h.started.has(key)) continue
      h.started.add(key)
      if (s.what === "began") this.#emit(h, { kind: "step", tool: "helper", summary: s.summary, helperId: s.helperId }, at)
      else this.#helperEnded(h, s.helperId, at)
    }
  }

  // =================================================================================================================
  // Codex's asks.

  #serverRequest(link: WayToCodex, c: Connected, r: ServerRequest): void {
    if (link.current !== c || this.#closed) return
    const w = this.#whose(link, r.params)
    if (w) w.h.lastActivity = this.#now()
    this.#asks.asked(c, r, w && { sessionId: w.h.id, ...(w.helperId !== undefined ? { helperId: w.helperId } : {}) })
  }

  /** The person's words with their no go into the turn that runs, as a message of theirs: Codex's "no" has no room for them. */
  #intoTurn(id: string, words: string): void {
    const h = this.#held.get(id)
    if (!h?.turn?.id) return
    h.link.current?.conn.request("turn/steer", { threadId: h.id, expectedTurnId: h.turn.id, input: wordsAndFiles(words, []) }, { timeoutMs: SMALL_REQUEST_MS }).catch(() => {})
  }

  #stopFor(id: string): void {
    const h = this.#held.get(id)
    if (h) void this.#interrupt(h).catch(() => {})
  }

  // =================================================================================================================
  // A terminal the server holds, joined to the same thread.

  async #showInTerminal(h: Held): Promise<void> {
    const t = this.#o.terminals
    const c = h.link.current
    if (!t || !c || c.mode !== "shared" || !c.socketPath || h.terminalId || !h.folder) return
    h.wantTerminal = false
    let prog: CodexProgram
    try {
      prog = (await h.link.program()).p
    } catch {
      return
    }
    try {
      const held = await t.start({
        agent: "codex",
        folder: h.folder,
        program: prog.command,
        // Which conversation, where it works, then the server that has it (recorded).
        args: [...(prog.args ?? []), "resume", h.id, "--cd", h.folder, "--remote", `unix://${c.socketPath}`],
        ...(prog.env ? { env: prog.env } : {}),
        startedFor: h.id,
      })
      h.terminalId = held.terminalId
      if (held.pid) h.terminalPid = held.pid
      // The watcher takes "picked up" for the end of what ran before it, and this is no new beginning: it stands before the calls that run.
      if (this.#held.get(h.id) === h) this.#emit(h, { kind: "began", how: "picked_up", ...(h.model ? { model: h.model } : {}) }, h.calls.before(this.#now()))
    } catch {
      this.#report({ kind: "codex_terminal_failed" })
    }
  }

  async #call(c: Connected, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await c.conn.request<Record<string, unknown>>(method, params, { timeoutMs: START_MS })
    return isObject(r) ? r : {}
  }
}

type DistributiveBody = AgentNews extends infer T ? (T extends unknown ? Omit<T, "agent" | "at" | "folder" | "path" | "pid" | "sessionId" | "terminalId"> : never) : never

/** Words put before a conversation without running the model. */
function backgroundItem(text: string): Record<string, unknown> {
  return { type: "message", role: "user", content: [{ type: "input_text", text }] }
}

/** A request about a session, counted, so that it isn't let go meanwhile. */
async function using<T>(h: Held, fn: () => Promise<T>): Promise<T> {
  h.using++
  try {
    return await fn()
  } finally {
    h.using--
  }
}

/** What cameras and screens make, by the alphabet. Which of them Codex takes as `localImage` isn't recorded; a drawing (`svg`) is a file to read. */
const PICTURE = /\.(bmp|gif|heic|jpe?g|png|tiff?|webp)$/i

/** The `input` of a `turn/start`. */
export function wordsAndFiles(words: string, files: string[]): unknown[] {
  const input: unknown[] = []
  if (words.length > 0 || files.length === 0) input.push({ type: "text", text: words, text_elements: [] })
  for (const f of files) {
    if (PICTURE.test(f)) input.push({ type: "localImage", path: f })
    else input.push({ type: "mention", name: f.split("/").pop() || f, path: f })
  }
  return input
}

function defaultIsRoot(): boolean {
  return typeof process.getuid === "function" && process.getuid() === 0
}
