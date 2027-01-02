/**
 * A made-up computer with several of Codex's folders and the isolated sessions' containers: each folder has a sign-in, servers and conversations of its
 * own (`World`), and the program works in the one `CODEX_HOME` names. The accounts, their terminals and the containers are stand-ins. No real `codex` and
 * no container program is ever looked for or run.
 */
import assert from "node:assert/strict"
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { CodexAccounts, type CodexAccountsOptions } from "../src/codex/accounts.ts"
import type { BoxContainers, BoxRun, NamedInside } from "../src/ports.ts"
import { CodexServer, type CodexOptions } from "../src/codex/codex.ts"
import type { WhatWentWrong } from "../src/codex/link.ts"
import { CODEX_IN } from "../src/codex/box.ts"
import type { CodexProgram, Ran, Runner } from "../src/codex/run.ts"
import type { ThreadState } from "./stand-in/server.ts"
import { StandInAccounts, type SignInTerminals } from "./accounts-stand-in.ts"
import { TEXTS } from "./texts.ts"
import { PROGRAM, removeDir, StandInDesk, StandInWatcher, tempDir, World, type WorldOptions } from "./kit.ts"

export const HOME = "pia@orchard.example"
export const WORK = "quentin@choir.example"
export const DOCKER = "/stand-in/bin/docker"

export class Computer implements Runner {
  readonly usual: World
  readonly o: WorldOptions
  readonly #dir: string
  readonly #folders = new Map<string, World>()
  containers?: StandInContainers
  /** Of a new folder's. */
  forkByPath = true

  constructor(dir: string, home: string, o: WorldOptions) {
    this.o = o
    this.#dir = dir
    fs.mkdirSync(home, { recursive: true })
    this.usual = this.#world(home)
  }

  #world(folder: string): World {
    const standIn = { byPath: (f: string) => (this.forkByPath ? this.byPath(f) : undefined), ...this.o.standIn }
    if (!this.forkByPath) delete (standIn as { byPath?: unknown }).byPath
    const w = new World(path.join(this.#dir, `w${this.#folders.size}`), { ...this.o, standIn: { ...standIn, home: folder } })
    w.account = null
    this.#folders.set(folder, w)
    return w
  }

  /** What there is in one of Codex's folders. */
  at(folder: string): World {
    return this.#folders.get(folder) ?? this.#world(folder)
  }

  all(): World[] {
    return [...this.#folders.values()]
  }

  byPath(file: string): ThreadState | undefined {
    return this.all().flatMap((w) => [...w.store.threads.values()]).find((t) => t.path === file)
  }

  #of(p: CodexProgram): World {
    return p.env?.CODEX_HOME === undefined ? this.usual : this.at(p.env.CODEX_HOME)
  }

  run(p: CodexProgram, args: string[]): Promise<Ran> {
    if (p.command === DOCKER) return this.containers!.run(p)
    assert.equal(p.command, PROGRAM.command)
    return this.#of(p).run(p, args)
  }

  spawn(p: CodexProgram, args: string[]): ChildProcessWithoutNullStreams {
    if (p.command === DOCKER) return this.containers!.spawn(p)
    assert.equal(p.command, PROGRAM.command)
    return this.#of(p).spawn(p, args)
  }

  async close(): Promise<void> {
    for (const w of this.all()) await w.close()
    await this.containers?.close()
  }
}

/** Each call kept as it came. A container is a `World` with the sign-in the box has. */
export class StandInContainers implements BoxContainers {
  readonly name = "nebrio-box-signin-codex-srv-7c1e"
  readonly dir: string
  readonly calls: { volume?: [string, string]; open?: BoxRun }[] = []
  /** `named`: how Codex named itself in it, each time it was told. */
  readonly runs: { r: BoxRun; world: World; ended: boolean; named: NamedInside[] }[] = []
  /** Each session's own volume: what lies in it, by its place. Made at the first start, there again at the next. */
  readonly volumes = new Map<string, Map<string, string>>()
  /** Whether a conversation can be copied out of its volume. */
  copies: () => Promise<boolean> = async () => true
  /** Whose sign-in the box holds; undefined: there is no box. */
  account?: string | null
  can_: { ok: true } | { ok: false; says: string } | undefined = { ok: true }
  /** The container program doesn't answer. */
  silent = false
  /** Codex can't be started any more. */
  broken = false
  onOpen?: (r: BoxRun, world: World) => Promise<void> | void

