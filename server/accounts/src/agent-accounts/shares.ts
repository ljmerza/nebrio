/**
 * What an added account shares of the person's own setup (DESIGN §10.5 "What is shared", TS-87), so that no file has two writers and nothing that
 * opens a door comes along:
 *
 * - Instructions follow: Claude Code's new folder has a line that brings the usual file in, Codex's a link to it.
 * - Skills, helpers, commands and output styles follow: a link for each entry, made and taken away here alone as entries come and go. An entry
 *   that is the folder's own is left.
 * - MCP servers and settings are copied once, before the agent has run there, and are that folder's own from then on. Of an MCP server only what
 *   starts or reaches it, of the settings only keys known to be harmless, each with a value of its kind; what was left out is named, never its value.
 *
 * All of it is put in before the account's entry is written. Every path comes from `paths.ts`. This is the one place that copies or links any of it
 * (the owner's decision); the hooks and the "never" rules, which aren't a choice, are `upkeep`'s.
 */
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fromHome, isOneLine, type SharedPart } from "../../../codec/src/index.ts"
import type { AgentName, TomlReader } from "../ports.ts"
import { masked } from "../util.ts"
import { agentPath, realAgentPath } from "./paths.ts"

type Kind = (v: unknown) => boolean
const count: Kind = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0
const flag: Kind = (v) => typeof v === "boolean"
/** The name of a model, a theme, a level: one short line, neither an address nor anything like a key. */
const word: Kind = (v) => typeof v === "string" && v.length <= LEFT_OUT_LONGEST && isOneLine(v) && !v.includes("://") && !mayHoldKey(v)

/**
 * Settings that change how an agent looks or which model it takes, and nothing about what it may do, run, reach or spend, each with the kind of value
 * it has. None names an address, a key, a helper program or a hook. By the alphabet.
 * Claude Code's: its settings page (code.claude.com/docs/en/settings); Codex's:
 * from the schema of 0.164.0. Both as of 2026-12-24.
 */
export const HARMLESS_SETTINGS: Record<AgentName, Readonly<Record<string, Kind>>> = {
  claude_code: { cleanupPeriodDays: count, effortLevel: word, model: word, prefersReducedMotion: flag, spinnerTipsEnabled: flag, theme: word, verbose: flag },
  codex: { check_for_update_on_startup: flag, hide_agent_reasoning: flag, model: word, model_reasoning_effort: word, model_reasoning_summary: word },
}

/** What of an MCP server's definition is taken: which program with which words, or where it answers. By the alphabet. */
const SERVER_FIELDS: Record<AgentName, readonly string[]> = { claude_code: ["args", "command", "type", "url"], codex: ["args", "command", "url"] }
/**
 * What may be missing in the copy: whatever holds a key or a sign-in, and how long to wait. A definition with anything else isn't taken at all: it could
 * be what switches the server off or holds some of its tools back, and without it the copy would be allowed more than the person allows. By the alphabet.
 */
const SERVER_WITHOUT: Record<AgentName, readonly string[]> = {
  claude_code: ["env", "headers", "headersHelper", "oauth", "timeout"],
  codex: ["bearer_token", "bearer_token_env_var", "env", "env_http_headers", "env_vars", "headers", "http_headers", "oauth", "oauth_resource", "scopes", "startup_timeout_ms", "startup_timeout_sec", "tool_timeout_sec"],
}
/** A name both agents take for an MCP server (recorded), short enough to be read. */
const SERVER_NAME = /^[A-Za-z0-9_-]{1,100}$/

const INSTRUCTIONS: Record<AgentName, string> = { claude_code: "CLAUDE.md", codex: "AGENTS.md" }
/** The folders whose entries are linked one by one. By the alphabet. */
const LINKED: Record<AgentName, readonly string[]> = { claude_code: ["agents", "commands", "output-styles", "skills"], codex: ["prompts", "skills"] }

/** What the contract carries of names that were left out. */
const LEFT_OUT_MOST = 100
const LEFT_OUT_LONGEST = 200

