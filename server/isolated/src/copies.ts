/**
 * The copies isolated sessions work on (DESIGN §10.3, §10.18, STORAGE §2.9, SAFETY TS-7, TS-8, TS-12): made for a start, noted at the end, thrown
 * away. All reading and writing of repositories is the files piece's (`work`); here it is decided what is made and what may go.
 *
 * `copies/<id>/` (0700, never mounted) belongs to the session it was made for. A conversation that went on under another id has a record that
 * names the same folder. In it lies `copy/`, the only thing a container gets, and what the files piece keeps while work is brought. The session
 * can write everything in the copy, so nothing here believes a word in it.
 */
import fs from "node:fs"
import path from "node:path"
import type { LeftWork, Refusal, SealedCopy } from "../../codec/src/index.ts"
import { refuse } from "../../codec/src/index.ts"
import { clean } from "../../conversations/src/index.ts"
import type { CopyAt, ProtectedAtStart, WorkJobs } from "../../files/src/index.ts"
import { FILES, sealedPatch, type ServerStorage } from "../../storage/src/index.ts"
import type { Clock, Report } from "../../box/src/ports.ts"
import type { Records, SealedRecord } from "../../box/src/records.ts"
import type { Refused } from "../../box/src/refused.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import { inside, SESSION_ID } from "../../box/src/util.ts"
import { PATCH_BYTES_MAX, PATCH_KEPT_DAYS, PATH_CHARS, SAYS_CHARS } from "../../box/src/values.ts"
import { exists, plainDir, repositoryOf } from "../../box/src/small-files.ts"
import { SAYS } from "../../box/src/words.ts"

/** What the copies need of the files piece. */
export interface CopyWork {
  work: Pick<WorkJobs, "copy" | "patch" | "remove" | "place" | "back" | "read">
  protectedListOf(repository: string): Promise<ProtectedAtStart>
}
export interface CopyLimits {
  patch: number
}
export const COPY_LIMITS: CopyLimits = { patch: PATCH_BYTES_MAX }
/** How large one may be: what its session may write in all, since a copy counts whole (DESIGN §10.33). */
export interface CopyRoom {
  /** By the size it was given itself, or the one for all; null: no limit. */
  most(disk: RoomSize | undefined): number | null
  /** What may still be written before the computer has less than it keeps for itself; null: it can't be told. */
  spare(): number | null
  /** Less than that is free already: the refusal; null: there is room. */
  noRoom(): Promise<Refused | null>
}
const PATCH_KEPT_MS = PATCH_KEPT_DAYS * 24 * 3600_000

/** The folder of the copy in its keep, and the name it has once it is thrown away: the files piece's, which clears what a stop left of one. */
const COPY = "copy"
const GOING = "going"
/** Names of closed files a session's page has room for, each as long as a path may be. */
const LEFT_NAMES = 50

export interface CopiesDeps {
  files: CopyWork
  storage: Pick<ServerStorage, "folder" | "files">
  records: Records
  clock: Clock
  report: Report
  limits?: Partial<CopyLimits> | undefined
  room: CopyRoom
  /** Something in this session's record changed that others are told. */
  changed(sessionId: string): void
  /** Whether a container has this copy, or is being given it, or its end isn't finished. */
  inUse(keep: string): boolean
}

/** What is known of the project before there is a copy, for the record its start is about to write. */
interface Before {
  protectedList: ProtectedAtStart
  pushPlaceThen?: { host: string; path: string }
}

export class Copies {
  readonly dir: string
  readonly #d: CopiesDeps
  readonly #limits: CopyLimits
  readonly #before = new Map<string, Before>()
  /** When each ended, as `about.json` has it. */
  readonly #ends = new Map<string, number>()
  /** Being thrown away, or something is taken out of it: no container gets one of them. */
  readonly #held = new Set<string>()
  #line: Promise<unknown> = Promise.resolve()

