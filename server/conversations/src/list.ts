/**
 * The conversations of all accounts together: for the list, the history and the search. What `listConversations` calls
 * a conversation, `findConversation` finds under that name, the same one each time.
 */
import type { SessionSummary } from "../../codec/src/index.ts"
import { accountFolderOf, hereOf, placesOf, rowId, type AccountHere, type Place } from "./accounts.ts"
import { conversationsIn } from "./agent-folders.ts"
import { eachOf } from "./few.ts"
import { confinedTo, fileFacts, filesBelow, firstLine } from "./inside.ts"
import { countsBefore, CODEX_DEEP, findConversation, listLessReach, reachesLess, safe, threadOf, type Homes, type KeptConversation } from "./locate.ts"
import { FIRST_LINE_BYTES, HISTORY_LIMITS } from "./limits.ts"
import { lineReaderFor, parseLine } from "./reader.ts"
import type { ConversationAt, Said } from "./said.ts"

export interface ListedConversation extends KeptConversation {
  /** What the messages call it: its own id, or `<id>@<accountId>` (`rowId`). `findConversation` takes it. */
  id: string
  /** Absent: it is in no account's folder. */
  account?: AccountHere
  /** Another account has one with the same id: say the account beside the name (`rowName`). */
  twin: boolean
}

type Found = KeptConversation & { place?: Place; file: string }

/** A helper of Codex's is a thread with a rollout like any other; only its first line says so. */
async function isHelperThread(file: string): Promise<boolean> {
  const text = await firstLine(file, FIRST_LINE_BYTES)
  const line = text === null ? null : parseLine(text)
  if (line === null || typeof line !== "object") return false
  try {
    return lineReaderFor("codex").read(line, 0).happenings.some((h) => h.k === "meta" && h.helperOf !== undefined)
  } catch {
    return false
  }
}

/** The conversations in one folder of an agent's: of two files with one id the one that counts, as `findConversation` takes it. */
async function filesIn(agent: ConversationAt["agent"], place: Place): Promise<Found[]> {
  const root = conversationsIn(agent, place.home)
  if (root === null) return []
  const files: ConversationAt[] = []
  for await (const { name, path } of filesBelow(root, agent === "codex" ? CODEX_DEEP : 1)) {
    // `agent-….jsonl` right beside Claude Code's conversations: a helper's, as old versions kept them.
    const sessionId = agent === "codex" ? threadOf(name) : name.startsWith("agent-") ? undefined : /^(.+)\.jsonl$/.exec(name)?.[1]
    if (sessionId !== undefined && safe(sessionId)) files.push({ agent, sessionId, path })
  }
  const all = await eachOf(files, HISTORY_LIMITS.atOnce, (at) => found(at, place))
  const byId = new Map<string, Found>()
  for (const f of all) {
    const had = f && byId.get(f.at.sessionId)
    // Codex's come with the latest folder first, and there the first is taken.
    if (f && (!had || (agent === "claude_code" && countsBefore({ path: f.at.path, mtimeMs: f.lastWrittenAt }, { path: had.at.path, mtimeMs: had.lastWrittenAt })))) byId.set(f.at.sessionId, f)
  }
  if (agent === "claude_code") return [...byId.values()]
  const sessions = await eachOf(byId.values(), HISTORY_LIMITS.atOnce, async (f) => ((await isHelperThread(f.at.path)) ? [] : [f]))
  return sessions.flat()
}

async function found(at: ConversationAt, place?: Place): Promise<Found | null> {
  const facts = await fileFacts(at.path)
  if (!facts?.isFile) return null
  return { at, lastWrittenAt: Math.round(facts.mtimeMs), bytes: facts.size, file: facts.file, ...(place ? { place } : {}) }
}

/** `same`: all there are of one id, in the order of their places. One file that two accounts show (through a link) is one. */
function rowsOf(same: Found[]): ListedConversation[] {
  const seen = new Set<string>()
  const all = same.filter((f) => !seen.has(f.file) && seen.add(f.file))
  // Two folders that are no account's: only the first is ever found.
  const told = all.filter((f, i) => i === 0 || f.place?.account !== undefined)
  return told.map(({ at, lastWrittenAt, bytes, place }, i) => {
    const account = place?.account
    return { at, lastWrittenAt, bytes, id: i === 0 ? at.sessionId : rowId(at.sessionId, account!.accountId), ...(account ? { account: hereOf(account) } : {}), twin: told.length > 1 }
  })
}

const lastWrittenFirst = (a: ListedConversation, b: ListedConversation): number => b.lastWrittenAt - a.lastWrittenAt || (a.id < b.id ? -1 : 1)

/** All there are of one id, in the accounts' order: the first is the one its bare id means. */
export async function findConversations(homes: Homes, agent: ConversationAt["agent"], sessionId: string): Promise<ListedConversation[]> {
  if (!safe(sessionId)) return []
  if (await reachesLess(homes, sessionId)) {
    const at = await findConversation(homes, agent, sessionId)
    const f = at && (await found(at))
    return f ? rowsOf([f]) : []
  }
  const same: Found[] = []
  for (const place of placesOf(homes, agent)) {
    const at = await findConversation(only(place, agent), agent, sessionId)
    const f = at && (await found(at, place))
    if (f) same.push(f)
  }
  return rowsOf(same)
}

const only = (place: Place, agent: ConversationAt["agent"]): Homes => (agent === "codex" ? { claude: [], codex: [place.home] } : { claude: [place.home], codex: [] })

/**
 * Every session's conversation, the one written last first: of all accounts, removed ones too, of the folders that are no account's, and
 * of the sessions that reach less. Only names, sizes and times are looked at, and the first line of Codex's.
 */
export async function listConversations(homes: Homes): Promise<ListedConversation[]> {
  const out: ListedConversation[] = homes.lessReach ? (await listLessReach(homes.lessReach)).map((k) => ({ ...k, id: k.at.sessionId, twin: false })) : []
  for (const agent of ["claude_code", "codex"] as const) {
    const all: Found[] = []
    for (const place of placesOf(homes, agent)) all.push(...(await filesIn(agent, place)))
    const ordinary = await eachOf(Map.groupBy(all, (f) => f.at.sessionId), HISTORY_LIMITS.atOnce, async ([sessionId, same]) => ((await reachesLess(homes, sessionId)) ? [] : rowsOf(same)))
    out.push(...ordinary.flat())
  }
  return out.sort(lastWrittenFirst)
}

/**
 * `SessionSummary.cameFrom` for a conversation that began as a copy of another, as its file says: `moved_account` when that one lies in
 * another account, else `copied`. That the old one was *left* for this one isn't in any file; only whoever moved it can say so.
 */
export async function cameFrom(homes: Homes, at: ConversationAt, said: Said): Promise<SessionSummary["cameFrom"]> {
  const from = said.copiedFrom
  // Written where a container writes, it can't send the person to another session.
  if (from === undefined || !safe(from) || confinedTo(at.path) !== null) return undefined
  const mine = accountFolderOf(homes, at)?.accountId
  const all = await findConversations(homes, at.agent, from)
  const here = all.find((c) => c.account?.accountId === mine)
  if (here) return { sessionId: here.id, how: "copied" }
  const there = mine === undefined ? undefined : all.find((c) => c.account !== undefined)
  return there ? { sessionId: there.id, how: "moved_account" } : { sessionId: from, how: "copied" }
}
