/**
 * A session taken off before its file has been read stays off: its old words, read a moment later, are no new ones.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { World, uuid } from "./helpers/world.ts"

test("a session taken off before its file was first read: its old words don't bring it back, new ones do", async () => {
  const w = await World.make()
  try {
    await w.start()
    const f = await w.makeFolder("p")
    await w.claudeRunning(5001, uuid(1), f)
    await w.look()
    assert.ok(w.app!.sessions.has(uuid(1)), "known by its process")
    const at = w.time.now
    const path = await w.claudeConvo(uuid(1), f, { turn: { kind: "closed", startedAt: at - 9000, endedAt: at, how: "done" }, stirredAt: at })
    w.kill(5001)
    await w.advance(1_000)
    const looks = w.conversations.looks
    await w.watcher.takeOff(uuid(1))
    assert.equal(looks, 0, "the order this is about: its file wasn't read yet")
    await w.advance(20_000)
    await w.look()
    assert.ok(w.conversations.looks > 0, "read since")
    assert.ok(!w.app!.sessions.has(uuid(1)), "nobody used it")
    await w.say(path, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.advance(10_000)
    assert.ok(w.app!.sessions.has(uuid(1)), "used again")
  } finally {
    await w.close()
  }
})