  constructor(d: CopiesDeps) {
    this.#d = d
    this.#limits = { ...COPY_LIMITS, ...d.limits }
    // A container is given real paths only; links above the state folder are the owner's own.
    this.dir = path.join(fs.realpathSync.native(d.storage.folder.root), "copies")
  }

  // ---- What is there ------------------------------------------------------------------------------------------------

  keepDir(keep: string): string {
    return path.join(this.dir, keep)
  }
  /** The copy's own folder, by its real place: a container is given no other. */
  rootOf(keep: string): string {
    return path.join(this.keepDir(keep), COPY)
  }
  /** Every copy that is there, by the id it was made for. */
  keeps(): string[] {
    try {
      return fs.readdirSync(this.dir).filter((n) => SESSION_ID.test(n) && plainDir(this.rootOf(n)))
    } catch {
      return []
    }
  }
  /** Whose copy this record's session works on; undefined: on none. */
  keepOf(rec: Pick<SealedRecord, "copy" | "writeFolder"> | undefined): string | undefined {
    if (!rec?.copy || !inside(rec.writeFolder, this.dir)) return undefined
    const [keep, name] = path.relative(this.dir, rec.writeFolder).split("/")
    return keep !== undefined && SESSION_ID.test(keep) && name === COPY ? keep : undefined
  }
  /** The records of every id that goes on in this copy; the one it was made for first. */
  sharing(keep: string): SealedRecord[] {
    return this.#d.records.ids().map((id) => this.#d.records.get(id)!).filter((r) => this.keepOf(r) === keep).sort((a, b) => Number(b.sessionId === keep) - Number(a.sessionId === keep))
  }
  /** What the files piece asks for a copy by. */
  where(rec: SealedRecord): CopyAt {
    return { copy: this.rootOf(this.keepOf(rec)!), real: rec.copy!.real, beganAtCommit: rec.copy!.beganAtCommit }
  }
  held(keep: string): boolean {
    return this.#held.has(keep)
  }
  /** What the files piece is doing with it, as its own files beside the copy say; old files that couldn't be put back yet count as brought. */
  under(keep: string): "brought" | "pushed" | null {
    if (exists(path.join(this.keepDir(keep), "bringing.json"))) return "brought"
    return exists(path.join(path.dirname(this.dir), "outgoing", keep)) ? "pushed" : null
  }

  // ---- For a start ----------------------------------------------------------------------------------------------------

