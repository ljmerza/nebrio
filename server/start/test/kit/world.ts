/**
 * A made-up computer. Real, since they are parts of earlier waves: the state folder, the live core, the terminals with their berths and
 * pseudo-terminals, the watcher of sessions, the reader of conversations, the judge of folders. Stand-ins: Claude Code, Codex, the isolated sessions'
 * runner, accounts, providers, models, "always", the asks' desk. Everything lies in one folder and goes with it; every process it began is ended.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import { FEATURES } from "../../../../contract/ts/connection.ts"
import { refuse, REQUEST_TYPES } from "../../../codec/src/index.ts"
import { ConversationFiles, LastSteps, mask } from "../../../conversations/src/index.ts"
import { loadSample } from "../../../codec/src/testing/index.ts"
import { Judge } from "../../../files/src/index.ts"
import { answersOnDisk, createLiveCore, systemClock, systemTimer, type LiveCore } from "../../../live/src/index.ts"
import { SealedRecords, Watcher, type ProcessInfo } from "../../../sessions/src/index.ts"
import { openServerStorage, realDisk, systemClock as diskClock, type ServerStorage } from "../../../storage/src/index.ts"
import { createTerminals, type TerminalsServer } from "../../../terminals/src/index.ts"
import { createStarts, type StartsPiece } from "../../src/index.ts"
import type { Clock, Problem, StartsOptions, Timer } from "../../src/ports.ts"
import { App, type Answer } from "./app.ts"
import { Control, STANDIN, standinsOf } from "./control.ts"
import { FakeAccounts, FakeAlways, CodexStandIn, FakeDesk, FakeModels, FakeProviders, FakeRunner } from "./fakes.ts"
import { pair } from "./devices.ts"
import { endAll, removeDir, tempDir, until } from "./helpers.ts"

export const PHONE = "d-phone"

export interface WorldOptions {
  /** STANDIN_*: how the stand-in Claude Code behaves. */
  env?: Record<string, string>
  options?: Partial<StartsOptions>
  /** For schedules: the hours of the piece and of what it keeps, not of the terminals. */
  clock?: Clock
  timer?: Timer
  /** Another server over the same folders, as after a restart. */
  over?: Bench
  /** Its tests change the person's default on purpose. */
  defaultMayChange?: boolean
}
export interface Bench {
  readonly dir: string
  readonly home: string
  /** A project's folder, open to sessions. */
  readonly folder: string
  readonly config: string
  /** A second account's folder. */
  readonly other: string
  readonly priv: string
  readonly storage: ServerStorage
  readonly core: LiveCore
  readonly terminals: TerminalsServer
  readonly watcher: Watcher
  readonly control: Control
  readonly piece: StartsPiece
  readonly app: App
  readonly options: StartsOptions
  readonly desk: FakeDesk
  readonly codex: CodexStandIn
  readonly accounts: FakeAccounts
  readonly providers: FakeProviders
  readonly models: FakeModels
  readonly always: FakeAlways
  readonly runner: FakeRunner
  /** What went to the owner's log. */
  readonly log: Problem[]
  readonly pids: Set<number>
  /** Programs that run outside any terminal of the server's. */
  readonly besides: ProcessInfo[]
  phone(deviceId: string): Promise<App>
  /** Another folder beside the project's. */
  project(name: string): string
  /** The server ends; terminals and agents go on. */
  stopServer(): Promise<void>
  close(): Promise<void>
}

export async function world(t: TestContext, o: WorldOptions = {}): Promise<Bench> {
  const w = await makeWorld(o)
  t.after(() => w.close())
  return w
}

