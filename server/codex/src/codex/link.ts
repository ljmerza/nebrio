/**
 * Finding or starting the app-server Codex shares with its own terminal interface and editors, or a
 * private one on stdin/stdout when sharing isn't possible; the handshake; and joining again whenever the connection drops,
 * whichever side restarted. The version is read before anything else is run (an old Codex takes an unknown subcommand for a
 * prompt).
 */
import fs from "node:fs"
import path from "node:path"
import { COMMAND_MS, CONNECT_MS, HANDSHAKE_MS, METHOD_MAX, RETRY_FIRST_MS, RETRY_LAST_MS, SHARED_LOOK_MS, SHARED_START_MS } from "../numbers.ts"
import { RpcConnection, RpcError } from "./rpc.ts"
import { openSocketTransport, stdioTransport, type Transport } from "./transport.ts"
import { codexCandidates, onlyJsonObject, realRunner, type CodexProgram, type Runner } from "./run.ts"
import { quietly } from "../small.ts"
import { compareVersions, parseCliVersion, parseVersion, standing, type Version } from "./version.ts"

/** What the owner's log may be told: fixed words only, never anything Codex said (VS-19). */
export type WhatWentWrong =
  /** A server of our own was started because the running one names another account than its folder has now; a server ran with another folder
   *  than the account's and wasn't used. */
  | { kind: "codex_account"; what: "new_server" | "other_folder" }
  | { kind: "codex_ask_not_understood"; method: string }
  | { kind: "codex_caution_wider"; method: "thread/fork" | "thread/resume" | "thread/start" }
  | { kind: "codex_connection_lost" }
  | { kind: "codex_handshake_failed" }
  | { kind: "codex_joined_again" }
  | { kind: "codex_not_found" }
  | { kind: "codex_private_failed" }
  | { kind: "codex_request_failed"; method: string; why: RpcError["kind"] }
  | { kind: "codex_shared_unavailable"; why: "daemon_failed" | "daemon_not_started" | "server_too_old" | "socket_failed" }
  | { kind: "codex_terminal_failed" }
  | { kind: "codex_too_old" }
  | { kind: "codex_tool_sign_in_failed" }
  | { kind: "codex_turn_unconfirmed" }
  | { kind: "codex_version_unreadable" }

/** Who we say we are to Codex: the server's name in every list of programs. */
const CLIENT = { name: "nebrio-host", title: "Nebrio" } as const

/** Plain words for a person: what happened and what to do. Never Codex's own text. */
export const WORDS = {
  lost: "Codex stopped answering on this computer. It is being started anew; once it answers, try again.",
  noServer: "Codex's own server should run on this computer and won't start. Trying again starts it anew; if it won't then either, start Codex at the computer and see what it says.",
  notInstalled: "There is no Codex on this computer. Install it there first.",
  otherFolder: "Codex didn't start with the account chosen, so nothing was started.",
  olderThanNeeded: (v: string) => `Codex ${v} is too old to use from here. Update Codex on this computer, then try again.`,
  versionUnreadable: "Codex didn't say which version it is. Check that it runs on this computer, then try again.",
} as const

export class NotReady extends Error {
  readonly says: string
  constructor(says: string) {
    super("not_ready")
    this.says = says
  }
}

export interface LinkOptions {
  /** The program to run. Absent: the newest `codex` found in the usual places. */
  program?: CodexProgram
  /** Where to look when no program is given. */
  candidates?: () => string[]
  runner?: Runner
  /** `auto`: the shared server if possible, else a private one. `private`: always a private one. */
  share?: "auto" | "private"
  /** How long `daemon start` may take before the shared server counts as not there (allow a minute). */
  daemonStartWaitMs?: number
  pollMs?: number
  joinWithinMs?: number
  /** First and longest wait between attempts to join again. */
  retryMs?: { first: number; max: number }
  /** The version of the program this server is part of; it is told to Codex. */
  version?: string
  report?: (p: WhatWentWrong) => void
  /** The number of the next connection, where several links are counted together. Absent: this link's own count. */
  nextRound?: () => number
  /** Variables that say with which of Codex's folders it runs (`CODEX_HOME`). Absent: the usual one, which is meant by not setting it. */
  env?: Record<string, string>
  /** The folder it must run with. One that says it runs with another is never used: work would go to another account. */
  folder?: string
  /** A server somebody else starts for this link, once: what to run here to talk to it. It is never started again by itself. */
  attached?: () => Promise<CodexProgram>
}

