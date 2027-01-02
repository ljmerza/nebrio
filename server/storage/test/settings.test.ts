/** `settings.json`: the plain settings, the guarded switches and who may turn them, the seal, its key and its mark. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { StorageError, realDisk } from "../src/disk.ts"
import { SealKey, SETTINGS_KEY } from "../src/seal.ts"
import { noticeSays, serverNotice, type OwnerNotice } from "../src/notices.ts"
import { KEPT_CURRENT, PLAIN, SETTINGS_MARK, SettingsStore } from "../src/stores/settings.ts"
import { SEALED_PLACES } from "../../../contract/ts/sealed-work.ts"
import { FaultyDisk, FakeClock, folderFor, withRoot, writeRaw, writeSealed, readJsonFile, modeOf, exists, listDir } from "./helpers.ts"
import { DEFAULTS } from "./cases.ts"
import { samples, T0 } from "./samples.ts"

const phone = { deviceId: "phone-1" }
const tablet = { deviceId: "phone-2" }
const DONE = { ok: true, already: false }
const ALREADY = { ok: true, already: true }
const NEEDS_DEVICE = { ok: false, why: "needs_device" }
const INVALID = { ok: false, why: "invalid" }

async function open(root: string, disk = realDisk as typeof realDisk | FaultyDisk, clock = new FakeClock(T0)): Promise<{ s: SettingsStore; notices: OwnerNotice[] }> {
  const { folder, notices } = folderFor(root, disk, clock)
  return { s: await SettingsStore.open(folder, new SealKey(folder), DEFAULTS), notices }
}

const onDisk = (root: string): any => readJsonFile(root, "settings.json")
function edit(root: string, fn: (v: any) => void): void {
  const v = onDisk(root)
  fn(v)
  writeRaw(root, "settings.json", v)
}

function assertNarrow(s: SettingsStore): void {
  for (const k of ["newestModel", "sealed", "sealedCommand", "sealedHomeNetwork"] as const) assert.equal(s.isOn(k), false, k)
  assert.deepEqual(s.limit(), { kind: "up_to", count: 1 })
  assert.equal(s.note(), "not_told")
  assert.equal(s.agentsNoInternet(), true)
  for (const p of KEPT_CURRENT) assert.equal(s.upkeep(p), false, p)
}

/** Everything as wide as it goes, by the phone. */
async function widened(root: string): Promise<SettingsStore> {
  const { s } = await open(root)
  for (const k of ["newestModel", "sealed", "sealedCommand", "sealedHomeNetwork"] as const) assert.deepEqual(await s.setSwitch(k, true, phone), DONE)
  assert.deepEqual(await s.setLimit({ kind: "no_limit" }, phone), DONE)
  assert.deepEqual(await s.setNote("always", phone), DONE)
  for (const p of KEPT_CURRENT) assert.deepEqual(await s.setUpkeep(p, true, phone), DONE)
  return s
}

test("a fresh server: as the host says, every guarded switch off, one at a time, no session told", () =>
  withRoot(async (root) => {
    const { s, notices } = await open(root)
    for (const k of ["newestModel", "sealed", "sealedCommand", "sealedHomeNetwork"] as const) assert.equal(s.isOn(k), false)
    assert.deepEqual(s.limit(), { kind: "up_to", count: 1 })
    assert.equal(s.note(), "not_told")
    assert.equal(s.agentsNoInternet(), false)
    assert.deepEqual(notices, [])
    const { folder } = folderFor(root)
    const cloud = await SettingsStore.open(folder, new SealKey(folder), { projectsFolder: "/p", phoneWayIn: false, phoneWayInOffBecause: "cloud", withCodex: true })
    assert.equal(cloud.get().phoneWayIn, false)
    assert.equal(cloud.get().phoneWayInOffBecause, "cloud")
    assert.equal(cloud.get().withCodex, true)
    assert.deepEqual(await cloud.set("phoneWayIn", true), { already: false })
    assert.equal(onDisk(root).phoneWayInOffBecause, undefined, "turning the way in on clears why it was off")
  }))

