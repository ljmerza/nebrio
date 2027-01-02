/**
 * What the tests share: a temporary folder, a made-up Codex "world" (the `codex` program as an
 * in-process Runner, with the stand-in app-server shared on a Unix socket or private on stdio), a stand-in Desk and a
 * stand-in watcher, and a CodexServer wired to them. Nothing here ever finds or runs a real `codex` (or anything else).
 */
import { EventEmitter } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { PassThrough } from "node:stream"
import { fileURLToPath } from "node:url"
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import type { AgentAsk, AgentNews, AgentReply } from "../src/ports.ts"
import { CodexServer, type CodexOptions } from "../src/codex/codex.ts"
import type { WhatWentWrong } from "../src/codex/link.ts"
import { allowedProgram, type CodexProgram, type Ran, type Runner } from "../src/codex/run.ts"
import { TEXTS } from "./texts.ts"
import { serverState } from "./stand-in/state.ts"
import { newStore, StandIn, type StandInOptions, type Store } from "./stand-in/server.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
export { SCRATCH }
export const CODEX_STAND_IN = path.join(HERE, "stand-in/fake-codex.ts")

/** For every test that starts a server: far more than it takes, so that one that hangs ends and says which it was. */
export const LIMIT = { timeout: 60_000 }

export function tempDir(tag: string): string {
  fs.mkdirSync(SCRATCH, { recursive: true })
  return fs.mkdtempSync(path.join(SCRATCH, `${tag.slice(0, 6)}-`))
}

export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export async function until(test: () => boolean | Promise<boolean>, ms = 30_000, what = "a condition"): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await test()) return
    await sleep(10)
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** The program the tests "run": a name only; the World answers for it. Never a real program. */
export const PROGRAM: CodexProgram = { command: "/stand-in/bin/codex" }

export interface WorldOptions {
  cliVersion?: string
  /** What `--version` prints, instead of `codex-cli <cliVersion>`. */
  versionOut?: string
  missing?: boolean
  /** Whether `daemon start` brings the shared server up (false: a Codex without one; it never comes). */
  daemon?: boolean
  /** The shared server is running already. */
  sharedRunning?: boolean
  /** The path `daemon version` names, instead of the one the shared server listens on. */
  saysPath?: string
  serverVersion?: string
  standIn?: StandInOptions
}

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  pid = 999999
  killed = false
  exitCode: number | null = null
  kill(): boolean {
    if (this.killed) return false
    this.killed = true
    this.exitCode = 0
    this.stdout.end()
    this.stdin.end()
    setImmediate(() => this.emit("exit", 0, null))
    return true
  }
}

/** The made-up Codex installed on a made-up computer: its program, its shared server, its private servers. */
export class World implements Runner {
  readonly dir: string
  readonly o: WorldOptions
  readonly store: Store = newStore()
  shared?: StandIn
  readonly privates: { s: StandIn; child: FakeChild }[] = []
  /** Every command run, as its words after the program. */
  readonly runs: string[][] = []
  /** The variables each of them was given, beside this process's own. */
  readonly envs: Record<string, string>[] = []
  /** `codex logout` doesn't work. */
  staysSignedIn = false
  /** Whose sign-in Codex's file holds now. A server reads it when it starts; with `notices`, each time it is asked. Undefined: not looked at. */
  account?: string | null
  notices = false
  readonly socketPath: string

  constructor(dir: string, o: WorldOptions = {}) {
    this.dir = dir
    this.o = o
    fs.mkdirSync(path.join(dir, "app server"), { recursive: true })
    this.socketPath = path.join(dir, "app server", "s.sock")
  }

  async init(): Promise<this> {
    if (this.o.sharedRunning) await this.startShared()
    return this
  }

  get cliVersion(): string {
    return this.o.cliVersion ?? "0.169.0"
  }

  standInOptions(): StandInOptions {
    const account = this.notices ? { account: () => this.account ?? null } : this.account !== undefined ? { account: this.account } : {}
    return { ...account, version: this.o.serverVersion ?? this.cliVersion, store: this.store, slowMs: 20, home: path.join(this.dir, "home"), ...(this.o.standIn ?? {}) }
  }

  #starting?: Promise<StandIn>

