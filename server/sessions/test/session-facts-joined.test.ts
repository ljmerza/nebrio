/** When a conversation began and how long its agent worked, with the conversations' reader as it is, on a real file. Needs real time: the reader watches its files with the system's timer. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { ConversationFiles } from "../../conversations/src/index.ts"
import { systemClock, systemTimer } from "../../live/src/index.ts"
import type { TimesSource } from "../src/ports.ts"
import { T0, World, uuid } from "./helpers/world.ts"

test("N-1.4: when a conversation began and how long its agent worked, read by the real reader", async () => {
  const reader = new ConversationFiles({ clock: systemClock, timer: systemTimer })
  const times: TimesSource = reader // the piece as it is fits the port
  const w = await World.make({ times })
  try {
    const id = uuid(1)
    const f = await w.makeFolder("choirbook")
    await w.claudeRunning(5001, id, f)
    const path = await w.claudeConvo(id, f, { turn: { kind: "closed", how: "done" } })
    let n = 0
    const line = (at: number, o: object) => `${JSON.stringify({ parentUuid: null, isSidechain: false, uuid: uuid(900 + n++), timestamp: new Date(at).toISOString(), userType: "external", entrypoint: "cli", cwd: f, sessionId: id, version: "2.1.357", ...o })}\n`
    const from = T0 - 600_000
    await writeFile(path, line(from, { type: "user", message: { role: "user", content: "Print the alto parts" }, origin: { kind: "human" }, promptSource: "typed" })
      + line(from + 60_000, { type: "assistant", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Printed." }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      + line(from + 60_000, { type: "system", subtype: "turn_duration", durationMs: 58_000, messageCount: 2, isMeta: false }))
    await w.start()
    const s = () => w.app!.sessions.get(id)!
    for (const end = performance.now() + 15_000; s().agentSeconds === undefined; await w.advance(100)) {
      if (performance.now() > end) assert.fail("it never came")
      await new Promise((r) => setTimeout(r, 10))
    }
    assert.deepEqual([s().startedAt, s().agentSeconds], [from, 58])
    w.watcher.stop()
    assert.equal(reader.watching, 0, "nothing left open")
  } finally {
    await w.close()
    reader.stop()
  }
})
