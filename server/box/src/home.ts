/**
 * What an isolated session's Claude Code gets of the person's own (SAFETY VS-11, VS-15), made fresh for each start in the run's folder. Its own
 * folder inside is a volume of the session's (session-volumes.ts); mounted over it, read-only, is a copy of `CLAUDE.md`, `keybindings.json`
 * and the person's skills, commands, helpers, output styles and rules (regular files only, a size budget, links left out). Beside it:
 * - `first`: what is written once into a new folder of the agent's (image/setup.py): the person's settings without `env`, without every
 *   helper that makes or carries a credential, the status line, their hooks and their approvals of MCP servers; and the marks of what they
 *   answered to the agent's own first questions.
 * - `top.json`, the file it is started with (managed.ts): the server's hooks, pointed at the container's own way out, and every "never" rule.
 * - `tools.json`: the MCP servers, only what the person configured (their own and this folder's) and, of the project's `.mcp.json`, only the
 *   ones they approved.
 * Nothing else of `~/.claude`, and never `~/.claude.json` itself or a sign-in file, enters.
 */
import fs from "node:fs"
import path from "node:path"
import type { SealedLess } from "../../codec/src/index.ts"
import { isObj, readJsonSmall, readSmall, type Json } from "./util.ts"
import { marksOf } from "./first-questions.ts"
import { type Goes } from "./leads-away.ts"
import { sameInside, startSettings } from "./managed.ts"
import { type OrgFile } from "./org-rules.ts"
import { STORES } from "./stores.ts"

export const ALLOW_FILES = ["CLAUDE.md", "keybindings.json"] as const
export const ALLOW_DIRS = ["skills", "agents", "commands", "output-styles", "rules"] as const
/** The person's own in a project, which a clean start leaves out as well (DESIGN §10.13). */
export const OWN_IN_PROJECT = ["CLAUDE.local.md", ".claude/settings.local.json"] as const
/** Settings that run a helper to make a credential, carry one, or run a program of the owner's. */
const DROP_KEYS = [
  "env", "hooks", "apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "otelHeadersHelper", "statusLine", "fileSuggestion",
  "disableAllHooks", "allowedHttpHookUrls", "httpHookAllowedEnvVars", "enableAllProjectMcpServers", "enabledMcpjsonServers",
  "disabledMcpjsonServers", "forceLoginMethod", "forceLoginOrgUUID",
]
/** A person's skills and rules are kilobytes; with pictures in them some megabytes. */
const BUDGET = 16 * 1024 * 1024

/** The port the container's own way to the server listens on, on its own loopback. */
export const FWD_PORT = 63270

/**
 * Where Claude Code inside tells what it does: the container's forwarder. That it is this run's own agent it shows in a header, as outside: an
 * address is written into logs, errors and lists of what is allowed, and a secret has no place in those.
 */
export const HOOK_PLACE = "/from-inside"
export const INNER_HOOK_URL = `http://127.0.0.1:${FWD_PORT}${HOOK_PLACE}`
export const hookWord = (secret: string): string => `Bearer ${secret}`
export const innerHook = (secret: string): Json => ({ type: "http", url: INNER_HOOK_URL, headers: { Authorization: hookWord(secret) } })

/** The person's settings made fit for an isolated session (see the file's comment). */
export function settingsInside(owner: Json, mcp: McpPick): Json {
  const out: Json = JSON.parse(JSON.stringify(owner))
  for (const k of DROP_KEYS) delete out[k]
  out.hooks = {}
  // In any settings file it takes away the mode that never asks.
  if (isObj(out.permissions)) delete out.permissions.disableBypassPermissionsMode
  // The person answers these for isolated sessions by themselves: what they said of their own agent outside doesn't count.
  delete out.skipDangerousModePermissionPrompt
  delete out.theme
  // Tips are of no use where nobody reads along.
  out.spinnerTipsEnabled = false
  return { ...out, ...serversSettled(mcp) }
}

/** The server's own hooks as they are given inside: the same events, posted to the container's way out. */
export function hooksInside(own: Record<string, unknown> | null, secret: string): Json {
  const hooks: Json = {}
  for (const [event, groups] of Object.entries(own && isObj(own.hooks) ? own.hooks : {})) {
    // The permission hook is managed.ts's.
    if (!Array.isArray(groups) || !/^[A-Za-z]{1,40}$/.test(event) || event === "PermissionRequest") continue
    const kept: Json[] = []
    for (const g of groups) {
      if (!isObj(g) || !Array.isArray(g.hooks)) continue
      const hs = g.hooks.filter((h): h is Json => isObj(h) && h.type === "http").map((h) => ({ ...innerHook(secret), ...(typeof h.timeout === "number" ? { timeout: h.timeout } : {}) }))
      if (hs.length > 0) kept.push({ ...(typeof g.matcher === "string" ? { matcher: g.matcher } : {}), hooks: hs })
    }
    if (kept.length > 0) hooks[event] = kept
  }
  return hooks
}