export interface Connected {
  conn: RpcConnection
  mode: "private" | "shared"
  /** The shared server's socket, for a terminal to join (`codex --remote unix://…`). */
  socketPath?: string
  cliVersion: Version
  serverVersion?: Version
  /** Counts connections, by when each was begun: never the same twice, and more after joining again. */
  round: number
}

export class WayToCodex {
  #o: LinkOptions
  #runner: Runner
  #program?: { p: CodexProgram; version: Version }
  #current?: Connected
  /** Being made: not yet anybody's, and closed with the rest. */
  #opening?: RpcConnection
  #connecting?: Promise<Connected>
  #round = 0
  #closed = false
  #retryTimer?: NodeJS.Timeout
  #retryWait: number
  #everConnected = false
  #ups: ((c: Connected) => void)[] = []
  #downs: (() => void)[] = []

  constructor(o: LinkOptions = {}) {
    this.#o = o
    this.#runner = o.runner ?? realRunner
    this.#retryWait = o.retryMs?.first ?? RETRY_FIRST_MS
  }

  get current(): Connected | undefined {
    return this.#current?.conn.open ? this.#current : undefined
  }

  /** Told each time a connection is made and has shaken hands (the first and every one after). */
  onUp(cb: (c: Connected) => void): void {
    this.#ups.push(cb)
  }

  onDown(cb: () => void): void {
    this.#downs.push(cb)
  }

  /** The program and its version, read once (again after a failure). */
  async program(): Promise<{ p: CodexProgram; version: Version }> {
    if (this.#program) return this.#program
    const env = this.#o.env
    const found: CodexProgram[] = this.#o.program ? [this.#o.program] : (this.#o.candidates ?? codexCandidates)().map((command) => ({ command }))
    // With its folder from the first word: a Codex looks into its folder even when only asked its version.
    const tried = env ? found.map((p) => ({ ...p, env: { ...p.env, ...env } })) : found
    if (tried.length === 0) {
      this.#report({ kind: "codex_not_found" })
      throw new NotReady(WORDS.notInstalled)
    }
    let best: { p: CodexProgram; version: Version } | undefined
    let anyRan = false
    for (const p of tried) {
      const r = await this.#runner.run(p, ["--version"], { timeoutMs: COMMAND_MS })
      if (r.end === "not_there") continue
      anyRan = true
      const v = r.end === "done" ? parseCliVersion(r.said) : undefined
      if (v && (!best || compareVersions(v, best.version) > 0)) best = { p, version: v }
    }
    if (!anyRan) {
      this.#report({ kind: "codex_not_found" })
      throw new NotReady(WORDS.notInstalled)
    }
    if (!best) {
      this.#report({ kind: "codex_version_unreadable" })
      throw new NotReady(WORDS.versionUnreadable)
    }
    if (standing(best.version) === "too_old") {
      this.#report({ kind: "codex_too_old" })
      throw new NotReady(WORDS.olderThanNeeded(best.version.text))
    }
    this.#program = best
    return best
  }

  /** The connection, made now if there is none. Rejects with `NotReady` and plain words. */
  ensure(): Promise<Connected> {
    const c = this.current
    if (c) return Promise.resolve(c)
    if (this.#closed) return Promise.reject(new NotReady(WORDS.lost))
    if (!this.#connecting) {
      this.#connecting = this.#connect().finally(() => {
        this.#connecting = undefined
      })
    }
    return this.#connecting
  }

