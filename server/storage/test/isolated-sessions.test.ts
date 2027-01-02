/** What an isolated session leaves behind (`sealed/`): what isn't known is read to the closed side. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import { StorageError } from "../src/disk.ts"
import { IsolatedSessionsStore, closedSide } from "../src/stores/isolated-sessions.ts"
import { FaultyDisk, exists, folderFor, modeOf, readJsonFile, withRoot, writeRaw } from "./helpers.ts"
import { T0 } from "./samples.ts"

const record = (more: Record<string, unknown> = {}): SealedFile =>
  ({
    format: 1,
    sessionId: "s-1",
    network: "less",
    writeFolder: "/w",
    readFolders: [],
    setAside: [],
    less: { network: "places", clean: "no", places: { lists: ["packages"], names: [] } },
    mayReach: ["pypi.org"],
    look: { kind: "nothing_found", at: T0 },
    protectedList: { kind: "read", lines: ["*.env"] },
    finish: { kind: "after", minutes: 5 },
    reached: { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: true, at: T0 },
    pushPlaceThen: { host: "code.example.org", path: "owner/choirbook" },
    signIn: "key_outside",
    providerId: "p-1",
    ...more,
  }) as SealedFile

test("a whole record says what it says", () => {
  const c = closedSide(record(), T0)
  assert.equal(c.mayStartAgain, true)
  assert.deepEqual(c.look, { kind: "nothing_found", at: T0 })
  assert.deepEqual(c.protectedList, { kind: "read", lines: ["*.env"] })
  assert.deepEqual(c.finish, { kind: "after", minutes: 5 })
  assert.deepEqual(c.mayReach, ["pypi.org"])
  assert.equal(c.reached.complete, true)
  assert.deepEqual(c.pushPlaceThen, { host: "code.example.org", path: "owner/choirbook" })
  assert.equal(closedSide(record({ network: "internet_only", less: undefined, mayReach: undefined, signIn: undefined, providerId: undefined }), T0).mayStartAgain, true)
})

for (const [what, more] of [
  ["what was taken away is missing", { less: undefined }],
  ["what was taken away can't be read", { less: "x" }],
  ["a reach this version doesn't know", { less: { network: "the_orchard", clean: "no" } }],
  ["a clean start this version doesn't know", { less: { network: "maker_only", clean: "spotless" } }],
  ["a choice this version doesn't know", { less: { network: "maker_only", clean: "no", quieter: true } }],
  ["taken away, and yet the whole internet", { network: "internet_only", less: 5 }],
  ["the names it may reach are missing", { mayReach: undefined }],
  ["the names it may reach can't be read", { mayReach: [""] }],
  ["whose key it was isn't known", { providerId: undefined }],
  ["a network this version doesn't know", { network: "everything" }],
] as const) {
  test(`never started again: ${what}`, () => assert.equal(closedSide(record(more), T0).mayStartAgain, false))
}

test("each part that is missing or can't be read is read to the closed side, by itself", () => {
  for (const bad of [undefined, 7, { kind: "a_new_kind" }]) {
    const c = closedSide(record({ look: bad, protectedList: bad, finish: bad, reached: bad, pushPlaceThen: bad }), T0)
    assert.equal(c.look, null, "not looked: never `nothing found`")
    assert.deepEqual(c.protectedList, { kind: "unreadable" })
    assert.deepEqual(c.finish, { kind: "after", minutes: 10 })
    assert.deepEqual(c.reached, { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: false, at: T0 }, "never shown as the whole")
    assert.equal(c.pushPlaceThen, null, "said to have changed")
    assert.equal(c.mayStartAgain, true, "what it may reach is known all the same")
  }
})

test("a record is on disk before anything is made, once; missing or damaged it is made anew from the files that lie there", () =>
  withRoot(async (root) => {
    const s = new IsolatedSessionsStore(folderFor(root).folder)
    assert.equal(await s.open("s-1"), null)
    await s.create(record())
    assert.deepEqual(readJsonFile(root, "sealed/s-1.json"), JSON.parse(JSON.stringify(record())))
    assert.equal(modeOf(root, "sealed/s-1.json"), 0o600)
    await assert.rejects(s.create(record()), /there is a record/)
    await assert.rejects(new IsolatedSessionsStore(folderFor(root).folder).create(record()), /there is a record/)

    writeRaw(root, "sealed/s-1/7", "their hook")
    writeRaw(root, "sealed/s-1.json", "{ cut")
    const { folder, notices } = folderFor(root)
    const again = (await new IsolatedSessionsStore(folder).open("s-1"))!
    assert.equal(notices[0]?.kind, "set_aside")
    const r = again.get()
    assert.deepEqual(r.setAside.map((f) => [f.id, f.storedAs, f.originalPath]), [["7", "7", ""]])
    assert.equal(closedSide(r, T0).mayStartAgain, false)
    assert.equal(fs.readFileSync(path.join(root, "sealed/s-1/7"), "utf8"), "their hook")

    fs.mkdirSync(path.join(root, "sealed/s-2"))
    for (const f of [".commands.json", "image.json", "image.small.json", "s-3.patch"]) writeRaw(root, `sealed/${f}`, "{}")
    assert.deepEqual(await s.ids(), ["s-1", "s-2"])
    assert.ok(await new IsolatedSessionsStore(folderFor(root).folder).open("s-2"), "a folder without a record is a session that left something")
    await assert.rejects(s.open("../settings"), StorageError)
  }))

test("a record that can't be written: refused, and it can be tried again", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const s = new IsolatedSessionsStore(folderFor(root, disk).folder)
    disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
    await assert.rejects(s.create(record()), StorageError)
    disk.fail = null
    await s.create(record())
    assert.ok(exists(root, "sealed/s-1.json"))
  }))

test("what a running session needs outside its container is no session's record", () =>
  withRoot(async (root) => {
    writeRaw(root, "sealed/.runs/s-1/settings/a.json", "{}")
    assert.deepEqual(await new IsolatedSessionsStore(folderFor(root).folder).ids(), [])
  }))

test("TS-158: how much it wrote and what it was told: missing or not to be read is never `nothing`, and never less than it is", () => {
  const good = {
    disk: { kind: "up_to", gb: 20 },
    before: [{ folder: "/w", bytes: 5, files: 1 }],
    written: { bytes: 9, files: 2, at: T0 },
    roomToldAt: 75,
    heldOff: ["env.EXAMPLE"],
    left: [{ id: "left-1", folder: "/w", rel: "a", why: "in_use", how: "x", says: "s", at: T0, dealtAt: T0 + 1 }],
  }
  const c = closedSide(record(good), T0)
  assert.deepEqual({ disk: c.disk, before: c.before, written: c.written, roomToldAt: c.roomToldAt, heldOff: c.heldOff, left: c.left }, good)
  assert.deepEqual(closedSide(record({ disk: { kind: "no_limit" } }), T0).disk, { kind: "no_limit" })
  for (const bad of [undefined, 7, { kind: "a_new_kind" }, [{ folder: "/w", bytes: -1, files: 1 }]]) {
    const b = closedSide(record({ disk: bad, before: bad, written: bad, roomToldAt: bad, heldOff: bad, left: bad }), T0)
    assert.deepEqual([b.disk, b.before, b.written, b.roomToldAt, b.heldOff, b.left], [null, [], null, null, [], []])
  }
})
