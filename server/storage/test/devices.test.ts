/** devices.json and devices.json.prev: every row of STORAGE §2.3, generations, a broken list never read as empty, stops at every step. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { DevicesStore, type Device } from "../src/stores/devices.ts"
import { StorageError } from "../src/disk.ts"
import { FaultyDisk, FakeClock, Stopped, withRoot, folderFor, readJsonFile, writeRaw, modeOf, exists, listDir, damageNotices, openAll, digest } from "./helpers.ts"
import { samples, T0 } from "./samples.ts"

const dev = (n: number, extra: Partial<Device> = {}): Device => ({
  deviceId: `phone-${n}`,
  appMark: `app-${n}`,
  name: `Phone ${n}`,
  model: "Pantry phone",
  platform: "android",
  pairedAt: T0,
  keySha256: digest(`key ${n}`),
  certificate: { fingerprint: digest(`certificate ${n}`), serial: "01", notAfter: T0 + 1e10 },
  ...extra,
})

const file = (gen: number, devices: Device[]) => ({ format: 1, devices, generation: gen })

async function open(root: string) {
  const { folder, notices } = folderFor(root, undefined, new FakeClock(T0))
  const store = await DevicesStore.open(folder)
  return { store, notices }
}

function ids(s: DevicesStore): string[] {
  return s.list().map((d) => d.deviceId)
}

/** A broken list says so, with the reason, and no way of asking it answers as if it were empty. */
function assertBrokenNeverEmpty(s: DevicesStore, why: "damaged" | "newer" | "unreadable"): void {
  assert.deepEqual(s.status, { kind: "broken", why })
  assert.deepEqual(s.read(), { kind: "broken", why })
  const blocked = (e: unknown) => e instanceof StorageError && e.why === "blocked"
  assert.throws(() => s.list(), blocked)
  assert.throws(() => s.get("phone-1"), blocked)
}

test("2.3: missing with neither → no devices (a fresh server); the first write makes no .prev", () =>
  withRoot(async (root) => {
    const { store, notices } = await open(root)
    assert.equal(store.origin, "missing")
    assert.deepEqual(store.status, { kind: "ok" })
    assert.deepEqual(ids(store), [])
    assert.deepEqual(notices, [])
    // A fresh server: a list that can be trusted, with nobody on it.
    assert.deepEqual(store.read(), { kind: "ok", devices: [] })
    assert.equal(store.get("phone-1"), undefined)
    await store.add(dev(1))
    assert.ok(!exists(root, "devices.json.prev"))
    assert.equal(readJsonFile(root, "devices.json").generation, 1)
    assert.equal(modeOf(root, "devices.json"), 0o600)
  }))

test("each write puts the previous generation (from memory) in .prev and raises the generation by one", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", file(5, [dev(1)]))
    const { store } = await open(root)
    await store.add(dev(2))
    assert.equal(readJsonFile(root, "devices.json").generation, 6)
    assert.deepEqual(readJsonFile(root, "devices.json.prev"), { format: 1, devices: [dev(1)], generation: 5 })
    await store.rename("phone-2", "Tablet")
    assert.equal(readJsonFile(root, "devices.json").generation, 7)
    assert.equal(readJsonFile(root, "devices.json.prev").generation, 6)
    assert.equal(modeOf(root, "devices.json.prev"), 0o600)
    assert.equal(store.generation, 7)
  }))

test("2.3: damaged and .prev reads → .prev used, damaged file set aside, owner told; the main file is made whole", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", "{ cut in the mid")
    writeRaw(root, "devices.json.prev", file(4, [dev(1), dev(2)]))
    const { store, notices } = await open(root)
    assert.equal(store.origin, "prev")
    assert.deepEqual(store.status, { kind: "ok" })
    assert.deepEqual(ids(store), ["phone-1", "phone-2"])
    assert.deepEqual(notices[0], { kind: "devices_from_prev", why: "damaged" })
    assert.deepEqual(notices[1], { kind: "set_aside", file: "devices.json", storedAs: `devices.json.damaged-${T0}`, why: "damaged" })
    assert.equal(fs.readFileSync(path.join(root, `devices.json.damaged-${T0}`), "utf8"), "{ cut in the mid")
    assert.equal(readJsonFile(root, "devices.json").generation, 5)
    assert.equal(readJsonFile(root, "devices.json.prev").generation, 4, "the damaged file never becomes .prev")
    assert.equal(store.read().kind, "ok")
  }))

