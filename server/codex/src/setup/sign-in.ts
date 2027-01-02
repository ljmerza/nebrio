/**
 * Signing in to an MCP server from a phone, to the end, through the agent's own command: `mcp login <name> --no-browser` in a terminal nobody sees prints
 * the page's address and waits for the address the browser ended on to be typed in. Only this attempt's own answer is ever typed, and nothing is
 * fetched (NS-25). The agent keeps its tokens: no sign-in file is read or written, and what came back is told to nobody.
 *
 * One attempt at a time for each MCP server. What a phone sees is `ToolServerSignIn`, after each step, and null a minute after it ended.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import type { Reply, RequestOf, Timer, ToolServerSignIn } from "../../../codec/src/index.ts"
import { clean } from "../../../terminals/src/guard.ts"
import { NotReady } from "../codex/link.ts"
import { ADDRESS_MAX, CATCH_PREFIX_MAX, HEARD_MAX, TOOL_CHECK_MS, TOOL_PAGE_MS, TOOL_SIGN_IN_MS, TOOL_SIGN_IN_SHOWN_MS } from "../numbers.ts"
import type { AgentName, FolderEnv, Program } from "../ports.ts"
import { quietly } from "../small.ts"
import type { HiddenTerminal, HiddenTerminals } from "./hidden.ts"
import { commandName } from "./plan.ts"
import { nameOf, SAYS } from "./refuse.ts"

type Step = Extract<ToolServerSignIn["step"], { kind: string }>
/** `ToolServerSignIn` with only the steps this server knows. */
export type SignInNow = Omit<ToolServerSignIn, "step"> & { step: Step }
type SignInReply<K extends "toolserver.signin.finish" | "toolserver.signin.start"> = { ok: SignInNow; refused?: never } | Extract<Reply<K>, { ok?: never }>

/** Where an MCP server is: at an address, a program on this computer, nowhere; or why it isn't to be told or used. */
export type ToolServerFound = { found: "address" | "command" | "folder_not_trusted" | "none" | "not_approved" | "not_known" }

export interface SignInOptions {
  /** The agent's program, known to have the command; undefined: it isn't installed. May throw `NotReady`. */
  program(agent: AgentName): Promise<(Program & { env?: FolderEnv }) | undefined>
  find(agent: AgentName, name: string, folder?: string): ToolServerFound
  /** Missing where signing in has to be done at the computer; the person is then told how. */
  hidden?: HiddenTerminals
  /** Where it runs when no folder is given. */
  home: string
  /** For `toolserver_signin_changed`, to every device. */
  changed(s: SignInNow | null): void
  /** Signed in: the running sessions take it only when they connect the MCP server again. */
  signedIn?(agent: AgentName, name: string): void
  /** The agent's command failed: for the owner's log, which is told nothing more. */
  failed?(agent: AgentName): void
  timer: Timer
  now(): number
}

type FailedWhy = "cancelled" | "refused" | "timed_out" | "wrong_address" | "other"

interface Attempt {
  told: SignInNow
  agent: AgentName
  deviceId: string
  program: Program & { env?: FolderEnv }
  folder: string
  over: boolean
  terminal?: HiddenTerminal
  /** Which terminal counts: an earlier one's words and end don't. */
  round: number
  heard: string
  page?: Page
  refusedThere?: boolean
  cancels: (() => void)[]
}

export class ToolSignIn {
  readonly #o: SignInOptions
  /** The attempts under way, and those that ended a moment ago, the newest last. */
  #all: Attempt[] = []
  /** Starts still being looked into, by device. */
  readonly #starting = new Set<{ deviceId: string; dropped: boolean }>()
  #closed = false

  constructor(o: SignInOptions) {
    this.#o = o
  }