test("plain settings: said twice is already so; one that may be missing is taken out; a guarded one isn't set this way", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    assert.deepEqual(await s.set("selfUpdate", false), { already: false })
    assert.deepEqual(await s.set("selfUpdate", false), { already: true })
    assert.deepEqual(await s.set("statedAddress", { host: "attic-box.example", port: 6327 }), { already: false })
    assert.deepEqual(await s.set("statedAddress", { port: 6327, host: "attic-box.example" }), { already: true })
    await s.set("debugLogEndsAt", T0 + 5)
    await s.set("debugLogEndsAt", undefined)
    assert.ok(!("debugLogEndsAt" in onDisk(root)))
    await assert.rejects(s.set("sealed" as never, { on: true } as never), /guarded/)
    assert.equal(s.isOn("sealed"), false)
  }))

test("the owner may change the plain settings in the file: they hold, and the guarded ones keep theirs", () =>
  withRoot(async (root) => {
    await widened(root)
    edit(root, (v) => {
      v.projectsFolder = "/home/owner/elsewhere"
      v.selfUpdate = false
      v.phoneWayIn = false
    })
    const { s, notices } = await open(root)
    assert.deepEqual(notices, [])
    assert.equal(s.get().projectsFolder, "/home/owner/elsewhere")
    assert.equal(s.isOn("sealed"), true)
    assert.deepEqual(s.limit(), { kind: "no_limit" })
  }))

test("a device's word is written with the device and the moment; off is written without", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const { s } = await open(root, realDisk, clock)
    await s.setSwitch("sealed", true, phone)
    assert.deepEqual(onDisk(root).sealed, { on: true, byDevice: "phone-1", at: T0 })
    clock.advance(5)
    assert.deepEqual(await s.setSwitch("sealed", true, tablet), ALREADY)
    assert.deepEqual(onDisk(root).sealed, { on: true, byDevice: "phone-1", at: T0 }, "the first to say it stays")
    assert.deepEqual(await s.setSwitch("sealed", false, tablet), DONE)
    assert.deepEqual(onDisk(root).sealed, { on: false })
    await s.setUpkeep("codex", true, phone)
    await s.setUpkeep("claude_code", true, tablet)
    assert.deepEqual(onDisk(root).upkeep, [{ program: "claude_code", on: true, byDevice: "phone-2", at: T0 + 5 }, { program: "codex", on: true, byDevice: "phone-1", at: T0 + 5 }], "by the alphabet")
  }))

test("TS-1, TS-116: the command turns nothing on and raises nothing; it turns off, lowers and takes away", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    for (const k of ["newestModel", "sealed", "sealedCommand", "sealedHomeNetwork"] as const) assert.deepEqual(await s.setSwitch(k, true, "command"), NEEDS_DEVICE, k)
    for (const p of KEPT_CURRENT) assert.deepEqual(await s.setUpkeep(p, true, "command"), NEEDS_DEVICE, p)
    for (const n of ["may_offer", "always"] as const) assert.deepEqual(await s.setNote(n, "command"), NEEDS_DEVICE, n)
    assert.deepEqual(await s.setAgentsNoInternet(true, "command"), NEEDS_DEVICE)
    assert.deepEqual(await s.setLimit({ kind: "up_to", count: 3 }, phone), DONE)
    assert.deepEqual(await s.setLimit({ kind: "up_to", count: 10 }, "command"), NEEDS_DEVICE)
    assert.deepEqual(await s.setLimit({ kind: "no_limit" }, "command"), NEEDS_DEVICE)
    assert.deepEqual(s.limit(), { kind: "up_to", count: 3 })
    assert.deepEqual(await s.setLimit({ kind: "up_to", count: 1 }, "command"), DONE)
    assert.equal(onDisk(root).sealedLimit.byDevice, undefined)

    const w = await widened(root)
    assert.deepEqual(await w.setLimit({ kind: "up_to", count: 10 }, "command"), DONE, "a number is lower than no limit")
    assert.deepEqual(await w.setNote("may_offer", "command"), DONE)
    assert.deepEqual(await w.setSwitch("newestModel", false, "command"), DONE)
    assert.deepEqual(await w.setUpkeep("codex", false, "command"), DONE)
    assert.deepEqual(await w.isolatedOff("command"), DONE)
    assert.deepEqual([w.isOn("sealed"), w.isOn("sealedHomeNetwork"), w.isOn("sealedCommand")], [false, false, false])
    assert.deepEqual(await w.isolatedOff("command"), ALREADY)
    assert.deepEqual(await w.setAgentsNoInternet(true, phone), DONE)
    assert.deepEqual(await w.setAgentsNoInternet(false, "command"), NEEDS_DEVICE, "less internet is a device's word both ways")
    assert.equal(w.agentsNoInternet(), true)
  }))

