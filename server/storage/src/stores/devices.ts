/**
 * `devices.json` (0600) and its previous generation `devices.json.prev` (STORAGE §2.2, §2.3).
 *
 * Every write first puts the generation on disk now into `.prev` (from memory, which is known good: a damaged main file
 * is never copied), then writes the new main file with `generation` one higher. Both are written the safe way, so a stop
 * at any point leaves each file old or new.
 *
 * At start (STORAGE §2.3):
 * | main            | `.prev`              | result                                                                 |
 * |-----------------|----------------------|------------------------------------------------------------------------|
 * | good            | missing/bad/older    | main                                                                   |
 * | good            | good, higher gen     | main is stale: `.prev` used, main set aside, owner told                |
 * | missing         | missing              | no devices (a fresh server)                                            |
 * | missing         | good                 | treated as damaged: `.prev` used, owner told                           |
 * | missing         | bad                  | broken                                                                 |
 * | damaged         | good                 | `.prev` used, main set aside, owner told                               |
 * | damaged         | missing/bad          | broken: main left in place                                             |
 * | newer format    | anything             | broken (never rewritten downwards; `.prev` not used); left in place    |
 * | unreadable      | good                 | `.prev` used for reading; nothing written until fixed                  |
 * | unreadable      | missing/bad          | broken                                                                 |
 *
 * Broken: the list can't be trusted. `read()` says so, with the reason; `list()` and `get()` throw
 * (`why: "blocked"`) rather than answer from an empty list, so a broken list is never taken for "no such device"; and
 * nothing is written, until the owner repairs the file (then `reload()`) or resets pairing on the computer
 * (`resetPairing()`).
 *
 * Judging a credential (the certificate's validity, its key, PROTOCOL §1.3's order and refusals)
 * is the way in's, not this store's.
 */
import type { DevicesFile } from "../../../../contract/ts/storage.ts"
import { StorageError } from "../disk.ts"
import { Committer } from "../json-store.ts"
import { type StateFolder, type JsonRead, serialise } from "../state-folder.ts"
import { devicesShape } from "../shapes.ts"
import { LAST_CONNECTED_EVERY } from "../limits.ts"

export const DEVICES = "devices.json"
export const DEVICES_PREV = "devices.json.prev"

export type Device = DevicesFile["devices"][number]

export type DevicesStatus = { kind: "ok" } | { kind: "broken"; why: "damaged" | "newer" | "unreadable" }

/** Where the list in use came from. */
export type DevicesOrigin = "broken" | "file" | "missing" | "prev" | "reset"

/** The list as it stands: the devices, or that it can't be trusted right now and why (never an empty list instead). */
export type DevicesRead =
  | { kind: "ok"; devices: readonly Device[] }
  | { kind: "broken"; why: "damaged" | "newer" | "unreadable" }

const empty = (): DevicesFile => ({ format: 1, devices: [], generation: 0 })

export class DevicesStore {
  readonly folder: StateFolder
  #committer: Committer<DevicesFile>
  #status: DevicesStatus = { kind: "ok" }
  /** Whether the generation held is on disk as a good main file (so it may become `.prev`). */
  #onDisk = false
  origin: DevicesOrigin = "missing"

