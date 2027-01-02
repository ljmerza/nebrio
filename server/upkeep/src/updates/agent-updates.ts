/**
 * Keeping Claude Code, Codex and Copilot current (PROTOCOL §6.11, DESIGN §11.5): the one owner of what is installed, the newest known, the switch and one
 * update at a time. The button and the switch both go through `#begin`, so there are never two (SAFETY TS-117).
 *
 * What is run is the program's own updater and nothing else: found on the person's own search path, judged by its real path before anything of it runs, and
 * without a word from a device (AS-24). It runs apart from the server, its output in a file of the state folder and its record in `upkeep.json`, so it goes
 * on when the device leaves or the server begins anew. How it ended is told by the version found afterwards, judged anew first (TS-120).
 */
import { spawn } from "node:child_process"
import { closeSync, constants, openSync, promises as fsp, readdirSync } from "node:fs"
import { join } from "node:path"
import type { AgentUpdateState, CompanionStatus, PastUpdate, RefusalOf } from "../../../codec/src/index.ts"
import { fromHome, ok, refuse } from "../../../codec/src/index.ts"
import type { Handlers } from "../../../live/src/index.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import type { UpkeepNotice } from "../notices.ts"
import {
  AGENT_LOOK_BY_HAND_MS, AGENT_LOOK_EVERY_MS, ANSWER_WITHIN_MS, OWN_UPDATER_REST_MS, QUIET_LOOK_MS, QUIET_MS, spell, START_WAITS_MS, UPDATER_LINE_CHARS, UPDATER_LINES, UPDATER_MOST_MS,
  UPDATER_OUTPUT_MOST, UPDATER_WATCH_MS, VERSION_ANSWERS_MS, WAITING_TOLD_MS,
} from "../numbers.ts"
import { PROGRAM_NAMES, PROGRAMS, type AgentKind, type Clock, type Log, type Program, type SessionsAtWork, type Timer } from "../ports.ts"
import { envToHandOn, endGroup, runProgram } from "../programs.ts"
import { guardPlain, shownLines, shownName } from "../text/shown.ts"
import { compareVersions, versionIn } from "../versions.ts"
import { fileMark, isInstalled, lastChanged, mtime, onPath, whatLies, WORDS, type Installed, type Other, type SystemPackages } from "./installed.ts"
import type { Newest } from "./newest.ts"
import { findOwnChange, updatesStopped, whetherItself, type Itself, type OwnPlaces } from "./own-setting.ts"
import type { FromShell } from "./shell.ts"

/** The Codex whose `update` and `doctor` are known from its own source (recorded): asked of nothing older, which may take such a word for a prompt. */
export const TRIED_CODEX = "0.164.0"
export const OLDEST_CODEX = TRIED_CODEX
/** What `codex doctor --json` says of an installation its own updater looks after, by the alphabet (recorded on 0.164.0). */
const CODEX_ACTIONS = ["brew upgrade --cask codex", "bun install -g @openai/codex", "npm install -g @openai/codex", "pnpm add -g @openai/codex", "standalone installer", "vp install -g @openai/codex"]

const IN_CONTAINER = "In a container a rebuild brings the new version."
const PHONE_IN_CONTAINER = "Rebuild the container: its image brings the agents."
/** Built without what an earlier build kept: that holds the agents of its day (DESIGN §11.6). */
export const REBUILD = "docker compose build --pull --no-cache && docker compose up -d"

export interface AgentUpdatesOptions {
  storage: Pick<ServerStorage, "devices" | "folder" | "settings" | "upkeep">
  clock: Clock
  timer: Timer
  serverName: () => string
  /** The search path and variables of the person's own terminal; null: it couldn't be asked. */
  shell: () => Promise<FromShell | null>
  newest: Newest
  packages?: SystemPackages
  sessions: SessionsAtWork
  /** Where the settings lie that say whether an agent updates itself. */
  places: OwnPlaces
  /** The server runs in a container: its image brings new versions. */
  container?: boolean
  /** How many accounts an agent has here: there is one program for all of them. */
  accounts?: (agent: AgentKind) => number
  /** Whether a path lies on a network disk: a known risk for an update. */
  onNetworkDisk?: (path: string) => Promise<boolean>
  /** After any change of what a page shows. */
  changed: (program: Program) => void
  notify?: (n: UpkeepNotice) => void
  log?: Log
}

/** What is known of one program while the server runs; what outlives it is in `upkeep.json`. */
interface Known {
  here: Installed | Other | null
  /** What the program said of itself, and of which file. */
  version?: { is: string; mark: string }
  itself: Itself
  /** Every update is stopped by a setting. */
  stopped: boolean
  /** For Codex: its doctor doesn't know how it was installed. */
  byHand?: string
  /** An update left something else in its place: said until the next look finds it again. */
  foreign?: string
}