test("TS-137: what workflows do stands only beside always: ask at first, left as it is when nothing is said, gone when always goes", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    assert.equal(s.workflows(), null)
    for (const n of ["not_told", "may_offer"] as const) assert.deepEqual(await s.setNote(n, phone, "off"), INVALID, n)
    assert.deepEqual(await s.setNote("always", phone, "sometimes" as never), INVALID)
    assert.equal(s.note(), "not_told")

    assert.deepEqual(await s.setNote("always", phone), DONE)
    assert.equal(s.workflows(), "ask")
    assert.deepEqual(await s.setNote("always", phone, "ask"), ALREADY, "it was so without being written")
    assert.deepEqual(await s.setNote("always", tablet, "off"), DONE)
    assert.deepEqual(onDisk(root).isolatedNote, { note: "always", workflows: "off", byDevice: "phone-1", at: T0 }, "always is still the phone's word")
    assert.deepEqual(await s.setNote("always", tablet), ALREADY)
    assert.equal((await open(root)).s.workflows(), "off", "left out, it stays")
    assert.deepEqual(await s.setNote("always", "command", "off"), ALREADY)
    assert.deepEqual(await s.setNote("always", "command", "ask"), NEEDS_DEVICE)
    assert.deepEqual(await s.setNote("always", tablet, "ask"), DONE)
    assert.deepEqual(await s.setNote("always", "command", "off"), NEEDS_DEVICE, "always, with whatever beside it, is a device's word")
    assert.equal(s.workflows(), "ask")

    await s.setNote("always", phone, "off")
    assert.deepEqual(await s.setNote("may_offer", "command"), DONE)
    assert.equal(s.workflows(), null)
    assert.ok(!("workflows" in onDisk(root).isolatedNote))
    assert.deepEqual(await s.setNote("always", phone), DONE)
    assert.equal(s.workflows(), "ask", "as at first")
    assert.deepEqual(await s.setNote("may_offer", phone), DONE)
    assert.deepEqual(await s.setNote("always", phone, "off"), DONE)
    assert.equal(s.workflows(), "off", "both in one step")
    assert.deepEqual(await s.store.removeDevice("phone-1"), ["isolatedNote"])
    assert.equal(s.workflows(), null)
    assert.deepEqual(onDisk(root).isolatedNote, { note: "may_offer" })
  }))

test("a word for workflows this version doesn't know counts as the narrower, none, and stays in the file", () =>
  withRoot(async (root) => {
    await writeSealed(root, "settings.json", { ...samples["settings.json"], isolatedNote: { note: "always", workflows: "by_night" } }, PLAIN)
    const { s } = await open(root)
    assert.equal(s.workflows(), "off")
    await s.set("selfUpdate", false)
    assert.equal(onDisk(root).isolatedNote.workflows, "by_night")
  }))

test("only the choices there are: another number, word or program is refused", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    for (const n of SEALED_PLACES) assert.equal((await s.setLimit({ kind: "up_to", count: n }, phone)).ok, true)
    for (const bad of [{ kind: "up_to", count: 0 }, { kind: "up_to", count: 1.5 }, { kind: "up_to", count: 1000 }, { kind: "plenty" }, undefined]) assert.deepEqual(await s.setLimit(bad as never, phone), INVALID, JSON.stringify(bad))
    assert.deepEqual(await s.setNote("shout" as never, phone), INVALID)
    assert.deepEqual(await s.setSwitch("sealed", "yes" as never, phone), INVALID)
    assert.deepEqual(await s.setAgentsNoInternet(1 as never, phone), INVALID)
    assert.deepEqual(await s.setUpkeep("gemini" as never, true, phone), INVALID)
    assert.deepEqual(await s.setSwitch("sealed", true, {} as never), INVALID, "nobody's word")
    assert.equal(s.isOn("sealed"), false)
  }))