  constructor(dir: string) {
    this.dir = dir
  }
  async can() {
    return this.can_
  }
  async volume(what: "delete" | "look" | "make", name: string): Promise<"not_there" | "there" | null> {
    this.calls.push({ volume: [what, name] })
    if (this.silent) return null
    if (what === "make") this.account ??= null
    if (what === "delete") this.account = undefined
    return this.account === undefined ? "not_there" : "there"
  }
  async open(r: BoxRun) {
    this.calls.push({ open: structuredClone(r) })
    if (this.broken) throw new Error("docker")
    assert.notEqual(this.account, undefined, "a mount would have made an empty box")
    const own = this.volumes.get(r.session ?? "") ?? new Map<string, string>()
    if (r.session !== undefined) this.volumes.set(r.session, own)
    for (const d of r.own.dirs) if (!own.has(`${d}/`)) own.set(`${d}/`, "")
    for (const [f, text] of Object.entries(r.own.files)) if (!own.has(f)) own.set(f, text)
    const world = new World(path.join(this.dir, `w${this.calls.length}`), { sharedRunning: false, standIn: { home: CODEX_IN } })
    world.account = this.account
    await this.onOpen?.(r, world)
    const n = this.runs.length
    const run = { r, world, ended: false, named: [] as NamedInside[] }
    this.runs.push(run)
    return {
      program: { command: DOCKER, argsBefore: ["start", "-ai"] }, args: [`c${n}`], env: {},
      named: (at: NamedInside) => (run.named.push(at), this.copies()),
      end: async () => {
        world.killPrivate()
        // Taking a container away takes a moment.
        await new Promise((r) => setTimeout(r, 20))
        run.ended = true
      },
    }
  }
  #at(p: CodexProgram) {
    return this.runs[Number(p.args!.at(-1)!.slice(1))]!
  }
  async run(p: CodexProgram): Promise<Ran> {
    const { r, world } = this.#at(p)
    const x = await world.run({ command: PROGRAM.command, env: r.env }, [...r.args])
    if (r.args[0] === "logout") this.account = world.account ?? null
    return x
  }
  spawn(p: CodexProgram): ChildProcessWithoutNullStreams {
    const { r, world } = this.#at(p)
    return world.spawn({ command: PROGRAM.command, env: r.env }, [...r.args])
  }
  running(): number {
    return this.runs.filter((x) => !x.ended).length
  }
  async close(): Promise<void> {
    for (const x of this.runs) await x.world.close()
  }
}

/** When a sign-in's terminal ends is the test's to say. */
export class StandInTerminals implements SignInTerminals {
  readonly started: Parameters<SignInTerminals["start"]>[0][] = []
  readonly over = new Set<string>()
  async start(o: Parameters<SignInTerminals["start"]>[0]) {
    this.started.push(o)
    return { terminalId: `t${this.started.length - 1}` }
  }
  ended(id: string) {
    return this.over.has(id)
  }
  end(id: string) {
    this.over.add(id)
  }
}

export interface Many {
  dir: string
  folder: string
  computer: Computer
  codex: CodexServer
  words: CodexAccounts
  accounts: StandInAccounts
  terminals: StandInTerminals
  desk: StandInDesk
  watcher: StandInWatcher
  problems: WhatWentWrong[]
  /** Adds an account and signs in to it, as a person would; gives its id. */
  add(name: string, who: string): Promise<string>
  folderOf(accountId: string): string
  close(): Promise<void>
}

export async function many(tag: string, o: { world?: WorldOptions; codex?: Partial<CodexOptions>; words?: Partial<CodexAccountsOptions>; forkByPath?: boolean } = {}): Promise<Many> {
  const dir = fs.realpathSync(tempDir(tag))
  const folder = path.join(dir, "project")
  fs.mkdirSync(folder)
  const home = path.join(dir, "home")
  const computer = new Computer(dir, path.join(home, ".codex"), { sharedRunning: false, daemon: false, ...o.world })
  computer.forkByPath = o.forkByPath ?? true
  if (!computer.forkByPath) delete (computer.usual.o.standIn as { byPath?: unknown }).byPath
  computer.usual.account = HOME
  const desk = new StandInDesk()
  const watcher = new StandInWatcher()
  const problems: WhatWentWrong[] = []
  const codex = new CodexServer({
    texts: TEXTS, program: PROGRAM, runner: computer, home, codexHome: path.join(home, ".codex"), desk, sessions: watcher, report: (p) => problems.push(p), pollMs: 10, daemonStartWaitMs: o.world?.daemon ? 2_000 : 30,
    retryMs: { first: 20, max: 100 }, joinWithinMs: 2_000, stopWaitMs: 2_000, resendGraceMs: 300, isRoot: () => false, ...o.codex,
  })
  const words = new CodexAccounts({ texts: TEXTS, program: PROGRAM, runner: computer, home, codexHome: path.join(home, ".codex"), platform: "linux", answered: (f, as) => codex.accountAnswered(f, as), ...o.words })
  const terminals = new StandInTerminals()
  const accounts = new StandInAccounts({ agent: words, terminals, dir: path.join(dir, "accounts") })
  codex.useAccounts(accounts)
  const folderOf = (id: string): string => accounts.folders("codex").find((f) => f.accountId === id)!.folder
  return {
    dir, folder, computer, codex, words, accounts, terminals, desk, watcher, problems, folderOf,
    add: (name, who) =>
      accounts.add(name, (at) => {
        computer.at(at).account = who
        terminals.end(`t${terminals.started.length - 1}`)
      }),
    async close() {
      codex.close()
      await computer.close()
      removeDir(dir)
    },
  }
}
