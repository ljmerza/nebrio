import { test } from "node:test"
import assert from "node:assert/strict"
import { World, uuid } from "./helpers/world.ts"

test("smoke: a Claude Code session in an outside terminal is listed, works, then rests done", async () => {
  const w = await World.make()
  try {
    const id = uuid(1)
    const folder = await w.makeFolder("orchard")
    await w.claudeRunning(4100, id, folder)
    const path = await w.claudeConvo(id, folder, { firstMessage: "Prune the pear trees", turn: { kind: "none" } })
    await w.start()
    assert.equal(w.summary(id)?.place, "outside_terminal")
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    await w.say(path, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    await w.say(path, { turn: { kind: "closed", startedAt: w.time.now - 1000, endedAt: w.time.now, how: "done" }, lastWords: { text: "All done." } })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    assert.equal(w.app!.sessions.get(id)?.lastWords?.text, "All done.")
  } finally {
    await w.close()
  }
})
