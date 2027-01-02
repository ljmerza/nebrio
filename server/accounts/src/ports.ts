/**
 * What this part needs of the others, each as narrow as its use, and what it reports. Whoever is of an earlier wave is used by its own types; the
 * others (the isolated sessions' box, the reader of TOML) are typed here by the one who asks. The host hands them in; the tests have a stand-in
 * for each. Nothing here names a path or a port of this computer.
 */
import { spawn } from "node:child_process"
import path from "node:path"
import type { Clock, LiveCore, Picture, Timer } from "../../live/src/index.ts"
import type { Known, Sessions as AllSessions } from "../../sessions/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { SignInTerminals as GivenSignInTerminals, StillShows, TerminalsServer, Typist, ConversationLook } from "../../terminals/src/index.ts"

export type { Clock, Timer, Known, Picture, ConversationLook, StillShows, TerminalsServer, Typist }

export type AgentName = "claude_code" | "codex"

export const systemClock: Clock = { now: () => Date.now() }
export const systemTimer: Timer = {
  after(ms, fn) {
    const t = setTimeout(fn, Math.max(0, ms))
    t.unref?.()
    return () => clearTimeout(t)
  },
}

// ---- From the parts of earlier waves

/** The session watcher. */
export type Sessions = Pick<AllSessions, "get" | "list" | "movedTo" | "onChange" | "part">
export type SessionsState = Pick<ServerStorage["sessionsState"], "goOnSwitch" | "isTakenOff" | "setGoOnSwitch">
export type Continuations = ServerStorage["continuations"]
/** The live core. */
export type Core = Pick<LiveCore, "connections" | "offer" | "onDeviceRemoved" | "openUntilRemoved" | "picture">
export type Storage = Pick<ServerStorage, "accounts" | "agentFolders" | "continuations" | "files" | "folder" | "paidThrough" | "providers" | "remembered" | "sessionsState" | "settings">

/** Codex's own server (`CodexServer`). Nothing is asked of it here that changes anything but `send`, which says one of the texts that go on. */
export interface CodexPort {
  ready(): Promise<{ ready: true; version: string } | { ready: false; says: string; notThere?: true }>
  readonly link: { request<T = unknown>(method: string, params?: Record<string, unknown>, o?: { timeoutMs?: number }): Promise<T> }
  drives(sessionId: string): boolean
  send(sessionId: string, words: string, files: string[]): Promise<{ outcome: "done" | "not_done" | "not_known"; why?: string }>
  /** The folder it runs with; undefined: the usual one. */
  servesFolder?(): string | undefined
}

/** The terminals the agents' own sign-ins run in. */
export type SignInTerminals = Pick<GivenSignInTerminals, "get" | "start">

// ---- An agent's own commands, each run with a folder: Claude Code's are `agent-accounts/claude.ts`, Codex's its piece's `CodexAccounts`

/** The variables that say with which of an agent's folders its program runs. Empty: its usual one, which is meant by not setting it. */
export type FolderEnv = Record<string, string>

/** What the agent answers when it is asked whose account a folder has. `whose` is covered in half already; nothing else of a person is in here. */
export type Answer =
  | { kind: "signed_in"; whose?: string; plan?: string; endsAt?: number }
  | { kind: "signed_out" }
  | { kind: "not_known"; says: string }

/** Why no account can be added here, or another be chosen. */
export type CannotAdd = { why: "managed" | "not_installed" | "set_outside" | "too_old"; says: string }

export interface AccountAgent {
  readonly agent: AgentName
  /** As people say it. */
  readonly word: string
  /** The variable that names its folder. */
  readonly variable: string
  /** Absolute. */
  readonly usualFolder: string
  cannot(): Promise<CannotAdd | undefined>
  /** By the agent's own documented question. Always answers within `timeoutMs`. */
  ask(env: FolderEnv, timeoutMs: number): Promise<Answer>
  /** The agent's own sign-out. Whether it worked is asked afterwards. */
  signOut(env: FolderEnv, timeoutMs: number): Promise<void>
  /** The agent's own sign-in, unmodified, and the hosts its maker documents for the page. */
  signIn(): { program: Program; args: string[]; env: FolderEnv; hosts: readonly string[] } | undefined
}

// ---- The isolated sessions' own sign-in: Codex's half is its piece's `CodexBox`

export interface IsolatedBox {
  /** Undefined: this computer has no isolated sessions, or not with this agent. */
  can(agent: AgentName): Promise<{ ok: true } | { ok: false; says: string } | undefined>
  /** Makes the volume where there is none, and says what to run in a terminal: the agent's own sign-in, in a container with that volume alone. */
  signIn(agent: AgentName): Promise<{ volume: string; program: Program; args: string[]; env: FolderEnv }>
  /** Asked of the agent from inside. */
  ask(agent: AgentName, timeoutMs: number): Promise<Answer | { kind: "not_made" }>
}

