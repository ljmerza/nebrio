/** What both agents' setup pages share: where the files are, a file as read, and the pieces of the page made the same way for both. */
import { homedir } from "node:os"
import { join } from "node:path"
import { promises as fsp } from "node:fs"
import type { Counts, EnvItem, SettingItem } from "../../../codec/src/index.ts"
import type { AccountFolder, AgentKind } from "../ports.ts"
import { mask } from "../text/shown.ts"
import { readAgentFile, type FileRead } from "./files.ts"
import type { DocFormat, Obj } from "./doc.ts"
import { coverText, holdsSecret, NAMES_FROM, ON_OFF, type SecretPlace } from "./covers.ts"
import { envRisk, settingRisk } from "./risk.ts"

/** Where the agents keep their files. Handed in by the host; tests point it at a scratch folder. */
export interface AgentPlaces {
  /** Claude Code's configuration folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`). */
  claudeConfigDir: string
  /** `~/.claude.json`: read for MCP servers and approvals only, written only for approvals (SAFETY AS-12). */
  claudeJson: string
  /** The organisation's managed settings files, read only. */
  claudeManaged: string[]
  /** Codex's home (`CODEX_HOME`, else `~/.codex`). */
  codexHome: string
}

export function defaultPlaces(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): AgentPlaces {
  const home = homedir()
  const claudeConfigDir = env.CLAUDE_CONFIG_DIR || join(home, ".claude")
  return {
    claudeConfigDir,
    claudeJson: env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, ".claude.json") : join(home, ".claude.json"),
    claudeManaged:
      platform === "darwin" ? ["/Library/Application Support/ClaudeCode/managed-settings.json"] : ["/etc/claude-code/managed-settings.json"],
    codexHome: env.CODEX_HOME || join(home, ".codex"),
  }
}

/** Where an account's files are. In a folder named by the variable, Claude Code keeps `.claude.json` in it too. */
export function placesOf(usual: AgentPlaces, agent: AgentKind, a: Pick<AccountFolder, "folder" | "usual"> | undefined): AgentPlaces {
  if (!a || a.usual) return usual
  return agent === "claude_code" ? { ...usual, claudeConfigDir: a.folder, claudeJson: join(a.folder, ".claude.json") } : { ...usual, codexHome: a.folder }
}

export type Level = "managed" | "local" | "project" | "user" | "codex_config"

/** The levels of Claude Code, the one that wins first. */
export const CLAUDE_LEVELS: readonly Level[] = ["managed", "local", "project", "user"]

/** One settings file as loaded. */
export interface Loaded {
  level: Level
  read: FileRead
  format: DocFormat
  /** The values, when the file is good (`ok`, `read_only`, `link`). */
  value: Obj | null
}

/** On by being there at all, whatever it says, so only an empty one is off (PROTOCOL, sample `setup.read.answer~added-account`). */
const ON_WHEN_THERE: ReadonlySet<string> = new Set(["CLAUDE_CODE_DISABLE_TERMINAL_TITLE"])

/** A variable that is on or off, with what stands in the file for each, so that a change writes what is read there; "1" and "0" go unsaid. */
function switchOf(name: string, value: string): Extract<EnvItem["value"], { kind: "switch" }> | undefined {
  const word = value.toLowerCase()
  const pair = ON_OFF.find((p) => (p as readonly string[]).includes(word))
  if (ON_WHEN_THERE.has(name) && (pair || value === "")) return { kind: "switch", on: value !== "", written: { on: "1", off: "" } }
  if (!pair) return undefined
  const on = word === pair[0]
  if (pair[0] === "1") return { kind: "switch", on }
  // The other word is written as this one is: TRUE and FALSE, True and False.
  const like = (w: string) => (value === value.toUpperCase() ? w.toUpperCase() : value[0] !== word[0] ? w[0]!.toUpperCase() + w.slice(1) : w)
  return { kind: "switch", on, written: { on: on ? value : like(pair[0]), off: on ? like(pair[1]) : value } }
}

