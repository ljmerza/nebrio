/**
 * `Conversations` (`src/said.ts`): watch tells at once and then after each change, at most four times a second, keeping up
 * without reading again from the start; look reads once; a workflow's journal is followed while it runs.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { ConversationFiles } from "../src/conversations.ts"
import { folderWatches } from "../src/tail.ts"
import type { ConversationAt, Said } from "../src/said.ts"
import { claudeSink, codexSink } from "./fixtures.ts"
import { FakeTime, jsonl, tempDir, soon } from "./helpers.ts"

test("watch tells at once, then after each change at most four times a second; stopping leaves nothing behind", async () => {
  const t = await tempDir("watch")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "c-sink", path: path.join(t.dir, "c.jsonl") }
    const lines = claudeSink()
    fs.writeFileSync(at.path, jsonl(lines.slice(0, 12)))
    const told: { at: number; said: Said }[] = []
    const stop = files.watch(at, (said) => told.push({ at: time.now(), said }))
    await soon(() => told[0])
    assert.equal(told[0]!.said.turn.kind, "closed")
    assert.equal(told[0]!.said.lastWords?.text, "Mended. Shall I commit?")
    // A second watcher of the same file is told at once too, from the same reader.
    const second: Said[] = []
    const stop2 = files.watch(at, (s) => second.push(s))
    await soon(() => second[0])
    assert.equal(files.watching, 1)
    // Changes: told no more than four times a second.
    for (let i = 12; i < 30; i++) {
      fs.appendFileSync(at.path, jsonl([lines[i]]))
      await sleep(25) // the real watch notices; time is ours
      time.advance(60)
    }
    time.advance(1000)
    await sleep(30)
    time.advance(1000)
    assert.ok(told.length >= 3, `told ${told.length} times`)
    for (let i = 1; i < told.length; i++) assert.ok(told[i]!.at - told[i - 1]!.at >= 250, `${told[i]!.at - told[i - 1]!.at} ms apart`)
    const last = told[told.length - 1]!.said
    assert.equal(last.helpers[0]?.helperId, "a111")
    assert.equal(last.title?.text, "Mending the count")
    stop()
    stop2()
    assert.equal(files.watching, 0)
    assert.equal(folderWatches.count(), 0)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("watch of a file that isn't there yet tells an empty picture at once, then what is written", async () => {
  const t = await tempDir("watch-missing")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at: ConversationAt = { agent: "codex", sessionId: "x-sink", path: path.join(t.dir, "rollout-x.jsonl") }
    const told: Said[] = []
    const stop = files.watch(at, (s) => told.push(s))
    await soon(() => told[0])
    assert.deepEqual(told[0], { at, turn: { kind: "none" }, open: [], helpers: [], workflows: [], backgroundCommands: [], queued: [] })
    fs.writeFileSync(at.path, jsonl(codexSink()))
    await soon(() => {
      time.advance(300)
      return told.find((s) => s.firstMessage === "Mend the missing bar")
    })
    stop()
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("watch keeps up without reading again from the start", async () => {
  const t = await tempDir("watch-incremental")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "c", path: path.join(t.dir, "c.jsonl") }
    const lines = claudeSink()
    fs.writeFileSync(at.path, jsonl(lines.slice(0, 20)))
    const told: Said[] = []
    const stop = files.watch(at, (s) => told.push(s))
    await soon(() => told[0])
    const sizeBefore = fs.statSync(at.path).size
    const reader = files.readerOf(at)!
    const epoch = reader.epoch
    assert.equal(reader.offset, sizeBefore)
    fs.appendFileSync(at.path, jsonl(lines.slice(20, 32)))
    await soon(() => {
      time.advance(300)
      return told.find((s) => s.helpers.length > 0 && s.helpers[0]!.state === "succeeded")
    })
    // The reader went on from where it was: the same reading (epoch), now at the file's end.
    assert.equal(reader.epoch, epoch)
    assert.equal(reader.offset, fs.statSync(at.path).size)
    assert.ok(reader.offset > sizeBefore)
    stop()
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("look reads once and keeps nothing; null when there is no file", async () => {
  const t = await tempDir("look")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at: ConversationAt = { agent: "codex", sessionId: "x", path: path.join(t.dir, "x.jsonl") }
    assert.equal(await files.look(at), null)
    fs.writeFileSync(at.path, jsonl(codexSink()))
    const said = await files.look(at)
    assert.equal(said?.agentVersion, "0.169.0")
    assert.equal(said?.folder, "/w/kite")
    assert.equal(files.watching, 0)
    assert.equal(folderWatches.count(), 0)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("a running workflow's journal is followed for its stage and counts, and let go when it ends", async () => {
  const t = await tempDir("workflow")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "w", path: path.join(t.dir, "w.jsonl") }
    const lines = [
      { type: "user", uuid: "u1", parentUuid: null, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: "Audit the dates" } },
      { type: "assistant", uuid: "u2", parentUuid: "u1", timestamp: "2027-03-04T09:00:01.000Z", message: { id: "m1", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "wf1", name: "Workflow", input: { name: "seed-count" } }], stop_reason: "tool_use" } },
      {
        type: "user",
        uuid: "u3",
        parentUuid: "u2",
        timestamp: "2027-03-04T09:00:02.000Z",
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: "wf1", content: "Workflow launched in background." }] },
        toolUseResult: { status: "async_launched", taskId: "wm40zt7ue", taskType: "local_workflow", workflowName: "seed-count", runId: "wf_c41e90d7-2ab", summary: "Count the seeds left" },
      },
    ]
    fs.writeFileSync(at.path, jsonl(lines))
    const jdir = path.join(t.dir, "w", "subagents", "workflows", "wf_c41e90d7-2ab")
    fs.mkdirSync(jdir, { recursive: true })
    const journal = path.join(jdir, "journal.jsonl")
    fs.writeFileSync(journal, jsonl([{ type: "launched" }, { type: "started", key: "tally:0", agentId: "a1", label: "tally:drawers", phase: "Tally" }]))
    const told: Said[] = []
    const stop = files.watch(at, (s) => told.push(s))
    await soon(() => {
      time.advance(300)
      return told.find((s) => s.workflows[0]?.stage === "Tally" && s.workflows[0]?.running === 1)
    })
    fs.appendFileSync(journal, jsonl([{ type: "result", key: "tally:0", agentId: "a1", result: "Nine drawers are empty." }, { type: "started", key: "order:0", agentId: "a2", phase: "Order" }]))
    const w = await soon(() => {
      time.advance(300)
      return told.find((s) => s.workflows[0]?.stage === "Order")
    })
    assert.deepEqual(w.workflows[0], { runId: "wf_c41e90d7-2ab", name: "seed-count", stage: "Order", running: 1, done: 1, failed: 0 })
    // The run ends (its notice): its journal is let go.
    fs.appendFileSync(
      at.path,
      jsonl([{ type: "user", uuid: "u4", parentUuid: "u3", timestamp: "2027-03-04T09:10:00.000Z", origin: { kind: "task-notification" }, message: { role: "user", content: "<task-notification>\n<task-id>wm40zt7ue</task-id>\n<status>completed</status>\n<summary>Workflow done</summary>\n</task-notification>" } }]),
    )
    await soon(() => {
      time.advance(300)
      return told.find((s) => s.workflows[0]?.stage === "completed")
    })
    // Launched again under the same name: it is at work once more, and its journal is followed anew.
    const line = (o: object) => fs.appendFileSync(at.path, jsonl([o]))
    line({ type: "assistant", uuid: "u5", parentUuid: "u4", timestamp: "2027-03-04T09:11:00.000Z", message: { id: "m5", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "wf2", name: "Workflow", input: { resumeFromRunId: "wf_c41e90d7-2ab" } }] } })
    line({
      type: "user", uuid: "u6", parentUuid: "u5", timestamp: "2027-03-04T09:11:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "wf2", content: "Workflow launched in background." }] },
      toolUseResult: { status: "async_launched", taskId: "wq52bn8xd", taskType: "local_workflow", runId: "wf_c41e90d7-2ab" },
    })
    fs.appendFileSync(path.join(jdir, "journal.jsonl"), jsonl([{ type: "started", key: "pack:0", agentId: "a5", phase: "Pack" }]))
    await soon(() => {
      time.advance(300)
      return told.find((s) => s.workflows[0]?.stage === "Pack" && s.workflows[0]?.running === 2)
    })
    // Another helper with the same step is one more, whatever the step means by it; one that failed is no longer at work.
    fs.appendFileSync(path.join(jdir, "journal.jsonl"), jsonl([{ type: "started", key: "pack:0", agentId: "a6", phase: "Pack" }]))
    const stands = (running: number, done: number, failed: number) => soon(() => {
      time.advance(300)
      const w = told.at(-1)!.workflows[0]!
      return w.running === running && w.done === done && w.failed === failed
    })
    await stands(3, 1, 0)
    fs.appendFileSync(journal, jsonl([{ type: "failed", key: "pack:0", agentId: "a5", error: "stopped" }]))
    await stands(2, 1, 1)
    // Written anew, with some of what it had: nothing is counted twice, and nothing is left of what it no longer says.
    fs.writeFileSync(journal, jsonl([{ type: "started", key: "pack:0", agentId: "a6", phase: "Pack" }, { type: "result", key: "pack:0", agentId: "a6", result: "Packed." }]))
    await stands(0, 1, 0)
    stop()
    assert.equal(folderWatches.count(), 0)
  } finally {
    files.stop()
    await t.cleanup()
  }
})