  /** Starts the shared server, unless it runs or is starting already (as `daemon start` would). */
  startShared(): Promise<StandIn> {
    if (this.shared) return Promise.resolve(this.shared)
    this.#starting ??= (async () => {
      const s = new StandIn(this.standInOptions())
      await s.listen(this.socketPath)
      this.shared = s
      this.#starting = undefined
      return s
    })()
    return this.#starting
  }

  /** The shared server dies (its threads stay on disk); `startShared` brings a new one up. */
  async killShared(): Promise<void> {
    const s = this.shared
    this.shared = undefined
    await s?.die()
  }

  async run(p: CodexProgram, args: string[]): Promise<Ran> {
    allowedProgram(p)
    this.runs.push(args)
    this.envs.push({ ...p.env })
    const ok = (said: string): Ran => ({ end: "done", said })
    const failed: Ran = { end: "failed", said: "" }
    if (this.o.missing) return { end: "not_there", said: "" }
    const w = args.join(" ")
    if (w === "--version") return ok(this.o.versionOut ?? `codex-cli ${this.cliVersion}\n`)
    if (w === "app-server daemon version") {
      if (this.o.daemon === false && !this.shared) return failed
      return ok(serverState({ running: this.shared?.version, folder: path.join(this.dir, "home/.codex"), socketPath: this.o.saysPath ?? this.socketPath, cliVersion: this.cliVersion }))
    }
    if (w === "app-server daemon start") {
      if (this.o.daemon === false) return failed
      if (!this.shared) setTimeout(() => void this.startShared(), 30)
      return ok("")
    }
    if (w === "logout") {
      if (!this.staysSignedIn) this.account = null
      return ok("Successfully logged out\n")
    }
    return failed
  }

  spawn(p: CodexProgram, args: string[]): ChildProcessWithoutNullStreams {
    allowedProgram(p)
    this.runs.push(args)
    this.envs.push({ ...p.env })
    if (args.slice(args[0] === "-c" ? args.lastIndexOf("-c") + 2 : 0).join(" ") !== "app-server") throw new Error("not a command the stand-in knows")
    const child = new FakeChild()
    const s = new StandIn(this.standInOptions())
    const conn = s.attachStdio(child.stdin, child.stdout)
    child.on("exit", () => {
      conn.close()
      void s.close()
    })
    this.privates.push({ s, child })
    return child as unknown as ChildProcessWithoutNullStreams
  }

  /** The private server (the last one started) dies. */
  killPrivate(): void {
    const last = this.privates.at(-1)
    last?.child.kill()
  }

  /** The server the tests talk to now. */
  get server(): StandIn {
    const s = this.shared ?? this.privates.at(-1)?.s
    if (!s) throw new Error("no server")
    return s
  }

  async close(): Promise<void> {
    await this.#starting?.catch(() => undefined)
    await this.shared?.close()
    for (const p of this.privates) {
      p.child.kill()
      await p.s.close()
    }
  }
}

/** A stand-in Desk: keeps every ask, lets a test answer it, and records when the agent stopped waiting. */
export class StandInDesk {
  readonly asks: { ask: AgentAsk; answer: (r: AgentReply) => void; gone?: "agent" | "turn_ended" }[] = []
  /** Answer each ask at once with this, when set. */
  auto?: (ask: AgentAsk) => AgentReply | undefined

  agentAsked(ask: AgentAsk, answer: (reply: AgentReply) => void): { gone(how: "agent" | "turn_ended"): void } {
    const entry: StandInDesk["asks"][number] = { ask, answer }
    this.asks.push(entry)
    const r = this.auto?.(ask)
    if (r) setImmediate(() => answer(r))
    return {
      gone(how) {
        entry.gone = how
      },
    }
  }

  async next(from = 0, ms = 30_000): Promise<StandInDesk["asks"][number]> {
    await until(() => this.asks.length > from, ms, "an ask")
    return this.asks[from]!
  }
}

/** A stand-in watcher: every AgentNews handed to it, in order. */
export class StandInWatcher {
  readonly heard: AgentNews[] = []
  hear(n: AgentNews): void {
    this.heard.push(structuredClone(n))
  }
  kinds(sessionId?: string): string[] {
    return this.heard.filter((n) => !sessionId || n.sessionId === sessionId).map((n) => (n.kind === "turn_ended" ? `turn_ended:${n.how}${n.by ? `:${n.by}` : ""}` : n.kind === "began" ? `began:${n.how}` : n.kind))
  }
  of(sessionId: string): AgentNews[] {
    return this.heard.filter((n) => n.sessionId === sessionId)
  }
  async wait(test: (n: AgentNews[]) => boolean, ms = 30_000, what = "news"): Promise<void> {
    await until(() => test(this.heard), ms, what)
  }
  count(sessionId: string, kind: string): number {
    return this.kinds(sessionId).filter((k) => k === kind || k.startsWith(kind + ":")).length
  }
}

export interface Rig {
  dir: string
  folder: string
  world: World
  desk: StandInDesk
  watcher: StandInWatcher
  codex: CodexServer
  problems: WhatWentWrong[]
  close(): Promise<void>
}

/** A CodexServer on a made-up world, with a project folder to work in. */
export async function rig(tag: string, o: { world?: WorldOptions; codex?: Partial<CodexOptions> } = {}): Promise<Rig> {
  const dir = tempDir(tag)
  const folder = path.join(dir, "my project")
  fs.mkdirSync(folder)
  const world = await new World(dir, { sharedRunning: true, ...(o.world ?? {}) }).init()
  const desk = new StandInDesk()
  const watcher = new StandInWatcher()
  const problems: WhatWentWrong[] = []
  const codex = new CodexServer({
    texts: TEXTS,
    program: PROGRAM,
    runner: world,
    desk,
    sessions: watcher,
    report: (p) => problems.push(p),
    pollMs: 10,
    daemonStartWaitMs: 2_000,
    retryMs: { first: 20, max: 100 },
    joinWithinMs: 2_000,
    stopWaitMs: 2_000,
    resendGraceMs: 300,
    isRoot: () => false,
    ...(o.codex ?? {}),
  })
  return {
    dir,
    folder,
    world,
    desk,
    watcher,
    codex,
    problems,
    async close() {
      codex.close()
      await world.close()
      removeDir(dir)
    },
  }
}

/** The params of every request of `method` a stand-in server got, across its connections. */
export function sent(s: StandIn, method: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const c of s.allConns) for (const m of c.received) if (m.method === method) out.push((m.params ?? {}) as Record<string, unknown>)
  return out
}
