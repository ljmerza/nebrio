/**
 * The agents' folders, one for each account, and the conversations in them: which there are, whose, and what each is called. What a
 * conversation says isn't read here.
 */
import { NO_ACCOUNT, Places, rowsOf, type AccountFolder, type NamedFile } from "../accounts.ts"
import { FileIndex, type FileEntry } from "../agent-files.ts"
import { errorName, type AccountsSource, type AgentFolders, type AgentKind, type Report } from "../ports.ts"

export class Folders {
  readonly #places: Places
  readonly #index: FileIndex
  readonly #report: Report
  #placesFailed = false
  /** An account came or went: every conversation may be called otherwise. */
  #moved = true

  constructor(folders: AgentFolders, accounts: AccountsSource | undefined, report: Report) {
    this.#places = new Places(folders, accounts)
    this.#index = new FileIndex(this.#places.folders())
    this.#report = report
  }

  /** Which accounts there are now. Whether that changed; when it can't be told, what was known stands (and is told once). */
  readAccounts(): boolean {
    let changed = false
    try {
      changed = this.#places.refresh()
      this.#placesFailed = false
    } catch (e) {
      if (!this.#placesFailed) this.#report({ kind: "scan_failed", what: "accounts", errorName: errorName(e) })
      this.#placesFailed = true
    }
    if (changed) {
      this.#moved = true
      this.#index.setFolders(this.#places.folders())
    }
    return changed
  }

  /** Looks for conversations that came and went. Gives the agents' ids to be gone through again; undefined when it couldn't look. */
  async read(): Promise<Set<string> | undefined> {
    try {
      const { added, removed } = await this.#index.refresh()
      const ids = new Set([...added, ...removed].map((e) => e.sessionId))
      if (this.#moved) for (const id of this.#index.ids()) ids.add(id)
      this.#moved = false
      return ids
    } catch (e) {
      this.#report({ kind: "scan_failed", what: "folders", errorName: errorName(e) })
      return undefined
    }
  }

  homes(agent: AgentKind): string[] {
    return this.#places.homes(agent)
  }

  /** Every file with this id of the agent's. */
  of(own: string): FileEntry[] {
    return this.#index.of(own)
  }

  /** What the files with one id are called now. `now`: those that count so far. */
  async named(own: string, now: ReadonlySet<FileEntry>): Promise<NamedFile[]> {
    const files = this.#index.of(own)
    // Which of several counts hangs on their times, and whether two are one on what they are now.
    if (files.length > 1) for (const e of files) await this.#index.restat(e.path)
    return rowsOf(this.#index.of(own), this.#places, now)
  }

  /** A file's size and time as they are now; undefined when it is gone. */
  again(file: FileEntry): Promise<FileEntry | undefined> {
    return this.#index.restat(file.path)
  }

  /** A file's first line says that it is another conversation's. */
  isOf(file: FileEntry, own: string): void {
    this.#index.rename(file, own)
  }

  // ---- Whose something is. `NO_ACCOUNT`: no account's; undefined: not known.

  accountAt(agent: AgentKind, home: string): AccountFolder | undefined {
    return this.#places.at(agent, home)
  }
  accountById(agent: AgentKind, accountId: string): AccountFolder | undefined {
    return this.#places.byId(agent, accountId)
  }
  idAt(agent: AgentKind, home: string | undefined): string | undefined {
    return this.#places.idAt(agent, home)
  }
  idOfPath(agent: AgentKind, path: string): string | undefined {
    return this.#places.idOfPath(agent, path)
  }
  idOfFile(e: FileEntry): string {
    return this.#places.idAt(e.agent, e.home) ?? NO_ACCOUNT
  }
  order(agent: AgentKind, accountId: string): number {
    return this.#places.order(agent, accountId)
  }
  /** The folder a new session of Claude Code starts with. */
  inUse(): string | undefined {
    return this.#places.inUse()
  }
}