test("2.3: damaged (wrong shape) and .prev reads → .prev used", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", { format: 1, devices: [{ deviceId: "x" }], generation: 9 })
    writeRaw(root, "devices.json.prev", file(8, [dev(3)]))
    const { store } = await open(root)
    assert.equal(store.origin, "prev")
    assert.deepEqual(ids(store), ["phone-3"])
  }))

for (const prevState of ["damaged", "missing", "newer"] as const) {
  test(`2.3: damaged and ${prevState} .prev → broken, with the reason; never reported as an empty list`, () =>
    withRoot(async (root) => {
      writeRaw(root, "devices.json", "garbage")
      if (prevState === "damaged") writeRaw(root, "devices.json.prev", "also garbage")
      if (prevState === "newer") writeRaw(root, "devices.json.prev", { format: 2 })
      const { store, notices } = await open(root)
      assert.deepEqual(store.status, { kind: "broken", why: "damaged" })
      assert.ok(notices.some((n) => n.kind === "devices_broken"))
      assertBrokenNeverEmpty(store, "damaged")
      // Nothing written; the damaged file stays where it is.
      await assert.rejects(store.add(dev(1)), (e) => e instanceof StorageError && e.why === "blocked")
      assert.equal(fs.readFileSync(path.join(root, "devices.json"), "utf8"), "garbage")
      // A restart is broken again (not a fresh server that would say device_unknown).
      const again = await open(root)
      assertBrokenNeverEmpty(again.store, "damaged")
    }))
}

test("2.3: missing with a .prev present → treated as damaged: .prev used", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json.prev", file(2, [dev(7)]))
    const { store, notices } = await open(root)
    assert.equal(store.origin, "prev")
    assert.deepEqual(ids(store), ["phone-7"])
    assert.deepEqual(notices[0], { kind: "devices_from_prev", why: "missing" })
    assert.equal(readJsonFile(root, "devices.json").generation, 3)
    assert.equal(readJsonFile(root, "devices.json.prev").generation, 2)
  }))

test("2.3: missing with a bad .prev → broken (never a fresh server)", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json.prev", "bad")
    const { store } = await open(root)
    assert.deepEqual(store.status, { kind: "broken", why: "damaged" })
    assertBrokenNeverEmpty(store, "damaged")
  }))

test("2.3: a higher format → refused as damaged-without-.prev; never rewritten downwards; .prev not used", () =>
  withRoot(async (root) => {
    const newer = JSON.stringify({ format: 2, devices: "something new", generation: 10 })
    writeRaw(root, "devices.json", newer)
    writeRaw(root, "devices.json.prev", file(9, [dev(1)]))
    const { store, notices } = await open(root)
    assert.deepEqual(store.status, { kind: "broken", why: "newer" })
    assert.deepEqual(notices, [{ kind: "devices_broken", why: "newer" }])
    assertBrokenNeverEmpty(store, "newer")
    await assert.rejects(store.add(dev(2)), StorageError)
    assert.equal(fs.readFileSync(path.join(root, "devices.json"), "utf8"), newer)
    assert.deepEqual(listDir(root), ["devices.json", "devices.json.prev"])
  }))

test("2.3: a .prev with a higher generation than the main file → the main file is stale: .prev used", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", file(3, [dev(1)]))
    writeRaw(root, "devices.json.prev", file(8, [dev(1), dev(2)]))
    const { store, notices } = await open(root)
    assert.equal(store.origin, "prev")
    assert.deepEqual(ids(store), ["phone-1", "phone-2"])
    assert.deepEqual(notices[0], { kind: "devices_from_prev", why: "stale" })
    assert.ok(exists(root, `devices.json.damaged-${T0}`))
    assert.equal(readJsonFile(root, "devices.json").generation, 9)
  }))

