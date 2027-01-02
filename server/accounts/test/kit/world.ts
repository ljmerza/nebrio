/**
 * The made-up computer for the tests: the real storage on a temporary folder, the real live core with a fake app on
 * it (`FakeApp`, holding the picture as an app does), the given terminals, a stand-in Claude Code (never the real one),
 * a stand-in provider, a stand-in Codex, and the sessions as the watcher would show them (`FakeSessions`).
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"
import { loadSample, readByName } from "../../../codec/src/testing/index.ts"
import { answersOnDisk, createLiveCore, type LiveCore, type LiveSocket } from "../../../live/src/index.ts"
import { openServerStorage, realDisk, type Disk, type OwnerNotice, type ServerStorage } from "../../../storage/src/index.ts"
import { createSignInTerminals, createTerminals, createTypist, type SignInTerminals, type TerminalsServer } from "../../../terminals/src/index.ts"
import { type SessionSummary, type SessionStop } from "../../../codec/src/index.ts"
import { mask } from "../../../conversations/src/index.ts"
import type { Known } from "../../../sessions/src/index.ts"
import type { Sessions } from "../../src/ports.ts"
import { createAccounts, type Accounts, type AccountsOptions } from "../../src/index.ts"
import { programName, realRunner, type Runner, type Timer, type Clock } from "../../src/ports.ts"
import { EDITORS } from "../../../upkeep/src/setup/editors.ts"
import { projectDirName } from "../../src/claude/lookup.ts"
import { SIZE_START } from "../../../terminals/src/numbers.ts"
import { PLACE as SCRATCH } from "../../../../test/place.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const STANDIN = path.join(HERE, "standin-claude.ts")

const made: string[] = []
process.once("exit", () => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true })
})
/** A folder for one test; gone at the latest when its file is done. */
export function tempDir(tag: string): string {
  fs.mkdirSync(SCRATCH, { recursive: true })
  made.push(fs.mkdtempSync(path.join(SCRATCH, `${tag.slice(0, 5)}-`)))
  return made.at(-1)!
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export async function until(test: () => boolean | Promise<boolean>, ms = 30_000, what: string | (() => string) = "a condition"): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${typeof what === "function" ? what() : what}`)
}

/** The processes that have a folder named in what they were started with. None where the system doesn't show it (`/proc`). */
function startedWith(dir: string): string[] {
  const has = (pid: string): boolean => {
    try {
      return fs.readFileSync(`/proc/${pid}/environ`, "utf8").includes(dir)
    } catch {
      return false
    }
  }
  return (fs.existsSync("/proc") ? fs.readdirSync("/proc") : []).filter((n) => /^\d+$/.test(n) && n !== String(process.pid) && has(n))
}

/** A message as the contract's sample of that name has it. */
export const sample = (name: string): Frame => loadSample(name).value as Frame

// ---- no real agent, ever ----------------------------------------------------------------------------------------------

/**
 * A runner that starts nothing but node with a stand-in. A program named claude is refused; the computer's own opener of pages is only written down,
 * and answers as `opener` says.
 */
export const ranPrograms: { command: string; argsBefore: string[]; args: string[] }[] = []
export const opener: { end: "done" | "failed" } = { end: "done" }
export const guardedRunner: Runner = {
  run(p, args, o) {
    ranPrograms.push({ command: p.command, argsBefore: [...(p.argsBefore ?? [])], args: [...args] })
    if (p.command === "/usr/bin/open") return Promise.resolve({ end: opener.end, said: "" })
    if (programName(p.command) === "claude" || (p.argsBefore ?? []).some((a) => programName(a) === "claude")) throw new Error("refused: a program named claude")
    if (p.command !== process.execPath) throw new Error("refused: not a stand-in")
    return realRunner.run(p, args, o)
  },
}

// ---- time the test moves --------------------------------------------------------------------------------------------

export class FakeTime implements Clock, Timer {
  #now: number
  #jobs: { at: number; fn: () => void; id: number }[] = []
  #n = 0
  constructor(start = Date.UTC(2026, 11, 15, 12, 0, 0)) {
    this.#now = start
  }
  now(): number {
    return this.#now
  }
  after(ms: number, fn: () => void): () => void {
    const id = ++this.#n
    this.#jobs.push({ at: this.#now + Math.max(0, ms), fn, id })
    return () => {
      this.#jobs = this.#jobs.filter((j) => j.id !== id)
    }
  }
  /** How far off each job is now, soonest first (to wait until the code has planned something). */
  dueIn(): number[] {
    return this.#jobs.map((j) => j.at - this.#now).sort((a, b) => a - b)
  }
  /** Moves the clock, running what falls due in order (with a pause for promises between). */
  async advance(ms: number): Promise<void> {
    const end = this.#now + ms
    for (;;) {
      this.#jobs.sort((a, b) => a.at - b.at || a.id - b.id)
      const next = this.#jobs[0]
      if (!next || next.at > end) break
      this.#jobs.shift()
      this.#now = Math.max(this.#now, next.at)
      next.fn()
      await sleep(5)
    }
    this.#now = end
    await sleep(5)
  }
  /** Moves the clock without running anything (the computer slept). */
  jump(ms: number): void {
    this.#now += ms
  }
  pending(): number {
    return this.#jobs.length
  }
}

// ---- the sessions, as the watcher shows them ------------------------------------------------------------------------

export function baseSummary(id: string, over: Partial<SessionSummary> = {}): SessionSummary {
  const s = structuredClone((loadSample("session_changed").value as { session: SessionSummary }).session) as SessionSummary & Record<string, unknown>
  delete s.menu
  delete s.goOnSwitch
  delete s.turn
  delete s.workingWord
  s.id = id
  s.shortId = id.slice(0, 6).replace(/[^a-z0-9]/gi, "x")
  s.state = { kind: "at_rest", outcome: "computer_went_down" } as SessionSummary["state"]
  s.asks = []
  return { ...s, ...over } as SessionSummary
}

type Parts = { stop: SessionStop; goOnSwitch: boolean; provider: { id: string; name: string } }

export class FakeSessions implements Sessions {
  readonly known = new Map<string, Known>()
  readonly parts = new Map<string, Partial<Parts>>()
  readonly #listeners = new Set<(id: string, k: Known | null) => void>()
  readonly moves = new Map<string, { to: string }>()
  readonly core: LiveCore
  constructor(core: LiveCore) {
    this.core = core
  }

  add(k: Omit<Known, "summary"> & { summary: SessionSummary }): Known {
    this.known.set(k.id, k)
    this.#publish(k.id)
    return k
  }
  change(id: string, f: (s: SessionSummary) => void): void {
    const k = this.known.get(id)!
    f(k.summary)
    this.#publish(id)
  }
  remove(id: string): void {
    this.known.delete(id)
    this.core.picture.removeSession(id, { why: "ended" })
    for (const l of this.#listeners) l(id, null)
  }
  #withParts(k: Known): Known {
    const p = this.parts.get(k.id) ?? {}
    const s = { ...k.summary } as SessionSummary & Record<string, unknown>
    if (p.stop && s.sealed?.overBecause === undefined) s.stop = p.stop
    else delete s.stop
    if (p.goOnSwitch !== undefined) s.goOnSwitch = p.goOnSwitch
    else delete s.goOnSwitch
    if (p.provider) s.provider = p.provider
    return { ...k, summary: s }
  }
  #publish(id: string): void {
    const k = this.known.get(id)
    if (!k) return
    const w = this.#withParts(k)
    this.core.picture.setSession(w.summary)
    for (const l of this.#listeners) l(id, w)
  }
  get(id: string): Known | undefined {
    const k = this.known.get(id)
    return k ? this.#withParts(k) : undefined
  }
  list(): Known[] {
    return [...this.known.values()].map((k) => this.#withParts(k))
  }
  onChange(told: (id: string, now: Known | null) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }
  part(id: string, part: string, value: unknown): void {
    const p = (this.parts.get(id) ?? {}) as Record<string, unknown>
    if (value === null) delete p[part]
    else p[part] = value
    this.parts.set(id, p)
    if (this.known.has(id)) {
      const w = this.#withParts(this.known.get(id)!)
      this.core.picture.setSession(w.summary)
    }
  }
  stopOf(id: string): SessionStop | undefined {
    return this.parts.get(id)?.stop
  }
  movedTo(id: string) {
    const m = this.moves.get(id)
    return m ? ({ to: m.to, how: "moved_provider", old: "still_there", at: Date.now() } as never) : null
  }
}

// ---- the app --------------------------------------------------------------------------------------------------------

export type Frame = Record<string, any>

export class FakeApp {
  readonly frames: Frame[] = []
  readonly end: ReturnType<LiveCore["openLive"]>
  #n = 0
  closed?: number
  picture: Frame = {}
  readonly deviceId: string
  constructor(core: LiveCore, deviceId: string) {
    this.deviceId = deviceId
    const socket: LiveSocket = {
      connectionId: crypto.randomUUID(),
      deviceId,
      send: (text: string) => this.#got(JSON.parse(text)),
      unsentBytes: () => 0,
      close: (code: number) => {
        this.closed = code
      },
    }
    this.end = core.openLive(socket)
    this.end.frame(JSON.stringify({ type: "hello", protocol: 1, app: { version: "1.0.0", versionCode: 1000000, platform: "android" } }))
  }
  #got(f: Frame): void {
    this.frames.push(f)
    if (f.type === "snapshot") this.picture = { agents: f.agents, providers: f.providers, signIn: f.signIn, sessions: f.sessions, accounts: f.accounts, runsOn: f.runsOn }
    if (f.type === "agent_changed") {
      const list = (this.picture.agents ?? []).filter((a: Frame) => a.agent !== f.agent.agent)
      this.picture.agents = [...list, f.agent]
    }
    if (f.type === "providers_changed") this.picture.providers = f.providers
    if (f.type === "accounts_changed") this.picture.accounts = f.accounts
    if (f.type === "runs_on_changed") this.picture.runsOn = f.runsOn
    if (f.type === "signin_changed") this.picture.signIn = f.signIn
    if (f.type === "session_changed") this.picture.sessions = [...(this.picture.sessions ?? []).filter((s: Frame) => s.id !== f.session.id), f.session]
  }
  agent(name: string): Frame | undefined {
    return (this.picture.agents ?? []).find((a: Frame) => a.agent === name)
  }
  session(id: string): Frame | undefined {
    return (this.picture.sessions ?? []).find((s: Frame) => s.id === id)
  }
  events(type: string): Frame[] {
    return this.frames.filter((f) => f.type === type)
  }
  /** Sends a request and waits for its answer. */
  async ask(type: string, fields: Record<string, unknown> = {}, o: { confirmed?: string[]; requestId?: string; ms?: number } = {}): Promise<Frame> {
    const requestId = o.requestId ?? `r-${++this.#n}-${crypto.randomBytes(3).toString("hex")}`
    const from = this.frames.length
    this.end.frame(JSON.stringify({ type, requestId, ...(o.confirmed ? { confirmed: o.confirmed } : {}), ...fields }))
    const ms = o.ms ?? 45_000
    const t0 = Date.now()
    for (;;) {
      const a = this.frames.slice(from).find((f) => f.type === "answer" && f.requestId === requestId)
      if (a) return a
      if (Date.now() - t0 > ms) throw new Error(`no answer to ${type}`)
      await sleep(10)
    }
  }
  /** Sends, and if asked for a yes, gives it (a new request id with `confirmed`). */
  async askConfirmed(type: string, fields: Record<string, unknown> = {}): Promise<{ first: Frame; answer: Frame }> {
    const first = await this.ask(type, fields)
    if (first.refused?.cause !== "needs_confirmation") return { first, answer: first }
    return { first, answer: await this.ask(type, fields, { confirmed: [first.refused.confirmation.id] }) }
  }
  close(): void {
    this.end.closed(1000)
  }
  /** Every frame the app got is a message of the contract, read as the server writes them. */
  assertValid(): void {
    for (const f of this.frames) {
      const name = f.type === "answer" ? `${f.to}.answer` : f.type
      const r = readByName(name, { parsed: f }, "write")
      if (!r.ok) throw new Error(`${name} isn't a message of the contract: ${r.problem} at ${r.path}`)
    }
  }
}