type Refused = { cannot: string; command?: string } | { gone: string } | { busy: string }

export class AgentUpdates {
  readonly #o: AgentUpdatesOptions
  readonly #known: Record<Program, Known>
  readonly #looks = new Map<Program, Promise<void>>()
  readonly #lanes = new Map<Program, Promise<unknown>>()
  readonly #watching = new Map<Program, { stop(): void; ended: Promise<void> }>()
  readonly #output = new Map<Program, string[]>()
  /** When a session of the agent was last seen at work. */
  readonly #busyAt: Record<AgentKind, number>
  /** What the file was when the person was asked, by device and change. */
  readonly #shown = new Map<string, string>()
  #shell: FromShell = {}
  /** The login shell has never answered: what the person's terminal would run isn't known. */
  #silent = false
  #asking: Promise<void> | null = null
  #cancelQuiet: (() => void) | null = null
  #begun: Promise<void> = Promise.resolve()
  #stopped = false

  constructor(o: AgentUpdatesOptions) {
    this.#o = o
    const none = (): Known => ({ here: null, itself: "cannot_tell", stopped: false })
    this.#known = { claude_code: none(), codex: none(), copilot: none() }
    const now = o.clock.now()
    this.#busyAt = { claude_code: now, codex: now }
  }

  // ---- begin and end

