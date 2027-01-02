/**
 * A typed store over one JSON file: what every file of STORAGE §2 is built on.
 *
 * - The value held is the file as last written to disk (`get()`), frozen. Changes are made with `update(fn)`: `fn`
 *   changes a draft; the promise resolves with `fn`'s result only once a write holding that change is on disk. Until
 *   then `get()` still shows the old value, so nothing not on disk is ever reported as there.
 * - Changes queued while a write is under way are joined into the next single write, in the order asked.
 * - A change whose `fn` throws is dropped alone (its caller gets the error); the others go on.
 * - A write that fails rejects every change in it; the value stays as on disk.
 * - The draft is the raw object read from the file, so fields and variants this version doesn't know are written back.
 * - `limit` applies the file's age and count limits to the draft before every write.
 * - A change that leaves everything as it was writes nothing, but is answered only when the changes before it are on disk.
 * - What a removed device had said ends at once (`removeDevice`), also while the disk refuses to write it down.
 */
import type { At } from "../../../contract/ts/common.ts"
import type { Reader } from "../../../contract/ts/read.ts"
import { canonical } from "./canonical.ts"
import { StorageError } from "./disk.ts"
import type { LostHow, OwnerNotice } from "./notices.ts"
import { type StateFolder, serialise } from "./state-folder.ts"

export function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k])
  }
  return v
}

interface Pending<T> {
  fn: (draft: T) => unknown
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
  /** Written even if nothing changed: the file itself is missing or was replaced. */
  always: boolean
  /** The device whose word this change ends. */
  removes?: string
}

/** Takes out of `draft` what `deviceId` had said, and names what that was. Done twice it finds nothing the second time. */
export type ForgetDevice<T> = (draft: T, deviceId: string, at: At) => string[]

/** The write queue of one file: changes in order, bursts joined, nobody told "done" before their change is on disk. */
export class Committer<T> {
  #committed: T
  #pending: Pending<T>[] = []
  #running = false
  #idle: (() => void)[] = []
  #write: (next: T) => Promise<void>
  #prepare: ((draft: T) => void) | undefined
  #blocked: StorageError | null = null
  #drop: ForgetDevice<T> | undefined
  /** Devices removed while this server runs, and when. */
  #gone = new Map<string, At>()
  /** Those of them whose word couldn't be taken off the disk yet: it goes with the next write. */
  #owed = new Set<string>()
  #seen: { of: T; gone: number; value: T } | null = null
  /** How many writes were made (tests check that bursts are joined). */
  writes = 0

  constructor(initial: T, write: (next: T) => Promise<void>, prepare?: (draft: T) => void, drop?: ForgetDevice<T>) {
    this.#committed = deepFreeze(structuredClone(initial))
    this.#write = write
    this.#prepare = prepare
    this.#drop = drop
  }

