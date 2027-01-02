/**
 * The files as they were before a session's own tools first changed them (STORAGE §2.8, `changes/<sessionId>/`), and where
 * `HEAD` was when it began. `beforeEdit` is what the pre-edit call comes to: it never fails, waits for the copy to be on
 * the disk, and never holds the agent up for longer than `BEFORE.waitMs`.
 *
 * The index's form has no word for "wasn't there" or "not copied", so, for a file that isn't closed: a blob is a copy;
 * no blob and size 0 is a file that wasn't there (an empty one has an empty blob); no blob and a size is one that wasn't
 * copied.
 */
import * as path from "node:path"
import { arr, bool, int, obj, str } from "../../../../contract/ts/read.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import type { Judge } from "../judge.ts"
import { errorWord, type Clock, type Timer } from "../ports.ts"
import { BEFORE, DAY, FILES, HOUR } from "../values.ts"
import { readHead } from "../view.ts"
import type { Kept } from "./jobs.ts"

/** What whoever hears the agent's `PreToolUse` hook hands over. */
export interface BeforeEdit {
  sessionId: string
  /** The folder the call runs in (`cwd`). */
  folder?: string
  /** `tool_name`. */
  tool: string
  /** `tool_input`. */
  input: unknown
  /** `tool_use_id`. */
  callId?: string
}

/** The tools that write the one file they name (LISTS.md 13), and where they name it. */
const NAMES: ReadonlyMap<string, string> = new Map([["Edit", "file_path"], ["NotebookEdit", "notebook_path"], ["Write", "file_path"]])

interface FileEntry {
  folder: string
  path: string
  blob?: number
  size: number
  closed: boolean
  firstAt: number
}

interface Index {
  format: 1
  sessionId: string
  startHeads: { folder: string; head: string }[]
  files: FileEntry[]
  bytes: number
}

const readIndex = obj(
  {
    format: int({ min: 1, max: 1 }),
    sessionId: str({ max: 128 }),
    startHeads: arr(obj({ folder: str({ max: 4096 }), head: str({ max: 64 }) })),
    files: arr(obj({ folder: str({ max: 4096 }), path: str({ max: 4096 }), size: int({ min: 0 }), closed: bool(), firstAt: int({ min: 0 }) }, { blob: int({ min: 0 }) })),
    bytes: int({ min: 0 }),
  },
)

interface Session {
  index: Index
  /** By real path. */
  by: Map<string, FileEntry>
  /** The calls each copy was made for; `null`: one that didn't say, or from before a restart. */
  calls: Map<FileEntry, Set<string> | null>
  next: number
  /** Kept by a newer server, or not readable: neither read nor written. */
  shut: boolean
  /** Writes, one after another. */
  chain: Promise<void>
  /** Copies being taken, by the path as named. */
  taking: Map<string, Promise<FileEntry | null>>
  usedAt: number
}

export type StoreProblem = "changes_store_damaged" | "changes_store_failed"

export interface ChangeStoreOptions {
  folder: ServerStorage["folder"]
  judge: Judge
  clock: Clock
  timer: Timer
  /** Where `HEAD` of the repository a real folder is in stands: null outside one. */
  head(real: string): Promise<string | null>
  /** Whether a session is in the list now. */
  listed(sessionId: string): boolean
  report(what: StoreProblem, why: string): void
  sessionMax?: number
  waitMs?: number
}

/** A file as it was found before the call, by its real path. */
type Found = { real: string } & ({ was: "absent" } | { was: "closed" } | { was: "copied"; bytes: Buffer } | { was: "not_copied"; size: number })

const SESSION_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/
const ROOT = "changes"
/** The size noted for a file that wasn't copied and whose size isn't known: more than is ever copied, and never 0, which says that it wasn't there. */
const SOME_SIZE = BEFORE.fileBytes + 1

export class ChangeStore {
  readonly #o: ChangeStoreOptions
  readonly #sessions = new Map<string, Promise<Session>>()
  readonly #busy = new Set<Promise<unknown>>()
  /** When a session was first seen not to be in the list, by this run of the server. */
  readonly #away = new Map<string, number>()

  constructor(o: ChangeStoreOptions) {
    this.#o = o
  }

