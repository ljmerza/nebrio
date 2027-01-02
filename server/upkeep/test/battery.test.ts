/** The battery of the computer the server is on, and a time left that doesn't jump about. */
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import type { Battery } from "../../codec/src/index.ts"
import { MINUTE } from "../src/numbers.ts"
import { BatteryWatch, chargeOfMac, linuxBattery, type BatteryReading } from "../src/upkeep/battery.ts"
import { FakeTime, tempDir } from "./kit.ts"

test("a Mac's words are read", () => {
  const says = (source: string, rest: string) => chargeOfMac(`Now drawing from '${source}'\n -InternalBattery-0 (id=1)\t${rest} present: true\n`)
  assert.deepEqual(says("Battery Power", "23%; discharging; 1:19 remaining"), { percent: 23, power: "on_battery", enoughForMinutes: 79 })
  assert.deepEqual(says("AC Power", "60%; charging; 0:40 remaining"), { percent: 60, power: "charging" })
  assert.deepEqual(says("AC Power", "100%; charged; 0:00 remaining"), { percent: 100, power: "plugged_not_charging" })
  assert.deepEqual(says("Battery Power", "47%; discharging; (no estimate)"), { percent: 47, power: "on_battery" })
  assert.equal(chargeOfMac("Now drawing from 'AC Power'\n"), null)
})

test("on Linux the kernel's files are read, and a mouse's battery isn't the computer's", async (t) => {
  const root = tempDir(t, "power")
  const put = (name: string, files: Record<string, string>) => {
    mkdirSync(join(root, name), { recursive: true })
    for (const [f, v] of Object.entries(files)) writeFileSync(join(root, name, f), `${v}\n`)
  }
  assert.equal(await linuxBattery(join(root, "nowhere")), null)
  put("AC", { type: "Mains" })
  put("BAA-mouse", { type: "Battery", scope: "Device", capacity: "3", status: "Discharging" })
  assert.equal(await linuxBattery(root), null)
  put("BAT0", { type: "Battery", capacity: "80", status: "Discharging", energy_now: "40000000", power_now: "10000000" })
  assert.deepEqual(await linuxBattery(root), { percent: 80, power: "on_battery", enoughForMinutes: 240 })
  put("BAT0", { status: "Not charging" })
  assert.deepEqual(await linuxBattery(root), { percent: 80, power: "plugged_not_charging" })
})

test("the time left is the middle of ten minutes, said after five, in steps of ten; a burst of work doesn't move it", async () => {
  const time = new FakeTime()
  let now: BatteryReading | null = { percent: 80, power: "on_battery", enoughForMinutes: 203 }
  const told: Battery[] = []
  const b = new BatteryWatch({ clock: time, timer: time, read: async () => now, changed: (x) => told.push(x) })
  await b.start()
  const left = () => (b.get() as { enoughForMinutes?: number }).enoughForMinutes
  await time.advance(4 * MINUTE)
  assert.equal(left(), undefined)
  await time.advance(MINUTE)
  assert.equal(left(), 200)
  now = { percent: 80, power: "on_battery", enoughForMinutes: 60 }
  await time.advance(3 * MINUTE)
  assert.equal(left(), 200)
  await time.advance(7 * MINUTE)
  assert.equal(left(), 60, "but a lasting change does")
  assert.equal(told.length, 3, "told only when something shown changed")
  now = { percent: 81, power: "charging" }
  await time.advance(MINUTE)
  assert.equal(left(), undefined)
  b.stop()
  assert.equal(time.pending(), 0)
})

test("a computer without a battery says so once and isn't asked again; one that can't be read keeps what it was", async () => {
  const time = new FakeTime()
  const none = new BatteryWatch({ clock: time, timer: time, read: async () => null })
  await none.start()
  assert.deepEqual([none.get(), time.pending()], [{ kind: "none" }, 0])
  let fails = false
  const b = new BatteryWatch({ clock: time, timer: time, read: async () => { if (fails) throw new Error("no"); return { percent: 5, power: "charging" } } })
  await b.start()
  const was = b.get()
  fails = true
  await time.advance(MINUTE)
  assert.equal(b.get(), was)
  b.stop()
})
