/**
 * A made-up computer for the tests: a folder shaped like the agents' own (real files), processes, held terminals,
 * news and a clock, all moved by the test; the real storage on a real state folder; the real live core with an app
 * connected to it, holding the picture as the app would.
 */
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile, utimes, unlink } from "node:fs/promises"
import { join, dirname } from "node:path"
import { openServerStorage, realDisk, type ServerStorage } from "../../../storage/src/index.ts"
import { answersOnDisk, createLiveCore, type LiveCore } from "../../../live/src/index.ts"
import { loadSample } from "../../../codec/src/testing/index.ts"
import type { BoardUse, LookupResult, SealedWaiting, SessionActivity, SessionSummary, ShortText, StartedBy } from "../../../codec/src/index.ts"
import { Watcher } from "../../src/watcher.ts"
import { sessionRequests, type RequestOptions } from "../../src/requests.ts"
import { knownSessions } from "../../src/offers.ts"
import type { AgentNews, TasksNews, ToolCallNews } from "../../src/sessions.ts"
import type {
  Conversations, ConversationAt, GoBetweens, HeldTerminal, HelperRows, LineSource, RepoSource, Said, SaidHelper, SessionTimes, ShownIn, StepsSource, LastStep, TasksSource, TasksSaid, Terminals, TimesSource, ToolCallsSaid, ToolCallsSource, Typed, Typing, UseOf, UseSaid,
  UseSource, WatchProblem,
} from "../../src/ports.ts"
import type { Computer, ProcessInfo } from "../../src/computer.ts"
import { claudeFolderName } from "../../src/agent-files.ts"
import { SealedRecords } from "../../src/sealed-records.ts"
import { turnedCalls } from "../../src/go-betweens.ts"
import { guard } from "../../src/guard.ts"
import { BoardHelpers, type AccountFolder } from "../../../conversations/src/index.ts"
import { ok, refuse } from "../../../codec/src/index.ts"
import { SIZE_START } from "../../../terminals/src/numbers.ts"
import { PLACE as SCRATCH } from "../../../../test/place.ts"

export { SCRATCH }

// ---------------------------------------------------------------------------------------------------------------------
// Time.

