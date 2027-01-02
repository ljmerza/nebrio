/**
 * Codex's half of the isolated sessions (TS-53, TS-86, TS-89, TS-90): what is laid into Codex's folder beforehand, what is run in a container with
 * the box, what Codex answers there, and how it named its conversation. The box is one volume, signed in to once by Codex itself. Nothing here can open it, and there is no call that brings anything out of it.
 *
 * Codex's folder in there is a volume of each session's alone; of the box only the file with the sign-in lies in it (TS-107). So whatever a later Codex
 * adds is that session's own as well, named here or not. Of that volume the conversation alone is copied out, and only once Codex has named it: until
 * then nobody knows which session's folder it belongs in, and nothing of it can be read.
 *
 * Only one place speaks to the container program, and that isn't this one: it is given as `BoxContainers`.
 */
import path from "node:path"
import { BOX_ANSWER_MS, BOX_SIGN_IN_MS, BOX_SIGN_OUT_MS } from "../numbers.ts"
import type { AgentName, Answer, BoxContainers, BoxRun, ConversationInside, FolderEnv, IsolatedBox, NamedInside, OpenedBox, Program, TakenAway } from "../ports.ts"
import { CODEX_HOSTS, accountSaid } from "./accounts.ts"
import { WayToCodex, type WhatWentWrong, type LinkOptions } from "./link.ts"
import { realRunner, type CodexProgram, type Runner } from "./run.ts"

/** Codex's folder inside, as its own variable names it there. */
export const CODEX_IN = "/home/sealed/.codex"

/**
 * What is laid into a session's own folder before Codex first runs there: what it reads as instructions, settings, rules or programs, and where it writes
 * a conversation. `app-server-control` has the socket of a shared server, through which one session would reach another's; `sqlite` is where
 * `CODEX_SQLITE_HOME` puts Codex's databases, whose names aren't known. Nothing depends on this list being whole: the folder itself is the session's.
 */
export const OWN_DIRS: readonly string[] = [
  "agents", "app-server-control", "archived_sessions", "cache", "hooks", "log", "memories", "pets", "plans", "plugins", "prompts", "rules", "sessions",
  "shell_snapshots", "skills", "sqlite", "themes", "tmp", "worktrees",
]
/** The sign-in stays in the box's own file: nowhere else would another container find it. */
export const OWN_FILES: Readonly<Record<string, string>> = {
  "AGENTS.md": "", "AGENTS.override.md": "", "config.toml": 'cli_auth_credentials_store = "file"\n', "history.jsonl": "", "hooks.json": "{}\n",
}

/**
 * Said with the command, which stands above a project's own `.codex/config.toml` and above what the session writes into its own: Codex goes to its maker. Its
 * third such setting, `openai_base_url`, has no value that means "none", so a file that names it is held off whole (box/src/leads-away.ts, image/codex.py).
 */
export const ITS_OWN_MAKER: readonly string[] = ["-c", 'model_provider="openai"', "-c", 'chatgpt_base_url="https://chatgpt.com/backend-api/"']

export interface CodexBoxOptions {
  containers: BoxContainers
  runner?: Runner
  /** This server's own version, for what it says of itself to Codex. */
  version?: LinkOptions["version"]
  report?: (p: WhatWentWrong) => void
  /** Whether Codex's lock on its sign-in holds between containers isn't known. Until it is, one at a time (TS-90). */
  oneAtATime?: boolean
  times?: Partial<typeof CODEX_BOX_TIMES>
}

export const CODEX_BOX_TIMES = { answerMs: BOX_ANSWER_MS, signOutMs: BOX_SIGN_OUT_MS, signInMs: BOX_SIGN_IN_MS }