  async start(r: Pick<RequestOf<"toolserver.signin.start">, "agent" | "folder" | "name">, by: { deviceId: string }): Promise<SignInReply<"toolserver.signin.start">> {
    const no = (cause: "feature_off" | "folder_gone" | "gone" | "machine_cannot", says: string): SignInReply<"toolserver.signin.start"> => ({ refused: { cause, retry: "no", says } })
    const { agent } = r
    if (agent !== "codex" && agent !== "claude_code") return no("feature_off", SAYS.otherAgent)
    const name = clean(r.name).text
    if (!isCommandName(r.name)) return no("gone", SAYS.serverGone(name))
    const folder = r.folder ?? this.#o.home
    if (!isFolder(folder)) return no("folder_gone", SAYS.noSuchFolder)
    if (!this.#o.hidden || this.#closed) return no("machine_cannot", SAY.fromHere(agent, r.name))
    switch (this.#o.find(agent, r.name, r.folder).found) {
      case "address":
        break
      case "none":
        return no("gone", SAYS.serverGone(name))
      case "command":
        return no("machine_cannot", SAY.program(r.name))
      case "folder_not_trusted":
        return no("machine_cannot", SAY.untrusted(r.name))
      case "not_approved":
        return no("machine_cannot", SAY.notApproved(r.name))
      default:
        return { refused: { cause: "file_refused", retry: "no", says: SAYS.broken(agent === "codex" ? "toml" : "json"), file: { why: "in_words" } } }
    }
    const starting = { deviceId: by.deviceId, dropped: false }
    this.#starting.add(starting)
    let program: Attempt["program"] | undefined
    try {
      program = await this.#o.program(agent)
    } catch (e) {
      return no("machine_cannot", e instanceof NotReady ? e.says : SAY.notInstalled(agent))
    } finally {
      this.#starting.delete(starting)
    }
    if (!program) return no("machine_cannot", SAY.notInstalled(agent))
    if (starting.dropped) return { refused: { cause: "server_broke", retry: "no", says: SAY.dropped } }
    // One at a time for each MCP server: a new start cancels the earlier one.
    for (const other of this.#all.filter((x) => x.agent === agent && x.told.name === r.name)) this.#drop(other)
    const startedAt = this.#o.now()
    const a: Attempt = {
      told: { attemptId: `ts-${randomUUID()}`, agent, name: r.name, startedAt, endsAt: startedAt + TOOL_SIGN_IN_MS, step: { kind: "starting" } },
      agent, deviceId: by.deviceId, program, folder, over: false, round: 0, heard: "", cancels: [],
    }
    this.#all.push(a)
    this.#after(a, TOOL_SIGN_IN_MS, () => this.#fail(a, "timed_out"))
    this.#after(a, TOOL_PAGE_MS, () => {
      if (a.told.step.kind === "starting") this.#fail(a, "timed_out")
    })
    const reply = structuredClone(a.told)
    this.#step(a, a.told.step)
    void this.#open(a, true)
    return { ok: reply }
  }

  async finish(r: Pick<RequestOf<"toolserver.signin.finish">, "address" | "attemptId">): Promise<SignInReply<"toolserver.signin.finish">> {
    const a = this.#running(r.attemptId)
    if (!a) return { refused: { cause: "gone", retry: "no", says: SAY.over } }
    // Sent twice (the app's viewer and a paste, say): typed once.
    if (a.told.step.kind === "checking") return { ok: structuredClone(a.told) }
    if (!a.page || !a.terminal) return { refused: { cause: "invalid", retry: "no", says: SAY.notYet, field: "address" } }
    const answer = answerIn(r.address, a.page)
    if (!answer) {
      this.#fail(a, "wrong_address")
      return { ok: structuredClone(a.told) }
    }
    a.refusedThere = answer.refused
    this.#step(a, { kind: "checking" })
    this.#after(a, TOOL_CHECK_MS, () => this.#fail(a, "timed_out"))
    a.terminal.type(`${answer.address}\r`)
    return { ok: structuredClone(a.told) }
  }

  async cancel(r: Pick<RequestOf<"toolserver.signin.cancel">, "attemptId">): Promise<Reply<"toolserver.signin.cancel">> {
    const a = this.#running(r.attemptId)
    if (!a) return { ok: { done: true, already: true } }
    this.#fail(a, "cancelled")
    return { ok: { done: true, already: false } }
  }

