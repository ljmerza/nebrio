/**
 * Hidden look-ups: Claude Code started in a terminal of the server's, in a hidden folder of the server's own, to read one of its pages (`/usage`,
 * `/status`, `/model`) and leave again.
 *
 * - Nothing unapproved runs (AS-20): `--strict-mcp-config` (no MCP server at all) and `--settings {"disableAllHooks":true}` (no hook, no status
 *   line), in a folder with nothing in it.
 * - Nothing is spent (AS-26): only commands that don't call a model are typed; no prompt is ever sent.
 * - Nothing is left (AS-34): the folder is handed to the session watcher as hidden, the conversation is given its id here (`--session-id`), and
 *   afterwards only that conversation's own file and folder are removed.
 * - The only question answered is whether to trust that empty folder (`trust.ts`). Anything else (a first run, a sign-in page, a warning about the
 *   settings, a question that can't be read or names another folder) ends the look-up unread.
 * - Enter goes only where it was read: the command is typed, seen in the box, and only then sent.
 *
 * How it goes on is decided by nothing but what stands on the screen at that moment (`standsThere`), each time the screen has changed: a
 * question may come before the box or after it, or not at all, and no version promises an order. Each step is taken once at most, so whatever
 * comes a second time, or that has no step, ends the look-up. Its one end is `#leave`, the same from everywhere.
 */
import fs from "node:fs/promises"
import path from "node:path"
import crypto from "node:crypto"
import { createTypist, type TerminalsServer, type Typist, type TypistOptions } from "../../../terminals/src/index.ts"
import type { Clock, Program, Report } from "../ports.ts"
import { HIDDEN_UNWATCHED, LOOK_UP_READ, LOOK_UP_START, SECOND } from "../limits.ts"
import type { Rows } from "./screens.ts"
import { sleep } from "../util.ts"
import { agentPath } from "../agent-accounts/paths.ts"
import { ownSignInEnv } from "../env.ts"
import { settingsOf, type Given, type GivenTerminals } from "../given.ts"
import { StartRefused } from "../last-look.ts"
import { answerTrust, folderNames, TRUST_WORDS, type TRUST_TIMINGS } from "./trust.ts"

export const LOOKUP_MARK = "nebrio-lookup"

export interface LookupOptions {
  terminals: GivenTerminals
  claude: () => Program | null
  /** The hidden folder they run in. */
  folder: string
  /** Claude Code's folder of the account in use, to clean up after. */
  configDir: () => string
  /** What is added to its environment beside what it goes with. */
  env: () => Record<string, string>
  /** What it goes with: the account in use, by the one place (`given.ts`). Undefined: that can't be told now. */
  given?: () => Promise<Given | undefined>
  clock: Clock
  report: Report
  /** How long to wait for its box, and for the page asked for. */
  startMs?: number
  readMs?: number
  trust?: Partial<typeof TRUST_TIMINGS>
}

/** A hidden terminal has no conversation to look in and is no session's: only `press` is used, for the one question. */
export const HIDDEN: TypistOptions = { conversation: { timesSaid: async () => null }, stillShows: () => true }

/** Wide enough for the usage page's bars and the model picker's lines, high enough for ten models and their footer. */
const COLS = 120
const ROWS = 40
/** Looked at when something was drawn, and this often for what draws nothing: a program that ended, a terminal not listed yet. */
const LOOK_ANYWAY = 400
/** The box is read twice, at rest, before a key goes to it, and a page once more at rest: a redraw of the whole screen takes a tenth of this. */
const AT_REST_WITHIN = 600
/** What was typed shows within a tenth of a second; ten times that on a loaded computer, and once more. */
const TYPED_SHOWS = 2 * SECOND
/** A terminal just started may not be listed yet. */
const LISTED_WITHIN = 2 * SECOND
/** To end by itself after an Esc that said no, and to be gone after it was ended. */
const ENDS_BY_ITSELF = SECOND
const GONE_WITHIN = 5 * SECOND
/** Its conversation is deleted once it has ended; whoever still heard of it has asked long before this many others. */
const REMEMBERED = 100

export type LookupResult<T> = { kind: "read"; value: T } | { kind: "not_read"; why: "failed" | "missing" | "no_box" | "refused" | "timed_out" }

/** Rows of a held terminal's screen, as text. */
export function rowsOf(terminals: TerminalsServer, id: string): Rows {
  const t = terminals.tracker(id)
  if (!t) return []
  try {
    const g = t.grid()
    return g.cells.map((row) => row.map((c) => (c.w === 0 ? "" : c.ch || " ")).join("").trimEnd())
  } catch {
    return []
  }
}