  async request<T = unknown>(method: string, params: Record<string, unknown> = {}, o: { timeoutMs?: number } = {}): Promise<T> {
    const c = await this.ensure()
    try {
      return await c.conn.request<T>(method, params, o)
    } catch (e) {
      if (e instanceof RpcError && e.kind !== "refused" && e.kind !== "not_there") this.#report({ kind: "codex_request_failed", method: safeMethod(method), why: e.kind })
      throw e
    }
  }

  close(): void {
    this.#closed = true
    clearTimeout(this.#retryTimer)
    this.#opening?.close()
    this.#current?.conn.close()
    this.#current = undefined
  }

  /** Whether the shared server runs now. Nothing is started to find out. */
  async runs(): Promise<boolean> {
    const s = await this.#ask((await this.program()).p)
    return s.ok && s.running
  }

  async #connect(): Promise<Connected> {
    let prog: { p: CodexProgram; version?: Version }
    try {
      prog = this.#o.attached ? { p: await this.#o.attached() } : await this.program()
    } catch (e) {
      this.#program = undefined
      throw e instanceof NotReady ? e : new NotReady(WORDS.noServer)
    }
    if (!this.#o.attached && (this.#o.share ?? "auto") === "auto") {
      const shared = await this.#shared(prog.p)
      const c = shared && (await this.#shake(prog, shared))
      if (c) return c
    }
    return (await this.#shake(prog))!
  }

  /** The handshake, over the shared server's socket or with a private one started now. Undefined: the shared one runs with another folder. */
  async #shake(prog: { p: CodexProgram; version?: Version }, shared?: { transport: Transport; socketPath: string; serverVersion?: Version }): Promise<Connected | undefined> {
    let transport = shared?.transport
    const mode: Connected["mode"] = shared ? "shared" : "private"
    const socketPath = shared?.socketPath
    let serverVersion = shared?.serverVersion
    if (this.#closed) {
      transport?.close()
      throw new NotReady(WORDS.lost)
    }
    const round = this.#o.nextRound?.() ?? ++this.#round
    if (!transport) {
      try {
        const child = this.#runner.spawn(prog.p, this.#o.attached ? [] : ["app-server"])
        transport = stdioTransport(child)
      } catch {
        this.#report({ kind: "codex_private_failed" })
        throw new NotReady(WORDS.noServer)
      }
    }
    const conn = new RpcConnection(transport)
    this.#opening = conn
    let home: unknown
    try {
      const info = { ...CLIENT, version: this.#o.version ?? "0" }
      const init = await conn.request<Record<string, unknown>>("initialize", { clientInfo: info, capabilities: { experimentalApi: true } }, { timeoutMs: this.#o.joinWithinMs ?? HANDSHAKE_MS })
      serverVersion ??= parseVersion(typeof init?.userAgent === "string" ? init.userAgent.replace(/^[^/]*\//, "/") : undefined)
      home = init?.codexHome
      conn.notify("initialized")
    } catch {
      conn.close()
      this.#report({ kind: mode === "private" ? "codex_private_failed" : "codex_handshake_failed" })
      throw new NotReady(WORDS.noServer)
    } finally {
      this.#opening = undefined
    }
    if (this.#closed) {
      conn.close()
      throw new NotReady(WORDS.lost)
    }
    if (this.#o.folder !== undefined && !(typeof home === "string" ? sameFolder(home, this.#o.folder) : mode === "private")) {
      conn.close()
      this.#report({ kind: "codex_account", what: "other_folder" })
      if (mode === "shared") return undefined
      throw new NotReady(WORDS.otherFolder)
    }
    const version = prog.version ?? serverVersion
    if (!version || standing(version) === "too_old") {
      conn.close()
      this.#report({ kind: version ? "codex_too_old" : "codex_version_unreadable" })
      throw new NotReady(version ? WORDS.olderThanNeeded(version.text) : WORDS.versionUnreadable)
    }
    const c: Connected = { conn, mode, socketPath, cliVersion: version, serverVersion, round }
    this.#current = c
    this.#retryWait = this.#o.retryMs?.first ?? RETRY_FIRST_MS
    if (this.#everConnected) this.#report({ kind: "codex_joined_again" })
    this.#everConnected = true
    conn.onClose(() => {
      if (this.#current !== c) return
      this.#current = undefined
      if (!this.#closed) this.#report({ kind: "codex_connection_lost" })
      for (const d of this.#downs) quietly(d)
      this.#scheduleRetry()
    })
    for (const u of this.#ups) quietly(() => u(c))
    return c
  }

  #scheduleRetry(): void {
    if (this.#closed || this.#retryTimer || this.#o.attached) return
    const wait = this.#retryWait
    this.#retryWait = Math.min(this.#o.retryMs?.max ?? RETRY_LAST_MS, wait * 2)
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined
      if (this.#closed || this.current) return
      this.ensure().catch(() => this.#scheduleRetry())
    }, wait)
    this.#retryTimer.unref()
  }

  async #ask(p: CodexProgram): Promise<{ ok: false } | { ok: true; running: boolean; socketPath?: string; serverVersion?: Version }> {
    const r = await this.#runner.run(p, ["app-server", "daemon", "version"], { timeoutMs: COMMAND_MS })
    const j = r.end === "done" ? onlyJsonObject(r.said) : undefined
    if (!j) return { ok: false }
    const running = j.status === "running" && typeof j.socketPath === "string" && j.socketPath.startsWith("/")
    return {
      ok: true,
      running,
      socketPath: running ? (j.socketPath as string) : undefined,
      serverVersion: parseVersion(typeof j.appServerVersion === "string" ? j.appServerVersion : undefined),
    }
  }

  /** The shared server: asked for, started if not running, joined over its socket. Undefined when sharing isn't possible. */
  async #shared(p: CodexProgram): Promise<{ transport: Transport; socketPath: string; serverVersion?: Version } | undefined> {
    let s = await this.#ask(p)
    if (!s.ok || !s.running) {
      // Not running (or the command failed, which is the same). Start it, and ask again until it runs.
      const started = await this.#runner.run(p, ["app-server", "daemon", "start"], { timeoutMs: this.#o.daemonStartWaitMs ?? SHARED_START_MS })
      if (started.end === "not_there") {
        this.#report({ kind: "codex_shared_unavailable", why: "daemon_failed" })
        return undefined
      }
      const until = Date.now() + (this.#o.daemonStartWaitMs ?? SHARED_START_MS)
      for (;;) {
        s = await this.#ask(p)
        if (s.ok && s.running) break
        if (Date.now() >= until || this.#closed) {
          this.#report({ kind: "codex_shared_unavailable", why: s.ok ? "daemon_not_started" : "daemon_failed" })
          return undefined
        }
        await sleep(this.#o.pollMs ?? SHARED_LOOK_MS)
      }
    }
    if (s.serverVersion && standing(s.serverVersion) === "too_old") {
      // The shared server keeps its old version until it restarts: don't drive an old one.
      this.#report({ kind: "codex_shared_unavailable", why: "server_too_old" })
      return undefined
    }
    try {
      const transport = await openSocketTransport(s.socketPath!, { timeoutMs: this.#o.joinWithinMs ?? CONNECT_MS })
      return { transport, socketPath: s.socketPath!, serverVersion: s.serverVersion }
    } catch {
      this.#report({ kind: "codex_shared_unavailable", why: "socket_failed" })
      return undefined
    }
  }

  #report(p: WhatWentWrong): void {
    quietly(() => this.#o.report?.(p))
  }
}

/** A method name is Codex's own fixed word; anything odd-looking is not repeated in the log. */
export function safeMethod(m: string): string {
  return m.length <= METHOD_MAX && /^[A-Za-z0-9_/]+$/.test(m) ? m : "other"
}

/** Two names of one folder: links are followed, as Codex may name it either way. */
function sameFolder(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return fs.realpathSync(p)
    } catch {
      return path.resolve(p)
    }
  }
  return real(a) === real(b)
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms)
    t.unref?.()
  })
}
