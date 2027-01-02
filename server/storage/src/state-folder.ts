/**
 * The server's state folder and the one way to write and read a file in it (STORAGE §1).
 *
 * Writing: `<name>.tmp-<random>` beside the file, created new and never through a link, written whole, given its
 * permissions, flushed, closed, renamed over the old one in one step, then the folder flushed. One write at a time per
 * file, in the order asked. A reader therefore sees the old file or the new one, never half.
 *
 * Reading: never through a link; missing, damaged, newer-format and unreadable are told apart (`readJson`).
 *
 * Damaged files are renamed `<name>.damaged-<time>` (`setAside`), the newest three kept, never overwritten.
 */
import { randomBytes } from "node:crypto"
import { posix as path } from "node:path"
import { type Disk, type DiskHandle, type DiskStat, F, StorageError, type StorageWhy, asStorageError, errnoOf } from "./disk.ts"
import type { Clock } from "./clock.ts"
import type { Notify } from "./notices.ts"
import { DAMAGED_KEPT } from "./limits.ts"
import { newContext, type Reader } from "../../../contract/ts/read.ts"

/** The format this version writes and understands (STORAGE §1). */
export const FORMAT = 1

/** The rights a folder of ours is made with: nobody else's business, but for the recogniser's files (STORAGE §2.9). */
export function folderMode(rel: string): number {
  return rel === "speech" || rel === "speech/files" || rel.startsWith("speech/files/") ? 0o755 : 0o700
}

/** Six bytes: a leftover of an earlier write is met once in 280 million million. */
const TMP_BYTES = 6
const TMP_RE = new RegExp(`\\.tmp-[0-9a-f]{${2 * TMP_BYTES}}$`)

/** A page of memory, the least a disk hands over; and a megabyte, more than any file of ours but the logs. */
const READ_LEAST = 4096
const READ_MOST = 1024 ** 2

export type ReadResult =
  | { kind: "missing" }
  | { kind: "ok"; data: Buffer }
  /** There, but not readable as a plain file of ours: a link, a folder, no permission, or an input/output failure. */
  | { kind: "unreadable"; error: StorageError }

export type JsonRead =
  | { kind: "missing" }
  /** The raw object as on disk, unknown fields included, with its shape checked. */
  | { kind: "ok"; value: Record<string, unknown> }
  /**
   * Not UTF-8, not JSON, not an object, no valid `format`, or the wrong shape. `detail` is for tests only. `read`: what it is as
   * JSON, where it is that: for counting what was lost, never to be believed.
   */
  | { kind: "damaged"; detail: string; read?: unknown }
  /** A `format` higher than this version knows. */
  | { kind: "newer"; format: number; read?: unknown }
  | { kind: "unreadable"; error: StorageError }

export interface EntryInfo {
  kind: "file" | "folder" | "link" | "other"
  size: number
  mtimeMs: number
  mode: number
  uid: number
}

function infoOf(s: DiskStat): EntryInfo {
  const kind = s.isSymbolicLink() ? "link" : s.isDirectory() ? "folder" : s.isFile() ? "file" : "other"
  return { kind, size: s.size, mtimeMs: s.mtimeMs, mode: s.mode & 0o7777, uid: s.uid }
}

/** What is said of anything but a file that stands where a file of ours should. */
const NO_FILE: Record<Exclude<EntryInfo["kind"], "file">, StorageWhy> = { folder: "folder", link: "link", other: "not_a_file" }

function mustBeFile(i: EntryInfo, rel: string): void {
  if (i.kind !== "file") throw new StorageError(NO_FILE[i.kind], rel)
}

/** The steps of a path relative to the state folder: plain names, so that none leads up, out or to the folder itself. */
export function checkRelative(rel: string): string[] {
  const steps = typeof rel === "string" ? rel.split("/") : [""]
  if (steps.some((s) => s === "" || s === "." || s === ".." || /[\0\\]/.test(s))) throw new StorageError("io", String(rel), undefined, "not a path inside the state folder")
  return steps
}

/** `name` in the folder that `rel` lies in. */
const beside = (rel: string, name: string): string => path.join(path.dirname(rel), name)

