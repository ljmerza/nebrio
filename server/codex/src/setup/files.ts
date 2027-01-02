/**
 * What Codex's own settings files say, only read here: whether Codex trusts a folder (`projects.<folder>.trust_level` in
 * `config.toml`), and which MCP servers are named. Read again at every question, because the person or an agent may have changed them since. Nothing is
 * started to find out (NS-23), the sign-in file is never opened, and no value of a file is passed on.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { RefusalOf } from "../../../codec/src/index.ts"
import { clean } from "../../../terminals/src/guard.ts"
import { SETTINGS_MAX } from "../numbers.ts"
import type { TextEditor } from "../ports.ts"
import { bare } from "./text-file.ts"
import { isTable, own } from "./paths.ts"
import type { ToolServerFound } from "./sign-in.ts"

type TomlTable = Record<string, unknown>

export type FolderTrust =
  | { trusted: true; folder: string }
  /** `near`: a folder above it is trusted. */
  | { trusted: false; why: "folder_gone" | "not_asked" | "not_known" | "untrusted"; says: string; near?: true }

/** For a schedule: the contract's own sentence. */
const WOULD_ASK = "Codex would ask whether to trust this folder. Start a session there once from the app, then set the schedule."

export class FoldersSettings {
  readonly #home: string
  readonly #toml: Pick<TextEditor, "read">

  constructor(o: { codexHome: string; toml: Pick<TextEditor, "read"> }) {
    this.#home = o.codexHome
    this.#toml = o.toml
  }

  /** Whether Codex trusts this very folder, where it really is now. A trusted folder above it doesn't count (Codex asks for each). */
  trust(folder: string): FolderTrust {
    const real = realFolder(folder)
    const name = clean(folder).text
    if (real === undefined) return { trusted: false, why: "folder_gone", says: `${name} isn't there any more.` }
    const later = "and nobody will be there to answer."
    const config = this.#config(path.join(this.#home, "config.toml"))
    const projects = config && own(config, "projects")
    if (!config || (projects !== undefined && !isTable(projects)))
      return { trusted: false, why: "not_known", says: `Codex's settings on this computer couldn't be read, so Codex may ask whether to trust ${name}, ${later} Put its config.toml right first.` }
    const project = projects && own(projects, real)
    const level = isTable(project) ? own(project, "trust_level") : project
    if (level === "trusted") return { trusted: true, folder: real }
    if (level === "untrusted") return { trusted: false, why: "untrusted", says: `Codex was told not to trust ${name}, ${later} Trust it in Codex at the computer, then set this.` }
    if (level !== undefined) return { trusted: false, why: "not_known", says: `Codex's settings don't say plainly whether ${name} is trusted, ${later} Start a session there once from the app, then set this.` }
    const above = projects && parents(real).find((d) => {
      const p = own(projects, d)
      return isTable(p) && own(p, "trust_level") === "trusted"
    })
    const says = above
      ? `Codex trusts ${clean(above).text} but would ask whether to trust ${name}, ${later} Choose the trusted folder, or start a session in this one once from the app, then set this.`
      : `Codex would ask whether to trust ${name}, ${later} Start a session there once from the app, then set this.`
    return { trusted: false, why: "not_asked", says, ...(above ? { near: true } : {}) }
  }

  /** NS-17: the refusal for a start that is set for later (`schedule.put`), or null when Codex would ask nothing. */
  wouldAsk(folder: string): RefusalOf<"folder_gone" | "would_ask"> | null {
    const t = this.trust(folder)
    if (t.trusted) return null
    if (t.why === "folder_gone") return { cause: "folder_gone", retry: "no", says: t.says }
    return { cause: "would_ask", wouldAsk: "trust", retry: "no", says: t.why === "not_asked" && !t.near ? WOULD_ASK : t.says }
  }

  /** Where Codex is set to keep its sign-in: in its folder, or somewhere that may be one for all folders. Only the setting is read. */
  signInStore(): "elsewhere" | "folder" | "not_known" {
    const config = this.#config(path.join(this.#home, "config.toml"))
    if (!config) return "not_known"
    const store = own(config, "cli_auth_credentials_store")
    return store === undefined || store === "file" ? "folder" : "elsewhere"
  }

  /** Where an MCP server is, as seen from a folder: the nearest one Codex would take. A folder's own settings count only once Codex trusts it. */
  toolServer(name: string, folder?: string): ToolServerFound {
    const user = this.#config(path.join(this.#home, "config.toml"))
    if (!user) return { found: "not_known" }
    let untrusted = false
    if (folder !== undefined) {
      const trusted = this.trust(folder).trusted
      for (const file of projectFiles(folder)) {
        if (path.dirname(file) === this.#home) continue
        const config = this.#config(file)
        if (!config && trusted) return { found: "not_known" }
        const there = config && howServerRuns(config, name)
        if (!there) continue
        if (trusted) return { found: there }
        untrusted = true
      }
    }
    const there = howServerRuns(user, name)
    return { found: there ?? (untrusted ? "folder_not_trusted" : "none") }
  }

  /** A settings file; an empty one when there is none; undefined when it can't be read whole. */
  #config(file: string): TomlTable | undefined {
    let fd: number
    try {
      // Without waiting: what isn't a file (a pipe) never holds the server up.
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : undefined
    }
    try {
      const st = fs.fstatSync(fd)
      if (!st.isFile() || st.size > SETTINGS_MAX) return undefined
      return this.#toml.read(bare(new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(fd))))
    } catch {
      return undefined
    } finally {
      fs.closeSync(fd)
    }
  }
}

/** Codex's folder: `CODEX_HOME`, else `~/.codex`. A relative one would depend on where the server runs, so it isn't taken. */
export function codexHomeOf(o: { env?: Record<string, string | undefined>; home?: string } = {}): string {
  const set = (o.env ?? process.env).CODEX_HOME
  return set && path.isAbsolute(set) ? set : path.join(o.home ?? os.homedir(), ".codex")
}

/** The settings files of a folder Codex reads, nearest first: from the folder up to its repository's root (or only the folder's own). */
function projectFiles(folder: string): string[] {
  const real = realFolder(folder)
  if (real === undefined) return []
  const all = [real, ...parents(real)]
  const root = all.findIndex((d) => fs.existsSync(path.join(d, ".git")))
  return all.slice(0, root < 0 ? 1 : root + 1).map((d) => path.join(d, ".codex/config.toml"))
}

function howServerRuns(config: TomlTable, name: string): "address" | "command" | "not_known" | undefined {
  const servers = own(config, "mcp_servers")
  if (servers === undefined) return undefined
  if (!isTable(servers)) return "not_known"
  const s = own(servers, name)
  if (s === undefined) return undefined
  if (!isTable(s)) return "not_known"
  return typeof own(s, "url") === "string" ? "address" : typeof own(s, "command") === "string" ? "command" : "not_known"
}

function realFolder(folder: string): string | undefined {
  try {
    const real = fs.realpathSync(folder)
    return fs.statSync(real).isDirectory() ? real : undefined
  } catch {
    return undefined
  }
}

function parents(folder: string): string[] {
  const out: string[] = []
  for (let d = path.dirname(folder); ; d = path.dirname(d)) {
    out.push(d)
    if (d === path.dirname(d)) return out
  }
}
