/**
 * The computer's battery, for `ServerFacts.battery`: a Mac's as `pmset` says it, a Linux laptop's as the kernel does (`/sys/class/power_supply`). A
 * computer without one says so. How long it lasts is the middle one of the last readings, so that a short burst of work doesn't move it.
 */
import { promises as fsp } from "node:fs"
import { join } from "node:path"
import type { Battery } from "../../../codec/src/index.ts"
import { BATTERY, PROCESS_ANSWERS_MS } from "../numbers.ts"
import type { Clock, Timer } from "../ports.ts"
import { runProgram } from "../programs.ts"

export interface BatteryReading {
  percent: number
  power: "charging" | "on_battery" | "plugged_not_charging"
  enoughForMinutes?: number
}

/** What `pmset -g batt` prints, taken apart. It has a line with `InternalBattery` on a portable Mac alone; a desk one gives null. */
export function chargeOfMac(text: string): BatteryReading | null {
  const line = text.split("\n").find((l) => l.includes("InternalBattery"))
  const percent = /(\d{1,3})%/.exec(line ?? "")?.[1]
  if (line === undefined || percent === undefined) return null
  const state = /%;\s*([^;]+);/.exec(line)?.[1]?.trim()
  const power = text.includes("'Battery Power'") || state === "discharging" ? "on_battery" : state === "charging" ? "charging" : "plugged_not_charging"
  const left = /(\d+):(\d{2}) remaining/.exec(line)
  return { percent: Math.min(100, Number(percent)), power, ...(left && power === "on_battery" ? { enoughForMinutes: Number(left[1]) * 60 + Number(left[2]) } : {}) }
}

// Linux: one folder for each battery and power supply, one value in each of its files (kernel.org, "ABI/testing/sysfs-class-power").
export async function linuxBattery(root = "/sys/class/power_supply"): Promise<BatteryReading | null> {
  for (const name of (await fsp.readdir(root).catch(() => [] as string[])).sort()) {
    const read = (file: string): Promise<string> => fsp.readFile(join(root, name, file), "utf8").then((t) => t.trim(), () => "")
    // A mouse or a headset has one too, and says that it is a device's.
    if ((await read("type")) !== "Battery" || (await read("scope")) === "Device") continue
    const percent = Number.parseInt(await read("capacity"), 10)
    if (!Number.isFinite(percent)) continue
    const status = await read("status")
    const power = status === "Discharging" ? "on_battery" : status === "Charging" ? "charging" : "plugged_not_charging"
    const number = async (...files: string[]): Promise<number> => {
      for (const f of files) {
        const n = Math.abs(Number.parseInt(await read(f), 10))
        if (n > 0) return n
      }
      return 0
    }
    // Charge and current go together, energy and power do.
    const [held, spent] = (await read("energy_now")) !== "" ? [await number("energy_now"), await number("power_now")] : [await number("charge_now"), await number("current_now")]
    const enoughForMinutes = power === "on_battery" && held > 0 && spent > 0 ? Math.round((held / spent) * 60) : undefined
    return { percent: Math.max(0, Math.min(100, percent)), power, ...(enoughForMinutes !== undefined ? { enoughForMinutes } : {}) }
  }
  return null
}

export interface BatteryOptions {
  clock: Clock
  timer: Timer
  platform?: NodeJS.Platform
  /** Null: there is no battery. Rejects when it couldn't be read. */
  read?: () => Promise<BatteryReading | null>
  changed?: (b: Battery) => void
}

export class BatteryWatch {
  readonly #o: BatteryOptions
  #last: Battery | undefined
  #lefts: { at: number; minutes: number }[] = []
  #since: number | null = null
  #cancel: (() => void) | null = null

  constructor(o: BatteryOptions) {
    this.#o = o
  }

  /** The last reading; undefined until there was one. */
  get(): Battery | undefined {
    return this.#last
  }

  async start(): Promise<void> {
    await this.readNow()
    if (this.#last?.kind === "none") return
    const again = (): void => {
      this.#cancel = this.#o.timer.after(BATTERY.everyMs, () => void this.readNow().finally(() => this.#cancel && again()))
    }
    again()
  }
  stop(): void {
    this.#cancel?.()
    this.#cancel = null
  }

  async readNow(): Promise<void> {
    let r: BatteryReading | null
    try {
      r = await (this.#o.read ?? (() => readBattery(this.#o.platform ?? process.platform)))()
    } catch {
      return
    }
    const now = this.#o.clock.now()
    const b: Battery = r === null ? { kind: "none" } : { kind: "reading", percent: r.percent, power: r.power, readAt: now, ...this.#left(r, now) }
    const was = this.#last
    this.#last = b
    if (!was || said(was) !== said(b)) this.#o.changed?.(b)
  }

  #left(r: BatteryReading, now: number): { enoughForMinutes?: number } {
    if (r.power !== "on_battery") {
      this.#lefts = []
      this.#since = null
      return {}
    }
    this.#since ??= now
    if (r.enoughForMinutes !== undefined) this.#lefts.push({ at: now, minutes: r.enoughForMinutes })
    this.#lefts = this.#lefts.filter((x) => now - x.at < BATTERY.overMs)
    if (now - this.#since < BATTERY.saidAfterMs || this.#lefts.length === 0) return {}
    const sorted = this.#lefts.map((x) => x.minutes).sort((a, b) => a - b)
    return { enoughForMinutes: Math.round(sorted[Math.floor(sorted.length / 2)]! / BATTERY.stepMinutes) * BATTERY.stepMinutes }
  }
}

async function readBattery(platform: NodeJS.Platform): Promise<BatteryReading | null> {
  if (platform === "linux") return linuxBattery()
  if (platform !== "darwin") return null
  const r = await runProgram("/usr/bin/pmset", ["-g", "batt"], { timeoutMs: PROCESS_ANSWERS_MS })
  if (r.code !== 0) throw new Error("not read")
  return chargeOfMac(r.output)
}

/** When it was read alone is no news. */
const said = (b: Battery): string => JSON.stringify(b, (k, v: unknown) => (k === "readAt" ? undefined : v))
