/**
 * Starting a berth. The program and the folder are checked first (node-pty can't tell a missing program from one that
 * failed by itself afterwards). The berth is started detached, in a session of its own, so it outlives whoever started
 * it; its spec goes on its standard input. It counts as started once it answers on its socket.
 */
import { spawn } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { BerthClient } from "./client.ts"
import { BERTH_STARTS_MS, ONE_TRY_MS, SIZE_START, TRY_AGAIN_MS } from "../numbers.ts"
import { BERTH_VARIABLE, SESSION_KEY_VARIABLE, isInherited } from "../names.ts"
import { ID_PATTERN, SIGN_IN_ID_PATTERN, ensureOwnFolder, isSessionKey, newSessionKey, newTerminalId, socketPath } from "../folder.ts"
import { clampSize, type Agent, type BerthHello, type Origin } from "./protocol.ts"
import type { BerthSpec, SignInSpec } from "./berth.ts"

export class LaunchRefused extends Error {
  /** `not_allowed`: whoever stands before the terminals said no, with `says`. */
  readonly why: "berth_failed" | "folder_gone" | "folder_refused" | "not_allowed" | "program_missing"
  readonly says?: string
  constructor(why: LaunchRefused["why"], says?: string) {
    super(`terminal not started: ${why}`)
    this.why = why
    if (says !== undefined) this.says = says
  }
}

export interface LaunchSpec {
  agent: Agent
  /** A program name looked up on the given `PATH`, or a path. */
  program: string
  args: string[]
  folder: string
  /** The program's whole environment. Use `agentEnv()` to make one. */
  env: Record<string, string>
  cols?: number
  rows?: number
  startedFor?: string
  unwatchedMs?: number
  lingerMs?: number
  killAfterMs?: number
  /** The id a server gave for it; one is made up when absent. */
  id?: string
  /** The key a server gave for it (DESIGN §10.31); one is made up when absent. A sign-in has none. */
  sessionKey?: string
  origin?: Origin
  /** The program starts for its shell, and for no shell that comes later than this. */
  waitForShellMs?: number
  /** The same folder as the shell calls it. */
  cwd?: string
  term?: string
  /** It runs an agent's own sign-in. */
  signIn?: SignInSpec
}

/** Beside the sockets: only this user can write there. */
const COMPILED = "compiled"
const BERTH_MAIN = fileURLToPath(new URL("./berth-main.ts", import.meta.url))