/** Claude Code's `<folder>` name for a working folder. */
export function projectDirName(folder: string): string {
  return folder.replace(/[^A-Za-z0-9]/g, "-")
}

/** Pages with nothing to type a command into: a first run, a sign-in, a trial that is over. */
const NOT_A_BOX = /How do you want to sign in|Paste code here|Select login method|trial has ended|Welcome to Claude Code/i

/** What stands on the screen of a hidden program, for whoever has to decide what to do next. */
type StandsThere = "a_box" | "gone" | "not_for_us" | "nothing_yet" | "trust_question"

export class HiddenLookups {
  readonly o: LookupOptions
  #queue: Promise<unknown> = Promise.resolve()
  readonly #sessions: string[] = []
  /** Its own typist (no session's rules apply to a hidden terminal); the berth's lock still keeps one job at a time. */
  readonly #typist: Typist

  constructor(o: LookupOptions) {
    this.o = o
    this.#typist = createTypist(o.terminals, HIDDEN)
  }

  /** The session with this id is a look-up of ours, running or not long over (AS-34). */
  has(sessionId: string): boolean {
    return this.#sessions.includes(sessionId)
  }

  /**
   * Starts Claude Code hidden, types `command` once its box is there, and reads the screen with `read` until it gives
   * a value or the time is up. One look-up at a time.
   */
  look<T>(command: string, read: (rows: Rows) => T | undefined): Promise<LookupResult<T>> {
    const run = this.#queue.then(() => this.#look(command, read))
    this.#queue = run.catch(() => undefined)
    return run
  }

  async #look<T>(command: string, read: (rows: Rows) => T | undefined): Promise<LookupResult<T>> {
    const program = this.o.claude()
    if (!program) return { kind: "not_read", why: "missing" }
    const sessionId = crypto.randomUUID()
    this.#sessions.push(sessionId)
    if (this.#sessions.length > REMEMBERED) this.#sessions.shift()
    // The account in use now, to the end: another chosen meanwhile doesn't change where this one's leavings are.
    const configDir = this.o.configDir()
    const env = this.o.env()
    const given = await this.o.given?.().catch(() => undefined)
    if (this.o.given && !given) return { kind: "not_read", why: "failed" }
    try {
      await fs.mkdir(this.o.folder, { recursive: true, mode: 0o700 })
    } catch {
      return { kind: "not_read", why: "failed" }
    }
    let id: string | undefined
    /** An Esc has closed what was there: nothing more is pressed. */
    let closed = false
    try {
      const held = await this.o.terminals.start({
        agent: "claude_code",
        folder: this.o.folder,
        program: program.command,
        args: [...(program.argsBefore ?? []), "--session-id", sessionId, "--strict-mcp-config", "--settings", JSON.stringify({ ...(given ? settingsOf(given) : {}), disableAllHooks: true })],
        env: { ...env },
        ...(given ? { given } : {}),
        baseEnv: ownSignInEnv(process.env),
        startedFor: LOOKUP_MARK,
        unwatchedMs: HIDDEN_UNWATCHED,
        cols: COLS,
        rows: ROWS,
      })
      id = held.terminalId
      const begun = Date.now()
      let trusted = false
      let typedAt: number | undefined
      let sentAt: number | undefined
      const late = (): boolean =>
        sentAt !== undefined ? Date.now() - sentAt >= (this.o.readMs ?? LOOK_UP_READ)
          : typedAt !== undefined ? Date.now() - typedAt >= TYPED_SHOWS
            : Date.now() - begun >= (this.o.startMs ?? LOOK_UP_START)
      for (; ; await this.#drawn(id)) {
        const stands = this.#standsThere(id, begun)
        if (sentAt !== undefined) {
          if (stands === "gone") return { kind: "not_read", why: "failed" }
          const value = read(rowsOf(this.o.terminals, id))
          if (value !== undefined) {
            // A page may come in pieces: read again once nothing more is drawn, for what stood under the first piece.
            await this.o.terminals.tracker(id)?.settle(AT_REST_WITHIN)
            return { kind: "read", value: read(rowsOf(this.o.terminals, id)) ?? value }
          }
        } else if (stands === "gone") return { kind: "not_read", why: "no_box" }
        else if (stands === "not_for_us") return { kind: "not_read", why: "refused" }
        else if (stands === "trust_question") {
          // Our own empty folder, named in the question: the only question answered, once, and not over a command that was typed.
          const yes = !trusted && typedAt === undefined && (await this.#trust(id)) === "yes"
          if (!yes) {
            if (trusted || typedAt !== undefined) this.o.terminals.tracker(id)?.client.input("\x1b")
            closed = true
            return { kind: "not_read", why: "refused" }
          }
          trusted = true
        } else if (stands === "a_box" && typedAt === undefined) {
          this.o.terminals.tracker(id)?.client.input(command)
          typedAt = Date.now()
        } else if (typedAt !== undefined && (await this.#holds(id, command))) {
          this.o.terminals.tracker(id)?.client.input("\r")
          sentAt = Date.now()
        }
        // The box never showed what was typed: whatever took it gets no Enter.
        if (late()) return { kind: "not_read", why: typedAt !== undefined && sentAt === undefined ? "refused" : "timed_out" }
      }
    } catch (e) {
      return { kind: "not_read", why: e instanceof StartRefused ? "refused" : "failed" }
    } finally {
      if (id) await this.#leave(id, closed)
      await this.#cleanUp(sessionId, configDir)
    }
  }

  #standsThere(id: string, begun: number): StandsThere {
    const held = this.o.terminals.get(id)
    // One not listed yet is waited for a little, not taken for one that has gone.
    if (!held) return Date.now() - begun < LISTED_WITHIN ? "nothing_yet" : "gone"
    if (held.ended) return "gone"
    const rows = rowsOf(this.o.terminals, id)
    const text = rows.join("\n")
    if (NOT_A_BOX.test(text)) return "not_for_us"
    if ((held.screen.kind === "menu" && held.screen.which === "trust") || TRUST_WORDS.test(text)) return "trust_question"
    return held.screen.kind === "box" || rows.some((r) => /^\s*[❯>]\s*$/.test(r)) ? "a_box" : "nothing_yet"
  }

  async #trust(id: string): Promise<"refused" | "yes"> {
    return answerTrust({
      terminals: this.o.terminals, typist: this.#typist, terminalId: id,
      folders: await folderNames(this.o.folder, this.o.env().HOME), ...(this.o.trust ? { timings: this.o.trust } : {}),
    })
  }

