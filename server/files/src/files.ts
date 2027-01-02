/**
 * `files.list`, `files.open` and `files.view_private` (PROTOCOL §6.7), for the live core. The judge opens a file before it
 * decides, and hands over that open file: a link or a name exchanged afterwards changes nothing any more.
 */
import * as path from "node:path"
import type { FileHandle } from "node:fs/promises"
import type { FileEntry, FolderListing, Refusal, RequestOf, Reply } from "../../codec/src/index.ts"
import { Judge, type Judged, type NotOpen } from "./judge.ts"
import { containsClosedRun, secretName } from "./names.ts"
import { realFs, type Fsx, type RequestContext, type SessionsView } from "./ports.ts"
import type { Tickets } from "./tickets.ts"
import { FILES } from "./values.ts"
import { mimeOf, viewOf } from "./view.ts"
import { LEADS_OUT, badPath, fileRefused, sessionsFolderMissing, gone, invalid, wordFor, type WhyMore } from "./words.ts"

export interface FilesDeps {
  judge: Judge
  tickets: Tickets
  sessions?: SessionsView
  /** The agents' own folders: Claude Code's configuration folder and Codex's home. */
  agents: { claude: string; codex: string }
  fs?: Fsx
}

type Refused = { refused: Refusal }

/** Whether a path can be used at all: there, no longer than the system takes one, and with no NUL, at which it would end. */
export const usablePath = (p: string): boolean => p !== "" && p.length <= FILES.path && !p.includes("\0")

/** A refusal for a session asked about that isn't here (moved or gone). */
export function sessionRefusal(sessions: SessionsView | undefined, sessionId: string, says = "That session isn't there any more."): Refused {
  const moved = sessions?.movedTo(sessionId) ?? null
  if (moved) return { refused: { cause: "moved", says: moved.how === "cleared" ? "This one was cleared. Continue in the newer session." : "Continue in the session this one moved to.", retry: "no", moved } }
  return { refused: gone(says) }
}

/** Turns what the judge said into the refusal a device sees. */
export function refusalOf(v: Pick<NotOpen, "allowIn" | "why">, judge: Judge, asked: string, more: WhyMore = {}): Refusal & { cause: "file_refused" } {
  const root = judge.protectedRoot(asked)
  return fileRefused(v.why, { ...more, ...(v.allowIn ? { allowIn: v.allowIn } : {}), ...(root ? { place: path.basename(root) } : {}) })
}

/** What the judge said, in the word a list carries. */
const accessOf = (j: Judged): FileEntry["access"] => (j.open ? j : { open: false, why: wordFor(j.why) })

export class Files {
  readonly #d: FilesDeps
  readonly #fs: Fsx

  constructor(d: FilesDeps) {
    this.#d = d
    this.#fs = d.fs ?? realFs
  }

