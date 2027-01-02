/**
 * Codex's setup, as far as Codex has it: its `config.toml` with its MCP servers and the variables for its commands, and, asked of its own server, its
 * skills, plugins and marketplaces. Codex keeps its rules as programs, so there are none here.
 */
import { join } from "node:path"
import type { Caution, EverydayChoice, PluginItem, SetupView, SkillItem } from "../../../codec/src/index.ts"
import { CODEX_LIST_MS } from "../numbers.ts"
import type { CodexAsks, SetupWriting } from "../ports.ts"
import { SKILLS_MOST } from "./claude-skills.ts"
import { emptyView, toolServerItem, type ViewExtras } from "./claude.ts"
import { envItems, readSkills, settingItem, skillTokens, type AgentPlaces, type Loaded } from "./common.ts"
import { codexSecretPlace, covered, settingsCovers } from "./covers.ts"
import { getIn, isObj, parseDoc, type Obj } from "./doc.ts"
import { readSettingsFile } from "./files.ts"
import { listed, type Marketplaces } from "./marketplaces.ts"
import { codexParses } from "./parses.ts"
import { CODEX_HARMLESS } from "./risk.ts"

export function codexConfigPath(places: AgentPlaces): string {
  return join(places.codexHome, "config.toml")
}

export async function loadCodex(places: AgentPlaces): Promise<Loaded> {
  const read = await readSettingsFile(codexConfigPath(places), codexParses)
  const good = read.text !== undefined && read.state !== "broken"
  return { level: "codex_config", read, format: "toml", value: good ? parseDoc("toml", read.text!) : null }
}

/** The efforts Codex knows; its documentation, from the least. `none` is the least of them and not "off": the model answers all the same. */
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"]
/** The cautions Codex's file can begin every session with, from the one that does least. */
const CAUTIONS: readonly Caution[] = ["read_only", "refuse_unasked", "ask", "accept_edits", "own_judgement"]

/** Codex's sandbox, approvals and reviewer as they stand together; undefined where they are none of the contract's words. */
function cautionOf(v: Obj): Caution | undefined {
  const { sandbox_mode: sandbox, approval_policy: asks, approvals_reviewer: by } = v
  if (asks === "never") return sandbox === "danger-full-access" ? "skip_asking" : sandbox === "read-only" ? "refuse_unasked" : undefined
  if (asks !== "on-request") return undefined
  if (sandbox === "read-only") return "ask"
  return sandbox === "workspace-write" ? (by === undefined || by === "user" ? "accept_edits" : "own_judgement") : undefined
}

/** Whether one may be set to that. */
export const asCodexOption = (key: string, value: string): boolean =>
  key === "effort" ? EFFORTS.includes(value) : key !== "default_model" || /^[\w.:/[\]-]{1,100}$/.test(value)

const KNOWN = new Set([...CODEX_HARMLESS, "approval_policy", "hooks", "mcp_servers", "model_provider", "model_providers", "notify", "profile", "profiles", "projects", "sandbox_mode", "sandbox_workspace_write", "shell_environment_policy", "web_search"])

export async function codexView(places: AgentPlaces, f: Loaded, x: ViewExtras & { webSearch: SetupWriting["codex"]["webSearch"]; asks?: CodexAsks; folder?: string }): Promise<SetupView> {
  const view = emptyView("codex", [f], x)
  // Nothing is shown of a file that can't be read: its secrets can't be told in it.
  if (f.read.state === "broken") return view
  const v = f.value ?? {}
  const choice = (key: EverydayChoice["key"], value: unknown, choices: readonly string[], off?: string): void =>
    void view.everyday.push({ key, choices: [...choices], level: "codex_config", counts: "new_sessions", ...(typeof value === "string" ? { value } : {}), ...(off !== undefined ? { off } : {}) })
  choice("default_model", v.model, [])
  choice("effort", v.model_reasoning_effort, EFFORTS)
  choice("default_caution", cautionOf(v), CAUTIONS)
  choice("web_search", v.web_search, x.webSearch.choices, x.webSearch.off)
  const item = (key: string, value: unknown, known: boolean, hiddenKey = false): void =>
    void view.settings.push(settingItem("codex", key, value, "codex_config", { secret: codexSecretPlace, hiddenKey, known, counts: known ? "new_sessions" : "restart" }))
  for (const [key, value] of Object.entries(v)) {
    if (key === "mcp_servers") continue
    if (key === "shell_environment_policy" && isObj(value)) {
      for (const [k, sv] of Object.entries(value)) if (k !== "set") item(`${key}.${k}`, sv, true)
    } else item(key, value, KNOWN.has(key), key === "notify" || key === "hooks")
  }
  const env = getIn(v, ["shell_environment_policy", "set"])
  view.env = envItems([{ level: "codex_config", env: isObj(env) ? env : {} }], ["codex_config"])
  view.toolServers = codexToolServers(f).map((t) => toolServerItem(t, x))
  const skills = await codexSkills(x.asks, x.folder)
  if (skills) view.skills = skills
  else {
    // Codex can't be asked: the names in its folder, as they are when nothing says otherwise.
    const there = await readSkills(join(places.codexHome, "skills"))
    view.skills = there.heads.map((h) => ({ name: h.name, state: "on", contextTokens: skillTokens(h.name, h.description, "on") }))
    view.leftOut += there.broken
  }
  const own = await codexPlugins(x.asks, x.folder)
  view.plugins = own.plugins
  if (own.marketplaces) view.marketplaces = own.marketplaces
  view.leftOut += own.leftOut
  for (const p of view.plugins) p.brings.skills = view.skills.filter((s) => s.fixedBy === "plugin" && s.name.startsWith(`${p.name}:`)).length
  return view
}

