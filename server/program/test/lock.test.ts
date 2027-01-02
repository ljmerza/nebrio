import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { lockIsHeld, takeLock } from "../src/lock.ts"
import { startServer } from "../src/server.ts"
import { endAllTerminals, makeWorld, scratchDir, serverOptions } from "./kit/scratch.ts"

test("two servers on one state folder: the second is refused and names the first; the first runs on untouched", async () => {
  const w = makeWorld()
  try {
    const [a, b] = await Promise.all([startServer(serverOptions(w)), startServer(serverOptions(w))])
    const ok = [a, b].filter((r) => r.ok)
    const no = [a, b].filter((r) => !r.ok)
    assert.equal(ok.length, 1, "exactly one starts")
    assert.equal(no.length, 1)
    const refused = no[0]!
    assert.ok(!refused.ok && refused.why === "in_use" && refused.pid === process.pid)
    assert.match(!refused.ok ? refused.says : "", /already runs on/)
    const s = ok[0]!.ok ? ok[0]!.server : null
    assert.equal(s!.status().wayIn.kind, "on")
    assert.equal(s!.status().parts.owner_socket.state, "running")
    // A third, after the first stopped: starts.
    await s!.stop()
    const c = await startServer(serverOptions(w))
    assert.ok(c.ok)
    if (c.ok) await c.server.stop()
  } finally {
    await endAllTerminals(w.state)
    w.done()
  }
})

test("two state folders: two servers side by side, each with its own sockets and terminals", async () => {
  const w1 = makeWorld()
  const w2 = makeWorld()
  try {
    const a = await startServer(serverOptions(w1))
    const b = await startServer(serverOptions(w2))
    assert.ok(a.ok && b.ok)
    if (a.ok && b.ok) {
      assert.notEqual(a.server.lies.commandSocket, b.server.lies.commandSocket)
      assert.notEqual(a.server.status().serverId, b.server.status().serverId)
      await a.server.stop()
      await b.server.stop()
    }
  } finally {
    w1.done()
    w2.done()
  }
})

test("a lock left by a process that is gone is taken over; one held by a live process is not", () => {
  const s = scratchDir()
  try {
    const state = path.join(s.dir, "state")
    fs.mkdirSync(state, { mode: 0o700 })
    fs.writeFileSync(path.join(state, "server.lock"), JSON.stringify({ pid: 999_999_999, host: os.hostname(), startedAt: 1, token: "old" }))
    const a = takeLock(state)
    assert.ok(a.ok && a.tookOver)
    const b = takeLock(state, { pid: 4242, alive: () => true })
    assert.ok(!b.ok && b.why === "in_use" && b.pid === process.pid)
    if (a.ok) a.lock.release()
    assert.equal(fs.existsSync(path.join(state, "server.lock")), false)
    // A half-written lock (a crash mid-write) is taken over too.
    fs.writeFileSync(path.join(state, "server.lock"), "{")
    const c = takeLock(state)
    assert.ok(c.ok)
    if (c.ok) c.lock.release()
  } finally {
    s.done()
  }
})

test("two starters that find the same lock left behind: one gets it, whoever comes between", () => {
  const s = scratchDir()
  try {
    fs.writeFileSync(path.join(s.dir, "server.lock"), JSON.stringify({ pid: 999_999_999, host: os.hostname(), startedAt: 1, token: "old" }))
    let other: ReturnType<typeof takeLock> | undefined
    const mine = takeLock(s.dir, { between: () => void (other ??= takeLock(s.dir)) })
    assert.deepEqual([mine.ok, other!.ok].sort(), [false, true])
    assert.equal(lockIsHeld(s.dir), true)
    const holder = mine.ok ? mine : other!
    if (holder.ok) holder.lock.release()
    assert.equal(lockIsHeld(s.dir), false)
    assert.deepEqual(fs.readdirSync(s.dir), [], "nothing is left beside it")
  } finally {
    s.done()
  }
})

test("two containers on one volume: the other's lock holds while its server touches it, and is taken over after half a minute of silence", () => {
  const s = scratchDir()
  try {
    const file = path.join(s.dir, "server.lock")
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: "another-container", startedAt: 1, token: "there" }))
    const touched = fs.statSync(file).mtimeMs
    const early = takeLock(s.dir, { now: () => touched + 29_000 })
    assert.ok(!early.ok && early.why === "in_use")
    assert.equal(lockIsHeld(s.dir, () => touched + 29_000), true)
    const late = takeLock(s.dir, { now: () => touched + 31_000 })
    assert.ok(late.ok && late.tookOver)
    if (late.ok) late.lock.release()
  } finally {
    s.done()
  }
})

test("a state folder that is a link is refused by the storage's own check, and nothing is written through it", async () => {
  const w = makeWorld()
  try {
    const real = path.join(w.dir, "real")
    fs.mkdirSync(real, { mode: 0o700 })
    fs.mkdirSync(path.dirname(w.state))
    fs.symlinkSync(real, w.state)
    const r = await startServer(serverOptions(w))
    assert.ok(!r.ok && r.why === "state_folder")
    assert.deepEqual(fs.readdirSync(real), [])
  } finally {
    w.done()
  }
})
