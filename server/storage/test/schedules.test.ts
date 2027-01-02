/** `schedules.json` and `sealed-line.json`: what waits for its moment or its place, once and never from a guess; and what ends with a device. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import { DAY } from "../src/clock.ts"
import { StorageError } from "../src/disk.ts"
import { noticeSays, serverNotice } from "../src/notices.ts"
import { ASKER_REMOVED_SAYS, SealedLineStore, type WaitingStart } from "../src/stores/sealed-line.ts"
import { SETTER_REMOVED_SAYS, SchedulesStore, type KeptSchedule } from "../src/stores/schedules.ts"
import { FakeClock, FaultyDisk, folderFor, openAll, readJsonFile, withRoot, writeRaw } from "./helpers.ts"
import { samples, T0 } from "./samples.ts"

const schedule = (id: string, by: string, more: Record<string, unknown> = {}): KeptSchedule => {
  const s = structuredClone((samples["schedules.json"] as any).schedules[0])
  Object.assign(s.schedule, { id, setBy: { deviceId: by, deviceName: by } }, more)
  s.agreed = []
  return s
}
const waiting = (id: string, startedBy: unknown = { kind: "session", sessionId: "s-1" }): WaitingStart => {
  const w = structuredClone((samples["sealed-line.json"] as any).waiting[0])
  Object.assign(w.waiting, { waitId: id, startedBy })
  return w
}
const schedules = (root: string, clock = new FakeClock(T0), disk?: FaultyDisk) => {
  const { folder, notices } = folderFor(root, disk, clock)
  return SchedulesStore.open(folder).then((s) => ({ s, notices }))
}
const line = (root: string, clock = new FakeClock(T0), disk?: FaultyDisk) => {
  const { folder, notices } = folderFor(root, disk, clock)
  return SealedLineStore.open(folder).then((s) => ({ s, notices }))
}

test("NS-15: a removed device's schedules stop, with the contract's words and no next moment; the yeses it gave are void, also for another's", () =>
  withRoot(async (root) => {
    const { s } = await schedules(root)
    const less = { network: "maker_only", clean: "no" }
    const what = { kind: "start", folder: "/p", agent: "claude_code", caution: "asks", firstMessage: { text: "t", attachments: [] }, sealed: { network: "less", readFolders: [], less } }
    await s.update((d) => {
      d.schedules.push(schedule("mine", "phone-1", { what }), schedule("theirs", "work-laptop"), schedule("over", "phone-1", { state: { kind: "ended", at: T0, why: "done", says: "It went." } }))
      for (const x of d.schedules) x.facts = ["It starts an isolated session."]
      d.schedules.push({ ...schedule("whole", "work-laptop"), agreed: [{ kind: "sealed_start", deviceId: "work-laptop", at: T0 }], facts: ["It starts another."] })
      d.schedules[0]!.agreed.push({ kind: "sealed_start", deviceId: "phone-1", at: T0 } as never)
      d.schedules[1]!.agreed.push({ kind: "sealed_start", deviceId: "phone-1", at: T0 } as never, { kind: "sealed_start", deviceId: "work-laptop", at: T0 } as never)
    })
    assert.deepEqual(await s.store.committer.removeDevice("phone-1", T0 + 9), ["mine"])
    const sample = JSON.parse(fs.readFileSync(new URL("../../../contract/fixtures/schedules_changed.json", import.meta.url), "utf8"))
    const said = sample.schedules.map((x: any) => x.state).find((x: any) => x.why === "setter_removed")
    assert.equal(SETTER_REMOVED_SAYS, said.says)
    for (const x of [s, (await schedules(root)).s]) {
      const mine = x.get("mine")!
      assert.deepEqual(mine.schedule.state, { ...said, at: T0 + 9 })
      assert.equal(mine.schedule.nextAt, undefined)
      assert.notEqual(mine.schedule.revision, "sr-1")
      assert.deepEqual(mine.agreed, [])
      assert.deepEqual((mine.schedule.what as any).sealed.less, less, "TS-52: what was taken away stays taken away")
      assert.deepEqual(mine.schedule.setBy.deviceId, "phone-1", "it still says who set it")
      assert.equal((x.get("theirs")!.schedule.state as any).kind, "waiting")
      assert.deepEqual(x.get("theirs")!.agreed.map((a) => a.deviceId), ["work-laptop"])
      assert.equal((x.get("over")!.schedule.state as any).kind, "ended")
      assert.deepEqual([mine.facts, x.get("theirs")!.facts], [undefined, undefined], "what a void yes was for isn't agreed any more")
      assert.deepEqual(x.get("whole")!.facts, ["It starts another."])
    }
  }))

test("a word this version doesn't know for the image of a start isn't damage in a file: the schedules stay, and the word with them", () =>
  withRoot(async (root) => {
    const what = { kind: "start", folder: "/p", agent: "claude_code", caution: "asks", firstMessage: { text: "t", attachments: [] }, sealed: { network: "internet_only", readFolders: [], image: "enormous" } }
    writeRaw(root, "schedules.json", { format: 1, schedules: [schedule("later", "phone-1", { what })], lastTickAt: T0 })
    const { s, notices } = await schedules(root)
    assert.deepEqual(notices, [])
    assert.deepEqual(s.get("later")!.schedule.what, what)
  }))

test("NS-15: the disk full while a device is removed → its schedules are stopped for whoever reads, and nothing starts again by itself", () =>
  withRoot(async (root) => {
    writeRaw(root, "schedules.json", samples["schedules.json"]!)
    const disk = new FaultyDisk()
    const { s } = await schedules(root, new FakeClock(T0), disk)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.store.committer.removeDevice("phone-1", T0), StorageError)
    assert.equal((s.get("sch-1")!.schedule.state as any).why, "setter_removed")
    disk.fail = null
    await s.update((d) => (d.lastTickAt = T0 + 1))
    assert.equal((readJsonFile(root, "schedules.json") as any).schedules[0].schedule.state.why, "setter_removed")
  }))

test("a run is on disk before it may act: a write that fails leaves the schedule as it was", () =>
  withRoot(async (root) => {
    writeRaw(root, "schedules.json", samples["schedules.json"]!)
    const disk = new FaultyDisk()
    const { s } = await schedules(root, new FakeClock(T0), disk)
    disk.fail = (op) => (op === "rename" ? "EIO" : undefined)
    await assert.rejects(s.update((d) => (d.schedules[0]!.schedule.nextAt = T0 + DAY)), StorageError)
    assert.equal(s.get("sch-1")!.schedule.nextAt, T0 + 3_600_000)
  }))

test("schedules: an ended one goes after 14 days; a list that begins now has missed nothing", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const { s } = await schedules(root, clock)
    assert.equal(s.store.get().lastTickAt, T0)
    await s.update((d) => d.schedules.push(schedule("over", "phone-1", { state: { kind: "ended", at: T0, why: "done", says: "It went." } }), schedule("on", "phone-1"), schedule("stopped", "phone-1", { state: { kind: "stopped", why: "failures", at: T0, says: "x" } })))
    clock.advance(14 * DAY - 1)
    assert.equal((await schedules(root, clock)).s.list().length, 3)
    clock.advance(1)
    assert.deepEqual((await schedules(root, clock)).s.list().map((x) => x.schedule.id), ["on", "stopped"])
  }))

for (const [what, content, lost, words] of [
  ["two that can't be read", { format: 1, schedules: [{}, {}], lastTickAt: T0 }, 2, / 2 were lost\./],
  ["one that can't be read", { format: 1, schedules: [{}], lastTickAt: T0 }, 1, / 1 was lost\./],
  ["cut in the middle", '{"format":1,"schedules":[{', 0, /can't be told/],
] as const) {
  test(`schedules damaged (${what}): nothing runs, and how many were lost is said once, to every device`, () =>
    withRoot(async (root) => {
      writeRaw(root, "schedules.json", content)
      const { s, notices } = await schedules(root)
      assert.deepEqual(s.list(), [])
      assert.equal(s.takeLost(), lost)
      assert.equal(s.takeLost(), undefined)
      const told = notices.find((n) => n.kind === "list_lost")!
      assert.equal(serverNotice(told, T0)?.kind, "set_aside")
      assert.match(noticeSays(told), words)
    }))
}

test("TS-111: starting is on disk before anything is made; after a stop the order is the same, one that is there isn't begun again, the other goes on under its id", () =>
  withRoot(async (root) => {
    const { s } = await line(root)
    for (const id of ["w-1", "w-2", "w-3", "w-4", "w-5"]) assert.equal(await s.join(waiting(id), 20), true)
    assert.equal(await s.starting("w-1", "s-new-1", T0), true)
    assert.equal(await s.starting("w-2", "s-new-2", T0), true)
    assert.equal(await s.starting("w-2", "s-other", T0), false, "not twice")
    // The server is killed here: only the file is left. The first one's session was made, the second one's not.
    const after = (await line(root)).s
    assert.deepEqual(await after.existing(["s-new-1", "s-unrelated"]), [{ waitId: "w-2", sessionId: "s-new-2" }])
    assert.deepEqual(after.list().map((w) => w.waiting.waitId), ["w-2", "w-3", "w-4", "w-5"])
    assert.equal(after.length(), 4)
    assert.deepEqual((await line(root)).s.list().map((w) => [w.waiting.waitId, w.sessionId]), [["w-2", "s-new-2"], ["w-3", undefined], ["w-4", undefined], ["w-5", undefined]])
  }))

test("TS-111: when `starting` can't be written nothing may be made", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const { s } = await line(root, new FakeClock(T0), disk)
    await s.join(waiting("w-1"), 20)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.starting("w-1", "s-new", T0), StorageError)
    assert.equal((s.list()[0]!.waiting.state as any).kind, "waiting")
  }))

test("the line: its places are counted when a turn comes; one that couldn't start takes none and is listed for a day", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const { s } = await line(root, clock)
    assert.deepEqual(await Promise.all([s.join(waiting("w-1"), 2), s.join(waiting("w-2"), 2), s.join(waiting("w-3"), 2)]), [true, true, false])
    assert.equal(await s.couldNotStart("w-1", "folder_gone", "The folder isn't there any more.", T0), true)
    assert.equal(await s.starting("w-1", "s-x", T0), false)
    assert.equal(s.length(), 1)
    assert.equal(await s.join(waiting("w-4"), 2), true)
    assert.equal(await s.remove("w-2"), true)
    assert.equal(await s.remove("w-2"), false)
    clock.advance(DAY - 1)
    assert.deepEqual((await line(root, clock)).s.list().map((w) => w.waiting.waitId), ["w-1", "w-4"])
    clock.advance(1)
    assert.deepEqual((await line(root, clock)).s.list().map((w) => w.waiting.waitId), ["w-4"])
  }))

test("the line damaged: empty, nothing started from a guess, how many were lost told", () =>
  withRoot(async (root) => {
    writeRaw(root, "sealed-line.json", { format: 1, waiting: [{}, {}, {}] })
    const { s, notices } = await line(root)
    assert.deepEqual(s.list(), [])
    assert.ok(notices.some((n) => n.kind === "list_lost" && n.lost === 3))
  }))

test("TS-6: a removed device's waiting starts don't begin; another's, and one that is starting, go on", () =>
  withRoot(async (root) => {
    const { s } = await line(root)
    const by = (deviceId: string) => ({ kind: "device", deviceId, deviceName: deviceId })
    for (const w of [waiting("w-1", by("phone-1")), waiting("w-2", by("work-laptop")), waiting("w-3", by("phone-1")), waiting("w-4", { kind: "schedule", scheduleId: "sch-1" })]) await s.join(w, 20)
    await s.starting("w-3", "s-new", T0)
    assert.deepEqual(await s.store.committer.removeDevice("phone-1", T0 + 1), ["w-1"])
    assert.deepEqual(await s.schedulesStopped(["sch-1"], T0 + 1), ["w-4"])
    const state = { kind: "could_not_start", why: "asker_gone", says: ASKER_REMOVED_SAYS, at: T0 + 1 }
    assert.deepEqual((await line(root)).s.list().map((w) => w.waiting.state), [state, { kind: "waiting" }, { kind: "starting", since: T0, sessionId: "s-new" }, state])
  }))

test("TS-154, PROTOCOL §11.20: what a waiting start waits for is on disk; for the internet it has no place; one that is starting isn't changed; a device's request comes back whole", () =>
  withRoot(async (root) => {
    const base = (samples["sealed-line.json"] as any).waiting[0]
    const { storage: s } = await openAll(root)
    const request = { type: "session.start", deviceId: "phone-1", fields: { folder: "/w", say: { text: "hello" } } }
    await s.sealedLine.join({ ...base, waiting: { ...base.waiting, waitId: "w-1", place: 1 }, request }, 20)
    const state = async () => { const w = (await openAll(root)).storage.sealedLine.list()[0]!; return [w.waiting.state, w.waiting.place] }
    await s.sealedLine.waitsFor("w-1", "memory")
    assert.deepEqual(await state(), [{ kind: "waiting", for: "memory" }, 1])
    await s.sealedLine.waitsFor("w-1", "internet")
    assert.deepEqual(await state(), [{ kind: "waiting", for: "internet" }, undefined])
    assert.deepEqual((await openAll(root)).storage.sealedLine.list()[0]!.request, request)
    await s.sealedLine.starting("w-1", "s-9", T0)
    await s.sealedLine.waitsFor("w-1", "room")
    assert.equal((s.sealedLine.list()[0]!.waiting.state as any).kind, "starting")
    await s.sealedLine.waitsFor("nobody", "room")
  }))
