/**
 * Where the agents keep their conversation files (recorded). Only folders the
 * host names are looked in; nothing searches the disk.
 *
 * - Claude Code: `<config>/projects/<folder>/<session id>.jsonl`; a helper's own file is under
 *   `<folder>/<session id>/subagents/` (also inside `workflows/<run id>/`) as `agent-<helper id>.jsonl`; a workflow's
 *   journal is `<folder>/<session id>/subagents/workflows/<run id>/journal.jsonl`.
 * - Codex: `<home>/sessions/<y>/<m>/<d>/rollout-<time>-<thread id>.jsonl`; a helper is a thread with a rollout of its own.
 */
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { accountFolderOf, placesOf, readRowId } from "./accounts.ts"
import { conversationsIn } from "./agent-folders.ts"
import { confinedTo, fileFacts, filesBelow, folderBudget, listFolder, readSmall } from "./inside.ts"
import { HELPER_NOTE_BYTES } from "./limits.ts"
import type { AccountPlaces } from "./ports.ts"
import type { ConversationAt } from "./said.ts"

export interface Homes {
  /** Claude Code's configuration folders (each holding `projects/`). */
  claude: string[]
  /** Codex's homes (each holding `sessions/`). */
  codex: string[]
  /** The conversations of isolated sessions that reach less. Absent: none are looked for. */
  lessReach?: LessReachPlace
  /**
   * The folders of all accounts, removed ones too: `AccountPlaces` (`ports.ts`). Asked anew each time, so an
   * account added a moment ago counts. `claude` and `codex` are then only for folders that are no account's. Absent: there are only those.
   */
  accounts?: AccountPlaces
}

/**
 * Where the conversations of isolated sessions that reach less are kept (STORAGE.md §2.9): in
 * `<folder>/<sessionId>/agent/`, which is the agent's own configuration folder in the container (with `projects/`, or
 * `sessions/` for Codex). The agent itself doesn't find them there.
 */
export interface LessReachPlace {
  /** `<state folder>/less-reach`, handed in by the server's main part. */
  folder: string
  /** What the session's record says; undefined when there is none, it can't be read, or the session doesn't reach less. */
  record?: (sessionId: string) => LessReachRecord | undefined
}

export interface LessReachRecord {
  agent?: ConversationAt["agent"]
  /** The session in whose folder it stands, when the conversation got a new id there (`/clear`). Absent: its own. */
  keptWith?: string
}

export interface KeptConversation {
  at: ConversationAt
  lastWrittenAt: number
  bytes: number
}

const ONE_PATH_PART = /^[A-Za-z0-9_.-]{1,128}$/
export const safe = (id: string): boolean => ONE_PATH_PART.test(id) && !id.startsWith(".")

/**
 * Which of two files with one session's id counts. A copied projects folder has the same ids, and an agent only adds to the file it is working in: so the
 * one written later has all that was said. Of two written in the same millisecond, always the same one, whatever order the disk names them in: a list and a
 * search that chose differently would show one conversation and open another.
 */
export const countsBefore = (a: { path: string; mtimeMs: number }, b: { path: string; mtimeMs: number }): boolean => {
  const later = Math.round(a.mtimeMs) - Math.round(b.mtimeMs)
  return later === 0 ? a.path < b.path : later > 0
}

/** A Claude Code conversation by its session id. */
export async function findClaude(homes: string[], sessionId: string): Promise<string | null> {
  if (!safe(sessionId)) return null
  for (const home of homes) {
    const projects = conversationsIn("claude_code", home)
    if (projects === null) continue
    const budget = folderBudget(projects)
    let best: { path: string; mtimeMs: number } | null = null
    for (const p of await listFolder(projects)) {
      if (!p.dir) continue
      if (budget.left-- <= 0) break
      const f = path.join(projects, p.name, `${sessionId}.jsonl`)
      const facts = await fileFacts(f)
      if (!facts?.isFile) continue
      const one = { path: f, mtimeMs: facts.mtimeMs }
      if (!best || countsBefore(one, best)) best = one
    }
    if (best) return best.path
  }
  return null
}

/** A file of Codex's by its name, `rollout-<time>-<thread id>.jsonl`, the time as `2027-03-04T09-00-00`: which thread's it is. */
export const threadOf = (name: string): string | undefined => /^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-(.+)\.jsonl$/.exec(name)?.[1]
/** Codex's files stand under their year, month and day. */
export const CODEX_DEEP = 3

