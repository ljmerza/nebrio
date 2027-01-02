/**
 * Claude Code's setup as its files say it: the settings at every level, the MCP servers of `.claude.json` and `.mcp.json`, plugins and skills, made
 * into the page (`SetupView`). Looking runs nothing (SAFETY AS-20): every list comes from files. `.claude.json` is read for MCP servers and approvals
 * alone and never shown (AS-12).
 */
import { join } from "node:path"
import { promises as fsp } from "node:fs"
import type { Caution, Counts, EverydayChoice, PluginItem, RuleItem, SetupFile, SetupView, ToolServerItem } from "../../../codec/src/index.ts"
import { STATE_FILE_MOST } from "../numbers.ts"
import { guard } from "../text/shown.ts"
import { readAgentFile, readSettingsFile, type FileState } from "./files.ts"
import { parseDoc, isObj, getIn, type Obj } from "./doc.ts"
import { claudeJsonCovers, claudeSecretPlace, CLAUDE_HELPERS, covered, mcpJsonCovers } from "./covers.ts"
import { CLAUDE_HARMLESS, CLAUDE_RUNS, NEVER_MODE } from "./risk.ts"
import { CLAUDE_LEVELS, envItems, settingItem, type AgentPlaces, type Level, type Loaded } from "./common.ts"
import { claudeSkillItems } from "./claude-skills.ts"
import { claudeMarketplaces } from "./marketplaces.ts"
import type { Standing } from "../ports.ts"
import { claudeParses } from "./parses.ts"
import type { PluginOption } from "./plugin-options.ts"

export function claudeLevelPath(places: AgentPlaces, level: Level, folder?: string): string | null {
  switch (level) {
    case "user":
      return join(places.claudeConfigDir, "settings.json")
    case "project":
      return folder ? join(folder, ".claude", "settings.json") : null
    case "local":
      return folder ? join(folder, ".claude", "settings.local.json") : null
    default:
      return null
  }
}

/** The settings files seen from a folder: managed (when there), user, project and local. */
export async function loadClaude(places: AgentPlaces, folder?: string): Promise<Loaded[]> {
  const out: Loaded[] = []
  for (const m of places.claudeManaged) {
    const r = await readSettingsFile(m, claudeParses, { neverWritten: true })
    if (r.state !== "missing") out.push(loaded("managed", r))
  }
  for (const level of ["user", "project", "local"] as const) {
    const path = claudeLevelPath(places, level, folder)
    if (path) out.push(loaded(level, await readSettingsFile(path, claudeParses)))
  }
  return out
}

function loaded(level: Level, read: Loaded["read"]): Loaded {
  const good = read.text !== undefined && read.state !== "broken"
  return { level, read, format: "json", value: good ? parseDoc("json", read.text!) : null }
}

/** The parts of `.claude.json` this server may read: MCP servers (the person's and the folder's) and approvals. */
export interface ClaudeJsonParts {
  path: string
  /** All of it that is read here, for the covers. */
  means: Obj
  ok: boolean
  user: Obj
  local: Obj
}

export async function loadClaudeJson(places: AgentPlaces, folder?: string): Promise<ClaudeJsonParts> {
  const r = await readSettingsFile(places.claudeJson, (t) => parseDoc("json", t) !== null, { maxBytes: STATE_FILE_MOST })
  const v = r.text !== undefined && r.state !== "broken" ? parseDoc("json", r.text) : null
  const proj = folder && v && isObj(v.projects) && isObj(v.projects[folder]) ? (v.projects[folder] as Obj) : {}
  return {
    path: places.claudeJson,
    means: v ?? {},
    ok: r.state !== "broken" && (r.state === "missing" || v !== null),
    user: v && isObj(v.mcpServers) ? v.mcpServers : {},
    local: isObj(proj.mcpServers) ? proj.mcpServers : {},
  }
}

export async function loadMcpJson(folder?: string): Promise<{ path: string; means: Obj; servers: Obj; ok: boolean } | null> {
  if (!folder) return null
  const path = join(folder, ".mcp.json")
  const r = await readSettingsFile(path, (t) => parseDoc("json", t) !== null)
  const v = r.text !== undefined && r.state !== "broken" ? parseDoc("json", r.text) : null
  return { path, means: v ?? {}, servers: v && isObj(v.mcpServers) ? v.mcpServers : {}, ok: r.state === "ok" || r.state === "missing" }
}