const PRIVATE = 0o600
/** A word before a value that is a key, in a program's words. */
const KEY_WORD = /(?:api[-_]?key|auth|bearer|cookie|credential|header|passw|private[-_]?key|pwd|secret|signature|token)/i
/** `-H`, `--key`, `--pat`, or a name with one of these set to something. */
const KEY_OPTION = /(?:^|\s)(?:-H\b|--?(?:key|pass|pat|sig|user)\b)|(?:^|[_\-\s])(?:key|pat|sig)\s*[=:]/i
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i
/** Whose sign-in is in an address, or anything handed over after its `?` or `#`. */
const TOLD_IN_ADDRESS = /:\/\/(?:[^/\s]*@|\S*[?#])/

/** One part, as it is kept and said ever after. */
export type Share = { part: SharedPart; how: "copied_once" | "follows"; leftOut?: string[] }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const isPlain = (v: unknown): v is string | number | boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean"
/** Nothing in it looks like a key or a sign-in to the mask everything else goes through. */
const clean = (v: unknown): boolean => {
  const text = typeof v === "string" ? v : JSON.stringify(v)
  return masked(text) === text
}
/** Careful on purpose: an MCP server left out is named and can be set up by hand, a key that came along can't be called back. */
export const mayHoldKey = (v: string): boolean =>
  !clean(v) || [KEY_WORD, KEY_OPTION, UUID, TOLD_IN_ADDRESS].some((re) => re.test(v)) ||
  // Letters and digits thoroughly mixed over a long stretch: nobody writes that, a key looks so.
  v.split(/[^A-Za-z0-9_+]/).some((p) => p.length >= 20 && /\d/.test(p) && /[A-Za-z]/.test(p))
const missing = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")

/** The usual setup is there and can't be read whole: nothing is guessed of it. */
export class SetupUnread extends Error {}

export interface SharesOptions {
  toml: TomlReader
  /** The person's own folder, to write a path as Claude Code's documentation does. */
  home?: string
}

export class Shares {
  readonly #toml: TomlReader
  readonly #home: string
  /** One thing at a time in the folders: what brings the links in step can't put back what a removal just took away. */
  #lane: Promise<unknown> = Promise.resolve()

  constructor(o: SharesOptions) {
    this.#toml = o.toml
    this.#home = o.home ?? os.homedir()
  }

  /** Puts the chosen parts into a new folder in which no agent has run. Throws when a part can't be read or written; the folder is then the caller's to delete. */
  putIn(o: { agent: AgentName; usual: string; folder: string; parts: readonly SharedPart[] }): Promise<Share[]> {
    return this.#next(() => this.#putIn(o))
  }
  async #putIn(o: { agent: AgentName; usual: string; folder: string; parts: readonly SharedPart[] }): Promise<Share[]> {
    const { agent, usual, folder } = o
    const out: Share[] = []
    const follows = o.parts.filter((p) => p === "instructions" || p === "skills")
    for (const part of follows) out.push({ part, how: "follows" })
    if (agent === "claude_code" && follows.includes("instructions")) await write(agentPath(agent, folder, "CLAUDE.md"), `@${this.#asWritten(agentPath(agent, usual, "CLAUDE.md"))}\n`)
    await this.#inStep({ agent, usual, folder, parts: follows })
    if (agent === "claude_code") {
      if (o.parts.includes("tool_servers")) {
        const { servers, leftOut } = serversOf(agent, (await readObject(usual, ".claude.json")).mcpServers)
        if (Object.keys(servers).length > 0) await write(agentPath(agent, folder, ".claude.json", { for: "tool_servers" }), `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`)
        out.push(copied("tool_servers", leftOut))
      }
      if (o.parts.includes("settings")) {
        const { settings, leftOut } = harmless(agent, await readObject(usual, "settings.json"))
        if (Object.keys(settings).length > 0) await write(agentPath(agent, folder, "settings.json"), `${JSON.stringify(settings, null, 2)}\n`)
        out.push(copied("settings", leftOut))
      }
      return out
    }
    // Codex keeps both in one file.
    if (!o.parts.includes("tool_servers") && !o.parts.includes("settings")) return out
    const text = await textOf(agent, usual, "config.toml")
    let all: Obj
    try {
      all = text === undefined ? {} : this.#toml.read(text)
    } catch {
      throw new SetupUnread("config.toml")
    }
    const { mcp_servers, ...rest } = all
    const servers = o.parts.includes("tool_servers") ? serversOf(agent, mcp_servers) : undefined
    const settings = o.parts.includes("settings") ? harmless(agent, rest) : undefined
    const made = toml(settings?.settings ?? {}, servers?.servers ?? {})
    if (made) await write(agentPath(agent, folder, "config.toml"), made)
    if (servers) out.push(copied("tool_servers", servers.leftOut))
    if (settings) out.push(copied("settings", settings.leftOut))
    return out
  }

  /** Brings the links in step with the usual folder: one for each entry there, none for what has gone. What isn't a link of ours is never touched. `still`: whether it is wanted yet. */
  inStep(o: { agent: AgentName; usual: string; folder: string; parts: readonly SharedPart[]; still?: () => boolean }): Promise<void> {
    // Asked when its turn has come: the account may have been removed meanwhile.
    return this.#next(async () => (o.still && !o.still() ? undefined : this.#inStep(o)))
  }
  async #inStep(o: { agent: AgentName; usual: string; folder: string; parts: readonly SharedPart[] }): Promise<void> {
    const { agent, usual, folder } = o
    if (o.parts.includes("instructions") && agent === "codex") {
      const file = INSTRUCTIONS.codex
      const there = await fs.lstat(agentPath(agent, usual, file)).then(() => true, () => false)
      if (there) await this.#link(agent, usual, folder, file)
      else await unlinkOurs(agentPath(agent, folder, file), agentPath(agent, usual, file))
    }
    if (!o.parts.includes("skills")) return
    for (const top of LINKED[agent]) {
      const from = agentPath(agent, usual, top)
      // What an agent keeps there for itself begins with a dot (Codex's `.system`).
      const entries = (await names(from)).filter((n) => !n.startsWith("."))
      const into = agentPath(agent, folder, top)
      // A link in the folder's place is somebody else's, and so is what it leads to.
      if (!(await isOurs(into))) continue
      for (const n of await names(into)) if (!entries.includes(n)) await unlinkOurs(path.join(into, n), path.join(from, n))
      if (entries.length === 0) continue
      await fs.mkdir(into, { recursive: true, mode: 0o700 })
      for (const n of entries) await this.#link(agent, usual, folder, `${top}/${n}`)
    }
  }

  /** The account was removed: the links go, the folder stays for its conversations. */
  takeLinksAway(o: { agent: AgentName; usual: string; folder: string }): Promise<void> {
    return this.#next(() => this.#takeLinksAway(o))
  }
  async #takeLinksAway(o: { agent: AgentName; usual: string; folder: string }): Promise<void> {
    const { agent, usual, folder } = o
    if (agent === "codex") await unlinkOurs(agentPath(agent, folder, INSTRUCTIONS.codex), agentPath(agent, usual, INSTRUCTIONS.codex))
    for (const top of LINKED[agent]) {
      const into = agentPath(agent, folder, top)
      if (await isOurs(into)) for (const n of await names(into)) await unlinkOurs(path.join(into, n), path.join(agentPath(agent, usual, top), n))
    }
  }

  async #link(agent: AgentName, usual: string, folder: string, rel: string): Promise<void> {
    const at = agentPath(agent, folder, rel)
    try {
      // One that leads to a sign-in isn't made (TS-15), nor one that leads nowhere.
      await realAgentPath(agent, usual, rel)
    } catch {
      return
    }
    await fs.symlink(agentPath(agent, usual, rel), at).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e
    })
  }

  #asWritten(file: string): string {
    return fromHome(this.#home).read(file).replaceAll(" ", "\\ ")
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#lane.then(work)
    this.#lane = done.catch(() => {})
    return done
  }
}