  /** NS-18: a device that is removed takes its attempt with it. */
  deviceRemoved(deviceId: string): void {
    for (const s of this.#starting) if (s.deviceId === deviceId) s.dropped = true
    for (const a of this.#all.filter((x) => x.deviceId === deviceId)) this.#fail(a, "cancelled")
  }

  /** The server stops: the attempt's terminal goes, and nobody is told. */
  close(): void {
    this.#closed = true
    for (const s of this.#starting) s.dropped = true
    for (const a of this.#all.splice(0)) {
      if (!a.over) a.terminal?.end()
      a.over = true
      clear(a)
    }
  }

  #running(attemptId: string): Attempt | undefined {
    return this.#all.find((a) => a.told.attemptId === attemptId && !a.over)
  }

  /** An attempt a new one takes the place of: ended, and not shown any longer. */
  #drop(a: Attempt): void {
    this.#fail(a, "cancelled")
    clear(a)
    this.#all = this.#all.filter((x) => x !== a)
  }

  async #open(a: Attempt, noBrowser: boolean): Promise<void> {
    const round = ++a.round
    const counts = (): boolean => !a.over && a.round === round
    a.heard = ""
    a.terminal = undefined
    const args = [...(a.program.argsBefore ?? []), "mcp", "login", a.told.name, ...(noBrowser ? ["--no-browser"] : [])]
    try {
      const t = await this.#o.hidden!.open(
        { agent: a.agent, program: a.program.command, args, folder: a.folder, ...(a.program.env ? { env: a.program.env } : {}) },
        {
          text: (words) => {
            if (counts()) this.#hear(a, words)
          },
          ended: (e) => {
            if (counts()) this.#ended(a, e.exitCode, noBrowser)
          },
        },
      )
      // Over already, or another took its place while it was opening.
      if (!counts()) t.end()
      else a.terminal = t
    } catch {
      if (counts()) this.#fail(a, "other")
    }
  }

  #hear(a: Attempt, words: string): void {
    // Only the first page counts: another address never takes the place of the one shown.
    if (a.page) return
    a.heard = (a.heard + words).slice(-HEARD_MAX)
    const page = pageIn(a.heard)
    if (!page) return
    a.page = page
    a.heard = ""
    this.#step(a, { kind: "open_page", url: page.url, catchPrefix: page.catchPrefix })
  }

  #ended(a: Attempt, exitCode: number | undefined, noBrowser: boolean): void {
    a.terminal = undefined
    if (a.page) {
      if (a.refusedThere) this.#fail(a, "refused")
      else if (exitCode === 0) this.#done(a)
      else this.#fail(a, "other")
      return
    }
    // A program that doesn't know the option: asked once more without it.
    if (noBrowser && exitCode !== 0 && /(?:invalid|unexpected|unknown|unrecognized)[^\n]*--no-browser/i.test(plainText(a.heard))) void this.#open(a, false)
    else this.#fail(a, "other")
  }

  #done(a: Attempt): void {
    this.#over(a, { kind: "done", at: this.#o.now() })
    quietly(() => this.#o.signedIn?.(a.agent, a.told.name))
  }

  #fail(a: Attempt, why: FailedWhy): void {
    if (a.over) return
    this.#over(a, { kind: "failed", why, says: failedSays(why, a.agent, a.told.name) })
    if (why === "other") quietly(() => this.#o.failed?.(a.agent))
  }

  #over(a: Attempt, step: Step): void {
    a.over = true
    a.heard = ""
    a.page = undefined
    clear(a)
    a.terminal?.end()
    this.#after(a, TOOL_SIGN_IN_SHOWN_MS, () => {
      this.#all = this.#all.filter((x) => x !== a)
      // Another one is still to be seen: it is said again instead, since "none" would take it away.
      const other = this.#all.at(-1)
      quietly(() => this.#o.changed(other ? structuredClone(other.told) : null))
    })
    this.#step(a, step)
  }

  #step(a: Attempt, step: Step): void {
    a.told = { ...a.told, step }
    quietly(() => this.#o.changed(structuredClone(a.told)))
  }

  #after(a: Attempt, ms: number, fn: () => void): void {
    a.cancels.push(this.#o.timer.after(ms, fn))
  }
}

