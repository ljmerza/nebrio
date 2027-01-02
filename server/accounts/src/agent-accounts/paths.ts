/**
 * The one function that gives out paths in an agent's configuration folder (DESIGN §10.5, SAFETY TS-15, TS-86). A closed list:
 * the conversations, the settings, the standing instructions, the skills (with helpers, commands and output styles), and for Claude
 * Code `.claude.json`, for MCP servers, approvals and its question about a key only, its two lists of plugins, and what the watcher reads of what runs. What the agents document for their sign-ins is refused by name before the
 * list is looked at, and so is the isolated sessions' box. Nothing here opens anything.
 */
import fs from "node:fs/promises"
import path from "node:path"
import { BOX_VOLUME_STEMS } from "../../../storage/src/index.ts"
import type { AgentName } from "../ports.ts"

export type { AgentName }

export class NotOurs extends Error {
  readonly why: "box" | "not_listed" | "sign_in"
  constructor(why: "box" | "not_listed" | "sign_in") {
    // Never the path: this may reach a log.
    super(`not a path the server opens (${why})`)
    this.why = why
  }
}

/** The names the agents document for their sign-ins, and whatever is written beside them for a moment (`.tmp`, `.lock`, `.bak`). */
const SIGN_INS = [".credentials", "auth.json"]

/** `file`: that one file, also one alone in a folder that isn't listed. `tree`: the folder and what is in it. */
const LISTED: Record<AgentName, Record<string, "file" | "tree">> = {
  claude_code: {
    agents: "tree", "CLAUDE.md": "file", commands: "tree", "output-styles": "tree", projects: "tree", "settings.json": "file", skills: "tree",
    // DESIGN §10.27: which plugins and markets a person has, and the watcher's (which session runs, its jobs, its pull requests).
    "gh-pr-status-cache.json": "file", jobs: "tree", "plugins/installed_plugins.json": "file", "plugins/known_marketplaces.json": "file", sessions: "tree",
  },
  codex: { "AGENTS.md": "file", archived_sessions: "tree", "config.toml": "file", prompts: "tree", sessions: "tree", skills: "tree" },
}
const CLAUDE_JSON = ".claude.json"

/** What sharing puts into a new folder: the parts of the list that aren't conversations. */
export const SHARED_NAMES: Record<AgentName, ReadonlySet<string>> = {
  claude_code: new Set([CLAUDE_JSON, "agents", "CLAUDE.md", "commands", "output-styles", "settings.json", "skills"]),
  codex: new Set(["AGENTS.md", "config.toml", "prompts", "skills"]),
}

/** Where the conversations of an agent are, in its folder. */
export const CONVERSATION_FOLDERS: Record<AgentName, readonly string[]> = { claude_code: ["projects"], codex: ["archived_sessions", "sessions"] }

/** Refuses a sign-in's name or a box's, wherever in the path it stands and however it is written (a Mac doesn't tell case apart). */
function refuseByName(parts: string[]): void {
  for (const p of parts) {
    const name = p.normalize("NFKC").toLowerCase()
    if (SIGN_INS.some((s) => name.startsWith(s))) throw new NotOurs("sign_in")
    if (Object.values(BOX_VOLUME_STEMS).some((v) => name.startsWith(v))) throw new NotOurs("box")
  }
}

/**
 * The path of `rel` in the agent's folder `dir`. Throws `NotOurs` for anything not on the list. `for` is needed for `.claude.json`
 * and for nothing else; whose account it is named there for is never read.
 */
export function agentPath(agent: AgentName, dir: string, rel: string, o: { for?: "approvals" | "key_question" | "tool_servers" } = {}): string {
  const parts = rel.split(/[/\\]/)
  refuseByName([...dir.split(/[/\\]/), ...parts])
  if (rel.includes("\0") || !path.isAbsolute(dir) || parts.some((p) => p === "" || p === "." || p === "..")) throw new NotOurs("not_listed")
  const top = parts[0]!
  if (agent === "claude_code" && top === CLAUDE_JSON && parts.length === 1 && o.for !== undefined) return path.join(dir, top)
  const is = (name: string, kind: "file" | "tree"): boolean => Object.hasOwn(LISTED[agent], name) && LISTED[agent][name] === kind
  if (!is(top, "tree") && !is(parts.join("/"), "file")) throw new NotOurs("not_listed")
  return path.join(dir, ...parts)
}

/** As many links as Linux itself follows. */
const LINKS_MAX = 40

