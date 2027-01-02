/**
 * The agents' own files, as far as the watcher needs them: which conversations exist (and which are a person's), which
 * Claude Code processes are registered (`sessions/<pid>.json`), its background jobs (`jobs/<id>/state.json`) and the
 * pull requests' cache. What a conversation *says* is the reader's (`Conversations`); this only finds files, stats
 * them and peeks at a file's first lines to tell a person's session from a helper's or a program's.
 *
 * Folders are listed again only when their own modification time changes, so an idle computer costs one `stat` per folder per round.
 *
 * There may be several of an agent's folders, one for each account, and they change while the server runs. Everything is
 * opened through `agent-path.ts`, so that no sign-in ever is.
 */
import { setImmediate } from "node:timers/promises"
import { stat } from "node:fs/promises"
import { join, basename, resolve } from "node:path"
import { conversationsIn } from "../../conversations/src/agent-folders.ts"
import { beginningOf, claudeOwn, listDir, readText, realPlace } from "./agent-path.ts"
import { isUuid } from "./computer.ts"
import { HEAD_BYTES_AT_ONCE, HEAD_BYTES_MOST, HEAD_LINES_MOST, LISTING_YIELDS_EVERY } from "./limits.ts"
import type { AgentFolders, AgentKind } from "./ports.ts"

export interface FileEntry {
  agent: AgentKind
  /** From the file's name; for Codex confirmed by its first line when that has been read. */
  sessionId: string
  path: string
  mtimeMs: number
  size: number
  /** The agent's folder it lies in. */
  home: string
  /** Which file it is, whatever it is called: two names of one give the same. */
  file: string
  /** When it was made, where the disk says that. */
  bornAt?: number
}

// ---------------------------------------------------------------------------------------------------------------------
// Listing conversation files, folder by folder, again only where a folder changed.

interface DirState {
  mtimeMs: number
  names: Set<string>
}

export interface IndexChanges {
  added: FileEntry[]
  removed: FileEntry[]
}

export class FileIndex {
  #folders: AgentFolders
  /** The folders walked last, each with the agent's folder it is in. */
  #roots = new Map<string, string>()
  readonly #dirs = new Map<string, DirState>()
  readonly #files = new Map<string, FileEntry>()
  readonly #byId = new Map<string, Set<FileEntry>>()
  #work = 0
  /** What the last look cost. */
  lastCost = { stats: 0, listings: 0, fileStats: 0 }

  constructor(folders: AgentFolders) {
    this.#folders = folders
  }

  /** Other folders from the next look on; what lies in one that isn't there any more is then told as removed. */
  setFolders(folders: AgentFolders): void {
    this.#folders = folders
  }