const SAYS = {
  clean: "Nothing was started: Codex can't be started clean or with fewer tools yet.",
  endItThere: "The isolated sessions' own folder was deleted, but Codex couldn't be made to sign out first. End that sign-in on its maker's own page.",
  inUse: "An isolated session is using this sign-in. Stop it first, or wait until it has ended.",
  missing: "Nobody has signed in for isolated sessions yet. Do that once, in the settings under Accounts.",
  noContainer: "Isolated sessions can't run on this computer right now. Check at the computer that its container program is running.",
  signInUnknown: "It couldn't be asked whether isolated sessions are signed in.",
  notCopied: "This conversation can't be read yet: it couldn't be copied out of its container. That is tried again after each turn.",
  notDeleted: "The sign-in of the isolated sessions couldn't be deleted. Try again once none of them is running.",
  nothingThere: "There is no sign-in for isolated sessions on this computer.",
  notNamed: "This conversation can't be read yet: Codex hasn't given it a name.",
  oneAtATime: "Another isolated session is using this sign-in, and only one can at a time. Start this one when that has ended.",
  places: "Nothing was started: Codex can't be held to a list of places yet.",
  takenAway: "Codex signed out of the isolated sessions, and their folder was deleted.",
}

export type CodexReach = "maker_only" | "internet_only" | "home_network"
/**
 * Why a start with this reach can't be, in the contract's words; undefined: it can. The door has no list of Codex's calls: without internet it is held to
 * its maker's names (LISTS 18), to other places not at all. Nothing here knows how Codex leaves out instructions or tools.
 */
export function reachRefusal(reach: string, less?: { clean: string; tools?: readonly string[] }): string | undefined {
  if (reach !== "internet_only" && reach !== "home_network" && reach !== "maker_only") return SAYS.places
  return less && (less.clean !== "no" || less.tools !== undefined) ? SAYS.clean : undefined
}
/** Its maker isn't to search for one without internet; the door can't see whether it does (SAFETY TS-157). */
export const NO_WEB_SEARCH: readonly string[] = ["-c", 'web_search="disabled"']

export type BoxAnswer = Answer | { kind: "not_made" }

/** One isolated session, from its start to its end. */
interface Inside {
  /** The name it was made ready under. */
  readonly session: string
  conversation: ConversationInside
}

/**
 * What Codex said its conversation is called. It was said from inside, by a program a text may have talked into anything: an id that could be more
 * than the name of a folder is none, and a file is believed only in the one place such a conversation has (TS-115).
 */
export function namedInside(sessionId: string, file: string | undefined): NamedInside | undefined {
  if (!/^[0-9a-z][0-9a-z-]{0,127}$/.test(sessionId)) return undefined
  const from = file?.startsWith(`${CODEX_IN}/`) ? path.posix.relative(CODEX_IN, file) : undefined
  const known = from !== undefined && new RegExp(`^sessions/\\d{4}/\\d\\d/\\d\\d/rollout-[0-9T-]+-${sessionId}\\.jsonl$`).test(from)
  return { sessionId, ...(known ? { file: from } : {}) }
}

export class CodexBox implements IsolatedBox {
  readonly #o: CodexBoxOptions
  readonly #t: typeof CODEX_BOX_TIMES
  #asking?: Promise<BoxAnswer>
  #signingIn?: { end(): Promise<void>; timer: NodeJS.Timeout }
  readonly #sessions = new Set<Inside>()

  constructor(o: CodexBoxOptions) {
    this.#o = o
    this.#t = { ...CODEX_BOX_TIMES, ...o.times }
  }

  async can(agent: AgentName): Promise<{ ok: true } | { ok: false; says: string } | undefined> {
    return agent === "codex" ? this.#o.containers.can() : undefined
  }

  /** How many isolated sessions of Codex's may run at once for the box's sake; undefined: as many as there may be at all. For whoever keeps the line. */
  limit(): number | undefined {
    return this.#o.oneAtATime === false ? undefined : 1
  }