test("2.3: a good main file with an older or damaged .prev → the main file", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", file(3, [dev(1)]))
    writeRaw(root, "devices.json.prev", "garbage")
    const { store, notices } = await open(root)
    assert.equal(store.origin, "file")
    assert.deepEqual(notices, [])
    await store.add(dev(2))
    assert.equal(readJsonFile(root, "devices.json.prev").generation, 3, "the bad .prev is replaced by the good generation")
  }))

test("2.3: an unreadable main file (a link) with a good .prev → .prev used for reading; nothing written over the link", () =>
  withRoot(async (root) => {
    const elsewhere = path.join(path.dirname(root), "elsewhere.json")
    fs.writeFileSync(elsewhere, JSON.stringify(file(20, [dev(5)])))
    fs.symlinkSync(elsewhere, path.join(root, "devices.json"))
    writeRaw(root, "devices.json.prev", file(1, [dev(1)]))
    const { store } = await open(root)
    assert.equal(store.origin, "prev")
    assert.deepEqual(ids(store), ["phone-1"])
    await assert.rejects(store.add(dev(2)), StorageError)
    assert.ok(fs.lstatSync(path.join(root, "devices.json")).isSymbolicLink())
    // Without a .prev: broken.
    fs.unlinkSync(path.join(root, "devices.json.prev"))
    const reopened = (await open(root)).store
    assert.deepEqual(reopened.status, { kind: "broken", why: "unreadable" })
    assertBrokenNeverEmpty(reopened, "unreadable")
  }))

test("the owner's reset of pairing: both files set aside and kept, the list empty, writes allowed again", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", "garbage")
    writeRaw(root, "devices.json.prev", "garbage too")
    const { store } = await open(root)
    assert.equal(store.status.kind, "broken")
    await store.resetPairing()
    assert.deepEqual(store.status, { kind: "ok" })
    assert.deepEqual(ids(store), [])
    assert.ok(exists(root, `devices.json.damaged-${T0}`) && exists(root, `devices.json.prev.damaged-${T0}`))
    assert.deepEqual(store.read(), { kind: "ok", devices: [] })
    await store.add(dev(1))
    assert.deepEqual(ids((await open(root)).store), ["phone-1"])
  }))

test("the owner's repair: fix the file and reload", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", "garbage")
    const { store } = await open(root)
    assert.equal(store.status.kind, "broken")
    writeRaw(root, "devices.json", file(4, [dev(1)]))
    await store.reload()
    assert.deepEqual(store.status, { kind: "ok" })
    assert.deepEqual(ids(store), ["phone-1"])
  }))

test("changes: same installation replaces, certificate replaces, daily last-connected, removal; unknown fields kept", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", samples["devices.json"]!)
    const clock = new FakeClock(T0)
    const { folder } = folderFor(root, undefined, clock)
    const store = await DevicesStore.open(folder)
    await store.setCertificate("phone-1", { fingerprint: "new", serial: "02", notAfter: T0 + 5 })
    const after = readJsonFile(root, "devices.json") as any
    assert.equal(after.futureTop, "kept")
    assert.deepEqual(after.devices[0].futureDeviceField, { x: 1 })
    assert.equal(after.devices[0].certificate.futureCertField, 1)
    assert.equal(after.devices[0].certificate.fingerprint, "new")

    assert.deepEqual(await store.add(dev(2)), { replaced: null })
    assert.deepEqual(await store.add({ ...dev(3), appMark: "app-2" }), { replaced: "phone-2" })
    assert.deepEqual(ids(store), ["phone-1", "phone-3"])
    await assert.rejects(store.add({ ...dev(4), deviceId: "phone-1" }), /already used/)
    await assert.rejects(store.add({ ...dev(3), deviceId: "phone-9" }), /already used/, "one key, one device")

    const w = store.writes
    assert.equal(await store.connected("phone-3", T0), true)
    assert.equal(await store.connected("phone-3", T0 + 3_600_000), false)
    assert.equal(store.writes, w + 1, "not written again within a day")
    assert.equal(await store.connected("phone-3", T0 + 86_400_000), true)

    assert.equal(await store.remove("phone-1"), true)
    assert.equal(await store.remove("phone-1"), false)
    assert.deepEqual(ids(store), ["phone-3"])
  }))

