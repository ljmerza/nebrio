/**
 * The list of devices, for the owner and the apps: listing, renaming, removing, a device forgetting itself, and closing at once what a
 * removed one had open (PROTOCOL §3.6, SAFETY VS-31). Storage keeps the list and ends what a removed device had set for good (TS-6, TS-52,
 * TS-66); this adds who is connected and tells everyone who must know.
 */
import { withoutPiles, type DeviceListing } from "../../codec/src/index.ts"
import type { Device, DeviceEnded, DevicesStore, ServerStorage } from "../../storage/src/index.ts"
import { CLOSE } from "./close-codes.ts"
import type { Connections } from "./connections.ts"
import { Listeners } from "./listeners.ts"
import type { WayInNotice } from "./notices.ts"
import { DEVICE_NAME_MAX_CHARS, DEVICES_TO_AN_APP_MAX, NEVER_CAME_AFTER_MS } from "./values.ts"

/** Who took a device off the list. `never_came`: the server, since it was paired and never connected. */
export type RemovedBy = "itself" | "never_came" | "owner"

export type DeviceChange =
  /** `ended`: what the replaced one had said for good and is no more; whoever keeps such things tells the apps. */
  | { kind: "paired"; deviceId: string; replaced?: string; ended?: DeviceEnded }
  | { kind: "certificate"; deviceId: string }
  | { kind: "renamed"; deviceId: string }
  | { kind: "removed"; deviceId: string; by: RemovedBy; ended: DeviceEnded }
  /** The owner unpaired all of them. */
  | { kind: "all_removed"; ended: DeviceEnded }
  | { kind: "connection"; deviceId: string; connected: number }

/** All a program may leave undrawn (Unicode's `Default_Ignorable_Code_Point`, every sign of direction among them), but for the selectors emoji are written with. */
const HIDDEN = /[[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\p{Cs}]--[\uFE00-\uFE0F]]/gv
const LETTERS = new Intl.Segmenter("en", { granularity: "grapheme" })
/**
 * A name as a person gave it, made fit to be shown: on one line, with every blank or control one space, nothing hidden and nothing that turns the
 * reading round; no more marks on a letter than a language writes. At most `max` UTF-16 units, and no letter is cut off from its marks.
 */
export function cleanName(input: string, max: number, fallback: string): string {
  const one = withoutPiles(input.normalize("NFC").replace(/[\p{Cc}\p{Z}]+/gu, " ").replace(HIDDEN, "")).replace(/ +/g, " ").trim()
  let out = ""
  for (const { segment } of LETTERS.segment(one)) {
    if (out.length + segment.length > max) break
    out += segment
  }
  out = out.trim()
  return out === "" ? fallback : out
}

/** What a device without a name of its own is called in the list. */
const NAMELESS = "Unnamed device"
export const cleanDeviceName = (name: string): string => cleanName(name, DEVICE_NAME_MAX_CHARS, NAMELESS)
export const cleanDeviceModel = (model: string): string => cleanName(model, DEVICE_NAME_MAX_CHARS, "Unknown model")

/** Why the list can't be trusted right now (STORAGE §2.3), as storage says. */
export type ListBrokenWhy = "damaged" | "newer" | "unreadable"

/** The list as a viewer sees it, or that it can't be trusted right now: never an empty list instead. */
export type DeviceListingRead = { kind: "ok"; devices: DeviceListing[] } | { kind: "broken"; why: ListBrokenWhy }

export class DeviceList {
  readonly #storage: ServerStorage
  readonly #store: DevicesStore
  readonly #connections: Connections
  readonly #tell: (n: WayInNotice) => void
  readonly #listeners = new Listeners<DeviceChange>()
  /** Those that connected and of which that isn't on disk yet: when. */
  readonly #cameUnwritten = new Map<string, number>()

  constructor(o: { storage: ServerStorage; connections: Connections; tell: (n: WayInNotice) => void }) {
    this.#storage = o.storage
    this.#store = o.storage.devices
    this.#connections = o.connections
    this.#tell = o.tell
    o.connections.onChange((c) => this.changed({ kind: "connection", ...c }))
  }

  /** Told of every change to the list or to who is connected. */
  onChange(fn: (c: DeviceChange) => void): () => void {
    return this.#listeners.add(fn)
  }

  changed(c: DeviceChange): void {
    this.#listeners.tell(c)
  }