  private constructor(folder: StateFolder) {
    this.folder = folder
    this.#committer = new Committer<DevicesFile>(empty(), (next) => this.#write(next), (d) => {
      d.generation = this.#committer.get().generation + 1
    })
  }

  static async open(folder: StateFolder): Promise<DevicesStore> {
    const s = new DevicesStore(folder)
    await s.reload()
    return s
  }

  async #write(next: DevicesFile): Promise<void> {
    if (this.#onDisk) await this.folder.writeFile(DEVICES_PREV, serialise(this.#committer.get() as unknown as Record<string, unknown>), { mode: 0o600 })
    await this.folder.writeFile(DEVICES, serialise(next as unknown as Record<string, unknown>), { mode: 0o600 })
    this.#onDisk = true
  }

  #broken(why: "damaged" | "newer" | "unreadable"): void {
    this.#status = { kind: "broken", why }
    this.origin = "broken"
    this.#committer.reset(empty())
    this.#committer.block(new StorageError("blocked", DEVICES, undefined, `${DEVICES}: blocked (${why}, no good ${DEVICES_PREV})`))
    this.folder.notify({ kind: "devices_broken", why })
  }

  /** (Re)reads the files as at start. The owner's repair is picked up by calling this. */
  async reload(): Promise<void> {
    await this.#committer.idle()
    this.#committer.unblock()
    this.#status = { kind: "ok" }
    this.#onDisk = false
    const main = await this.folder.readJson(DEVICES, devicesShape)
    const prev = await this.folder.readJson(DEVICES_PREV, devicesShape)
    const prevGood = prev.kind === "ok" ? (prev.value as unknown as DevicesFile) : null

    if (main.kind === "newer") return this.#broken("newer")
    if (main.kind === "ok") {
      const m = main.value as unknown as DevicesFile
      if (prevGood && prevGood.generation > m.generation) return this.#usePrev(prevGood, "stale", main)
      this.#committer.reset(m)
      this.#onDisk = true
      this.origin = "file"
      return
    }
    if (main.kind === "missing") {
      if (prev.kind === "missing") {
        this.#committer.reset(empty())
        this.origin = "missing"
        return
      }
      if (prevGood) return this.#usePrev(prevGood, "missing", main)
      return this.#broken("damaged")
    }
    // damaged or unreadable
    if (prevGood) return this.#usePrev(prevGood, main.kind, main)
    return this.#broken(main.kind)
  }

  async #usePrev(prev: DevicesFile, why: "damaged" | "missing" | "stale" | "unreadable", main: JsonRead): Promise<void> {
    this.#committer.reset(prev)
    this.origin = "prev"
    this.folder.notify({ kind: "devices_from_prev", why })
    if (main.kind === "missing") {
      this.#onDisk = true // `.prev` is the generation on disk
    } else if (main.kind === "unreadable") {
      // Can't be read, so it must not be replaced: read-only until the owner fixes it.
      this.folder.notify({ kind: "left_in_place", file: DEVICES, why: "unreadable" })
      this.#committer.block(new StorageError("blocked", DEVICES, main.error.code, `${DEVICES}: blocked (${main.error.why})`))
      return
    } else {
      try {
        const storedAs = await this.folder.setAside(DEVICES)
        this.folder.notify({ kind: "set_aside", file: DEVICES, storedAs, why: "damaged" })
      } catch {
        this.folder.notify({ kind: "left_in_place", file: DEVICES, why: "damaged" })
        this.#committer.block(new StorageError("blocked", DEVICES))
        return
      }
      this.#onDisk = true
    }
    // Make the main file whole again from `.prev` (best effort; the next write does it otherwise).
    await this.#committer.rewrite().catch(() => {})
  }

  /**
   * The owner's reset of pairing on the computer: both files are set aside (kept), and the list starts empty. Every
   * device must pair again.
   */
  async resetPairing(): Promise<void> {
    await this.#committer.idle()
    for (const f of [DEVICES, DEVICES_PREV]) {
      const i = await this.folder.info(f)
      if (!i) continue
      if (i.kind !== "file") throw new StorageError(i.kind === "link" ? "link" : "folder", f)
      const storedAs = await this.folder.setAside(f)
      this.folder.notify({ kind: "set_aside", file: f, storedAs, why: "reset" })
    }
    this.#status = { kind: "ok" }
    this.#onDisk = false
    this.#committer.unblock()
    this.#committer.reset(empty())
    this.origin = "reset"
    await this.#committer.rewrite()
  }

  get status(): DevicesStatus {
    return this.#status
  }

  /** The devices, or that the list is broken and why (STORAGE §2.3). Ask this when "not there" matters. */
  read(): DevicesRead {
    const st = this.#status
    if (st.kind === "broken") return { kind: "broken", why: st.why }
    return { kind: "ok", devices: this.#committer.get().devices }
  }

  /** The devices as on disk. Throws a StorageError (`blocked`) while the list is broken, never an empty list. */
  list(): readonly Device[] {
    const r = this.read()
    if (r.kind === "broken") throw new StorageError("blocked", DEVICES, undefined, `${DEVICES}: the list is broken (${r.why})`)
    return r.devices
  }

  get generation(): number {
    return this.#committer.get().generation
  }

  /** The device with this id, or undefined if it isn't paired. Throws while the list is broken (see `list()`). */
  get(deviceId: string): Device | undefined {
    return this.list().find((d) => d.deviceId === deviceId)
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Changes. Each resolves once on disk; refused with a StorageError ("blocked") while broken.

  /**
   * Adds a device that was let in. One with the same key is this one already: it keeps its id and when it was last here, and is as it now says
   * of itself. An entry of the same installation with another key is replaced (its id is returned, so its connections are closed as those of a replaced
   * certificate, PROTOCOL §3.6: that device has lost its key).
   */
  add(device: Device): Promise<{ replaced: string | null }> {
    // One field after the other is named here on purpose: what a pairing carries besides is not for the disk (SAFETY CS-7).
    const { deviceId, certificate: { fingerprint, serial, notAfter }, keySha256, appMark, platform, name, model, lastConnectedAt, pairedAt } = device
    return this.#committer.update((d) => {
      const same = d.devices.find((x) => x.keySha256 === keySha256)
      if (d.devices.some((x) => x.deviceId === deviceId) !== (same?.deviceId === deviceId)) throw new Error(`device id ${deviceId} is already used`)
      if (same && same.deviceId !== deviceId) throw new Error(`the key of ${deviceId} is already used by ${same.deviceId}`)
      const old = d.devices.find((x) => x.appMark === appMark && x !== same)
      const came = lastConnectedAt ?? same?.lastConnectedAt
      d.devices = d.devices.filter((x) => x !== same && x !== old)
      d.devices.push({
        deviceId, certificate: { fingerprint, serial, notAfter }, keySha256,
        appMark, platform, name, model, ...(came !== undefined && { lastConnectedAt: came }), pairedAt,
      })
      return { replaced: old?.deviceId ?? null }
    })
  }

  /** The device's one current certificate (replacing any before). */
  setCertificate(deviceId: string, certificate: Device["certificate"]): Promise<void> {
    return this.#change(deviceId, (x) => {
      x.certificate = { ...x.certificate, ...certificate }
    })
  }

  rename(deviceId: string, name: string): Promise<void> {
    return this.#change(deviceId, (x) => {
      x.name = name
    })
  }

  /** Notes a connection; written at most once a day per device (STORAGE §2.2). Resolves `true` when written. */
  async connected(deviceId: string, at: number): Promise<boolean> {
    const cur = this.get(deviceId)
    if (!cur) throw new Error(`no device ${deviceId}`)
    if (cur.lastConnectedAt !== undefined && at - cur.lastConnectedAt < LAST_CONNECTED_EVERY) return false
    await this.#change(deviceId, (x) => {
      x.lastConnectedAt = at
    })
    return true
  }

  /** Removes a device. Resolves `false` if it wasn't there. */
  remove(deviceId: string): Promise<boolean> {
    return this.#committer.update((d) => {
      const i = d.devices.findIndex((x) => x.deviceId === deviceId)
      if (i < 0) return false
      d.devices.splice(i, 1)
      return true
    })
  }

  #change(deviceId: string, fn: (x: Device) => void): Promise<void> {
    return this.#committer.update((d) => {
      const x = d.devices.find((y) => y.deviceId === deviceId)
      if (!x) throw new Error(`no device ${deviceId}`)
      fn(x)
    })
  }

  idle(): Promise<void> {
    return this.#committer.idle()
  }

  get blocked(): StorageError | null {
    return this.#committer.blocked
  }

  /** How many writes were made (tests). */
  get writes(): number {
    return this.#committer.writes
  }
}