  /** At the server's start. What is installed is found out on the side: a slow shell doesn't hold the server up. */
  start(): void {
    this.#begun = this.#start().catch(() => this.#o.log?.("agent_updates_not_begun"))
  }
  async #start(): Promise<void> {
    await this.#ask()
    for (const p of PROGRAMS) {
      const running = this.#o.storage.upkeep.of(p)?.running
      // One the last server left at work: what lies there now isn't run while it is being changed.
      if (running) this.#watch(p, running)
      else await this.#find(p, true)
    }
    this.#tick()
  }
  /** Resolves when what is installed was looked at for the first time. */
  begun(): Promise<void> {
    return this.#begun
  }

  /** An updater at work goes on; the next server listens to it again. */
  stop(): void {
    this.#stopped = true
    this.#cancelQuiet?.()
    for (const w of this.#watching.values()) w.stop()
    this.#watching.clear()
  }

  // ---- what is known

  /** Where the agent's program is, once it was found and judged; for its own commands. */
  path(agent: AgentKind): string | undefined {
    const { here } = this.#known[agent]
    return isInstalled(here) ? here.path : undefined
  }
  version(program: Program): string | undefined {
    const k = this.#known[program]
    return isInstalled(k.here) ? k.version?.is : undefined
  }
  /** The person's own environment, for an agent's own commands. */
  env(): Record<string, string> {
    return envToHandOn(this.#shell)
  }

  /** For `AgentOnServer.update`, `CompanionStatus.update` and `agent.update.check`. */
  state(program: Program): AgentUpdateState {
    const k = this.#known[program]
    const kept = this.#o.storage.upkeep.of(program)
    const version = this.version(program)
    const can = this.#can(program)
    return {
      standing: version === undefined || kept?.newest === undefined ? "cannot_tell" : compareVersions(kept.newest, version) > 0 ? "behind" : "current",
      ...(kept?.newest !== undefined ? { newest: kept.newest } : {}),
      ...(kept?.checkedAt !== undefined ? { checkedAt: kept.checkedAt } : {}),
      fromPhone: "possible" in can ? { possible: true } : can.why === "container" ? { possible: false, says: PHONE_IN_CONTAINER } : { possible: false, says: can.says, ...(can.command !== undefined ? { command: can.command } : {}) },
      switch: "possible" in can ? { possible: true, ...this.#switched(program) } : { possible: false, why: can.why, says: can.says, ...(can.command !== undefined ? { command: can.command } : {}) },
      itself: isInstalled(k.here) ? k.itself : "cannot_tell",
      ...(kept?.waiting ? { waiting: { ...kept.waiting } } : {}),
      ...(kept?.running ? { running: { from: kept.running.from, startedAt: kept.running.startedAt } } : {}),
      history: (kept?.history ?? []).map((h) => ({ ...h })),
      ...(kept?.gaveUpOn !== undefined ? { gaveUpOn: kept.gaveUpOn } : {}),
    }
  }

  /** The switch, and while it is on the device that turned it on, by the name it has now (SAFETY TS-118). */
  #switched(program: Program): { on: boolean; onBy?: string } {
    const { settings, devices } = this.#o.storage
    if (!settings.upkeep(program)) return { on: false }
    const id = settings.get().upkeep?.find((u) => u.program === program)?.byDevice
    const list = devices.read()
    const device = id !== undefined && list.kind === "ok" ? list.devices.find((d) => d.deviceId === id) : undefined
    const onBy = device && shownName(device.name)
    return { on: true, ...(onBy ? { onBy } : {}) }
  }

  /** For `snapshot.companions` and `companions_changed`: Copilot where it is there, and nothing at all where it isn't. */
  companions(): CompanionStatus[] {
    const k = this.#known.copilot
    if (!isInstalled(k.here) && k.foreign === undefined) return []
    const version = this.version("copilot")
    return [{ program: "copilot", ...(version !== undefined ? { version } : {}), update: this.state("copilot") }]
  }

  /** Whether its own updater can be run from here, and otherwise what the person does. */
  #can(program: Program): { possible: true } | { why: "cannot_tell" | "container" | "no_updater"; says: string; command?: string } {
    const name = PROGRAM_NAMES[program]
    const k = this.#known[program]
    if (this.#o.container) return { why: "container", says: IN_CONTAINER, command: REBUILD }
    if (k.foreign !== undefined) return { why: "cannot_tell", says: k.foreign }
    if (this.#silent) return { why: "cannot_tell", says: `Your login shell didn't say where ${name} is, so Nebrio leaves it alone.` }
    if (k.here === null) return { why: "cannot_tell", says: `${name} isn't installed on ${this.#o.serverName()}.` }
    if (!isInstalled(k.here)) return { why: "cannot_tell", says: this.#notIt(program, k.here) }
    if (k.stopped) return { why: "no_updater", says: `A setting stops every update of ${name} (DISABLE_UPDATES).` }
    const command = k.byHand ?? k.here.byHand
    if (command !== undefined) return { why: "no_updater", says: `${name} was installed in a way its own updater doesn't look after. Run this at the computer.`, command }
    if (k.version === undefined) return { why: "cannot_tell", says: `${name} doesn't say which version it is, so it isn't updated from here.` }
    return { possible: true }
  }

  #notIt(program: Program, x: Other): string {
    const at = guardPlain(this.#short(x.path))
    return x.what === "nothing" ? `There is nothing at ${at} any more.` : `What lies at ${at} is ${x.what}, not known to be ${PROGRAM_NAMES[program]}, so Nebrio doesn't run it.`
  }
  #short(path: string): string {
    return fromHome(this.#home()).read(path)
  }
  #home(): string {
    return this.#shell.HOME || this.#o.places.home
  }
  #places(): OwnPlaces {
    return { ...this.#o.places, home: this.#home(), claudeConfigDir: this.#shell.CLAUDE_CONFIG_DIR || this.#o.places.claudeConfigDir }
  }

  // ---- looking

  /** The look of every 8 hours, together with the server's own for a release: what is installed, what is newest, and whether the switch has something to do. */
  async look(): Promise<void> {
    await this.#begun
    await this.#ask()
    for (const p of PROGRAMS) {
      await this.#look(p, true)
      await this.#consider(p)
    }
    this.#tick()
  }

  /** The person's shell, once for whoever asks meanwhile. A shell that doesn't answer leaves what it said before. */
  #ask(): Promise<void> {
    this.#asking ??= this.#o
      .shell()
      .then((env) => {
        if (env) this.#shell = env
        else this.#o.log?.("login_shell_silent")
        this.#silent = this.#shell.PATH === undefined
      })
      .finally(() => (this.#asking = null))
    return this.#asking
  }

  #look(program: Program, askVersion: boolean): Promise<void> {
    let l = this.#looks.get(program)
    if (!l) {
      l = this.#lookNow(program, askVersion).finally(() => this.#looks.delete(program))
      this.#looks.set(program, l)
    }
    return l
  }
  async #lookNow(program: Program, askVersion: boolean): Promise<void> {
    if (this.#o.storage.upkeep.of(program)?.running) return
    await this.#find(program, askVersion)
    const installed = this.version(program)
    // Of a program that isn't here nobody is asked anything.
    if (installed === undefined) return
    const newest = await this.#o.newest(program, { installed, stable: await this.#stable(program) }).catch(() => null)
    await this.#o.storage.upkeep.change(program, (p) => {
      p.checkedAt = this.#o.clock.now()
      if (newest !== null) p.newest = newest
      // Not learned is never "up to date": what was known before may have been passed long ago.
      else delete p.newest
    })
    this.#o.changed(program)
  }

  /** Claude Code can be told to stay with the version tried for a week (`autoUpdatesChannel`; code.claude.com/docs/en/settings, read 2026-12-24). */
  async #stable(program: Program): Promise<boolean> {
    if (program !== "claude_code") return false
    const text = await fsp.readFile(join(this.#places().claudeConfigDir, "settings.json"), "utf8").catch(() => "")
    return /"autoUpdatesChannel"\s*:\s*"stable"/.test(text)
  }

  /** What lies there now. Its version is asked only once it is known what it is, and Copilot's only when its file is another one. */
  async #find(program: Program, askVersion: boolean): Promise<void> {
    const k = this.#known[program]
    const before = JSON.stringify([k, this.version(program)])
    const path = onPath(WORDS[program], this.#shell.PATH)
    k.here = path === null ? null : await whatLies(program, path, this.#o.packages ? { packages: this.#o.packages } : {})
    if (isInstalled(k.here)) {
      delete k.foreign
      const mark = fileMark(k.here)
      if (k.version?.mark !== mark || (askVersion && program !== "copilot")) await this.#askVersion(k.here, k)
      k.itself = await whetherItself(k.here, this.#shell, this.#places())
      k.stopped = await updatesStopped(k.here, this.#shell, this.#places())
      if (k.version) await this.#seen(program, k.version.is, k.itself)
    } else delete k.version
    if (JSON.stringify([k, this.version(program)]) !== before) this.#o.changed(program)
  }

  async #askVersion(i: Installed, k: Known): Promise<void> {
    const mark = fileMark(i)
    const r = await runProgram(i.path, ["--version"], { timeoutMs: VERSION_ANSWERS_MS, env: this.env(), cwd: "/" })
    const is = r.code === 0 ? versionIn(r.output) : null
    if (is === null) delete k.version
    else k.version = { is, mark }
    delete k.byHand
    if (i.program !== "codex" || is === null) return
    if (compareVersions(is, OLDEST_CODEX) < 0) k.byHand = "npm install -g @openai/codex"
    else if (i.way === "bare_file") {
      const action = await this.#codexAction(i)
      if (action === null || !CODEX_ACTIONS.includes(action)) k.byHand = "codex update"
    }
  }

  /** How Codex itself says a bare file of it was installed. */
  async #codexAction(i: Installed): Promise<string | null> {
    const r = await runProgram(i.path, ["doctor", "--json"], { timeoutMs: VERSION_ANSWERS_MS, env: this.env(), cwd: "/" })
    try {
      const v = JSON.parse(r.output.slice(r.output.indexOf("{"))) as { checks?: Record<string, { details?: Record<string, unknown> }> }
      const action = v.checks?.["updates.status"]?.details?.["update action"]
      return typeof action === "string" ? action : null
    } catch {
      return null
    }
  }

  /** A version that came without this server is noticed, and stands among what was updated. */
  async #seen(program: Program, is: string, itself: Itself): Promise<void> {
    const kept = this.#o.storage.upkeep.of(program)
    if (kept?.seen === is) return
    await this.#o.storage.upkeep.change(program, (p) => {
      if (p.seen !== undefined) p.history.unshift({ from: p.seen, to: is, at: this.#o.clock.now(), how: itself === "yes" ? "itself" : "elsewhere", result: "changed" })
      p.seen = is
      if (p.gaveUpOn !== undefined && compareVersions(is, p.gaveUpOn) >= 0) delete p.gaveUpOn
    })
  }

  // ---- the switch

  /** After a look: whether the switch has an update to make. It waits then, for a quiet moment. */
  async #consider(program: Program): Promise<void> {
    const { upkeep } = this.#o.storage
    const due = this.#due(program)
    const waits = upkeep.of(program)?.waiting !== undefined
    if (due === waits) return
    await upkeep.change(program, (p) => {
      if (due) p.waiting = { since: this.#o.clock.now() }
      else delete p.waiting
    })
    this.#o.changed(program)
  }

  #due(program: Program): boolean {
    const { upkeep, settings } = this.#o.storage
    const kept = upkeep.of(program)
    const s = this.state(program)
    return settings.upkeep(program) && upkeep.looked(program) && !kept?.running && s.standing === "behind" && s.fromPhone.possible && s.gaveUpOn !== s.newest
  }

  /** Whether anybody works is looked at every half minute, from the server's start on, so that a quiet moment is known when one is needed. */
  #tick(): void {
    this.#cancelQuiet?.()
    if (this.#stopped) return
    this.#cancelQuiet = this.#o.timer.after(QUIET_LOOK_MS, () => {
      void this.#quietLook().finally(() => this.#tick())
    })
  }
  async #quietLook(): Promise<void> {
    const now = this.#o.clock.now()
    for (const a of ["claude_code", "codex"] as const) if (!this.#o.sessions.quiet(a)) this.#busyAt[a] = now
    for (const p of PROGRAMS) {
      const waiting = this.#o.storage.upkeep.of(p)?.waiting
      if (!waiting) continue
      if (!this.#due(p)) {
        await this.#consider(p)
        continue
      }
      if (this.#quiet(p)) await this.#begin(p, "switch").catch(() => this.#o.log?.("agent_update_not_begun", { agent: p }))
      if (this.#o.storage.upkeep.of(p)?.waiting && waiting.toldAt === undefined && now - waiting.since >= WAITING_TOLD_MS) {
        await this.#o.storage.upkeep.change(p, (x) => {
          if (x.waiting) x.waiting.toldAt = now
        })
        this.#o.notify?.({ kind: "program_update_waits", program: p, newest: this.state(p).newest ?? "" })
        this.#o.changed(p)
      }
    }
  }
  /** Copilot's sessions aren't known here, so none is waited for: what is open goes on with the version it has (recorded). */
  #quiet(program: Program): boolean {
    if (program === "copilot") return true
    if (!this.#o.sessions.quiet(program)) {
      this.#busyAt[program] = this.#o.clock.now()
      return false
    }
    return this.#o.clock.now() - this.#busyAt[program] >= QUIET_MS
  }

  /** The device that turned a switch on was removed (SAFETY TS-6, TS-116). */
  async deviceRemoved(deviceId: string): Promise<void> {
    for (const p of PROGRAMS) {
      const by = this.#o.storage.settings.get().upkeep?.find((u) => u.program === p)
      if (by?.on && by.byDevice === deviceId) await this.#o.storage.settings.setUpkeep(p, false, "command")
      await this.#consider(p)
      this.#o.changed(p)
    }
  }

  // ---- an update

  /** Its own updater holds its lock, or the installation has just been changed by somebody else (TS-117). */
  #ownAtWork(i: Installed): string | null {
    const name = PROGRAM_NAMES[i.program]
    const now = this.#o.clock.now()
    if (i.locks !== undefined) {
      let names: string[] = []
      try {
        names = readdirSync(i.locks).filter((n) => n.endsWith(".lock"))
      } catch {
        // none to be seen
      }
      // One that nobody has touched for longer than an update takes was left behind.
      if (names.some((n) => now - mtime(join(i.locks!, n)) < UPDATER_MOST_MS)) return `${name}'s own updater is at work right now.`
    }
    const changed = lastChanged(i)
    const last = this.#o.storage.upkeep.of(i.program)?.history.find((h) => h.how === "tap" || h.how === "switch")
    if (changed <= now && now - changed < OWN_UPDATER_REST_MS && !(last && changed <= last.at)) return `${name}'s installation changed in the last ${spell(OWN_UPDATER_REST_MS)}, perhaps by its own updater.`
    return null
  }

  #alone<T>(program: Program, f: () => Promise<T>): Promise<T> {
    const run = (this.#lanes.get(program) ?? Promise.resolve()).then(f)
    this.#lanes.set(program, run.catch(() => {}))
    return run
  }

  /** The one way an update begins. Two at once: the second finds the first. */
  #begin(program: Program, how: "switch" | "tap"): Promise<{ already: boolean } | Refused> {
    return this.#alone(program, async () => {
      const { upkeep, folder, settings } = this.#o.storage
      if (upkeep.of(program)?.running) return { already: true }
      // As it lies there at this moment, not as it did at the last look.
      await this.#find(program, false)
      const can = this.#can(program)
      const here = this.#known[program].here
      if (!("possible" in can) || !isInstalled(here)) return this.#refusal(program)
      const busy = this.#ownAtWork(here)
      if (busy !== null) return { busy: `${busy} Try again in a few minutes.` }
      if (how === "switch" && !(settings.upkeep(program) && this.#due(program) && this.#quiet(program))) return { busy: "It isn't quiet." }
      const from = this.version(program)!
      const rel = `agent-update/${program}.out`
      await folder.writeFile(rel, "", { mode: 0o600 })
      const outputPath = folder.abs(rel)
      const startedAt = this.#o.clock.now()
      if (!(await upkeep.begin(program, { from, startedAt, outputPath, how }))) return { already: true }
      this.#output.delete(program)
      const pid = this.#run(here, outputPath)
      if (pid !== undefined) {
        await upkeep.change(program, (p) => {
          if (p.running) p.running.pid = pid
        })
      }
      this.#o.log?.("agent_update_started", { agent: program, bySwitch: how === "switch" })
      this.#o.changed(program)
      this.#watch(program, { from, startedAt, outputPath, how, ...(pid !== undefined ? { pid } : {}) })
      return { already: false }
    })
  }

  /** The updater, apart from this server: a group of its own, its words in the file, and at their end how it ended. */
  #run(i: Installed, outputPath: string): number | undefined {
    const fd = openSync(outputPath, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW)
    try {
      const env = { ...this.env(), ...(i.program === "codex" ? { CODEX_NON_INTERACTIVE: "1" } : {}) }
      const c = spawn("/bin/sh", ["-c", `"$0" update; printf '\\n%s%s\\n' '${ENDED}' "$?"`, i.path], { detached: true, stdio: ["ignore", fd, fd], env, cwd: "/" })
      c.on("error", () => {})
      c.unref()
      return c.pid
    } finally {
      closeSync(fd)
    }
  }

  #watch(program: Program, r: { from: string; startedAt: number; outputPath: string; how: "switch" | "tap"; pid?: number }): void {
    let stopped = false
    let cancel = (): void => {}
    const ended = new Promise<void>((done) => {
      const look = async (): Promise<void> => {
        if (stopped) return done()
        const at = r.pid !== undefined && alive(r.pid)
        const late = this.#o.clock.now() - r.startedAt >= UPDATER_MOST_MS
        if (at && !late) {
          cancel = this.#o.timer.after(UPDATER_WATCH_MS, () => void look())
          return
        }
        if (at) {
          endGroup(r.pid!)
          this.#o.log?.("agent_update_stopped", { agent: program })
        }
        await this.#judge(program, r, at).catch(() => this.#o.log?.("agent_update_not_judged", { agent: program }))
        this.#watching.delete(program)
        done()
      }
      void look()
    })
    this.#watching.set(program, {
      ended,
      stop: () => {
        stopped = true
        cancel()
      },
    })
  }

  async #judge(program: Program, r: { from: string; outputPath: string; how: "switch" | "tap" }, late: boolean): Promise<void> {
    const { upkeep, folder, settings } = this.#o.storage
    const name = PROGRAM_NAMES[program]
    const text = await readEnd(r.outputPath)
    this.#output.set(program, shown(text))
    const exit = /^\d+/.exec(text.slice(text.lastIndexOf(ENDED) + ENDED.length))?.[0]
    const wentWell = exit === "0" && !late
    // What lies there now, before anything of it is run.
    const k = this.#known[program]
    const path = isInstalled(k.here) ? k.here.path : (onPath(WORDS[program], this.#shell.PATH) ?? k.here?.path)
    const now: Installed | Other = path === undefined ? { path: WORDS[program], what: "nothing" } : await whatLies(program, path, this.#o.packages ? { packages: this.#o.packages } : {})
    const past: PastUpdate = { from: r.from, to: r.from, at: this.#o.clock.now(), how: r.how, result: "failed" }
    let switchedOff = false
    k.here = now
    if (!isInstalled(now)) {
      delete k.version
      past.says = `After the update ${lower(this.#notIt(program, now))}`
      k.foreign = past.says
      if (settings.upkeep(program)) {
        switchedOff = true
        await settings.setUpkeep(program, false, "command")
      }
    } else {
      delete k.foreign
      await this.#askVersion(now, k)
      k.itself = await whetherItself(now, this.#shell, this.#places())
      const to = k.version?.is
      if (to === undefined) past.says = `${name} doesn't say which version it is now.`
      else {
        past.to = to
        past.result = to !== r.from ? "changed" : wentWell ? "unchanged" : "failed"
        const what = late ? `was stopped after ${spell(UPDATER_MOST_MS)}` : "said that it failed"
        if (!wentWell) past.says = to !== r.from ? `Its updater ${what}, and yet ${to} is what runs now.` : `Its updater ${what}; ${to} is still what runs.`
      }
    }
    const tried = upkeep.of(program)?.newest
    await upkeep.ended(program, past)
    await upkeep.change(program, (p) => {
      // The version found is what was seen, even where nothing changed; what the switch couldn't bring in once it leaves to the person.
      if (r.how === "switch" && past.result !== "changed" && tried !== undefined) p.gaveUpOn = tried
      if (p.gaveUpOn !== undefined && compareVersions(past.to, p.gaveUpOn) >= 0 && past.result === "changed") delete p.gaveUpOn
    })
    await folder.remove(`agent-update/${program}.out`).catch(() => {})
    this.#o.log?.("agent_update_ended", { agent: program, changed: past.result === "changed", failed: past.result === "failed" })
    this.#o.notify?.({ kind: "program_update_ended", program, from: past.from, to: past.to, result: past.result as "changed", ...(past.says !== undefined ? { says: past.says } : {}), ...(switchedOff ? { switchedOff } : {}) })
    this.#o.changed(program)
  }

  /** When the update under way has ended and was judged; at once when none runs. */
  async ended(program: Program): Promise<void> {
    await this.#watching.get(program)?.ended
  }

  // ---- for whoever starts sessions

  /**
   * Before a session of the agent is started. `wait`: an update by the switch runs; say `says`, and go on when `over` resolves, which it does after two
   * minutes at the latest. `no`: something else lies in the program's place, and isn't run.
   */
  beforeStart(agent: AgentKind): { kind: "go" } | { kind: "wait"; says: string; over: Promise<void> } | { kind: "no"; says: string } {
    const { foreign } = this.#known[agent]
    if (foreign !== undefined) return { kind: "no", says: foreign }
    if (this.#o.storage.upkeep.of(agent)?.running?.how !== "switch") return { kind: "go" }
    const over = new Promise<void>((done) => {
      const cancel = this.#o.timer.after(START_WAITS_MS, done)
      void this.ended(agent).then(() => {
        cancel()
        done()
      })
    })
    return { kind: "wait", says: `${PROGRAM_NAMES[agent]} is being updated. The session starts when that has ended, in ${spell(START_WAITS_MS)} at the latest.`, over }
  }

  // ---- the requests

  readonly handlers: Handlers = {
    "agent.update.check": async (req) => {
      const p = req.agent as Program
      const looked = this.#byHand(p)
      await this.#within(looked)
      if (this.#known[p].here === null && !this.#o.container) return this.#cannot(this.#refusal(p))
      return ok(this.state(p))
    },

    // The request names the program and nothing else: no version, package, channel or address could come with it (AS-24, TS-118).
    "agent.update.start": async (req, ctx) => {
      const p = req.agent as Program
      if (this.#o.storage.upkeep.of(p)?.running) return ok({ done: true, already: true })
      await this.#within(this.#byHand(p))
      const question = await this.#question(p)
      if (!("says" in question)) return this.#cannot(question)
      const asks = ctx.ask({ kind: "agent_update", says: question.says, command: `${WORDS[p]} update` })
      if (asks) return { refused: { ...asks.refused, says: `Update ${PROGRAM_NAMES[p]}?` } }
      const r = await this.#begin(p, "tap")
      if ("already" in r) return ok({ done: true, already: r.already })
      return "busy" in r ? refuse("busy", r.busy, "later") : this.#cannot(r)
    },

    "agent.update.output": async (req) => {
      const p = req.agent as Program
      const running = this.#o.storage.upkeep.of(p)?.running
      if (running) return ok({ lines: shown(await readEnd(running.outputPath)), ended: false })
      const lines = this.#output.get(p)
      return lines ? ok({ lines, ended: true }) : refuse("gone", "There is no update's output to show any more.")
    },

    "agent.update.switch": async (req, ctx) => {
      const p = req.agent as Program
      const name = PROGRAM_NAMES[p]
      const { settings } = this.#o.storage
      if (settings.upkeep(p) === req.on) return ok({ done: true, already: true })
      if (req.on) {
        await this.#within(this.#begun)
        const can = this.#can(p)
        if (!("possible" in can)) return this.#cannotOrGone(this.#refusal(p))
        const asks = ctx.ask({
          kind: "agent_upkeep_on",
          says: `${this.#o.serverName()} then keeps ${name} current by itself: it looks every ${spell(AGENT_LOOK_EVERY_MS)} and runs ${name}'s own updater (${WORDS[p]} update) ${p === "copilot" ? "when there is a newer version" : `when no session of it has worked for ${spell(QUIET_MS)}`}. That goes on until you switch it off.`,
        })
        if (asks) return asks
      }
      const r = await settings.setUpkeep(p, req.on, req.on ? { deviceId: ctx.deviceId } : "command")
      if (!r.ok) return refuse("server_broke", "That couldn't be kept. Try again.", "later")
      this.#o.log?.("agent_upkeep_switched", { agent: p, on: req.on })
      await this.#consider(p)
      this.#o.changed(p)
      return ok({ done: true, already: r.already })
    },

    "agent.update.own": async (req, ctx) => {
      const p = req.agent as Program
      const name = PROGRAM_NAMES[p]
      await this.#within(this.#begun)
      const { here } = this.#known[p]
      if (this.#o.container) return refuse("machine_cannot", IN_CONTAINER)
      if (!isInstalled(here)) return this.#cannotOrGone(this.#refusal(p))
      const found = await findOwnChange(here, req.on, name, this.#shell, this.#places())
      if ("cannot" in found) return refuse("machine_cannot", found.cannot)
      const key = `${ctx.deviceId} ${p} ${req.on}`
      const was = this.#shown.get(key)
      // Asked about a file that is another one now: nothing is written, whatever was agreed to (TS-119).
      const stale = () => {
        this.#shown.delete(key)
        return refuse("stale", "The settings changed since you opened them.", "now")
      }
      if (req.confirmed?.length && was !== undefined && ("already" in found || found.revision !== was)) return stale()
      if ("already" in found) return ok({ done: true, already: true })
      const asks = ctx.ask({ kind: "agent_own_updater", says: req.on ? `${name} updates itself in the background again. This is written into its own settings.` : `${name} no longer updates itself in the background. This is written into its own settings.`, command: found.command })
      if (asks) {
        this.#shown.set(key, found.revision)
        return asks
      }
      const w = await found.write()
      if (w === "stale") return stale()
      this.#shown.delete(key)
      if (w === "not_written") return refuse("machine_cannot", `${name}'s settings can't be written from here. Change them at the computer.`)
      const k = this.#known[p]
      k.itself = p === "copilot" ? (req.on ? "yes" : "no") : await whetherItself(here, this.#shell, this.#places())
      this.#o.log?.("agent_own_updater_switched", { agent: p, on: req.on })
      this.#o.changed(p)
      return ok({ done: true, already: false })
    },
  }

  /** A look for a tap: at most once a minute, whoever taps. */
  async #byHand(program: Program): Promise<void> {
    await this.#begun
    const at = this.#o.storage.upkeep.of(program)?.checkedAt
    if (at !== undefined && this.version(program) !== undefined && this.#o.clock.now() - at < AGENT_LOOK_BY_HAND_MS && this.#o.clock.now() >= at) return
    await this.#ask()
    await this.#look(program, true)
  }

  /** What the person is asked before a tap's update: from which version to which, how, the sessions, and what is known to go wrong. */
  async #question(program: Program): Promise<{ says: string } | Refused> {
    const { here } = this.#known[program]
    if (!("possible" in this.#can(program)) || !isInstalled(here)) return this.#refusal(program)
    const name = PROGRAM_NAMES[program]
    const from = this.version(program)!
    const s = this.state(program)
    const to = s.standing === "behind" ? s.newest! : null
    const says = [`${name} ${from} → ${to ?? "the newest version"} with its own updater.`]
    if (program === "copilot") says.push("Nebrio can't see its sessions: one that is open keeps the version it began with, and one at work may be disturbed.")
    else {
      const n = this.#o.sessions.running(program)
      says.push(n === 0 ? "No session of it is running." : n === 1 ? "1 session is running; it keeps the version it began with." : `${n} sessions are running; they keep the version they began with.`)
      if ((this.#o.accounts?.(program) ?? 1) > 1) says.push("It counts for every account: they all use this one program.")
    }
    if (await (this.#o.onNetworkDisk?.(here.real) ?? Promise.resolve(false)).catch(() => false)) says.push("It lies on a network disk, where an update can be slow or stop half-way.")
    if (program === "codex" && to && compareVersions(to, TRIED_CODEX) > 0) says.push(`Codex ${to} is newer than any that Nebrio was tried with.`)
    return { says: says.join(" ") }
  }

  /** Why nothing is done here: it is gone, or this installation can't be updated by the server. */
  #refusal(program: Program): Refused {
    const can = this.#can(program)
    const k = this.#known[program]
    if (!this.#o.container && !this.#silent && k.here === null && k.foreign === undefined) return { gone: `${PROGRAM_NAMES[program]} isn't installed on ${this.#o.serverName()} any more.` }
    if ("possible" in can) return { busy: "It can't be updated right now. Try again." }
    return { cannot: can.says, ...(can.command !== undefined && can.why !== "container" ? { command: can.command } : {}) }
  }

  #cannot(r: Refused): { refused: RefusalOf<"machine_cannot"> } {
    const says = "cannot" in r ? r.cannot : "gone" in r ? r.gone : r.busy
    return refuse("machine_cannot", says, "no", "cannot" in r && r.command !== undefined ? { howAtTerminal: r.command } : {})
  }
  #cannotOrGone(r: Refused): { refused: RefusalOf<"machine_cannot"> | RefusalOf<"gone"> } {
    return "gone" in r ? refuse("gone", r.gone) : this.#cannot(r)
  }

  /** An app waits only so long: what is known by then is the answer, and the look goes on. */
  async #within(p: Promise<void>): Promise<void> {
    let cancel = (): void => {}
    const late = new Promise<void>((r) => (cancel = this.#o.timer.after(ANSWER_WITHIN_MS, r)))
    await Promise.race([p.catch(() => {}), late])
    cancel()
  }
}

/** Written after an updater's last word, so that a server that begins anew still knows how it ended. */
const ENDED = "[nebrio-host: the updater ended with "
const shown = (text: string): string[] => shownLines(text, UPDATER_LINES + 1, UPDATER_LINE_CHARS).filter((l) => !l.startsWith(ENDED)).slice(-UPDATER_LINES)
const lower = (s: string): string => s.slice(0, 1).toLowerCase() + s.slice(1)

/** The end of its output: one that fills the disk isn't read whole. */
async function readEnd(path: string): Promise<string> {
  let fh: fsp.FileHandle | undefined
  try {
    fh = await fsp.open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    const { size } = await fh.stat()
    const b = Buffer.alloc(Math.min(size, UPDATER_OUTPUT_MOST))
    await fh.read(b, 0, b.length, size - b.length)
    return b.toString("utf8")
  } catch {
    return ""
  } finally {
    await fh?.close().catch(() => {})
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}
