/**
 * Several accounts for each agent (PROTOCOL §11.5, DESIGN §10.5). An account is a configuration folder of the agent's own that
 * the agent itself is signed in to. Here the folder is made, named, chosen for new sessions and taken off the list, and the agent is asked whose it
 * is. What it signs in with is never opened, copied, compared or put back.
 *
 * One place changes which account is in use: `use`, after a person's yes (TS-20). Nothing here knows of a limit or a schedule.
 */
import type { AccountsOfAgent, AgentAccount, IsolatedSignIn, SealedStatus, SharedPart } from "../../../codec/src/index.ts"
import { ACCOUNTS_ASKED_ANEW, ACCOUNTS_ASKED_EVERY, ACCOUNTS_MOST, ANSWER_WAIT, DAY, ISOLATED_GOOD_FOR, SIGN_IN_ENDS_SOON, SIGN_OUT_WAIT } from "../limits.ts"
import type { AccountAgent, AgentName, Answer, CannotAdd, Clock, FolderEnv, IsolatedBox, Picture, Report, SignInTerminals, Storage, Timer } from "../ports.ts"
import {
  ACCOUNTS_CHANGED_SINCE, ACCOUNT_GONE, ACCOUNT_NAME_LENGTH, ACCOUNT_REMOVED, FOLDER_UNREAD, INSIDE_CAN_USE_IT, NOT_ASKED_YET, NOT_STORED, SETUP_UNREAD, accountInUse, accountNameTaken, askLater, beingSignedIn,
  containersNotAsked, didntAnswer, didntSignOutOf, finishOrStop, isolatedEnded, isolatedNotSignedIn, isolatedUnknown, noIsolated, noSuchSignIn, noVolume, notSignedInTo, removesAccount, setOutside,
  signsInAgain, signsInIsolated, standsUnknown, tooManyAccounts, usesFromNow, usualFolder, usualSignedOutToo,
} from "../says.ts"
import { keyFolderId } from "../../../storage/src/index.ts"
import { newId, sha256 } from "../util.ts"
import { TOKEN_VARIABLE } from "../env.ts"
import { type AccountFolder, AccountFolders, AccountPlaces, type Added, type AgentEntry, sameName } from "./folders.ts"
import { countConversations } from "./paths.ts"
import { answerKeyQuestion } from "./key-question.ts"
import { SetupUnread, type Share, type Shares } from "./shares.ts"
import { type Place, samePlace, type SignInRun, SigningsIn } from "./signing-in.ts"

export type AccountRefused = {
  refused: "busy" | "forbidden" | "gone" | "invalid" | "machine_cannot" | "server_broke" | "stale" | "too_large"
  says: string
  retry: "later" | "no" | "now"
  field?: "accountId" | "name"
  /** For `too_large`. */
  limit?: number
}
export type Replied<T> = { ok: T } | AccountRefused
/** Whether the person said yes to exactly these words. If not, what gets them asked: handed back as `ask`. */
export type Yes<R> = (q: { kind: "isolated_signin" | "remove_account" | "replace_account" | "use_account"; says: string; warning?: string }) => R | undefined

/** The device whose person asked. */
export interface AskedBy {
  /** Absent: at the computer (the command). */
  deviceId?: string
}

type Stands = Answer & { askedAt?: number; note?: string }

export interface AgentAccountsOptions {
  clock: Clock
  timer: Timer
  report: Report
  storage: Pick<Storage, "agentFolders" | "folder">
  agents: AccountAgent[]
  terminals: SignInTerminals
  picture: Pick<Picture, "setAccounts">
  shares: Pick<Shares, "inStep" | "putIn" | "takeLinksAway">
  box?: IsolatedBox
  /** A folder of the server's own the sign-ins run in. */
  signInFolder: string
  /** What the computer is called. */
  computer: () => string
  /** The agent is used on this server at all (Codex can be turned off). */
  agentOn: (agent: AgentName) => boolean
  /** The names of the variables the server itself was started with (never their values). */
  startedWith: ReadonlySet<string>
  /** The sign-in of `signin.start` runs for this agent. */
  signInElsewhere: (agent: AgentName) => boolean
  /** Sessions running with this account now. */
  running: (agent: AgentName, accountId: string) => number
  /** Another account is in use since this moment, because a person said so. */
  switched: (agent: AgentName) => void
  /** The one in use answers for somebody else than before, though nobody switched here. */
  otherPerson: (agent: AgentName) => void
  signedIn: (agent: AgentName, place: Place) => void
  /** How long an agent has to say how it stands, for tests. */
  answerWait?: number
  /** The name of a device, for `accounts_changed.changedBy`; undefined when it isn't known (any more). */
  deviceName?: (deviceId: string) => string | undefined
  /** The names of what else Claude Code runs on, which stand in the same list (PROTOCOL §11.21). */
  otherNames?: () => readonly string[]
  /** The list of what Claude Code runs on may be another now. */
  listChanged?: (deviceId?: string) => void
  /** All of an agent's were asked how they stand. */
  looked?: (agent: AgentName) => Promise<void>
}

const no = (refused: AccountRefused["refused"], says: string, retry: AccountRefused["retry"] = "no", field?: AccountRefused["field"]): AccountRefused => ({ refused, says, retry, ...(field ? { field } : {}) })
/** A name is one line of a card. */
const LINE_BREAKS = /[\p{Cc}\u2028\u2029]/u
const REMOVED = no("gone", ACCOUNT_REMOVED)
const NOT_WRITTEN = no("server_broke", NOT_STORED, "later")
const STANDS_UNASKED: Stands = { kind: "not_known", says: NOT_ASKED_YET }
const BOX: Place = { kind: "isolated" }