  /** All of it, or nothing is left. One at a time: what is counted before one is made still holds then. */
  make(m: { sessionId: string; folder: string; signal: AbortSignal; disk?: RoomSize | undefined }): Promise<{ folder: string; copy: SealedCopy } | { refused: Refusal }> {
    const p = this.#line.then(() => this.#make(m))
    this.#line = p.catch(() => {})
    return p
  }
  async #make(m: { sessionId: string; folder: string; signal: AbortSignal; disk?: RoomSize | undefined }): Promise<{ folder: string; copy: SealedCopy } | { refused: Refusal }> {
    const { folder, files } = this.#d.storage
    const { work, protectedListOf } = this.#d.files
    const { room } = this.#d
    const no = (says: string): { refused: Refusal } => refuse("server_broke", says, "later")
    if (!SESSION_ID.test(m.sessionId) || this.#d.records.get(m.sessionId)) return no(SAYS.copy.failed)
    // What the project says of itself is read before there is a copy, and never again (TS-7, TS-72).
    const top = repositoryOf(m.folder)
    if (top === undefined || isSubmodule(top)) return nothingToCopy(top)
    const place = await work.place(m.folder).catch(() => null)
    const before: Before = { protectedList: await protectedListOf(top), ...(place?.r === "place" ? { pushPlaceThen: { host: place.host, path: place.path } } : {}) }
    const rel = `copies/${m.sessionId}`
    if (await folder.info(rel)) return no(SAYS.copy.failed)
    let whole = false
    try {
      await folder.ensureDir(rel)
      const none = await room.noRoom()
      if (none) return none
      const each = room.most(m.disk) ?? Number.MAX_SAFE_INTEGER
      const spare = room.spare() ?? Number.MAX_SAFE_INTEGER
      const r = await work.copy({ folder: m.folder, to: this.rootOf(m.sessionId), maxBytes: Math.min(each, spare), signal: m.signal })
      if (m.signal.aborted) return no(SAYS.copy.failed)
      if (r.r !== "made") {
        // Small enough by itself: what is in its way is what the computer keeps free.
        if (r.r === "too_large" && spare < each && (r.size === undefined || r.size <= each)) return (await room.noRoom()) ?? refuse("no_room", SAYS.copy.noRoom(r.size, spare), "later")
        switch (r.r) {
          case "no_repository":
          case "no_commit":
            return nothingToCopy(top)
          case "too_large":
            return refuse("too_large", SAYS.copy.tooLarge(r.size, each), "no", { field: "sealed.onCopy", limit: each, limitUnit: "bytes", ...(r.size !== undefined ? { size: r.size } : {}) })
          case "refused":
            return refuse("forbidden", SAYS.copy.mayNot, "no", { field: "folder" })
          default:
            return no(r.why === "disk_full" ? SAYS.copy.diskFull : SAYS.copy.failed)
        }
      }
      if (r.real !== top || !plainDir(this.rootOf(m.sessionId))) return no(SAYS.copy.failed)
      whole = true
      this.#before.set(m.sessionId, before)
      const cwd = path.join(this.rootOf(m.sessionId), r.inside)
      return { folder: plainDir(cwd) ? cwd : this.rootOf(m.sessionId), copy: { real: r.real, beganAtCommit: r.beganAtCommit, ...(r.beganOnBranch !== undefined ? { beganOnBranch: r.beganOnBranch } : {}) } }
    } catch (e) {
      const code = (e as { code?: unknown }).code
      return no(code === "ENOSPC" || code === "EDQUOT" || code === "disk_full" ? SAYS.copy.diskFull : SAYS.copy.failed)
    } finally {
      if (!whole) {
        await work.remove(this.rootOf(m.sessionId)).catch(() => null)
        await files.removeFolder(rel).catch(() => this.#d.report({ kind: "copy_failed", step: "remove" }))
      }
    }
  }

  /** Why no copy can be made of this folder, as far as that is told before anything is made; null: one could be. */
  async wouldRefuse(folder: string): Promise<{ refused: Refusal } | null> {
    const top = repositoryOf(folder)
    if (top === undefined || isSubmodule(top)) return nothingToCopy(top)
    return this.#d.room.noRoom()
  }

  /** What was known before the copy was made goes into the record, before anybody works on it. Throws when it can't. */
  async noted(sessionId: string): Promise<void> {
    const b = this.#before.get(sessionId)
    if (!b) return
    await this.#d.records.update(sessionId, (r) => {
      r.protectedList = structuredClone(b.protectedList)
      if (b.pushPlaceThen) r.pushPlaceThen = { ...b.pushPlaceThen }
    })
    this.#before.delete(sessionId)
  }

  /** The start came to nothing: nobody worked in it. */
  async drop(sessionId: string): Promise<void> {
    this.#before.delete(sessionId)
    if (this.#d.inUse(sessionId) || this.sharing(sessionId).length > 0) return
    await this.#gone(sessionId)
  }
  async #gone(keep: string): Promise<void> {
    if ((await this.#d.files.work.remove(this.rootOf(keep))).r === "removed") await this.#d.storage.files.removeFolder(`copies/${keep}`)
    else this.#d.report({ kind: "copy_failed", step: "remove" })
    this.#ends.delete(keep)
  }

  // ---- The end, and how long it is kept -----------------------------------------------------------------------------------

  /** A container has it, or has it again: what an earlier end left is part of it. Throws when that can't be noted. */
  async began(sessionId: string, keep: string): Promise<void> {
    this.#ends.delete(keep)
    const about = await this.#d.storage.files.open(FILES.copyAbout, keep)
    if (about.get().endedAt !== undefined) await about.update((a) => void delete a.endedAt)
    if (this.#d.records.get(sessionId)?.leftWork !== undefined) {
      await this.#d.records.update(sessionId, (r) => {
        delete r.leftWork
        delete r.patchSha256
      })
    }
    await this.#d.storage.folder.remove(sealedPatch(sessionId))
  }
  /** From now it is an old one: kept until it is thrown away. Without a time nobody knows how old it is, so it never goes by itself. */
  async ended(keep: string, at = this.#d.clock.now()): Promise<void> {
    this.#ends.set(keep, at)
    try {
      const about = await this.#d.storage.files.open(FILES.copyAbout, keep)
      await about.update((a) => void (a.endedAt = at))
    } catch {
      this.#ends.delete(keep)
      this.#d.report({ kind: "copy_failed", step: "record" })
    }
  }
  /** When its last session ended; undefined while one has it, and when that isn't known. */
  endOf(keep: string): number | undefined {
    return this.#ends.get(keep)
  }

  /**
   * What isn't committed, made into a patch, before anything else is done with the copy. Null: the server is
   * stopping, or can't get to it now; the end is tried again.
   */
  async left(sessionId: string): Promise<{ leftWork: LeftWork; patchSha256?: string } | null> {
    const no = (why: "too_large" | "unreadable" | "disk_full", says: string) => ({ leftWork: { kind: "not_kept" as const, why, says: says.slice(0, SAYS_CHARS) } })
    const rec = this.#d.records.get(sessionId)
    if (!rec || this.keepOf(rec) === undefined) return no("unreadable", SAYS.left.copyGone)
    const at = this.#d.clock.now()
    const r = await this.#d.files.work.patch({ at: this.where(rec), to: this.#d.storage.folder.abs(sealedPatch(sessionId)), maxBytes: this.#limits.patch }).catch(() => ({ r: "failed" as const, why: "other" as const }))
    switch (r.r) {
      case "patch":
        return { leftWork: { kind: "kept", files: r.files, bytes: r.bytes, at, keptUntil: at + PATCH_KEPT_MS, ...(r.leftOut.length > 0 ? { leftOut: r.leftOut.slice(0, LEFT_NAMES).map((n) => clean(n).text.slice(0, PATH_CHARS)) } : {}) }, patchSha256: r.sha256 }
      case "nothing":
        return r.leftOut.length === 0 ? { leftWork: { kind: "nothing_left" } } : no("unreadable", SAYS.left.onlyClosed(r.leftOut))
      case "too_large":
        return no("too_large", SAYS.left.tooMuch(r.left, r.limit))
      case "gone":
        return no("unreadable", SAYS.left.copyGone)
      default:
        if (r.why === "stopped") return null
        return r.why === "disk_full" ? no("disk_full", SAYS.left.diskFull) : no("unreadable", SAYS.left.unreadable)
    }
  }

  /**
   * Thrown away: `may` looks at it, and between its yes and the copy being out of reach nothing else is waited for. Its patch stays its
   * days. `stays`: `may` said no, or somebody has the copy.
   */
  async throwAway(keep: string, may: () => Promise<boolean>): Promise<"done" | "stays" | "failed"> {
    const went = await this.alone(keep, async () => {
      if (!(await may()) || this.#d.inUse(keep) || this.under(keep) !== null) return "stays"
      try {
        fs.renameSync(this.rootOf(keep), path.join(this.keepDir(keep), GOING))
        return "done"
      } catch {
        return "failed"
      }
    })
    if (went !== "done") return went ?? "stays"
    const at = this.#d.clock.now()
    for (const r of this.sharing(keep)) {
      await this.#d.records.update(r.sessionId, (d) => {
        if (d.copy) d.copy.keptUntil = at
      }).catch(() => this.#d.report({ kind: "copy_failed", step: "record" }))
      this.#d.changed(r.sessionId)
    }
    await this.#cleared(keep)
    return "done"
  }
  async #cleared(keep: string): Promise<void> {
    const r = await this.#d.files.work.remove(path.join(this.keepDir(keep), GOING)).catch(() => null)
    if (r?.r !== "removed") return this.#d.report({ kind: "copy_failed", step: "remove" })
    this.#ends.delete(keep)
    await this.#d.storage.files.removeFolder(`copies/${keep}`).catch(() => this.#d.report({ kind: "copy_failed", step: "remove" }))
  }
  /** Nobody gets this copy while something is done with it. Undefined: somebody has it. */
  async alone<T>(keep: string, f: () => Promise<T>): Promise<T | undefined> {
    if (this.#held.has(keep) || this.#d.inUse(keep) || !plainDir(this.rootOf(keep))) return undefined
    this.#held.add(keep)
    try {
      return await f()
    } finally {
      this.#held.delete(keep)
    }
  }

  // ---- The server's start ------------------------------------------------------------------------------------------------

  /** Once it is known what still runs: what was cut off while it was made goes; one whose session ended meanwhile is old from now. */
  async settle(): Promise<void> {
    for (const keep of this.keeps()) {
      if (this.sharing(keep).length === 0) {
        if (!this.#d.inUse(keep)) await this.#gone(keep).catch(() => this.#d.report({ kind: "copy_failed", step: "remove" }))
        continue
      }
      const about = await this.#d.storage.files.open(FILES.copyAbout, keep).catch(() => null)
      const at = about?.get().endedAt
      if (at !== undefined) this.#ends.set(keep, at)
      else if (about && !this.#d.inUse(keep)) await this.ended(keep)
    }
    await this.tidy()
  }
  /** Patches past their days go. */
  async tidy(): Promise<void> {
    const now = this.#d.clock.now()
    for (const id of this.#d.records.ids()) {
      const l = this.#d.records.get(id)?.leftWork
      if (l?.kind === "kept" && now >= l.keptUntil) await this.#d.storage.folder.remove(sealedPatch(id)).catch(() => {})
    }
  }

  /** What a copy takes on the disk. */
  size(keep: string): Promise<number> {
    return sizeOf(this.keepDir(keep))
  }
}

const nothingToCopy = (top: string | undefined): { refused: Refusal } => refuse("invalid", top !== undefined && isSubmodule(top) ? SAYS.copy.submodule : SAYS.copy.nothingToCopy, "no", { field: "sealed.onCopy" })
/** Its history lies in the repository around it: `.git` is a file there that leads to it. */
function isSubmodule(top: string): boolean {
  try {
    const at = path.join(top, ".git")
    return fs.lstatSync(at).isFile() && /^gitdir: .*\/modules\//.test(fs.readFileSync(at, "utf8"))
  } catch {
    return false
  }
}

/** Entries read before other work gets its turn. */
const TURN_ENTRIES = 200
/** What a folder takes on the disk, links not followed, letting other work run in between. */
export async function sizeOf(dir: string): Promise<number> {
  let bytes = 0
  const todo = [dir]
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    const here = await fs.promises.readdir(at, { withFileTypes: true }).catch(() => [])
    for (const [i, e] of here.entries()) {
      if (i % TURN_ENTRIES === TURN_ENTRIES - 1) await new Promise<void>((go) => setImmediate(go))
      const p = path.join(at, e.name)
      if (e.isDirectory()) todo.push(p)
      else bytes += (fs.lstatSync(p, { throwIfNoEntry: false })?.blocks ?? 0) * 512
    }
  }
  return bytes
}