function clear(a: Attempt): void {
  for (const c of a.cancels.splice(0)) c()
}

interface Page {
  url: string
  catchPrefix: string
  state: string
}

/**
 * The page to sign in on, in what the command wrote: the first https address that sends the browser back to one listener on this computer with one
 * `state`, so that its answer can be told from any other. Only once something follows it: until then it may not all be there.
 */
export function pageIn(text: string): Page | undefined {
  for (const m of plainText(text).matchAll(/https:\/\/[\x21-\x7e]+(?=\s)/g)) {
    const url = m[0]
    const u = parsed(url)
    if (!u || url.length > ADDRESS_MAX || u.username || u.password) continue
    const states = u.searchParams.getAll("state")
    const backs = u.searchParams.getAll("redirect_uri")
    if (states.length !== 1 || !states[0] || backs.length !== 1) continue
    const back = parsed(backs[0]!)
    if (!back || back.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(back.hostname) || !back.port) continue
    if (back.username || back.password || back.search || back.hash || /[?#]/.test(backs[0]!)) continue
    const catchPrefix = back.origin + back.pathname
    if (catchPrefix.length > CATCH_PREFIX_MAX) continue
    return { url, catchPrefix, state: states[0] }
  }
  return undefined
}

/** NS-25: the address given back, as it may be typed; undefined when it isn't this attempt's own answer. */
function answerIn(address: string, page: Page): { address: string; refused: boolean } | undefined {
  // Plain characters only: nothing in it can be a key, a second line or something that isn't seen.
  if (address.length > ADDRESS_MAX || !/^[\x21-\x7e]+$/.test(address) || !address.startsWith(`${page.catchPrefix}?`)) return undefined
  const u = parsed(address)
  if (!u || u.username || u.password || u.origin + u.pathname !== page.catchPrefix) return undefined
  const one = (k: string): string | undefined => (u.searchParams.getAll(k).length === 1 ? u.searchParams.get(k)! : undefined)
  if (one("state") !== page.state || (!one("code") && !one("error"))) return undefined
  return { address: address.split("#")[0]!, refused: one("error") === "access_denied" }
}

/** Without what only draws: links under the text, titles, colours, the cursor. */
function plainText(text: string): string {
  return text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/g, "")
}

function parsed(address: string): URL | undefined {
  return URL.parse(address) ?? undefined
}

const COMMAND: Record<AgentName, string> = { claude_code: "claude", codex: "codex" }
const loginOf = (agent: AgentName, name: string): string => `run \`${COMMAND[agent]} mcp login ${name}\` at the computer`

const SAY = {
  dropped: "That sign-in was cancelled before it began.",
  fromHere: (agent: AgentName, name: string) => `${nameOf(agent)} can't sign in to an MCP server from here; ${loginOf(agent, name)}.`,
  notApproved: (name: string) => `${name} comes with this project and isn't approved here yet. Approve it first.`,
  notInstalled: (agent: AgentName) => `There is no ${nameOf(agent)} on this computer.`,
  notYet: "The page to sign in on isn't open yet.",
  over: "That attempt is over. Begin again.",
  program: (name: string) => `${name} is a program on this computer, so there is nothing to sign in to.`,
  untrusted: (name: string) => `Codex doesn't trust this folder, so it doesn't use its ${name}. Trust the folder in Codex first.`,
} as const

function failedSays(why: FailedWhy, agent: AgentName, name: string): string {
  switch (why) {
    case "refused":
      return `${name} was told no on its page, so nothing was signed in.`
    case "wrong_address":
      return "This address belongs to another attempt. Copy the one the page ended on."
    case "timed_out":
      return `Signing in to ${name} took too long. Begin again, or ${loginOf(agent, name)}.`
    case "cancelled":
      return `Signing in to ${name} was cancelled.`
    default:
      return `${nameOf(agent)} didn't sign in to ${name}. Begin again, or ${loginOf(agent, name)}.`
  }
}

function isCommandName(name: string): boolean {
  try {
    return commandName(name) === name
  } catch {
    return false
  }
}

function isFolder(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory()
  } catch {
    return false
  }
}