export class FakeTime {
  now: number
  #timers: { at: number; seq: number; fn: () => void; dead: boolean }[] = []
  #seq = 0
  constructor(start: number) {
    this.now = start
  }
  clock = { now: () => this.now }
  timer = {
    after: (ms: number, fn: () => void) => {
      const t = { at: this.now + Math.max(0, ms), seq: ++this.#seq, fn, dead: false }
      this.#timers.push(t)
      return () => {
        t.dead = true
      }
    },
  }
  /** The next timer due at or before `until`, taken out. */
  takeDue(until: number) {
    this.#timers = this.#timers.filter((t) => !t.dead)
    this.#timers.sort((a, b) => a.at - b.at || a.seq - b.seq)
    const t = this.#timers[0]
    if (!t || t.at > until) return undefined
    this.#timers.shift()
    return t
  }
  /** Sets the clock back (or forward) without running timers; timers keep their times relative to the old clock. */
  setBack(ms: number) {
    this.now -= ms
    for (const t of this.#timers) t.at -= ms
  }
  pending() {
    return this.#timers.filter((t) => !t.dead).length
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Processes.

export class FakeComputer implements Computer {
  procs = new Map<number, ProcessInfo>()
  boot = "boot-1"
  failing = false
  calls = 0
  /** The real path of a program, where it is another than its arguments say. */
  paths = new Map<number, string>()
  async programs(of: readonly ProcessInfo[]) {
    return new Map(of.flatMap((p) => (this.paths.has(p.pid) ? [[p.pid, this.paths.get(p.pid)!] as const] : [])))
  }
  async processes(): Promise<ProcessInfo[]> {
    this.calls++
    if (this.failing) throw new Error("EACCES")
    return [...this.procs.values()].map((p) => ({ ...p }))
  }
  async bootId(): Promise<string> {
    return this.boot
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Terminals.

export class FakeTerminals implements Terminals {
  terms = new Map<string, HeldTerminal>()
  #told = new Set<(id: string, now: HeldTerminal | null) => void>()
  list() {
    return [...this.terms.values()].map((t) => structuredClone(t))
  }
  onChange(told: (id: string, now: HeldTerminal | null) => void) {
    this.#told.add(told)
    return () => this.#told.delete(told)
  }
  set(t: HeldTerminal) {
    this.terms.set(t.terminalId, structuredClone(t))
    for (const f of this.#told) f(t.terminalId, structuredClone(t))
  }
  remove(id: string) {
    this.terms.delete(id)
    for (const f of this.#told) f(id, null)
  }
  listeners() {
    return this.#told.size
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The conversations' reader, as stand-ins: what each file "says" is set by the test.

/** Who follows which file, and what is told them: at once what the file says now, then each change, a copy to each. */
class Following<S> {
  readonly #who = new Map<string, Set<(s: S) => void>>()
  readonly #now: (path: string) => S | undefined
  /** Holds back what is told at once, as while a file is being read. */
  holding = false
  constructor(now: (path: string) => S | undefined) {
    this.#now = now
  }
  follow(path: string, told: (s: S) => void): () => void {
    const here = this.#who.get(path) ?? new Set()
    this.#who.set(path, here.add(told))
    queueMicrotask(() => !this.holding && here.has(told) && this.#to([told], path))
    return () => void here.delete(told)
  }
  tell(path: string): void {
    this.#to(this.#who.get(path) ?? [], path)
  }
  /** How many follow a file; without one, how many follow any. */
  count(path?: string): number {
    return [...this.#who].reduce((n, [of, who]) => n + (path === undefined || of === path ? who.size : 0), 0)
  }
  #to(who: Iterable<(s: S) => void>, path: string) {
    for (const told of who) {
      const s = this.#now(path)
      if (s !== undefined) told(structuredClone(s))
    }
  }
}

export class FakeConversations implements Conversations {
  said = new Map<string, Said>()
  readonly #following = new Following((path) => this.said.get(path))
  looks = 0
  watches = 0
  failLook = false
  watch(at: ConversationAt, told: (s: Said) => void) {
    this.watches++
    return this.#following.follow(at.path, told)
  }
  async look(at: ConversationAt) {
    this.looks++
    if (this.failLook) throw new Error("EIO")
    return structuredClone(this.said.get(at.path) ?? null)
  }
  set(path: string, s: Said) {
    this.said.set(path, s)
    this.#following.tell(path)
  }
  watching(path?: string) {
    return this.#following.count(path)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stand-ins for the conversations' times and for the files' repository facts.

export class FakeTimes implements TimesSource {
  times = new Map<string, SessionTimes>()
  readonly #following = new Following<SessionTimes>((path) => this.times.get(path) ?? { exact: true })
  watchTimes(at: ConversationAt, told: (t: SessionTimes) => void) {
    return this.#following.follow(at.path, told)
  }
  set(path: string, t: SessionTimes) {
    this.times.set(path, t)
    this.#following.tell(path)
  }
  watching() {
    return this.#following.count()
  }
}

export class FakeRepo implements RepoSource {
  /** What a look answers: a value, or a function that may take its time, fail or never answer. */
  facts = new Map<string, unknown>()
  asked: { folder: string; at: number }[] = []
  now: () => number = () => 0
  async repoFacts(folder: string) {
    this.asked.push({ folder, at: this.now() })
    const f = this.facts.get(folder)
    return (typeof f === "function" ? await f() : structuredClone(f)) as never
  }
  times(folder: string) {
    return this.asked.filter((a) => a.folder === folder).length
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stand-in for the accounts.

export class FakeAccounts {
  all: AccountFolder[] = []
  inUse: Record<"claude_code" | "codex", string> = { claude_code: "ac-usual", codex: "ac-usual" }
  failing = false
  folders(agent?: "claude_code" | "codex"): AccountFolder[] {
    if (this.failing) throw new Error("EIO")
    return this.all.filter((a) => agent === undefined || a.agent === agent).map((a) => ({ ...a }))
  }
  inUseId(agent: "claude_code" | "codex"): string {
    return this.inUse[agent]
  }
  set(accountId: string, o: Partial<AccountFolder>, agent: "claude_code" | "codex" = "claude_code") {
    Object.assign(this.all.find((a) => a.accountId === accountId && a.agent === agent)!, o)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stand-ins for what the conversations say of calls to MCP servers and of background tasks, and of what others did last.

/** What a file says of one matter, set piece by piece; a file nobody set says `nothing`. */
class SaidOf<S extends object> {
  readonly #said = new Map<string, S>()
  readonly #nothing: S
  protected readonly following = new Following((path) => this.of(path))
  looks: string[] = []
  constructor(nothing: S) {
    this.#nothing = nothing
  }
  get holding() {
    return this.following.holding
  }
  set holding(yes: boolean) {
    this.following.holding = yes
  }
  protected of(path: string): S {
    return structuredClone(this.#said.get(path) ?? this.#nothing)
  }
  protected known(path: string): boolean {
    return this.#said.has(path)
  }
  set(path: string, s: Partial<S>) {
    this.#said.set(path, { ...this.of(path), ...s })
    this.tell(path)
  }
  tell(path: string) {
    this.following.tell(path)
  }
  watching(path?: string) {
    return this.following.count(path)
  }
}

export class FakeToolCalls extends SaidOf<ToolCallsSaid> implements ToolCallsSource {
  constructor() {
    super({ known: true, open: [], ended: [], tellsBegin: false, helpersNotRead: 0 })
  }
  watchToolCalls(at: ConversationAt, told: (s: ToolCallsSaid) => void) {
    return this.following.follow(at.path, told)
  }
  async lookToolCalls(at: ConversationAt) {
    this.looks.push(at.path)
    return this.known(at.path) ? this.of(at.path) : null
  }
}

export class FakeTasks extends SaidOf<TasksSaid> implements TasksSource {
  constructor() {
    super({ known: true, tasks: [], endedElsewhere: [], helpersNotRead: 0 })
  }
  watchTasks(at: ConversationAt, told: (s: TasksSaid) => void) {
    return this.following.follow(at.path, told)
  }
  async lookTasks(at: ConversationAt) {
    this.looks.push(at.path)
    return { ...this.of(at.path), ...(this.holding ? { known: false } : {}) }
  }
}

export class FakeSteps implements StepsSource {
  programs = new Map<string, LastStep>()
  helpers = new Map<string, LastStep>()
  asked: string[] = []
  async ofProgram(_agent: "claude_code" | "codex", sessionId: string) {
    this.asked.push(sessionId)
    return structuredClone(this.programs.get(sessionId))
  }
  async ofHelper(_at: ConversationAt, helperId: string) {
    this.asked.push(helperId)
    return structuredClone(this.helpers.get(helperId))
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stand-ins for the line of isolated starts, the use, what a helper's own file says, the tickets, the typist and the berths.

/** A text as the server sends it when nothing in it had to be changed. */
export const text = (t: string): ShortText => ({ text: t, cut: false, covered: false, cleaned: false })

export class FakeLine implements LineSource {
  entries: SealedWaiting[] = []
  waiting() {
    return structuredClone(this.entries)
  }
  add(waitId: string, by: StartedBy, joinedAt: number, more: Partial<SealedWaiting> = {}) {
    const place = this.entries.filter((e) => e.place !== undefined).length + 1
    this.entries.push({ waitId, place, name: text(`Task ${waitId}`), folder: "/w", minutes: 30, onCopy: false, startedBy: by, joinedAt, state: { kind: "waiting" }, ...more })
  }
}

export class FakeUses implements UseSource {
  asked: UseOf[] = []
  answer: (of: UseOf) => Promise<UseSaid | null> | UseSaid | null = () => null
  async use(of: UseOf) {
    this.asked.push(structuredClone(of))
    return this.answer(of)
  }
}

/** The conversations' own rows, and what a test says a helper's file would tell. */
export class FakeHelperRows implements HelperRows {
  did = new Map<string, { last?: string; use?: BoardUse }>()
  asked: SaidHelper[][] = []
  /** Whose. */
  sessions: ConversationAt[] = []
  readonly #real = new BoardHelpers()
  async rows(session: ConversationAt, helpers: readonly SaidHelper[], o: { paidElsewhere?: boolean }) {
    this.asked.push([...helpers])
    this.sessions.push(session)
    const r = await this.#real.rows(session, helpers, o)
    for (const row of r.rows) {
      const d = this.did.get(row.helperId)
      if (d?.last !== undefined) row.last = guard(d.last, 200)
      if (d?.use) row.use = { ...d.use }
    }
    return r
  }
}

/** Types as the given typist does, as far as a name needs it: it asks before every key whether the terminal still shows the session. */
export class FakeTyping implements Typing {
  typed: { terminalId: string; text: string }[] = []
  outcome: Typed = { outcome: "done" }
  /** What happens between two keys. */
  between?: () => unknown
  stillShows: (terminalId: string) => boolean = () => true
  async say(terminalId: string, words: { text: string }): Promise<Typed> {
    if (!this.stillShows(terminalId)) return { outcome: "not_done" }
    await this.between?.()
    if (!this.stillShows(terminalId)) return { outcome: "not_done" }
    if (this.outcome.outcome !== "not_done") this.typed.push({ terminalId, text: words.text })
    return this.outcome
  }
}

export class FakeBerths implements ShownIn {
  shown = new Map<string, string | null>()
  setSession(terminalId: string, sessionId: string | null) {
    this.shown.set(terminalId, sessionId)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The app's side: the picture as the app holds it from the snapshot and the events.

export class FakeApp {
  sessions = new Map<string, SessionSummary>()
  activity = new Map<string, SessionActivity>()
  gone: { sessionId: string; why: string; moved?: unknown }[] = []
  events: any[] = []
  answers = new Map<string, any>()
  closed?: number
  end: { frame(d: string): void; closed(c: number): void }
  #n = 0
  constructor(core: LiveCore, deviceId = "dev-91c4e2") {
    const app = this
    this.end = core.openLive({
      connectionId: `conn-${Math.random().toString(36).slice(2)}`,
      deviceId,
      send(text) {
        app.#got(JSON.parse(text))
      },
      unsentBytes: () => 0,
      close(code) {
        app.closed = code
      },
    })
    this.end.frame(JSON.stringify({ type: "hello", protocol: 1, app: { version: "1.0.0", versionCode: 1000000, platform: "android" } }))
  }
  #got(f: any) {
    this.events.push(f)
    switch (f.type) {
      case "snapshot":
        this.sessions.clear()
        for (const s of f.sessions) this.sessions.set(s.id, s)
        this.activity.clear()
        for (const [k, v] of Object.entries(f.activity ?? {})) this.activity.set(k, v as SessionActivity)
        break
      case "session_changed":
        this.sessions.set(f.session.id, f.session)
        break
      case "session_gone":
        this.sessions.delete(f.sessionId)
        this.activity.delete(f.sessionId)
        this.gone.push({ sessionId: f.sessionId, why: f.why, moved: f.moved })
        break
      case "session_activity":
        this.activity.set(f.sessionId, f.activity)
        break
      case "tick":
        // The app answers the server's tick, so the connection never goes silent.
        queueMicrotask(() => this.closed === undefined && this.end.frame(JSON.stringify({ type: "tick", at: f.at })))
        break
      case "answer":
        this.answers.set(f.requestId, f)
        break
    }
  }
  /** Sends a request; the answer arrives in `answers` (call `world.settle()`). */
  send(type: string, fields: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
    const requestId = `r${++this.#n}-${Math.random().toString(36).slice(2, 8)}`
    this.end.frame(JSON.stringify({ type, requestId, ...fields, ...extra }))
    return requestId
  }
  close() {
    this.end.closed(1000)
  }
  #lastTick = -Infinity
  /** The app ticks on its own when it has said nothing for twenty seconds (or the clock went back), as a real one does. */
  keepAlive(now: number) {
    if (this.closed !== undefined) return
    if (now - this.#lastTick >= 20_000 || now < this.#lastTick) {
      this.#lastTick = now
      this.end.frame(JSON.stringify({ type: "tick", at: now }))
    }
  }
  state(id: string) {
    return this.sessions.get(id)?.state
  }
  changesIn(id: string) {
    return this.events.filter((e) => e.type === "session_changed" && e.session.id === id).map((e) => e.session as SessionSummary)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The world.

export interface WorldOptions {
  start?: number
  hiddenFolders?: string[]
  /** Project folders (by name) where the server's hidden look-ups run. */
  hiddenProjects?: string[]
  requests?: Partial<RequestOptions>
  noApp?: boolean
  noCore?: boolean
  folderAccess?: (f: string) => "closed" | "open" | "ask_first"
  versionInstalled?: (a: "claude_code" | "codex") => string | undefined
  // ---- The others' own, in place of a stand-in.
  times?: TimesSource
  repo?: RepoSource
  uses?: UseSource
  callsOut?: ToolCallsSource
  tasks?: TasksSource
  steps?: StepsSource
  computer?: Computer
  goBetweens?: GoBetweens
  toolCallsMoveAfterMs?: number
  nameNotTaken?: (sessionId: string, name: string) => void
}

export const T0 = Date.UTC(2026, 11, 14, 9, 0, 0)

/** Real time: the longest story takes about ten seconds on a small computer. */
const WORLD_WITHIN = 60_000

export class World {
  root!: string
  claude!: string
  codex!: string
  projects!: string
  time: FakeTime
  computer = new FakeComputer()
  terminals = new FakeTerminals()
  conversations = new FakeConversations()
  times = new FakeTimes()
  repo = new FakeRepo()
  accounts = new FakeAccounts()
  callsOut = new FakeToolCalls()
  tasks = new FakeTasks()
  steps = new FakeSteps()
  line = new FakeLine()
  uses = new FakeUses()
  helperRows = new FakeHelperRows()
  typing = new FakeTyping()
  berths = new FakeBerths()
  records!: SealedRecords
  storage!: ServerStorage
  core?: LiveCore
  watcher!: Watcher
  app?: FakeApp
  problems: WatchProblem[] = []
  /** What was said of cards that couldn't be sent whole. */
  leftOut: string[] = []
  /** What the stand-in for whoever stops a call typed. */
  typed: string[] = []
  o: WorldOptions

  /** No test with a server in it hangs: after this it fails, whatever it waits for. */
  #limit: ReturnType<typeof setTimeout>

  private constructor(o: WorldOptions) {
    this.o = o
    this.#limit = setTimeout(() => {
      throw new Error("a test with a server took longer than it may")
    }, WORLD_WITHIN)
    this.time = new FakeTime(o.start ?? T0)
  }

  static async make(o: WorldOptions = {}): Promise<World> {
    const w = new World(o)
    await mkdir(SCRATCH, { recursive: true })
    w.root = await mkdtemp(join(SCRATCH, "world-"))
    w.claude = join(w.root, "home", ".claude")
    w.codex = join(w.root, "home", ".codex")
    w.projects = join(w.root, "code")
    await mkdir(join(w.claude, "projects"), { recursive: true })
    await mkdir(join(w.claude, "sessions"), { recursive: true })
    await mkdir(join(w.codex, "sessions"), { recursive: true })
    await mkdir(w.projects, { recursive: true })
    for (const agent of ["claude_code", "codex"] as const) {
      w.accounts.all.push({ agent, accountId: "ac-usual", name: "Home", folder: agent === "codex" ? w.codex : w.claude, usual: true, removed: false })
    }
    await w.openServer()
    return w
  }

  /** Opens storage, the live core and the watcher (not started). */
  async openServer(): Promise<void> {
    const r = await openServerStorage({ root: join(this.root, "state"), disk: realDisk, clock: this.time.clock, notify: () => {}, settings: { projectsFolder: this.projects, phoneWayIn: true } })
    if (!r.ok) throw new Error("storage refused")
    this.storage = r.storage
    if (!this.o.noCore) {
      const snap = loadSample("snapshot").value as any
      this.core = createLiveCore({
        clock: this.time.clock,
        timer: this.time.timer,
        newId: () => `yes-${++this.#yes}-${"0".repeat(32)}`,
        // The live core brings a copy of the storage's types along.
        memory: answersOnDisk(this.storage.remembered as never),
        notices: () => this.storage.notices(),
        initial: { server: snap.server, settings: snap.settings, devices: snap.devices, appOffer: snap.appOffer },
      })
    }
    this.repo.now = () => this.time.now
    const report = (p: WatchProblem) => void this.problems.push(p)
    const { clock, timer } = this.time
    this.records = new SealedRecords(this.storage.folder, report)
    this.typing.stillShows = (terminalId) => this.watcher.stillShows(terminalId)
    this.watcher = new Watcher({
      clock, timer, report,
      computer: this.o.computer ?? this.computer,
      folders: { claude: [this.claude], codex: [this.codex] },
      accounts: this.accounts,
      conversations: this.conversations,
      times: this.o.times ?? this.times,
      callsOut: this.o.callsOut ?? this.callsOut,
      tasks: this.o.tasks ?? this.tasks,
      steps: this.o.steps ?? this.steps,
      terminals: this.terminals,
      berths: this.berths,
      typing: this.typing,
      storage: this.storage,
      repo: this.o.repo ?? this.repo,
      line: this.line,
      records: this.records,
      goBetweens: this.o.goBetweens ?? turnedCalls(this.storage.turnedCalls),
      picture: this.core?.picture ?? { setSession: () => {}, setActivity: () => true, removeSession: () => true },
      hiddenFolders: [...(this.o.hiddenFolders ?? []), ...(this.o.hiddenProjects ?? []).map((n) => this.folder(n))],
      folderAccess: this.o.folderAccess ?? (() => "closed"),
      installedVersion: this.o.versionInstalled,
      nameNotTaken: this.o.nameNotTaken,
      leftOut: (says) => void this.leftOut.push(says),
      toolCallsMoveAfterMs: this.o.toolCallsMoveAfterMs,
    })
    this.core?.serve(sessionRequests({
      watcher: this.watcher, clock, timer, report,
      computerName: () => "choirbook",
      past: { lookup: (id) => this.past(id) },
      helperRows: this.helperRows,
      uses: this.o.uses ?? this.uses,
      line: this.line,
      endJob: async () => {},
      ...this.o.requests,
    }))
    // Stand-in for the conversations' piece, which answers look-ups.
    this.core?.serve({ "session.lookup": async (req) => ok(await this.past(req.sessionId)) })
    // Stand-in for whoever asks an agent to stop a call: what it takes from the watcher, and what it types.
    this.core?.serve({
      "session.tool_call.stop": async (req) => {
        const c = this.watcher.toolCall(req.sessionId, req.callId)
        if (!c) return refuse("gone", "This call has ended by now.")
        if (!c.canStop) return refuse("not_controllable", "The agent's turn is waiting for exactly this. Stop the turn, and both are over.")
        if (c.stopAskedAt !== undefined) return ok({ done: true, already: true })
        this.typed.push(`Stop the background task ${c.taskId} (${c.server.text}, ${c.tool.text}), and go on without it.`)
        this.watcher.toolCallStopAsked(req.sessionId, req.callId, this.time.now)
        return ok({ done: true, already: false })
      },
    })
  }
  #yes = 0

  /** Stand-in for the history: a conversation is there as long as its file is. */
  async past(id: string): Promise<LookupResult> {
    const sessions = knownSessions(this.watcher)
    const session = sessions.listed(id)
    if (session) return { kind: "listed", session }
    const moved = sessions.movedTo(id)
    if (moved) return { kind: "moved", moved }
    const path = this.watcher.under(id)?.at?.path
    const s = path === undefined ? undefined : this.conversations.said.get(path)
    const endedAt = this.watcher.writtenAt(id)
    if (!s || endedAt === undefined) return { kind: "gone" }
    const { turn } = s
    const own = turn.kind === "open" ? "computer_went_down" : turn.kind === "none" ? "done" : turn.how === "wall" ? "failed" : turn.how
    const folder = s.folder ?? ""
    return {
      kind: "history",
      item: {
        sessionId: id, agent: s.at.agent, name: guard(s.title?.text ?? s.firstMessage ?? "Unnamed conversation", 80), project: { folder, name: folder.split("/").at(-1)! },
        endedAt: Math.round(endedAt), folderAway: false, outcome: sessions.kept(id)?.outcome ?? own, ...(s.lastWords ? { lastWords: guard(s.lastWords.text, 200) } : {}),
      },
    }
  }

  /** Starts the watcher and connects the app. */
  async start(): Promise<void> {
    await this.watcher.start()
    await this.settle()
    if (this.core && !this.o.noApp) {
      this.app = new FakeApp(this.core)
      await this.settle()
    }
  }

  /** Lets everything under way finish (no time passes). */
  async settle(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await this.watcher.idle()
      await this.storage.idle()
      await new Promise((r) => setImmediate(r))
    }
  }

  /** Moves the clock forward, running every timer due on the way. */
  async advance(ms: number): Promise<void> {
    const until = this.time.now + ms
    for (;;) {
      const t = this.time.takeDue(until)
      if (!t) break
      if (t.at > this.time.now) this.time.now = t.at
      this.app?.keepAlive(this.time.now)
      t.fn()
      await this.settle()
    }
    this.time.now = until
    await this.settle()
  }

  /** One full look now, then the picture's joining second. */
  async look(): Promise<void> {
    await this.watcher.refresh()
    await this.advance(1_100)
  }

  /** Stops the server (watcher, core); keeps files, processes, terminals. */
  async stopServer(): Promise<void> {
    this.app?.close()
    this.app = undefined
    this.watcher.stop()
    await this.settle()
    await this.storage.idle()
  }

  async restartServer(): Promise<void> {
    await this.stopServer()
    this.time = Object.assign(new FakeTime(this.time.now), {})
    await this.openServer()
    await this.start()
  }

  /** The computer restarts: every process and terminal ends; a new boot. The server comes back with it. */
  async restartComputer(downMs = 60_000): Promise<void> {
    await this.stopServer()
    this.computer.procs.clear()
    for (const id of [...this.terminals.terms.keys()]) this.terminals.terms.delete(id)
    this.computer.boot = `boot-${Math.random().toString(36).slice(2)}`
    this.time = new FakeTime(this.time.now + downMs)
    await this.openServer()
    await this.start()
  }

  async close(): Promise<void> {
    clearTimeout(this.#limit)
    this.app?.close()
    this.watcher.stop()
    await this.settle()
    await rm(this.root, { recursive: true, force: true })
    // Every summary and activity the watcher made was whole and written by the codec's own writer.
    const refused = this.problems.filter((p) => p.kind === "summary_refused")
    if (refused.length > 0) throw new Error(`summaries refused: ${JSON.stringify(refused)}`)
  }

  // ---- Files.

  folder(name: string): string {
    return join(this.projects, name)
  }

  async makeFolder(name: string): Promise<string> {
    const f = this.folder(name)
    await mkdir(f, { recursive: true })
    return f
  }

  /** Another account, with a folder of its own. Gives the folder. */
  async addAccount(accountId: string, name: string, agent: "claude_code" | "codex" = "claude_code"): Promise<string> {
    const folder = join(this.root, "state", "agent-folders", agent, accountId)
    await mkdir(join(folder, agent === "codex" ? "sessions" : "projects"), { recursive: true, mode: 0o700 })
    if (agent === "claude_code") await mkdir(join(folder, "sessions"), { recursive: true })
    this.accounts.all.push({ agent, accountId, name, folder, usual: false, removed: false })
    return folder
  }

  claudePath(id: string, folder: string, home = this.claude): string {
    return join(home, "projects", claudeFolderName(folder), `${id}.jsonl`)
  }

  /** Writes a Claude Code conversation file (its first line as given) and what it says. */
  async claudeConvo(id: string, folder: string, said: Partial<Said> = {}, o: { firstLine?: Record<string, unknown>; mtime?: number; home?: string } = {}): Promise<string> {
    const path = this.claudePath(id, folder, o.home)
    await mkdir(dirname(path), { recursive: true })
    const line = o.firstLine ?? { type: "user", isSidechain: false, cwd: folder, sessionId: id, entrypoint: "cli", message: { role: "user", content: "Name the apple trees" } }
    await writeFile(path, JSON.stringify(line) + "\n")
    const mt = o.mtime ?? said.stirredAt ?? this.time.now
    await utimes(path, mt / 1000, mt / 1000)
    this.conversations.set(path, saidOf(path, "claude_code", id, folder, said))
    return path
  }

  codexPath(id: string, at = this.time.now, home = this.codex): string {
    const d = new Date(at)
    const p = (n: number) => String(n).padStart(2, "0")
    const day = `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}`
    const stamp = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}-${p(d.getUTCMinutes())}-${p(d.getUTCSeconds())}`
    return join(home, "sessions", day, `rollout-${stamp}-${id}.jsonl`)
  }

  async codexConvo(id: string, folder: string, said: Partial<Said> = {}, o: { source?: unknown; mtime?: number; meta?: Record<string, unknown>; home?: string } = {}): Promise<string> {
    const path = this.codexPath(id, this.time.now, o.home)
    await mkdir(dirname(path), { recursive: true })
    const meta = { type: "session_meta", payload: { id, cwd: folder, source: o.source ?? "cli", originator: "codex-tui", ...o.meta } }
    await writeFile(path, JSON.stringify(meta) + "\n")
    const mt = o.mtime ?? said.stirredAt ?? this.time.now
    await utimes(path, mt / 1000, mt / 1000)
    this.conversations.set(path, saidOf(path, "codex", id, folder, said))
    return path
  }

  /** Changes what a conversation says (and touches its file). */
  async say(path: string, change: Partial<Said>): Promise<void> {
    const old = this.conversations.said.get(path)!
    const next = { ...old, ...change }
    next.stirredAt ??= this.time.now
    if (change.stirredAt === undefined) next.stirredAt = this.time.now
    await utimes(path, this.time.now / 1000, this.time.now / 1000).catch(() => {})
    this.conversations.set(path, next)
  }

  async deleteFile(path: string): Promise<void> {
    await unlink(path)
    this.conversations.said.delete(path)
  }

  // ---- Processes.

  process(p: Partial<ProcessInfo> & { pid: number; argv: string[] }): ProcessInfo {
    const full: ProcessInfo = { ppid: 1, start: String(p.pid * 7), startedAt: this.time.now, ...p }
    this.computer.procs.set(p.pid, full)
    return full
  }

  kill(pid: number): void {
    this.computer.procs.delete(pid)
  }

  /** A running Claude Code with its process file. */
  async claudeRunning(pid: number, sessionId: string, folder: string, f: Record<string, unknown> = {}, home = this.claude): Promise<void> {
    const p = this.process({ pid, argv: ["claude"], cwd: folder })
    await this.processFile(pid, { sessionId, cwd: folder, startedAt: p.startedAt, procStart: p.start, kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: this.time.now, ...f }, home)
  }

  async processFile(pid: number, f: Record<string, unknown>, home = this.claude): Promise<void> {
    const path = join(home, "sessions", `${pid}.json`)
    await writeFile(path, JSON.stringify({ pid, version: "2.1.345", updatedAt: this.time.now, ...f }))
    await utimes(path, this.time.now / 1000, this.time.now / 1000)
  }

  async removeProcessFile(pid: number): Promise<void> {
    await rm(join(this.claude, "sessions", `${pid}.json`), { force: true })
  }

  async job(jobId: string, j: Record<string, unknown>, home = this.claude): Promise<void> {
    const path = join(home, "jobs", jobId, "state.json")
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, JSON.stringify(j))
    await utimes(path, this.time.now / 1000, this.time.now / 1000)
  }

  async prCache(c: Record<string, unknown>): Promise<void> {
    await writeFile(join(this.claude, "gh-pr-status-cache.json"), JSON.stringify(c))
  }

  // ---- Terminals and news.

  terminal(t: Partial<HeldTerminal> & { terminalId: string; folder: string }): void {
    const prev = this.terminals.terms.get(t.terminalId)
    this.terminals.set({ agent: "claude_code", startedAt: this.time.now, ...SIZE_START, screen: { kind: "box", working: false }, ...prev, ...t } as HeldTerminal)
  }

  news(n: NewsIn): void {
    this.watcher.hear({ at: this.time.now, ...n } as AgentNews)
  }

  /** What the asks piece tells of a call, from the hooks. */
  call(n: CallIn): void {
    this.watcher.hearToolCall({ agent: "claude_code", at: this.time.now, ...n } as ToolCallNews)
  }

  /** The whole list a hook gives at a stop; without `tasks`: it had none to give. */
  listed(n: Omit<TasksNews, "agent" | "at"> & { at?: number }): void {
    this.watcher.hearTasks({ agent: "claude_code", at: this.time.now, ...n })
  }

  // ---- What the watcher and the app show.

  summary(id: string): SessionSummary | undefined {
    return this.watcher.get(id)?.summary
  }

  appState(id: string) {
    return this.app?.sessions.get(id)?.state
  }

  /** Sends a request from the app and waits for its answer. */
  async ask(type: string, fields: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<any> {
    const id = this.app!.send(type, fields, extra)
    for (let i = 0; i < 50 && !this.app!.answers.has(id); i++) await this.settle()
    // A handler reads real files: on a busy computer that takes longer than any number of turns of the event loop.
    for (const until = performance.now() + 5_000; !this.app!.answers.has(id) && performance.now() < until; await this.settle()) await new Promise((r) => setTimeout(r, 2))
    return this.app!.answers.get(id)
  }
}

export type NewsIn = AgentNews extends infer T ? (T extends unknown ? Omit<T, "at"> & { at?: number } : never) : never

export type CallIn = ToolCallNews extends infer T ? (T extends unknown ? Omit<T, "agent" | "at"> & { at?: number; agent?: "claude_code" | "codex" } : never) : never

export function saidOf(path: string, agent: "claude_code" | "codex", id: string, folder: string, s: Partial<Said>): Said {
  return {
    at: { agent, sessionId: id, path },
    folder,
    turn: { kind: "none" },
    open: [],
    helpers: [],
    workflows: [],
    backgroundCommands: [],
    queued: [],
    ...s,
  }
}

/** A UUID made from a number, for readable tests. */
export function uuid(n: number, tag = 0): string {
  const h = n.toString(16).padStart(8, "0")
  return `${h}-0000-4000-8000-${tag.toString(16).padStart(12, "0")}`
}

/** Chance that comes again the same, from 0 up to 1: each draw is the first six bytes of the SHA-256 (FIPS 180-4) of the seed and its number. */
export function seeded(seed: number): () => number {
  let drawn = 0
  return () => createHash("sha256").update(`${seed}/${drawn++}`).digest().readUIntBE(0, 6) / 2 ** 48
}

/** A turn that goes on. */
export const open = (at: number, by: "agent" | "person" = "person") => ({ kind: "open" as const, startedAt: at, by })
/** A turn that is over. */
export const closed = (start: number, end: number, how: "done" | "failed" | "stopped" = "done") => ({ kind: "closed" as const, startedAt: start, endedAt: end, how })

/** A world for one story, gone when the story is told. */
export async function inWorld(fn: (w: World) => Promise<void>, o: WorldOptions = {}): Promise<void> {
  const w = await World.make(o)
  try {
    await fn(w)
  } finally {
    await w.close()
  }
}