  #listing(d: Device, viewer: string | null): DeviceListing {
    const l: DeviceListing = {
      deviceId: d.deviceId,
      name: d.name,
      model: d.model,
      platform: d.platform,
      pairedAt: d.pairedAt,
      connectedNow: this.#connections.connected(d.deviceId) > 0,
      thisDevice: d.deviceId === viewer,
    }
    if (d.lastConnectedAt !== undefined) l.lastConnectedAt = d.lastConnectedAt
    return l
  }

  /**
   * The list as one device (or the owner, `null`, who is shown all) sees it: newest pairing first; or, while the list can't be trusted,
   * `broken` (the live core answers `server_broke`, `retry: "later"`; never an empty list).
   */
  listFor(viewer: string | null): DeviceListingRead {
    const r = this.#store.read()
    if (r.kind === "broken") return { kind: "broken", why: r.why }
    const lastPairedFirst = [...r.devices].sort((a, b) => b.pairedAt - a.pairedAt)
    return { kind: "ok", devices: (viewer === null ? lastPairedFirst : lastPairedFirst.slice(0, DEVICES_TO_AN_APP_MAX)).map((d) => this.#listing(d, viewer)) }
  }

  /** One device as a viewer sees it; `undefined` if it isn't paired or the list can't be trusted right now. */
  listing(deviceId: string, viewer: string | null): DeviceListing | undefined {
    const r = this.#store.read()
    const d = r.kind === "ok" ? r.devices.find((x) => x.deviceId === deviceId) : undefined
    return d ? this.#listing(d, viewer) : undefined
  }

  /** Whether the device is listed, not, or the list can't say (broken). */
  #state(deviceId: string): "broken" | "gone" | "listed" {
    const r = this.#store.read()
    if (r.kind === "broken") return "broken"
    return r.devices.some((d) => d.deviceId === deviceId) ? "listed" : "gone"
  }

  /** The owner renames a device. `broken`: the list can't be trusted right now; nothing changed. */
  async rename(deviceId: string, name: string): Promise<"broken" | "gone" | "renamed"> {
    const before = this.#state(deviceId)
    if (before !== "listed") return before
    try {
      await this.#store.rename(deviceId, cleanDeviceName(name))
    } catch (e) {
      // It broke (the owner's reload) or the device went while the write waited its turn.
      const now = this.#state(deviceId)
      if (now !== "listed") return now
      throw e
    }
    this.#tell({ kind: "device_renamed", deviceId })
    this.changed({ kind: "renamed", deviceId })
    return "renamed"
  }

  /**
   * Removes a device, by the owner or at its own asking (`server.forget_me`), and closes everything it has open in the same moment. `gone`: it
   * wasn't listed (what may still be open for it is closed all the same). `broken`: the list can't be trusted right now; nothing is removed or
   * closed, and the caller says `server_broke`, later. A device is only told it was removed once it is.
   */
  async remove(deviceId: string, by: RemovedBy): Promise<"broken" | "gone" | "removed"> {
    if (this.#state(deviceId) === "broken") return "broken"
    let ended: DeviceEnded | null
    try {
      ended = await this.#storage.removeDevice(deviceId)
    } catch (e) {
      if (this.#state(deviceId) === "broken") return "broken"
      throw e
    }
    this.#connections.closeDevice(deviceId, CLOSE.removed)
    if (ended === null) return "gone"
    this.#tell({ kind: "device_removed", deviceId, by })
    this.changed({ kind: "removed", deviceId, by, ended })
    return "removed"
  }

  /** A device connected. When it was here last is worth no fault; that it came at all is tried again, since else it would be taken for one that never did. */
  came(deviceId: string, at: number): void {
    this.#cameUnwritten.set(deviceId, at)
    this.#store.connected(deviceId, at).then(() => this.#cameUnwritten.delete(deviceId), () => undefined)
  }

  /**
   * Takes off the list whoever was paired a day ago and has never connected (PROTOCOL §2.2): a person who gave up while the server was answering, or
   * somebody who took a code and lies low.
   */
  async sweep(now: number): Promise<void> {
    const list = this.#store.read()
    if (list.kind === "broken") return
    for (const [deviceId, at] of [...this.#cameUnwritten]) {
      if (list.devices.some((d) => d.deviceId === deviceId)) this.came(deviceId, at)
      else this.#cameUnwritten.delete(deviceId)
    }
    const never = list.devices.filter((d) => d.lastConnectedAt === undefined && now - d.pairedAt >= NEVER_CAME_AFTER_MS && !this.#cameUnwritten.has(d.deviceId))
    for (const { deviceId } of never) await this.remove(deviceId, "never_came")
  }

  /** The owner unpairs every device, also when the list can't be read: it is the way out of that (STORAGE §2.3). */
  async removeAll(): Promise<void> {
    const ended = await this.#storage.resetPairing()
    this.#connections.closeAll(CLOSE.removed)
    this.#tell({ kind: "all_devices_removed" })
    this.changed({ kind: "all_removed", ended })
  }
}