/** An isolated session whose container is over while nobody has said yet that the session ended (`overBecause`), started again to be sent on. The box's piece gives it. */
export interface IsolatedAgain {
  /** Whether it can still be gone back into, as far as its record says. Nothing is made for the answer. */
  canStartAgain(sessionId: string): boolean
  /** With the reach it was given and no other. `ok`: its agent takes what is typed. Else nothing was started, and `says` names what was wrong. */
  startAgain(sessionId: string): Promise<{ ok: true } | { ok: false; says: string }>
}

// ---- Reading TOML: the setup pages' reader of settings text is one

export interface TomlReader {
  /** What the text means. Throws when it can't be read whole. */
  read(text: string): Record<string, unknown>
}

// ---- Programs

/** A program as the host names it: the command, and what goes before the program's own words (tests run stand-ins through Node). */
export interface Program {
  command: string
  argsBefore?: string[]
}

/** How a program came out: well (`done`) or not (`failed`); it isn't there; or it was ended here, past its time. `said`: its answer; complaints go. */
export interface Ran {
  end: "done" | "failed" | "not_there" | "too_long"
  said: string
}

export interface RunOptions {
  timeoutMs: number
  cwd?: string
  env?: Record<string, string | undefined>
}

/** Runs a program directly, never through a shell, always with a time limit. Its output is never logged. */
export interface Runner {
  run(p: Program, args: string[], o: RunOptions): Promise<Ran>
}

/** A true answer fits in a few hundred bytes of JSON. More than this, and the program is saying something else. */
const OUTPUT_KEPT = 1024 * 1024

export const realRunner: Runner = {
  run(p, args, o) {
    return new Promise((resolve) => {
      let said = ""
      let end: Ran["end"] | undefined
      const over = (e: Ran["end"]): void => {
        clearTimeout(timer)
        resolve({ end: end ?? e, said })
      }
      const env = { ...process.env, ...o.env } as NodeJS.ProcessEnv
      const child = spawn(p.command, [...(p.argsBefore ?? []), ...args], { cwd: o.cwd, env, stdio: ["ignore", "pipe", "ignore"], shell: false, windowsHide: true })
      const timer = setTimeout(() => {
        end = "too_long"
        child.kill("SIGKILL")
      }, o.timeoutMs)
      child.stdout.setEncoding("utf8").on("data", (text: string) => {
        if (said.length < OUTPUT_KEPT) said += text
      })
      child.on("error", (e: NodeJS.ErrnoException) => over(e.code === "ENOENT" || e.code === "EACCES" ? "not_there" : "failed"))
      child.on("close", (code) => over(code === 0 ? "done" : "failed"))
    })
  },
}

/** The base name of a program, without an ending. */
export function programName(command: string): string {
  return path.basename(command).replace(/\.(bat|cmd|exe|js|mjs|ts)$/i, "").toLowerCase()
}

/**
 * What the owner's log may be told: kinds and fixed words only. Never a key, a code, a page's address, an e-mail, a path, an error's text or
 * anything an agent or a provider said (AS-1, AS-6, AS-7).
 */
export type AccountsProblem =
  | { kind: "auth_status_unreadable"; why: "missing" | "not_json" | "timed_out" }
  | { kind: "lookup_failed"; what: "models" | "status" | "usage"; why: "failed" | "missing" | "no_box" | "refused" | "timed_out" }
  | { kind: "lookup_cleanup"; why: "failed" }
  | { kind: "signin_step"; step: "agent_failed" | "cancelled" | "code_refused" | "code_sent" | "done" | "not_allowed" | "out_of_time" | "page" | "server_restarted" | "started" | "trust_refused" }
  | { kind: "signed_out"; agent: AgentName; how: "done" | "not_confirmed" }
  | { kind: "provider_check"; result: string }
  | { kind: "provider_lost" }
  | { kind: "credit_read"; result: string }
  | { kind: "go_on"; what: "arranged" | "called_off" | "claim_failed" | "continued" | "not_confirmed" | "skipped"; why?: string }
  | { kind: "last_look"; agent: AgentName; from: "folder" | "organisation" | "person" | "start" | "start_settings" }
  | { kind: "codex_account"; why: "account_read_failed" | "another_account" | "limits_read_failed" | "models_read_failed" }
  | { kind: "activity"; what: "counted" | "set_aside" | "write_failed" }
  | { kind: "store_failed"; what: "accounts" | "continuations" | "providers" | "session_provider" }
  | { kind: "agent_account"; what: "added" | "changed_outside" | "folder_not_listed" | "in_use" | "links_left" | "listener_failed" | "not_shared" | "removed" | "usual_signed_out_too" }

export type Report = (p: AccountsProblem) => void