const forgeries: [string, (v: any) => void][] = [
  ["sealed, in another's name", (v) => (v.sealed = { on: true, byDevice: "phone-2", at: T0 })],
  ["sealedHomeNetwork", (v) => (v.sealedHomeNetwork.on = true)],
  ["sealedCommand", (v) => (v.sealedCommand = { on: true })],
  ["newestModel", (v) => (v.newestModel = { on: true })],
  ["no_limit", (v) => (v.sealedLimit = { limit: { kind: "no_limit" } })],
  ["always", (v) => (v.isolatedNote = { note: "always" })],
  ["workflows asked for again", (v) => (v.isolatedNote.workflows = "ask")],
  ["agentsNoInternet off", (v) => (v.agentsNoInternet = { on: false })],
  ["upkeep", (v) => (v.upkeep = [{ program: "codex", on: true, byDevice: "phone-1", at: T0 }])],
  ["the seal taken out", (v) => (v.seal = "")],
  ["another's seal", (v) => (v.seal = "0".repeat(64))],
  ["a word for a later version", (v) => (v.laterSwitch = { on: true })],
]
for (const [what, forge] of forgeries) {
  test(`NS-10, TS-4, TS-50, TS-116: edited by hand (${what}) → every guarded one narrow, the plain ones kept, everybody told`, () =>
    withRoot(async (root) => {
      const before = await open(root)
      await before.s.set("projectsFolder", "/home/owner/code")
      await before.s.setAgentsNoInternet(true, phone)
      await before.s.setSwitch("sealed", true, phone)
      edit(root, forge)
      const forged = fs.readFileSync(path.join(root, "settings.json"), "utf8")
      const { s, notices } = await open(root)
      assertNarrow(s)
      assert.equal(s.get().projectsFolder, "/home/owner/code")
      assert.equal(s.get().phoneWayIn, true)
      const reset = notices.find((n) => n.kind === "sealed_reset")!
      assert.deepEqual(reset, { kind: "sealed_reset", file: "settings.json", why: "changed" })
      assert.equal(serverNotice(reset, T0)?.kind, "changed_outside", "the devices are told")
      assert.match(noticeSays(reset), /changed outside Nebrio/)
      assert.equal(fs.readFileSync(path.join(root, `settings.json.damaged-${T0}`), "utf8"), forged)
      const next = await open(root)
      assertNarrow(next.s)
      assert.deepEqual(next.notices, [], "told once: what is there now has a good seal")
    }))
}

test("NS-10: the seal of another file, or of an earlier state under another key, doesn't fit", () =>
  withRoot(async (root) => {
    await widened(root)
    const key = new SealKey(folderFor(root).folder)
    edit(root, (v) => delete v.seal)
    const v = onDisk(root)
    writeRaw(root, "settings.json", { ...v, seal: await key.seal("isolated-choices.json", v, PLAIN) })
    assertNarrow((await open(root)).s)

    await writeSealed(root, "settings.json", samples["settings.json"]!, PLAIN)
    assert.equal((await open(root)).s.isOn("sealed"), true)
    fs.writeFileSync(path.join(root, SETTINGS_KEY), Buffer.alloc(32, 9))
    const { s, notices } = await open(root)
    assertNarrow(s)
    assert.ok(notices.some((n) => n.kind === "sealed_reset"))
  }))