/** A Codex rollout by its thread id, the latest there is. Only the name's two ends are asked for: how it writes the time isn't known for certain. */
export async function findCodex(homes: string[], threadId: string): Promise<string | null> {
  if (!safe(threadId)) return null
  for (const home of homes) {
    const root = conversationsIn("codex", home)
    if (root === null) continue
    for await (const f of filesBelow(root, CODEX_DEEP)) if (f.name.startsWith("rollout-") && f.name.endsWith(`-${threadId}.jsonl`) && (await fileFacts(f.path))?.isFile) return f.path
  }
  return null
}

/**
 * The one place for a session that reaches less (none when its record names no session), or null for any other
 * session. It counts as one that does as soon as its record or its folder says so: then its conversation is looked for
 * nowhere else, though it isn't there yet.
 */
async function lessReachHomes(place: LessReachPlace, sessionId: string): Promise<string[] | null> {
  const record = place.record?.(sessionId)
  const keeper = record?.keptWith ?? sessionId
  if (!safe(keeper)) return []
  const home = path.join(place.folder, keeper, "agent")
  if (record) return [home]
  try {
    await fsp.lstat(home)
  } catch (e) {
    // Only a folder that surely isn't there makes it an ordinary session.
    const code = (e as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ENOTDIR") return null
  }
  return [home]
}

/** Whether it is a session that reaches less, so that one with its id in an account isn't it. */
export async function reachesLess(homes: Homes, sessionId: string): Promise<boolean> {
  return homes.lessReach !== undefined && (await lessReachHomes(homes.lessReach, sessionId)) !== null
}

/**
 * A session's conversation, wherever it is kept. One that reaches less is never looked for among the agent's own.
 *
 * `id` is the session's id, or what `listConversations` calls it (`<id>@<accountId>`). `accountId`: the account its record
 * names; then it is looked for there and nowhere else. Without one it is the first account's that has it, whoever wrote last.
 */
export async function findConversation(homes: Homes, agent: ConversationAt["agent"], id: string, o: { accountId?: string } = {}): Promise<ConversationAt | null> {
  const { sessionId, accountId = o.accountId } = readRowId(id)
  if (!safe(sessionId) || (o.accountId !== undefined && o.accountId !== accountId)) return null
  const less = homes.lessReach ? await lessReachHomes(homes.lessReach, sessionId) : null
  if (less && accountId !== undefined) return null
  const own = (): string[] => placesOf(homes, agent).filter((p) => accountId === undefined || p.account?.accountId === accountId).map((p) => p.home)
  const p = agent === "codex" ? await findCodex(less ?? own(), sessionId) : await findClaude(less ?? own(), sessionId)
  return p ? { agent, sessionId, path: p } : null
}

/** Every session's id for which there is a file in this agent's folder. */
async function idsIn(home: string): Promise<Set<string>> {
  const ids = new Set<string>()
  const budget = folderBudget(home)
  for await (const { name, file } of filesBelow(path.join(home, "projects"), 1, { budget })) if (file && name.endsWith(".jsonl")) ids.add(name.slice(0, -".jsonl".length))
  for await (const { name, file } of filesBelow(path.join(home, "sessions"), CODEX_DEEP, { budget })) {
    const id = file ? threadOf(name) : undefined
    if (id !== undefined) ids.add(id)
  }
  return ids
}

/**
 * The conversations kept under `less-reach/`, the one written last first: for the history, and as candidates for a
 * search. A folder speaks for its own session; a file in it under another id is given only when that one's record says that
 * it is kept there, for whoever works in the container can write any name.
 */
export async function listLessReach(place: LessReachPlace): Promise<KeptConversation[]> {
  const out: KeptConversation[] = []
  const homes: Homes = { claude: [], codex: [], lessReach: place }
  for (const d of await listFolder(place.folder)) {
    if (!d.dir || !safe(d.name)) continue
    const ids = new Set([d.name])
    if (place.record) for (const id of await idsIn(path.join(place.folder, d.name, "agent"))) if (safe(id)) ids.add(id)
    for (const id of ids) {
      const record = place.record?.(id)
      if ((record?.keptWith ?? id) !== d.name) continue
      for (const agent of record?.agent ? [record.agent] : (["claude_code", "codex"] as const)) {
        const at = await findConversation(homes, agent, id)
        const facts = at ? await fileFacts(at.path) : null
        if (!at || !facts) continue
        out.push({ at, lastWrittenAt: Math.round(facts.mtimeMs), bytes: facts.size })
        break
      }
    }
  }
  return out.sort((a, b) => b.lastWrittenAt - a.lastWrittenAt || (a.at.sessionId < b.at.sessionId ? -1 : 1))
}

/** A helper's own conversation, from its parent's. */
export async function findHelper(parent: ConversationAt, helperId: string, homes?: Homes): Promise<ConversationAt | null> {
  if (!safe(helperId)) return null
  if (parent.agent === "codex") {
    // One that reaches less has its helpers beside it: a thread of the person's own that its file names isn't one.
    const less = confinedTo(parent.path)
    // Nor is one of another account's, though it may have the same id there.
    const account = accountFolderOf(homes, parent)
    const roots = less !== null ? [less] : account ? [account.folder] : homes?.codex.length ? homes.codex : [codexHomeOf(parent.path)].filter((x): x is string => !!x)
    const p = await findCodex(roots, helperId)
    return p ? { agent: "codex", sessionId: helperId, path: p } : null
  }
  // The id is the agent's own (`a41…`); a file's name (`agent-a41…`) is taken too.
  const want = helperId.startsWith("agent-") ? `${helperId}.jsonl` : `agent-${helperId}.jsonl`
  const base = helpersOf(parent)
  for await (const f of filesBelow(base, HELPERS_DEEP, { onTheWay: true })) {
    if (f.name === want && (f.file || confinedTo(base) === null)) return { agent: "claude_code", sessionId: helperId, path: f.path }
  }
  return null
}

/** Where Claude Code keeps the files of a session's helpers: here, and in `workflows/<run id>/`, two folders further down. */
export const helpersOf = (session: ConversationAt): string => path.join(path.dirname(session.path), session.sessionId, "subagents")
const HELPERS_DEEP = 2

/** The files of all helpers of a Claude Code session, those of its workflows among them, by their names. */
export async function claudeHelperFiles(session: ConversationAt): Promise<string[]> {
  const files: string[] = []
  for await (const f of filesBelow(helpersOf(session), HELPERS_DEEP, { onTheWay: true })) if (f.file && /^agent-[\w-]+\.jsonl$/.test(f.name)) files.push(f.path)
  return files.sort()
}

/** `<home>/sessions/y/m/d/rollout-….jsonl` → `<home>`. */
export function codexHomeOf(rollout: string): string | null {
  const parts = rollout.split(path.sep)
  const i = parts.lastIndexOf("sessions")
  return i > 0 ? parts.slice(0, i).join(path.sep) || path.sep : null
}

/** A Claude Code workflow's journal. */
export function journalOf(parent: ConversationAt, runId: string): string | null {
  if (parent.agent !== "claude_code" || !safe(runId)) return null
  return path.join(helpersOf(parent), "workflows", runId, "journal.jsonl")
}

export interface HelperMeta {
  description?: string
  agentType?: string
  toolUseId?: string
  /** The helper that started it (rarely written), how deep it stands (1: the session's own), and whether it began as a copy. */
  parentAgentId?: string
  spawnDepth?: number
  isFork?: boolean
}

/** A Claude Code helper's `.meta.json` beside its file: what it was asked to do, and who started it. */
export async function helperMeta(helperFile: string): Promise<HelperMeta | null> {
  const meta = helperFile.replace(/\.jsonl$/, ".meta.json")
  try {
    const text = await readSmall(meta, HELPER_NOTE_BYTES)
    if (text === null || text.length > HELPER_NOTE_BYTES) return null
    const j = JSON.parse(text) as Record<string, unknown>
    const words = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)
    return {
      description: words(j.description),
      agentType: words(j.agentType),
      toolUseId: words(j.toolUseId),
      parentAgentId: words(j.parentAgentId),
      spawnDepth: typeof j.spawnDepth === "number" ? j.spawnDepth : undefined,
      isFork: j.isFork === true,
    }
  } catch {
    return null
  }
}