// ---- rules ----

const LEVEL_CODE: Record<string, string> = { local: "l", managed: "m", project: "p", user: "u" }
const LIST_CODE: Record<string, string> = { allow: "a", ask: "k", deny: "d" }

export function ruleId(level: Level, list: string, index: number): string {
  return `rl-${LEVEL_CODE[level]}${LIST_CODE[list]}${index}`
}

export function parseRuleId(id: string): { level: Level; list: "allow" | "ask" | "deny"; index: number } | null {
  const m = /^rl-([mupl])([akd])(\d{1,5})$/.exec(id)
  if (!m) return null
  const level = (Object.entries(LEVEL_CODE).find(([, c]) => c === m[1])![0]) as Level
  const list = (Object.entries(LIST_CODE).find(([, c]) => c === m[2])![0]) as "allow" | "ask" | "deny"
  return { level, list, index: Number(m[3]) }
}

/** A rule is shown as long as it may be written. */
const RULE_CHARS = 2_000

/** Whether Claude Code would read a rule: `Tool` or `Tool(specifier)` with balanced parentheses. */
export function ruleReadable(rule: string): boolean {
  const m = /^([A-Za-z][A-Za-z0-9_-]*(?:__[A-Za-z0-9_-]+)*)(\((.*)\))?$/s.exec(rule.trim())
  if (!m || rule.trim() !== rule) return false
  if (m[2] === undefined) return !rule.includes("(")
  let depth = 0
  for (const ch of m[3]!) {
    if (ch === "(") depth++
    else if (ch === ")") {
      depth--
      if (depth < 0) return false
    }
  }
  return depth === 0 && m[3]!.length > 0
}

// ---- the page ----

/** Claude Code's modes (`permissions.defaultMode`) in the contract's words, from the one that does least. */
const CAUTIONS: Readonly<Record<string, Caution>> = { plan: "plan_first", dontAsk: "refuse_unasked", default: "ask", acceptEdits: "accept_edits", auto: "own_judgement", [NEVER_MODE]: "skip_asking" }
const EFFORTS = ["low", "medium", "high", "xhigh"]

/** What is chosen every day, its place in the file, and what can be chosen: Claude Code's documentation of its settings. */
const EVERYDAY: { key: EverydayChoice["key"]; path: string[]; choices: string[]; counts: Counts }[] = [
  { key: "default_model", path: ["model"], choices: ["default", "fable", "haiku", "opus", "sonnet"], counts: "new_sessions" },
  { key: "effort", path: ["effortLevel"], choices: EFFORTS, counts: "new_sessions" },
  { key: "default_caution", path: ["permissions", "defaultMode"], choices: Object.values(CAUTIONS).filter((c) => c !== "skip_asking"), counts: "new_sessions" },
  { key: "update_channel", path: ["autoUpdatesChannel"], choices: ["latest", "rc", "stable"], counts: "next_update" },
]
/** Whether one of these may be set to that; what isn't a choice here isn't written. */
export const claudeChoice = (key: string, value: string): boolean => {
  const of = key === "effort_for_model" ? EFFORTS : EVERYDAY.find((e) => e.key === key)?.choices
  // A model may have any name; the never-ask mode is refused by the judge, with its reason.
  return key === "default_model" ? /^[\w.:/[\]-]{1,100}$/.test(value) : of === undefined || of.includes(value) || (key === "default_caution" && value === "skip_asking")
}
/** Where one that only the settings' own names tell stands. */
export const claudeEverydayPlace = (key: string): string[] | undefined => EVERYDAY.find((e) => e.key === key)?.path

const DESCRIPTIONS: Record<string, string> = {
  autoUpdatesChannel: "Which releases it updates to",
  cleanupPeriodDays: "Days before old conversations are deleted",
  effortLevel: "How hard it thinks",
  enabledPlugins: "Which plugins are on",
  hooks: "Commands run when things happen",
  language: "The language it answers in",
  model: "The model new sessions begin with",
  outputStyle: "How it writes its answers",
  statusLine: "A command that draws the status line",
  theme: "Colour theme",
}