/** The names of what was left out, as they may be shown: each once, one that hides something or is itself like a value only as such, the last telling how many more there are. */
function copied(part: SharedPart, leftOut: string[]): Share {
  const names = [...new Set(leftOut.map((n) => (n.length <= LEFT_OUT_LONGEST && isOneLine(n) && !n.includes("=") && clean(n) ? n : "something with an odd name")))]
  const said = names.length <= LEFT_OUT_MOST ? names : [...names.slice(0, LEFT_OUT_MOST - 1), `${names.length - LEFT_OUT_MOST + 1} more`]
  return { part, how: "copied_once", ...(said.length > 0 ? { leftOut: said } : {}) }
}

/** Never over something that is there: the folder is new. */
const write = (file: string, text: string): Promise<void> => fs.writeFile(file, text, { mode: PRIVATE, flag: "wx" })

const names = (dir: string): Promise<string[]> => fs.readdir(dir).then((l) => l.sort(), () => [])

/** Nothing there yet, or a real folder. */
const isOurs = (dir: string): Promise<boolean> => fs.lstat(dir).then((s) => s.isDirectory(), missing)

/** Takes a link away that leads where ours does; anything else stays. */
async function unlinkOurs(at: string, to: string): Promise<void> {
  if ((await fs.readlink(at).catch(() => undefined)) === to) await fs.unlink(at)
}