  /** Every file with this id. */
  of(sessionId: string): FileEntry[] {
    return [...(this.#byId.get(sessionId) ?? [])]
  }

  /** The ids there are. */
  ids(): string[] {
    return [...this.#byId.keys()]
  }

  /** A file's first line says that it is another conversation's. */
  rename(e: FileEntry, sessionId: string): void {
    this.#drop(e)
    e.sessionId = sessionId
    this.#keep(e)
  }

  #keep(e: FileEntry): void {
    this.#files.set(e.path, e)
    const same = this.#byId.get(e.sessionId)
    if (same) same.add(e)
    else this.#byId.set(e.sessionId, new Set([e]))
  }
  #drop(e: FileEntry): void {
    this.#files.delete(e.path)
    const same = this.#byId.get(e.sessionId)
    same?.delete(e)
    if (same?.size === 0) this.#byId.delete(e.sessionId)
  }

  entries(): IterableIterator<FileEntry> {
    return this.#files.values()
  }
  get(path: string): FileEntry | undefined {
    return this.#files.get(path)
  }
  size(): number {
    return this.#files.size
  }

  /** Looks at every folder; lists again those that changed. */
  async refresh(): Promise<IndexChanges> {
    const changes: IndexChanges = { added: [], removed: [] }
    this.lastCost = { stats: 0, listings: 0, fileStats: 0 }
    const roots = new Map<string, string>()
    const walks: [string, number, AgentKind, string][] = []
    for (const [agent, homes, depth] of [["claude_code", this.#folders.claude, 1], ["codex", this.#folders.codex, 3]] as const) {
      for (const h of homes) {
        const home = resolve(h)
        const root = conversationsIn(agent, home)
        if (root === null || roots.has(root)) continue
        roots.set(root, home)
        walks.push([root, depth, agent, home])
      }
    }
    for (const root of this.#roots.keys()) if (!roots.has(root)) this.#forgetUnder(root, changes)
    this.#roots = roots
    for (const [root, depth, agent, home] of walks) await this.#walk(root, depth, agent, home, changes)
    return changes
  }

  /** Stats one file again (its size and time). Gone: `undefined`; that it was removed is told by the next look at its folder. */
  async restat(path: string): Promise<FileEntry | undefined> {
    const e = this.#files.get(path)
    if (!e) return undefined
    try {
      const s = await stat(path)
      e.mtimeMs = s.mtimeMs
      e.size = s.size
      e.file = `${s.dev}:${s.ino}`
      return e
    } catch {
      return undefined
    }
  }

  async #walk(dir: string, depth: number, agent: AgentKind, home: string, changes: IndexChanges): Promise<void> {
    let s
    this.lastCost.stats++
    try {
      s = await stat(dir)
    } catch {
      this.#forgetUnder(dir, changes)
      return
    }
    if (!s.isDirectory()) return
    const known = this.#dirs.get(dir)
    let names: Set<string>
    if (known && known.mtimeMs === s.mtimeMs) {
      names = known.names
    } else {
      this.lastCost.listings++
      let list: import("node:fs").Dirent[]
      try {
        list = await listDir(dir)
      } catch {
        return
      }
      names = new Set(list.map((d) => (d.isDirectory() ? `${d.name}/` : d.name)))
      this.#dirs.set(dir, { mtimeMs: s.mtimeMs, names })
      // Files that went.
      const prefix = dir + "/"
      for (const [path, e] of this.#files) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes("/") && !names.has(basename(path))) {
          this.#drop(e)
          changes.removed.push(e)
        }
      }
      for (const sub of [...this.#dirs.keys()]) {
        if (sub.startsWith(prefix) && !sub.slice(prefix.length).includes("/") && !names.has(`${basename(sub)}/`)) this.#forgetUnder(sub, changes)
      }
      // Files that came.
      for (const name of names) {
        if (name.endsWith("/") || !name.endsWith(".jsonl")) continue
        const path = join(dir, name)
        if (this.#files.has(path)) continue
        const id = sessionIdOfName(agent, name)
        if (id === null) continue
        this.lastCost.fileStats++
        try {
          const fs = await stat(await realPlace(path))
          if (!fs.isFile()) continue
          const e: FileEntry = { agent, sessionId: id, path, mtimeMs: fs.mtimeMs, size: fs.size, home, file: `${fs.dev}:${fs.ino}`, ...(fs.birthtimeMs > 0 ? { bornAt: fs.birthtimeMs } : {}) }
          this.#keep(e)
          changes.added.push(e)
        } catch {
          /* gone meanwhile, or not to be opened */
        }
        if (++this.#work % LISTING_YIELDS_EVERY === 0) await setImmediate()
      }
    }
    if (depth > 0) {
      for (const name of names) if (name.endsWith("/")) await this.#walk(join(dir, name.slice(0, -1)), depth - 1, agent, home, changes)
    }
  }

  #forgetUnder(dir: string, changes: IndexChanges): void {
    const prefix = dir + "/"
    for (const sub of [...this.#dirs.keys()]) if (sub === dir || sub.startsWith(prefix)) this.#dirs.delete(sub)
    for (const [path, e] of this.#files) {
      if (path.startsWith(prefix)) {
        this.#drop(e)
        changes.removed.push(e)
      }
    }
  }
}

/**
 * A conversation's id from its file's name, `<id>.jsonl` or Codex's `rollout-<time>-<id>.jsonl` (recorded); null for a helper's file, a note
 * and whatever else lies there.
 */
export function sessionIdOfName(agent: AgentKind, name: string): string | null {
  const id = (agent === "claude_code" ? /^(.*)\.jsonl$/ : /^rollout-.*(.{36})\.jsonl$/).exec(name)?.[1]
  return id !== undefined && isUuid(id) ? id.toLowerCase() : null
}

/** The folder Claude Code makes of a working folder's path: ASCII letters and digits stay, a `-` stands for each other character. */
export function claudeFolderName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-")
}

// ---------------------------------------------------------------------------------------------------------------------
// A file's first lines: whose session is it?

export interface Head {
  /** A person's session (not a helper's, not a program's run, not Claude Code's own). */
  person: boolean
  /** Why not, in a fixed word. */
  why?: "empty" | "helper" | "internal" | "program"
  /** The thread's id, as the first line says (Codex). */
  sessionId?: string
  cwd?: string
  /** A copy of another conversation (Codex `forked_from_id`). */
  forkedFrom?: string
  /** The time of the first line that has one: when the conversation began. */
  beganAt?: number
}

/** The whole lines at the start of a file, no more than say whose it is; one that is no JSON is `undefined`. */
export async function readHeadLines(path: string, enough: (line: unknown) => boolean = () => false): Promise<unknown[]> {
  const lines: unknown[] = []
  // A long line comes in hundreds of pieces: only the new one is looked through for its end.
  let begun: string[] = []
  for await (const piece of beginningOf(path, HEAD_BYTES_MOST, HEAD_BYTES_AT_ONCE)) {
    const parts = piece.split("\n")
    const rest = parts.pop()!
    for (const part of parts) {
      const line = json([...begun, part].join(""))
      begun = []
      if (lines.push(line) === HEAD_LINES_MOST || enough(line)) return lines
    }
    begun.push(rest)
  }
  return lines
}

/** Undefined: it is no JSON. */
export function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined)

/** Judges a Claude Code conversation from its first lines (recorded). */
export function judgeClaudeHead(lines: unknown[]): Head {
  for (const l of lines) {
    const o = obj(l)
    if (!o) continue
    if (!SPOKEN.has(str(o.type) ?? "")) continue
    const cwd = str(o.cwd)
    if (o.isSidechain === true || str(o.agentId) !== undefined) return { person: false, why: "helper", cwd }
    const entry = str(o.entrypoint)
    if (entry !== undefined && entry.startsWith("sdk-")) return { person: false, why: "program", cwd }
    const kind = str(o.sessionKind)
    if (kind === "daemon" || kind === "daemon-worker") return { person: false, why: "internal", cwd }
    if (str(o.teamName) !== undefined) return { person: false, why: "internal", cwd }
    return { person: true, cwd }
  }
  // Only notes so far (a title, a mode): nothing says it isn't a person's.
  return { person: true }
}

/** Judges a Codex rollout from its first line (recorded; `SessionSource` of the program's own interface). */
export function judgeCodexHead(lines: unknown[]): Head {
  const first = obj(lines[0])
  if (!first || first.type !== "session_meta") return { person: true }
  const p = obj(first.payload) ?? {}
  const id = str(p.id)
  const cwd = str(p.cwd)
  const forkedFrom = str(p.forked_from_id)
  const base = { sessionId: id?.toLowerCase(), cwd, forkedFrom }
  const source = p.source
  if (source && typeof source === "object") {
    const s = obj(source) ?? {}
    if ("subagent" in s) return { ...base, person: false, why: "helper" }
    if ("internal" in s) return { ...base, person: false, why: "internal" }
    return { ...base, person: false, why: "program" } // { custom: … }: another program's use
  }
  if (source === "exec" || source === "mcp") return { ...base, person: false, why: "program" }
  if (str(p.parent_thread_id) !== undefined) return { ...base, person: false, why: "helper" }
  return { ...base, person: true }
}

/** What a conversation's lines are; a note beside them (a title, a mode) says nothing of whose it is. */
const SPOKEN = new Set(["assistant", "attachment", "system", "user"])

export async function readHead(agent: AgentKind, path: string): Promise<Head> {
  let timed = false
  let judged = false
  const lines = await readHeadLines(path, (line) => {
    const o = obj(line)
    timed ||= Date.parse(str(o?.timestamp) ?? "") >= 0
    judged ||= agent === "codex" || SPOKEN.has(str(o?.type) ?? "")
    return timed && judged
  })
  const head = agent === "claude_code" ? judgeClaudeHead(lines) : judgeCodexHead(lines)
  for (const l of lines) {
    const at = Date.parse(str(obj(l)?.timestamp) ?? "")
    if (!Number.isFinite(at) || at < 0) continue
    head.beganAt = at
    break
  }
  return head
}

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code's process files, jobs and pull requests.

/** `<config>/sessions/<pid>.json` (recorded). Every field may be missing. */
export interface ProcessFile {
  pid: number
  sessionId?: string
  cwd?: string
  startedAt?: number
  procStart?: string
  version?: string
  kind?: string
  entrypoint?: string
  jobId?: string
  name?: string
  nameSource?: string
  status?: string
  statusUpdatedAt?: number
  updatedAt?: number
  /** When the file was last changed (ms). */
  mtimeMs: number
  /** The agent's folder it stands in: the account it runs with. */
  configDir?: string
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined
}

export function readProcessFileText(text: string, mtimeMs: number): ProcessFile | null {
  const o = obj(json(text))
  if (!o) return null
  const pid = num(o.pid)
  if (pid === undefined) return null
  return {
    pid,
    sessionId: str(o.sessionId)?.toLowerCase(),
    cwd: str(o.cwd),
    startedAt: num(o.startedAt),
    procStart: str(o.procStart) ?? (num(o.procStart) !== undefined ? String(o.procStart) : undefined),
    version: str(o.version),
    kind: str(o.kind),
    entrypoint: str(o.entrypoint),
    jobId: str(o.jobId),
    name: str(o.name),
    nameSource: str(o.nameSource),
    status: str(o.status),
    statusUpdatedAt: num(o.statusUpdatedAt),
    updatedAt: num(o.updatedAt),
    mtimeMs,
  }
}

/** A Claude Code job (the same, 15.2). */
export interface JobFile {
  jobId: string
  configDir: string
  state?: string
  sessionId?: string
  needs?: string
  detail?: string
  pullRequests: string[]
  wakesItself: boolean
  name?: string
  initialPrompt?: string
  mtimeMs: number
}

export function readJobText(jobId: string, configDir: string, text: string, mtimeMs: number): JobFile | null {
  const o = obj(json(text))
  if (!o) return null
  const children = Array.isArray(o.children) ? o.children : []
  const prs: string[] = []
  for (const c of children) {
    const co = obj(c)
    const href = str(co?.href)
    if (co && href && (co.kind === "pr" || /\/pull\/\d+/.test(href))) prs.push(href)
  }
  const inFlight = obj(o.inFlight)
  const kinds = Array.isArray(inFlight?.kinds) ? (inFlight.kinds as unknown[]) : []
  return {
    jobId,
    configDir,
    state: str(o.state),
    sessionId: str(o.sessionId)?.toLowerCase(),
    needs: str(o.needs),
    detail: str(o.detail),
    pullRequests: prs,
    wakesItself: o.routine !== undefined && o.routine !== null && o.routine !== false ? true : o.selfWake === true || kinds.includes("session_cron"),
    name: str(o.name),
    initialPrompt: str(o.initialPrompt) ?? str(o.intent),
    mtimeMs,
  }
}

/** One pull request's standing (the same, 15.3). */
export interface PullRequestState {
  state?: string
  failedChecks: boolean
  review?: string
}

export function readPrCacheText(text: string): Map<string, PullRequestState> {
  const out = new Map<string, PullRequestState>()
  for (const [url, v] of Object.entries(obj(json(text)) ?? {})) {
    const p = obj(v)
    if (!p) continue
    out.set(url, { state: str(p.state), failedChecks: (num(obj(p.checks)?.failed) ?? 0) > 0, review: str(p.review) })
  }
  return out
}

/**
 * The small files Claude Code keeps one of for each thing it runs, in one folder of each account's. A file is read again only when it changed;
 * one that is there and can't be read now, half written say, stands as it was last read, and one that is gone is forgotten.
 */
class OwnFiles<T> {
  readonly #folder: (configDir: string) => string
  readonly #fileOf: (name: string) => string | undefined
  readonly #understood: (text: string, at: { name: string; configDir: string; mtimeMs: number }) => T | null
  #last = new Map<string, { mark: string; value: T }>()
  /** `fileOf`: what an entry of the folder has to be read, from there on; none for one that is of no interest. */
  constructor(folder: (configDir: string) => string, fileOf: (name: string) => string | undefined, understood: (text: string, at: { name: string; configDir: string; mtimeMs: number }) => T | null) {
    this.#folder = folder
    this.#fileOf = fileOf
    this.#understood = understood
  }

  async read(configDirs: string[]): Promise<T[]> {
    const now = new Map<string, { mark: string; value: T }>()
    for (const configDir of configDirs) {
      const folder = this.#folder(configDir)
      for (const { name } of await listDir(folder).catch(() => [])) {
        const file = this.#fileOf(name)
        if (file === undefined) continue
        const path = join(folder, file)
        const is = await this.#look(path, name, configDir)
        if (is) now.set(path, is)
      }
    }
    this.#last = now
    return [...now.values()].map((x) => x.value)
  }

  async #look(path: string, name: string, configDir: string) {
    const had = this.#last.get(path)
    try {
      const { mtimeMs, ctimeMs, size } = await stat(path)
      const mark = `${mtimeMs}:${ctimeMs}:${size}`
      if (had?.mark === mark) return had
      const value = this.#understood(await readText(path), { name, configDir, mtimeMs })
      return value === null ? had : { mark, value }
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === "ENOENT" ? undefined : had
    }
  }
}

/** Claude Code's word on its processes. */
export const processFiles = (): OwnFiles<ProcessFile> =>
  new OwnFiles(claudeOwn.sessions, (name) => (name.endsWith(".json") ? name : undefined), (text, { configDir, mtimeMs }) => {
    const file = readProcessFileText(text, mtimeMs)
    return file && { ...file, configDir }
  })

/** Its background jobs. */
export const jobFiles = (): OwnFiles<JobFile> =>
  new OwnFiles(claudeOwn.jobs, (jobId) => join(jobId, "state.json"), (text, { name, configDir, mtimeMs }) => readJobText(name, configDir, text, mtimeMs))

export async function readPrCache(configDirs: string[]): Promise<Map<string, PullRequestState>> {
  const out = new Map<string, PullRequestState>()
  for (const c of configDirs) {
    try {
      for (const [k, v] of readPrCacheText(await readText(claudeOwn.pullRequests(c)))) out.set(k, v)
    } catch {
      /* none */
    }
  }
  return out
}