// ---- the stand-in provider -------------------------------------------------------------------------------------------

export { startProvider, type StandinProvider } from "./provider.ts"

// ---- conversation files ---------------------------------------------------------------------------------------------

export function conversationPath(configDir: string, folder: string, sessionId: string): string {
  return path.join(configDir, "projects", projectDirName(folder), `${sessionId}.jsonl`)
}

export function writeLines(file: string, lines: Record<string, unknown>[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n")
}

export function appendLines(file: string, lines: Record<string, unknown>[]): void {
  fs.appendFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n")
}

// ---- the world ------------------------------------------------------------------------------------------------------

export interface World {
  dir: string
  storage: ServerStorage
  core: LiveCore
  sessions: FakeSessions
  terminals: TerminalsServer
  signInTerminals: SignInTerminals
  /** Types into the terminal of an agent's own sign-in, through the way in an app has. */
  typeAt(attemptId: string, text: string, app?: FakeApp): Promise<void>
  accounts: Accounts
  app: FakeApp
  time: FakeTime
  standinDir: string
  configDir: string
  problems: unknown[]
  notices: OwnerNotice[]
  setStandin(state: Record<string, unknown>): void
  standinState(): Record<string, any>
  calls(): Record<string, any>[]
  /** Restarts the server: a new storage, core and accounts on the same folders (terminals kept by their berths). */
  restart(o?: Partial<WorldOptions>): Promise<World>
  /** Another device's app. */
  device(n: number): Promise<FakeApp>
  close(): Promise<void>
}

export interface WorldOptions {
  standin: Record<string, unknown>
  claude: boolean
  codex: AccountsOptions["codex"]
  http: AccountsOptions["http"]
  lookup: AccountsOptions["lookup"]
  addressOf: AccountsOptions["addressOf"]
  machine: AccountsOptions["machine"]
  settings: Partial<{ continueAfterSignIn: boolean; withCodex: boolean; sealed: boolean; newestModel: boolean }>
  waits: AccountsOptions["waits"]
  start: boolean
  dir: string
  time: FakeTime
  claudeSettings: Record<string, unknown>
  /** The disk everything of the server's goes through. */
  disk: Disk
  /** Stand-ins for the pieces it is joined to. */
  joined: Partial<Pick<AccountsOptions, "codexAccounts" | "isolatedAgain" | "isolatedBox" | "recordedProvider" | "signInTerminals" | "startedWith">>
  managedSettings: string[]
  /** Run on the first start only, before the server: what the agents had there. */
  before: (configDir: string) => unknown
  claudeEnv: Record<string, string>
  zone: string
}

/** A berth whose program has ended is gone this soon: a test looks at its last screen at once, and many of them weigh on the computer. */
const LINGER = 2_000

/** What the computer is called in the contract's samples. */
export const COMPUTER = "attic-box"

/** The time limit of a test that starts a server: the longest takes some 10 s here, a loaded computer several times that. */
export const LIMIT = { timeout: 60_000 }

export async function makeWorld(o: Partial<WorldOptions> = {}): Promise<World> {
  const dir = o.dir ?? tempDir("acct")
  const time = o.time ?? new FakeTime(Math.floor(Date.now() / 1000) * 1000)
  const standinDir = path.join(dir, "standin")
  const configDir = path.join(dir, "cfg")
  const projects = path.join(dir, "projects")
  for (const d of [standinDir, configDir, projects]) fs.mkdirSync(d, { recursive: true })
  if (o.standin && !o.dir) fs.writeFileSync(path.join(standinDir, "state.json"), JSON.stringify(o.standin))
  else if (!fs.existsSync(path.join(standinDir, "state.json"))) fs.writeFileSync(path.join(standinDir, "state.json"), JSON.stringify({ auth: { loggedIn: true, subscriptionType: "max" } }))
  if (o.claudeSettings) fs.writeFileSync(path.join(configDir, "settings.json"), JSON.stringify(o.claudeSettings))
  if (!o.dir) o.before?.(configDir)
  const problems: unknown[] = []
  const notices: OwnerNotice[] = []
  const opened = await openServerStorage({ root: path.join(dir, "state"), disk: o.disk ?? realDisk, clock: time, notify: (n) => void notices.push(n), settings: { projectsFolder: projects, phoneWayIn: true } })
  if (!opened.ok) throw new Error("storage refused")
  const storage = opened.storage
  const snap = loadSample("snapshot").value as Record<string, any>
  const settings = { ...snap.settings, ...(o.settings ?? {}) }
  for (const k of ["withCodex", "continueAfterSignIn"] as const) await storage.settings.set(k, settings[k] !== false)
  const { features: _f, ...server } = structuredClone(snap.server)
  server.name = COMPUTER
  const devices = (snap.devices as Record<string, unknown>[]).map(({ thisDevice: _t, ...d }) => d)
  const core = createLiveCore({
    clock: { now: () => Date.now() },
    timer: { after: (ms, fn) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t) } },
    newId: () => crypto.randomBytes(16).toString("base64url"),
    // The live core brings its own copy of the storage's types.
    memory: answersOnDisk(storage.remembered as never),
    notices: () => storage.notices(),
    initial: { server, settings, devices: devices as never, appOffer: null },
  })
  const sessions = new FakeSessions(core)
  const terminals = createTerminals({ dir: path.join(dir, "t"), mask })
  const { start } = terminals
  terminals.start = (req) => start.call(terminals, { lingerMs: LINGER, ...req })
  await terminals.ready()
  const signInTerminals = createSignInTerminals({ dir: path.join(dir, "t") })
  const accounts = await createAccounts({
    startedWith: { PATH: process.env.PATH, HOME: dir, TERM: "xterm-256color" },
    signInTerminals,
    ...o.joined,
    managedSettings: o.managedSettings ?? [path.join(dir, "managed-settings.json")],
    clock: time,
    timer: time,
    report: (p) => problems.push(p),
    core,
    storage,
    sessions,
    terminals,
    typist: createTypist(terminals, { conversation: { timesSaid: async () => null }, stillShows: () => true }),
    toml: EDITORS.toml,
    claude: o.claude === false ? null : { program: { command: process.execPath, argsBefore: [STANDIN] }, folder: configDir, env: { STANDIN_DIR: standinDir, CLAUDE_CONFIG_DIR: configDir, ...o.claudeEnv } },
    ...(o.codex ? { codex: o.codex } : {}),
    ownFolder: path.join(dir, "own"),
    machine: o.machine ?? "linux",
    runner: guardedRunner,
    ...(o.http ? { http: o.http } : {}),
    ...(o.lookup ? { lookup: o.lookup } : {}),
    addressOf: o.addressOf ?? (async () => undefined),
    zone: o.zone ?? "UTC",
    ...(o.waits ? { waits: o.waits } : {}),
  })
  core.serve(accounts.handlers)
  if (o.start !== false) await accounts.start()
  const connect = async (n: number): Promise<FakeApp> => {
    const app = new FakeApp(core, devices[n]!.deviceId as string)
    await until(() => app.frames.some((f) => f.type === "snapshot"), 30_000, "the snapshot")
    return app
  }
  const app = await connect(0)
  const apps = [app]
  const world: World = {
    dir, storage, core, sessions, terminals, signInTerminals, accounts, app, time, standinDir, configDir, problems, notices,
    async typeAt(attemptId, text, as = app) {
      let shown = false
      const { end } = signInTerminals.view(attemptId)!({ connectionId: crypto.randomUUID(), deviceId: as.deviceId, send: () => { shown = true }, unsentBytes: () => 0, close: () => {} })
      end.frame(JSON.stringify({ type: "terminal.resize", ...SIZE_START }))
      await until(() => shown, 30_000, "the sign-in's screen")
      end.frame(JSON.stringify({ type: "terminal.input", data: text }))
      await sleep(100)
      end.closed(1000)
    },
    setStandin(state) {
      fs.writeFileSync(path.join(standinDir, "state.json"), JSON.stringify(state))
    },
    standinState() {
      return JSON.parse(fs.readFileSync(path.join(standinDir, "state.json"), "utf8"))
    },
    calls() {
      try {
        return fs.readFileSync(path.join(standinDir, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      } catch {
        return []
      }
    },
    async device(n) {
      const a = await connect(n)
      apps.push(a)
      return a
    },
    async restart(more = {}) {
      await accounts.stop()
      core.stop()
      for (const a of apps) a.close()
      signInTerminals.stop()
      terminals.stop()
      await storage.idle()
      return makeWorld({ ...o, ...more, dir, time })
    },
    async close() {
      await accounts.stop()
      for (const a of apps) a.close()
      core.stop()
      signInTerminals.stop()
      for (const h of terminals.list()) if (!h.ended) terminals.end(h.terminalId)
      await sleep(50)
      for (const h of terminals.list()) {
        try {
          if (h.pid) process.kill(h.pid, "SIGKILL")
        } catch {
          /* gone */
        }
      }
      terminals.stop()
      await storage.idle()
      // One that was just ended may still be writing: the folder goes once nobody who was started with it is left.
      await until(() => startedWith(dir).length === 0, 10_000, () => `the end of ${startedWith(dir).join(", ")}`)
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
  return world
}
