/**
 * The sessions: which there are, what each does, and everything the others need to know of one (DESIGN §4.3, §10.4).
 *
 * Four things are watched, each by its own part: the computer's processes, the agents' folders, Claude Code's jobs, and the terminals the
 * server holds (`watch/`). `Carriers` puts together who carries which session, `decide` alone says what it does, and from here it is put on
 * its card, once and whole. The agents' own word comes with `hear`, in any order.
 */
import type { SessionActivity, SessionMove, SessionStop, ShortText, StartedBy } from "../../codec/src/index.ts"
import type { AccountHere } from "../../conversations/src/index.ts"
import type { AwaitedStore, KeptMessagesStore, RedirectsStore, SessionsStateStore, WaitingStore } from "../../storage/src/index.ts"
import { lowerId, readRowId, type AccountFolder } from "./accounts.ts"
import { readHead } from "./agent-files.ts"
import { stateWith } from "./awaited.ts"
import { Calls } from "./calls.ts"
import { agentTime, isOlder, otherName, shortId, turnNow, workingWord } from "./card.ts"
import { Carriers } from "./carriers.ts"
import type { Computer } from "./computer.ts"
import { decide, later, newest, type Claim, type Decided, type Decision } from "./decide.ts"
import { isolatedNow, isolatedPart } from "./isolated-part.ts"
import {
  CLEAR_FOLLOWED_FOR, CLOCKS_APART, COMPUTER_WENT_DOWN_FOR, FOLDERS_EVERY, LEFT_LIST_EVERY, OPEN_NOTED_EVERY, PROCESSES_EVERY, PROCESSES_EVERY_WITH_CALLS, READ_AT_ONCE, RESTING_LISTED_FOR,
} from "./limits.ts"
import { Names, type RenameAnswer } from "./names.ts"
import {
  errorName, storageWhy, whole, type AccountsSource, type AgentFolders, type AgentKind, type Clock, type Conversations, type GoBetweens, type HeldTerminal, type LineSource, type RecordSource, type Report,
  type RepoSource, type Said, type SaidHelper, type ShownIn, type StepsSource, type TasksSource, type Terminals, type Timer, type TimesSource, type ToolCallsSource, type Typing,
} from "./ports.ts"
import { atOf, lastActivityOf, type News, type Dossier } from "./dossier.ts"
import { RepoKeeper, type FolderUse } from "./repo-facts.ts"
import { goBetweensThere, helpersSaid, lookAtFlows, seenHelpers, type Behind } from "./seen-helpers.ts"
import type { AgentNews, Known, Parts, PictureSink, Sessions, StartedWho, TasksNews, ToolCallNews } from "./sessions.ts"
import { Shared } from "./shared.ts"
import { Since } from "./since.ts"
import { Moves, startedByOf, Starters } from "./starters.ts"
import { leftOutSays, passingActivity, passingSummary } from "./passing.ts"
import { buildActivity, buildSummary, helpersShown, modelFromOk, providerOk, scheduleIdOk, type Place } from "./summary.ts"
import { Table } from "./table.ts"
import { namesOf } from "./tool-calls.ts"
import { Waiting } from "./waiting.ts"
import { Folders } from "./watch/folders.ts"
import { jobFailed, jobRuns, Jobs } from "./watch/jobs.ts"
import { Processes } from "./watch/processes.ts"
import { HeldTerminals } from "./watch/terminals.ts"

export interface WatcherOptions {
  clock: Clock
  timer: Timer
  report: Report
  computer: Computer
  folders: AgentFolders
  accounts: AccountsSource
  conversations: Conversations
  times: TimesSource
  callsOut: ToolCallsSource
  /** What runs beside each session's turn, and what helpers and agent programs did last. */
  tasks: TasksSource
  steps: StepsSource
  terminals: Terminals
  /** The berths keep which session each terminal shows, for the next start of the server. */
  berths?: ShownIn
  /** Types into a terminal, and asks `stillShows` before every key. */
  typing: Typing
  storage: { redirects: RedirectsStore; sessionsState: SessionsStateStore; kept: KeptMessagesStore; awaited: AwaitedStore; waiting: WaitingStore }
  repo: RepoSource
  line: LineSource
  records: RecordSource
  goBetweens: GoBetweens
  picture: PictureSink
  /** Folders where the server's own look-ups run: nothing there is ever a person's session (AS-34). */
  hiddenFolders?: string[]
  /** Another way to say a session is a look-up of the server's (marked ids). */
  isHidden?: (s: { agent: AgentKind; sessionId: string; folder?: string }) => boolean
  /** Whether a project folder opens from a device. */
  folderAccess: (folder: string) => "ask_first" | "closed" | "open"
  /** The installed version of an agent, to tell a job that runs an older one. */
  installedVersion?: (agent: AgentKind) => string | undefined
  /** A session ended before it took the name asked for: a line in its chat says so. */
  nameNotTaken?: (sessionId: string, name: string) => void
  /** Something of a session's card couldn't be sent and was left out: for the person, once each time it is another thing. */
  leftOut?: (says: string) => void
  /** After so long Claude Code moves a call to the background, where `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` says another time. */
  toolCallsMoveAfterMs?: number
}

type Gone = Parameters<PictureSink["removeSession"]>[1]

/** What the board needs of a session beside its card, listed or not. */
export interface UnderSession {
  at: ReturnType<typeof atOf>
  /** As its conversation has them, with what was seen of them since. */
  helpers: SaidHelper[]
  alive: boolean | undefined
  lastAliveAt?: number
  /** When it began, as well as can be told. */
  beganAt: number
  turnEndedAt?: number
  /** Changes when something was heard of it. */
  moved: string
  /** How its last turn ended, for one taken off the list. */
  saidOutcome: "done" | "failed" | "stopped"
  sealedEnd?: Parts["sealedEnd"]
  notItsOwnProvider: boolean
  /** Its isolated part, guarded. */
  sealed?: Parts["sealed"]
  /** What its helpers were last heard to do, as the activity shows it. */
  doing: ReadonlyMap<string, ShortText>
  /** Those of its helpers that only carry a report which is there already. */
  behind: ReadonlyMap<string, Behind>
}

/** What the request handlers need of a session, listed or not; `folder`, `configDir` and `argv` also whoever answers `session.rules`. */
export interface SessionDetail {
  id: string
  agent: AgentKind
  known?: Known
  said?: Said
  alive: boolean | undefined
  jobId?: string
  jobRunning: boolean
  argv?: string[]
  configDir?: string
  folder?: string
  lastAliveAt?: number
  accountId?: string
}

export class Watcher implements Sessions {
  readonly #o: WatcherOptions
  readonly #report: Report
  readonly #shared: Shared
  readonly #processes: Processes
  readonly #folders: Folders
  readonly #jobs: Jobs
  readonly #terminals: HeldTerminals
  readonly #table: Table
  readonly #carriers: Carriers
  readonly #calls: Calls
  readonly #waiting: Waiting
  readonly #starters: Starters
  readonly #names: Names
  readonly #repo: RepoKeeper
  readonly #listeners = new Set<(id: string, now: Known | null) => void>()
  /** Sessions called otherwise since a moment: what the storage still has under the old name. Null: it has nothing of it. */
  readonly #renamed = new Map<string, string | null>()
  #bootId = "unknown"
  #started = false
  #stopped = false
  /** Everything was read once: a session without a file is a new one from here on. */
  #ready = false
  #cancel: (() => void)[] = []
  readonly #since: Since
  #rebootCandidates = new Set<string>()
  readonly #forgetting = new Set<string>()
  #foldersAt = -Infinity
  #listNotedAt = -Infinity
  #round?: Promise<void>
  #soon?: Promise<void>
  #pollCancel?: () => void
  #again?: { at: number; cancel: () => void }
  #afterStoreQueued = false
  /** Terminals somebody said who started them, until the session begun there is known. */
  readonly #startedIn = new Map<string, { by: StartedBy; at: number }>()
  #movesSeen?: { file: unknown; moves: Moves }

