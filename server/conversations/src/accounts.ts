/**
 * Several accounts: each is a configuration folder of the agent's own (DESIGN §10.5), and conversations lie in all of
 * them, those of removed accounts too. Here: which folders there are, whose a conversation is, and what tells two with one id apart.
 *
 * - Whose a conversation is, is told from where its file lies, never kept beside it: a path kept from before accounts were there is
 *   told rightly too, and a new name counts at once.
 * - Paths in an agent's folder come from `conversationsIn` (`agent-folders.ts`): conversations only. Anything else there, a sign-in
 *   before all, has no way in from here (TS-15); `inside.ts` refuses it once more where files are opened.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import type { SessionSummary, ShortText } from "../../codec/src/index.ts"
import { conversationsIn } from "./agent-folders.ts"
import { shortText } from "./guard.ts"
import { confinedTo } from "./inside.ts"
import type { Homes } from "./locate.ts"
import { SHORT } from "./limits.ts"
import type { AccountFolder } from "./ports.ts"
import type { ConversationAt } from "./said.ts"

type Agent = ConversationAt["agent"]

/** `SessionSummary.account`. */
export type AccountOfSession = NonNullable<SessionSummary["account"]>
/** With `removed` when it is off the list; the message has no place for that, so leave it out there. */
export type AccountHere = AccountOfSession & { removed?: true }

export interface Place {
  home: string
  account?: AccountFolder
}

/** Every folder an agent's conversations are in: the accounts' in their order, then those that are no account's. */
export function placesOf(homes: Homes, agent: Agent): Place[] {
  const out = new Map<string, Place>()
  for (const f of homes.accounts?.folders(agent) ?? []) {
    const home = path.resolve(f.folder)
    if (f.agent === agent && !out.has(home)) out.set(home, { home, account: f })
  }
  for (const h of agent === "codex" ? homes.codex : homes.claude) {
    const home = path.resolve(h)
    if (!out.has(home)) out.set(home, { home })
  }
  return [...out.values()]
}

/** The account's folder this conversation (or a helper's) lies in. */
export function accountFolderOf(homes: Homes | undefined, at: ConversationAt): AccountFolder | undefined {
  if (!homes?.accounts || confinedTo(at.path) !== null) return undefined
  const file = path.resolve(at.path)
  const places = placesOf(homes, at.agent).filter((p) => p.account)
  const holds = (home: string): boolean => {
    const root = conversationsIn(at.agent, home)
    return root !== null && file.startsWith(root + path.sep)
  }
  // By name first; else the folder is a link (a person's `~/.claude` may be one) and the path was told without it.
  return (places.find((p) => holds(p.home)) ?? places.find((p) => holds(homeWithoutLinks(p.home))))?.account
}

function homeWithoutLinks(home: string): string {
  try {
    return fs.realpathSync(home)
  } catch {
    return home
  }
}

export const hereOf = (f: AccountFolder): AccountHere => ({ accountId: f.accountId, name: f.name, ...(f.removed ? { removed: true as const } : {}) })

/**
 * Whose a conversation is, by where it lies. Undefined: in no account's folder (one that reaches less, a server without accounts).
 * A session that runs with a provider lies in an account's folder all the same: whoever fills the summary leaves it out there.
 */
export function accountOf(homes: Homes, at: ConversationAt): AccountHere | undefined {
  const f = accountFolderOf(homes, at)
  return f && hereOf(f)
}

/**
 * What the messages call a conversation. Its own id, as ever; only where another account has one with the same id, all but the first of
 * them (in the accounts' order) are called `<id>@<accountId>`. No agent's id has an `@` in it.
 */
export const rowId = (sessionId: string, accountId: string): string => `${sessionId}@${accountId}`

/** `<id>` or `<id>@<accountId>`, taken apart. Whether the ids are ones to look for is judged by whoever looks. */
export function readRowId(id: string): { sessionId: string; accountId?: string } {
  const i = id.indexOf("@")
  return i < 0 ? { sessionId: id } : { sessionId: id.slice(0, i), accountId: id.slice(i + 1) }
}

/** A row's name, guarded; with its account's behind it, uncut, where two have the same id: `Fix the importer (Work)`. */
export function rowName(name: string, account?: string, max: number = SHORT.name): ShortText {
  if (account === undefined) return shortText(name, max)
  const behind = shortText(account, SHORT.account)
  const end = ` (${behind.text})`
  const front = shortText(name, max - end.length)
  return { text: front.text + end, cut: front.cut || behind.cut, covered: front.covered || behind.covered, cleaned: front.cleaned || behind.cleaned }
}
