/**
 * With a long state folder the berths' sockets lie in a short one under the user's run folder, since a socket's name may have
 * 104 characters (DESIGN §10.27).
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FolderRefused, berthsFolder, socketPath } from "../src/folder.ts"
import { createTerminals } from "../src/terminals.ts"
import { endBerths, removeDir, tempDir, track, until, it, mask } from "./helpers.ts"

describe("the berths' folder for a long state folder", () => {
  let dir: string
  before(() => {
    dir = tempDir("sock")
  })
  after(async () => {
    await endBerths()
    removeDir(dir)
  })
  /** The longest name a berth gives a socket there, with the largest process number Linux has. */
  const longest = (folder: string): number => Buffer.byteLength(path.join(folder, ".t-abcdefghijkl.4194304.starting"))

  it("is the state folder's own wherever every socket's name fits, and a short one where it doesn't", () => {
    for (let n = 1; n < 200; n++) {
      const state = "/" + "s".repeat(n)
      const own = path.join(state, "berths")
      const got = berthsFolder(state, "/run/user/1000")
      assert.ok(longest(got) < 104, `${n}: ${got}`)
      assert.equal(got === own, longest(own) < 104, `${n}: ${got}`)
      if (got !== own) assert.equal(path.dirname(got), "/run/user/1000/nebrio-host")
    }
    const wide = "/w/" + "緑".repeat(25)
    assert.notEqual(berthsFolder(wide, "/run/user/1000"), path.join(wide, "berths"), "bytes count, not letters")
  })

  it("is the same one at every start, and another for another state folder", () => {
    const a = "/w/" + "a".repeat(120), b = "/w/" + "a".repeat(119) + "b"
    assert.equal(berthsFolder(a, "/run/user/1000"), berthsFolder(a + "/", "/run/user/1000"))
    assert.notEqual(berthsFolder(a, "/run/user/1000"), berthsFolder(b, "/run/user/1000"))
  })

  it("says so where there is no run folder short enough, and never makes do with a folder of everybody's", () => {
    const long = "/w/" + "a".repeat(120)
    for (const run of ["/r" + "u".repeat(90), "run", ""]) {
      assert.throws(() => berthsFolder(long, run), (e) => e instanceof FolderRefused && e.why === "too_long" && !e.message.includes("aaa"))
    }
  })

  it("holds real terminals, the owner's alone, that the next server finds", async () => {
    const state = path.join(dir, "state-".repeat(20))
    const run = path.join(dir, "r")
    fs.mkdirSync(run, { mode: 0o700 })
    const folder = berthsFolder(state, run)
    const t = createTerminals({ mask, dir: folder, rescanMs: 200 })
    await t.ready()
    const held = await t.start({ agent: "claude_code", folder: dir, program: "/bin/cat", lingerMs: 300 })
    track({ pid: held.pid!, berthPid: t.tracker(held.terminalId)!.client.info.berthPid })
    assert.equal(fs.statSync(folder).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.dirname(folder)).mode & 0o777, 0o700)
    assert.equal(fs.statSync(socketPath(folder, held.terminalId)).mode & 0o777, 0o600)
    t.stop()
    const next = createTerminals({ mask, dir: berthsFolder(state, run) })
    await next.ready()
    assert.equal(next.get(held.terminalId)?.pid, held.pid)
    next.end(held.terminalId)
    await until(() => next.get(held.terminalId)?.ended !== undefined || !next.get(held.terminalId), 30_000, "its end")
    next.stop()
  })
})
