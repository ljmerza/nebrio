/**
 * The calls to MCP servers with the conversations' reader as it is, on real files: what the hooks don't say, or never said because the
 * server wasn't there, comes from the conversation. Needs real time: the reader watches its files with the system's timer.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { appendFile, writeFile } from "node:fs/promises"
import { ConversationFiles } from "../../conversations/src/index.ts"
import { systemTimer } from "../../live/src/index.ts"
import type { ToolCallsSource } from "../src/ports.ts"
import { T0, World, uuid } from "./helpers/world.ts"

const SEC = 1000
const MIN = 60 * SEC
type Json = any
const SENTENCE = `MCP tool "github/search_issues" is still running after 120s. It was moved to the background as task kq3v9x2mt and keeps running. You'll be notified when it completes. To stop it, use TaskStop with task_id "kq3v9x2mt"`

async function until(w: World, what: () => boolean): Promise<void> {
  for (const end = performance.now() + 15_000; !what(); ) {
    if (performance.now() > end) assert.fail(`it never came: ${JSON.stringify(w.watcher.list().map((s) => s.summary.callsOut))}`)
    await new Promise((r) => setTimeout(r, 10))
    await w.advance(100)
  }
}
let n = 0
const line = (at: number, o: Json) => `${JSON.stringify({ parentUuid: null, isSidechain: false, uuid: `u-${++n}`, timestamp: new Date(at).toISOString(), userType: "external", entrypoint: "cli", version: "2.1.345", ...o })}\n`
const prompt = (at: number, text: string) => line(at, { type: "user", message: { role: "user", content: text }, promptSource: "typed" })
const use = (at: number, id: string, name = "mcp__github__search_issues") => line(at, { type: "assistant", message: { id: `msg_${id}`, type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id, name, input: { q: "marked-word" } }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } } })
const answer = (at: number, id: string, text: string) => line(at, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }] } })
const over = (at: number, task: string) => line(at, { type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${task}</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>` }, origin: { kind: "task-notification" }, promptSource: "system" })

test("TS-100: from the files alone: one waited for, one that moved to the background, one in the middle of a restart, and each end", async () => {
  const time = { now: T0 }
  const reader = new ConversationFiles({ clock: { now: () => time.now }, timer: systemTimer })
  const source: ToolCallsSource = reader // the piece as it is fits the port
  const w = await World.make({ callsOut: source, start: T0 })
  const tick = setInterval(() => (time.now = w.time.now), 1)
  try {
    const id = uuid(1)
    const f = await w.makeFolder("p")
    const t = w.time.now
    await w.claudeRunning(5001, id, f, { status: "busy" })
    w.terminal({ terminalId: "t1", pid: 5001, folder: f, startedFor: id, screen: { kind: "box", working: true } })
    const path = await w.claudeConvo(id, f, { turn: { kind: "open", startedAt: t, by: "person" } })
    await writeFile(path, prompt(t, "Look for the second verse") + use(t + 1, "toolu_a"))
    await w.start()
    const now = () => w.app!.sessions.get(id)!.callsOut
    await until(w, () => now()?.running === 1)
    assert.deepEqual(now(), { running: 1, background: 0 })
    // The person types on meanwhile: the hook says a turn began, and the prompt only waits.
    w.news({ agent: "claude_code", sessionId: id, pid: 5001, kind: "turn_began" })
    await appendFile(path, line(w.time.now, { type: "queue-operation", operation: "enqueue", content: "And glue the spine" }))
    await w.advance(2 * MIN)
    await new Promise((r) => setTimeout(r, 400))
    await w.settle()
    assert.deepEqual(now(), { running: 1, background: 0 })
    await appendFile(path, answer(t + 2 * MIN + 1, "toolu_a", SENTENCE) + use(t + 2 * MIN + 2, "toolu_b", "mcp__db__query"))
    await until(w, () => now()?.running === 2)
    assert.deepEqual(now(), { running: 2, background: 1 })
    const listed = async () => (await w.ask("session.tool_calls", { sessionId: id })).ok.calls as Json[]
    const before = await listed()
    assert.deepEqual(before.map((c) => [c.server.text, c.tool.text, c.where, c.canStop]), [["github", "search_issues", "background", true], ["db", "query", "turn", false]])
    assert.ok(!JSON.stringify([before, w.app!.events, w.problems]).includes("marked-word"), "TS-99")

    // The server is away while the second one ends.
    await w.stopServer()
    await appendFile(path, answer(w.time.now, "toolu_b", "ok"))
    await w.openServer()
    await w.start()
    await until(w, () => now() !== undefined)
    assert.deepEqual(now(), { running: 1, background: 1 })
    assert.equal((await listed())[0].callId, before[0].callId)

    await appendFile(path, over(w.time.now, "kq3v9x2mt"))
    await until(w, () => now()?.running === 0)
    w.watcher.stop()
    assert.equal(reader.watching, 0, "nothing left open")
  } finally {
    clearInterval(tick)
    await w.close()
    reader.stop()
  }
})
