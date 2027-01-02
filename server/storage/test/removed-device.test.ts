/** A device is removed: once, through the whole storage, and all it had said for good ends with it (SAFETY `removed_setter`). */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { ServerStorage } from "../src/index.ts"
import { StorageError } from "../src/disk.ts"
import { PLAIN } from "../src/stores/settings.ts"
import type { Device } from "../src/stores/devices.ts"
import { FaultyDisk, openAll, readJsonFile, digest, withRoot, writeRaw, writeSealed } from "./helpers.ts"
import { samples, T0 } from "./samples.ts"

const device = (deviceId: string, appMark = `app-${deviceId}`): Device => ({ deviceId, appMark, name: "P", model: "M", platform: "android", pairedAt: T0, keySha256: digest(`key of ${deviceId}`), certificate: { fingerprint: digest(`certificate of ${deviceId}`), serial: "01", notAfter: T0 + 1e10 } })
const setBy = (deviceId: string) => ({ kind: "device", deviceId, deviceName: deviceId })

async function fill(root: string): Promise<void> {
  writeRaw(root, "devices.json", { format: 1, devices: [device("phone-1"), device("phone-2")], generation: 1 })
  const said = { byDevice: "phone-1", at: T0 }
  await writeSealed(
    root,
    "settings.json",
    {
      ...samples["settings.json"],
      sealedLimit: { limit: { kind: "no_limit" }, ...said },
      isolatedNote: { note: "always", ...said },
      agentsNoInternet: { on: true, ...said },
      upkeep: [{ program: "claude_code", on: true, byDevice: "phone-2", at: T0 }, { program: "codex", on: true, ...said }],
    },
    PLAIN,
  )
  await writeSealed(root, "isolated-choices.json", samples["isolated-choices.json"]!)
  await writeSealed(root, "isolated-answers.json", samples["isolated-answers.json"]!)
  writeRaw(root, "schedules.json", samples["schedules.json"]!)
  writeRaw(root, "remembered.json", samples["remembered.json"]!)
  const w = (samples["sealed-line.json"] as any).waiting[0]
  const wait = (waitId: string, startedBy: unknown) => ({ ...w, waiting: { ...w.waiting, waitId, startedBy } })
  writeRaw(root, "sealed-line.json", { format: 1, waiting: [wait("w-1", setBy("phone-1")), wait("w-2", { kind: "schedule", scheduleId: "sch-1" }), wait("w-3", setBy("phone-2"))] })
}

/** What holds once phone-1 is gone. */
function assertEnded(s: ServerStorage): void {
  assert.deepEqual(s.settings.limit(), { kind: "up_to", count: 1 })
  assert.equal(s.settings.note(), "may_offer")
  assert.equal(s.settings.upkeep("codex"), false)
  assert.equal(s.settings.upkeep("claude_code"), true, "the tablet's stays")
  assert.equal(s.settings.agentsNoInternet(), true, "TS-52")
  assert.equal(s.isolatedChoices.get().presets[0]!.agentsMay, false)
  assert.equal(s.isolatedChoices.get().lists[0]!.agentsMay, true)
  assert.equal(s.isolatedChoices.get().agentsMostMinutes, 30)
  assert.deepEqual(s.isolatedAnswers.get().answers, [])
  assert.equal(s.isolatedAnswers.get().folders.length, 1)
  assert.equal((s.schedules.get("sch-1")!.schedule.state as any).why, "setter_removed")
  assert.deepEqual(s.schedules.get("sch-1")!.agreed, [])
  assert.deepEqual(s.sealedLine.list().map((w) => (w.waiting.state as any).kind), ["could_not_start", "could_not_start", "waiting"])
}

const ALL = {
  settings: ["sealedLimit", "isolatedNote", "upkeep:codex"],
  choices: ["preset:pre-1", "agents_most_minutes", "old_copies"],
  answers: ["answer:claude_code:welcome"],
  schedules: ["sch-1"],
  line: ["w-1", "w-2"],
}

test("NS-15, TS-6, TS-52, TS-66, TS-116: a device removed → everything it said for good ends, named for the events; after a restart too", () =>
  withRoot(async (root) => {
    await fill(root)
    const { storage: s } = await openAll(root)
    assert.equal(s.settings.note(), "always")
    const ended = await s.removeDevice("phone-1")
    assert.deepEqual({ ...ended, line: ended!.line.sort() }, { ...ALL, failed: [] })
    assertEnded(s)
    assert.deepEqual((readJsonFile(root, "remembered.json") as any).answers, [])
    const next = await openAll(root)
    assertEnded(next.storage)
    assert.deepEqual(next.notices, [])
    assert.equal(await s.removeDevice("phone-1"), null, "it isn't there any more")
  }))