  /** The value as on disk, without what removed devices said. Frozen: change it only through `update`. */
  get(): T {
    if (this.#gone.size === 0 || !this.#drop) return this.#committed
    if (this.#seen?.of === this.#committed && this.#seen.gone === this.#gone.size) return this.#seen.value
    const v = structuredClone(this.#committed)
    const dropped = [...this.#gone].flatMap(([id, at]) => this.#drop!(v, id, at))
    this.#seen = { of: this.#committed, gone: this.#gone.size, value: dropped.length > 0 ? deepFreeze(v) : this.#committed }
    return this.#seen.value
  }

  isGone(deviceId: string): boolean {
    return this.#gone.has(deviceId)
  }

  /** Ends what `deviceId` said, now for everybody who reads and, once this resolves, on disk. Names what ended. */
  removeDevice(deviceId: string, at: At): Promise<string[]> {
    const drop = this.#drop
    if (!drop) return Promise.resolve([])
    this.#gone.set(deviceId, at)
    if (this.#blocked) return Promise.resolve([])
    return this.#queue((d) => drop(d, deviceId, at), false, deviceId)
  }

  get blocked(): StorageError | null {
    return this.#blocked
  }

  /** From now on every change is refused with `err` (the file couldn't be read or set aside, or must not be written). */
  block(err: StorageError): void {
    this.#blocked = err
  }

  unblock(): void {
    this.#blocked = null
  }

  /** Replaces the value held without writing (used when loading). */
  reset(v: T): void {
    this.#committed = deepFreeze(structuredClone(v))
  }

  update<R>(fn: (draft: T) => R): Promise<R> {
    return this.#queue(fn, false)
  }

  /** Writes the value held, though nothing in it changes. */
  rewrite(): Promise<void> {
    return this.#queue(() => undefined, true)
  }

  #queue<R>(fn: (draft: T) => R, always: boolean, removes?: string): Promise<R> {
    if (this.#blocked) return Promise.reject(this.#blocked)
    return new Promise<R>((resolve, reject) => {
      this.#pending.push({ fn, resolve: resolve as (v: unknown) => void, reject, always, ...(removes === undefined ? {} : { removes }) })
      if (!this.#running) {
        this.#running = true
        void this.#loop()
      }
    })
  }

  /** Resolves when nothing is queued or being written. */
  idle(): Promise<void> {
    if (!this.#running) return Promise.resolve()
    return new Promise((r) => this.#idle.push(r))
  }

  async #loop(): Promise<void> {
    // Let the callers of this tick queue their changes too, so a burst becomes one write.
    await Promise.resolve()
    while (this.#pending.length > 0) {
      const batch = this.#pending.splice(0)
      if (this.#blocked) {
        for (const p of batch) p.reject(this.#blocked)
        continue
      }
      let draft = structuredClone(this.#committed) as T
      for (const id of this.#owed) this.#drop?.(draft, id, this.#gone.get(id)!)
      const done: [Pending<T>, unknown][] = []
      for (const p of batch) {
        const before = structuredClone(draft)
        try {
          done.push([p, p.fn(draft)])
        } catch (e) {
          draft = before
          p.reject(e)
        }
      }
      if (done.length === 0) continue
      if (!done.some(([p]) => p.always) && canonical(draft) === canonical(this.#committed)) {
        for (const [p, r] of done) p.resolve(r)
        continue
      }
      try {
        this.#prepare?.(draft)
        await this.#write(draft)
        this.writes++
        this.#committed = deepFreeze(draft)
        this.#owed.clear()
        for (const [p, r] of done) p.resolve(r)
      } catch (e) {
        for (const [p] of done) {
          if (p.removes !== undefined) this.#owed.add(p.removes)
          p.reject(e)
        }
      }
    }
    this.#running = false
    for (const r of this.#idle.splice(0)) r()
  }
}

/** How a store's file was found at start. */
export type Origin = "damaged" | "file" | "missing" | "newer" | "unreadable"

export interface StoreSpec<T> {
  /** Relative to the state folder. */
  file: string
  /** Permissions of the file (STORAGE §1: 0600 when it holds anything private). */
  mode: number
  /** Checks the shape (from `shapes.ts`). */
  shape: Reader<unknown>
  /** The value when there is nothing yet. */
  empty: () => T
  /** Age and count limits, applied to the draft before each write and to what is read at start. */
  limit?: (draft: T, now: At) => void
  /**
   * What the owner is told besides when the file was damaged, newer or unreadable. `read` is what could still be made
   * of it as JSON, for counting what was lost; nothing in it is to be believed.
   */
  onLost?: (read: unknown, how: LostHow) => OwnerNotice
  /** What a removed device takes with it. */
  forgetDevice?: ForgetDevice<T>
  /** The devices whose word the file holds: at the start those that are gone are taken out. */
  deviceIds?: (v: T) => string[]
}

/** A typed store over one JSON file. */
export class JsonStore<T> {
  readonly folder: StateFolder
  readonly spec: StoreSpec<T>
  readonly committer: Committer<T>
  /** How the file was found at start. */
  origin: Origin = "missing"
  /** Where the damaged or newer file was put, if it was. */
  setAsideAs?: string

  constructor(folder: StateFolder, spec: StoreSpec<T>, initial: T) {
    this.folder = folder
    this.spec = spec
    this.committer = new Committer<T>(
      initial,
      (next) => folder.writeFile(spec.file, serialise(next as Record<string, unknown>), { mode: spec.mode }),
      spec.limit ? (d) => spec.limit!(d, folder.clock.now()) : undefined,
      spec.forgetDevice,
    )
  }

  /** Reads the file and makes the store, as STORAGE §1 says for missing, damaged, newer and unreadable files. */
  static async open<T>(folder: StateFolder, spec: StoreSpec<T>): Promise<JsonStore<T>> {
    const store = new JsonStore<T>(folder, spec, spec.empty())
    await store.load()
    return store
  }

  async load(): Promise<void> {
    const { folder, spec } = this
    const r = await folder.readJson(spec.file, spec.shape)
    let value = spec.empty()
    this.committer.unblock()
    this.setAsideAs = undefined
    switch (r.kind) {
      case "ok":
        this.origin = "file"
        value = r.value as T
        break
      case "missing":
        this.origin = "missing"
        break
      case "damaged":
      case "newer": {
        this.origin = r.kind
        try {
          this.setAsideAs = await folder.setAside(spec.file)
          folder.notify({ kind: "set_aside", file: spec.file, storedAs: this.setAsideAs, why: r.kind })
        } catch {
          folder.notify({ kind: "left_in_place", file: spec.file, why: r.kind })
          this.committer.block(new StorageError("blocked", spec.file))
        }
        const lost = spec.onLost?.(r.read, { why: r.kind, ...(this.blocked ? { stays: true } : {}) })
        if (lost) folder.notify(lost)
        break
      }
      case "unreadable":
        this.origin = "unreadable"
        folder.notify({ kind: "left_in_place", file: spec.file, why: "unreadable" })
        this.committer.block(new StorageError("blocked", spec.file, r.error.code, `${spec.file}: blocked (${r.error.why})`))
        if (spec.onLost) folder.notify(spec.onLost(undefined, { why: "damaged", stays: true }))
        break
    }
    if (spec.limit) spec.limit(value, folder.clock.now())
    this.committer.reset(value)
  }

  get(): T {
    return this.committer.get()
  }

  update<R>(fn: (draft: T) => R): Promise<R> {
    return this.committer.update(fn)
  }

  idle(): Promise<void> {
    return this.committer.idle()
  }

  /** Every device whose word stands in the file. */
  deviceIds(): string[] {
    return this.spec.deviceIds?.(this.get()) ?? []
  }

  /** Whether the file was there and couldn't be used. */
  get lost(): boolean {
    return this.origin === "damaged" || this.origin === "newer" || this.origin === "unreadable"
  }

  /** Non-null when the store refuses to write (its file couldn't be read or set aside). */
  get blocked(): StorageError | null {
    return this.committer.blocked
  }
}

/** What the stores in `stores/` have in common: the one file they stand over. What may be done to it is each one's own. */
export abstract class OverFile<S extends { idle(): Promise<void> }> {
  readonly store: S
  constructor(store: S) {
    this.store = store
  }
  /** Resolves when nothing is queued or being written. */
  idle(): Promise<void> {
    return this.store.idle()
  }
}

/** Keeps the items of `list` for which `keep` is true, in place. */
export function keepWhere<X>(list: X[], keep: (x: X) => boolean): void {
  let j = 0
  for (let i = 0; i < list.length; i++) if (keep(list[i]!)) list[j++] = list[i]!
  list.length = j
}

/**
 * Keeps, in place and in its order, what is among the `most` newest of `list`, for each `of` by itself. `at` says from when one is; those
 * of which it says nothing stay and aren't counted. Of two from the same moment the one written later is the newer.
 */
export function keepNewest<X>(list: X[], most: number, at: (x: X) => At | undefined, of: (x: X) => string = () => ""): void {
  const taken = new Map<string, number>()
  const over = new Set<X>()
  const dated = list.flatMap((x, i) => { const t = at(x); return t === undefined ? [] : [{ x, i, t }] })
  for (const { x } of dated.sort((a, b) => b.t - a.t || b.i - a.i)) {
    const n = (taken.get(of(x)) ?? 0) + 1
    taken.set(of(x), n)
    if (n > most) over.add(x)
  }
  keepWhere(list, (x) => !over.has(x))
}