/** A project can't turn every MCP server on by itself. */
const serversSettled = (mcp: McpPick): Json => ({ enableAllProjectMcpServers: false, enabledMcpjsonServers: mcp.enabled, disabledMcpjsonServers: mcp.disabled })

export interface McpPick {
  /** The owner's own servers (`mcpServers` of `~/.claude.json`). */
  user: Json
  /** This folder's local servers (`projects[folder].mcpServers`). */
  local: Json
  /** The project's `.mcp.json` servers the owner approved. */
  enabled: string[]
  /** The project's `.mcp.json` servers the owner didn't approve: never started (VS-11). */
  disabled: string[]
}

/** The MCP servers an isolated session in `folder` may start (VS-11). */
export function pickMcp(o: { claudeJson: string; userSettings: Json; folder: string; approvedFor?: string }): McpPick {
  const c = readJsonSmall(o.claudeJson, PROJECTS_MAX) ?? {}
  const user = isObj(c.mcpServers) ? c.mcpServers : {}
  const projects = isObj(c.projects) ? c.projects : {}
  const mine = projects[o.approvedFor ?? o.folder]
  const p = isObj(mine) ? mine : {}
  const local = isObj(p.mcpServers) ? p.mcpServers : {}
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
  const project = readJsonSmall(path.join(o.folder, ".mcp.json"), FILE_MAX)
  const offered = project && isObj(project.mcpServers) ? Object.keys(project.mcpServers) : []
  const yes = new Set([...names(p.enabledMcpjsonServers), ...names(o.userSettings.enabledMcpjsonServers)])
  const no = new Set([...names(p.disabledMcpjsonServers), ...names(o.userSettings.disabledMcpjsonServers)])
  const enabled = offered.filter((n) => yes.has(n) && !no.has(n))
  const disabled = offered.filter((n) => !enabled.includes(n))
  return { user, local, enabled, disabled }
}

export interface HomeOptions {
  /** The run's folder for it (made here; must not exist). */
  dir: string
  claudeDir: string
  claudeJson: string
  folder: string
  /** `folder` is a copy, and this the real one: what the person approved is kept under it. */
  approvedFor?: string
  secret: string
  /** The settings an ordinary session gets from this server, with its hooks. */
  own: Record<string, unknown> | null
  /** The person's home here, Claude Code's folder inside, and an organisation's rules on this computer (org-rules.ts). */
  home: string
  claudeDirInside: string
  org: readonly OrgFile[]
  /** What it may not use, besides what the settings read here say: the person's own rules and tools of the agent's. Nothing rests on it: the door refuses. */
  never: readonly string[]
  /** What is left out of the person's own (a clean start), and which of the connected tools it gets; none is left out where nothing is said. */
  less?: Pick<SealedLess, "clean" | "tools">
  /** The look the person chose at the agent's own first questions. Left out: this version asks questions nobody here knows, and nothing is written for them. */
  look?: string
  /** What stands in an API key's place inside, so that the agent doesn't ask whether to use it. */
  word?: string
  /** Where its agent goes, by which way and with what word (leads-away.ts). */
  goes: Goes
  /** It has a browser of its own: whose pictures go into `folder`, and its home inside. */
  browser?: { folder: string; homeInside: string }
}

export interface PreparedHome {
  /** Of what lies in it, each is mounted over the session's own folder, read-only (`putOver`). */
  claude: string
  handedFile: string
  topFile: string
  toolsFile: string
  /** The project's MCP servers it goes on without, as nobody approved them. */
  unapproved: string[]
  /** An empty file, and the files in the folder it is to be mounted over. */
  emptied: [from: string, to: string][]
}

/** What a session's browser is called among its MCP servers, and where the word for it lies inside (agent.sh). */
export const BROWSER_TOOLS = "nebrio-browser"
/** Of a file of the person's; and of their list of projects, which grows with every folder. */
const FILE_MAX = 4 * 1024 * 1024
const PROJECTS_MAX = 64 * 1024 * 1024

