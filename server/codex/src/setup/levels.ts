/**
 * Which files a level of an agent's settings is made of, and the level's revision. Whoever reads the setup pages names this revision with the page,
 * and a change says which one it was based on. The makers' and the organisations' own files aren't among them (TS-106).
 */
import fs from "node:fs"
import path from "node:path"
import type { AgentName, Path, TextEditors } from "../ports.ts"
import { at, isTable, own } from "./paths.ts"
import { SAYS, stop } from "./refuse.ts"
import { bare, readSettings, sha256, type Held, type Kind } from "./text-file.ts"

export type LevelName = "local" | "project" | "user" | "codex_config"

/** Where the agents keep their settings now; asked each time, since another account may have come into use. */
export interface SettingsPlaces {
  /** Claude Code's folder, and the file it keeps the person's MCP servers and approvals in (`.claude.json`). */
  claude(): { folder: string; state: string }
  codex(): { folder: string }
}

/** One file of a level. */
export interface FileOf {
  file: string
  within: string
  kind: Kind
  project?: boolean
  /** The level is only this part of the file: the tables at `at`, and of them these names. The rest changes all the time. */
  part?: { at: Path; names: readonly string[] }
}
export interface Level {
  agent: AgentName
  level: LevelName
  /** Where the project really is. */
  folder?: string
  settings: FileOf
  /** Where the level's MCP servers stand, when that is another file: `.mcp.json` of a project, else `.claude.json`. */
  servers?: FileOf
  /** Within `servers`, what is above `mcpServers` and the approvals. */
  above: Path
}

export const APPROVED = "enabledMcpjsonServers"
export const REFUSED = "disabledMcpjsonServers"
export const ALL_APPROVED = "enableAllProjectMcpServers"
/** The person's own MCP servers that are off in one folder. */
export const OFF_HERE = "disabledMcpServers"
export const SERVERS = "mcpServers"

export function levelOf(places: SettingsPlaces, agent: AgentName, level: string, folder?: string): Level {
  const wrong = (): never => stop("invalid", SAYS.wrongLevel, { field: "level" })
  if (agent === "codex") {
    if (level !== "codex_config") wrong()
    const home = places.codex().folder
    return { agent, level: "codex_config", settings: { file: path.join(home, "config.toml"), within: path.dirname(home), kind: "toml" }, above: [], ...(folder !== undefined ? { folder: realFolder(folder) } : {}) }
  }
  const c = places.claude()
  if (level === "user") {
    return {
      agent, level, ...(folder !== undefined ? { folder: realFolder(folder) } : {}), above: [],
      settings: { file: path.join(c.folder, "settings.json"), within: path.dirname(c.folder), kind: "json" },
      servers: { file: c.state, within: path.dirname(c.state), kind: "json", part: { at: [], names: [SERVERS] } },
    }
  }
  // An organisation's settings are nobody's to change here.
  if (level === "managed") stop("file_refused", SAYS.readOnly, { why: "in_words" })
  if (level !== "project" && level !== "local") return wrong()
  if (folder === undefined) return stop("invalid", SAYS.needsFolder, { field: "folder" })
  const real = realFolder(folder)
  const own = { within: real, kind: "json", project: level === "project" } as const
  if (level === "project")
    return { agent, level, folder: real, above: [], settings: { ...own, file: path.join(real, ".claude/settings.json") }, servers: { ...own, file: path.join(real, ".mcp.json") } }
  const above = ["projects", real]
  return {
    agent, level, folder: real, above, settings: { ...own, file: path.join(real, ".claude/settings.local.json") },
    servers: { file: c.state, within: path.dirname(c.state), kind: "json", part: { at: above, names: [SERVERS, APPROVED, REFUSED, ALL_APPROVED, OFF_HERE] } },
  }
}

/** The level a file of the setup history is of; undefined where it is none of today's. */
export function levelOfFile(places: SettingsPlaces, agent: AgentName, file: string): Level | undefined {
  const tries: [string, string?][] = agent === "codex" ? [["codex_config"]] : [["user"], ["project", path.dirname(path.dirname(file))], ["local", path.dirname(path.dirname(file))], ["project", path.dirname(file)]]
  for (const [level, folder] of tries) {
    try {
      const l = levelOf(places, agent, level, folder)
      if (l.settings.file === file || (l.servers?.file === file && !l.servers.part)) return l
    } catch {
      /* not that one */
    }
  }
  return undefined
}

export function open(f: FileOf, texts: TextEditors): Held {
  return readSettings(f.within, f.file, f.kind, texts[f.kind], f.project ? { project: true } : {})
}

/** Changes whenever one of the level's files does, from anywhere. Never throws: a file that can't be read has one as well. */
export function revisionOf(l: Level, texts: TextEditors): string {
  return sha256([l.settings, l.servers].map((f) => (f ? markOf(f, texts) : "")).join("\n"))
}

function markOf(f: FileOf, texts: TextEditors): string {
  let text: string
  try {
    if (fs.lstatSync(f.file).isSymbolicLink()) return `link ${fs.readlinkSync(f.file)}`
    const fd = fs.openSync(f.file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
    try {
      if (!fs.fstatSync(fd).isFile()) return "no file"
      text = fs.readFileSync(fd, "utf8")
    } finally {
      fs.closeSync(fd)
    }
  } catch (e) {
    return String((e as NodeJS.ErrnoException).code)
  }
  if (!f.part) return sha256(text)
  try {
    const t = at(texts[f.kind].read(bare(text)), f.part.at)
    return sha256(JSON.stringify(f.part.names.map((n) => own(t, n) ?? null)))
  } catch {
    return "broken"
  }
}

function realFolder(folder: string): string {
  try {
    const real = fs.realpathSync(folder)
    if (path.isAbsolute(folder) && fs.statSync(real).isDirectory()) return real
  } catch {
    /* said below */
  }
  return stop("folder_gone", SAYS.noSuchFolder, { field: "folder" })
}

/** The names in one of the lists of MCP servers. */
export function namesIn(t: unknown, list: string): string[] {
  const v = isTable(t) ? own(t, list) : undefined
  return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string") : []
}
