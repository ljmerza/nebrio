/**
 * `agent-folders/index.json` (0600, sealed; STORAGE §2.9, DESIGN §10.5): the accounts' names, which is the main one and which is
 * in use, for each agent. Whose an account is stands nowhere on disk, and nothing here opens a file in an account's folder.
 *
 * Missing → only the usual folder; folders of added accounts that are there are listed anew as "Added 1", "Added 2"… by the
 * names of the folders. Damaged or wrongly sealed → the same, the usual one in use.
 */
import type { AgentFoldersFile } from "../../../../contract/ts/storage.ts"
import { OverFile } from "../json-store.ts"
import { SealedStore } from "../sealed-store.ts"
import type { SealKey } from "../seal.ts"
import type { StateFolder } from "../state-folder.ts"
import { agentFoldersShape } from "../shapes.ts"

export const AGENT_FOLDERS = "agent-folders"
export const AGENT_FOLDERS_INDEX = "agent-folders/index.json"

export type FoldersOfAgent = AgentFoldersFile["agents"][number]

/** The agents that can have more than one account, by the alphabet, and the id and name the usual folder begins with. */
const AGENTS = [
  { agent: "claude_code", usual: { accountId: "ac-usual", name: "Usual" } },
  { agent: "codex", usual: { accountId: "cx-usual", name: "Usual" } },
] as const

/** A folder that can be an account's: our ids are plain. */
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * How the folder of a key for Anthropic is called (DESIGN §10.37): by the provider's id behind this. So it is told from an account's by its name alone,
 * and without the index too nobody is ever offered to sign in there.
 */
const KEY_FOLDER = "key-"
export const keyFolderId = (providerId: string): string => `${KEY_FOLDER}${providerId}`
export const keyFolderOf = (accountId: string): string | undefined => (accountId.startsWith(KEY_FOLDER) ? accountId.slice(KEY_FOLDER.length) || undefined : undefined)

/** What is known without the index: the usual folder, and the added ones by their folders. */
async function fromFolders(folder: StateFolder): Promise<AgentFoldersFile> {
  const agents: FoldersOfAgent[] = []
  for (const { agent, usual } of AGENTS) {
    const added: FoldersOfAgent["added"] = []
    for (const accountId of await folder.list(`${AGENT_FOLDERS}/${agent}`).catch(() => [])) {
      const i = ACCOUNT_ID.test(accountId) ? await folder.info(`${AGENT_FOLDERS}/${agent}/${accountId}`).catch(() => null) : null
      if (i?.kind !== "folder") continue
      const runsOn = keyFolderOf(accountId)
      const addedAt = Math.floor(i.mtimeMs)
      added.push(runsOn !== undefined ? { accountId, name: runsOn, shares: [], addedAt, runsOn } : { accountId, name: `Added ${added.filter((a) => a.runsOn === undefined).length + 1}`, shares: [], addedAt })
    }
    if (added.length > 0) agents.push({ agent, mainId: usual.accountId, inUseId: usual.accountId, usual: { ...usual }, added })
  }
  return { format: 1, agents, seal: "" }
}

export class AgentFoldersStore extends OverFile<SealedStore<AgentFoldersFile>> {
  static async open(folder: StateFolder, key: SealKey): Promise<AgentFoldersStore> {
    const store = await SealedStore.open<AgentFoldersFile>(folder, key, {
      file: AGENT_FOLDERS_INDEX,
      shape: agentFoldersShape,
      begin: () => fromFolders(folder),
      narrow: () => fromFolders(folder),
    })
    // The names given just now stay with their folders from here on.
    if (store.found === "missing" && store.get().agents.length > 0) await store.rewrite().catch(() => {})
    return new AgentFoldersStore(store)
  }

  /** An agent's accounts; one without an entry has only its usual folder. */
  of(agent: FoldersOfAgent["agent"]): Readonly<FoldersOfAgent> {
    const { usual } = AGENTS.find((a) => a.agent === agent)!
    return this.store.get().agents.find((a) => a.agent === agent) ?? { agent, mainId: usual.accountId, inUseId: usual.accountId, usual: { ...usual }, added: [] }
  }

  /** Changes one agent's entry, made if there is none. Resolves once on disk. */
  change<R>(agent: FoldersOfAgent["agent"], fn: (a: FoldersOfAgent) => R): Promise<R> {
    const first = structuredClone(this.of(agent)) as FoldersOfAgent
    return this.store.update((d) => {
      let a = d.agents.find((x) => x.agent === agent)
      if (!a) d.agents.push((a = first))
      return fn(a)
    })
  }

  /** The folder of an added account. Never one an agent signs in from: those paths the accounts' own piece gives out. */
  folderOf(agent: FoldersOfAgent["agent"], accountId: string): string {
    if (!ACCOUNT_ID.test(accountId)) throw new Error("not an account's id")
    return `${AGENT_FOLDERS}/${agent}/${accountId}`
  }
}