  // ---- what the pre-edit call comes to ---------------------------------------------------------------------------------

  /** Keeps the file as it is now, if this is the session's first change to it. Resolves always, within `BEFORE.waitMs`. */
  async beforeEdit(call: BeforeEdit): Promise<void> {
    const what = named(call)
    if (!what) return
    const claim = { late: false }
    let cancel = (): void => {}
    const limit = new Promise<void>((resolve) => {
      cancel = this.#o.timer.after(this.#o.waitMs ?? BEFORE.waitMs, () => {
        claim.late = true
        resolve()
      })
    })
    await Promise.race([this.#track(this.#keep(call, what, claim)), limit])
    cancel()
  }

  /** The call was refused, so it changed nothing: a copy made for it alone goes. Never fails. */
  async notEdited(call: { sessionId: string; callId: string }): Promise<void> {
    if (!good(call?.sessionId) || typeof call.callId !== "string" || !this.#sessions.has(call.sessionId)) return
    await this.#track(
      (async () => {
        const s = await this.#session(call.sessionId)
        await Promise.allSettled(s.taking.values())
        for (const [f, calls] of s.calls) {
          if (!calls?.delete(call.callId) || calls.size > 0) continue
          s.calls.delete(f)
          s.by.delete(path.join(f.folder, f.path))
          s.index.files = s.index.files.filter((x) => x !== f)
          if (f.blob !== undefined) s.index.bytes -= f.size
          await this.#write(call.sessionId, s, async () => {
            if (f.blob !== undefined) await this.#o.folder.remove(this.#blob(call.sessionId, f.blob))
          })
        }
      })(),
    )
  }

  /** Notes where `HEAD` is, for "commits since it began". Once for a folder; never fails. */
  async sessionBegan(sessionId: string, folder: string): Promise<void> {
    if (!good(sessionId) || typeof folder !== "string" || !path.isAbsolute(folder) || folder.length > FILES.path) return
    await this.#track(
      (async () => {
        const r = await this.#o.judge.resolve(folder, false)
        if (r.kind !== "ok" || !this.#o.judge.judgeReal(r.real, "list", folder).open) return
        const s = await this.#session(sessionId)
        const known = (): boolean => s.index.startHeads.some((h) => h.folder === folder)
        if (s.shut || known() || s.index.startHeads.length >= BEFORE.folders) return
        const head = await this.#o.head(r.real)
        if (head === null || known()) return
        s.index.startHeads.push({ folder, head })
        await this.#write(sessionId, s)
      })(),
    )
  }

  // ---- what a look needs -----------------------------------------------------------------------------------------------

  /** What is kept of a session; nothing when there is nothing, or it was damaged. */
  async of(sessionId: string): Promise<{ kept: Kept[]; heads: Map<string, string> }> {
    if (!good(sessionId)) return { kept: [], heads: new Map() }
    const s = await this.#session(sessionId)
    const kept = [...s.by].filter(([, f]) => !f.closed).map(([real, f]): Kept => ({
      real, state: f.blob !== undefined ? "copy" : f.size > 0 ? "not_copied" : "absent",
      ...(f.blob !== undefined ? { file: this.#o.folder.abs(this.#blob(sessionId, f.blob)) } : {}), size: f.size, at: f.firstAt,
    }))
    return { kept, heads: new Map(s.index.startHeads.map((h) => [h.folder, h.head])) }
  }

  /** Until everything begun is done (tests, and stopping). */
  async idle(): Promise<void> {
    while (this.#busy.size > 0) await Promise.allSettled([...this.#busy])
  }

  // ---- keeping house ---------------------------------------------------------------------------------------------------

  /**
   * Stores of sessions seven days out of the list go. The index's own time says when the session was last seen in it, so
   * nothing more is written down. A list still empty after a start takes nothing away: it is asked again an hour later.
   */
  async sweep(): Promise<void> {
    await this.#track(
      (async () => {
        const now = this.#o.clock.now()
        for (const id of await this.#o.folder.list(ROOT)) {
          if (!good(id)) continue
          const i = (await this.#o.folder.info(`${ROOT}/${id}/index.json`)) ?? (await this.#o.folder.info(`${ROOT}/${id}`))
          if (!i) continue
          const s = this.#sessions.get(id)
          if (this.#o.listed(id)) {
            this.#away.delete(id)
            if (now - i.mtimeMs > DAY) {
              const seen = await this.#session(id)
              if (!seen.shut && this.#sessions.has(id)) await this.#write(id, seen)
            }
          } else {
            const since = this.#away.get(id) ?? now
            this.#away.set(id, since)
            if (now - since >= HOUR && now - i.mtimeMs > BEFORE.daysAfter * DAY) {
              this.#sessions.delete(id)
              this.#away.delete(id)
              await this.#o.folder.removeTree(`${ROOT}/${id}`)
              continue
            }
          }
          if (s && now - (await s).usedAt > DAY && (await s).taking.size === 0) this.#sessions.delete(id)
        }
      })(),
    )
  }

  // ---- inside ----------------------------------------------------------------------------------------------------------

  async #track(work: Promise<unknown>): Promise<void> {
    const p = work.catch((e: unknown) => this.#o.report("changes_store_failed", errorWord(e)))
    this.#busy.add(p)
    await p
    this.#busy.delete(p)
  }

  #blob(sessionId: string, n: number): string {
    return `${ROOT}/${sessionId}/${n}`
  }

  #session(id: string): Promise<Session> {
    let s = this.#sessions.get(id)
    if (!s) {
      s = this.#load(id)
      this.#sessions.set(id, s)
      s.catch(() => this.#sessions.delete(id))
    }
    return s.then((x) => {
      x.usedAt = this.#o.clock.now()
      return x
    })
  }

  async #load(id: string): Promise<Session> {
    const dir = `${ROOT}/${id}`
    let index: Index = { format: 1, sessionId: id, startHeads: [], files: [], bytes: 0 }
    let shut = false
    const r = await this.#o.folder.readJson(`${dir}/index.json`, readIndex)
    if (r.kind === "ok" && r.value.sessionId === id) index = r.value as unknown as Index
    else if (r.kind === "ok" || r.kind === "damaged") {
      this.#o.report("changes_store_damaged", r.kind === "ok" ? "other_session" : "damaged")
      await this.#o.folder.removeTree(dir)
    } else if (r.kind !== "missing") {
      shut = true
      if (r.kind === "unreadable") this.#o.report("changes_store_failed", r.error.why)
    }
    const calls = new Map<FileEntry, Set<string> | null>(index.files.map((f) => [f, null]))
    return {
      index, shut, calls, by: new Map(index.files.map((f) => [path.join(f.folder, f.path), f])), chain: Promise.resolve(), taking: new Map(), usedAt: 0,
      next: index.files.reduce((n, f) => Math.max(n, f.blob ?? 0), 0) + 1,
    }
  }

  async #keep(call: BeforeEdit, file: string, claim: { late: boolean }): Promise<void> {
    const s = await this.#session(call.sessionId)
    if (s.shut) return
    let taking = s.taking.get(file)
    if (!taking) {
      taking = this.#take(call.sessionId, s, file, call.folder, claim).finally(() => s.taking.delete(file))
      s.taking.set(file, taking)
    }
    const f = await taking
    if (!f) return
    const calls = s.calls.get(f)
    if (calls && call.callId !== undefined) calls.add(call.callId)
    else s.calls.set(f, null)
    await s.chain
  }

  /** The entry of a file, made now if there is none. Null: nothing to keep (a folder). */
  async #take(id: string, s: Session, file: string, folder: string | undefined, claim: { late: boolean }): Promise<FileEntry | null> {
    const firstAt = this.#o.clock.now()
    const found = await this.#look(file, s)
    if (!found) return null
    // One file may have been asked for under two names at once.
    const had = s.by.get(found.real)
    if (had) return had
    const { index } = s
    if (index.files.length >= BEFORE.files) return null
    const f: FileEntry = { ...within(found.real, folder), size: 0, closed: found.was === "closed", firstAt }
    // What was seen only after the call went on may be what the call made of it: then no more is said than that it wasn't copied.
    const copied = found.was === "copied" && !claim.late && index.bytes + found.bytes.length <= (this.#o.sessionMax ?? BEFORE.sessionBytes)
    if (copied) {
      f.blob = s.next++
      f.size = found.bytes.length
      index.bytes += f.size
    } else if (found.was !== "closed" && (found.was !== "absent" || claim.late)) f.size = (found.was === "copied" ? found.bytes.length : found.was === "not_copied" ? found.size : 0) || SOME_SIZE
    index.files.push(f)
    s.by.set(found.real, f)
    s.calls.set(f, new Set())
    void this.#write(id, s, async () => {
      if (!copied) return
      try {
        await this.#o.folder.ensureDir(`${ROOT}/${id}`)
        await this.#o.folder.writeFile(this.#blob(id, f.blob!), found.bytes)
      } catch (e) {
        delete f.blob
        index.bytes -= f.size
        f.size ||= SOME_SIZE
        throw e
      }
    })
    return f
  }

  /** What is there now. Null for what is no file. One that is kept already isn't read again: its entry says what it was. */
  async #look(file: string, s: Session): Promise<Found | null> {
    const { judge } = this.#o
    // By its name first: a closed place isn't touched at all.
    const byName = judge.judgeReal(file, "view", file)
    if (!byName.open && (byName.why === "private_place" || byName.why === "telling_name")) return { real: file, was: "closed" }
    const led = await judge.resolve(file, false)
    if (led.kind !== "missing" && led.kind !== "ok") return byName.open ? { real: file, was: "not_copied", size: 0 } : { real: file, was: "closed" }
    const real = led.kind === "ok" ? led.real : led.at
    if (!judge.judgeReal(real, "view", file).open) return { real: file, was: "closed" }
    if (led.kind === "missing" || s.by.has(real)) return { real, was: "absent" }
    if (!led.stat.isFile()) return null
    const notCopied: Found = { real, was: "not_copied", size: led.stat.size }
    if (led.stat.size > BEFORE.fileBytes) return notCopied
    const opened = await judge.openReal(real, "file")
    if (!opened.ok) return notCopied
    try {
      const bytes = await readHead(opened.handle, BEFORE.fileBytes + 1)
      return bytes.length > BEFORE.fileBytes ? { ...notCopied, size: SOME_SIZE } : { real, was: "copied", bytes: Buffer.from(bytes) }
    } catch {
      return notCopied
    } finally {
      await opened.handle.close().catch(() => {})
    }
  }

  /** In its turn: what `first` does, then the index. What goes wrong is said in the log; what is in memory stays. */
  #write(id: string, s: Session, first?: () => Promise<void>): Promise<void> {
    s.chain = s.chain.then(async () => {
      try {
        await first?.()
      } catch (e) {
        this.#o.report("changes_store_failed", errorWord(e))
      }
      try {
        await this.#o.folder.ensureDir(`${ROOT}/${id}`)
        await this.#o.folder.writeFile(`${ROOT}/${id}/index.json`, JSON.stringify(s.index))
      } catch (e) {
        this.#o.report("changes_store_failed", errorWord(e))
      }
    })
    return s.chain
  }
}

const good = (id: unknown): id is string => typeof id === "string" && SESSION_ID.test(id)

/** The file a call is about to write, absolute; null when it isn't such a call. */
function named(call: BeforeEdit): string | null {
  if (typeof call !== "object" || call === null || !good(call.sessionId)) return null
  const field = NAMES.get(call.tool)
  const input = call.input as Record<string, unknown> | null
  if (field === undefined || typeof input !== "object" || input === null || !Object.hasOwn(input, field)) return null
  const p = input[field]
  if (typeof p !== "string" || p === "" || p.includes("\0") || p.length > FILES.path) return null
  if (path.isAbsolute(p)) return path.resolve(p)
  return typeof call.folder === "string" && path.isAbsolute(call.folder) ? path.resolve(call.folder, p) : null
}

function within(real: string, folder: string | undefined): { folder: string; path: string } {
  const f = folder !== undefined && path.isAbsolute(folder) ? path.resolve(folder) : undefined
  if (f !== undefined && f !== "/" && real.startsWith(f + "/")) return { folder: f, path: real.slice(f.length + 1) }
  return { folder: path.dirname(real), path: path.basename(real) }
}