export function codexToolServers(f: Loaded) {
  const servers = f.value?.mcp_servers
  const covers = settingsCovers("codex", f.value ?? {})
  return Object.entries(isObj(servers) ? servers : {}).map(([name, def]) => ({
    name, definedAt: f.read.path, definition: covered(def, ["mcp_servers", name], covers), byAddress: isObj(def) && typeof def.url === "string", off: isObj(def) && def.enabled === false,
  }))
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined)

/** What Codex's own server lists under `field`, for one folder; null when it can't be asked or answers something else. */
async function asked(asks: CodexAsks | undefined, method: string, folder: string | undefined, field: string): Promise<{ items: unknown[]; rest: Obj } | null> {
  const r = await asks?.request(method, folder ? { cwds: [folder] } : {}, { timeoutMs: CODEX_LIST_MS }).catch(() => null)
  const items = isObj(r) ? r[field] : undefined
  return isObj(r) && Array.isArray(items) ? { items, rest: r } : null
}

/** Codex's own list of skills; `null` when it can't be asked. */
export async function codexSkills(asks: CodexAsks | undefined, folder: string | undefined): Promise<SkillItem[] | null> {
  const said = await asked(asks, "skills/list", folder, "data")
  if (!said) return null
  const out: SkillItem[] = []
  for (const entry of said.items) {
    for (const s of isObj(entry) && Array.isArray(entry.skills) ? entry.skills : []) {
      const name = isObj(s) ? str(s.name) : undefined
      if (!isObj(s) || !name || out.some((x) => x.name === name) || out.length >= SKILLS_MOST) continue
      const state = s.enabled === false ? "off" : "on"
      out.push({ name, state, ...(str(s.pluginId) ? { fixedBy: "plugin" as const } : {}), contextTokens: skillTokens(name, str(s.description) ?? "", state) })
    }
  }
  return out
}

interface Market {
  name: string
  path?: string
  plugins: Obj[]
}

async function markets(asks: CodexAsks | undefined, folder: string | undefined): Promise<{ all: Market[]; broken: number } | null> {
  const said = await asked(asks, "plugin/list", folder, "marketplaces")
  if (!said) return null
  const all = said.items.flatMap((m) => (isObj(m) && str(m.name) ? [{ name: str(m.name)!, ...(str(m.path) ? { path: str(m.path)! } : {}), plugins: Array.isArray(m.plugins) ? m.plugins.filter(isObj) : [] }] : []))
  return { all, broken: said.items.length - all.length + (Array.isArray(said.rest.marketplaceLoadErrors) ? said.rest.marketplaceLoadErrors.length : 0) }
}

/**
 * Codex's installed plugins; what each brings is known for its skills only (Codex tells the rest only one by one). And the marketplaces
 * it knows, by name: it doesn't tell where they come from. Absent when it can't be asked.
 */
export async function codexPlugins(asks: CodexAsks | undefined, folder: string | undefined): Promise<{ plugins: PluginItem[]; marketplaces?: Marketplaces; leftOut: number }> {
  const known = await markets(asks, folder)
  if (!known) return { plugins: [], leftOut: 0 }
  const { list, leftOut } = listed(known.all.map((m) => ({ name: m.name })))
  const plugins = known.all.flatMap((m) =>
    m.plugins.flatMap((p): PluginItem[] => {
      const id = str(p.id)
      if (!id || p.installed !== true) return []
      const has = str(p.localVersion)
      const newest = str(p.version)
      return [{ id, name: str(p.name) ?? id, marketplace: m.name, ...(has ?? newest ? { version: (has ?? newest)! } : {}), on: p.enabled === true, builtin: false, brings: { commands: 0, skills: 0, helpers: 0, toolServers: 0 }, updateAvailable: has !== undefined && newest !== undefined && has !== newest, options: [] }]
    }),
  )
  return { plugins, marketplaces: list, leftOut: leftOut + known.broken }
}