test("TS-6: the disk fails for one file after the device is gone → it ends all the same, the failure is named, the next start writes it", () =>
  withRoot(async (root) => {
    await fill(root)
    const disk = new FaultyDisk()
    const { storage: s } = await openAll(root, disk)
    disk.fail = (op, p) => (op === "rename" && /\/(settings|schedules|sealed-line)\.json/.test(p) ? "EIO" : undefined)
    const ended = (await s.removeDevice("phone-1"))!
    assert.deepEqual([...new Set(ended.failed.map((e) => e.file))].sort(), ["schedules.json", "sealed-line.json", "settings.json"])
    assert.deepEqual(ended.choices, ALL.choices)
    assert.deepEqual(s.settings.limit(), { kind: "up_to", count: 1 })
    assert.equal((s.schedules.get("sch-1")!.schedule.state as any).kind, "stopped")
    assertEnded((await openAll(root)).storage)
    assert.equal((readJsonFile(root, "settings.json") as any).sealedLimit.limit.kind, "up_to")
  }))

test("TS-6: only the line's file fails → its schedule's waiting start doesn't begin after the next start either", () =>
  withRoot(async (root) => {
    await fill(root)
    // Nothing else in the line speaks of the device.
    const all = readJsonFile(root, "sealed-line.json") as any
    writeRaw(root, "sealed-line.json", { ...all, waiting: all.waiting.slice(1) })
    const disk = new FaultyDisk()
    const { storage: s } = await openAll(root, disk)
    disk.fail = (op, p) => (op === "rename" && p.endsWith("/sealed-line.json") ? "EIO" : undefined)
    assert.deepEqual((await s.removeDevice("phone-1"))!.schedules, ["sch-1"])
    const kinds = () => (readJsonFile(root, "sealed-line.json") as any).waiting.map((w: any) => w.waiting.state.kind)
    assert.deepEqual(kinds(), ["waiting", "waiting"])
    await openAll(root)
    assert.deepEqual(kinds(), ["could_not_start", "waiting"])
  }))

test("a device that can't be taken off the list stays, with all it said, and whoever asked is told", () =>
  withRoot(async (root) => {
    await fill(root)
    const disk = new FaultyDisk()
    const { storage: s } = await openAll(root, disk)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.removeDevice("phone-1"), StorageError)
    assert.ok(s.devices.get("phone-1"))
    assert.equal(s.settings.note(), "always")
  }))

test("TS-6: a phone paired anew is another device: what the old one had said ends", () =>
  withRoot(async (root) => {
    await fill(root)
    const { storage: s } = await openAll(root)
    assert.deepEqual(await s.pairDevice(device("phone-3")), { replaced: null, ended: null })
    const r = await s.pairDevice(device("phone-9", "app-phone-1"))
    assert.equal(r.replaced, "phone-1")
    assert.deepEqual(r.ended!.schedules, ["sch-1"])
    assertEnded(s)
  }))

test("TS-6: pairing reset at the computer → nobody's word is left", () =>
  withRoot(async (root) => {
    await fill(root)
    const { storage: s } = await openAll(root)
    const ended = await s.resetPairing()
    assert.deepEqual(ended.failed, [])
    assert.deepEqual(s.devices.list(), [])
    assert.equal(s.settings.upkeep("claude_code"), false)
    assert.equal(s.isolatedChoices.get().lists[0]!.agentsMay, false)
    assert.deepEqual(s.isolatedAnswers.get().folders, [])
    assert.ok(s.sealedLine.list().every((w) => (w.waiting.state as any).kind === "could_not_start"))
  }))

test("a device list that can't be read says nothing about who is gone: nothing ends by that", () =>
  withRoot(async (root) => {
    await fill(root)
    writeRaw(root, "devices.json", "{ cut")
    const { storage: s } = await openAll(root)
    assert.equal(s.devices.read().kind, "broken")
    assert.equal(s.settings.note(), "always")
    assert.equal((s.schedules.get("sch-1")!.schedule.state as any).kind, "waiting")
  }))

test("CS-7: the device list holds of a key only the SHA-256 of its public half, and nothing a pairing carried besides", () =>
  withRoot(async (root) => {
    const { storage: s } = await openAll(root)
    await s.pairDevice({ ...device("phone-1"), privateKey: "key-marked" } as Device)
    await s.pairDevice(device("phone-2"))
    for (const f of ["devices.json", "devices.json.prev"]) {
      const v = readJsonFile(root, f) as any
      assert.ok(!JSON.stringify(v).includes("key-marked"), f)
      assert.match(v.devices[0].keySha256, /^[0-9a-f]{64}$/)
    }
  }))