test("the seal's key: 32 bytes, 0600, made once; when it can't be read nothing widens, nothing is overwritten and changes are refused", () =>
  withRoot(async (root) => {
    await widened(root)
    const key = path.join(root, SETTINGS_KEY)
    assert.equal(fs.readFileSync(key).length, 32)
    assert.equal(modeOf(root, SETTINGS_KEY), 0o600)
    const bytes = fs.readFileSync(key)
    await (await open(root)).s.setNote("may_offer", phone)
    assert.deepEqual(fs.readFileSync(key), bytes)

    const text = fs.readFileSync(path.join(root, "settings.json"), "utf8")
    fs.renameSync(key, `${key}.away`)
    fs.mkdirSync(key)
    const { s, notices } = await open(root)
    assertNarrow(s)
    assert.ok(notices.some((n) => n.kind === "sealed_reset" && n.why === "unreadable"))
    for (const change of [s.setSwitch("sealed", true, phone), s.set("selfUpdate", false)]) await assert.rejects(change, (e) => e instanceof StorageError && e.why === "blocked")
    assert.equal(fs.readFileSync(path.join(root, "settings.json"), "utf8"), text)
    fs.rmdirSync(key)
    fs.renameSync(`${key}.away`, key)
    await s.store.reload()
    assert.deepEqual(s.limit(), { kind: "no_limit" }, "mended: as it was")
  }))

test("TS-50, NS-10: the file taken away though it was written once → narrow, and told; a mark alone never widens", () =>
  withRoot(async (root) => {
    await widened(root)
    assert.ok(exists(root, SETTINGS_MARK))
    assert.equal(modeOf(root, SETTINGS_MARK), 0o600)
    fs.unlinkSync(path.join(root, "settings.json"))
    const { s, notices } = await open(root)
    assertNarrow(s)
    assert.equal(s.get().phoneWayIn, true, "the plain ones as the host says")
    assert.deepEqual(notices, [{ kind: "sealed_reset", file: "settings.json", why: "removed" }])
    const next = await open(root)
    assertNarrow(next.s)
    assert.deepEqual(next.notices, [])

    fs.unlinkSync(path.join(root, SETTINGS_MARK))
    assert.equal((await open(root)).s.agentsNoInternet(), true)
    assert.ok(exists(root, SETTINGS_MARK), "made again beside a file that is there")
  }))

test("TS-4, TS-50: a damaged file → narrow, and the way in is off until the owner turns it on", () =>
  withRoot(async (root) => {
    await widened(root)
    writeRaw(root, "settings.json", "{ cut")
    const { s, notices } = await open(root)
    assertNarrow(s)
    assert.equal(s.get().phoneWayIn, false)
    assert.equal(s.get().phoneWayInOffBecause, "settings_damaged")
    assert.ok(notices.some((n) => n.kind === "settings_reset"))
    await s.set("phoneWayIn", true)
    const next = await open(root)
    assert.equal(next.s.get().phoneWayIn, true)
    assert.deepEqual(next.notices, [])
  }))

test("words of a newer version in a good file count as the narrower and stay in the file", () =>
  withRoot(async (root) => {
    await writeSealed(root, "settings.json", { ...samples["settings.json"], sealedLimit: { limit: { kind: "by_memory" } }, isolatedNote: { note: "sings" } }, PLAIN)
    const { s } = await open(root)
    assert.deepEqual(s.limit(), { kind: "up_to", count: 1 })
    assert.equal(s.note(), "not_told")
    await s.set("selfUpdate", false)
    assert.deepEqual(onDisk(root).sealedLimit, { limit: { kind: "by_memory" } })
    assert.deepEqual(onDisk(root).isolatedNote, { note: "sings" })
  }))

test("TS-6, TS-52, TS-116: a removed device's no limit, always and upkeep end; another's stay, and no internet for agents stays on", () =>
  withRoot(async (root) => {
    const s = await widened(root)
    await s.setUpkeep("codex", false, tablet)
    await s.setUpkeep("codex", true, tablet)
    await s.setAgentsNoInternet(true, phone)
    assert.deepEqual((await s.store.removeDevice("phone-1")).sort(), ["isolatedNote", "sealedLimit", "upkeep:claude_code", "upkeep:copilot"])
    for (const x of [s, (await open(root)).s]) {
      assert.deepEqual(x.limit(), { kind: "up_to", count: 1 })
      assert.equal(x.note(), "may_offer")
      assert.deepEqual(KEPT_CURRENT.map((p) => x.upkeep(p)), [false, true, false])
      assert.equal(x.agentsNoInternet(), true)
    }
    assert.deepEqual(await s.store.removeDevice("phone-1"), [], "nothing left to end")
    const v = onDisk(root)
    assert.ok(![v.sealedLimit, v.isolatedNote, ...v.upkeep].some((e: any) => e.byDevice === "phone-1"))
  }))