  /** Whether the conversation can be read of the session made ready as `session`; undefined: none such runs here. */
  conversation(session: string): ConversationInside | undefined {
    return [...this.#sessions].find((s) => s.session === session)?.conversation
  }

  #run(r: Pick<BoxRun, "args" | "reach" | "session" | "terminal">): BoxRun {
    return {
      volume: this.#o.containers.name, at: CODEX_IN, own: { dirs: OWN_DIRS, files: OWN_FILES }, env: { CODEX_HOME: CODEX_IN, CODEX_SQLITE_HOME: `${CODEX_IN}/sqlite` }, ...r,
      ...(r.reach === "signing_in" ? { hosts: CODEX_HOSTS } : {}),
    }
  }

  /** A container with the box and nothing of anybody's: Codex's folder there is a new one, and goes with it. */
  #short(r: Pick<BoxRun, "args" | "reach" | "terminal">): Promise<OpenedBox> {
    return this.#o.containers.open(this.#run(r))
  }

  // ---- signing in, asking, signing out --------------------------------------------------------------------------------------

  /** After the person's yes, which the accounts ask for. Makes the box where there is none. */
  async signIn(agent: AgentName): Promise<{ volume: string; program: Program; args: string[]; env: FolderEnv }> {
    if (agent !== "codex") throw new Error("no box")
    await this.signInOver()
    if ((await this.#o.containers.volume("make", this.#o.containers.name)) !== "there") throw new Error("volume")
    const { program, args, env, end } = await this.#short({ args: ["login"], terminal: true, reach: "signing_in" })
    const timer = setTimeout(() => void this.signInOver(), this.#t.signInMs)
    timer.unref()
    this.#signingIn = { end, timer }
    return { volume: this.#o.containers.name, program, args, env }
  }

  /** The container of a sign-in goes, whether or not Codex has ended in it. */
  async signInOver(): Promise<void> {
    const s = this.#signingIn
    if (!s) return
    this.#signingIn = undefined
    clearTimeout(s.timer)
    await s.end().catch(() => {})
  }

  /** Asked of Codex itself, inside, with no way out. Who asks meanwhile gets the same answer. */
  ask(agent: AgentName, timeoutMs = this.#t.answerMs): Promise<BoxAnswer> {
    if (agent !== "codex") return Promise.reject(new Error("no box"))
    this.#asking ??= new Promise<BoxAnswer>((resolve) => {
      const no: BoxAnswer = { kind: "not_known", says: SAYS.signInUnknown }
      const timer = setTimeout(() => resolve(no), timeoutMs)
      void this.#ask(timeoutMs).catch(() => no).then(resolve).finally(() => clearTimeout(timer))
    }).finally(() => (this.#asking = undefined))
    return this.#asking
  }

  async #ask(timeoutMs: number): Promise<BoxAnswer> {
    const there = await this.#o.containers.volume("look", this.#o.containers.name)
    // Without this look a mount would make a new one, empty.
    if (there !== "there") return there === "not_there" ? { kind: "not_made" } : { kind: "not_known", says: SAYS.signInUnknown }
    const opened = await this.#short({ args: ["app-server"], terminal: false, reach: "nothing" })
    const link = new WayToCodex({ ...this.#linkOptions(timeoutMs), attached: async () => programOf(opened) })
    try {
      return accountSaid(await link.request("account/read", {}, { timeoutMs }))?.answer ?? { kind: "not_known", says: SAYS.signInUnknown }
    } finally {
      link.close()
      await opened.end().catch(() => {})
    }
  }

  #linkOptions(timeoutMs: number): LinkOptions {
    return { share: "private", joinWithinMs: timeoutMs, ...(this.#o.runner ? { runner: this.#o.runner } : {}), ...(this.#o.version !== undefined ? { version: this.#o.version } : {}), ...(this.#o.report ? { report: this.#o.report } : {}) }
  }

  /** "Sign out of the isolated sessions", and `nebrio uninstall` after its question: Codex signs out inside, then the box is deleted. */
  async takeAway(): Promise<TakenAway> {
    if (this.#sessions.size > 0) return { ok: false, says: SAYS.inUse }
    await this.signInOver()
    const there = await this.#o.containers.volume("look", this.#o.containers.name)
    if (there === null) return { ok: false, says: SAYS.noContainer }
    if (there === "not_there") return { ok: true, already: true, signedOut: true, says: SAYS.nothingThere }
    let nobodySignedIn = (await this.ask("codex")).kind === "signed_out"
    if (!nobodySignedIn) {
      try {
        const opened = await this.#short({ args: ["logout"], terminal: false, reach: "signing_in" })
        await (this.#o.runner ?? realRunner).run(programOf(opened), [], { timeoutMs: this.#t.signOutMs }).finally(() => opened.end())
        nobodySignedIn = (await this.ask("codex")).kind === "signed_out"
      } catch {
        /* it can't be run any more: said below */
      }
    }
    // One begun while Codex signed out has the box still.
    if (this.#sessions.size > 0) return { ok: false, says: SAYS.inUse }
    if ((await this.#o.containers.volume("delete", this.#o.containers.name)) !== "not_there") return { ok: false, says: SAYS.notDeleted }
    return { ok: true, already: false, signedOut: nobodySignedIn, says: nobodySignedIn ? SAYS.takenAway : SAYS.endItThere }
  }

  // ---- a session ----------------------------------------------------------------------------------------------------------

  /**
   * Codex's app-server for one session, in its container. Refused with a sentence where the box isn't signed in to or is taken. `session`: the name it
   * was made ready under, the same one again when it is picked up. `named` is told how Codex named the conversation, and may be told again: once that
   * can be read, no more is done.
   */
  async session(r: { session: string; reach: CodexReach }): Promise<{ ok: true; program: CodexProgram; named(sessionId: string, file?: string): Promise<void>; end(): Promise<void> } | { ok: false; says: string }> {
    const token: Inside = { session: r.session, conversation: { readable: false, says: SAYS.notNamed } }
    if (this.#o.oneAtATime !== false && this.#sessions.size > 0) return { ok: false, says: SAYS.oneAtATime }
    this.#sessions.add(token)
    const free = (): void => void this.#sessions.delete(token)
    try {
      const can = await this.#o.containers.can()
      if (!can?.ok) return free(), { ok: false, says: can ? can.says : SAYS.noContainer }
      const s = await this.ask("codex")
      if (s.kind !== "signed_in") return free(), { ok: false, says: s.kind === "not_known" ? s.says : SAYS.missing }
      const opened = await this.#o.containers.open(this.#run({ args: [...ITS_OWN_MAKER, ...(r.reach === "maker_only" ? NO_WEB_SEARCH : []), "app-server"], terminal: false, reach: r.reach, session: r.session }))
      let asking: Promise<void> | undefined
      let at: NamedInside | undefined
      const named = async (sessionId: string, file?: string): Promise<void> => {
        if (file !== undefined || !at) at = namedInside(sessionId, file)
        if (!at || token.conversation.readable) return
        const can = await opened.named(at).catch(() => false)
        token.conversation = can === true ? { readable: true } : { readable: false, says: SAYS.notCopied }
      }
      return {
        ok: true, program: programOf(opened), end: () => opened.end().finally(free),
        named: (sessionId, file) => (asking ??= named(sessionId, file).finally(() => (asking = undefined))),
      }
    } catch (e) {
      free()
      throw e
    }
  }

  /** The server stops: what runs in the box for a sign-in goes. Sessions are ended by who holds them. */
  stop(): Promise<void> {
    return this.signInOver()
  }
}

const programOf = (o: Pick<OpenedBox, "args" | "env" | "program">): CodexProgram => ({ command: o.program.command, args: [...(o.program.argsBefore ?? []), ...o.args], env: o.env })
