/** `remembered.json`: an answer given once is known again, for as long as an app may ask, and what must not be on disk never is. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { RememberedStore, TAKEN_TYPE } from "../src/stores/remembered.ts"
import { DAY } from "../src/clock.ts"
import { FaultyDisk, FakeClock, withRoot, folderFor, readJsonFile } from "./helpers.ts"
import { T0 } from "./samples.ts"

test("remembered: a repeat is recognised across a restart; different fields are told apart; eight days", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const r = await RememberedStore.open(folderFor(root, undefined, clock).folder)
    const h = "a".repeat(64)
    const others = "b".repeat(64)
    assert.deepEqual(r.lookup("phone-1", "r-1", "settings.change", h), { kind: "new" })
    assert.equal(await r.remember({ deviceId: "phone-1", requestId: "r-1", type: "settings.change", requestSha256: h, ok: { done: true, already: false } }), "remembered")

    clock.advance(8 * DAY - 1)
    const r2 = await RememberedStore.open(folderFor(root, undefined, clock).folder)
    const l = r2.lookup("phone-1", "r-1", "settings.change", h)
    assert.equal(l.kind, "repeat")
    assert.deepEqual(l.kind === "repeat" && l.answer.ok, { done: true, already: false })
    assert.equal(r2.lookup("phone-1", "r-1", "settings.change", others).kind, "different")
    assert.equal(r2.lookup("work-laptop", "r-1", "settings.change", h).kind, "new", "per device")
    await assert.rejects(r2.remember({ deviceId: "phone-1", requestId: "r-1", type: "settings.change", requestSha256: "0".repeat(64), ok: {} }), /other fields/)

    clock.advance(1)
    assert.equal(r2.lookup("phone-1", "r-1", "settings.change", h).kind, "new", "eight days old")
    await r2.remember({ deviceId: "phone-1", requestId: "r-2", type: "x", requestSha256: h, refused: { cause: "forbidden", says: "no", retry: "no" } })
    const onDisk = (readJsonFile(root, "remembered.json") as any).answers
    assert.deepEqual(onDisk.map((a: any) => a.requestId), ["r-2"], "old entries dropped on write")
  }))

test("remembered: only outcomes — busy and server_broke are not remembered", () =>
  withRoot(async (root) => {
    const r = await RememberedStore.open(folderFor(root, undefined, new FakeClock(T0)).folder)
    for (const cause of ["busy", "server_broke"] as const) {
      assert.equal(await r.remember({ deviceId: "phone-1", requestId: `r-${cause}`, type: "t", requestSha256: "a".repeat(64), refused: { cause, says: "", retry: "now" } }), "not_an_outcome")
      assert.equal(r.lookup("phone-1", `r-${cause}`, "t", "a".repeat(64)).kind, "new")
    }
    assert.ok(!fs.existsSync(path.join(root, "remembered.json")))
    await assert.rejects(r.remember({ deviceId: "phone-1", requestId: "r", type: "t", requestSha256: "a".repeat(64) }), /exactly one/)
  }))

test("remembered: an answer the disk refuses is recognised while the server runs, said to be only in memory, and written with the next one", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const r = await RememberedStore.open(folderFor(root, disk, new FakeClock(T0)).folder)
    const a = { deviceId: "phone-1", requestId: "r-1", type: "t", requestSha256: "a".repeat(64), ok: { x: 1 } }

    // While the write is under way: not yet.
    let release!: () => void
    const held = new Promise<void>((res) => (release = res))
    disk.hold = (op) => (op === "rename" ? held : undefined)
    const p = r.remember(a)
    await new Promise((res) => setTimeout(res, 10))
    assert.equal(r.lookup("phone-1", "r-1", "t", a.requestSha256).kind, "new")
    disk.hold = null
    release()
    await p
    assert.equal(r.lookup("phone-1", "r-1", "t", a.requestSha256).kind, "repeat")

    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    assert.equal(await r.remember({ ...a, requestId: "r-2" }), "in_memory")
    assert.equal(r.lookup("phone-1", "r-2", "t", a.requestSha256).kind, "repeat", "not done twice")
    const after = async () => RememberedStore.open(folderFor(root, undefined, new FakeClock(T0)).folder)
    assert.equal((await after()).lookup("phone-1", "r-2", "t", a.requestSha256).kind, "new")
    disk.fail = null
    assert.equal(await r.remember({ ...a, requestId: "r-3" }), "remembered")
    const again = await after()
    for (const id of ["r-1", "r-2", "r-3"]) assert.equal(again.lookup("phone-1", id, "t", a.requestSha256).kind, "repeat", id)
  }))

test("remembered: message ids taken, per device, eight days, on disk, never confused with request ids", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const r = await RememberedStore.open(folderFor(root, undefined, clock).folder)
    const result = { delivered: "kept", sessionId: "s-1", missing: [] }
    await r.rememberMessage("phone-1", "m-1", result)
    await r.rememberMessage("phone-1", "m-1", { delivered: "typed", sessionId: "s-1", missing: [] })
    const r2 = await RememberedStore.open(folderFor(root, undefined, clock).folder)
    assert.deepEqual(r2.messageTaken("phone-1", "m-1"), result, "the first result")
    assert.equal(r2.messageTaken("work-laptop", "m-1"), undefined)
    assert.equal(r2.lookup("phone-1", "m-1", "message.send", "a".repeat(64)).kind, "new", "a request id equal to a message id is a new request")
    await assert.rejects(r2.remember({ deviceId: "phone-1", requestId: "x", type: TAKEN_TYPE, requestSha256: "a".repeat(64), ok: 1 }))
    clock.advance(8 * DAY)
    assert.equal(r2.messageTaken("phone-1", "m-1"), undefined)
    await r2.forgetDevice("phone-1")
    assert.deepEqual((readJsonFile(root, "remembered.json") as any).answers, [])
  }))

test("remembered: what must not be on disk is recognised and never written, and a page is forgotten when it is told", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0)
    const r = await RememberedStore.open(folderFor(root, undefined, clock).folder)
    const h = "a".repeat(64)
    assert.equal(await r.remember({ deviceId: "phone-1", requestId: "r-1", type: "t", requestSha256: h, ok: { pass: "pass-marked" }, onlyInMemory: true }), "in_memory")
    assert.equal(r.lookup("phone-1", "r-1", "t", h).kind, "repeat")
    assert.equal(r.lookup("phone-1", "r-1", "t", "b".repeat(64)).kind, "different")
    await r.remember({ deviceId: "phone-1", requestId: "r-2", type: "t", requestSha256: h, ok: {} })
    assert.equal(await r.remember({ deviceId: "phone-1", requestId: "r-1", type: "t", requestSha256: h, ok: { pass: "pass-marked" } }), "in_memory", "the first word on it stays")
    assert.ok(!fs.readFileSync(path.join(root, "remembered.json"), "utf8").includes("pass-marked"), "nor with the next write")
    await r.forget("phone-1", "r-1")
    await r.forget("phone-1", "r-2")
    for (const id of ["r-1", "r-2"]) assert.equal(r.lookup("phone-1", id, "t", h).kind, "new")
    await r.remember({ deviceId: "phone-1", requestId: "r-4", type: "t", requestSha256: h, ok: {}, onlyInMemory: true })
    clock.advance(8 * DAY)
    assert.equal(r.lookup("phone-1", "r-4", "t", h).kind, "new")
  }))

test("remembered: an answer written while the clock ran ahead is recognised, and still ends", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(T0 + 400 * DAY)
    const open = () => RememberedStore.open(folderFor(root, undefined, clock).folder)
    await (await open()).remember({ deviceId: "phone-1", requestId: "r-1", type: "t", requestSha256: "a".repeat(64), ok: {} })
    clock.t = T0
    const r = await open()
    assert.equal(r.lookup("phone-1", "r-1", "t", "a".repeat(64)).kind, "repeat")
    clock.advance(8 * DAY)
    assert.equal(r.lookup("phone-1", "r-1", "t", "a".repeat(64)).kind, "new")
  }))