const KNOWN = new Set([...CLAUDE_HARMLESS, ...CLAUDE_RUNS, "permissions", "env", "enabledMcpjsonServers", "disabledMcpjsonServers", "includeCoAuthoredBy", "autoContinueAtUsageLimit"])

function countsOf(key: string): Counts {
  if (key === "autoUpdatesChannel") return "next_update"
  if (["language", "outputStyle", "preferredNotifChannel", "prefersReducedMotion", "showTurnDuration", "spinnerTipsEnabled", "theme", "verbose"].includes(key)) return "now"
  if (key === "env") return "next_command"
  if (KNOWN.has(key)) return "new_sessions"
  return "restart"
}

function winning(files: Loaded[], path: string[]): { value: unknown; level: Level } | undefined {
  for (const lv of CLAUDE_LEVELS) {
    const f = files.find((x) => x.level === lv && x.value)
    if (!f) continue
    const v = getIn(f.value, path)
    if (v !== undefined) return { value: v, level: lv }
  }
  return undefined
}

export interface ClaudeSources {
  places: AgentPlaces
  folder?: string
  files: Loaded[]
  /** How an MCP server stands in this folder, by the one rule of the writers. */
  standing: (name: string) => Standing
  claudeJson: ClaudeJsonParts
  mcpJson: Awaited<ReturnType<typeof loadMcpJson>>
}

type Approval = "approved" | "declined" | "waiting"

/** A project's own files approve nothing for it; what couldn't be read waits. */
const approvalOf = (s: Standing): Approval => (s === "approved" ? "approved" : s === "refused" ? "declined" : "waiting")

export async function claudeSources(places: AgentPlaces, folder: string | undefined, standing: ClaudeSources["standing"]): Promise<ClaudeSources> {
  const [files, claudeJson, mcpJson] = await Promise.all([loadClaude(places, folder), loadClaudeJson(places, folder), loadMcpJson(folder)])
  return { places, ...(folder ? { folder } : {}), files, standing, claudeJson, mcpJson }
}

export interface ClaudeToolServer {
  name: string
  definedAt: string
  /** With every cover in its place. */
  definition: unknown
  byAddress: boolean
  approval?: Approval
  off: boolean
}

/** The MCP servers seen from the folder, the nearest winning: the person's in this folder, the project's, the person's everywhere. */
export function claudeToolServers(s: ClaudeSources): ClaudeToolServer[] {
  const out: ClaudeToolServer[] = []
  const add = (servers: Obj, definedAt: string, where: string[], covers: ReturnType<typeof claudeJsonCovers>, brought = false): void => {
    for (const [name, def] of Object.entries(servers)) {
      if (out.some((t) => t.name === name)) continue
      const how = brought ? approvalOf(s.standing(name)) : undefined
      const off = how === "declined" || (!brought && s.standing(name) === "off") || (isObj(def) && def.disabled === true)
      out.push({ name, definedAt, definition: covered(def, [...where, name], covers), byAddress: isObj(def) && typeof def.url === "string", ...(how ? { approval: how } : {}), off })
    }
  }
  const own = claudeJsonCovers(s.claudeJson.means)
  add(s.claudeJson.local, s.claudeJson.path, ["projects", s.folder ?? "", "mcpServers"], own)
  if (s.mcpJson) add(s.mcpJson.servers, s.mcpJson.path, ["mcpServers"], mcpJsonCovers(s.mcpJson.means, (n) => s.standing(n) === "approved"), true)
  add(s.claudeJson.user, s.claudeJson.path, ["mcpServers"], own)
  return out
}

/** What a page has beside what the files say. */
export interface ViewExtras {
  account: string
  version?: string
  undo: SetupView["undo"]
  /** The MCP servers the last change can be taken back for. */
  undoServers: readonly string[]
  revision: (level: Level) => string
  /** What a running session, or a sign-in, told of an MCP server lately. */
  seen: (name: string) => { state?: ToolServerItem["state"]; tools?: ToolServerItem["tools"]; signedIn?: boolean } | undefined
  options?: (plugin: PluginItem) => Promise<PluginOption[] | null>
  cannot: { change: string; says: string }[]
}

