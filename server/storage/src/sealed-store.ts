/**
 * A file whose choices a paired device must have made: a typed store over it, under the seal of `seal.ts` (STORAGE §2.4,
 * §2.9; SAFETY NS-10).
 *
 * | found                               | then                                                                             |
 * |-------------------------------------|----------------------------------------------------------------------------------|
 * | good seal                           | as it says                                                                       |
 * | missing                             | as the program begins; nobody told                                               |
 * | missing, though its mark is there   | narrow, written so, the owner told "changed outside Nebrio"                      |
 * | wrongly sealed or damaged           | narrow; kept aside, written so, told the same                                    |
 * | a newer format                      | as damaged, told that a newer version wrote it                                   |
 * | it or the key can't be read         | narrow, but left as it is and every change refused (`blocked`)                   |
 *
 * A changed file is copied aside first and then replaced in one step. Were it renamed away, a stop in between would leave
 * none, and a missing file can mean more than a narrow one.
 */
import type { Reader } from "../../../contract/ts/read.ts"
import { StorageError } from "./disk.ts"
import { Committer, type ForgetDevice } from "./json-store.ts"
import type { SealedFileName } from "./notices.ts"
import { type SealKey, SETTINGS_KEY } from "./seal.ts"
import { type StateFolder, serialise } from "./state-folder.ts"

/** Who asks for a change: a paired device, or the server's own command (or anything else at the computer). */
export type ChangeBy = { deviceId: string } | "command"

/** `needs_device`: only a paired device can say this. `invalid`: not one of the choices there are. */
export type ChangeAnswer = { ok: true; already: boolean } | { ok: false; why: "invalid" | "needs_device" }

/** How the file was found. */
export type SealedFound =
  /** Its seal is wrong. */
  | "changed"
  | "damaged"
  | "file"
  | "missing"
  | "newer"
  /** Missing, though it was there once. */
  | "removed"
  | "unreadable"

export interface SealedSpec<T> {
  file: SealedFileName
  shape: Reader<unknown>
  /** Fields the seal doesn't cover: whoever can write the file may change them. */
  open?: readonly string[]
  /** A file that holds nothing but that this one was written once: it tells "never there" from "taken away". */
  mark?: string
  /** As the program begins. */
  begin: () => T | Promise<T>
  /** What holds when the file can't be believed. `read` is there when only its seal is wrong. */
  narrow: (found: SealedFound, read: Readonly<T> | null) => T | Promise<T>
  /** Fills in what a good file may lack. */
  complete?: (v: T) => void
  forgetDevice?: ForgetDevice<T>
  deviceIds?: (v: T) => string[]
}

export class SealedStore<T extends { seal: string }> {
  readonly folder: StateFolder
  readonly spec: SealedSpec<T>
  readonly #key: SealKey
  readonly #committer: Committer<T>
  #marked = false
  /** How the file was found at the start. */
  found: SealedFound = "missing"

  private constructor(folder: StateFolder, key: SealKey, spec: SealedSpec<T>, first: T) {
    this.folder = folder
    this.spec = spec
    this.#key = key
    this.#committer = new Committer<T>(first, (next) => this.#write(next), undefined, spec.forgetDevice)
  }

  static async open<T extends { seal: string }>(folder: StateFolder, key: SealKey, spec: SealedSpec<T>): Promise<SealedStore<T>> {
    const s = new SealedStore<T>(folder, key, spec, await spec.begin())
    await s.reload()
    return s
  }