test("stopped between any two steps of a devices write: old or new list, .prev good, no damage reported", () =>
  withRoot(async (root) => {
    const before = file(5, [dev(1)])
    const probe = new FaultyDisk()
    writeRaw(root, "devices.json", before)
    writeRaw(root, "devices.json.prev", file(4, []))
    const s = (await open(root)).store
    // Count the steps of one change.
    const { folder } = folderFor(root, probe, new FakeClock(T0))
    const ps = await DevicesStore.open(folder)
    probe.armed = true
    await ps.add(dev(2))
    const total = probe.step
    assert.ok(total >= 16, `two safe writes: ${total} steps`)
    void s
    const outcomes = new Set<string>()
    for (let k = 1; k <= total; k++) {
      fs.rmSync(root, { recursive: true })
      fs.mkdirSync(root, { mode: 0o700 })
      writeRaw(root, "devices.json", before)
      writeRaw(root, "devices.json.prev", file(4, []))
      const disk = new FaultyDisk()
      const st = await DevicesStore.open(folderFor(root, disk, new FakeClock(T0)).folder)
      disk.armed = true
      disk.stopAt = k
      await assert.rejects(st.add(dev(2)), (e) => e instanceof Stopped || e instanceof StorageError)
      // The next start.
      const { storage, notices } = await openAll(root, undefined, new FakeClock(T0))
      assert.deepEqual(damageNotices(notices), [], `step ${k}`)
      assert.equal(storage.devices.origin, "file", `step ${k}`)
      const list = storage.devices.list().map((d) => d.deviceId).join(",")
      assert.ok(list === "phone-1" || list === "phone-1,phone-2", `step ${k}: ${list}`)
      outcomes.add(list)
      assert.equal(listDir(root).filter((n) => n.includes(".tmp-")).length, 0, `step ${k}: leftovers`)
      // And the following write works.
      await storage.devices.add(dev(3))
    }
    assert.deepEqual([...outcomes].sort(), ["phone-1", "phone-1,phone-2"])
  }))

test("a long name or id (no limit in the contract) is not damage", () =>
  withRoot(async (root) => {
    writeRaw(root, "devices.json", file(1, [dev(1, { name: "N".repeat(500), deviceId: "d".repeat(300) })]))
    const { store, notices } = await open(root)
    assert.equal(store.origin, "file")
    assert.deepEqual(notices, [])
  }))

test("the same key let in again is the same device: its id and when it was last here stay, the rest is what it says now", () =>
  withRoot(async (root) => {
    const { store } = await open(root)
    await store.add(dev(1))
    await store.add(dev(2))
    await store.connected("phone-1", T0 + 7)
    const now = { ...dev(1), appMark: "app-new", name: "Phone, renamed", model: "Larder phone", pairedAt: T0 + 60_000, certificate: { fingerprint: digest("newer"), serial: "02", notAfter: T0 + 2e10 } }
    assert.deepEqual(await store.add(now), { replaced: null })
    assert.deepEqual(store.get("phone-1"), { ...now, lastConnectedAt: T0 + 7 })
    assert.deepEqual(ids(store).sort(), ["phone-1", "phone-2"])
    // It takes over the installation of another entry: that one had another key, which is lost.
    assert.deepEqual(await store.add({ ...now, appMark: "app-2" }), { replaced: "phone-2" })
    assert.deepEqual(ids(store), ["phone-1"])
  }))