test("TS-6: a number a removed device had chosen isn't for good: it stays", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    await s.setLimit({ kind: "up_to", count: 3 }, phone)
    await s.setNote("may_offer", phone)
    assert.deepEqual(await s.store.removeDevice("phone-1"), [])
    assert.deepEqual(s.limit(), { kind: "up_to", count: 3 })
    assert.equal(s.note(), "may_offer")
  }))

test("TS-6: the disk full while a device is removed → what it said doesn't count all the same, and is written with the next change", () =>
  withRoot(async (root) => {
    await widened(root)
    const disk = new FaultyDisk()
    const { s } = await open(root, disk)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.store.removeDevice("phone-1"), StorageError)
    assert.deepEqual(s.limit(), { kind: "up_to", count: 1 })
    assert.equal(s.note(), "may_offer")
    assert.equal(s.upkeep("codex"), false)
    assert.equal(onDisk(root).sealedLimit.limit.kind, "no_limit", "the disk still has it")
    disk.fail = null
    await s.set("selfUpdate", false)
    assert.deepEqual(onDisk(root).sealedLimit, { limit: { kind: "up_to", count: 1 } })
  }))

test("TS-6: a change by a device that is being removed at the same moment doesn't outlive it, written already or not", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const { s } = await open(root, disk)
    let release!: () => void
    let reached!: () => void
    const held = new Promise<void>((r) => (release = r))
    const writing = new Promise<void>((r) => (reached = r))
    disk.hold = (op) => (op === "rename" ? (reached(), held) : undefined)
    const before = s.setLimit({ kind: "no_limit" }, phone)
    await writing
    const during = s.setUpkeep("codex", true, phone)
    const gone = s.store.removeDevice("phone-1")
    const after = s.setNote("always", phone)
    disk.hold = null
    release()
    assert.deepEqual(await before, DONE, "it was on its way to the disk")
    assert.deepEqual(await gone, ["sealedLimit"])
    assert.deepEqual([await during, await after], [NEEDS_DEVICE, NEEDS_DEVICE])
    for (const x of [s, (await open(root)).s]) assert.deepEqual([x.limit(), x.note(), x.upkeep("codex")], [{ kind: "up_to", count: 1 }, "not_told", false])
  }))

test("two changes at the same moment are judged one after the other, against what stands then", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    const r = await Promise.all([s.setLimit({ kind: "up_to", count: 10 }, phone), s.setLimit({ kind: "up_to", count: 3 }, "command"), s.setLimit({ kind: "up_to", count: 10 }, "command")])
    assert.deepEqual(r, [DONE, DONE, NEEDS_DEVICE])
    assert.deepEqual(s.limit(), { kind: "up_to", count: 3 })
    assert.deepEqual(listDir(root).filter((n) => n.startsWith("settings.json.")), [])
  }))

test("TS-153, TS-155, TS-156: the internet for isolated sessions is off at first; a device's word or the owner's typed one turns it on; the device's goes with it", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    assert.equal(s.isolatedInternet(), false)
    assert.deepEqual(await s.setIsolatedInternet(false, "command"), ALREADY)
    assert.deepEqual(await s.setIsolatedInternet(true, phone), DONE)
    assert.deepEqual(onDisk(root).isolatedInternet, { on: true, byDevice: "phone-1", at: T0 })
    assert.deepEqual(await s.setIsolatedInternet(true, "command"), ALREADY)
    assert.equal((await open(root)).s.isolatedInternet(), true)
    assert.deepEqual(await s.store.removeDevice("phone-1"), ["isolatedInternet"])
    assert.equal(s.isolatedInternet(), false)
    assert.deepEqual(await s.setIsolatedInternet(true, "command"), DONE)
    assert.deepEqual(onDisk(root).isolatedInternet, { on: true, at: T0 }, "no device stands beside it")
    assert.deepEqual(await s.store.removeDevice("phone-2"), [])
    assert.equal(s.isolatedInternet(), true)
    assert.deepEqual(await s.setIsolatedInternet("yes" as never, phone), INVALID)
  }))