const bytesOf = (data: string | Uint8Array): Uint8Array => (typeof data === "string" ? Buffer.from(data, "utf8") : data)

export interface StateFolderOptions {
  /** Absolute path of the state folder, handed in by the host. Checked by `checkStateFolder` first. */
  root: string
  disk: Disk
  clock: Clock
  notify: Notify
}

export class StateFolder {
  readonly root: string
  readonly disk: Disk
  readonly clock: Clock
  readonly notify: Notify
  /** What was asked last of each file, and only its end. */
  readonly #last = new Map<string, Promise<void>>()

  constructor(o: StateFolderOptions) {
    if (!path.isAbsolute(o.root)) throw new StorageError("io", o.root, undefined, "the state folder must be an absolute path")
    this.root = path.normalize(o.root)
    this.disk = o.disk
    this.clock = o.clock
    this.notify = o.notify
  }

  /** The absolute path of `rel`. */
  abs(rel: string): string {
    return path.join(this.root, ...checkRelative(rel))
  }

  /** The same, and for "" or "." the state folder itself. */
  #dir(relDir: string): string {
    return relDir === "" || relDir === "." ? this.root : this.abs(relDir)
  }

  /** One thing at a time with each file, in the order asked. */
  exclusive<T>(rel: string, fn: () => Promise<T>): Promise<T> {
    const mine = (this.#last.get(rel) ?? Promise.resolve()).then(fn)
    const over = mine.then(() => {}, () => {})
    this.#last.set(rel, over)
    void over.then(() => {
      if (this.#last.get(rel) === over) this.#last.delete(rel)
    })
    return mine
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What is there

  /** What stands at `rel` ("" = the state folder), without following a link; `null` when nothing does. */
  async info(rel: string): Promise<EntryInfo | null> {
    try {
      return infoOf(await this.disk.lstat(this.#dir(rel)))
    } catch (e) {
      const code = errnoOf(e)
      if (code === "ENOENT" || code === "ENOTDIR") return null
      throw asStorageError(e, rel)
    }
  }

  /**
   * Goes down to `relDir`, looking at every folder on the way: each must be a real one. A link or a file in the place of one is refused,
   * never followed or replaced. Where one is missing `make` may make it; `false`: it wasn't there and wasn't made.
   */
  async #downTo(relDir: string, make?: (rel: string) => Promise<void>): Promise<boolean> {
    if (relDir === "" || relDir === ".") return true
    const steps = checkRelative(relDir)
    for (const [n] of steps.entries()) {
      const rel = steps.slice(0, n + 1).join("/")
      let i = await this.info(rel)
      if (!i && make) {
        await make(rel)
        i = await this.info(rel)
      }
      if (!i) return false
      if (i.kind !== "folder") throw new StorageError(i.kind === "link" ? "link" : "folder", rel)
    }
    return true
  }

  /** Makes sure that `relDir` and each folder above it are there, those that are missing with the rights of `folderMode`. */
  async ensureDir(relDir: string): Promise<void> {
    const there = await this.#downTo(relDir, async (rel) => {
      const at = this.abs(rel)
      const mode = folderMode(rel)
      try {
        await this.disk.mkdir(at, mode)
        if (mode !== 0o700) await this.disk.chmod(at, mode) // the umask doesn't decide
        await this.disk.syncDir(path.dirname(at))
      } catch (e) {
        if (errnoOf(e) !== "EEXIST") throw asStorageError(e, rel) // made by somebody else just now: looked at like any other
      }
    })
    if (!there) throw new StorageError("io", relDir, "ENOENT")
  }

  /** Names in a folder of ours ("" = the state folder), by the alphabet. Missing → none. */
  async list(relDir: string): Promise<string[]> {
    if (!(await this.#downTo(relDir))) return []
    try {
      return (await this.disk.readdir(this.#dir(relDir))).sort()
    } catch (e) {
      if (errnoOf(e) === "ENOENT") return []
      throw asStorageError(e, relDir)
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // The one way to write a file

  /**
   * Writes `data` as the whole new content of `rel`, safely (see the top of this file). Resolves only once the new
   * content and the folder entry are flushed to disk. Rejects with a `StorageError` if anything fails; then the old
   * content is still there (except when only the final folder flush failed: the new content may then be in place, but
   * the caller is not told "done").
   *
   * `mode` is set explicitly on the new file (the umask doesn't decide). Default 0600.
   */
  async writeFile(rel: string, data: string | Uint8Array, opts: { mode?: number } = {}): Promise<void> {
    checkRelative(rel)
    return this.exclusive(rel, () => this.#writeNow(rel, data, opts.mode ?? 0o600))
  }

  async #writeNow(rel: string, data: string | Uint8Array, mode: number): Promise<void> {
    await this.ensureDir(path.dirname(rel))
    const old = await this.info(rel)
    if (old) mustBeFile(old, rel)
    const target = this.abs(rel)
    const tmp = `${target}.tmp-${randomBytes(TMP_BYTES).toString("hex")}`
    try {
      const h = await this.disk.open(tmp, F.createNew, mode)
      try {
        await this.#writeAll(h, bytesOf(data), 0, rel)
        await h.chmod(mode)
        await h.sync()
      } catch (e) {
        await h.close().catch(() => {})
        throw e
      }
      await h.close()
      await this.disk.rename(tmp, target)
    } catch (e) {
      await this.disk.unlink(tmp).catch(() => {})
      throw asStorageError(e, rel)
    }
    await this.#flush(rel)
  }

  /** From `at` on; `null`: at the end, wherever that is. */
  async #writeAll(h: DiskHandle, bytes: Uint8Array, at: number | null, rel: string): Promise<void> {
    for (let done = 0; done < bytes.length; ) {
      const n = await h.write(bytes, done, bytes.length - done, at === null ? null : at + done)
      if (n <= 0) throw new StorageError("io", rel, undefined, `${rel}: short write`)
      done += n
    }
  }

  /** Flushes the folder `rel` lies in: until then a new name, or that one is gone, may be forgotten when the power goes. */
  async #flush(rel: string): Promise<void> {
    try {
      await this.disk.syncDir(path.dirname(this.abs(rel)))
    } catch (e) {
      throw asStorageError(e, rel)
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // The one way to read a file

  /** Reads `rel` whole, never through a link. */
  async readFile(rel: string): Promise<ReadResult> {
    let h: DiskHandle | undefined
    try {
      if (!(await this.#downTo(path.dirname(rel)))) return { kind: "missing" }
      h = await this.disk.open(this.abs(rel), F.read, 0)
      const s = infoOf(await h.stat())
      mustBeFile(s, rel)
      // One byte more than it says, so that a file that hasn't grown is over after two reads. One that says nothing of its size is read a page at a time.
      const parts: Buffer[] = []
      for (let at = 0; ; at += parts.at(-1)!.length) {
        const room = Buffer.alloc(Math.min(Math.max(s.size - at + 1, READ_LEAST), READ_MOST))
        const n = await h.read(room, 0, room.length, at)
        if (n === 0) return { kind: "ok", data: Buffer.concat(parts) }
        parts.push(room.subarray(0, n))
      }
    } catch (e) {
      const code = errnoOf(e)
      if (!h && code === "ENOENT") return { kind: "missing" }
      const refused = !h && !(e instanceof StorageError) && (code === "EACCES" || code === "EPERM")
      return { kind: "unreadable", error: refused ? new StorageError("no_permission", rel, code) : asStorageError(e, rel) }
    } finally {
      await h?.close().catch(() => {})
    }
  }

  /**
   * Reads a JSON file of ours: UTF-8, one object, `format` an integer (1 here). `check` (a reader from
   * `contract/read.ts` or `shapes.ts`) checks the shape; the value returned is the raw object, so fields this version
   * doesn't know are still in it and are written back.
   */
  async readJson(rel: string, check: Reader<unknown>): Promise<JsonRead> {
    const r = await this.readFile(rel)
    return r.kind === "ok" ? parseJson(r.data, check) : r
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Damaged files

  /** Renames `rel` to `<rel>.damaged-<time>`, never over anything, and keeps the newest three. Returns the new relative name. */
  setAside(rel: string): Promise<string> {
    return this.exclusive(rel, async () => {
      const aside = await this.#asideName(rel)
      try {
        await this.disk.rename(this.abs(rel), this.abs(aside))
      } catch (e) {
        throw asStorageError(e, rel)
      }
      await this.#flush(rel)
      await this.#asideMost(rel).catch(() => {})
      return aside
    })
  }

  /**
   * Puts `data` in the place of `rel` and keeps what stood there as `<rel>.damaged-<time>`: copied first, then replaced in one step, so
   * that `rel` is never missing in between (unlike `setAside` and a write after it). For a file whose absence means more than its
   * damage does. If the copy can't be kept, nothing is replaced. Returns the copy's relative name.
   */
  replaceKeeping(rel: string, data: string | Uint8Array, opts: { mode?: number } = {}): Promise<string> {
    return this.exclusive(rel, async () => {
      const old = await this.readFile(rel)
      if (old.kind === "unreadable") throw old.error
      if (old.kind === "missing") throw new StorageError("io", rel, "ENOENT")
      const aside = await this.#asideName(rel)
      await this.#writeNow(aside, old.data, 0o600)
      await this.#writeNow(rel, data, opts.mode ?? 0o600)
      await this.#asideMost(rel).catch(() => {})
      return aside
    })
  }

  /** The name to set `rel` aside under now. Of the same moment there may be another: `-1`, `-2` after it. */
  async #asideName(rel: string): Promise<string> {
    const first = `${rel}.damaged-${this.clock.now()}`
    let name = first
    for (let n = 1; await this.info(name); n++) name = `${first}-${n}`
    return name
  }

  /** Deletes all but the newest `DAMAGED_KEPT` of what was set aside of `rel`. */
  async #asideMost(rel: string): Promise<void> {
    const base = path.basename(rel)
    const aside = (await this.list(path.dirname(rel))).flatMap((name) => {
      const m = name.startsWith(base) ? /^\.damaged-(\d+)(?:-(\d+))?$/.exec(name.slice(base.length)) : null
      return m ? [{ name, at: Number(m[1]), nth: Number(m[2] ?? 0) }] : []
    })
    const over = aside.sort((a, b) => b.at - a.at || b.nth - a.nth).slice(DAMAGED_KEPT)
    for (const { name } of over) await this.disk.unlink(this.abs(beside(rel, name)))
    if (over.length > 0) await this.#flush(rel)
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What other parts need besides (attachments, sealed folders, the app file, logs)

  /** At the start, before any store is opened: removes what writes that were stopped left in `relDir`. Returns what it was. */
  async cleanTemps(relDir = ""): Promise<string[]> {
    const removed: string[] = []
    for (const name of await this.list(relDir)) {
      if (!TMP_RE.test(name)) continue
      const rel = path.join(relDir, name)
      const i = await this.info(rel)
      if (!i || i.kind === "folder") continue
      await this.disk.unlink(this.abs(rel)).catch(() => {})
      removed.push(rel)
    }
    return removed
  }

  /** Removes one file (or a link itself, never what it points at). Returns false when nothing was there. */
  remove(rel: string): Promise<boolean> {
    return this.exclusive(rel, async () => {
      const i = await this.info(rel)
      if (!i) return false
      if (i.kind === "folder") throw new StorageError("folder", rel)
      if (!(await this.#unlink(rel))) return false
      await this.#flush(rel)
      return true
    })
  }

  /** `false`: somebody else was quicker. */
  async #unlink(rel: string): Promise<boolean> {
    try {
      await this.disk.unlink(this.abs(rel))
      return true
    } catch (e) {
      if (errnoOf(e) === "ENOENT") return false
      throw asStorageError(e, rel)
    }
  }

  /** Removes a folder of ours and everything in it, never following a link (links are removed themselves). */
  async removeTree(relDir: string): Promise<boolean> {
    const i = await this.info(relDir)
    if (!i) return false
    if (i.kind !== "folder") {
      await this.remove(relDir)
      return true
    }
    // A session's view of its packages is made so that nobody writes there: neither could we.
    if ((i.mode & 0o300) !== 0o300) await this.disk.chmod(this.abs(relDir), 0o700).catch(() => {})
    for (const name of await this.list(relDir)) {
      const rel = `${relDir}/${name}`
      if ((await this.info(rel))?.kind === "folder") await this.removeTree(rel)
      else await this.#unlink(rel)
    }
    try {
      await this.disk.rmdir(this.abs(relDir))
    } catch (e) {
      throw asStorageError(e, relDir)
    }
    await this.#flush(relDir)
    return true
  }

  /** Empties a folder of ours and leaves it standing (something may have it open or mounted). Missing → nothing to do. */
  async empty(relDir: string): Promise<void> {
    for (const name of await this.list(relDir)) await this.removeTree(`${relDir}/${name}`)
  }

  /** Opens a file of ours that is changed where it stands, made if it isn't there, with `mode` whatever it had, never through a link. */
  async #openOwn(rel: string, flags: number, mode: number): Promise<DiskHandle> {
    await this.ensureDir(path.dirname(rel))
    let h: DiskHandle | undefined
    try {
      h = await this.disk.open(this.abs(rel), flags, mode)
      const i = infoOf(await h.stat())
      mustBeFile(i, rel)
      if ((i.mode & 0o777) !== mode) await h.chmod(mode)
      return h
    } catch (e) {
      await h?.close().catch(() => {})
      throw asStorageError(e, rel)
    }
  }

  /**
   * Appends to a file of ours (logs), made 0600 if new. `sync` flushes before resolving.
   * Not the safe whole-file write: for logs only, where a cut last line is acceptable.
   */
  appendFile(rel: string, data: string | Uint8Array, opts: { mode?: number; sync?: boolean } = {}): Promise<void> {
    return this.exclusive(rel, async () => {
      const h = await this.#openOwn(rel, F.append, opts.mode ?? 0o600)
      try {
        await this.#writeAll(h, bytesOf(data), null, rel)
        if (opts.sync) await h.sync()
      } catch (e) {
        throw asStorageError(e, rel)
      } finally {
        await h.close().catch(() => {})
      }
    })
  }

  /** Opens a file of ours for reading and writing at positions (a resumed upload's `data`). The caller closes the handle. */
  openPrivate(rel: string, opts: { mode?: number } = {}): Promise<DiskHandle> {
    return this.#openOwn(rel, F.readWrite, opts.mode ?? 0o600)
  }

  /** Renames a file or folder of ours inside the state folder (e.g. a finished upload into place), then flushes both folders. */
  async move(fromRel: string, toRel: string): Promise<void> {
    const from = await this.info(fromRel)
    if (!from) throw new StorageError("io", fromRel, "ENOENT")
    if (from.kind === "link") throw new StorageError("link", fromRel)
    const to = await this.info(toRel)
    if (to) mustBeFile(to, toRel)
    await this.ensureDir(path.dirname(toRel))
    try {
      await this.disk.rename(this.abs(fromRel), this.abs(toRel))
    } catch (e) {
      throw asStorageError(e, toRel)
    }
    await this.#flush(toRel)
    if (path.dirname(fromRel) !== path.dirname(toRel)) await this.#flush(fromRel)
  }
}

/** Parses the bytes of one of our JSON files (see `readJson`). */
export function parseJson(data: Uint8Array, check: Reader<unknown>): JsonRead {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data)
  } catch {
    return { kind: "damaged", detail: "not UTF-8" }
  }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return { kind: "damaged", detail: "not JSON" }
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { kind: "damaged", detail: "not an object", read: v }
  const o = v as Record<string, unknown>
  const f = o.format
  if (typeof f !== "number" || !Number.isInteger(f) || f < 1) return { kind: "damaged", detail: "no valid format", read: o }
  if (f > FORMAT) return { kind: "newer", format: f, read: o }
  try {
    check(o, "$", newContext())
  } catch (e) {
    return { kind: "damaged", detail: e instanceof Error ? e.message : "wrong shape", read: o }
  }
  return { kind: "ok", value: o }
}

/** Serialises one of our files: `format` first, two-space indented, ending in a line break. */
export function serialise(value: Record<string, unknown>): string {
  const { format: _f, ...rest } = value
  return JSON.stringify({ format: FORMAT, ...rest }, null, 2) + "\n"
}
