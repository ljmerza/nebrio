/**
 * Packages kept once for all isolated sessions (DESIGN §10.18, STORAGE §2.9, SAFETY TS-78, TS-79, TS-80):
 *
 *   packages/<algorithm>/<sum>     a file, 0400, called by its contents: nobody can put another in its place
 *   packages/part/                 what is being fetched, gone at every start
 *   packages/views/<sessionId>/    0500, links to exactly what this session's own lock file names; all its container sees
 *   packages/index.json            how large each is and when it was last used; made anew from the files when it is damaged
 *
 * Only this fills it, from the registry, by `package-fetch.ts`; nothing a session does or fetches comes in. Every sum is looked
 * at again when a package is given, into a view and out of the door. Nothing is unpacked and nothing is run.
 */
import fs from "node:fs"
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import type { LockedPackage } from "../../files/src/work/types.ts"
import type { PackagesFile } from "../../../contract/ts/storage.ts"
import type { JsonStore } from "../../storage/src/index.ts"
import type { Own } from "../../box/src/door/addresses.ts"
import type { DoorNet } from "../../box/src/door/door.ts"
import { EACH_MAX, FETCH_TIMES, fetchPackage, HOSTS_OF, type FetchDeps, type FetchTimes, type From } from "../../box/src/package-fetch.ts"
import type { Clock, Report } from "../../box/src/ports.ts"
import { ensurePrivateDir, SESSION_ID } from "../../box/src/util.ts"
import { PACKAGES_BYTES_MAX } from "../../box/src/values.ts"

type LockedFile = LockedPackage["files"][number]
/** As `PackagesFile` has it, and what PyPI calls the file: a list without names (`requirements.txt`) doesn't say it. */
type KeptRow = PackagesFile["kept"][number] & { file?: string }

export interface StoreOptions {
  stateDir: string
  /** `packages/index.json`. */
  index: JsonStore<PackagesFile>
  clock: Clock
  report: Report
  net: DoorNet
  own: () => Own
  mostBytes?: number
  eachBytes?: number
  times?: Partial<FetchTimes>
  /** The disk is nearly full: nothing more is fetched. */
  low?: () => boolean
  arch?: string
}

const SUM: Record<string, RegExp> = { sha256: /^[0-9a-f]{64}$/, sha512: /^[0-9a-f]{128}$/ }
const goodSum = (f: { algorithm: string; sum: string }): boolean => Object.hasOwn(SUM, f.algorithm) && SUM[f.algorithm]!.test(f.sum)
const keyOf = (f: { algorithm: string; sum: string }): string => `${f.algorithm}-${f.sum}`
/** When a package was last used is written down with others of the same moment. */
const SAVE_MS = 1000
/** Fetched beside each other for one session. */
const AT_ONCE = 4
/** Read piece by piece, whatever its size. */
const READ_BYTES = 256 * 1024
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9.+!_-]{0,199}$/

export class PackageStore {
  readonly dir: string
  readonly #o: StoreOptions
  readonly #kept = new Map<string, KeptRow>()
  readonly #sessions = new Map<string, SessionPackages>()
  readonly #most: number
  #bytes = 0
  #save: NodeJS.Timeout | null = null
  readonly fetching: FetchDeps

