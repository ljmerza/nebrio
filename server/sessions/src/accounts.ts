/**
 * Which accounts there are, as the watcher needs it: each is a folder of the agent's own (DESIGN §10.5), and the sessions of all of them
 * are watched, those of removed accounts too. Whose a session is, is told from where its file lies.
 *
 * How two sessions with one id are called is fixed by the conversations' piece, which has to find them again under that name: the first
 * account's keeps the id, every other is `<id>@<accountId>` (`rowsOf`).
 */
import { realpathSync } from "node:fs"
import { sep, resolve } from "node:path"
import { placesOf, readRowId, rowId, type Place } from "../../conversations/src/accounts.ts"
import type { AccountFolder } from "../../conversations/src/index.ts"
import type { FileEntry } from "./agent-files.ts"
import type { AccountsSource, AgentFolders, AgentKind } from "./ports.ts"

export { readRowId, rowId, type AccountFolder }

/** In no account's folder. */
export const NO_ACCOUNT = ""

const AGENTS = ["claude_code", "codex"] as const

/** An id in lower case, as the agents write theirs; what comes behind the `@` is an account's, and stays as it is. */
export function lowerId(id: string): string {
  const at = id.indexOf("@")
  return at < 0 ? id.toLowerCase() : id.slice(0, at).toLowerCase() + id.slice(at)
}

const under = (path: string, home: string) => path === home || path.startsWith(home.endsWith(sep) ? home : home + sep)
function homeWithoutLinks(home: string): string {
  try {
    return realpathSync(home)
  } catch {
    return home
  }
}

export class Places {
  readonly #folders: AgentFolders
  readonly #source?: AccountsSource
  #all: Record<AgentKind, (Place & { real: string })[]> = { claude_code: [], codex: [] }
  #key = ""

  constructor(folders: AgentFolders, source?: AccountsSource) {
    this.#folders = folders
    this.#source = source
    this.#take([])
  }

  /** Asks for the accounts again. Whether a folder came, went or became another account's. Throws when they can't be told: what was known stands. */
  refresh(): boolean {
    return this.#source ? this.#take(structuredClone(this.#source.folders()) as AccountFolder[]) : false
  }

  #take(accounts: AccountFolder[]): boolean {
    const homes = { ...this.#folders, accounts: { folders: () => accounts } }
    const all = { claude_code: placesOf(homes, "claude_code"), codex: placesOf(homes, "codex") }
    const key = JSON.stringify(AGENTS.map((a) => all[a].map((p) => [p.home, p.account?.accountId])))
    const changed = key !== this.#key
    const real = new Map(AGENTS.flatMap((a) => this.#all[a]).map((p) => [p.home, p.real]))
    for (const a of AGENTS) this.#all[a] = all[a].map((p) => ({ ...p, real: (!changed && real.get(p.home)) || homeWithoutLinks(p.home) }))
    this.#key = key
    return changed
  }

  homes(agent: AgentKind): string[] {
    return this.#all[agent].map((p) => p.home)
  }

  folders(): AgentFolders {
    return { claude: this.homes("claude_code"), codex: this.homes("codex") }
  }

  /** The account a folder of an agent's is. */
  at(agent: AgentKind, home: string): AccountFolder | undefined {
    return this.#all[agent].find((p) => p.home === home)?.account
  }

  /** The same as an id: `NO_ACCOUNT` for a folder that is no account's, undefined for one that isn't known. */
  idAt(agent: AgentKind, home: string | undefined): string | undefined {
    const p = this.#all[agent].find((x) => x.home === home)
    return p && (p.account?.accountId ?? NO_ACCOUNT)
  }

  /** Whose a path is that somebody told. */
  idOfPath(agent: AgentKind, path: string): string | undefined {
    const file = resolve(path)
    return this.idAt(agent, (this.#all[agent].find((p) => under(file, p.home)) ?? this.#all[agent].find((p) => under(file, p.real)))?.home)
  }

  byId(agent: AgentKind, accountId: string): AccountFolder | undefined {
    return this.#all[agent].find((p) => p.account?.accountId === accountId)?.account
  }

  /** Where in the accounts' order one stands; no account comes last. */
  order(agent: AgentKind, accountId: string): number {
    const i = this.#all[agent].findIndex((p) => p.account?.accountId === accountId)
    return i < 0 ? Infinity : i
  }

  /** The folder a new session of Claude Code starts with. */
  inUse(): string | undefined {
    let id: string | undefined
    try {
      id = this.#source?.inUseId?.("claude_code")
    } catch {
      /* the usual one */
    }
    const all = this.#all.claude_code
    return (all.find((p) => id !== undefined && p.account?.accountId === id) ?? all.find((p) => p.account?.usual) ?? all[0])?.home
  }
}

export interface NamedFile {
  id: string
  accountId: string
  file: FileEntry
  /** Another account has one with the same id. */
  twin: boolean
}

/**
 * What the files with one id are called. Of an account's, the one written last counts. One file that two accounts show (through a link)
 * is one, the first's. In a folder that is no account's it counts only when no account has it: there would be no name for it.
 */
export function rowsOf(files: FileEntry[], places: Places, now?: ReadonlySet<FileEntry>): NamedFile[] {
  const of = new Map<string, FileEntry>()
  for (const f of files) {
    const accountId = places.idAt(f.agent, f.home) ?? NO_ACCOUNT
    const had = of.get(accountId)
    // Of two written at the same moment the one that counted goes on counting.
    if (!had || f.mtimeMs > had.mtimeMs || (f.mtimeMs === had.mtimeMs && now?.has(f) && !now.has(had))) of.set(accountId, f)
  }
  const seen = new Set<string>()
  let all = [...of]
    .sort((a, b) => places.order(a[1].agent, a[0]) - places.order(b[1].agent, b[0]))
    .filter(([, f]) => !seen.has(f.file) && seen.add(f.file))
  if (all.length > 1) all = all.filter(([accountId]) => accountId !== NO_ACCOUNT)
  return all.map(([accountId, file], i) => ({ id: i === 0 ? file.sessionId : rowId(file.sessionId, accountId), accountId, file, twin: all.length > 1 }))
}