test("TS-153, NS-10: written into the file by hand, the file taken away or damaged → off", () =>
  withRoot(async (root) => {
    const { s } = await open(root)
    await s.setIsolatedInternet(true, phone)
    const good = onDisk(root)
    await s.setIsolatedInternet(false, phone)
    edit(root, (v) => (v.isolatedInternet = { on: true }))
    assert.equal((await open(root)).s.isolatedInternet(), false)
    writeRaw(root, "settings.json", { ...good, sealed: { on: true } })
    assert.equal((await open(root)).s.isolatedInternet(), false)
    writeRaw(root, "settings.json", "{")
    assert.equal((await open(root)).s.isolatedInternet(), false)
    fs.rmSync(path.join(root, "settings.json"))
    assert.equal((await open(root)).s.isolatedInternet(), false)
  }))

test("PROTOCOL §11.19: a good file from before the switch: off, and told once; not where isolated sessions are off, nor at the first start", () =>
  withRoot(async (root) => {
    const { isolatedInternet: _, ...before } = samples["settings.json"] as any
    await writeSealed(root, "settings.json", before, PLAIN)
    const first = await open(root)
    assert.equal(first.s.isolatedInternet(), false)
    assert.deepEqual(first.notices, [{ kind: "isolated_internet_new" }])
    assert.match(serverNotice(first.notices[0]!, T0)!.says, /no internet now.*Settings.*nebrio sealed internet on/)
    assert.deepEqual((await open(root)).notices, [], "once")
    await writeSealed(root, "settings.json", { ...before, sealed: { on: false } }, PLAIN)
    assert.deepEqual((await open(root)).notices, [])
    assert.deepEqual(onDisk(root).isolatedInternet, { on: false })
  }))

test("PROTOCOL §11.20: both sizes chosen at the same moment: neither takes the other back", () =>
  withRoot(async (root) => {
    const memory = 8 * 1024 ** 3
    const { s } = await open(root)
    await Promise.all([s.setRoom("disk", { kind: "up_to", gb: 40 }, memory), s.setRoom("memory", { kind: "up_to", gb: 6 }, memory)])
    assert.deepEqual(onDisk(root).isolatedRoom, { disk: { kind: "up_to", gb: 40 }, memory: { kind: "up_to", gb: 6 } })
  }))

test("PROTOCOL §11.20: the two sizes: the first ones by the computer's memory; the owner may write them in the file; what isn't understood is the first one", () =>
  withRoot(async (root) => {
    const GB = 1024 ** 3
    const { s } = await open(root)
    const gb = (n: number) => ({ kind: "up_to", gb: n })
    assert.deepEqual(s.isolatedRoom(8 * GB), { disk: gb(10), memory: gb(2) })
    assert.deepEqual(s.isolatedRoom(15.6 * GB), { disk: gb(10), memory: gb(4) })
    assert.deepEqual(await s.setRoom("disk", { kind: "up_to", gb: 10 }, 8 * GB), { already: true })
    assert.equal(s.get().isolatedRoom, undefined, "nothing was chosen")
    assert.deepEqual(await s.setRoom("disk", { kind: "no_limit" }, 8 * GB), { already: false })
    assert.deepEqual(await s.setRoom("disk", { kind: "no_limit" }, 8 * GB), { already: true })
    assert.deepEqual((await open(root)).s.isolatedRoom(8 * GB), { disk: { kind: "no_limit" }, memory: gb(2) })
    for (const bad of [0, 1.5, 1001, "4", undefined]) await assert.rejects(s.setRoom("memory", { kind: "up_to", gb: bad as number }, 8 * GB))
    for (const [disk, memory, want] of [[{ kind: "up_to", gb: 0 }, gb(8), { disk: gb(10), memory: gb(8) }], ["big", null, { disk: gb(10), memory: gb(2) }], [{ kind: "elastic" }, gb(3), { disk: gb(10), memory: gb(3) }]] as const) {
      edit(root, (v) => (v.isolatedRoom = { disk, memory }))
      const { s: x, notices } = await open(root)
      assert.deepEqual(x.isolatedRoom(8 * GB), want)
      assert.deepEqual(notices, [], "a plain setting: the rest stays")
    }
  }))