export async function makeWorld(o: WorldOptions = {}): Promise<Bench> {
  const from = o.over
  const dir = from?.dir ?? tempDir("w")
  const at = (...p: string[]): string => path.join(dir, ...p)
  const home = at("home")
  const project = (name: string): string => {
    const p = path.join(home, "code", name)
    fs.mkdirSync(p, { recursive: true })
    return p
  }
  const folder = project("orchard")
  const [config, other, state, priv, terms] = [at("cfg"), at("cfg-b"), at("state"), at("priv"), at("t")] as const
  for (const d of [config, other, state, priv]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  const opened = await openServerStorage({ root: state, disk: realDisk, clock: o.clock ?? diskClock, notify: () => {}, settings: { projectsFolder: path.join(home, "code"), phoneWayIn: true } })
  if (!opened.ok) throw new Error(`no storage: ${JSON.stringify(opened.check)}`)
  const { storage } = opened
  await pair(storage, [PHONE, "d-tablet"])
  const log: Problem[] = from?.log ?? []
  const pids = from?.pids ?? new Set<number>()
  const clock = o.clock ?? systemClock
  const timer = o.timer ?? systemTimer
  // What other parts show stands as a sample has it, so that every feature is there.
  const { server, settings, ...shown } = loadSample("snapshot~change-four").value as Record<string, any>
  const parts = Object.fromEntries(["serverUpdate", "providers", "toolServerSignIn", "serverLog", "isolatedChoices", "companions", "sealedStatus", "sealedLine"].filter((k) => shown[k] !== undefined).map((k) => [k, shown[k]])) as Record<string, any>
  parts.runsOn = (loadSample("snapshot~runs-on").value as never)["runsOn"]
  const providers = from?.providers ?? new FakeProviders()
  const accounts = from?.accounts ?? new FakeAccounts([
    { agent: "claude_code", accountId: "acc-usual", name: "Home", folder: config, usual: true, removed: false },
    { agent: "claude_code", accountId: "acc-other", name: "Work", folder: other, usual: false, removed: false },
    { agent: "codex", accountId: "acc-codex", name: "Home", folder: at("cdx"), usual: true, removed: false },
    { agent: "codex", accountId: "acc-codex-b", name: "Work", folder: at("cdx-b"), usual: false, removed: false },
  ], providers)
  const core = createLiveCore({
    clock, timer, newId: () => randomUUID(), memory: answersOnDisk(storage.remembered as never), notices: () => storage.notices(), report: (p) => log.push(p as never),
    initial: { ...parts, server: server as never, settings: { ...settings, withCodex: true, sealed: true, agentsNoInternet: false, isolatedInternet: true, isolatedRoom: { disk: { kind: "up_to", gb: 10 }, memory: { kind: "up_to", gb: 4 } } } as never, devices: [], appOffer: null },
  })
  const terminals = createTerminals({ dir: terms, rescanMs: 300, mask })
  terminals.onChange((id) => {
    const info = terminals.tracker(id)?.client.info
    if (info) for (const p of [info.pid, info.berthPid]) if (p) pids.add(p)
  })
  const besides: ProcessInfo[] = []
  const conversations = new ConversationFiles({ clock: systemClock, timer: systemTimer })
  const records = new SealedRecords(storage.folder as never)
  const watcher = new Watcher({
    clock: systemClock, timer: systemTimer, report: (p) => log.push(p as never), computer: standinsOf(() => terminals, besides),
    folders: { claude: [config, other], codex: [at("cdx"), at("cdx-b")] }, installedVersion: () => "2.1.999", accounts: { folders: (agent) => accounts.list.filter((a) => !agent || a.agent === agent) as never, inUseId: (agent) => accounts.inUse[agent] },
    conversations, times: conversations, callsOut: conversations, tasks: conversations, steps: new LastSteps({ homes: { claude: [config, other], codex: [at("cdx"), at("cdx-b")] } }), terminals: terminals as never,
    typing: { say: async () => ({ outcome: "not_done" }) as never }, storage: { redirects: storage.redirects, sessionsState: storage.sessionsState, kept: storage.kept, awaited: storage.awaited, waiting: storage.waiting } as never,
    repo: { repoFacts: async () => null }, line: { waiting: () => [] }, records, goBetweens: { of: () => undefined }, picture: core.picture, folderAccess: () => "open",
  })
  const desk = from?.desk ?? new FakeDesk()
  const codex = from?.codex ?? new CodexStandIn()
  const models = from?.models ?? new FakeModels()
  const always = from?.always ?? new FakeAlways()
  const runner = from?.runner ?? new FakeRunner(at("runner"))
  const control = new Control(dir)
  const env = { STANDIN_CONTROL: control.socketPath, STANDIN_USUAL: config, STANDIN_RECONNECT: "1", ...o.env }
  runner.env = env
  const serverEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|CODEX|NEBRIO|STANDIN)/.test(k)))
  const judge = new Judge({ home, settings: () => ({ projectsFolder: path.join(home, "code"), allowedFolders: [] }), workedIn: () => [], privatePlaces: [config, other, state, priv, terms] })
  // As the accounts guard them: Claude Code starts with what was given for it, and not without.
  const guarded: StartsOptions["terminals"] = new Proxy(terminals, {
    get(t, name) {
      if (name === "start") return async ({ given, inContainer, ...req }: Parameters<StartsOptions["terminals"]["start"]>[0]) => {
        if (req.agent === "claude_code" && given === undefined && !inContainer) throw new Error("started without what it runs on")
        return t.start(given ? { ...req, env: accounts.over(given, req.env ?? {}) } : req)
      }
      const v: unknown = Reflect.get(t, name, t)
      return typeof v === "function" ? v.bind(t) : v
    },
  }) as never
  const options: StartsOptions = {
    clock, timer, terminals: guarded, sessions: watcher, storage, desk,
    conversation: {
      // What the typist asks after Enter: the stand-in says so itself.
      timesSaid: async (terminalId, words) => {
        const pid = terminals.get(terminalId)?.pid
        const plain = (s: string): string => s.replace(/\s+/g, " ").trim()
        return control.heard("sent").filter((e) => e.pid === pid && plain(e.sent) === plain(words)).length
      },
    },
    codex: () => codex, tell: (n) => core.tell(n), claude: { program: process.execPath, argsBefore: [STANDIN], env }, privateDir: priv, home,
    computerName: () => "desk-pc", folders: judge, accounts, providers, models, isolated: { runner }, always,
    schedules: { publish: (all, lost) => core.picture.setSchedules(all, lost), devices: () => [PHONE, "d-tablet"], fileThere: async (f) => f.kind !== "server_file" || fs.existsSync(f.path!) },
    deviceName: (id) => (id === PHONE ? "Priya's phone" : "The tablet"), asRoot: () => false, serverEnv, report: (p) => log.push(p), ...o.options,
  }
  const piece = createStarts(options)
  core.serve(piece.handlers)
  // The other parts' requests: there, so that everything a server can offer is offered.
  core.serve(Object.fromEntries(REQUEST_TYPES.filter((x) => !(x in piece.handlers)).map((x) => [x, async () => refuse("busy", "Not in this test.")])) as never)
  core.offer(...FEATURES)
  await watcher.start()
  await piece.start()
  const apps: App[] = []
  const phone = async (deviceId: string): Promise<App> => {
    const a = new App(core, deviceId)
    apps.push(a)
    await a.ready()
    return a
  }
  const app = await phone(PHONE)
  let stopped = false
  const w: Bench = {
    dir, home, folder, config, other, priv, storage, core, terminals, watcher, control, piece, app, options, desk, codex, accounts, providers, models, always, runner, log, pids, besides, phone, project,
    async stopServer() {
      if (stopped) return
      stopped = true
      for (const a of apps) a.close()
      piece.stop()
      await piece.idle()
      core.stop()
      watcher.stop()
      terminals.stop()
      control.close()
      await storage.idle()
    },
    async close() {
      await w.stopServer()
      await endAll(pids)
      removeDir(dir)
      const changed = control.heard("defaultChanged")
      if (changed.length > 0 && !o.defaultMayChange) throw new Error(`the person's default for new sessions was changed: ${JSON.stringify(changed)}`)
    },
  }
  return w
}