/** Starts a berth in `dir` and resolves with its hello. */
export async function launchBerth(dir: string, spec: LaunchSpec, timeoutMs = BERTH_STARTS_MS): Promise<BerthHello> {
  let folder: string
  try {
    folder = fs.realpathSync(spec.folder)
    if (!fs.statSync(folder).isDirectory()) throw new Error()
  } catch {
    throw new LaunchRefused("folder_gone")
  }
  const program = findProgram(spec.program, spec.env.PATH ?? "")
  if (!program) throw new LaunchRefused("program_missing")
  try {
    ensureOwnFolder(dir)
  } catch {
    throw new LaunchRefused("folder_refused")
  }
  const id = spec.id ?? newTerminalId((n) => crypto.randomBytes(n), spec.signIn ? "s" : "t")
  if (!(spec.signIn ? SIGN_IN_ID_PATTERN : ID_PATTERN).test(id) || fs.existsSync(socketPath(dir, id))) throw new LaunchRefused("berth_failed")
  const sessionKey = spec.sessionKey ?? newSessionKey()
  if (!isSessionKey(sessionKey)) throw new LaunchRefused("berth_failed")
  const sock = socketPath(dir, id)
  const { cols, rows } = clampSize(spec.cols ?? SIZE_START.cols, spec.rows ?? SIZE_START.rows)
  const berthSpec: BerthSpec = {
    id, socket: sock, agent: spec.agent, program, args: spec.args, folder,
    // A sign-in is no session: the agent gets nothing of ours there.
    env: spec.signIn ? spec.env : { ...spec.env, [BERTH_VARIABLE]: id, [SESSION_KEY_VARIABLE]: sessionKey }, cols, rows, startedAt: Date.now(),
    ...(spec.startedFor ? { startedFor: spec.startedFor } : {}),
    ...(spec.unwatchedMs !== undefined ? { unwatchedMs: spec.unwatchedMs } : {}),
    ...(spec.lingerMs !== undefined ? { lingerMs: spec.lingerMs } : {}),
    ...(spec.killAfterMs !== undefined ? { killAfterMs: spec.killAfterMs } : {}),
    ...(spec.origin ? { origin: spec.origin } : {}),
    ...(spec.waitForShellMs !== undefined ? { waitForShellMs: spec.waitForShellMs } : {}),
    ...(spec.cwd ? { cwd: spec.cwd } : {}), ...(spec.term ? { term: spec.term } : {}), ...(spec.signIn ? { signIn: spec.signIn } : {}),
  }
  const child = spawn(process.execPath, [BERTH_MAIN], {
    detached: true,
    stdio: ["pipe", "ignore", "ignore"],
    cwd: "/",
    // Its own program ready to run, kept there by the berth before it: reading TypeScript anew takes 19 MB for as long as it lives.
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", NODE_COMPILE_CACHE: path.join(dir, COMPILED) },
  })
  child.on("error", () => {})
  child.stdin!.on("error", () => {})
  child.stdin!.end(JSON.stringify(berthSpec))
  child.unref()

  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (child.exitCode !== null) break
    try {
      const c = await BerthClient.connect(sock, { role: "server", who: "server", output: false, ...(spec.signIn ? { key: spec.signIn.key } : {}) }, Math.min(ONE_TRY_MS, Math.max(1, until - Date.now())))
      const info = c.info
      c.close()
      return info
    } catch {
      await new Promise((r) => setTimeout(r, TRY_AGAIN_MS))
    }
  }
  try {
    if (child.pid) process.kill(child.pid, "SIGTERM")
  } catch {
    /* gone */
  }
  throw new LaunchRefused("berth_failed")
}

/** The program as a path that exists and can be run, or null. */
export function findProgram(program: string, pathVar: string): string | null {
  const ok = (p: string): boolean => {
    try {
      const st = fs.statSync(p)
      if (!st.isFile()) return false
      fs.accessSync(p, fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  if (program.includes("/")) return ok(program) ? path.resolve(program) : null
  for (const d of pathVar.split(":")) {
    if (!d) continue
    const p = path.join(d, program)
    if (ok(p)) return p
  }
  return null
}

/**
 * A subscription's sign-in that stands in the server's own environment never goes on to an agent (DESIGN §10.5): taken out by its
 * name, its value not looked at. What the person's own shell hands its own program (the shell's line) isn't the server's to change.
 */
export function withoutSignIn(env: Record<string, string>): Record<string, string> {
  const { CLAUDE_CODE_OAUTH_TOKEN: _dropped, ...rest } = env
  return rest
}

/**
 * A locale for letters alone; what language the person reads isn't ours to change. It has to be there on every computer: the C library of
 * Linux has C.UTF-8 built in, while a language's locale is made there only on request (a container or a small server has none). A Mac
 * ships every language's locale and has known C.UTF-8 only in its latest systems, so there it is American English.
 */
const UTF8_LETTERS = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8"

/** The environment an agent runs with: the base without what isn't inherited (LISTS §14), drawing fully, in UTF-8. */
export function agentEnv(base: NodeJS.ProcessEnv | Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) if (typeof v === "string" && isInherited(k)) env[k] = v
  env.TERM = "xterm-256color"
  env.COLORTERM = "truecolor"
  if (!/utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || "")) {
    // LC_ALL would beat what is set here; as LANG it still says the language.
    if (env.LC_ALL) env.LANG = env.LC_ALL
    delete env.LC_ALL
    env.LC_CTYPE = UTF8_LETTERS
  }
  return { ...env, ...extra }
}