  constructor(o: WatcherOptions) {
    this.#o = o
    this.#report = o.report
    const shared = (this.#shared = new Shared(o.clock, o.timer, o.report))
    const processes = (this.#processes = new Processes(o.computer, o.report))
    const folders = (this.#folders = new Folders(o.folders, o.accounts, o.report))
    const terminals = (this.#terminals = new HeldTerminals(o.terminals, o.berths))
    this.#jobs = new Jobs(o.report)
    const table = (this.#table = new Table({
      folders,
      now: () => shared.now(),
      leaves: (r, why) => this.#unlist(r, { why }),
      dropHold: (r) => this.#dropHold(r),
    }))
    const carriers = (this.#carriers = new Carriers({ shared, table, folders, processes, terminals, jobs: this.#jobs }))
    this.#starters = new Starters(o.storage.sessionsState)
    this.#since = new Since({ store: o.storage.waiting, now: () => shared.now(), written: (p) => void shared.track(this.#written("waiting", p).then(() => {})) })
    const stopped = () => this.#stopped
    this.#calls = new Calls({
      shared, table, processes, carriers, stopped,
      redirects: o.storage.redirects,
      source: o.callsOut,
      moveAfterMs: o.toolCallsMoveAfterMs,
      helpersOf: helpersSaid,
      changed: (r) => this.#started && this.#update(r),
    })
    this.#waiting = new Waiting({
      shared, table, processes, stopped,
      awaited: o.storage.awaited,
      redirects: o.storage.redirects,
      tasks: o.tasks,
      steps: o.steps,
      line: o.line,
      changed: (r) => this.#started && this.#ready && this.#update(r),
      startedOf: (id) => this.#starters.startedOf(id),
      newest: (id) => this.newest(id),
      under: (id) => this.under(id),
      works: (r, parent) => this.#worksUnder(r, parent),
      startedUnder: (id, other) => this.#startedUnder(id, other),
    })
    this.#names = new Names({
      shared, stopped,
      kept: o.storage.kept,
      typing: o.typing,
      get: (id) => this.get(id),
      means: (terminalId, id) => this.#terminals.means(terminalId, id),
      changed: (id) => {
        const r = table.get(id)
        if (r && this.#started) this.#update(r)
      },
      notTaken: o.nameNotTaken,
    })
    this.#repo = new RepoKeeper({
      source: o.repo, clock: o.clock, timer: o.timer, report: o.report,
      changed: (folder) => {
        for (const r of table.all()) if (r.listed && r.folder === folder) this.#update(r)
      },
    })
  }

  // ===================================================================================================================
  // Starting and stopping.

  /**
   * Finds every session: reads the processes, the terminals and the agents' folders, looks at the conversations that may be on the list,
   * settles which sessions were cut off by a restart of the computer, and publishes. Then keeps up.
   */
  async start(): Promise<void> {
    if (this.#started) return
    this.#started = true
    this.#bootId = (await this.#processes.bootId()) ?? this.#bootId
    for (const e of this.#o.storage.sessionsState.get().open) if (e.bootId !== this.#bootId) this.#rebootCandidates.add(e.sessionId)
    this.#cancel.push(this.#terminals.start((before, now) => this.#onTerminal(before, now)))
    this.#folders.readAccounts()
    await this.#readComputer()
    await this.#readFolders()
    this.#carriers.link()
    // Every conversation that may be on the list is looked at before anything is decided, so nothing old looks new.
    const now = this.#shared.now()
    const candidates = this.#table.all().filter((r) => this.#mayList(r, now) || this.#rebootCandidates.has(r.id))
    for (const r of candidates) r.headTried = true
    await this.#shared.each(candidates, READ_AT_ONCE, async (r) => this.#lookOnce(await this.#ensureHead(r)))
    this.#carriers.link()
    await this.#o.records.refresh(candidates.map((r) => r.id))
    // And what they wait for: a set that only wasn't read yet would tell every device "finished".
    await this.#waiting.look()
    await this.#shared.each(candidates.filter((r) => r.alive !== false), READ_AT_ONCE, (r) => this.#waiting.first(r))
    this.#settleReboot()
    await this.#kept("sessions_state", this.#starters.followLateMoves(whole(this.#shared.now()), this.#moves()))
    await Promise.allSettled(this.#shared.pending)
    this.#ready = true
    this.#updateAll()
    this.#schedulePoll()
  }

  /** Stops keeping up: no more timers, no more watching. What was published stays. */
  stop(): void {
    this.#stopped = true
    for (const c of this.#cancel) c()
    this.#cancel = []
    this.#again?.cancel()
    this.#again = undefined
    this.#pollCancel?.()
    this.#pollCancel = undefined
    this.#names.stop()
    for (const r of this.#table.all()) this.#dropHold(r)
    this.#repo.stop()
  }

  /** One round of looking now, then everything decided again. */
  async refresh(): Promise<void> {
    await this.#doRound(true)
  }

  /** Resolves when nothing the watcher started is still under way. */
  async idle(): Promise<void> {
    while (this.#shared.pending.length > 0 || this.#round) await Promise.allSettled([...this.#shared.pending, this.#round])
  }

  #schedulePoll(): void {
    if (this.#stopped) return
    // A number of running calls is right within a second, also when the program was killed.
    const calls = this.#table.all().some((r) => r.calls !== undefined && r.calls.size > 0)
    this.#pollCancel = this.#o.timer.after(calls ? PROCESSES_EVERY_WITH_CALLS : PROCESSES_EVERY, () => {
      this.#pollCancel = undefined
      this.#doRound(false)
        .catch((e) => this.#report({ kind: "scan_failed", what: "processes", errorName: errorName(e) }))
        .finally(() => this.#schedulePoll())
    })
  }

  /** One more round as soon as the one under way ends; many asking at once share it. */
  #roundSoon(): Promise<void> {
    if (this.#soon) return this.#soon
    this.#soon = (async () => {
      while (this.#round) await this.#round
      this.#soon = undefined
      if (!this.#stopped) await this.#doRound(false)
    })()
    return this.#soon
  }

  async #doRound(full: boolean): Promise<void> {
    while (this.#round) await this.#round
    const round = this.#lookAround(full)
    this.#round = round
    try {
      await round
    } finally {
      this.#round = undefined
    }
  }

  async #lookAround(full: boolean): Promise<void> {
    const moved = this.#folders.readAccounts()
    await this.#readComputer()
    const now = this.#shared.now()
    const foldersDue = full || moved || now - this.#foldersAt >= FOLDERS_EVERY || now < this.#foldersAt
    if (foldersDue) await this.#readFolders()
    this.#carriers.link()
    this.#calls.follow()
    await this.#waiting.look()
    // Only conversations that may be on the list are read; old ones wait for whoever opens them.
    const fresh = this.#table.all().filter((r) => r.file && (r.head === undefined || r.said === undefined) && !r.headTried && this.#mayList(r, now))
    for (const r of fresh) r.headTried = true
    await this.#shared.each(fresh, READ_AT_ONCE, async (r) => {
      const real = await this.#ensureHead(r)
      if (real.said === undefined) await this.#lookOnce(real)
    })
    if (fresh.length > 0) this.#carriers.link()
    if (foldersDue) await this.#lookAtQuiet()
    if (foldersDue || fresh.length > 0) await this.#o.records.refresh(this.#table.all().filter((r) => r.listed || this.#mayList(r, now)).map((r) => r.id))
    this.#updateAll()
  }

  // ===================================================================================================================
  // Reading the computer and the files.

  async #readComputer(): Promise<void> {
    const homes = this.#folders.homes("claude_code")
    await this.#processes.read(homes, this.#shared.now())
    await this.#jobs.read(homes, this.#shared.now())
  }

  async #readFolders(): Promise<void> {
    this.#foldersAt = this.#shared.now()
    const owns = await this.#folders.read()
    if (owns) await this.#name(owns)
  }

  async #name(owns: Iterable<string>): Promise<void> {
    const { gone, renames } = await this.#table.name(owns)
    await this.#carryOver(gone, renames)
  }

  /** What the storage has of them goes along with their names; until it is written it is looked up under the old ones. */
  async #carryOver(forget: string[], renames: ReadonlyMap<string, string>): Promise<void> {
    const { sessionsState, redirects } = this.#o.storage
    const gone = new Set(forget.filter((id) => sessionsState.isTakenOff(id)))
    if (gone.size === 0 && renames.size === 0) return
    this.#carriers.renamed(renames)
    const was = new Map<string, string | null>()
    for (const id of [...gone, ...renames.keys()]) was.set(id, null)
    for (const [from, to] of renames) was.set(to, gone.has(from) ? null : from)
    for (const [id, name] of was) this.#renamed.set(id, name)
    const now = (id: string) => renames.get(id) ?? id
    await this.#written("sessions_state", sessionsState.update((d) => {
      const carried = <T extends { sessionId: string }>(all: T[]): T[] => all.filter((x) => (was.get(x.sessionId) ?? null) === null).map((x) => ({ ...x, sessionId: now(x.sessionId) }))
      d.takenOff = carried(d.takenOff.filter((x) => !gone.has(x.sessionId)))
      d.open = carried(d.open)
      d.computerWentDown = carried(d.computerWentDown)
      d.reported = carried(d.reported)
      d.goOnSwitch = carried(d.goOnSwitch)
      // Who started them goes along too, or it would be said of the one that has the name now.
      d.startedBy = carried(d.startedBy).map((x) => (x.by.kind === "session" && "sessionId" in x.by ? { ...x, by: { ...x.by, sessionId: now(x.by.sessionId as string) } as StartedBy } : x))
    }))
    for (const [id, name] of was) if (this.#renamed.get(id) === name) this.#renamed.delete(id)
    if (renames.size === 0) return
    if (redirects.store.get().redirects.some((x) => renames.has(x.from) || renames.has(x.move.to))) {
      await this.#written("redirects", redirects.store.update((d) => {
        for (const x of d.redirects) {
          x.from = now(x.from)
          x.move.to = now(x.move.to)
        }
      }))
    }
    await this.#written("kept_messages", this.#names.renamed(renames))
    await this.#written("waiting", this.#o.storage.waiting.renamed(renames))
  }

  /** Under which name the storage has a session; null: it has nothing of it. */
  #nameInState(id: string): string | null {
    const was = this.#renamed.get(id)
    return was === undefined ? id : was
  }

  /**
   * Sessions off the list aren't watched. One taken off, or whose process lives, is looked at again when its file changed, so that it is
   * seen when it is used again.
   */
  async #lookAtQuiet(): Promise<void> {
    const quiet = this.#table.all().filter((r) => !r.listed && r.file && (r.alive === true || this.#takenOffAt(r.id) !== undefined))
    await this.#shared.each(quiet, READ_AT_ONCE, async (r) => {
      const before = r.file!.mtimeMs
      const e = await this.#folders.again(r.file!)
      if (e && e.mtimeMs !== before) await this.#lookOnce(r)
    })
  }

  /** Reads a conversation's first lines once. Gives the session it is: a Codex file may name another than its own name does. */
  async #ensureHead(r: Dossier): Promise<Dossier> {
    if (r.head || !r.file) return r
    if (r.headPending) {
      await r.headPending
      return r
    }
    const file = r.file
    let real = r
    r.headPending = this.#shared.track(
      (async () => {
        try {
          const head = await readHead(file.agent, file.path)
          if (r.file !== file) return // it is another file's now
          r.head = head
          if (head.sessionId && head.sessionId !== r.own && file.agent === "codex") {
            // The first line names another thread: the line is right.
            this.#folders.isOf(file, head.sessionId)
            r.head = undefined
            r.file = undefined
            if (r.carrier.pids.length === 0 && !r.carrier.terminal) this.#table.drop(r)
            await this.#name([r.own, head.sessionId])
            const now = this.#table.ofOwn(head.sessionId).find((x) => x.file === file)
            if (now) {
              now.head = head
              real = now
            }
          }
        } catch {
          this.#report({ kind: "file_unreadable", what: "conversation_head" })
          r.head = { person: true }
        } finally {
          r.headPending = undefined
        }
      })(),
    )
    await r.headPending
    return real
  }

  async #lookOnce(r: Dossier): Promise<void> {
    const at = atOf(r)
    if (!at) return
    try {
      const said = await this.#o.conversations.look(at)
      if (said && atOf(r)?.path === at.path) this.#onSaid(r, said, false)
    } catch (e) {
      this.#report({ kind: "conversation_failed", errorName: errorName(e) })
    }
  }

  // ===================================================================================================================
  // Evidence arriving.

  /** When a conversation that began as a copy became its own: what stands in it from before says nothing of today (AS-30). */
  #copiedAt(r: Dossier): number | undefined {
    const red = this.#o.storage.redirects.store.get().redirects.find((x) => x.move.to === r.id && x.move.how === "copied")
    return red?.move.at ?? (r.said?.copiedFrom !== undefined ? r.file?.bornAt : undefined)
  }

  #onSaid(r: Dossier, said: Said, live: boolean): void {
    r.said = said
    if (r.file) void this.#shared.track(this.#folders.again(r.file))
    if (said.folder) r.folder = said.folder
    const key = JSON.stringify(said.turn)
    if (key !== r.saidKey) {
      r.saidKey = key
      r.saidClaim = this.#turnSaid(r, said)
      if (r.saidClaim?.kind === "rest") r.calls?.turnClosed(r.saidClaim.at, r.saidClaim.era)
    }
    if (said.leftFor && !this.#o.storage.redirects.get(r.id)) {
      const how = said.leftFor.how
      const move: SessionMove = { to: said.leftFor.sessionId, how, old: how === "went_back" ? "finished" : "still_there", at: whole(said.stirredAt ?? this.#shared.now()) }
      void this.#shared.track(this.move(r.id, move).catch(() => {}))
    }
    if (live) this.#update(r)
  }

  #turnSaid(r: Dossier, said: Said): Claim | undefined {
    const t = said.turn
    const now = this.#shared.now()
    switch (t.kind) {
      case "none":
        return undefined
      case "open":
        return { ...this.#shared.claim("file", "open", t.startedAt ?? said.stirredAt ?? now), startedAt: t.startedAt }
      case "closed": {
        const c: Claim = { ...this.#shared.claim("file", "rest", t.endedAt ?? said.stirredAt ?? now), how: t.how }
        if (t.startedAt !== undefined) c.startedAt = t.startedAt
        if (t.question !== undefined) c.question = t.question
        if (t.failure !== undefined) c.failure = t.failure
        const copied = this.#copiedAt(r)
        if ((t.how === "wall" || t.how === "failed") && copied !== undefined && c.at < copied) {
          c.how = "done"
          delete c.failure
        }
        return c
      }
    }
  }

  #onTerminal(before: HeldTerminal | undefined, now: HeldTerminal | null): void {
    const ids = new Set<string | undefined>([before && this.#carriers.shownIn(before)])
    this.#carriers.link()
    if (now) ids.add(this.#carriers.shownIn(now))
    for (const id of ids) {
      const r = id === undefined ? undefined : this.#table.get(id)
      if (!r) continue
      if (!r.said && !r.unwatch) void this.#shared.track(this.#ensureHead(r).then((real) => this.#lookOnce(real)).then(() => this.#update(r)))
      this.#update(r)
    }
  }

  /** The session some news is about, and what was heard of it so far. */
  #heardOf(news: AgentNews | ToolCallNews | TasksNews): { r: Dossier; n: News } {
    const { sessionId: own, accountId } = readRowId(lowerId(news.sessionId))
    const r = this.#table.dossierOf(own, news.agent, accountId ?? this.#carriers.accountOfNews(news, own))
    const n: News = (r.news ??= { lastAt: -Infinity, heard: new Map(), ended: new Map(), did: new Map() })
    n.lastAt = Math.max(n.lastAt, news.at)
    return { r, n }
  }

  /** A step means a turn runs; its start is whatever start is known. */
  #stepClaim(n: News, at: number): void {
    const c = this.#shared.claim("news", "open", at)
    if (n.claim?.kind === "open") c.startedAt = n.claim.startedAt
    if (!n.claim || later(c, n.claim) >= 0) n.claim = c
  }

  hear(news: AgentNews): void {
    const { r, n } = this.#heardOf(news)
    this.#calls.hearNews(r, news)
    if (news.kind === "began" && news.how === "cleared") this.#clearedInto(r, news)
    this.#carriers.heard(news, r.id)
    if (news.folder) n.folder = news.folder
    if (news.path) n.path = news.path
    const newer = (c: Claim) => !n.claim || later(c, n.claim) >= 0
    switch (news.kind) {
      case "began":
        if (n.left !== undefined && news.at >= n.left) n.left = undefined
        if (news.agent === "codex" && news.how === "new") n.heldNew = true
        break
      case "turn_began": {
        const c: Claim = { ...this.#shared.claim("news", "open", news.at), startedAt: news.at }
        if (newer(c)) n.claim = c
        break
      }
      case "step":
        if (news.helperId !== undefined) {
          n.heard.set(news.helperId, Math.max(n.heard.get(news.helperId) ?? 0, news.at))
          // A step after its stop: it had only waited, and goes on.
          if (news.at > (n.ended.get(news.helperId) ?? Infinity)) n.ended.delete(news.helperId)
          if (news.at >= (n.did.get(news.helperId)?.at ?? -Infinity)) n.did.set(news.helperId, { text: news.summary || news.tool, at: news.at })
        } else {
          if (!n.doing || news.at >= n.doing.at) n.doing = { text: news.summary || news.tool, at: news.at }
          this.#stepClaim(n, news.at)
        }
        break
      case "turn_ended": {
        const c: Claim = { ...this.#shared.claim("news", "rest", news.at), how: news.how }
        if (news.by) c.by = news.by
        if (n.claim?.kind === "open" && n.claim.startedAt !== undefined) c.startedAt = n.claim.startedAt
        if (newer(c)) n.claim = c
        break
      }
      case "helper_ended":
        if ((n.heard.get(news.helperId) ?? -Infinity) <= news.at) n.ended.set(news.helperId, Math.max(n.ended.get(news.helperId) ?? -Infinity, news.at))
        break
      case "left":
        if (n.left === undefined || news.at >= n.left) n.left = news.at
        break
    }
    if (!this.#started) return
    this.#carriers.link()
    this.#waiting.follow()
    this.#settleStartedIn()
    // At a stop it is looked at once more what runs below: a program just started is to be known before anybody says "done".
    if (news.kind === "turn_ended") void this.#shared.track(this.#roundSoon())
    if (!r.file && !r.said && news.path && !r.unwatch) void this.#shared.track(this.#lookOnce(r).then(() => this.#update(r)))
    this.#heardSomething(r, news.kind !== "left")
  }

  /**
   * News of a session nothing seems to carry: the processes are read again before anything is decided, so a session just begun isn't taken
   * for one that ended.
   */
  #heardSomething(r: Dossier, alive: boolean): void {
    if (r.alive === false && alive) void this.#shared.track(this.#roundSoon())
    else this.#update(r)
  }

  /** The agent says that a conversation began by clearing the one before: that one goes on as this. */
  #clearedInto(r: Dossier, news: AgentNews): void {
    const before = this.#carriers.before(news, r.id)
    if (before === undefined || before === r.id) return
    const redirect = this.#o.storage.redirects.get(before)
    if (!redirect) void this.#shared.track(this.move(before, { to: r.id, how: "cleared", old: "still_there", at: whole(news.at) }).catch(() => {}))
    // Cleared once before: its way leads to that one, but this one goes on from it too.
    else if (redirect.move.to !== r.id) void this.#startedByMoved(before, r.id)
  }

  /** What the hooks say of calls to MCP servers, and what Codex's own server does. In any order, twice or never. */
  hearToolCall(news: ToolCallNews): void {
    if (typeof news.sessionId !== "string" || !Number.isFinite(news.at)) return
    if (news.kind === "begins" && !namesOf(news.name)) return
    const { r, n } = this.#heardOf(news)
    const began = this.#calls.hear(r, news)
    if (began === "began") this.#stepClaim(n, news.at)
    else if (began === "helper_began" && news.kind === "begins") n.heard.set(news.helperId!, Math.max(n.heard.get(news.helperId!) ?? 0, news.at))
    if (this.#started) this.#heardSomething(r, true)
  }

  /**
   * The whole list of what runs in the background, as the hook at a stop has it. Its calls to MCP servers go where those are kept, when they
   * are named.
   */
  hearTasks(news: TasksNews): void {
    if (typeof news.sessionId !== "string" || !Number.isFinite(news.at)) return
    const { r } = this.#heardOf(news)
    this.#waiting.hearTasks(r, news)
    if (Array.isArray(news.tasks) && news.helperId === undefined) {
      const calls = news.tasks.filter((t) => t?.type === "MCP task")
      if (calls.every((t) => t.server !== undefined && t.tool !== undefined)) {
        this.#calls.hear(r, { ...news, kind: "tasks", tasks: calls.map((t) => ({ taskId: t.taskId, server: t.server!, tool: t.tool! })) })
      }
    }
    if (this.#started) this.#heardSomething(r, true)
  }

  // ===================================================================================================================
  // Deciding and publishing.

  #updateAll(): void {
    const now = this.#shared.now()
    this.tellWhichAreOpen(now)
    this.#settleStartedIn()
    for (const r of this.#startedFirst()) this.#update(r, now)
    this.#scheduleAgain()
    this.#keepRepos()
    this.#noteListed(now)
    if (this.#ready && !this.#stopped) this.#names.look()
  }

  /** A person's session: no run for a program, none another agent started inside itself, and no look-up of the server's. */
  #person(r: Dossier): boolean {
    if (r.notPerson) return false
    if (r.head && !r.head.person) return false
    if (r.carrier.agentProcess && r.carrier.agentProcess.role !== "session") return false
    const { folder } = r
    if (folder && (this.#o.hiddenFolders ?? []).some((h) => folder === h || folder.startsWith(h.endsWith("/") ? h : `${h}/`))) return false
    return !this.#o.isHidden?.({ agent: r.agent, sessionId: r.own, folder })
  }

  /** Whether it may be on the list, before its state is known: what to look at first. */
  #mayList(r: Dossier, now: number): boolean {
    return r.alive === true || r.carrier.terminal !== undefined || r.carrier.job !== undefined || this.#stillListed(r, now)
  }

  /** At rest, with nothing that carries it: how long it stays. */
  #stillListed(r: Dossier, now: number): boolean {
    const computerWentDown = this.#computerWentDownAt(r.id)
    return now - lastActivityOf(r) < RESTING_LISTED_FOR || (computerWentDown !== undefined && now - computerWentDown < COMPUTER_WENT_DOWN_FOR)
  }

  #computerWentDownAt(id: string): number | undefined {
    const name = this.#nameInState(id)
    return this.#o.storage.sessionsState.get().computerWentDown.find((c) => c.sessionId === name)?.at
  }

  #takenOffAt(id: string): number | undefined {
    const name = this.#nameInState(id)
    return this.#o.storage.sessionsState.get().takenOff.find((t) => t.sessionId === name)?.at
  }

  #startedBy(id: string): StartedBy | undefined {
    const name = this.#nameInState(id)
    return name === null ? undefined : this.#starters.get(name)
  }

  /** Whether the old one leaves the list when a session moves: it stays after a clear, when it was kept, and in its own account. */
  #movedAway(id: string): SessionMove | undefined {
    const m = this.#o.storage.redirects.get(id)?.move
    if (!m || m.old === "still_there" || m.how === "cleared" || m.how === "copied" || m.how === "moved_account") return undefined
    return this.movedTo(id) ?? m
  }

  /**
   * Decides and publishes a session, and then the one that started it when that hangs on it. `works` comes from what each session does by
   * itself, so this ends also when some are said to have started each other.
   */
  #update(r: Dossier, now = this.#shared.now()): void {
    const wasListed = r.listed
    this.#updateOne(r, now)
    // A call that began counts three seconds later, not only at the next look.
    const soon = r.listed ? r.callsNow?.again : undefined
    if (soon !== undefined && (!this.#again || this.#again.at > soon)) this.#scheduleAgain()
    const works = r.listed && r.decided !== undefined && r.decided.kind !== "at_rest"
    if (works === (r.works ?? false) && r.listed === wasListed) return
    r.works = works
    const by = this.#startedBy(r.id)
    const parent = by?.kind === "session" && "sessionId" in by ? this.#table.get(by.sessionId as string) : undefined
    if (parent && parent !== r && this.#ready) this.#updateParent(parent, now)
  }

  #updating = new Set<Dossier>()
  /** Never round in a circle, when some are said to have started each other. */
  #updateParent(r: Dossier, now: number): void {
    if (this.#updating.has(r)) return
    this.#updating.add(r)
    try {
      this.#update(r, now)
    } finally {
      this.#updating.delete(r)
    }
  }

  /** Whether a listed session this one started, or one that one started, is at work or waits for the person. */
  #isolatedWork(id: string, seen = new Set([id])): boolean {
    for (const c of this.#starters.startedOf(id)) {
      if (seen.has(c)) continue
      seen.add(c)
      const r = this.#table.get(c)
      if (r?.listed && (r.busy || this.#isolatedWork(c, seen))) return true
    }
    return false
  }

  /** The same for one of them, as the one that started it sees it: at work also for the ten seconds after what it waited for ended. */
  #worksUnder(r: Dossier, parent: Dossier): boolean {
    if (!r.listed || r.decided === undefined || r.decided.kind === "at_rest") return false
    return r.busy === true || this.#isolatedWork(r.id, new Set([parent.id, r.id])) || !this.#startedUnder(r.id, parent.id)
  }

  /** Whether `id` is said to have started `other`, itself or through others. */
  #startedUnder(id: string, other: string, seen = new Set([id])): boolean {
    return this.#starters.startedOf(id).some((c) => c === other || (!seen.has(c) && seen.add(c) && this.#startedUnder(c, other, seen)))
  }

  /** Every session, those it started before each, so that none is shown finished before they were looked at. */
  #startedFirst(): Dossier[] {
    const out = new Set<Dossier>()
    const seen = new Set<string>()
    const visit = (r: Dossier) => {
      if (seen.has(r.id)) return
      seen.add(r.id)
      for (const c of this.#starters.startedOf(r.id)) {
        const x = this.#table.get(c)
        if (x) visit(x)
      }
      out.add(r)
    }
    for (const r of this.#table.all()) visit(r)
    return [...out]
  }

  /** Its helpers that only carry a report which is there already, beside them. */
  #behind(r: Dossier): Map<string, Behind> {
    return goBetweensThere(r.id, helpersSaid(r), {
      goBetweens: this.#o.goBetweens,
      line: this.#o.line.waiting(),
      there: (id) => {
        const x = this.#table.find(id)
        return x !== undefined && (x.listed || x.file !== undefined)
      },
    })
  }

  /** Lets go of its conversation. */
  #dropHold(r: Dossier): void {
    r.unwatch?.()
    r.unwatch = undefined
    r.unwatchTimes?.()
    r.unwatchTimes = undefined
    r.times = undefined
    r.waitSpans = []
    r.worked = undefined
    this.#calls.dropHold(r)
    this.#waiting.dropHold(r)
  }

  /** Off the list, and everybody is told. */
  #unlist(r: Dossier, gone: Gone): void {
    const was = r.listed
    this.#dropHold(r)
    r.listed = false
    r.known = undefined
    r.knownText = undefined
    r.activityText = undefined
    r.counted = undefined
    this.#since.over(r)
    if (!was) return
    this.#publish(() => this.#o.picture.removeSession(r.id, gone))
    for (const l of this.#listeners) l(r.id, null)
  }

  /** `mend`: the same once more without what doesn't pass. The log hears of it either way. */
  #publish(put: () => unknown, mend?: () => unknown): void {
    try {
      put()
    } catch (e) {
      this.#report({ kind: "summary_refused", reason: errorName(e) })
      if (mend) this.#publish(mend)
    }
  }
  #leftOut(r: Dossier, left: readonly string[]): void {
    const fresh = left.filter((f) => !r.leftOut?.has(f))
    if (fresh.length === 0) return
    r.leftOut = new Set([...(r.leftOut ?? []), ...fresh])
    this.#o.leftOut?.(leftOutSays(r.known?.summary.name.text.text ?? r.id, fresh))
  }

  /** What a session's own turn does: from the agent's reports, its process, its terminal and its files. */
  #decide(r: Dossier, now: number): Decision & { word?: string } {
    const t = r.carrier.terminal
    const { era } = this.#shared
    const screen = t && !t.ended ? this.#terminals.screenFor(t, { now, era, seq: () => this.#shared.seq() }) : undefined
    const asks = r.parts.asks?.length ?? 0
    if (asks === 0 && r.asksOpen) r.asksWentAt = now
    r.asksOpen = asks
    const d = decide(
      {
        agent: r.agent,
        claims: [r.saidClaim, r.news?.claim, r.procClaim, r.jobClaim].filter((c) => c !== undefined),
        screen,
        asks,
        asksWentAt: r.asksWentAt,
        alive: r.alive,
        computerWentDown: this.#computerWentDownAt(r.id) !== undefined,
        stirredAt: lastActivityOf(r),
        jobFailed: jobFailed(r.carrier.job),
      },
      now,
    )
    return { ...d, ...(screen?.workingWord ? { word: screen.workingWord } : {}) }
  }

  /** Why it isn't on the list; undefined: it is. */
  #offList(r: Dossier, state: Decided, now: number): Gone | undefined {
    const there = this.#person(r) && (r.file !== undefined || r.alive === true || r.carrier.job !== undefined || r.carrier.terminal !== undefined || heldNew(r))
    if (!there) return { why: r.fileGone && r.alive !== true ? "deleted" : "ended" }
    const moved = this.#movedAway(r.id)
    if (moved) return { why: "moved", moved }
    const off = this.#takenOffAt(r.id)
    if (off !== undefined) {
      if (!this.#usedSince(r, off)) {
        // What it started stands under it for as long as that works, wherever it is looked for: until then its card stays.
        return this.#isolatedWork(r.id) ? undefined : { why: "taken_off" }
      }
      if (!this.#forgetting.has(r.id)) {
        this.#forgetting.add(r.id)
        const p = this.#o.storage.sessionsState.forgetTakenOff([r.id])
        p.finally(() => this.#forgetting.delete(r.id)).catch(() => {})
        void this.#kept("sessions_state", p)
      }
    }
    return r.alive !== true && state.kind === "at_rest" && !this.#stillListed(r, now) ? { why: "ended" } : undefined
  }

  /** Whether it stands on the list only for what it started: without that it would have left it, taken off or ended. */
  #over(r: Dossier, own: Decided, now: number): boolean {
    if (!this.#isolatedWork(r.id)) return false
    const off = this.#takenOffAt(r.id)
    if (off !== undefined && !this.#usedSince(r, off)) return true
    return r.alive !== true && own.kind === "at_rest" && !this.#stillListed(r, now)
  }

  #updateOne(r: Dossier, now: number): void {
    if (this.#table.get(r.id) !== r) return // another has its place since
    const { seen, again } = seenHelpers(r, now)
    const behind = this.#behind(r)
    const d = this.#decide(r, now)
    const waitsSince = this.#since.of(r, d, now)
    const { open, turn } = turnNow(r, d.state, now, this.#since.fromBefore(waitsSince))
    const listedBefore = r.listed
    const looks: (number | undefined)[] = [again, d.again]
    r.again = undefined
    // One that isn't to be on the list whatever it does is neither watched nor asked what it waits for.
    const mayList = (listedBefore || this.#mayList(r, now) || this.#isolatedWork(r.id)) && this.#offList(r, d.state.kind === "at_rest" ? { kind: "under_way", because: "main" } : d.state, now) === undefined
    if (mayList && !this.#stopped) this.#keepUp(r)
    // The calls come first: those in the background are among what it waits for.
    const callsOut = mayList ? this.#calls.count(r, d.state, open, now) : undefined
    const waits = mayList ? this.#waiting.now(r, { own: d.state, turnBeganAt: d.turnBeganAt, helpers: seen, behind, now }) : undefined
    const busy = stateWith(d.state, waits?.alone).kind !== "at_rest"
    const state = endSaid(stateWith(d.state, waits?.all), r.parts.sealedEnd)
    r.decided = state
    looks.push(r.again, waits?.again)
    const soonest = Math.min(...looks.map((at) => at ?? Infinity))
    r.again = soonest === Infinity ? undefined : soonest

    const off = this.#offList(r, state, now)
    if (off) {
      if (listedBefore) this.#unlist(r, off)
      else if (mayList) this.#dropHold(r)
      r.busy = false
      return
    }
    r.listed = true
    r.busy = busy
    if (!this.#stopped) this.#keepUp(r)
    this.#waiting.steps(r)
    const isolated = isolatedPart(r, this.#o.records, this.#report)
    const place = placeOf(r, isolated !== undefined)
    const word = workingWord(r, state, open, d.word)
    const seconds = agentTime(r, open, now)
    const account = this.#accountOf(r)
    if (!this.#stopped) {
      const flows = lookAtFlows(r, now)
      if (flows) void this.#shared.track(flows.then(() => !this.#stopped && this.#update(r)))
    }
    const sealed = isolatedNow(r, isolated, state, open, now)
    // One on a copy belongs to the project it was taken from (PROTOCOL §11.2); where the copy lies is the server's own affair, and shut to every device.
    const project = realOf(r, this.#o.records) ?? r.folder
    const base = {
      id: r.id, agent: r.agent, said: r.said, parts: this.#partsNow(r), decided: state, place, alive: r.alive, stirredAt: lastActivityOf(r), now,
      shortId: shortId(r, this.#table.all().filter((x) => x !== r && x.listed)),
      folderAccess: project ? this.#o.folderAccess(project) : ("closed" as const),
      agentBehind: place === "background_job" && this.#behindInstalled(r),
    }
    const jobId = r.carrier.job?.jobId ?? r.carrier.procFile?.jobId
    const summary = buildSummary({
      ...base,
      folder: project,
      otherName: otherName(r),
      task: this.taskOf(r.id),
      waitsSince,
      over: this.#over(r, d.state, now),
      turn,
      workingWord: word,
      jobId,
      pullRequests: place === "background_job" && r.carrier.job && state.kind === "at_rest" && state.outcome !== "failed" ? this.#jobs.pullRequestsOf(r.carrier.job) : undefined,
      cameFrom: this.#cameFrom(r),
      continuedAs: this.#o.storage.redirects.get(r.id) ? (this.movedTo(r.id) ?? undefined) : undefined,
      pendingName: this.#names.waiting(r.id),
      lastAliveAt: r.lastAliveAt,
      startedBy: this.#startedBy(r.id),
      startedAt: r.times?.startedAt,
      agentSeconds: r.worked!.seconds,
      repo: this.#repo.facts(r.folder),
      sealed,
      callsOut,
      awaited: waits?.known ? waits.all?.awaited : undefined,
      account: account && { accountId: account.accountId, name: account.name, removed: account.removed },
      configDir: r.agent === "claude_code" && account && !account.usual ? account.folder : undefined,
    })
    const activity = buildActivity(
      base,
      helpersShown(seen.filter((h) => !behind.has(h.shown.helperId))),
      state.kind === "at_rest" || !r.news?.doing ? undefined : { doing: r.news.doing.text, at: r.news.doing.at },
    )
    if (state.kind === "at_rest" || (state.kind === "under_way" && state.because !== "main" && state.because !== "helpers")) {
      // It does nothing itself: what it did last isn't what it does now.
      delete activity.doing
      delete activity.stepStartedAt
      delete activity.tokensWritten
      delete activity.todo
    }
    const known: Known = { id: r.id, at: atOf(r), summary }
    if (state.kind !== "at_rest") known.activity = activity
    if (r.carrier.terminal && !r.carrier.terminal.ended) known.terminalId = r.carrier.terminal.terminalId
    if (r.carrier.pids.length > 0) known.pid = r.carrier.pids[0]
    if (jobId) known.jobId = jobId
    this.#publishCard(r, known, activity, seconds, listedBefore, now)
  }

  /** Sends what is another than before, whole. */
  #publishCard(r: Dossier, known: Known, activity: SessionActivity, seconds: number | undefined, listedBefore: boolean, now: number): void {
    let text = JSON.stringify(known.summary)
    if (text !== r.knownText && seconds !== undefined && r.worked!.seconds !== seconds) {
      // The card goes out anyway: with the agent's time as it is now.
      r.worked = { ...r.worked!, seconds, at: now }
      known.summary.agentSeconds = seconds
      text = JSON.stringify(known.summary)
    }
    const activityText = JSON.stringify(activity)
    const summaryChanged = text !== r.knownText
    const activityChanged = activityText !== r.activityText
    const where = (k: Known | undefined) => JSON.stringify([k?.at, k?.terminalId, k?.pid, k?.jobId])
    if (!summaryChanged && !activityChanged && where(known) === where(r.known)) return
    r.known = known
    r.knownText = text
    r.activityText = activityText
    const { picture } = this.#o
    // Only what goes to the phone is without it: what the server itself decides by the card, a stop at a limit for one, it decides by the whole of it.
    if (summaryChanged || !listedBefore) this.#publish(() => picture.setSession(known.summary), () => {
      const { value, left } = passingSummary(known.summary)
      picture.setSession(value)
      this.#leftOut(r, left)
    })
    if (activityChanged || !listedBefore) this.#publish(() => picture.setActivity(r.id, activity), () => {
      const { value, left } = passingActivity(r.id, activity)
      picture.setActivity(r.id, value)
      this.#leftOut(r, left)
    })
    if (r.sealed?.bad.length) this.#leftOut(r, ["sealed"])
    for (const l of this.#listeners) l(r.id, known)
  }

  /** The parts as the card may say them: a stop of a copied conversation that came before the copy isn't its own (AS-30). */
  #partsNow(r: Dossier): Partial<Parts> {
    const stop = r.parts.stop as SessionStop | undefined
    const copied = stop && this.#copiedAt(r)
    if (copied === undefined || stop!.since >= copied) return r.parts
    const { stop: _old, ...rest } = r.parts
    return rest
  }

  /** Its job runs an older version of the agent than the one installed. */
  #behindInstalled(r: Dossier): boolean {
    const installed = this.#o.installedVersion?.(r.agent)
    const running = r.carrier.procFile?.version
    return installed !== undefined && running !== undefined && isOlder(running, installed)
  }

  /** Follows its conversation and its times. */
  #keepUp(r: Dossier): void {
    const at = atOf(r)
    if (!at) return
    if (!r.unwatch) {
      r.watching = at.path
      try {
        r.unwatch = this.#o.conversations.watch(at, (said) => r.unwatch && atOf(r)?.path === at.path && this.#onSaid(r, said, true))
      } catch (e) {
        this.#report({ kind: "conversation_failed", errorName: errorName(e) })
      }
    }
    if (r.unwatchTimes) return
    r.unwatchTimes = () => {} // some tell at once, before there is a way to stop
    try {
      const stop = this.#o.times.watchTimes(at, (times) => {
        if (!r.unwatchTimes) return
        r.times = times
        this.#settleStartedIn()
        this.#update(r)
      })
      if (r.unwatchTimes) r.unwatchTimes = stop
      else stop()
    } catch (e) {
      this.#report({ kind: "conversation_failed", errorName: errorName(e) })
    }
  }

  /**
   * Has it been worked in since somebody took it off the list? While the server runs, any new sign says so, whatever
   * its time: words, news, a process or a terminal it hadn't. Having started anew, the server first compares times with
   * the moment it was taken off, and after that goes by new signs again.
   */
  #usedSince(r: Dossier, off: number): boolean {
    const mark = this.#useMark(r)
    const base = r.offBase
    const limit = this.#shared.now() + CLOCKS_APART
    if (!base || base.off !== off) {
      // Taken off "in the future": the clock went back since, and times can't tell what came after.
      const after = (at: number) => at > off && at <= limit
      if (off <= limit && [mark.act, mark.news, ...this.#carriers.beganAt(r)].some(after)) return true
      r.offBase = { off, ...mark }
      return false
    }
    // Taken off before its file was read once: the words found in it are judged by their time.
    if (base.act === -Infinity && mark.act !== -Infinity) {
      base.act = mark.act
      if (mark.act > off && mark.act <= limit) return true
    }
    // News late from before (its own time before the moment) isn't use.
    return mark.act > base.act || (mark.news > base.news && mark.news > off) || mark.carriers.some((c) => !base.carriers.includes(c))
  }

  #useMark(r: Dossier): { act: number; news: number; carriers: string[] } {
    return { act: r.said?.stirredAt ?? -Infinity, news: r.news?.lastAt ?? -Infinity, carriers: this.#carriers.marks(r) }
  }

  /**
   * Where it came from: what was recorded; else what its file says of the conversation it began as a copy of, when that one lies in another
   * account and none like it in its own. That the old one was left for it no file says.
   */
  #cameFrom(r: Dossier): { sessionId: string; how: SessionMove["how"] } | undefined {
    const red = this.#o.storage.redirects.store.get().redirects.find((x) => x.move.to === r.id)
    if (red) return { sessionId: red.from, how: red.move.how }
    const mine = r.said?.copiedFrom && r.file && this.#accountOf(r)?.accountId
    if (!mine) return undefined
    const all = this.#table.ofOwn(lowerId(r.said!.copiedFrom!)).filter((x) => x.agent === r.agent && x.file && this.#accountOf(x))
    if (all.length === 0 || all.some((x) => x.acct === mine)) return undefined
    const first = all.reduce((a, b) => (this.#folders.order(b.agent, b.acct!) < this.#folders.order(a.agent, a.acct!) ? b : a))
    return { sessionId: first.id, how: "moved_account" }
  }

  /** The account whose folder it runs with; of a new one without a file, the one it was said to be started with. */
  #accountOf(r: Dossier): AccountFolder | undefined {
    const id = r.acct ?? r.parts.accountId
    return id === undefined ? undefined : this.#folders.accountById(r.agent, id)
  }

  /** Looks again at the moment the first of them needs it, though nothing new comes. */
  #scheduleAgain(): void {
    if (this.#stopped) return
    const at = Math.min(...this.#table.all().map((r) => r.again ?? Infinity))
    if (at === Infinity || (this.#again && this.#again.at <= at)) return
    this.#again?.cancel()
    const cancel = this.#o.timer.after(Math.max(0, at - this.#shared.now()), () => {
      this.#again = undefined
      this.#updateAll()
    })
    this.#again = { at, cancel }
  }

  // ===================================================================================================================
  // What lasts: open sessions, the restart of the computer, who started whom.

  /** Notes which conversations are open and when each was last used: a restart of the computer cuts those short. */
  tellWhichAreOpen(now: number): void {
    const st = this.#o.storage.sessionsState
    this.#since.sweep((id) => this.#table.get(id)?.listed === true)
    for (const r of this.#table.all()) {
      if (r.alive === true && this.#person(r)) {
        const latestUseAt = whole(Math.min(now, lastActivityOf(r)))
        if (r.notedUse !== undefined && latestUseAt >= r.notedUse && latestUseAt - r.notedUse < OPEN_NOTED_EVERY) continue
        r.notedUse = latestUseAt
        void this.#kept("sessions_state", st.keepForRestart({ sessionId: r.id, agent: r.agent, folder: r.folder ?? "", latestUseAt, bootId: this.#bootId }))
      } else if (r.alive === false && r.notedUse !== undefined) {
        r.notedUse = undefined
        void this.#kept("sessions_state", st.forgetOpen(r.id))
      }
    }
  }

  /** Conversations open when the computer last stopped: cut off by a restart if their turn was open then, and nothing carries them now. */
  #settleReboot(): void {
    const st = this.#o.storage.sessionsState
    const now = whole(this.#shared.now())
    const sameBoot = st.get().open.filter((e) => e.bootId === this.#bootId)
    for (const id of this.#rebootCandidates) {
      const r = this.#table.get(id)
      if (r?.alive === true) continue
      const last = r && newest([r.saidClaim, r.news?.claim, r.jobClaim])
      if (last && last.kind !== "rest") void this.#kept("sessions_state", st.noteComputerWentDown(id, now))
      void this.#kept("sessions_state", st.forgetOpen(id))
    }
    // Ended while the server was away, the computer running on: no longer open.
    for (const e of sameBoot) {
      const r = this.#table.get(e.sessionId)
      if (!r || r.alive === false) void this.#kept("sessions_state", st.forgetOpen(e.sessionId))
    }
    this.#rebootCandidates.clear()
  }

  /** Waits for a write; that it failed is told, and costs only itself. */
  async #written(what: "kept_messages" | "redirects" | "sessions_state" | "waiting", p: Promise<unknown>): Promise<boolean> {
    try {
      await p
      return true
    } catch (e) {
      this.#report({ kind: "storage_failed", what, why: storageWhy(e) })
      return false
    }
  }

  /** The same, and once it is on disk everything is decided again: what the storage holds counts. */
  #kept(what: "redirects" | "sessions_state", p: Promise<unknown>): Promise<void> {
    return this.#shared.track(this.#written(what, p).then((ok) => (ok ? this.#afterStore() : undefined)))
  }

  #afterStore(): void {
    if (this.#afterStoreQueued || this.#stopped || !this.#ready) return
    this.#afterStoreQueued = true
    void this.#shared.track(
      new Promise<void>((resolve) =>
        setImmediate(() => {
          this.#afterStoreQueued = false
          if (!this.#stopped) this.#updateAll()
          resolve()
        }),
      ),
    )
  }

  /** The moves recorded; worked out again only when the file changed. */
  #moves(): Moves {
    const file = this.#o.storage.redirects.store.get()
    if (this.#movesSeen?.file !== file) this.#movesSeen = { file, moves: new Moves(file.redirects) }
    return this.#movesSeen!.moves
  }

  /** `from` goes on as `to`: so does who started it. */
  #startedByMoved(from: string, to: string): Promise<void> {
    return this.#kept("sessions_state", this.#starters.moved(lowerId(from), lowerId(to), whole(this.#shared.now()), this.#moves()))
  }

  /** Terminals whose starter was told: the session begun in each, once it is known for sure which that is. */
  #settleStartedIn(): void {
    if (!this.#ready) return
    for (const [terminalId, told] of this.#startedIn) {
      const t = this.#terminals.get(terminalId)
      if (!t) {
        // Not there yet, or gone without a session.
        if (this.#shared.now() - told.at > LEFT_LIST_EVERY) this.#startedIn.delete(terminalId)
        continue
      }
      const id = this.#carriers.shownIn(t, false)
      const r = id === undefined ? undefined : this.#table.get(id)
      if (!r) continue
      const began = r.times?.startedAt
      if (began === undefined && (r.file || r.said)) continue // it has a past, not read yet
      this.#startedIn.delete(terminalId)
      if (began === undefined || began >= t.startedAt - CLOCKS_APART) void this.startedBy({ sessionId: r.id }, told.by)
    }
  }

  /** Once an hour: who is still on the list, so that who started the others is forgotten a week after they left it. */
  #noteListed(now: number): void {
    if (!this.#ready || (now - this.#listNotedAt < LEFT_LIST_EVERY && now >= this.#listNotedAt)) return
    this.#listNotedAt = now
    const p = this.#starters.listIs(whole(now), (id) => this.#table.get(id)?.listed === true, (id) => {
      const r = this.#table.get(id)
      // Moved away or taken off, it left then; otherwise by itself, some days after its last activity.
      return r?.file && !this.#movedAway(id) && this.#takenOffAt(id) === undefined ? whole(lastActivityOf(r) + RESTING_LISTED_FOR) : undefined
    })
    void this.#shared.track(this.#written("sessions_state", p))
  }

  /** Tells the keeper which folders the listed sessions are in. */
  #keepRepos(): void {
    if (this.#stopped) return
    const folders = new Map<string, FolderUse>()
    for (const r of this.#table.all()) {
      if (!r.listed || !r.folder?.startsWith("/")) continue
      const had = folders.get(r.folder)
      folders.set(r.folder, { busy: had?.busy === true || r.decided?.kind === "under_way", lastAt: Math.max(had?.lastAt ?? 0, lastActivityOf(r)) })
    }
    this.#repo.keep(folders)
  }

  // ===================================================================================================================
  // What the others are given (`Sessions`).

  get(sessionId: string): Known | undefined {
    const r = this.#table.find(sessionId)
    return r?.listed ? r.known : undefined
  }

  list(): Known[] {
    return this.#table.all().flatMap((r) => (r.listed && r.known ? [r.known] : []))
  }

  onChange(told: (sessionId: string, now: Known | null) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }

  part<K extends keyof Parts>(sessionId: string, part: K, value: Parts[K] | null): void {
    let r = this.#table.find(sessionId)
    if (!r) {
      r = this.#table.dossier(sessionId, "claude_code")
      r.agentGuessed = true
    }
    const bad = (part === "queue" && (value as Parts["queue"] | null)?.some((q) => !scheduleIdOk(q))) || (part === "modelFrom" && value !== null && !modelFromOk(value))
    const unusableProvider = part === "provider" && value !== null && !providerOk(value)
    if (bad || unusableProvider) this.#report({ kind: "part_ignored", part, why: "bad_value" })
    if (unusableProvider) return
    if ((part === "sealed" || part === "sealedRun") && r.sealed) r.sealed.of = [NaN] // also when the same object comes again, changed
    if (value === null) delete r.parts[part]
    else r.parts[part] = value
    if (this.#started) this.#update(r)
    // Whoever hands these in has just written the record: read only at the next slow round, the card would lack until then what holds for it.
    if (part === "sealed" || part === "sealedRun" || part === "sealedEnd") void this.#shared.track(this.#recordNow(r))
  }
  async #recordNow(r: Dossier): Promise<void> {
    const had = this.#o.records.get(r.id)
    await this.#o.records.read(r.id)
    if (this.#started && this.#o.records.get(r.id) !== had) this.#update(r)
  }

  movedTo(sessionId: string): SessionMove | null {
    const last = this.#o.storage.redirects.chain(sessionId).at(-1)
    return last ? { ...last.move } : null
  }

  /** The session this one began from by a clear, and when. */
  clearedFrom(sessionId: string): { from: string; at: number } | null {
    const red = this.#o.storage.redirects.store.get().redirects.find((x) => x.move.how === "cleared" && x.move.to === sessionId)
    return red ? { from: red.from, at: red.move.at } : null
  }

  /** Records that a conversation became another; the old one leaves the list unless it stays. */
  async move(from: string, move: SessionMove): Promise<void> {
    await this.#o.storage.redirects.add(move.how === "cleared" ? { from, move, followUntil: move.at + CLEAR_FOLLOWED_FOR } : { from, move })
    if (move.how !== "copied") await this.#startedByMoved(from, move.to)
    // A name asked for and not taken yet is the conversation's, and after a clear that is over.
    if (move.how !== "copied" && move.how !== "cleared") await this.#written("kept_messages", this.#names.renamed(new Map([[from, move.to]])))
    for (const id of [from, move.to]) {
      const r = this.#table.get(id)
      if (!r) continue
      // Read before it was known to be a copy: what its file says of the last turn is weighed again (AS-30).
      if (move.how === "copied" && id === move.to && r.said) r.saidClaim = this.#turnSaid(r, r.said)
      this.#update(r)
    }
  }

  /** Takes a session off the list, and nothing else: no file of the agent's is touched (VS-24). It comes back when it is used again. */
  async takeOff(id: string): Promise<void> {
    const sessionId = this.#table.nameNow(id)
    const at = whole(this.#shared.now())
    const r = this.#table.get(sessionId)
    if (r) r.offBase = { off: at, ...this.#useMark(r) }
    await this.#o.storage.sessionsState.takeOff(sessionId, at)
    if (r) this.#update(r)
  }

  /** A session the server runs itself: place `server`, control `runs`. */
  runByServer(sessionId: string, agent: AgentKind): void {
    const r = this.#table.dossier(this.#table.nameNow(lowerId(sessionId)), agent)
    r.runByServer = true
    if (!this.#started) return
    this.#carriers.link()
    this.#update(r)
  }

  /**
   * Who started a session: told once by whoever started it. By its id, or by its terminal when the id isn't known yet: then it counts for
   * the session begun there, not for an old one picked up.
   *
   * Never throws. By id: true once on disk; false when somebody else is known already (the first telling stands), when it couldn't be
   * written, or when it can't be right. By terminal: true at once, in memory until the session is seen; tell it again after a restart of
   * the server (telling twice does no harm).
   */
  async startedBy(who: StartedWho, by: StartedBy): Promise<boolean> {
    const clean = startedByOf(by)
    const parent = clean?.kind === "session" && "sessionId" in clean ? this.#moves().newest(clean.sessionId as string) : undefined
    const id = "sessionId" in who ? this.#table.nameNow(lowerId(who.sessionId)) : undefined
    if (!clean || id === "" || (id !== undefined && parent === this.#moves().newest(id))) {
      this.#report({ kind: "part_ignored", part: "startedBy", why: "bad_value" })
      return false
    }
    const starter: StartedBy = parent === undefined ? clean : { kind: "session", sessionId: parent }
    if (id === undefined) {
      const { terminalId } = who as { terminalId: string }
      if (!this.#startedIn.has(terminalId)) this.#startedIn.set(terminalId, { by: starter, at: this.#shared.now() })
      this.#settleStartedIn()
      return true
    }
    const p = this.#starters.tell(id, starter, whole(this.#shared.now()), this.#moves())
    void this.#kept("sessions_state", p)
    return p.catch(() => false)
  }

  /** Asks its agent to take a new name: at once, when it can; `cannot`: nothing gives this one a name. */
  async rename(sessionId: string, name: string): Promise<RenameAnswer> {
    const k = this.get(sessionId)
    return k ? this.#names.ask(k, name) : "cannot"
  }

  // ---- Terminals: which shows whom.

  /** Whether a terminal still shows the session that whoever types there means (VS-23). The typist asks before every key. */
  stillShows(terminalId: string): boolean {
    return this.#terminals.stillShows(terminalId)
  }

  /** Whoever types for a session says so first; what it gives back is called when it has done. */
  typesFor(terminalId: string, sessionId: string): () => void {
    return this.#terminals.means(terminalId, this.#table.nameNow(sessionId))
  }

  /** Told when the session a terminal shows became another. Returns how to stop. */
  onOtherSession(terminalId: string, told: (sessionId: string) => void): () => void {
    return this.#terminals.onOtherSession(terminalId, told)
  }

  // ---- Calls to MCP servers.

  callsOut(sessionId: string): ReturnType<Calls["list"]> {
    return this.#calls.list(sessionId)
  }

  /**
   * For whoever asks the agent to stop one: the call by the id the app has, only while it runs in that very session. `taskId` is the
   * agent's own number for it, which the message names; without `canStop` nothing is to be typed.
   */
  toolCall(sessionId: string, callId: string): ReturnType<Calls["get"]> {
    return this.#calls.get(sessionId, callId)
  }

  /** The message was typed: it stands beside the call until that has ended. Not kept over a restart of the server. */
  toolCallStopAsked(sessionId: string, callId: string, at: number): boolean {
    return this.#calls.stopAsked(sessionId, callId, at)
  }

  // ---- What a session waits for.

  /** `session.awaited`, and the person's word on one of them. */
  awaited(sessionId: string): ReturnType<Waiting["list"]> {
    return this.#waiting.list(sessionId)
  }
  sayCounts(sessionId: string, thingId: string, o: { counts: boolean; alike: boolean; deviceId: string }): ReturnType<Waiting["say"]> {
    return this.#waiting.say(sessionId, thingId, o)
  }

  /**
   * For whoever takes what a script announces (`nebrio work`): whose a process is, by the processes above it now or earlier; undefined: no
   * session's. And that something of `awaited.json` is another now.
   */
  sessionOfProcess(pid: number): string | undefined {
    return this.#waiting.whoseProcess(pid)
  }
  workChanged(sessionId: string): void {
    const r = this.#table.find(sessionId)
    if (r && this.#started) this.#update(r)
  }

  // ---- Accounts and names.

  /** The account whose folder a session runs with, listed or not, one with another provider too. */
  accountOf(sessionId: string): AccountHere | undefined {
    const r = this.#table.find(sessionId)
    const a = r && this.#accountOf(r)
    return a && { accountId: a.accountId, name: a.name, ...(a.removed ? { removed: true as const } : {}) }
  }

  /** What a session is called now that may have been called otherwise when somebody kept its name. */
  nameNow(sessionId: string): string {
    return this.#table.nameNow(sessionId)
  }

  /** Another account has a conversation with the same id: beside its name its account is said, where the card doesn't. */
  isTwin(sessionId: string): boolean {
    return this.#table.find(sessionId)?.twin === true
  }

  // ---- For the requests, the board and the history.

  /** The last way it went, and only one step: whoever asks looks the new one up in turn. */
  stepFrom(sessionId: string): SessionMove | undefined {
    return this.#o.storage.redirects.get(this.#table.nameNow(sessionId))?.move
  }

  /** Whether a session became another and left the list: where it is now. */
  movedAway(sessionId: string): SessionMove | undefined {
    return this.#movedAway(this.#table.nameNow(sessionId))
  }

  /** Where a session went on, by any move but a copy, whether or not the old one is still listed. */
  wentOn(sessionId: string): SessionMove | undefined {
    const id = this.#table.nameNow(sessionId)
    const move = this.#o.storage.redirects.get(id)?.move
    return move && move.how !== "copied" ? (this.movedTo(id) ?? move) : undefined
  }

  whichAgent(sessionId: string): AgentKind | undefined {
    const r = this.#table.find(sessionId)
    return r && !r.agentGuessed ? r.agent : undefined
  }

  detail(sessionId: string): SessionDetail | undefined {
    const r = this.#table.find(sessionId)
    if (!r) return undefined
    const j = r.carrier.job
    const pid = r.carrier.pids[0]
    // The folder of the account it runs with; of one that nothing says that of, the one new sessions start with.
    const account = this.#accountOf(r)
    return {
      id: r.id,
      agent: r.agent,
      known: r.listed ? r.known : undefined,
      said: r.said,
      alive: r.alive,
      jobId: j?.jobId ?? r.carrier.procFile?.jobId,
      jobRunning: jobRuns(j) && r.decided?.kind !== "at_rest",
      argv: pid !== undefined ? this.#processes.get(pid)?.argv : undefined,
      configDir: j?.configDir ?? r.file?.home ?? r.carrier.procFile?.configDir ?? account?.folder ?? (r.agent === "claude_code" ? this.#folders.inUse() : undefined),
      folder: r.folder,
      lastAliveAt: r.lastAliveAt,
      ...(account ? { accountId: account.accountId } : {}),
    }
  }

  /** The agent's program that runs a session, and since when. */
  runsSince(sessionId: string): number | undefined {
    const r = this.#table.find(sessionId)
    if (r?.alive !== true) return undefined
    const began = r.carrier.pids.flatMap((pid) => this.#processes.get(pid)?.startedAt ?? [])
    return began.length > 0 ? Math.min(...began) : r.carrier.terminal && !r.carrier.terminal.ended ? r.carrier.terminal.startedAt : undefined
  }

  /** Why it isn't on the list any more, as far as the server itself knows: taken off, or cut off by a restart. */
  leftHow(sessionId: string): "computer_went_down" | "taken_off" | undefined {
    const id = this.#table.nameNow(sessionId)
    return this.#takenOffAt(id) !== undefined ? "taken_off" : this.#computerWentDownAt(id) !== undefined ? "computer_went_down" : undefined
  }

  /** The sessions this one started, as far as anybody told. */
  startedOf(sessionId: string): readonly string[] {
    return this.#starters.startedOf(this.#table.nameNow(sessionId))
  }

  /** The session that started this one; undefined: none, or nobody told. */
  starterOf(sessionId: string): string | undefined {
    const by = this.#startedBy(this.#table.nameNow(sessionId))
    return by?.kind === "session" && "sessionId" in by && by.sessionId !== sessionId ? (by.sessionId as string) : undefined
  }

  /** Where a session goes on now, by any move but a copy; itself when it never moved. */
  newest(sessionId: string): string {
    return this.#moves().newest(this.#table.nameNow(sessionId))
  }

  /** Reads what was never read of one off the list, which isn't kept up with: its words and its record. */
  async readOnce(sessionId: string): Promise<void> {
    const r = this.#table.find(sessionId)
    if (!r) return
    if (!r.said) await this.#lookOnce(r)
    if (!r.listed) await this.#o.records.read(r.id)
  }

  /** The task a command started it with. */
  taskOf(sessionId: string): string | undefined {
    return this.#o.records.taskOf?.(this.#table.find(sessionId)?.id ?? sessionId)
  }

  under(sessionId: string): UnderSession | undefined {
    const r = this.#table.find(sessionId)
    if (!r) return undefined
    const t = r.said?.turn
    const stirredAt = lastActivityOf(r)
    const out: UnderSession = {
      at: atOf(r),
      ...this.#helpersNow(r),
      alive: r.alive,
      lastAliveAt: r.lastAliveAt,
      beganAt: r.times?.startedAt ?? r.head?.beganAt ?? Math.min(t && t.kind !== "none" && t.startedAt !== undefined ? t.startedAt : Infinity, r.firstSeenAt, stirredAt),
      moved: `${stirredAt}:${r.saidKey ?? ""}`,
      saidOutcome: t?.kind === "open" ? "stopped" : t?.kind === "closed" && t.how !== "done" ? (t.how === "failed" ? "failed" : "stopped") : "done",
      notItsOwnProvider: this.paidElsewhere(r.id),
      behind: this.#behind(r),
    }
    if (t?.kind === "closed" && t.endedAt !== undefined) out.turnEndedAt = t.endedAt
    if (r.parts.sealedEnd) out.sealedEnd = r.parts.sealedEnd
    const sealed = isolatedPart(r, this.#o.records, this.#report)
    if (sealed) out.sealed = sealed
    return out
  }

  #helpersNow(r: Dossier): Pick<UnderSession, "doing" | "helpers"> {
    const seen = new Map(seenHelpers(r, this.#shared.now()).seen.map((h) => [h.shown.helperId, h]))
    const doing = new Map([...seen].flatMap(([id, h]) => (h.last ? [[id, h.last] as const] : [])))
    // The board has them as the conversation lists them: it has no word for a workflow.
    const helpers = (r.said?.helpers ?? []).map((h) => {
      const { parent: _said, ...rest } = h
      const { state, parent } = seen.get(h.helperId)!.shown
      return { ...rest, state: state as SaidHelper["state"], ...(parent !== undefined ? { parent } : {}) }
    })
    return { helpers, doing }
  }

  /** When its conversation was last written: of a person's session that has a file and did not move away. */
  writtenAt(sessionId: string): number | undefined {
    const r = this.#table.find(sessionId)
    return r && this.#person(r) && !this.#movedAway(r.id) ? r.file?.mtimeMs : undefined
  }

  /** It runs with a provider that isn't the agent's own. */
  paidElsewhere(sessionId: string): boolean {
    const provider = this.#table.find(sessionId)?.parts.provider
    return provider !== undefined && provider.id !== "subscription"
  }

  /** The configuration folder a new session of Claude Code starts with: the account's in use. */
  claudeConfigDir(): string | undefined {
    return this.#folders.inUse()
  }

  now(): number {
    return this.#shared.now()
  }
}

/** The folder a session's copy was made from, as it is on disk: the card's own words for it are cleaned. */
function realOf(r: Dossier, records: RecordSource): string | undefined {
  const copy = records.get(r.id)?.copy ?? r.parts.sealed?.copy
  return typeof copy?.real === "string" && copy.real !== "" ? copy.real : undefined
}

/** A new one that Codex holds for this server, before its first turn: its own words wait for it. */
const heldNew = (r: Dossier): boolean => r.news?.heldNew === true && r.news.left === undefined && r.fileGone !== true

/** One that broke, or was changed from outside, says so where its last turn alone would say "stopped" (PROTOCOL §11.1). */
function endSaid(state: Decided, end: Parts["sealedEnd"] | undefined): Decided {
  return state.kind === "at_rest" && end?.how === "failed" && end.says !== undefined && end.says.trim() !== "" ? { kind: "at_rest", outcome: "failed", failure: end.says } : state
}

/** An isolated one is the server's own, also once it has ended or given way: nobody else ever had it in a terminal, and words to it bring it back (PROTOCOL §11.20). */
function placeOf(r: Dossier, isolated: boolean): Place {
  if (r.runByServer) return "server"
  if (r.carrier.terminal && !r.carrier.terminal.ended) return "own_terminal"
  if (isolated) return "server"
  return r.carrier.job || r.carrier.procFile?.kind === "bg" ? "background_job" : "outside_terminal"
}