export interface Session {
  id: string
  terminalId: string
  pid: number
}
/** The held terminal in which a session runs, by its agent's own process file. */
export function terminalOf(w: Bench, sessionId: string): Session | undefined {
  for (const h of w.terminals.list()) {
    if (!h.pid || h.ended) continue
    for (const dir of [...w.accounts.folders("claude_code").map((a) => a.folder), w.runner.inside]) {
      try {
        const f = JSON.parse(fs.readFileSync(path.join(dir, "sessions", `${h.pid}.json`), "utf8")) as { sessionId: string }
        if (f.sessionId === sessionId) return { id: sessionId, terminalId: h.terminalId, pid: h.pid }
      } catch {
        /* not there */
      }
    }
  }
  return undefined
}
export const there = (w: Bench, sessionId: string): Promise<Session> => until(() => terminalOf(w, sessionId), `${sessionId} in a terminal`)

/** A session of Claude Code's that is there and on the list. */
export async function begin(w: Bench, fields: object = {}): Promise<Session> {
  const a = await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "ask", ...fields })
  if (!a.ok) throw new Error(`it didn't start: ${JSON.stringify(a.refused)}`)
  const s = await there(w, a.ok.sessionId)
  await until(async () => (await w.watcher.refresh(), w.app.sessions.has(s.id)), "its card")
  return s
}
/** Types as somebody at the computer would, and waits until the agent has it. */
export async function say(w: Bench, s: Session, words: string): Promise<void> {
  const c = w.terminals.tracker(s.terminalId)!.client
  const from = w.control.said.length
  c.input(`\x1b[200~${words}\x1b[201~`)
  await w.control.waitFor("pasted", (e) => e.pid === s.pid, from)
  c.input("\r")
  await w.control.waitFor("sent", (e) => e.pid === s.pid, from)
}
/** The arguments an agent was given, as it says itself. */
export const givenTo = async (w: Bench, s: { pid: number }): Promise<string[]> => (await w.control.waitFor("hello", (e) => e.pid === s.pid)).argv
/** The value after an argument. */
export const after = (argv: string[], name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
/** A refusal without what changes from one to the next. */
export const refusal = (a: Answer): any => a.refused
/** The card once `test` takes it, looking anew each time instead of waiting for the watcher's own round. */
export const card = (w: Bench, id: string, test: (s: any) => unknown = () => true): Promise<any> =>
  until(async () => {
    await w.watcher.refresh()
    const s = w.app.sessions.get(id)
    return s && test(s) ? s : null
  }, `the card of ${id}`)
/** It has answered and is at rest. */
export async function talked(w: Bench, s: Session, ...words: string[]): Promise<Session> {
  for (const x of words) await say(w, s, x)
  await card(w, s.id, (c) => c.state.kind === "at_rest")
  return s
}
/** Its program ends as if the person had closed it, and the list has heard of it. */
export async function endIt(w: Bench, s: Session): Promise<Session> {
  w.terminals.end(s.terminalId)
  await until(async () => (await w.watcher.refresh(), !terminalOf(w, s.id) && w.watcher.detail(s.id)?.alive !== true), "it to have ended")
  return s
}
/** Where it runs now, in another program than `was`. */
export const anew = (w: Bench, was: Session, id = was.id): Promise<Session> =>
  until(() => {
    const s = terminalOf(w, id)
    return s && s.pid !== was.pid ? s : null
  }, `${id} in a new program`)

type Summary = NonNullable<ReturnType<Watcher["get"]>>["summary"]
/** The watcher says of a session that its own turn is over or not, and what it waits for. Undone by the function it returns. */
export function waitsFor(w: Bench, id: string, because: string, counted?: { kind: string; count: number }[], activity?: object): () => void {
  const get = w.watcher.get.bind(w.watcher)
  w.watcher.get = (x) => {
    const k = get(x)
    if (!k || k.id !== id) return k
    const { awaited: _a, ...rest } = k.summary
    const summary = { ...rest, state: { kind: "under_way", because }, ...(counted ? { awaited: { counted, alsoRuns: [], ended: 0, endedBadly: 0 } } : {}) } as Summary
    return { ...k, summary, ...(activity ? { activity } : {}) } as typeof k
  }
  return () => void (w.watcher.get = get)
}