/** Claude Code's `.claude.json` lies beside the usual folder, not in it. */
async function textOf(agent: AgentName, usual: string, rel: string): Promise<string | undefined> {
  try {
    const real = rel === ".claude.json" ? await realAgentPath(agent, path.dirname(usual), rel, { for: "tool_servers" }) : await realAgentPath(agent, usual, rel)
    return await fs.readFile(real, "utf8")
  } catch (e) {
    if (missing(e)) return undefined
    throw new SetupUnread(rel)
  }
}

async function readObject(usual: string, rel: ".claude.json" | "settings.json"): Promise<Obj> {
  const text = await textOf("claude_code", usual, rel)
  if (text === undefined || text.trim() === "") return {}
  try {
    const v: unknown = JSON.parse(text)
    if (isObj(v)) return v
  } catch {
    /* told below */
  }
  throw new SetupUnread(rel)
}

function harmless(agent: AgentName, all: Obj): { settings: Record<string, string | number | boolean>; leftOut: string[] } {
  const settings: Record<string, string | number | boolean> = {}
  const leftOut: string[] = []
  for (const [k, v] of Object.entries(all).sort(byName)) {
    // It only says where the file's own description is.
    if (k === "$schema") continue
    if (Object.hasOwn(HARMLESS_SETTINGS[agent], k) && HARMLESS_SETTINGS[agent][k]!(v) && isPlain(v)) settings[k] = v
    else leftOut.push(k)
  }
  return { settings, leftOut }
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0)

/** The definitions without what may carry a key. One that isn't understood whole, or whose words or address may hold a key, is left out; each that isn't taken as it stood is named. */
function serversOf(agent: AgentName, all: unknown): { servers: Record<string, Obj>; leftOut: string[] } {
  const servers: Record<string, Obj> = {}
  const leftOut: string[] = []
  for (const [name, def] of Object.entries(isObj(all) ? all : {}).sort(byName)) {
    const d = isObj(def) ? def : {}
    const taken = Object.fromEntries(SERVER_FIELDS[agent].filter((f) => d[f] !== undefined).map((f) => [f, d[f]]))
    const without = Object.keys(d).filter((f) => !(f in taken))
    const good = SERVER_NAME.test(name) && without.every((f) => SERVER_WITHOUT[agent].includes(f)) && carriesNoKey(taken)
    // Of one that answers at an address the sign-in stays behind, if there is one: it is made anew.
    if (!good || without.length > 0 || taken.url !== undefined) leftOut.push(name)
    if (good) servers[name] = taken
  }
  return { servers, leftOut }
}

function carriesNoKey(d: Obj): boolean {
  if (typeof d.command !== "string" && typeof d.url !== "string") return false
  if (d.command !== undefined && (typeof d.command !== "string" || mayHoldKey(d.command))) return false
  if (d.type !== undefined && typeof d.type !== "string") return false
  // Each word, and all of them in a row: a key's name may stand in one and its value in the next.
  if (d.args !== undefined && !(Array.isArray(d.args) && d.args.every((a) => typeof a === "string" && !mayHoldKey(a)) && !mayHoldKey(d.args.join(" ")))) return false
  if (d.url === undefined) return true
  return typeof d.url === "string" && URL.canParse(d.url) && !mayHoldKey(d.url)
}

/** Only what is written above: plain values, and tables of MCP servers. JSON's strings and lists of strings are TOML's too. */
function toml(settings: Record<string, string | number | boolean>, servers: Record<string, Obj>): string {
  const text = (v: unknown): string => JSON.stringify(v).replaceAll("\x7f", "\\u007f")
  const lines = Object.entries(settings).map(([k, v]) => `${k} = ${text(v)}`)
  for (const [name, d] of Object.entries(servers)) lines.push(...(lines.length > 0 ? [""] : []), `[mcp_servers.${text(name)}]`, ...Object.entries(d).map(([k, v]) => `${k} = ${text(v)}`))
  return lines.length > 0 ? `${lines.join("\n")}\n` : ""
}
