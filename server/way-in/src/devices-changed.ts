/**
 * `devices_changed` (PROTOCOL §3.3): when the apps are told of the list of devices, and what. A pairing, a removal, a rename and a list that was
 * mended are told at once; who is connected at most once a minute, with what was then the last. The live core sends it to everyone who is
 * connected and puts its number on; each device's differs, as it sees itself marked in it.
 */
import type { DevicesChangedEvent } from "../../../contract/ts/frames.ts"
import type { DeviceList } from "./devices.ts"
import { Listeners } from "./listeners.ts"
import type { Timer } from "./ports.ts"
import { CONNECTED_TOLD_EVERY_MS } from "./values.ts"

/** One change of the list, to be sent now. */
export interface DevicesChanged {
  /** The event for this device, but for its `seq`. `null`: the list can't be trusted at the moment, so there is nothing to send. */
  for(deviceId: string): Omit<DevicesChangedEvent, "seq"> | null
}

export class DevicesTold {
  readonly #devices: DeviceList
  readonly #timer: Timer
  readonly #listeners = new Listeners<DevicesChanged>()
  readonly #connected = new Set<string>()
  /** Set for a minute after who is connected was told: takes that minute back. */
  #resting: (() => void) | null = null
  /** Whether that changed again since. */
  #waits = false
  #running = false

  constructor(devices: DeviceList, timer: Timer) {
    this.#devices = devices
    this.#timer = timer
    devices.onChange((c) => {
      if (c.kind === "connection") this.#connection(c.deviceId, c.connected > 0)
      else if (c.kind === "paired") this.now(c.deviceId)
      else if (c.kind !== "certificate") this.now() // no part of a certificate stands in the list
    })
  }

  onChange(fn: (c: DevicesChanged) => void): () => void {
    return this.#listeners.add(fn)
  }

  start(): void {
    this.#running = true
  }

  stop(): void {
    this.#running = false
    this.#resting?.()
    this.#resting = null
    this.#waits = false
  }

  /** Tells the list as it is; `paired`: the device whose pairing has just completed. */
  now(paired?: string): void {
    if (!this.#running || this.#devices.listFor(null).kind === "broken") return
    // It says who is connected too: what waited for its minute is told with it.
    if (this.#waits) this.#rest()
    this.#listeners.tell({
      for: (deviceId) => {
        const list = this.#devices.listFor(deviceId)
        if (list.kind === "broken") return null
        const added = paired === undefined ? undefined : this.#devices.listing(paired, deviceId)
        return { type: "devices_changed", devices: list.devices, ...(added ? { paired: added } : {}) }
      },
    })
  }

  #connection(deviceId: string, connected: boolean): void {
    if (connected === this.#connected.has(deviceId)) return // one connection more or less of several
    if (connected) this.#connected.add(deviceId)
    else this.#connected.delete(deviceId)
    if (!this.#running || !this.#devices.listing(deviceId, null)) return // removed: that was told
    if (this.#resting) this.#waits = true
    else {
      this.#rest()
      this.now()
    }
  }

  #rest(): void {
    this.#resting?.()
    this.#waits = false
    this.#resting = this.#timer.after(CONNECTED_TOLD_EVERY_MS, () => {
      this.#resting = null
      if (!this.#waits) return
      this.#rest()
      this.now()
    })
  }
}