/** Follows `start` step by step, and refuses as soon as one step has a name that is refused, whatever it leads to in the end. */
async function eachStep(start: string): Promise<string> {
  const failed = (code: string): Error => Object.assign(new Error(`not a path (${code})`), { code })
  let at = path.parse(start).root
  let left = start.slice(at.length).split(path.sep)
  let links = 0
  while (left.length > 0) {
    const [name, ...rest] = left as [string, ...string[]]
    left = rest
    if (name === "" || name === ".") continue
    if (name === "..") {
      at = path.dirname(at)
      continue
    }
    refuseByName([name])
    const next = path.join(at, name)
    const st = await fs.lstat(next)
    if (st.isSymbolicLink()) {
      if (++links > LINKS_MAX) throw failed("ELOOP")
      const to = await fs.readlink(next)
      const root = path.parse(to).root
      if (root) at = path.resolve(root)
      left = [...to.slice(root.length).split(path.sep), ...left]
    } else if (left.some((p) => p !== "") && !st.isDirectory()) throw failed("ENOTDIR")
    else at = next
  }
  return at
}

/**
 * The same for something about to be opened: where a link leads is looked at too, since skills are links by rights (DESIGN §10.5) and
 * one could be made to lead to a sign-in. Every step counts, not only the end (TS-15): a sign-in's name between two harmless ones is still
 * one. Gives the real path, to be opened as it is. A path that isn't there throws as `realpath` does.
 */
export async function realAgentPath(agent: AgentName, dir: string, rel: string, o: { for?: "approvals" | "key_question" | "tool_servers" } = {}): Promise<string> {
  const real = await fs.realpath(await eachStep(agentPath(agent, dir, rel, o)))
  refuseByName(real.split(path.sep))
  return real
}

/** Reads one of the listed files as text; undefined when it isn't there, can't be read, or leads where nothing is opened. */
export async function readAgentText(agent: AgentName, dir: string, rel: string): Promise<string | undefined> {
  try {
    return await fs.readFile(await realAgentPath(agent, dir, rel), "utf8")
  } catch {
    return undefined
  }
}

/** Somebody's settings have some 10 KB; a hundred times that is no file a person wrote, and reading it would hold up a start. */
const SETTINGS_MAX = 1024 * 1024

/**
 * A settings file of an agent, wherever it lies (a folder's own too), for the last look before a start. `unread`: something is
 * there that isn't opened: a link that passes a sign-in or a box, a pipe, a huge file. `none`: nothing the agent could read either.
 */
export async function readSettingsFile(file: string): Promise<{ kind: "text"; text: string } | { kind: "none" | "unread" }> {
  try {
    const real = await fs.realpath(await eachStep(path.resolve(file)))
    refuseByName(real.split(path.sep))
    const st = await fs.stat(real)
    if (!st.isFile() || st.size > SETTINGS_MAX) return { kind: "unread" }
    return { kind: "text", text: await fs.readFile(real, "utf8") }
  } catch (e) {
    return { kind: ["EACCES", "ELOOP", "ENOENT", "ENOTDIR", "EPERM"].includes((e as NodeJS.ErrnoException).code ?? "") ? "none" : "unread" }
  }
}

/** Whether both names lead to one file that is there. Nothing is opened. */
export async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = [await fs.stat(a), await fs.stat(b)]
    return x.dev === y.dev && x.ino === y.ino
  } catch {
    return false
  }
}

/** The top of the repository `folder` lies in; undefined outside one. */
export async function topOfRepository(folder: string): Promise<string | undefined> {
  for (let d = path.resolve(folder); ; d = path.dirname(d)) {
    if (await fs.lstat(path.join(d, ".git")).then(() => true, () => false)) return d
    if (d === path.dirname(d)) return undefined
  }
}

/**
 * How many conversations lie in the folder. Only names are looked at. `most`: fifty a day for five years have some 100,000; with more than that
 * somebody would wait long for the one sentence that says how many.
 */
export async function countConversations(agent: AgentName, dir: string, most = 100_000): Promise<number> {
  let n = 0
  const walk = async (rel: string, depth: number): Promise<void> => {
    let list
    try {
      list = await fs.readdir(agentPath(agent, dir, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of list) {
      if (n >= most) return
      // Claude Code: `projects/<folder>/<id>.jsonl`, helpers' own files lie deeper. Codex: three levels of date folders.
      const own = agent === "claude_code" ? depth === 1 : true
      if (e.isFile() && own && e.name.endsWith(".jsonl")) n++
      else if (e.isDirectory() && depth < (agent === "claude_code" ? 1 : 4)) {
        await walk(`${rel}/${e.name}`, depth + 1).catch(() => undefined)
      }
    }
  }
  for (const top of CONVERSATION_FOLDERS[agent]) await walk(top, 0)
  return n
}
