/** `awaited.json`: announced work is on disk before its id is told, words are written seldom and lost never while the server runs, and what is kept how long. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { DAY, SECOND } from "../src/clock.ts"
import { StorageError } from "../src/disk.ts"
import { ANNOUNCED_ENDED_MOST, ANNOUNCED_MOST, COUNT_WORDS_MOST } from "../src/limits.ts"
import { AwaitedStore } from "../src/stores/awaited.ts"
import { FakeClock, FaultyDisk, folderFor, modeOf, openAll, readJsonFile, withRoot, writeRaw } from "./helpers.ts"
import { T0 } from "./samples.ts"

const text = (t: string) => ({ text: t, cut: false, covered: false, cleaned: false })
const work = (n: number | string, sessionId = "s-1") => ({ workId: `work-${n}`, sessionId, name: text(`Part ${n}`), process: { pid: 100, began: "b-1" } })
const open = (root: string, clock: FakeClock, disk?: FaultyDisk): Promise<AwaitedStore> => AwaitedStore.open(folderFor(root, disk, clock).folder)
const onDisk = (root: string): any => readJsonFile(root, "awaited.json")
const get = (s: AwaitedStore, id: string) => s.announced().find((w) => w.workId === id)

test("a piece is on disk, private, before its id may be told; the disk refuses → there is no piece; an id is never given twice", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const s = await open(root, clock, disk)
    assert.equal(await s.begin(work(1)), true)
    assert.deepEqual(onDisk(root).announced, [{ ...work(1), beganAt: T0, saidAt: T0 }])
    assert.equal(modeOf(root, "awaited.json"), 0o600)
    await assert.rejects(s.begin(work(1, "s-2")), /taken/)
    disk.fail = (op) => (op === "rename" ? "EIO" : undefined)
    await assert.rejects(s.begin(work(2)), StorageError)
    assert.equal(get(s, "work-2"), undefined)
  }))

test("TS-140: words hold at once and make a write at most every ten seconds; the last goes with the next look, the next change or the server's stop", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.begin(work(1))
    await s.begin(work(2))
    const writes = () => s.store.committer.writes
    const before = writes()
    for (let i = 0; i < 100; i++) {
      clock.advance(SECOND / 10)
      assert.equal(s.say("work-1", "s-1", { last: text(`page ${i}`), progress: { done: i, of: 100 } }), "taken")
      assert.equal(get(s, "work-1")!.last!.text, `page ${i}`)
      await s.store.idle()
    }
    assert.equal(writes() - before, 1)
    assert.equal(onDisk(root).announced[0].last.text, "page 0")
    await s.flush()
    assert.equal(writes() - before, 1, "not yet")
    clock.advance(SECOND / 10)
    await s.flush()
    assert.equal(writes() - before, 2)
    assert.deepEqual(onDisk(root).announced[0].progress, { done: 99, of: 100 })
    await s.flush()
    assert.equal(writes() - before, 2, "nothing waits")

    clock.advance(1)
    s.say("work-1", "s-1", { last: text("almost") })
    assert.deepEqual(get(s, "work-1")!.progress, { done: 99, of: 100 }, "what it leaves out stays")
    await s.begin(work(3))
    assert.deepEqual([onDisk(root).announced[0].last.text, onDisk(root).announced[0].saidAt], ["almost", clock.now()])
    s.say("work-2", "s-1", {})
    await s.idle()
    assert.equal(onDisk(root).announced[1].saidAt, clock.now(), "only a sign is one, too")
  }))

test("a word the disk refuses holds while the server runs and is written with the next change; the server's own stop writes what waits", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const { storage } = await openAll(root, disk, clock)
    const s = storage.awaited
    await s.begin(work(1))
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    assert.equal(s.say("work-1", "s-1", { last: text("page 1") }), "taken")
    await s.store.idle()
    assert.equal(get(s, "work-1")!.last!.text, "page 1")
    disk.fail = null
    clock.advance(1)
    s.say("work-1", "s-1", { last: text("page 2") })
    assert.equal(onDisk(root).announced[0].last, undefined)
    await storage.idle()
    assert.equal(onDisk(root).announced[0].last.text, "page 2")
  }))

test("TS-139: a piece of another session's is as one that never was, for a word and for an end", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.begin(work(1))
    const was = onDisk(root)
    for (const id of ["work-1", "work-9"]) {
      assert.equal(s.say(id, "s-2", { last: text("mine") }), "not_found")
      assert.equal(await s.end(id, "s-2", "succeeded"), "not_found")
    }
    await s.idle()
    assert.deepEqual(onDisk(root), was)
  }))

test("an end is on disk with the last word; a second end or a later word changes nothing; one nobody saw end has no word for it", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const s = await open(root, clock, disk)
    await s.begin(work(1))
    await s.begin(work(2))
    s.say("work-1", "s-1", { progress: { done: 1, of: 2 } })
    clock.advance(5)
    assert.equal(await s.end("work-1", "s-1", "failed", text("no paper")), "taken")
    const ended = { ...work(1), beganAt: T0, saidAt: T0 + 5, progress: { done: 1, of: 2 }, last: text("no paper"), ended: { how: "failed", at: T0 + 5 } }
    assert.deepEqual(onDisk(root).announced[0], ended)
    clock.advance(5)
    assert.equal(await s.end("work-1", "s-1", "succeeded"), "over")
    assert.equal(s.say("work-1", "s-1", { last: text("wait") }), "over")
    // A word that comes while the end is being written.
    let written!: () => void
    const under = new Promise<void>((begun) => {
      disk.hold = (op) => (op === "rename" ? (begun(), new Promise<void>((r) => (written = r))) : undefined)
    })
    const ending = s.end("work-2", "s-1", "ended_unknown")
    await under
    assert.equal(s.say("work-2", "s-1", { last: text("too late") }), "taken", "nobody was told of the end yet")
    disk.hold = null
    written()
    assert.equal(await ending, "taken")
    await s.idle()
    assert.deepEqual(onDisk(root).announced[0], ended)
    assert.deepEqual((await open(root, clock)).announced()[1], { ...work(2), beganAt: T0, saidAt: T0, ended: { how: "ended_unknown", at: T0 + 10 } })
    assert.deepEqual(get(s, "work-2"), onDisk(root).announced[1])
  }))

test("TS-140: fifty running of a session, then no more, at once too; another session's room isn't touched; an end makes room", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    const taken = await Promise.all(Array.from({ length: ANNOUNCED_MOST + 5 }, (_, i) => s.begin(work(i))))
    assert.equal(taken.filter(Boolean).length, 50)
    assert.equal(await s.begin(work("other", "s-2")), true)
    await s.end("work-0", "s-1", "succeeded")
    assert.equal(await s.begin(work("more")), true)
    assert.equal(await s.begin(work("too-many")), false)
  }))

test("ended work: the newest fifty of a session, for a day; what runs stays however old", () =>
  withRoot(async (root, clock) => {
    const at = (n: number, sessionId: string, more = {}) => ({ ...work(`${sessionId}-${n}`, sessionId), beganAt: T0, saidAt: T0, ...more })
    const ended = (n: number, sessionId: string) => at(n, sessionId, { ended: { how: "succeeded", at: T0 + n } })
    const many = Array.from({ length: ANNOUNCED_ENDED_MOST + 2 }, (_, n) => ended(n, "s-1"))
    writeRaw(root, "awaited.json", { format: 1, announced: [...many, ended(0, "s-2"), at(1, "s-2")], programs: [], said: [] })
    const s = await open(root, clock)
    assert.equal(s.announced().length, 52)
    assert.ok(!get(s, "work-s-1-1") && get(s, "work-s-1-2") && get(s, "work-s-2-0"))
    clock.advance(DAY - 1)
    assert.ok(get(s, "work-s-2-0"))
    clock.advance(1)
    assert.ok(!get(s, "work-s-2-0"), "gone for whoever reads, before anything is written")
    assert.equal(await s.end("work-s-2-0", "s-2", "failed"), "not_found")
    clock.advance(DAY)
    assert.deepEqual((await open(root, clock)).announced().map((w) => w.workId), ["work-s-2-1"])
  }))

test("an agent program keeps the place it was first seen in and goes with its process; the same number again is another one", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    const a = { pid: 5, began: "x" }
    const b = { pid: 6, began: "x" }
    await s.looked([{ sessionId: "s-1", process: a }, { sessionId: "s-1", process: b }], [])
    clock.advance(10 * SECOND)
    const n = s.store.committer.writes
    await s.looked([{ sessionId: "s-2", process: b }], [a])
    assert.equal(s.store.committer.writes, n, "a look that finds nothing new writes nothing")
    const next = await open(root, clock)
    assert.deepEqual([a, b].map((p) => next.program(p)), [a, b].map((process) => ({ sessionId: "s-1", process, firstSeenAt: T0 })))
    assert.equal(next.program({ pid: 5, began: "y" }), undefined)
    await next.looked([], [{ pid: 5, began: "y" }, b])
    assert.deepEqual(next.programs().map((p) => p.process), [b])
  }))

test("a conversation that goes on under a new id takes along what runs, and leaves what has ended", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    for (const w of [work(1), work(2), work(3, "s-2")]) await s.begin(w)
    await s.end("work-2", "s-1", "succeeded")
    await s.looked([{ sessionId: "s-1", process: { pid: 5, began: "x" } }], [])
    await s.moved("s-1", "s-9")
    assert.deepEqual(onDisk(root).announced.map((w: any) => w.sessionId), ["s-9", "s-1", "s-2"])
    assert.equal(s.programs()[0]!.sessionId, "s-9")
    assert.equal(s.say("work-1", "s-9", {}), "taken")
  }))

test("what the person said doesn't count holds for its like in one project and of one kind, until said otherwise, also when the device is gone", () =>
  withRoot(async (root, clock) => {
    writeRaw(root, "devices.json", { format: 1, devices: [], generation: 1 })
    const { storage } = await openAll(root, undefined, clock)
    const s = storage.awaited
    const word = { folder: "/p", kind: "command" as const, like: "npm run stall", deviceId: "phone-1" }
    assert.equal(s.counts("/p", "command", "npm run stall"), undefined)
    assert.equal(await s.sayCounts({ ...word, counts: false }), false)
    assert.equal(await s.sayCounts({ ...word, counts: false }), true, "said already")
    assert.equal(s.counts("/p", "command", "npm run stall"), false)
    for (const [f, k, l] of [["/q", "command", "npm run stall"], ["/p", "watch", "npm run stall"], ["/p", "command", "npm run build"]] as const) assert.equal(s.counts(f, k, l), undefined)
    const next = (await openAll(root, undefined, clock)).storage.awaited
    assert.equal(next.counts("/p", "command", "npm run stall"), false)
    assert.equal(await next.sayCounts({ ...word, deviceId: "phone-2", counts: true }), false)
    assert.equal(onDisk(root).said.length, 1)
    assert.deepEqual(onDisk(root).said[0], { ...word, deviceId: "phone-2", counts: true, at: T0, metAt: T0 })
  }))

test("two hundred such words, and the one not met for longest goes first", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    const word = (n: number) => ({ folder: "/p", kind: "command" as const, like: `run ${n}`, counts: false, deviceId: "phone-1" })
    for (let n = 0; n < COUNT_WORDS_MOST; n++) {
      clock.advance(1)
      await s.sayCounts(word(n))
    }
    clock.advance(1)
    await s.met("/p", "command", "run 0")
    await s.sayCounts(word(1000))
    assert.equal(onDisk(root).said.length, 200)
    assert.deepEqual([0, 1, 2, 1000].map((n) => s.counts("/p", "command", `run ${n}`)), [false, undefined, false, false])
  }))
