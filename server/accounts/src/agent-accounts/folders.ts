/**
 * Which accounts there are (`agent-folders/index.json`, the storage's and sealed): their ids, names, what each shares, which is the main one and
 * which is in use. Whose they are isn't in it. Here the list and the folders are brought together at a start: a folder no entry names was left by a
 * stop while an account was being made. It goes, unless an agent has written in it (DESIGN §10.5, "Making one").
 */
import type { SharedPart } from "../../../codec/src/index.ts"
import { ACCOUNTS_MOST } from "../limits.ts"
import { keyFolderOf } from "../../../storage/src/index.ts"
import type { AgentName, FolderEnv, Report, Storage } from "../ports.ts"
import { SHARED_NAMES } from "./paths.ts"

type FoldersOfAgent = ReturnType<Storage["agentFolders"]["of"]>
export type AgentEntry = { -readonly [K in keyof FoldersOfAgent]: FoldersOfAgent[K] }
export type Added = AgentEntry["added"][number]

export const AGENTS: readonly AgentName[] = ["claude_code", "codex"]

/** Two names a person couldn't tell apart are the same name. */
export function sameName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()
}

/** An account's folder, for whoever starts an agent or reads its conversations. */
export interface AccountFolder {
  agent: AgentName
  accountId: string
  name: string
  /** Absolute. */
  folder: string
  usual: boolean
  removed: boolean
  /** What it reads from the usual folder. Empty for the usual one. */
  follows: SharedPart[]
  /** Not an account: the folder of a key for Anthropic, by the provider that has the key (DESIGN §10.37). Nobody signs in there, and it is in no list. */
  runsOn?: string
}
/** The one variable each agent documents for its folder. */
export const FOLDER_VARIABLE: Record<AgentName, string> = { claude_code: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" }

/**
 * The accounts as the list on disk has them at this moment. It asks no agent anything, so whoever watches sessions, reads conversations or
 * runs Codex can have it before the rest of this part is there.
 */
export class AccountPlaces {
  readonly #storage: Pick<Storage, "agentFolders" | "folder">
  readonly #usual: Partial<Record<AgentName, string>>

  /** `usual`: each agent's own folder, absolute. An agent that isn't here has none. */
  constructor(o: { storage: Pick<Storage, "agentFolders" | "folder">; usual: Partial<Record<AgentName, string>> }) {
    this.#storage = o.storage
    this.#usual = o.usual
  }

  /** Every folder, those of removed accounts too: conversations are in all of them. */
  folders(agent?: AgentName): AccountFolder[] {
    return AGENTS.filter((a) => this.#usual[a] !== undefined && (agent === undefined || a === agent)).flatMap((a) => {
      const e = this.#storage.agentFolders.of(a)
      return [
        { agent: a, accountId: e.usual.accountId, name: e.usual.name, folder: this.#usual[a]!, usual: true, removed: false, follows: [] },
        ...e.added.map((x) => ({
          agent: a, accountId: x.accountId, name: x.name, folder: this.#storage.folder.abs(this.#storage.agentFolders.folderOf(a, x.accountId)), usual: false, removed: x.removedAt !== undefined,
          follows: x.shares.filter((s) => s.how === "follows").map((s) => s.part as SharedPart), ...(x.runsOn !== undefined ? { runsOn: x.runsOn } : {}),
        })),
      ]
    })
  }
  inUseId(agent: AgentName): string {
    return this.#storage.agentFolders.of(agent).inUseId
  }
  /**
   * What a start needs: the account in use at this moment, or the one named; undefined when that one was removed. `env` sets the
   * one variable for an added account and is empty for the usual folder, which is meant by not setting it.
   */
  startWith(agent: AgentName, accountId = this.inUseId(agent)): (AccountFolder & { env: FolderEnv }) | undefined {
    const f = this.folders(agent).find((x) => x.accountId === accountId && !x.removed)
    return f && { ...f, env: f.usual ? {} : { [FOLDER_VARIABLE[agent]]: f.folder } }
  }
}

export class AccountFolders {
  readonly #store: Storage["agentFolders"]
  readonly #folder: Storage["folder"]
  readonly #report: Report

  constructor(o: { storage: Pick<Storage, "agentFolders" | "folder">; report: Report }) {
    this.#store = o.storage.agentFolders
    this.#folder = o.storage.folder
    this.#report = o.report
  }

  get(agent: AgentName): Readonly<AgentEntry> {
    return this.#store.of(agent)
  }

  /** Changes one agent's entry. On disk before it returns; when it throws, nothing has changed. */
  change(agent: AgentName, fn: (e: AgentEntry) => void): Promise<void> {
    return this.#store.change(agent, fn)
  }

  /** In the state folder. */
  rel(agent: AgentName, accountId: string): string {
    return this.#store.folderOf(agent, accountId)
  }

  abs(agent: AgentName, accountId: string): string {
    return this.#folder.abs(this.rel(agent, accountId))
  }

  async there(agent: AgentName, accountId: string): Promise<boolean> {
    return (await this.#folder.info(this.rel(agent, accountId)).catch(() => null))?.kind === "folder"
  }

  make(agent: AgentName, accountId: string): Promise<void> {
    return this.#folder.ensureDir(this.rel(agent, accountId))
  }

  /** Only for one no agent has run in. Links in it are taken away themselves, never followed. */
  async unmake(agent: AgentName, accountId: string): Promise<void> {
    await this.#folder.removeTree(this.rel(agent, accountId)).catch(() => undefined)
  }

  async #dropEmpty(agent: AgentName): Promise<void> {
    for (const { accountId } of [...this.get(agent).added]) {
      if (!(await this.#untouched(agent, this.rel(agent, accountId)))) continue
      // The entry first: a stop in between leaves a folder no entry names, which goes at the next start.
      await this.change(agent, (e) => void (e.added = e.added.filter((a) => a.accountId !== accountId))).then(() => this.unmake(agent, accountId), () => this.#report({ kind: "store_failed", what: "accounts" }))
    }
  }

  /** Nothing is in it but what is shared: no agent has run there. */
  async #untouched(agent: AgentName, dir: string): Promise<boolean> {
    const names = await this.#folder.list(dir).catch(() => null)
    return names !== null && names.every((n) => SHARED_NAMES[agent].has(n))
  }

  /** Once, at the start, before anything asks an agent. */
  async open(): Promise<void> {
    if (this.#store.store.found === "changed" || this.#store.store.found === "damaged") this.#report({ kind: "agent_account", what: "changed_outside" })
    // Without its list the storage names every folder it finds; one that no agent ran in was left by a stop all the same.
    if (this.#store.store.found !== "file") for (const agent of AGENTS) await this.#dropEmpty(agent)
    for (const agent of AGENTS) {
      const top = this.rel(agent, "x").slice(0, -2)
      const loose: { id: string; at: number }[] = []
      for (const id of await this.#folder.list(top).catch(() => [])) {
        const dir = `${top}/${id}`
        const i = await this.#folder.info(dir).catch(() => null)
        if (i?.kind !== "folder" || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || this.get(agent).added.some((a) => a.accountId === id)) continue
        const runsOn = agent === "claude_code" ? keyFolderOf(id) : undefined
        if (await this.#untouched(agent, dir)) await this.#folder.removeTree(dir)
        else if (runsOn !== undefined) await this.change(agent, (x) => void x.added.push({ accountId: id, name: runsOn, shares: [], addedAt: Math.max(0, Math.floor(i.mtimeMs)), runsOn })).catch(() => this.#report({ kind: "store_failed", what: "accounts" }))
        else loose.push({ id, at: Math.max(0, Math.floor(i.mtimeMs)) })
      }
      loose.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
      for (const { id, at } of loose) {
        const e = this.get(agent)
        const listed = e.added.filter((a) => a.removedAt === undefined && a.runsOn === undefined)
        if (listed.length + 1 >= ACCOUNTS_MOST) {
          this.#report({ kind: "agent_account", what: "folder_not_listed" })
          break
        }
        const taken = new Set([e.usual, ...listed].map((a) => sameName(a.name)))
        let n = 1
        while (taken.has(`added ${n}`)) n++
        // What can't be written now is found again at the next start.
        await this.change(agent, (x) => void x.added.push({ accountId: id, name: `Added ${n}`, shares: [], addedAt: at })).catch(() => this.#report({ kind: "store_failed", what: "accounts" }))
      }
    }
  }
}