  constructor(o: StoreOptions) {
    this.#o = o
    this.#most = o.mostBytes ?? PACKAGES_BYTES_MAX
    this.fetching = { net: o.net, own: o.own, times: { ...FETCH_TIMES, ...o.times }, eachBytes: o.eachBytes ?? EACH_MAX, arch: o.arch ?? process.arch }
    const at = path.join(o.stateDir, "packages")
    ensurePrivateDir(at)
    this.dir = fs.realpathSync.native(at)
    for (const n of ["sha256", "sha512", "part", "views"]) ensurePrivateDir(path.join(this.dir, n))
    for (const n of fs.readdirSync(this.#at("part"))) fs.rmSync(this.#at("part", n), { recursive: true, force: true })
    this.#load()
  }
  #at(...p: string[]): string {
    return path.join(this.dir, ...p)
  }
  fileOf(f: { algorithm: string; sum: string }): string {
    return this.#at(f.algorithm, f.sum)
  }

  // ---- The list ---------------------------------------------------------------------------------------------------------

  #load(): void {
    const listed = new Map<string, KeptRow>()
    for (const k of this.#o.index.get().kept as readonly KeptRow[]) if (goodSum(k)) listed.set(keyOf(k), k)
    // What is there is what the files say; the list only knows when each was used.
    for (const algorithm of ["sha256", "sha512"] as const) {
      for (const sum of fs.readdirSync(this.#at(algorithm))) {
        const f = { algorithm, sum }
        if (!goodSum(f)) continue
        const st = fs.lstatSync(this.fileOf(f))
        const was = listed.get(keyOf(f))
        const row: KeptRow = { ...f, bytes: st.isFile() ? st.size : 0, latestUseAt: was?.latestUseAt ?? Math.floor(st.mtimeMs), ...(typeof was?.file === "string" && FILE_NAME.test(was.file) ? { file: was.file } : {}) }
        this.#kept.set(keyOf(f), row)
        this.#bytes += row.bytes
      }
    }
    if (listed.size !== this.#kept.size || [...listed.keys()].some((k) => !this.#kept.has(k))) {
      this.#o.report({ kind: "packages_list_remade" })
      void this.flush()
    }
  }
  #later(): void {
    this.#save ??= setTimeout(() => void this.flush(), SAVE_MS)
    this.#save.unref()
  }
  /** Writes the list down now. */
  async flush(): Promise<void> {
    if (this.#save) clearTimeout(this.#save)
    this.#save = null
    // Refused by the disk: it is made anew from the files.
    await this.#o.index.update((d) => void (d.kept = structuredClone([...this.#kept.values()]))).catch(() => {})
  }
  room(): { count: number; bytes: number; mostBytes: number } {
    return { count: this.#kept.size, bytes: this.#bytes, mostBytes: this.#most }
  }
  has(f: { algorithm: string; sum: string }): boolean {
    return this.#kept.has(keyOf(f))
  }
  nameOf(f: { algorithm: string; sum: string }): string | undefined {
    return this.#kept.get(keyOf(f))?.file
  }
  used(f: { algorithm: string; sum: string }): void {
    const row = this.#kept.get(keyOf(f))
    if (row) row.latestUseAt = this.#o.clock.now()
    this.#later()
  }
  /** Off the disk; what it took. */
  #drop(key: string): number {
    const row = this.#kept.get(key)
    if (!row) return 0
    try {
      fs.rmSync(this.fileOf(row), { recursive: true, force: true })
    } catch {
      return 0
    }
    this.#kept.delete(key)
    this.#bytes -= row.bytes
    this.#later()
    return row.bytes
  }
  /** Its contents aren't its name any more. */
  damaged(f: { algorithm: string; sum: string }): void {
    if (!this.#kept.has(keyOf(f))) return
    this.#drop(keyOf(f))
    this.#o.report({ kind: "package_damaged" })
  }
  #inUse(key: string): boolean {
    for (const s of this.#sessions.values()) if (s.has(key)) return true
    return false
  }

  /** Takes a file in that has this sum (the caller summed it). False: there is no room, as everything kept is in use. */
  take(f: LockedFile, part: string, bytes: number, name?: string): boolean {
    const key = keyOf(f)
    if (this.#kept.has(key)) this.#drop(key)
    const old = [...this.#kept.entries()].filter(([k]) => !this.#inUse(k)).sort(([, a], [, b]) => a.latestUseAt - b.latestUseAt)
    const free = old.reduce((n, [, r]) => n + r.bytes, 0)
    if (this.#bytes - free + bytes > this.#most) return false
    while (this.#bytes + bytes > this.#most && old.length > 0) this.#drop(old.shift()![0])
    if (this.#bytes + bytes > this.#most) return false
    fs.renameSync(part, this.fileOf(f))
    this.#kept.set(key, { algorithm: f.algorithm, sum: f.sum, bytes, latestUseAt: this.#o.clock.now(), ...(name !== undefined && FILE_NAME.test(name) ? { file: name } : {}) })
    this.#bytes += bytes
    this.#later()
    return true
  }
  part(): string {
    return this.#at("part", randomBytes(12).toString("hex"))
  }
  get low(): boolean {
    return this.#o.low?.() === true
  }
  fetched(kept: number, failed: number): void {
    this.#o.report({ kind: "packages_fetched", kept, failed })
  }

  /** Deletes everything no running session has. */
  async empty(): Promise<{ freedBytes: number; left: number }> {
    let freedBytes = 0
    for (const key of [...this.#kept.keys()]) if (!this.#inUse(key)) freedBytes += this.#drop(key)
    await this.flush()
    return { freedBytes, left: this.#kept.size }
  }

  // ---- Sessions ---------------------------------------------------------------------------------------------------------

  /**
   * What one session's lock file names, in a folder of its own (empty as yet; `fill` puts them in). `reaches`: the hosts it
   * may reach, so that what isn't kept may be fetched for it; none: it gets only what is kept.
   */
  session(id: string, locked: readonly LockedPackage[], reaches: readonly string[]): SessionPackages {
    if (!SESSION_ID.test(id)) throw new Error("no session")
    this.over(id)
    const s = new SessionPackages(this, this.#at("views", id), locked, reaches)
    this.#sessions.set(id, s)
    return s
  }
  /** The folder a session's container sees of it. */
  viewOf(id: string): string {
    return this.#at("views", id)
  }
  /** Its container is gone: so is its view, and what was being fetched for it. */
  over(id: string): void {
    this.#sessions.get(id)?.stop()
    this.#sessions.delete(id)
    if (SESSION_ID.test(id)) removeView(this.#at("views", id))
  }
  /** At a start: views no container has go. */
  keepOnly(ids: readonly string[]): void {
    for (const n of fs.readdirSync(this.#at("views"))) if (!ids.includes(n) && !this.#sessions.has(n)) removeView(this.#at("views", n))
  }
  stop(): void {
    for (const s of this.#sessions.values()) s.stop()
    if (this.#save) void this.flush()
  }
}

function removeView(dir: string): void {
  try {
    if (fs.lstatSync(dir).isDirectory()) fs.chmodSync(dir, 0o700)
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* none there; or at the next start */
  }
}

/** One session's packages. */
export class SessionPackages {
  readonly dir: string
  readonly locked: readonly LockedPackage[]
  readonly #store: PackageStore
  readonly #reaches: ReadonlySet<string>
  readonly #over = new AbortController()
  /** What is in its folder, by algorithm and sum. */
  readonly #in = new Map<string, { from: From; bytes: number }>()
  readonly #linking = new Map<string, Promise<boolean>>()
  readonly #again = new Set<LockedPackage>()
  /** Told after each that came into its folder. */
  given: ((from: From, count: number, bytes: number) => void) | null = null

  constructor(store: PackageStore, dir: string, locked: readonly LockedPackage[], reaches: readonly string[]) {
    this.#store = store
    this.dir = dir
    // Only what can be the name of a kept file counts, whoever read the list.
    this.locked = locked.map((p) => ({ ...p, files: p.files.filter(goodSum) })).filter((p) => p.files.length > 0)
    this.#reaches = new Set(reaches)
    fs.mkdirSync(dir, { mode: 0o500 })
  }
  stop(): void {
    this.#over.abort()
  }
  /** In its folder, or on the way there: neither emptying nor making room takes it. */
  has(key: string): boolean {
    return this.#in.has(key) || this.#linking.has(key)
  }
  /** Whether the server may fetch from there for it. */
  mayFetch(from: From): boolean {
    const h = HOSTS_OF[from]
    return this.#reaches.has(h.files) && (from !== "pypi" || this.#reaches.has(h.ask))
  }
  /** Which of a package's files can be given now. */
  files(p: LockedPackage): LockedFile[] {
    return p.files.filter((f) => this.#in.has(keyOf(f)) || this.#store.has(f))
  }
  fileName(f: LockedFile): string | undefined {
    const n = f.file ?? this.#store.nameOf(f)
    return n !== undefined && FILE_NAME.test(n) ? n : undefined
  }

  /** Everything its list names: what is kept goes in, and what isn't is fetched when it may be. Settles when nothing more comes. */
  async fill(): Promise<void> {
    const missing: LockedPackage[] = []
    for (const p of this.locked) {
      if (this.#over.signal.aborted) return
      let any = false
      for (const f of p.files) if (this.#store.has(f) && (await this.#link(p, f))) any = true
      if (!any && this.mayFetch(p.registry)) missing.push(p)
    }
    await this.#fetch(missing)
  }
  async #fetch(todo: LockedPackage[]): Promise<void> {
    if (todo.length === 0) return
    const signal = AbortSignal.any([this.#over.signal, AbortSignal.timeout(this.#store.fetching.times.allMs)])
    let [kept, failed] = [0, 0]
    const next = async (): Promise<void> => {
      for (let p = todo.shift(); p !== undefined; p = todo.shift()) {
        if (signal.aborted || this.#store.low) return
        if (await this.#one(p, signal)) kept++
        else failed++
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, next))
    if (!this.#over.signal.aborted) this.#store.fetched(kept, failed + todo.length)
  }
  async #one(p: LockedPackage, signal: AbortSignal): Promise<boolean> {
    const part = this.#store.part()
    try {
      const got = await fetchPackage(this.#store.fetching, p, part, signal)
      if (!got || signal.aborted) return false
      // Another session may have brought the same meanwhile.
      if (!this.#store.has(got.file) && !this.#store.take(got.file, part, got.bytes, got.name)) return false
      return await this.#link(p, got.file)
    } catch {
      return false
    } finally {
      fs.rmSync(part, { force: true })
    }
  }

  /** Puts a kept file into its folder, its sum looked at again. */
  #link(p: LockedPackage, f: LockedFile): Promise<boolean> {
    const key = keyOf(f)
    if (this.#in.has(key)) return Promise.resolve(true)
    let l = this.#linking.get(key)
    if (!l) {
      l = this.#putIn(p, f, key).finally(() => this.#linking.delete(key))
      this.#linking.set(key, l)
    }
    return l
  }
  async #putIn(p: LockedPackage, f: LockedFile, key: string): Promise<boolean> {
    const from = this.#store.fileOf(f)
    const h = await summed(from, f)
    if (!h) {
      this.#store.damaged(f)
      return false
    }
    try {
      if (this.#over.signal.aborted) return false
      const to = path.join(this.dir, key)
      fs.chmodSync(this.dir, 0o700)
      try {
        fs.rmSync(to, { force: true })
        try {
          fs.linkSync(from, to)
        } catch (e) {
          // A disk without such links: its own bytes, then.
          if (!["EPERM", "EXDEV", "EMLINK", "ENOTSUP", "EOPNOTSUPP"].includes(String((e as { code?: unknown }).code))) throw e
          fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL)
          fs.chmodSync(to, 0o400)
        }
      } finally {
        fs.chmodSync(this.dir, 0o500)
      }
      this.#in.set(key, { from: p.registry, bytes: h.bytes })
      this.#store.used(f)
      const of = [...this.#in.values()].filter((x) => x.from === p.registry)
      this.given?.(p.registry, of.length, of.reduce((n, x) => n + x.bytes, 0))
      return true
    } catch {
      return false
    } finally {
      await h.handle.close()
    }
  }

  /** One of its own files to be handed out, its sum looked at once more. Null: it isn't on its list, isn't kept, or was damaged. */
  async open(p: LockedPackage, f: LockedFile): Promise<{ handle: fs.promises.FileHandle; bytes: number } | null> {
    if (!this.locked.includes(p) || !p.files.includes(f) || this.#over.signal.aborted) return null
    if (!this.#in.has(keyOf(f)) && !(this.#store.has(f) && (await this.#link(p, f)))) return null
    const h = await summed(path.join(this.dir, keyOf(f)), f)
    if (h) return h
    this.#store.damaged(f)
    this.#in.delete(keyOf(f))
    // Fetched anew, beside whatever the one who asked gets now.
    if (this.mayFetch(p.registry) && !this.#again.has(p)) {
      this.#again.add(p)
      void this.#fetch([p]).catch(() => {}).finally(() => this.#again.delete(p))
    }
    return null
  }
}

/** A plain file that has this sum, open at its beginning; null for anything else. */
async function summed(at: string, f: LockedFile): Promise<{ handle: fs.promises.FileHandle; bytes: number } | null> {
  let handle: fs.promises.FileHandle
  try {
    handle = await fs.promises.open(at, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  } catch {
    return null
  }
  try {
    const st = await handle.stat()
    if (st.isFile()) {
      const sum = createHash(f.algorithm)
      const b = Buffer.alloc(READ_BYTES)
      let bytes = 0
      for (let n: number; (n = (await handle.read(b, 0, b.length, bytes)).bytesRead) > 0; bytes += n) sum.update(b.subarray(0, n))
      if (sum.digest("hex") === f.sum) return { handle, bytes }
    }
  } catch {
    /* closed below */
  }
  await handle.close().catch(() => {})
  return null
}
