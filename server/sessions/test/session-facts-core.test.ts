/** `agentSeconds` alone goes out at most once a minute: the watcher says it, the live core with its own minute sends it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { World, uuid } from "./helpers/world.ts"

test("the agent's time alone goes out once a minute with the core as it is, and with any other change at once", async () => {
  const w = await World.make()
  try {
    const id = uuid(1)
    const f = await w.makeFolder("p")
    await w.claudeRunning(5001, id, f, { status: "busy" })
    const path = await w.claudeConvo(id, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    w.times.set(path, { exact: true, startedAt: w.time.now, turn: { startedAt: w.time.now, waitedMs: 0 } })
    await w.start()
    const from = w.app!.changesIn(id).length
    await w.advance(10 * 60_000)
    const sent = w.app!.changesIn(id).slice(from)
    assert.ok(sent.length >= 9 && sent.length <= 11, `${sent.length} in ten minutes`)
    assert.ok(sent.at(-1)!.agentSeconds! >= 8 * 60)
    const at = w.app!.sessions.get(id)!.agentSeconds!
    await w.advance(20_000)
    w.watcher.part(id, "refusedCalls", 1)
    await w.settle()
    const now = w.app!.sessions.get(id)!
    assert.deepEqual([now.refusedCalls, now.agentSeconds! > at], [1, true])
  } finally {
    await w.close()
  }
})