export const fileItem = (f: Loaded, revision: string): SetupFile => ({ level: f.level, path: f.read.path, revision, state: f.read.state satisfies FileState })

/** A page with nothing on it yet. */
export const emptyView = (agent: "claude_code" | "codex", files: Loaded[], x: ViewExtras): SetupView => ({
  agent, account: x.account, ...(x.version ? { version: x.version } : {}), files: files.map((f) => fileItem(f, x.revision(f.level))),
  everyday: [], settings: [], rules: [], env: [], toolServers: [], plugins: [], skills: [], leftOut: 0, undo: x.undo, cannot: x.cannot,
})

/** An MCP server as the page has it: what a session said counts only for one that may run here now. */
export function toolServerItem(t: ClaudeToolServer, x: ViewExtras): ToolServerItem {
  const seen = x.seen(t.name)
  const state = t.approval === "waiting" ? "not_approved" : t.off ? "off" : "pending"
  const live = state === "pending" ? seen : undefined
  return {
    name: t.name, definedAt: t.definedAt, state: live?.state ?? state, tools: live?.tools ?? [], definition: t.definition, canUndo: x.undoServers.includes(t.name),
    ...(t.approval ? { approval: t.approval } : {}), ...(seen?.signedIn !== undefined ? { signedIn: seen.signedIn } : {}),
  }
}

export async function claudeView(s: ClaudeSources, x: ViewExtras): Promise<SetupView> {
  const good = s.files.filter((f) => f.value)
  const view = emptyView("claude_code", s.files, x)
  if (s.folder) view.folder = s.folder
  // Everyday choices: the value in force and the level it comes from (else where it would be written: the person's).
  for (const e of EVERYDAY) {
    const w = winning(s.files, e.path)
    const item: EverydayChoice = { key: e.key, choices: e.choices, level: w?.level ?? "user", counts: e.counts }
    if (w && typeof w.value === "string") item.value = e.key === "default_caution" ? (CAUTIONS[w.value] ?? w.value) : w.value
    view.everyday.push(item)
  }
  const models = new Set<string>()
  for (const f of good) if (isObj(f.value!.modelSettings)) for (const m of Object.keys(f.value!.modelSettings)) models.add(m)
  const cur = winning(s.files, ["model"])
  if (cur && typeof cur.value === "string" && cur.value !== "default") models.add(cur.value)
  for (const m of [...models].sort()) {
    const w = winning(s.files, ["modelSettings", m, "effortLevel"])
    const item: EverydayChoice = { key: "effort_for_model", model: m, choices: EFFORTS, level: w?.level ?? "user", counts: "new_sessions" }
    if (w && typeof w.value === "string") item.value = w.value
    view.everyday.push(item)
  }
  // Settings, rules and variables, file by file.
  for (const f of good) {
    const v = f.value!
    for (const [key, value] of Object.entries(v)) {
      if (key === "env") continue
      if (key === "permissions" && isObj(value)) {
        for (const [pk, pv] of Object.entries(value)) {
          if (pk === "allow" || pk === "ask" || pk === "deny") continue
          view.settings.push(settingItem("claude_code", `permissions.${pk}`, pv, f.level, { secret: (p) => claudeSecretPlace(p), hiddenKey: false, known: ["additionalDirectories", "defaultMode", "disableBypassPermissionsMode"].includes(pk), counts: "new_sessions" }))
        }
        for (const list of ["allow", "ask", "deny"] as const) {
          const rules = Array.isArray(value[list]) ? (value[list] as unknown[]) : []
          rules.forEach((r, i) => {
            if (typeof r !== "string") {
              view.leftOut++
              return
            }
            const item: RuleItem = { id: ruleId(f.level, list, i), list, rule: guard(r, RULE_CHARS), level: f.level, wouldBeIgnored: !ruleReadable(r) }
            view.rules.push(item)
          })
        }
        continue
      }
      view.settings.push(
        settingItem("claude_code", key, value, f.level, {
          secret: (p) => claudeSecretPlace(p),
          hiddenKey: CLAUDE_HELPERS.has(key) || key === "hooks",
          known: KNOWN.has(key),
          counts: countsOf(key),
          ...(DESCRIPTIONS[key] ? { description: DESCRIPTIONS[key] } : {}),
        }),
      )
    }
  }
  view.env = envItems(good.filter((f) => isObj(f.value!.env)).map((f) => ({ level: f.level, env: f.value!.env as Obj })), CLAUDE_LEVELS)
  view.toolServers = claudeToolServers(s).map((t) => toolServerItem(t, x))
  if (s.mcpJson && !s.mcpJson.ok) view.leftOut++
  if (!s.claudeJson.ok) view.leftOut++
  const plugins = await claudePlugins(s.places, good)
  view.plugins = plugins.items
  view.leftOut += plugins.leftOut
  const markets = await claudeMarketplaces(s.places.claudeConfigDir)
  if (markets.list) view.marketplaces = markets.list
  view.leftOut += markets.leftOut
  const skills = await claudeSkillItems(s.places, s.files, s.folder, plugins.items.map((p) => ({ name: p.name, on: p.on, ...(plugins.roots.has(p.id) ? { root: plugins.roots.get(p.id)! } : {}) })))
  view.skills = skills.items
  view.leftOut += skills.leftOut
  if (x.options) for (const p of view.plugins) if (!p.builtin) p.options = (await x.options(p)) ?? []
  return view
}