  /** Whether the box, at rest, holds exactly this. */
  async #holds(id: string, command: string): Promise<boolean> {
    const tr = this.o.terminals.tracker(id)
    if (!tr || tr.ended || tr.client.closed) return false
    const r = await tr.settle(AT_REST_WITHIN)
    return r?.says.kind === "box" && r.box?.words?.trim() === command
  }

  /** Until something was drawn, or for a while. */
  async #drawn(id: string): Promise<void> {
    const tr = this.o.terminals.tracker(id)
    if (tr && !tr.ended && !tr.client.closed) await tr.outputOrTimeout(LOOK_ANYWAY)
    else await sleep(LOOK_ANYWAY / 4)
  }

  /** Closes what is open and ends it. After an Esc that said no Claude Code ends by itself: it is let take the key first. */
  async #leave(id: string, closed: boolean): Promise<void> {
    if (closed) await this.#ended(id, ENDS_BY_ITSELF)
    else {
      try {
        this.o.terminals.tracker(id)?.client.input("\x1b")
      } catch {
        /* gone */
      }
    }
    this.o.terminals.end(id)
    await this.#ended(id, GONE_WITHIN)
  }

  async #ended(id: string, within: number): Promise<void> {
    const until = Date.now() + within
    for (let h = this.o.terminals.get(id); h && !h.ended && Date.now() < until; h = this.o.terminals.get(id)) await sleep(LOOK_ANYWAY / 8)
  }

  /** Removes only this look-up's own conversation (AS-34). */
  async #cleanUp(sessionId: string, configDir: string): Promise<void> {
    const folders = new Set([this.o.folder])
    try {
      folders.add(await fs.realpath(this.o.folder))
    } catch {
      /* not there */
    }
    for (const f of folders) {
      const dir = agentPath("claude_code", configDir, `projects/${projectDirName(f)}`)
      for (const p of [path.join(dir, `${sessionId}.jsonl`), path.join(dir, sessionId)]) {
        try {
          await fs.rm(p, { recursive: true, force: true })
        } catch {
          this.o.report({ kind: "lookup_cleanup", why: "failed" })
        }
      }
      // The folder itself only when this left it empty and it is ours alone.
      try {
        const left = await fs.readdir(dir)
        if (left.length === 0) await fs.rmdir(dir)
      } catch {
        /* not there */
      }
    }
  }
}