/** Variables of one level: names (covered when the name looks like a secret), never values (SAFETY AS-8). */
export function envItems(byLevel: { level: Level; env: Obj }[], order: readonly Level[]): EnvItem[] {
  const out: EnvItem[] = []
  let names = NAMES_FROM
  const winner = new Map<string, Level>()
  for (const lv of order) for (const b of byLevel) if (b.level === lv) for (const k of Object.keys(b.env)) if (!winner.has(k)) winner.set(k, lv)
  for (const b of byLevel) {
    for (const [name, v] of Object.entries(b.env)) {
      const shownName = mask(name).covered ? coverText(names++) : name
      const s = typeof v === "string" ? v : v === undefined || v === null ? "" : String(v)
      const value: EnvItem["value"] = switchOf(name, s) ?? (s === "" ? { kind: "empty" } : { kind: "hidden" })
      out.push({ name: shownName, level: b.level, wins: winner.get(name) === b.level, value, risk: envRisk(name) })
    }
  }
  return out
}

/** One setting as shown: its value unless it holds or is a secret. */
export function settingItem(
  agent: AgentKind,
  key: string,
  value: unknown,
  level: Level,
  o: { secret: SecretPlace; hiddenKey: boolean; known: boolean; counts: Counts; description?: string },
): SettingItem {
  const hidden = o.hiddenKey || holdsSecret(value, (p) => o.secret([...key.split("."), ...p]))
  const item: SettingItem = { key, hidden, level, counts: o.counts, risk: settingRisk(agent, key) }
  if (!hidden) item.value = value
  if (o.description) item.description = o.description
  if (!o.known) item.unknownToApp = true
  return item
}

/** A skill as its file's header says it. */
export interface SkillHead {
  name: string
  description: string
  /** Its author keeps it from the agent: only the person can call it (`disable-model-invocation: true`). */
  personOnly: boolean
}

/**
 * What a skill takes of each session's memory as it stands, in tokens: an estimate, a token for every four characters
 * of what is listed for the agent (facts Q-18). On: its name and description; name only: its name (it is listed without its
 * description, facts Q-6); for the person only, or off: nothing.
 */
export function skillTokens(name: string, description: string, state: string): number {
  if (state === "on") return Math.ceil(Array.from(`${name}: ${description}`).length / 4)
  if (state === "name_only") return Math.ceil(Array.from(name).length / 4)
  return 0
}

/** One header line's value, over the lines it goes on for (`>`, `|` or indented). */
function headValue(head: string, key: string): string {
  const lines = head.split(/\r?\n/)
  const at = lines.findIndex((l) => l.startsWith(`${key}:`))
  if (at < 0) return ""
  const out = [lines[at]!.slice(key.length + 1).trim().replace(/^[>|][+-]?$/, "")]
  for (let i = at + 1; i < lines.length && /^\s+\S/.test(lines[i]!); i++) out.push(lines[i]!.trim())
  return out.filter(Boolean).join(" ").replace(/^(["'])([\s\S]*)\1$/, "$2")
}

/** Skills in a folder of `<name>/SKILL.md`; a skill file without its header counts as left out. */
export async function readSkills(folder: string): Promise<{ names: string[]; broken: number; heads: SkillHead[] }> {
  const names: string[] = []
  const heads: SkillHead[] = []
  let broken = 0
  let entries: string[]
  try {
    entries = await fsp.readdir(folder)
  } catch {
    return { names, broken, heads }
  }
  for (const e of entries.sort()) {
    if (e.startsWith(".")) continue
    try {
      const text = await readAgentFile(join(folder, e, "SKILL.md"))
      const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
      if (!m || !/^(name|description)\s*:/m.test(m[1]!)) {
        broken++
        continue
      }
      const nm = /^name\s*:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(m[1]!)
      const name = nm ? nm[1]!.trim() : e
      names.push(name)
      heads.push({ name, description: headValue(m[1]!, "description"), personOnly: /^true$/i.test(headValue(m[1]!, "disable-model-invocation")) })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOTDIR") broken++
    }
  }
  return { names, broken, heads }
}