export class AgentAccounts {
  readonly o: AgentAccountsOptions
  readonly index: AccountFolders
  readonly places: AccountPlaces
  readonly signings: SigningsIn
  readonly #agents: Map<AgentName, AccountAgent>
  /** How each stands, by agent and account; in memory only. */
  readonly #stands = new Map<string, Stands>()
  readonly #box = new Map<AgentName, Answer | { kind: "not_made" }>()
  readonly #boxAskedAt = new Map<AgentName, number>()
  readonly #boxCan = new Map<AgentName, { ok: true } | { ok: false; says: string } | undefined>()
  readonly #cannot = new Map<AgentName, CannotAdd | undefined>()
  readonly #asks = new Map<string, number>()
  readonly #looks = new Map<AgentName, { at: number; run?: Promise<void> }>()
  readonly #boxTold = new Set<(agent: AgentName) => void>()
  /** What was last told of each box, and the clock's next change of it. */
  readonly #boxShown = new Map<AgentName, string>()
  readonly #boxClock = new Map<AgentName, () => void>()
  readonly #boxAsks = new Map<AgentName, { began: number; answered: number }>()
  readonly #boxNow = new Map<AgentName, Promise<void>>()
  /** A sign-in of this agent is about to begin: its folder or its box is being made. */
  readonly #preparing = new Set<AgentName>()
  #n = 0
  #lock: Promise<unknown> = Promise.resolve()
  #shown = ""
  /** A change by a person is being written; what else is to be shown waits for it, else it would take the change along without its name. */
  #writing = 0
  /** What is shown just now is that change itself. */
  #itself = false
  #showAfter?: { deviceId?: string }
  #cancel?: () => void
  #stopped = false

