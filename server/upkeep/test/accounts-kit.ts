/** Made-up accounts: folders under a scratch home, one in use, as the piece that keeps the accounts would give them. */
import { mkdirSync, promises as fsp, realpathSync } from "node:fs"
import { basename, join } from "node:path"
import type { AccountFolder, AccountFolders, AccountPaths } from "../src/ports.ts"
import type { SharedPart } from "../../codec/src/index.ts"
import type { AgentKind } from "../src/ports.ts"
import type { AgentPlaces } from "../src/setup/common.ts"

/** Paths in an agent's folder, none that is or leads to a sign-in's file. */
const checked = (path: string): string => {
  let real = path
  try {
    real = realpathSync(path)
  } catch {
    // Nothing there yet.
  }
  if ([path, real].some((p) => [".credentials.json", "auth.json"].includes(basename(p)))) throw new Error("a sign-in")
  return path
}
export const FAKE_PATHS: AccountPaths = {
  path: (_agent, folder, rel) => checked(join(folder, rel)),
  realPath: async (_agent, folder, rel) => fsp.realpath(checked(join(folder, rel))),
}

export class FakeAccounts implements AccountFolders {
  readonly state: string
  readonly #lists: Record<AgentKind, AccountFolder[]>
  readonly #inUse: Record<AgentKind, string>
  /** Every question asked, in order: for tests that look at what was looked at. */
  asked = 0

  constructor(root: string, places: AgentPlaces) {
    this.state = join(root, "state")
    const usual = (folder: string): AccountFolder => ({ accountId: "ac-usual", name: "Usual", folder, usual: true, removed: false, follows: [], env: {} })
    this.#lists = { claude_code: [usual(places.claudeConfigDir)], codex: [usual(places.codexHome)] }
    this.#inUse = { claude_code: "ac-usual", codex: "ac-usual" }
  }
  /** Makes the folder, as the accounts do before it asks for the shared parts. */
  folderFor(agent: AgentKind, id: string): string {
    const folder = join(this.state, "agent-folders", agent, id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    return folder
  }
  add(agent: AgentKind, id: string, name: string, follows: SharedPart[] = []): AccountFolder {
    const folder = this.folderFor(agent, id)
    const a: AccountFolder = { accountId: id, name, folder, usual: false, removed: false, follows, env: { [agent === "claude_code" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME"]: folder } }
    this.#lists[agent].push(a)
    return a
  }
  use(agent: AgentKind, id: string): void {
    this.#inUse[agent] = id
  }
  remove(agent: AgentKind, id: string): void {
    const a = this.#lists[agent].find((x) => x.accountId === id)!
    a.removed = true
    a.env = {}
    if (this.#inUse[agent] === id) this.#inUse[agent] = "ac-usual"
  }
  list(agent: AgentKind): AccountFolder[] {
    this.asked++
    return this.#lists[agent].map((a) => ({ ...a }))
  }
  inUseId(agent: AgentKind): string {
    return this.#inUse[agent]
  }
}