/** Makes what a session gets. Throws when the person's settings exist but can't be read safely. */
export function prepareHome(o: HomeOptions): PreparedHome {
  fs.mkdirSync(o.dir, { mode: 0o700 })
  const claude = path.join(o.dir, "claude")
  const cfg = path.join(o.dir, "cfg")
  for (const d of [claude, path.join(claude, "projects"), path.join(o.dir, STORES), cfg]) fs.mkdirSync(d, { mode: 0o700 })
  const clean = o.less !== undefined && o.less.clean !== "no"
  if (!clean) for (const f of ALLOW_FILES) {
    const b = readSmall(path.join(o.claudeDir, f), FILE_MAX)
    if (b) fs.writeFileSync(path.join(claude, f), b, { mode: 0o600 })
  }
  const settingsPath = path.join(o.claudeDir, "settings.json")
  let owner: Json = {}
  if (fs.existsSync(settingsPath)) {
    const v = readJsonSmall(settingsPath)
    if (!v) throw new Error("settings")
    owner = v
  }
  const budget = { left: BUDGET }
  if (!clean) for (const d of ALLOW_DIRS) {
    const from = path.join(o.claudeDir, d)
    if (realDir(from)) copyTree(from, path.join(claude, d), budget)
  }
  const all = pickMcp({ claudeJson: o.claudeJson, userSettings: owner, folder: o.folder, ...(o.approvedFor !== undefined ? { approvedFor: o.approvedFor } : {}) })
  const mcp = o.less ? without(all, o.less) : all
  const write = (name: string, v: Json): string => {
    const file = path.join(cfg, name)
    fs.writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 })
    return file
  }
  const top = startSettings({ owner, claudeDir: o.claudeDir, claudeDirInside: o.claudeDirInside, home: o.home, folder: o.folder, org: o.org, secret: o.secret, servers: serversSettled(mcp), hooks: hooksInside(o.own, o.secret), goes: o.goes })
  if (isObj(top.permissions) && Array.isArray(top.permissions.deny)) top.permissions.deny = [...new Set([...top.permissions.deny, ...o.never.flatMap((r) => sameInside(r, [o.claudeDir, o.claudeDirInside], o.home))])]
  const nothing = path.join(cfg, "empty")
  fs.writeFileSync(nothing, "", { mode: 0o600 })
  return {
    claude, unapproved: all.disabled, emptied: clean ? OWN_IN_PROJECT.map((n) => path.join(o.folder, n)).filter(isFile).map((to) => [nothing, to]) : [], topFile: write("top.json", top), toolsFile: write("tools.json", { mcpServers: serversOf(mcp, o) }),
    handedFile: write("handed.json", { first: firstMarks(settingsInside(clean ? {} : owner, mcp), o) }),
  }
}

/** The same MCP servers with some of them left out. */
function without(m: McpPick, less: Pick<SealedLess, "clean" | "tools">): McpPick {
  const may = (n: string): boolean => less.tools === undefined || less.tools.includes(n)
  const some = (v: Json): Json => (less.clean === "no" ? Object.fromEntries(Object.entries(v).filter(([n]) => may(n))) : {})
  const enabled = less.clean === "project_left_out_too" ? [] : m.enabled.filter(may)
  return { user: some(m.user), local: some(m.local), enabled, disabled: [...m.disabled, ...m.enabled.filter((n) => !enabled.includes(n))] }
}

/** What is written into a new folder of the agent's: its settings, and the marks of the person's answers where there are any. */
function firstMarks(settings: Json, o: HomeOptions): Json {
  if (o.look === undefined) return { "settings.json": settings }
  const marks = marksOf({ look: o.look, folder: o.folder, ...(o.word !== undefined ? { word: o.word } : {}) })
  return { ".claude.json": marks[".claude.json"], "settings.json": { ...settings, ...marks["settings.json"] } }
}

/** The MCP servers of this start, for `--strict-mcp-config` (SAFETY TS-89): those that were picked, and nothing that stands in `.claude.json` or in the folder meanwhile. */
function serversOf(mcp: McpPick, o: HomeOptions): Json {
  const project = readJsonSmall(path.join(o.folder, ".mcp.json"), FILE_MAX)
  const offered = project && isObj(project.mcpServers) ? project.mcpServers : {}
  const pages = o.browser && { [BROWSER_TOOLS]: { type: "stdio", command: "/usr/bin/python3", args: ["-I", "/usr/local/lib/nebrio-box/pages.py", o.browser.folder, `${o.browser.homeInside}/.nebrio-browser`], env: {} } }
  return { ...mcp.user, ...pages, ...Object.fromEntries(mcp.enabled.filter((n) => Object.hasOwn(offered, n)).map((n) => [n, offered[n]])), ...mcp.local }
}

/** What of the person's own lies in a prepared home, by name: with a folder of its own each is mounted there, read-only. */
export const putOver = (claude: string): string[] => [...ALLOW_FILES, ...ALLOW_DIRS].filter((n) => fs.existsSync(path.join(claude, n)))

function isFile(p: string): boolean {
  try {
    return fs.lstatSync(p).isFile()
  } catch {
    return false
  }
}
function realDir(p: string): boolean {
  try {
    return fs.lstatSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Copies regular files and real folders; links, pipes and devices are left out. */
function copyTree(from: string, to: string, budget: { left: number }): void {
  fs.mkdirSync(to, { mode: 0o700, recursive: true })
  let names: string[]
  try {
    names = fs.readdirSync(from)
  } catch {
    return
  }
  for (const n of names) {
    const src = path.join(from, n)
    let s: fs.Stats
    try {
      s = fs.lstatSync(src)
    } catch {
      continue
    }
    if (s.isDirectory()) copyTree(src, path.join(to, n), budget)
    else if (s.isFile() && s.size <= budget.left) {
      const b = readSmall(src, budget.left)
      if (!b) continue
      budget.left -= b.length
      fs.writeFileSync(path.join(to, n), b, { mode: 0o600 })
    }
  }
}