  constructor(o: AgentAccountsOptions) {
    this.o = o
    this.index = new AccountFolders(o)
    this.places = new AccountPlaces({ storage: o.storage, usual: Object.fromEntries(o.agents.map((a) => [a.agent, a.usualFolder])) })
    this.#agents = new Map(o.agents.map((a) => [a.agent, a]))
    this.signings = new SigningsIn({
      clock: o.clock, timer: o.timer, report: o.report, terminals: o.terminals, folder: o.signInFolder, computer: o.computer,
      ask: (agent, place) => (place.kind === "isolated" ? this.#askBox(agent) : this.#ask(agent, place.accountId)),
      changed: (deviceId) => this.publish(deviceId),
      signedIn: (agent, place) => o.signedIn(agent, place),
    })
    for (const a of o.agents) this.#boxShown.set(a.agent, JSON.stringify(this.boxState(a.agent)))
  }

  /** Before anything is asked of an agent. */
  async open(): Promise<void> {
    await this.index.open()
    for (const a of this.#agents.values()) {
      // A stop while an account was being removed may have left its links.
      for (const e of this.index.get(a.agent).added) if (e.removedAt !== undefined && e.shares.some((s) => s.how === "follows")) await this.#linksAway(a.agent, e.accountId)
      await this.#inStep(a.agent)
    }
  }

  /** Asks the agents how they stand, and goes on asking each hour. */
  start(): void {
    // Which there are is known already; how they stand follows.
    this.publish()
    const again = (): void => {
      if (this.#stopped) return
      void this.look()
      this.#cancel = this.o.timer.after(ACCOUNTS_ASKED_EVERY, again)
    }
    again()
  }

  stop(): void {
    this.#stopped = true
    this.#cancel?.()
    for (const off of this.#boxClock.values()) off()
    this.signings.stop()
  }

  // ---- for other parts --------------------------------------------------------------------------------------------------

  folders(agent?: AgentName): AccountFolder[] {
    return this.places.folders(agent)
  }

  inUseId(agent: AgentName): string {
    return this.places.inUseId(agent)
  }

  startWith(agent: AgentName, accountId = this.inUseId(agent)): (AccountFolder & { env: FolderEnv }) | undefined {
    return this.places.startWith(agent, accountId)
  }

  /** Told when `boxState` is another: an answer, the container program gone or back, or the clock. */
  onBox(told: (agent: AgentName) => void): () => void {
    // Its own entry, also when one function is handed in twice.
    const f = (agent: AgentName): void => told(agent)
    this.#boxTold.add(f)
    return () => this.#boxTold.delete(f)
  }

  /** How the isolated sessions' own sign-in stands as last known, for `SealedStatus.signIn`. Asks nobody. What isn't known is never `missing`. */
  boxState(agent: AgentName): SealedStatus["signIn"] {
    const can = this.#boxCan.get(agent)
    if (!this.o.box || (this.#boxCan.has(agent) && !can)) return { state: "missing" }
    const s = this.#box.get(agent)
    if (s?.kind === "not_made") return { state: "missing" }
    if (!s || (can && !can.ok) || s.kind === "not_known") return { state: "not_known" }
    if (s.kind === "signed_out") return { state: "missing" }
    if (s.endsAt === undefined) return { state: "ready" }
    const left = s.endsAt - this.o.clock.now()
    return { state: left <= 0 ? "expired" : left <= SIGN_IN_ENDS_SOON ? "ends_soon" : "ready", endsAt: s.endsAt }
  }

  /** Tells those who listen, when it is another than they were last told; and looks again when the clock will change it. */
  #tellBox(agent: AgentName): void {
    if (this.#stopped) return
    this.#boxClock.get(agent)?.()
    this.#boxClock.delete(agent)
    const now = this.boxState(agent)
    const next = now.endsAt === undefined || now.state === "expired" ? undefined : now.state === "ready" ? now.endsAt - SIGN_IN_ENDS_SOON : now.endsAt
    // A day at the most: a timer can't be set for a month.
    if (next !== undefined) this.#boxClock.set(agent, this.o.timer.after(Math.min(DAY, Math.max(1, next - this.o.clock.now())), () => this.#tellBox(agent)))
    const text = JSON.stringify(now)
    if (this.#boxShown.get(agent) === text) return
    this.#boxShown.set(agent, text)
    this.publish()
    for (const f of [...this.#boxTold]) {
      try {
        f(agent)
      } catch {
        this.o.report({ kind: "agent_account", what: "listener_failed" })
      }
    }
  }

  box(agent: AgentName): Answer | { kind: "not_made" } {
    return this.#box.get(agent) ?? (this.index.get(agent).box ? STANDS_UNASKED : { kind: "not_made" })
  }

  /**
   * Whether a start may use the isolated sessions' own sign-in, as far as it is known; else why not and where to sign in.
   * The box itself is what counts, not our note of having made it.
   */
  boxStands(agent: AgentName): { ok: true } | { ok: false; says: string } {
    const word = this.#word(agent)
    const can = this.#boxCan.get(agent)
    if (!this.o.box || (this.#boxCan.has(agent) && !can)) return { ok: false, says: noIsolated(this.o.computer()) }
    const unknown = (why: string): { ok: false; says: string } => ({ ok: false, says: isolatedUnknown(word, why) })
    if (can && !can.ok) return unknown(can.says)
    const s = this.#box.get(agent) ?? STANDS_UNASKED
    if (s.kind === "signed_in") return s.endsAt !== undefined && s.endsAt <= this.o.clock.now() ? { ok: false, says: isolatedEnded(word) } : { ok: true }
    if (s.kind === "not_known") return unknown(s.says)
    return { ok: false, says: isolatedNotSignedIn(word) }
  }

  /** Asks the box before a start: when the last answer is ten minutes old, or wasn't yes and is ten seconds old. Shared. */
  boxNow(agent: AgentName): Promise<void> {
    const running = this.#boxNow.get(agent)
    if (running) return running
    const at = this.#boxAskedAt.get(agent)
    if (!this.o.box || this.#stopped || (at !== undefined && this.o.clock.now() - at < (this.boxStands(agent).ok ? ISOLATED_GOOD_FOR : ACCOUNTS_ASKED_ANEW))) return Promise.resolve()
    const run = this.#canBox(agent).then(async (can) => {
      if (can?.ok) await this.#askBox(agent)
      else this.publish()
    }).finally(() => this.#boxNow.delete(agent))
    this.#boxNow.set(agent, run)
    return run
  }

  async #canBox(agent: AgentName): Promise<{ ok: true } | { ok: false; says: string } | undefined> {
    const can = await this.o.box!.can(agent).catch(() => ({ ok: false as const, says: containersNotAsked(this.o.computer()) }))
    this.#boxCan.set(agent, can)
    this.#tellBox(agent)
    return can
  }

  // ---- asking --------------------------------------------------------------------------------------------------------------

  /** Asks how all stand: not again right after the last time, one agent after another. A page was opened, a sign-out happened, an hour is over. */
  async look(only?: AgentName, now = false): Promise<void> {
    for (const a of this.#agents.values()) {
      if ((only && a.agent !== only) || !this.o.agentOn(a.agent)) continue
      const l = this.#looks.get(a.agent)
      if (l?.run) {
        await l.run
        if (!now) continue
      } else if (!now && l && this.o.clock.now() - l.at < ACCOUNTS_ASKED_ANEW) continue
      const run = this.#lookAt(a.agent)
      this.#looks.set(a.agent, { at: this.o.clock.now(), run })
      await run.finally(() => this.#looks.set(a.agent, { at: this.o.clock.now() }))
    }
  }

  async #lookAt(agent: AgentName): Promise<void> {
    await this.#inStep(agent)
    const cannot = await this.#cannotAdd(agent)
    if (cannot?.why !== "not_installed") for (const id of this.#listed(agent)) if (!this.#stopped) await this.#ask(agent, id)
    if (this.o.box && !this.#stopped && (await this.#canBox(agent))?.ok) await this.#askBox(agent)
    if (!this.#stopped) await this.o.looked?.(agent)
    this.publish()
  }

  async #ask(agent: AgentName, accountId: string, deviceId?: string): Promise<Answer> {
    const key = `${agent}/${accountId}`
    const n = ++this.#n
    const start = this.startWith(agent, accountId)
    const a = this.#agents.get(agent)!
    let s: Answer
    if (!start) return { kind: "not_known", says: ACCOUNT_REMOVED }
    if (!start.usual && !(await this.index.there(agent, accountId))) s = { kind: "not_known", says: FOLDER_UNREAD }
    else s = await a.ask(start.env, this.o.answerWait ?? ANSWER_WAIT).catch(() => ({ kind: "not_known" as const, says: didntAnswer(a.word) }))
    // A question asked later has been answered already.
    if ((this.#asks.get(key) ?? 0) > n) return s
    this.#asks.set(key, n)
    const before = this.#stands.get(key)
    this.#stands.set(key, { ...s, askedAt: this.o.clock.now() })
    if (accountId === this.inUseId(agent) && before?.kind === "signed_in" && s.kind === "signed_in" && before.whose !== undefined && s.whose !== undefined && before.whose !== s.whose) this.o.otherPerson(agent)
    this.publish(deviceId)
    return s
  }

  async #askBox(agent: AgentName): Promise<Answer | { kind: "not_made" }> {
    const asks = this.#boxAsks.get(agent) ?? { began: 0, answered: 0 }
    this.#boxAsks.set(agent, asks)
    const n = ++asks.began
    const s = this.o.box ? await this.o.box.ask(agent, this.o.answerWait ?? ANSWER_WAIT).catch(() => ({ kind: "not_known" as const, says: didntAnswer(this.#word(agent)) })) : { kind: "not_made" as const }
    // A question asked later has been answered already.
    if (asks.answered > n) return s
    asks.answered = n
    this.#box.set(agent, s)
    this.#boxAskedAt.set(agent, this.o.clock.now())
    this.publish()
    this.#tellBox(agent)
    return s
  }

  async #cannotAdd(agent: AgentName): Promise<CannotAdd | undefined> {
    const a = this.#agents.get(agent)!
    let c = await a.cannot().catch((): CannotAdd | undefined => undefined)
    const outside = [a.variable, ...(agent === "claude_code" ? [TOKEN_VARIABLE] : [])].find((v) => this.o.startedWith.has(v))
    if (outside && c?.why !== "not_installed" && c?.why !== "too_old") c = { why: "set_outside", says: setOutside(outside) }
    this.#cannot.set(agent, c)
    return c
  }

  // ---- showing -------------------------------------------------------------------------------------------------------------

  list(): AccountsOfAgent[] {
    return [...this.#agents.values()].filter((a) => this.o.agentOn(a.agent)).map((a) => this.#listOf(a.agent))
  }

  revision(agent: AgentName): string {
    const e = this.index.get(agent)
    return `ac-${sha256(JSON.stringify([agent, e.inUseId, e.usual.name, e.added.filter((a) => a.removedAt === undefined && a.runsOn === undefined).map((a) => [a.accountId, a.name])])).slice(0, 16)}`
  }

  #listOf(agent: AgentName): AccountsOfAgent {
    const e = this.index.get(agent)
    const cannot = this.#cannot.get(agent)
    const all = [{ ...e.usual, usual: true } as { usual: boolean } & Partial<Added> & AgentEntry["usual"], ...e.added.filter((a) => a.removedAt === undefined && a.runsOn === undefined).map((a) => ({ ...a, usual: false }))]
    const accounts = all.map((x): AgentAccount => {
      const s = this.#stands.get(`${agent}/${x.accountId}`) ?? STANDS_UNASKED
      const signingIn = this.signings.at(agent, { kind: "account", accountId: x.accountId })
      return {
        accountId: x.accountId, name: x.name, usual: x.usual, main: e.mainId === x.accountId, inUse: e.inUseId === x.accountId,
        ...stands(s), ...(s.note ? { says: s.note } : {}), ...(s.askedAt !== undefined ? { askedAt: s.askedAt } : {}),
        running: this.o.running(agent, x.accountId),
        folder: x.usual ? this.#agents.get(agent)!.usualFolder : this.#abs(agent, x.accountId),
        shares: x.shares ?? [],
        ...(x.addedAt !== undefined ? { addedAt: x.addedAt } : {}), ...(x.latestUseAt !== undefined ? { latestUseAt: x.latestUseAt } : {}),
        ...(signingIn ? { signingIn } : {}),
      }
    }).sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name) || (a.accountId < b.accountId ? -1 : 1))
    const isolated = this.#isolated(agent)
    return {
      agent, revision: this.revision(agent), accounts: cannot?.why === "not_installed" ? [] : accounts, ...(isolated ? { isolated } : {}),
      canAdd: cannot ? { possible: false, why: cannot.why, says: cannot.says } : { possible: true },
    }
  }

  #isolated(agent: AgentName): IsolatedSignIn | undefined {
    const can = this.#boxCan.get(agent)
    if (!can) return undefined
    const s = this.box(agent)
    const signingIn = this.signings.at(agent, BOX)
    const askedAt = this.#boxAskedAt.get(agent)
    const asked = askedAt !== undefined ? { askedAt } : {}
    return {
      ...(s.kind === "not_made" ? { state: "not_made" as const } : can.ok && s.kind === "signed_in" && s.endsAt !== undefined && s.endsAt <= this.o.clock.now() ? { state: "signed_out" as const, endsAt: s.endsAt, ...asked } : !can.ok ? { state: "not_known" as const, says: can.says } : { ...stands(s), ...asked }),
      ...(signingIn ? { signingIn } : {}),
    }
  }

  /** Shows what has changed. `deviceId`: a device's person changed it (TS-19); left out for what the agents, the clock or the computer did. */
  publish(deviceId?: string): void {
    if (this.#stopped) return
    if (this.#writing > 0 && !this.#itself) {
      const who = deviceId ?? this.#showAfter?.deviceId
      this.#showAfter = who === undefined ? {} : { deviceId: who }
      return
    }
    this.o.listChanged?.(deviceId)
    const list = this.list()
    const text = JSON.stringify(list)
    if (text === this.#shown) return
    this.#shown = text
    const by = deviceId === undefined ? undefined : this.o.deviceName?.(deviceId)
    if (by === undefined) this.o.picture.setAccounts(list)
    else this.o.picture.setAccounts(list, by)
  }

  /** While `fn` writes a person's change and shows it, nothing else is shown. */
  async #whileWriting<T>(fn: () => Promise<T>): Promise<T> {
    this.#writing++
    try {
      return await fn()
    } finally {
      const after = this.#showAfter
      if (--this.#writing === 0 && after) {
        this.#showAfter = undefined
        this.publish(after.deviceId)
      }
    }
  }

  /** `fn` shows the change that is being written. */
  #asItself<T>(fn: () => T): T {
    this.#itself = true
    try {
      return fn()
    } finally {
      this.#itself = false
    }
  }

  // ---- the requests (`handlers.ts`), and the command's ---------------------------------------------------------------------

  async add(req: { agent: AgentName; name: string; shares: SharedPart[] } & AskedBy): Promise<Replied<{ accountId: string; attemptId: string }>> {
    const { agent } = req
    const name = req.name.trim()
    const parts = [...new Set(req.shares)]
    const cannot = await this.#cannotAdd(agent)
    this.publish()
    return this.#alone(() => this.#whileWriting(async () => {
      const wrong = this.#nameWrong(agent, name)
      if (wrong) return wrong
      if (this.#listed(agent).length >= ACCOUNTS_MOST) return { ...no("too_large", tooManyAccounts(this.#word(agent))), limit: ACCOUNTS_MOST }
      if (cannot) return no("machine_cannot", cannot.says)
      const busy = this.#busy(agent)
      if (busy) return no("busy", finishOrStop(this.#word(agent)), "later")
      const run = this.#agents.get(agent)!.signIn()
      if (!run) return no("machine_cannot", noSuchSignIn(this.#word(agent)))
      const accountId = newId("ac")
      let shares: Share[] = []
      this.#preparing.add(agent)
      try {
        await this.index.make(agent, accountId)
        if (parts.length > 0) shares = await this.o.shares.putIn({ agent, usual: this.#agents.get(agent)!.usualFolder, folder: this.#abs(agent, accountId), parts })
        await this.index.change(agent, (e) => void e.added.push({ accountId, name, shares, addedAt: this.o.clock.now() }))
      } catch (e) {
        await this.index.unmake(agent, accountId)
        if (e instanceof SetupUnread) {
          this.o.report({ kind: "agent_account", what: "not_shared" })
          return no("machine_cannot", SETUP_UNREAD)
        }
        this.o.report({ kind: "store_failed", what: "accounts" })
        return NOT_WRITTEN
      } finally {
        this.#preparing.delete(agent)
      }
      // Nothing is waited for from here on, so no other sign-in can come between.
      this.o.report({ kind: "agent_account", what: "added" })
      this.#stands.set(`${agent}/${accountId}`, { kind: "signed_out" })
      const attemptId = this.#begin(agent, { kind: "account", accountId }, run, req)
      return { ok: { accountId, attemptId } }
    }))
  }

  async signIn<R>(req: { agent: AgentName; where: Place } & AskedBy, yes: Yes<R>): Promise<Replied<{ attemptId: string }> | { ask: R }> {
    const { agent, where } = req
    const running = this.signings.running(agent)
    if (running && samePlace(running.place, where)) return { ok: { attemptId: running.attemptId } }
    if (where.kind === "isolated") return this.#signInIsolated(agent, yes, req)
    const start = this.#account(agent, where.accountId)
    const gone = no("gone", ACCOUNT_GONE)
    if (!start) return gone
    if (this.#busy(agent)) return this.#busy(agent)!
    const s = await this.#ask(agent, where.accountId)
    if (s.kind !== "signed_out") {
      const ask = yes({ kind: "replace_account", says: s.kind === "signed_in" ? signsInAgain(start.name, s.whose, this.o.running(agent, where.accountId)) : standsUnknown(start.name) })
      if (ask !== undefined) return { ask }
    }
    return this.#alone(async () => {
      if (!this.startWith(agent, where.accountId) || !(start.usual || (await this.index.there(agent, where.accountId)))) return gone
      const run = this.#agents.get(agent)!.signIn()
      if (!run) return no("machine_cannot", noSuchSignIn(this.#word(agent)))
      return this.#busy(agent) ?? { ok: { attemptId: this.#begin(agent, where, run, req) } }
    })
  }

  /** The isolated sessions' own sign-in: whether it can run, and the yes it always needs. */
  async #signInIsolated<R>(agent: AgentName, yes: Yes<R>, by: AskedBy): Promise<Replied<{ attemptId: string }> | { ask: R }> {
    const word = this.#word(agent)
    const can = await this.o.box?.can(agent).catch(() => ({ ok: false as const, says: containersNotAsked(this.o.computer()) }))
    if (!can) return no("machine_cannot", noIsolated(this.o.computer()))
    if (!can.ok) return no("machine_cannot", can.says)
    if (this.#busy(agent)) return this.#busy(agent)!
    const ask = yes({ kind: "isolated_signin", says: signsInIsolated(word, this.o.computer()), warning: INSIDE_CAN_USE_IT })
    if (ask !== undefined) return { ask }
    return this.#alone(async () => {
      if (this.#busy(agent)) return this.#busy(agent)!
      let run: Omit<Awaited<ReturnType<IsolatedBox["signIn"]>>, "volume">
      this.#preparing.add(agent)
      try {
        const { volume, ...rest } = await this.o.box!.signIn(agent)
        const now = this.o.clock.now()
        await this.index.change(agent, (e) => void (e.box = { volume, madeAt: e.box?.volume === volume ? e.box.madeAt : now, saidYesAt: now }))
        this.#boxCan.set(agent, can)
        this.#tellBox(agent)
        run = rest
      } catch {
        this.o.report({ kind: "store_failed", what: "accounts" })
        return no("server_broke", noVolume(this.o.computer()), "later")
      } finally {
        this.#preparing.delete(agent)
      }
      return { ok: { attemptId: this.#begin(agent, BOX, { ...run, hosts: this.#agents.get(agent)!.signIn()?.hosts ?? [] }, by) } }
    })
  }

  stopSignIn(attemptId: string, deviceId?: string): { done: true; already: boolean } {
    return { done: true, already: !this.signings.stopAttempt(attemptId, deviceId) }
  }

  async use<R>(req: { agent: AgentName; accountId: string; basedOn: string; deviceId?: string }, yes: Yes<R>): Promise<Replied<{ done: true; already: boolean; running: number }> | { ask: R }> {
    const { agent, accountId } = req
    const start = this.#account(agent, accountId)
    if (!start) return REMOVED
    const seen = (): AccountRefused | undefined => (this.revision(agent) === req.basedOn ? undefined : no("stale", ACCOUNTS_CHANGED_SINCE, "now"))
    if (this.inUseId(agent) === accountId && this.newOn(agent) === undefined) return { ok: { done: true, already: true, running: this.#others(agent, accountId).n } }
    const cannot = await this.#cannotAdd(agent)
    if (cannot) return no("machine_cannot", cannot.says)
    const old = seen()
    if (old) return old
    // Asked of the agent for the question, and once more after the yes, right before (TS-17).
    const s = await this.#ask(agent, accountId)
    const word = this.#word(agent)
    if (s.kind === "signed_out") return no("invalid", notSignedInTo(word, start.name), "no", "accountId")
    if (s.kind === "not_known") return no("invalid", askLater(word, start.name), "later", "accountId")
    const ask = yes({ kind: "use_account", says: this.#others(agent, accountId).says(start.name) })
    if (ask !== undefined) return { ask }
    return this.#alone(async () => {
      if (!this.startWith(agent, accountId)) return REMOVED
      const changed = seen()
      if (changed) return changed
      const running = this.#others(agent, accountId).n
      const now = this.o.clock.now()
      const other = this.inUseId(agent) !== accountId
      const wrote = await this.#write(agent, req.deviceId, (e) => {
        e.inUseId = accountId
        delete e.newOn
        const a = e.added.find((x) => x.accountId === accountId)
        if (a) a.latestUseAt = now
      })
      if (!wrote) return NOT_WRITTEN
      this.o.report({ kind: "agent_account", what: "in_use" })
      if (other) this.o.switched(agent)
      return { ok: { done: true, already: false, running } }
    })
  }

  async rename(req: { agent: AgentName; accountId: string; name: string; deviceId?: string }): Promise<Replied<{ done: true; already: boolean }>> {
    const name = req.name.trim()
    return this.#alone(async () => {
      const start = this.#account(req.agent, req.accountId)
      if (!start) return REMOVED
      if (start.name === name) return { ok: { done: true, already: true } }
      const wrong = this.#nameWrong(req.agent, name, req.accountId)
      if (wrong) return wrong
      const wrote = await this.#write(req.agent, req.deviceId, (e) => void ((start.usual ? e.usual : e.added.find((a) => a.accountId === req.accountId)!).name = name))
      return wrote ? { ok: { done: true, already: false } } : NOT_WRITTEN
    })
  }

  async setMain(req: { agent: AgentName; accountId: string; deviceId?: string }): Promise<Replied<{ done: true; already: boolean }>> {
    return this.#alone(async () => {
      if (!this.#account(req.agent, req.accountId)) return REMOVED
      const e = this.index.get(req.agent)
      if (e.mainId === req.accountId) return { ok: { done: true, already: true } }
      return (await this.#write(req.agent, req.deviceId, (x) => void (x.mainId = req.accountId))) ? { ok: { done: true, already: false } } : NOT_WRITTEN
    })
  }

  async remove<R>(req: { agent: AgentName; accountId: string; deviceId?: string }, yes: Yes<R>): Promise<Replied<{ done: true; already: boolean }> | { ask: R }> {
    const { agent, accountId } = req
    const a = this.#agents.get(agent)!
    const cannot = (): { ok: { done: true; already: true } } | AccountRefused | undefined => {
      const e = this.index.get(agent)
      if (accountId === e.usual.accountId) return no("forbidden", usualFolder(a.word))
      const x = e.added.find((y) => y.accountId === accountId && y.runsOn === undefined)
      if (!x) return no("invalid", ACCOUNT_GONE, "no", "accountId")
      if (x.removedAt !== undefined) return { ok: { done: true, already: true } }
      if (e.inUseId === accountId || this.o.running(agent, accountId) > 0) return no("busy", accountInUse(x.name))
      const s = this.signings.running(agent)
      if (s?.place.kind === "account" && s.place.accountId === accountId) return no("busy", finishOrStop(a.word), "later")
      return undefined
    }
    const first = cannot()
    if (first) return first
    return this.#alone(async () => {
      const again = cannot()
      if (again) return again
      const ask = yes({ kind: "remove_account", says: removesAccount(a.word, this.startWith(agent, accountId)!.name, await countConversations(agent, this.#abs(agent, accountId))) })
      if (ask !== undefined) return { ask }
      const { name, env } = this.startWith(agent, accountId)!
      const usual = this.index.get(agent).usual.accountId
      // A folder somebody deleted has nothing to sign out of; the agent would only make it anew.
      if (await this.index.there(agent, accountId)) {
        let s = await this.#ask(agent, accountId)
        if (s.kind !== "signed_out") {
          // Not measured yet: whether signing out here touches the usual folder's sign-in. It is asked before and after.
          const before = await this.#ask(agent, usual)
          await a.signOut(env, SIGN_OUT_WAIT).catch(() => undefined)
          s = await this.#ask(agent, accountId, req.deviceId)
          const after = await this.#ask(agent, usual)
          if (before.kind === "signed_in" && after.kind === "signed_out") {
            const key = `${agent}/${usual}`
            this.#stands.set(key, { ...this.#stands.get(key)!, note: usualSignedOutToo(a.word, name) })
            this.o.report({ kind: "agent_account", what: "usual_signed_out_too" })
          }
        }
        if (s.kind !== "signed_out") {
          this.publish()
          return no("server_broke", didntSignOutOf(a.word, name), "now")
        }
      }
      // A session may have begun with it while the agent was signing out: it is signed out then, and still listed.
      const late = cannot()
      if (late) return late
      const wrote = await this.#write(agent, req.deviceId, (e) => {
        if (e.mainId === accountId) e.mainId = usual
        e.added.find((x) => x.accountId === accountId)!.removedAt = this.o.clock.now()
      })
      if (!wrote) return NOT_WRITTEN
      this.#stands.delete(`${agent}/${accountId}`)
      await this.#linksAway(agent, accountId)
      this.o.report({ kind: "agent_account", what: "removed" })
      return { ok: { done: true, already: false } }
    })
  }

  // ---- what else Claude Code runs on (PROTOCOL §11.21, DESIGN §10.37) ------------------------------------------------------

  /** What new sessions start on where that isn't the account in use: a provider's id. */
  newOn(agent: AgentName): string | undefined {
    return this.index.get(agent).newOn
  }

  /** New sessions start on this from now on; with a provider the account in use stays the one it is. False: it couldn't be written. */
  startOn(agent: AgentName, on: { providerId: string } | { accountId: string }, deviceId?: string): Promise<boolean> {
    return this.#alone(() => this.#write(agent, deviceId, (e) => {
      if ("providerId" in on) return void (e.newOn = on.providerId)
      e.inUseId = on.accountId
      delete e.newOn
    }))
  }
  /** Why another one can't be chosen here at all. */
  async cannotChoose(agent: AgentName): Promise<string | undefined> {
    return (await this.#cannotAdd(agent))?.says
  }

  /** What a start with a key for Anthropic gets: a folder of its own, made where there is none, with the usual setup in it and Claude Code's question about the key answered. */
  async keyFolder(providerId: string, name: string, key: string): Promise<AccountFolder & { env: FolderEnv }> {
    const agent = "claude_code"
    const accountId = keyFolderId(providerId)
    await this.#alone(async () => {
      const e = this.index.get(agent).added.find((a) => a.accountId === accountId)
      const usual = this.#agents.get(agent)!.usualFolder
      const there = await this.index.there(agent, accountId)
      let shares: Share[] | undefined
      if (!there || !e) {
        if (!there) await this.index.make(agent, accountId)
        // Without some of the usual setup it is still what was chosen: what can't be read is left out.
        if (!there) shares = await this.o.shares.putIn({ agent, usual, folder: this.#abs(agent, accountId), parts: ["instructions", "settings", "skills", "tool_servers"] }).catch((err: unknown) => {
          this.o.report({ kind: "agent_account", what: "not_shared" })
          if (!(err instanceof SetupUnread)) throw err
          return []
        })
      }
      if (!e || e.name !== name || e.removedAt !== undefined || shares) {
        await this.index.change(agent, (x) => {
          const now = x.added.find((a) => a.accountId === accountId)
          if (!now) return void x.added.push({ accountId, name, shares: shares ?? [], addedAt: this.o.clock.now(), runsOn: providerId })
          now.name = name
          if (shares) now.shares = shares
          delete now.removedAt
        })
      }
    })
    await answerKeyQuestion(this.#abs(agent, accountId), key)
    return this.startWith(agent, accountId)!
  }

  /** Its key is gone. The folder stays, since conversations are in it. */
  async keyFolderGone(providerId: string): Promise<void> {
    const agent = "claude_code"
    const accountId = keyFolderId(providerId)
    await this.#alone(async () => {
      if (!this.index.get(agent).added.some((a) => a.accountId === accountId && a.removedAt === undefined)) return
      await this.index.change(agent, (e) => void (e.added.find((a) => a.accountId === accountId)!.removedAt = this.o.clock.now())).then(() => this.#linksAway(agent, accountId), () => this.o.report({ kind: "store_failed", what: "accounts" }))
    })
  }

  // ---- inside --------------------------------------------------------------------------------------------------------------

  /** An account a person can choose, sign in to or name. */
  #account(agent: AgentName, accountId: string): (AccountFolder & { env: FolderEnv }) | undefined {
    const f = this.startWith(agent, accountId)
    return f?.runsOn === undefined ? f : undefined
  }

  has(agent: string): agent is AgentName {
    return this.#agents.has(agent as AgentName)
  }

  #word(agent: AgentName): string {
    return this.#agents.get(agent)?.word ?? "The agent"
  }

  #abs(agent: AgentName, accountId: string): string {
    return this.index.abs(agent, accountId)
  }

  #listed(agent: AgentName): string[] {
    return this.folders(agent).filter((f) => !f.removed && f.runsOn === undefined).map((f) => f.accountId)
  }

  #nameWrong(agent: AgentName, name: string, but?: string): AccountRefused | undefined {
    if (name === "" || LINE_BREAKS.test(name)) return no("invalid", ACCOUNT_NAME_LENGTH, "no", "name")
    const others = [...this.folders(agent).filter((f) => !f.removed && f.runsOn === undefined && f.accountId !== but).map((f) => f.name), ...(agent === "claude_code" ? this.o.otherNames?.() ?? [] : [])]
    const other = others.find((n) => sameName(n) === sameName(name))
    return other === undefined ? undefined : no("invalid", accountNameTaken(other), "no", "name")
  }

  /** A sign-in of this agent runs here, or is about to. */
  signingIn(agent: AgentName): boolean {
    return this.signings.running(agent) !== undefined || this.#preparing.has(agent)
  }

  #busy(agent: AgentName): AccountRefused | undefined {
    if (!this.signingIn(agent) && !this.o.signInElsewhere(agent)) return undefined
    return no("busy", beingSignedIn(this.#word(agent)), "later")
  }

  #begin(agent: AgentName, place: Place, run: SignInRun, by: AskedBy): string {
    const env = place.kind === "account" ? { ...run.env, ...this.startWith(agent, place.accountId)!.env } : run.env
    return this.#asItself(() => this.signings.start(agent, place, { ...run, env }, by.deviceId))
  }

  /** How many run with other accounts than this one, and the words that say they stay there. */
  #others(agent: AgentName, accountId: string): { n: number; says: (name: string) => string } {
    const with_ = this.folders(agent).filter((f) => f.runsOn === undefined && f.accountId !== accountId).map((f) => ({ name: f.name, n: this.o.running(agent, f.accountId) })).filter((x) => x.n > 0)
    const n = with_.reduce((s, x) => s + x.n, 0)
    return { n, says: (name) => usesFromNow(name, with_.map((x) => x.name), n) }
  }

  #write(agent: AgentName, deviceId: string | undefined, fn: (e: AgentEntry) => void): Promise<boolean> {
    return this.#whileWriting(async () => {
      try {
        await this.index.change(agent, fn)
        this.#asItself(() => this.publish(deviceId))
        return true
      } catch {
        this.o.report({ kind: "store_failed", what: "accounts" })
        return false
      }
    })
  }

  async #linksAway(agent: AgentName, accountId: string): Promise<void> {
    await this.o.shares.takeLinksAway({ agent, usual: this.#agents.get(agent)!.usualFolder, folder: this.#abs(agent, accountId) }).catch(() => this.o.report({ kind: "agent_account", what: "links_left" }))
  }

  /** Skills that came or went in the usual folder come and go in those that share them. */
  async #inStep(agent: AgentName): Promise<void> {
    for (const e of this.index.get(agent).added) {
      const parts = e.shares.filter((s) => s.how === "follows").map((s) => s.part)
      if (e.removedAt !== undefined || parts.length === 0 || !(await this.index.there(agent, e.accountId))) continue
      await this.o.shares.inStep({ agent, usual: this.#agents.get(agent)!.usualFolder, folder: this.#abs(agent, e.accountId), parts: parts as SharedPart[], still: () => this.index.get(agent).added.some((x) => x.accountId === e.accountId && x.removedAt === undefined) }).catch(() => this.o.report({ kind: "agent_account", what: "not_shared" }))
    }
  }

  /** Right before a start: what its accounts share is brought in step. */
  async beforeStart(agent: AgentName): Promise<void> {
    await this.#inStep(agent)
  }

  /** How it stands as last heard; asks nobody. */
  standsNow(agent: AgentName, accountId: string): Answer {
    return this.#stands.get(`${agent}/${accountId}`) ?? STANDS_UNASKED
  }

  /** What changes the list goes one after another. */
  #alone<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#lock.then(fn)
    this.#lock = run.catch(() => undefined)
    return run
  }
}

function stands(s: Answer): Pick<AgentAccount, "endsAt" | "plan" | "says" | "whose"> & { state: "not_known" | "signed_in" | "signed_out" } {
  if (s.kind === "not_known") return { state: "not_known", says: s.says.slice(0, 300) }
  if (s.kind === "signed_out") return { state: "signed_out" }
  return { state: "signed_in", ...(s.whose ? { whose: s.whose } : {}), ...(s.plan ? { plan: s.plan } : {}), ...(s.endsAt !== undefined ? { endsAt: s.endsAt } : {}) }
}