  async #sealed(v: T): Promise<string> {
    v.seal = await this.#key.seal(this.spec.file, v, this.spec.open)
    return serialise(v as unknown as Record<string, unknown>)
  }

  async #write(next: T): Promise<void> {
    await this.folder.writeFile(this.spec.file, await this.#sealed(next), { mode: 0o600 })
    await this.#mark()
  }

  /** After the file, so that a stop in between never looks like a file taken away. Not made now: at the next write or start. */
  async #mark(): Promise<void> {
    if (this.#marked || !this.spec.mark) return
    await this.folder.writeFile(this.spec.mark, "", { mode: 0o600 }).then(() => (this.#marked = true), () => {})
  }

  /** Reads the file as at the start (also after the owner mended one that couldn't be read). */
  async reload(): Promise<void> {
    const { file, mark, shape, open } = this.spec
    await this.#committer.idle()
    this.#committer.unblock()
    // What can't be looked at counts as there: the owner is told once too often rather than not at all.
    this.#marked = mark !== undefined && (await this.folder.info(mark).catch(() => true)) !== null
    const r = await this.folder.readJson(file, shape)
    switch (r.kind) {
      case "ok": {
        const v = r.value as unknown as T
        const seal = await this.#key.check(file, v, open)
        if (seal === "unreadable") return this.#unreadable(SETTINGS_KEY, v)
        if (seal === "wrong") return this.#replace("changed", v)
        this.found = "file"
        this.spec.complete?.(v)
        this.#committer.reset(v)
        return this.#mark()
      }
      case "missing": {
        this.found = this.#marked ? "removed" : "missing"
        this.#committer.reset(this.#marked ? await this.spec.narrow("removed", null) : await this.spec.begin())
        if (!this.#marked) return
        this.folder.notify({ kind: "sealed_reset", file, why: "removed" })
        await this.#committer.rewrite().catch(() => {}) // not now: told again at the next start
        return
      }
      case "damaged":
        return this.#replace("damaged", null)
      case "newer":
        return this.#replace("newer", null)
      case "unreadable":
        return this.#unreadable(file, null)
    }
  }

  async #unreadable(what: string, read: T | null): Promise<void> {
    const { file } = this.spec
    this.found = "unreadable"
    this.#committer.reset(await this.spec.narrow("unreadable", read))
    this.#committer.block(new StorageError("blocked", file, undefined, `${file}: blocked (${what} can't be read)`))
    this.folder.notify({ kind: "left_in_place", file: what, why: "unreadable" })
    this.folder.notify({ kind: "sealed_reset", file, why: "unreadable" })
  }

  async #replace(found: "changed" | "damaged" | "newer", read: T | null): Promise<void> {
    const { file } = this.spec
    this.found = found
    const v = await this.spec.narrow(found, read)
    this.#committer.reset(v)
    try {
      const storedAs = await this.folder.replaceKeeping(file, await this.#sealed(v), { mode: 0o600 })
      this.#committer.reset(v)
      this.folder.notify({ kind: "set_aside", file, storedAs, why: found })
    } catch {
      this.folder.notify({ kind: "left_in_place", file, why: found === "newer" ? "newer" : "damaged" })
      this.#committer.block(new StorageError("blocked", file))
    }
    this.folder.notify({ kind: "sealed_reset", file, why: found === "newer" ? "newer" : "changed" })
    if (!this.#committer.blocked) await this.#mark()
  }

  /** What holds: the file as on disk, without what removed devices said. Frozen. */
  get(): T {
    return this.#committer.get()
  }

  /** Writes what holds as it is, for a file that isn't there yet. */
  rewrite(): Promise<void> {
    return this.#committer.rewrite()
  }

  /** The server's own changes, in which nobody's word is given. Resolves once on disk. */
  update<R>(fn: (d: T) => R): Promise<R> {
    return this.#committer.update(fn)
  }

  /** A change somebody asks for, looked at when its turn comes, against what stands then. A removed device asks for nothing any more. */
  change(by: ChangeBy, fn: (d: T) => ChangeAnswer): Promise<ChangeAnswer> {
    if (by !== "command" && !by?.deviceId) return Promise.resolve({ ok: false, why: "invalid" })
    return this.#committer.update((d) => (by !== "command" && this.#committer.isGone(by.deviceId) ? { ok: false, why: "needs_device" } : fn(d)))
  }

  /** What a removed device said ends, at once for whoever reads, also if the disk then refuses. Names what ended. */
  removeDevice(deviceId: string): Promise<string[]> {
    return this.#committer.removeDevice(deviceId, this.folder.clock.now())
  }

  /** Every device whose word stands in the file. */
  deviceIds(): string[] {
    return this.spec.deviceIds?.(this.get()) ?? []
  }

  /** Non-null when every change is refused. */
  get blocked(): StorageError | null {
    return this.#committer.blocked
  }

  idle(): Promise<void> {
    return this.#committer.idle()
  }
}
