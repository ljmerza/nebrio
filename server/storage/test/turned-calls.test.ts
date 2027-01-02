/** `turned-calls.json`: a call is on disk before its ticket is told, a ticket starts once and for one go-between, and what is kept how long. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { DAY, MINUTE } from "../src/clock.ts"
import { StorageError } from "../src/disk.ts"
import { TICKET_UNUSED_FOR, TURNED_MOST } from "../src/limits.ts"
import { TurnedCallsStore, type NewTurnedCall } from "../src/stores/turned-calls.ts"
import { FakeClock, FaultyDisk, folderFor, modeOf, readJsonFile, withRoot, writeRaw } from "./helpers.ts"
import { T0 } from "./samples.ts"

const call = (n: number | string, more: Partial<NewTurnedCall> = {}): NewTurnedCall => ({ ticket: `ticket-${n}`, toolUseId: `tu-${n}`, askedIn: "s-1", askedAs: "Print the alto parts", task: "Print every part once.", ...more })
const open = (root: string, clock: FakeClock, disk?: FaultyDisk): Promise<TurnedCallsStore> => TurnedCallsStore.open(folderFor(root, disk, clock).folder)
const onDisk = (root: string): any => readJsonFile(root, "turned-calls.json")

test("TS-128: a call is on disk, private, before its ticket may be told; the disk refuses → there is no ticket", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const s = await open(root, clock, disk)
    const made = await s.make(call(1, { helperType: "general-purpose", model: "opus" }))
    assert.deepEqual(made, { kind: "made", call: { ...call(1), helperType: "general-purpose", model: "opus", madeAt: T0, sentBack: { inARow: 0, inAll: 0 } } })
    assert.deepEqual(onDisk(root).calls, [(made as any).call])
    assert.equal(modeOf(root, "turned-calls.json"), 0o600)
    disk.fail = (op) => (op === "rename" ? "EIO" : undefined)
    await assert.rejects(s.make(call(2)), StorageError)
    assert.equal(s.get("ticket-2"), undefined)
  }))

test("the same call asked twice, at once too, has the same ticket; the same id in another session is another call; a ticket is never given twice", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    const [a, b] = await Promise.all([s.make(call(1)), s.make(call(1, { ticket: "ticket-other" }))])
    assert.equal(a.kind, "made")
    assert.equal(b.kind, "there")
    assert.equal((b as any).call.ticket, "ticket-1")
    assert.equal((await s.make(call(1, { ticket: "ticket-3", askedIn: "s-9" }))).kind, "made")
    await assert.rejects(s.make(call(4, { ticket: "ticket-1" })), /taken/)
    assert.deepEqual(onDisk(root).calls.map((c: any) => c.ticket), ["ticket-1", "ticket-3"])
  }))

test("TS-128: a ticket is bound to the first go-between and starts once, twice at once and after a restart too; for anybody else it is not theirs", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.make(call(1))
    assert.equal(await s.use("ticket-1", "s-1", "h-1"), "not_yours", "nobody is bound yet")
    assert.equal(await s.bind("ticket-1", "s-2", "h-1"), false, "of another session")
    assert.equal(s.get("ticket-1")!.goBetween, undefined, "and it takes no place by trying")
    assert.deepEqual(await Promise.all([s.bind("ticket-1", "s-1", "h-1"), s.bind("ticket-1", "s-1", "h-2")]), [true, false])
    assert.equal(await s.bind("ticket-1", "s-1", "h-1"), true)
    assert.equal(await s.bind("ticket-9", "s-1", "h-1"), false)
    assert.equal(await s.use("ticket-1", "s-1", "h-2"), "not_yours")
    assert.equal(await s.bind("ticket-1", "s-2", "h-1"), false)
    assert.equal(await s.use("ticket-1", "s-2", "h-1"), "not_yours")
    assert.equal(s.get("ticket-1")!.usedAt, undefined)
    clock.advance(MINUTE)
    assert.deepEqual(await Promise.all([s.use("ticket-1", "s-1", "h-1"), s.use("ticket-1", "s-1", "h-1")]), ["start", "follow"])
    assert.equal(onDisk(root).calls[0].usedAt, T0 + MINUTE)
    const next = await open(root, clock)
    assert.equal(await next.use("ticket-1", "s-1", "h-1"), "follow")
    assert.equal(await next.use("ticket-1", "s-1", "h-2"), "not_yours")
  }))

test("TS-128: the disk refuses the use of a ticket → nothing may be started", () =>
  withRoot(async (root, clock) => {
    const disk = new FaultyDisk()
    const s = await open(root, clock, disk)
    await s.make(call(1))
    await s.bind("ticket-1", "s-1", "h-1")
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.use("ticket-1", "s-1", "h-1"), StorageError)
    disk.fail = null
    assert.equal(await s.use("ticket-1", "s-1", "h-1"), "start")
  }))

test("TS-128: unused for 15 minutes, bound or not, a ticket lapses; the same call then gets a new one", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.make(call(1))
    await s.bind("ticket-1", "s-1", "h-1")
    clock.advance(15 * MINUTE - 1)
    assert.ok(s.get("ticket-1"))
    clock.advance(1)
    assert.equal(TICKET_UNUSED_FOR, 15 * MINUTE)
    assert.equal(s.get("ticket-1"), undefined)
    assert.equal(await s.use("ticket-1", "s-1", "h-1"), "lapsed")
    assert.equal(await s.bind("ticket-1", "s-1", "h-1"), false)
    assert.equal(await s.change("ticket-1", () => {}), false)
    assert.equal((await s.make(call(1, { ticket: "ticket-new" }))).kind, "made")
    assert.deepEqual(onDisk(root).calls.map((c: any) => c.ticket), ["ticket-new"])
  }))

test("a used one stays while its session runs, however long, and 7 days after the record of its end where the end itself isn't noted", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    for (const n of [1, 2]) {
      await s.make(call(n))
      await s.bind(`ticket-${n}`, "s-1", `h-${n}`)
      await s.use(`ticket-${n}`, "s-1", `h-${n}`)
    }
    // A question to the person, and one still at work, are no end.
    await s.change("ticket-1", (c) => (c.record = { outcome: "asks", says: "x", at: T0 }))
    await s.change("ticket-2", (c) => (c.record = { outcome: "still_runs", says: "x", at: T0 }))
    clock.advance(9 * DAY)
    assert.deepEqual(s.list().map((c) => c.ticket), ["ticket-1", "ticket-2"])
    assert.equal(await s.change("ticket-1", (c) => (c.record = { outcome: "finished", says: "x", at: clock.now() })), true)
    clock.advance(7 * DAY - 1)
    assert.equal(s.get("ticket-1")?.record?.outcome, "finished")
    clock.advance(1)
    assert.deepEqual(s.list().map((c) => c.ticket), ["ticket-2"])
    assert.deepEqual((await open(root, clock)).list().map((c) => c.ticket), ["ticket-2"])
  }))

test("a used one goes 7 days after its session's end where that is known, whenever its record was made and whatever it says", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    for (const n of ["asks", "early", "late", "none"]) {
      await s.make(call(n))
      await s.bind(`ticket-${n}`, "s-1", "h-1")
      await s.use(`ticket-${n}`, "s-1", "h-1")
    }
    const end = T0 + 2 * DAY
    await s.change("ticket-late", (c) => ((c.endedAt = end), (c.record = { outcome: "finished", says: "x", at: end + DAY })))
    await s.change("ticket-early", (c) => ((c.endedAt = end), (c.record = { outcome: "finished", says: "x", at: T0 })))
    await s.change("ticket-asks", (c) => ((c.endedAt = end), (c.record = { outcome: "asks", says: "x", at: T0 })))
    await s.change("ticket-none", (c) => (c.endedAt = end))
    clock.advance(9 * DAY - 1)
    assert.equal(s.list().length, 4)
    assert.equal((await open(root, clock)).list().length, 4)
    clock.advance(1)
    assert.deepEqual(s.list(), [])
    assert.deepEqual((await open(root, clock)).list(), [])
  }))

test("at most 500: then no helper is turned, and none that is there goes for it; what is over makes room", () =>
  withRoot(async (root, clock) => {
    assert.equal(TURNED_MOST, 500)
    writeRaw(root, "turned-calls.json", { format: 1, calls: Array.from({ length: 499 }, (_, i) => ({ ...call(i), madeAt: T0 + (i === 0 ? 0 : MINUTE), sentBack: { inARow: 0, inAll: 0 } })), outside: [] })
    const s = await open(root, clock)
    assert.deepEqual((await Promise.all([s.make(call("a")), s.make(call("b"))])).map((r) => r.kind), ["made", "full"])
    assert.equal((await s.make(call(7))).kind, "there", "one that is there is answered all the same")
    assert.equal(s.list().length, 500)
    clock.advance(15 * MINUTE)
    assert.equal((await s.make(call("b"))).kind, "made", "the first and the one made with it have lapsed")
    assert.equal(s.list().length, 499)
  }))

test("TS-136: a helper let out is known by id or name in its own session, and only as long as that session is there", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.letOut({ askedIn: "s-1", helper: "h-1", name: "docker-helper", at: T0 })
    await s.letOut({ askedIn: "s-1", helper: "h-1", name: "docker-helper", at: T0 + 1 })
    await s.letOut({ askedIn: "s-2", helper: "h-2", at: T0 })
    assert.equal(onDisk(root).outside.length, 2, "once each")
    clock.advance(30 * DAY)
    for (const x of [s, await open(root, clock)]) {
      assert.deepEqual([x.wasLetOut("s-1", "h-1"), x.wasLetOut("s-1", "docker-helper"), x.wasLetOut("s-2", "h-2")], [true, true, true])
      assert.deepEqual([x.wasLetOut("s-2", "h-1"), x.wasLetOut("s-1", "h-9")], [false, false])
    }
    await s.sessionsAre(["s-2"])
    assert.deepEqual(onDisk(root).outside.map((o: any) => o.askedIn), ["s-2"])
  }))

test("damaged → no old ticket is good, and nobody is known to have been let out", () =>
  withRoot(async (root, clock) => {
    const s = await open(root, clock)
    await s.make(call(1))
    await s.bind("ticket-1", "s-1", "h-1")
    writeRaw(root, "turned-calls.json", "{ cut")
    const d = await open(root, clock)
    assert.equal(d.store.lost, true)
    assert.equal(await d.use("ticket-1", "s-1", "h-1"), "lapsed")
    assert.equal(d.wasLetOut("s-1", "h-1"), false)
  }))
