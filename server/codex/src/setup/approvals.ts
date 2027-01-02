/**
 * Which MCP servers there are in a folder, and which of a project's a person approved: read, never started (NS-23). What `session.tool_server.switch`
 * needs of the agents' files, and the list for a start with nobody there (VS-11).
 */
import path from "node:path"
import type { AgentName, TextEditors } from "../ports.ts"
import { ALL_APPROVED, APPROVED, levelOf, namesIn, OFF_HERE, open, REFUSED, SERVERS, type FileOf, type SettingsPlaces } from "./levels.ts"
import { at, isTable, own } from "./paths.ts"
import { refusal, SAYS, type Refused } from "./refuse.ts"
import type { ToolServerFound } from "./sign-in.ts"
import { hasFolder, projectServers, type By, type ChangeOutcome, type SetupWriters } from "./writers.ts"

/** How one MCP server of Claude Code's stands in a folder. `own`: the person's, on. */
export type Standing = "approved" | "none" | "not_approved" | "not_known" | "off" | "own" | "refused"

export interface SwitchAsked {
  agent: AgentName
  /** The session's folder. */
  folder: string
  name: string
  on: boolean
  keepForNewSessions: boolean
}

export class ToolServersHere {
  readonly #o: { places: SettingsPlaces; texts: TextEditors; writers: SetupWriters }

  constructor(o: { places: SettingsPlaces; texts: TextEditors; writers: SetupWriters }) {
    this.#o = o
  }

  /**
   * The project's MCP servers a person approved in this folder, for `enabledMcpjsonServers` of a start with nobody there. An approval of all that may
   * ever come isn't one of any, and neither is what the project's own files say of themselves. Unread files approve nothing.
   */
  approved(folder: string): string[] {
    try {
      const { yes, no, brought } = this.#lists(folder)
      return brought.filter((n) => yes.includes(n) && !no.includes(n))
    } catch {
      return []
    }
  }

  standing(folder: string, name: string): Standing {
    try {
      const { yes, all, no, off, brought, people } = this.#lists(folder)
      if (brought.includes(name)) return no.includes(name) ? "refused" : yes.includes(name) || all ? "approved" : "not_approved"
      return !people.some((t) => own(t, name) !== undefined) ? "none" : off.includes(name) ? "off" : "own"
    } catch {
      return "not_known"
    }
  }

  /** Where an MCP server of Claude Code's is, for signing in to it. */
  find(name: string, folder?: string): ToolServerFound {
    try {
      const { state } = this.#o.places.claude()
      const means = open({ file: state, within: path.dirname(state), kind: "json" }, this.#o.texts).means
      const l = folder === undefined ? undefined : levelOf(this.#o.places, "claude_code", "local", folder)
      const brought = l?.folder === undefined ? undefined : at(open({ file: path.join(l.folder, ".mcp.json"), within: l.folder, kind: "json" }, this.#o.texts).means, [SERVERS, name])
      // The nearest one wins: the person's in this project, the project's, the person's everywhere.
      const s = (l && at(means, [...l.above, SERVERS, name])) ?? brought ?? at(means, [SERVERS, name])
      if (s === undefined) return { found: "none" }
      if (s === brought && this.standing(folder!, name) !== "approved") return { found: "not_approved" }
      return { found: isTable(s) && typeof s.url === "string" ? "address" : isTable(s) && typeof s.command === "string" ? "command" : "not_known" }
    } catch {
      return { found: "not_known" }
    }
  }

  /** What has to be agreed to before it is turned on: one the person hasn't approved in this project. Null: nothing. */
  switchNeeds(r: SwitchAsked): { says: string; confirmation: { says: string; command?: string } } | null {
    if (!r.on || r.agent !== "claude_code" || ["approved", "off", "own"].includes(this.standing(r.folder, r.name))) return null
    if (!r.keepForNewSessions) return { says: `${r.name} comes with this project and isn't approved here. Turning it on lets it run in this session.`, confirmation: { says: `Turn on ${r.name} for this session.` } }
    return {
      says: `Turning ${r.name} on for new sessions in ${path.basename(r.folder)} lets it run whenever a session starts there.`,
      confirmation: { says: `Turn on ${r.name} for this session and new sessions in ${r.folder}.`, command: `${APPROVED} += ${JSON.stringify(r.name)} in ${this.#kept(r.folder)}` },
    }
  }

  /** `keepForNewSessions`: the same as the change of the folder's own settings would be. */
  async keep(r: SwitchAsked, by: By): Promise<ChangeOutcome> {
    if (r.agent !== "claude_code") return refusal("invalid", "Codex keeps this for the person only, so it can't be kept for new sessions in one project.", { field: "keepForNewSessions" }) as Refused
    const basedOn = this.#o.writers.revision("claude_code", "local", r.folder)
    if (basedOn === undefined) return refusal("folder_gone", SAYS.noSuchFolder) as Refused
    return this.#o.writers.change({ agent: "claude_code", level: "local", folder: r.folder, basedOn, change: { kind: "tool_server_switch", name: r.name, on: r.on, scope: "local" } }, by)
  }

  /** The file an approval would go to, as a person reads it. */
  #kept(folder: string): string {
    try {
      return hasFolder(levelOf(this.#o.places, "claude_code", "local", folder)) ? ".claude/settings.local.json" : "~/.claude.json"
    } catch {
      return ".claude/settings.local.json"
    }
  }

  #lists(folder: string): { yes: string[]; no: string[]; off: string[]; all: boolean; brought: string[]; people: unknown[] } {
    const { places, texts } = this.#o
    const local = levelOf(places, "claude_code", "local", folder)
    const user = levelOf(places, "claude_code", "user")
    const means = (f: FileOf): Record<string, unknown> => open(f, texts).means
    const state = means(local.servers!)
    const here = at(state, local.above)
    // The person's own settings, for this project and for all; never the project's file, which came with the project.
    const theirs = [...(hasFolder(local) ? [means(local.settings)] : []), here, ...(hasFolder(user) ? [means(user.settings)] : [])]
    // A project may say no for itself.
    const project = levelOf(places, "claude_code", "project", folder)
    const wary = hasFolder(project) ? [...theirs, means(project.settings)] : theirs
    return {
      yes: theirs.flatMap((t) => namesIn(t, APPROVED)), no: wary.flatMap((t) => namesIn(t, REFUSED)), off: theirs.flatMap((t) => namesIn(t, OFF_HERE)),
      all: theirs.some((t) => own(t, ALL_APPROVED) === true), brought: projectServers(local.folder, texts), people: [at(here, [SERVERS]), at(state, [SERVERS])],
    }
  }
}