  /** A path asked for, made absolute against the session's folder when it is relative. */
  target(p: string, sessionId: string | undefined): { ok: string } | Refused {
    if (!usablePath(p)) return { refused: badPath() }
    if (path.isAbsolute(p)) return { ok: path.resolve(p) }
    if (sessionId === undefined) return { refused: badPath() }
    const s = this.#d.sessions?.get(sessionId)
    if (!s) return sessionRefusal(this.#d.sessions, sessionId)
    return { ok: path.resolve(s.summary.project.folder, p) }
  }

  // ---- files.list ---------------------------------------------------------------------------------------------------

  async list(req: RequestOf<"files.list">, _ctx?: RequestContext): Promise<Reply<"files.list">> {
    const judge = this.#d.judge
    const use = req.foldersOnly === true ? "chooser" : "list"
    let target: string
    let sessionFolder = false
    if (req.path !== undefined) {
      const t = this.target(req.path, req.sessionId)
      if ("refused" in t) return t as Reply<"files.list">
      target = t.ok
    } else if (req.root === "home") {
      target = judge.home
    } else if (req.root === undefined && req.sessionId !== undefined) {
      const s = this.#d.sessions?.get(req.sessionId)
      if (!s) return sessionRefusal(this.#d.sessions, req.sessionId) as Reply<"files.list">
      target = path.resolve(s.summary.project.folder)
      sessionFolder = true
    } else {
      const p = judge.projectsFolder()
      if (p === null) return { refused: fileRefused("gone", { of: "folder" }) }
      target = p
    }
    const opened = await judge.openJudged(target, use, "folder")
    if (!opened.ok) {
      if (sessionFolder && opened.why === "gone") return { refused: sessionsFolderMissing() }
      return { refused: refusalOf(opened, judge, target, { of: "folder" }) }
    }
    try {
      return { ok: await this.#listing(opened.handle, opened.real, req, use) }
    } finally {
      await opened.handle.close().catch(() => {})
    }
  }

  async #listing(h: FileHandle, real: string, req: RequestOf<"files.list">, use: "chooser" | "list"): Promise<FolderListing> {
    const judge = this.#d.judge
    const through = Judge.throughHandle(h, real)
    const entries: FileEntry[] = []
    for (const name of await this.#fs.readdir(through).catch((): string[] => [])) {
      const e = await this.#entry(through, real, name, use)
      if (!e || (e.kind === "folder" && !req.hidden && name.startsWith("."))) continue
      // The chooser names no place that holds keys, nor anything else that no yes could open.
      if (req.foldersOnly && (e.kind !== "folder" || (!e.access.open && e.access.why === "kept_shut"))) continue
      entries.push(e)
    }
    // PROTOCOL §6.7: what can be opened further before what can be read; names as a person sorts them, `row-9` before `row-10`.
    entries.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || (a.name < b.name ? -1 : 1))
    // From the folder a device may go up to, down to this one.
    const root = judge.rootOf(real, use)
    const crumbs = [root]
    for (const step of path.relative(root, real).split("/")) if (step !== "") crumbs.push(path.join(crumbs.at(-1)!, step))
    return {
      path: real, crumbs: crumbs.slice(-FILES.crumbs).map((at) => ({ name: path.basename(at) || "/", path: at })),
      entries: await this.#readable(entries.slice(0, FILES.entries), through), total: entries.length,
    }
  }

  /** Of what is shown and would open: whether the server's user may read it at all. */
  #readable(entries: FileEntry[], through: string): Promise<FileEntry[]> {
    return Promise.all(entries.map(async (e) => {
      if (!e.access.open || e.modifiedAt === undefined || (await this.#fs.mayRead(`${through}/${e.name}`))) return e
      return { name: e.name, kind: e.kind, link: e.link, access: { open: false, why: wordFor("no_permission") } }
    }))
  }

  /** One entry: what it is, what it leads to, and whether it opens. Null when it is gone since the folder was read. */
  async #entry(through: string, real: string, name: string, use: "chooser" | "list"): Promise<FileEntry | null> {
    const judge = this.#d.judge
    const at = path.join(real, name)
    // A Mac's protected place, listed by name without being touched (CS-48).
    if (judge.protectedRoot(at) !== null && judge.protectedRoot(real) === null) return { name, kind: "folder", link: false, access: accessOf(judge.judgeReal(at, use)) }
    const own = await this.#fs.lstat(`${through}/${name}`).catch(() => null)
    if (!own) return null
    const link = own.isSymbolicLink()
    const led = link ? await judge.resolveOpen(at, false) : { kind: "ok" as const, real: at, stat: own }
    if (led.kind === "closed") return { name, kind: "other", link, access: { open: false, why: wordFor(led.why) } }
    // A link with nothing at its end has only its own place to go by; one into a protected place is as closed as that.
    if (led.kind !== "ok") return { name, kind: "other", link, access: accessOf(judge.judgeReal(led.kind === "protected" ? led.at : at, "view", at)) }
    const { stat } = led
    const kind = stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other"
    const access = accessOf(kind === "other" ? NO_FILE : judge.judgeReal(led.real, kind === "folder" ? use : "view", at))
    // What stands here is described though it is closed (so that nobody misses it); of what a link leads to elsewhere, only when it is open.
    if (link && !access.open) return { name, kind, link, access }
    return { name, kind, link, access, ...(kind === "file" ? { size: stat.size } : {}), modifiedAt: Math.floor(stat.mtimeMs) }
  }

  // ---- files.open ---------------------------------------------------------------------------------------------------

  async open(req: RequestOf<"files.open">, _ctx?: RequestContext): Promise<Reply<"files.open">> {
    const t = this.target(req.path, req.sessionId)
    if ("refused" in t) return t as Reply<"files.open">
    const judge = this.#d.judge
    const opened = await judge.openJudged(t.ok, "view", "file")
    if (!opened.ok) {
      if (opened.why === "gone" && judge.attachmentPath(t.ok)) return { refused: fileRefused("not_kept") }
      return { refused: refusalOf(opened, judge, t.ok) }
    }
    try {
      const size = Number(opened.stat.size)
      if (size > FILES.downloadBytes) return { refused: fileRefused("too_big", { size }) }
      return { ok: await viewOf(opened.handle, opened.stat, path.basename(opened.real)) }
    } finally {
      await opened.handle.close().catch(() => {})
    }
  }

  // ---- files.view_private ---------------------------------------------------------------------------------------------

  async viewPrivate(req: RequestOf<"files.view_private">, ctx: { deviceId: string }): Promise<Reply<"files.view_private">> {
    const { name } = req
    if (!usablePath(name) || /^\.{1,2}$|[/\\]/.test(name)) return { refused: invalid("That isn't a file name the server can use.", "name") }
    const where = req.kind === "plan" ? this.#plans(req.agent, name) : this.#scratch(req)
    if ("refused" in where) return where as Reply<"files.view_private">
    const folder = await this.#privateFolder(where.agentsOwn, where.below)
    if ("refused" in folder) return folder as Reply<"files.view_private">
    const opened = await this.#d.judge.openReal(path.join(folder.ok, name), "file")
    if (!opened.ok) return { refused: privately(opened.why) }
    let handed = false
    try {
      const view = await viewOf(opened.handle, opened.stat, name, { private: true })
      if (view.kind === "too_big") return { refused: fileRefused("too_big", { size: view.size, limit: view.viewLimit }) }
      // Its bytes say what it is, never its name: a key given a picture's name still doesn't open.
      if (view.kind === "text" && req.kind === "plan") return { ok: { view } }
      if (view.kind !== "picture" || req.kind === "plan") return { refused: fileRefused("no_picture") }
      const ticket = this.#d.tickets.issue({ deviceId: ctx.deviceId, what: opened.handle, size: view.size, mime: view.mime })
      handed = true
      return { ok: { view, ticket } }
    } finally {
      if (!handed) await opened.handle.close().catch(() => {})
    }
  }

  /** Where an agent's plans are (recorded): Markdown, by its name. */
  #plans(agent: "claude_code" | "codex", name: string): PrivatePlace | Refused {
    if (mimeOf(name) !== "text/markdown") return { refused: fileRefused("no_picture") }
    return { agentsOwn: agent === "codex" ? this.#d.agents.codex : this.#d.agents.claude, below: ["plans"] }
  }

  /** The scratch folder of a background session: Claude Code's, by the id of its job. */
  #scratch(req: RequestOf<"files.view_private">): PrivatePlace | Refused {
    if (req.agent !== "claude_code") return { refused: { cause: "machine_cannot", says: "Codex keeps no scratch folders for its sessions.", retry: "no" } }
    if (req.sessionId === undefined) return { refused: invalid("A scratch folder belongs to a session, and none was named.", "sessionId") }
    const s = this.#d.sessions?.get(req.sessionId)
    if (!s) return sessionRefusal(this.#d.sessions, req.sessionId)
    // The id names a folder: one step of a path, and none that is hidden.
    if (s.jobId === undefined || !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(s.jobId)) return { refused: fileRefused("gone") }
    // A secret name stays closed even here, whatever its bytes (CS-40).
    if (secretName(req.name) || containsClosedRun([req.name])) return { refused: fileRefused("telling_name") }
    return { agentsOwn: this.#d.agents.claude, below: ["jobs", s.jobId, "tmp"] }
  }

  /**
   * A private folder the exception covers, as it really is. The agent's own folder may be a link the person made
   * (`~/.claude` → elsewhere); below it, a part that is a link leads out of the folder: `out_of_reach`.
   */
  async #privateFolder(agentsOwn: string, below: string[]): Promise<{ ok: string } | Refused> {
    let folder = path.resolve(agentsOwn)
    for (const steps of [[], below]) {
      const asked = path.join(folder, ...steps)
      const led = await this.#d.judge.resolve(asked, true)
      if (led.kind === "missing" || led.kind === "loop") return { refused: fileRefused("gone") }
      if (led.kind !== "ok") return { refused: fileRefused("no_permission") }
      if (steps === below && led.real !== asked) return { refused: fileRefused("out_of_reach", {}, LEADS_OUT) }
      if (!led.stat.isDirectory()) return { refused: fileRefused("gone") }
      folder = led.real
    }
    return { ok: folder }
  }
}

/** A folder of an agent's own that a file may be looked at in. */
interface PrivatePlace {
  agentsOwn: string
  below: string[]
}

/** A pipe, a socket, a device: no file at all, so nothing any device could be shown. */
const NO_FILE: Judged = { open: false, why: "out_of_reach" }

/** A file of a private folder that doesn't open: a link there leads out of it (it is opened without following one). */
function privately(why: NotOpen["why"]): Refusal & { cause: "file_refused" } {
  if (why === "swapped") return fileRefused("out_of_reach", {}, LEADS_OUT)
  return fileRefused(why === "is_folder" ? "no_picture" : why === "mac_switch_off" ? "no_permission" : why)
}