/** The skills as they stand, for a change of one. */
export async function claudeSkills(s: ClaudeSources) {
  const p = await claudePlugins(s.places, s.files.filter((f) => f.value))
  return (await claudeSkillItems(s.places, s.files, s.folder, p.items.map((i) => ({ name: i.name, on: i.on, ...(p.roots.has(i.id) ? { root: p.roots.get(i.id)! } : {}) })))).items
}

/** Installed plugins, as Claude Code's own list says (`plugins/installed_plugins.json`, assumed format). */
async function claudePlugins(places: AgentPlaces, good: Loaded[]): Promise<{ items: PluginItem[]; leftOut: number; roots: Map<string, string> }> {
  const items: PluginItem[] = []
  const roots = new Map<string, string>()
  let leftOut = 0
  let installed: unknown
  try {
    installed = JSON.parse(await readAgentFile(join(places.claudeConfigDir, "plugins", "installed_plugins.json")))
  } catch (e) {
    return { items, roots, leftOut: (e as NodeJS.ErrnoException).code === "ENOENT" ? 0 : 1 }
  }
  const list = isObj(installed) && isObj(installed.plugins) ? installed.plugins : {}
  const enabled: Obj = {}
  for (const lv of [...CLAUDE_LEVELS].reverse()) {
    const f = good.find((x) => x.level === lv)
    if (f && isObj(f.value!.enabledPlugins)) Object.assign(enabled, f.value!.enabledPlugins)
  }
  for (const [full, entries] of Object.entries(list)) {
    const e = Array.isArray(entries) ? entries[0] : entries
    if (!isObj(e)) {
      leftOut++
      continue
    }
    const at = full.lastIndexOf("@")
    const name = at > 0 ? full.slice(0, at) : full
    const marketplace = at > 0 ? full.slice(at + 1) : "unknown"
    const brings = typeof e.installPath === "string" ? await pluginBrings(e.installPath) : { commands: 0, skills: 0, helpers: 0, toolServers: 0 }
    const item: PluginItem = { id: full, name, marketplace, on: enabled[full] === true, builtin: marketplace === "builtin", brings, updateAvailable: false, options: [] }
    if (typeof e.version === "string") item.version = e.version
    if (typeof e.installPath === "string") roots.set(full, e.installPath)
    items.push(item)
  }
  return { items, leftOut, roots }
}

async function pluginBrings(root: string): Promise<PluginItem["brings"]> {
  const count = async (dir: string, test: (n: string) => boolean) => {
    try {
      return (await fsp.readdir(join(root, dir))).filter(test).length
    } catch {
      return 0
    }
  }
  let toolServers = 0
  try {
    const m = JSON.parse(await readAgentFile(join(root, ".mcp.json")))
    if (isObj(m) && isObj(m.mcpServers)) toolServers = Object.keys(m.mcpServers).length
  } catch {
    // none
  }
  return { commands: await count("commands", (n) => n.endsWith(".md")), skills: await count("skills", (n) => !n.startsWith(".")), helpers: await count("agents", (n) => n.endsWith(".md")), toolServers }
}
