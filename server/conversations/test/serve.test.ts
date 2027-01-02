/**
 * The chat requests, served over a made-up connection:
 * answers in the protocol's shape, updates numbered after the answer, helpers' chats read only while open, refusals.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { loadSample } from "../../codec/src/testing/index.ts"
import { Chats, ConversationFiles } from "../src/conversations.ts"
import { Finder, type Located } from "../src/finding.ts"
import { conversationHandlers } from "../src/serve.ts"
import { folderWatches } from "../src/tail.ts"
import type { ConversationAt } from "../src/said.ts"
import { claudeSink } from "./fixtures.ts"
import { FakeLive, FakeSessions } from "./fakes.ts"
import { FakeTime, jsonl, tempDir, soon } from "./helpers.ts"

function setup(dir: string, time: FakeTime) {
  const main: ConversationAt = { agent: "claude_code", sessionId: "s-main", path: path.join(dir, "s-main.jsonl") }
  const locate = (sessionId: string): Located =>
    sessionId === "s-main" ? { at: main } : sessionId === "s-old" ? { refused: "moved", moved: { to: "s-main", how: "cleared", old: "still_there", at: time.now() } } : { refused: "gone" }
  const chats = new Chats({ clock: time, timer: time, locate, lingerMs: 52_000 })
  const sessions = new FakeSessions()
  const files = new ConversationFiles({ clock: time, timer: time })
  const finder = new Finder({ homes: { claude: [], codex: [] }, sessions, clock: time })
  return { live: new FakeLive(conversationHandlers({ chats, files, finder, sessions, clock: time }), time), chats, main }
}

test("chat.follow answers the latest page; changes follow as numbered chat_update after the answer; chat.page pages up; chat.unfollow stops them", async () => {
  const t = await tempDir("serve")
  const time = new FakeTime()
  const { live, chats, main } = setup(t.dir, time)
  try {
    fs.writeFileSync(main.path, jsonl(claudeSink()))
    const app = live.connect()
    app.frame({ type: "chat.follow", requestId: "r-1", conversation: { sessionId: "s-main" } })
    const a = await soon(() => app.answer("r-1"))
    const ok = a.ok as { epoch: string; revision: number; reset: boolean; entries: { id: string; order: number }[]; reachedStart: boolean }
    assert.equal(ok.reset, true)
    assert.equal(ok.reachedStart, true)
    assert.equal(ok.entries[0]?.id, "L1.0")
    // The file grows: an update comes, numbered after the answer.
    fs.appendFileSync(main.path, jsonl([{ type: "user", uuid: "z1", parentUuid: null, timestamp: "2027-03-04T10:00:00.000Z", message: { role: "user", content: "More, please" } }]))
    await chats.view({ sessionId: "s-main" })!.reader.readOnce()
    time.advance(150)
    const u = await soon(() => app.updates()[0])
    assert.ok((u.seq as number) > (a.seq as number))
    assert.equal(u.epoch, ok.epoch)
    assert.equal(u.revision, ok.revision + 1)
    assert.deepEqual((u.upserts as { kind: string; text: string }[]).map((e) => [e.kind, e.text]), [["person", "More, please"]])
    // Paging up.
    app.frame({ type: "chat.page", requestId: "r-2", conversation: { sessionId: "s-main" }, before: 13000, limit: 3 })
    const p = await soon(() => app.answer("r-2"))
    assert.deepEqual((p.ok as { entries: { id: string }[] }).entries.map((e) => e.id), ["L8.0", "L10.0", "L11.0"])
    assert.equal((p.ok as { reachedStart: boolean }).reachedStart, false)
    // Unfollow: no more updates.
    app.frame({ type: "chat.unfollow", requestId: "r-3", conversation: { sessionId: "s-main" } })
    const un = await soon(() => app.answer("r-3"))
    assert.deepEqual(un.ok, { done: true, already: false })
    const before = app.updates().length
    fs.appendFileSync(main.path, jsonl([{ type: "user", uuid: "z2", parentUuid: "z1", timestamp: "2027-03-04T10:00:01.000Z", message: { role: "user", content: "Again" } }]))
    await chats.view({ sessionId: "s-main" })!.reader.readOnce()
    time.advance(150)
    await sleep(20)
    assert.equal(app.updates().length, before)
    app.frame({ type: "chat.unfollow", requestId: "r-4", conversation: { sessionId: "s-main" } })
    assert.deepEqual((await soon(() => app.answer("r-4"))).ok, { done: true, already: true })
    // Nobody follows: after a minute it is let go.
    time.advance(61_000)
    assert.equal(chats.holding, 0)
    app.close()
  } finally {
    chats.stop()
    assert.equal(folderWatches.count(), 0)
    await t.cleanup()
  }
})

test("follow with a cursor after a dropped connection: only what changed (reset false)", async () => {
  const t = await tempDir("serve-cursor")
  const time = new FakeTime()
  const { live, chats, main } = setup(t.dir, time)
  try {
    fs.writeFileSync(main.path, jsonl(claudeSink()))
    const c1 = live.connect()
    c1.frame({ type: "chat.follow", requestId: "f-1", conversation: { sessionId: "s-main" } })
    const a = (await soon(() => c1.answer("f-1"))).ok as { epoch: string; revision: number }
    c1.close() // dropped
    fs.appendFileSync(main.path, jsonl([{ type: "user", uuid: "z1", parentUuid: null, timestamp: "2027-03-04T10:00:00.000Z", message: { role: "user", content: "While away" } }]))
    await chats.view({ sessionId: "s-main" })!.reader.readOnce()
    time.advance(150)
    const c2 = live.connect()
    c2.frame({ type: "chat.follow", requestId: "f-2", conversation: { sessionId: "s-main" }, cursor: { epoch: a.epoch, revision: a.revision, lastOrder: 55000 } })
    const b = (await soon(() => c2.answer("f-2"))).ok as { reset: boolean; entries: { text?: string }[]; revision: number }
    assert.equal(b.reset, false)
    assert.deepEqual(b.entries.map((e) => e.text), ["While away"])
    assert.equal(b.revision, a.revision + 1)
    c2.close()
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

test("V-38: refusals: a conversation that isn't there is gone; one that moved says where", async () => {
  const t = await tempDir("serve-refuse")
  const time = new FakeTime()
  const { live, chats } = setup(t.dir, time)
  try {
    const app = live.connect()
    app.frame({ type: "chat.follow", requestId: "g-1", conversation: { sessionId: "nope" } })
    const g = await soon(() => app.answer("g-1"))
    assert.equal((g.refused as { cause: string }).cause, "gone")
    app.frame({ type: "chat.page", requestId: "g-2", conversation: { sessionId: "s-old" }, before: 100, limit: 10 })
    const m = await soon(() => app.answer("g-2"))
    assert.equal((m.refused as { cause: string }).cause, "moved")
    assert.equal((m.refused as { moved: { to: string } }).moved.to, "s-main")
    // A helper that isn't there.
    app.frame({ type: "chat.follow", requestId: "g-3", conversation: { sessionId: "s-main", helperId: "a-none" } })
    assert.equal(((await soon(() => app.answer("g-3"))).refused as { cause: string }).cause, "gone")
    app.close()
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

test("a helper's conversation is read the same way, and only while someone has it open", async () => {
  const t = await tempDir("serve-helper")
  const time = new FakeTime()
  const { live, chats, main } = setup(t.dir, time)
  try {
    fs.writeFileSync(main.path, jsonl(claudeSink()))
    const hdir = path.join(t.dir, "s-main", "subagents")
    fs.mkdirSync(hdir, { recursive: true })
    const hfile = path.join(hdir, "agent-a111.jsonl")
    fs.writeFileSync(
      hfile,
      jsonl([
        { type: "user", isSidechain: true, agentId: "a111", uuid: "h1", parentUuid: null, timestamp: "2027-03-04T09:00:31.000Z", message: { role: "user", content: "Count the trees" } },
        { type: "assistant", isSidechain: true, agentId: "a111", uuid: "h2", parentUuid: "h1", timestamp: "2027-03-04T09:00:32.000Z", message: { id: "hm1", model: "claude-opus-5-5", content: [{ type: "tool_use", id: "ht1", name: "Glob", input: { pattern: "**/*.tree" } }], stop_reason: "tool_use" } },
      ]),
    )
    const app = live.connect()
    app.frame(JSON.stringify(loadSample("chat.follow.request~helper").value).replace(/"sessionId":"[^"]*"/, '"sessionId":"s-main"').replace(/"helperId":"[^"]*"/, '"helperId":"a111"').replace(/"requestId":"[^"]*"/, '"requestId":"h-1"'))
    const a = (await soon(() => app.answer("h-1"))).ok as { entries: { kind: string; name?: string; args?: string; summary?: { text: string } }[] }
    // Its first words are its task, not the person's.
    assert.deepEqual(a.entries.map((e) => e.kind), ["tool"])
    assert.equal(a.entries[0]?.summary?.text, "Looked for **/*.tree")
    assert.equal(chats.holding, 1)
    fs.appendFileSync(hfile, jsonl([{ type: "user", isSidechain: true, uuid: "h3", parentUuid: "h2", timestamp: "2027-03-04T09:00:33.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "ht1", content: "a.tree" }] }, toolUseResult: { filenames: ["a.tree"] } }]))
    await chats.view({ sessionId: "s-main", helperId: "a111" })!.reader.readOnce()
    time.advance(150)
    const u = await soon(() => app.updates()[0])
    assert.deepEqual(u.conversation, { sessionId: "s-main", helperId: "a111" })
    // A helper is named with or without `agent-` before its id (PROTOCOL §11.17): the same file.
    const byFileName = await chats.page({ sessionId: "s-main", helperId: "agent-a111" }, 1e12, 50)
    assert.ok("ok" in byFileName)
    assert.deepEqual(byFileName.ok.entries.map((e) => e.kind), ["tool"])
    // Closed: after the linger, nothing reads it.
    app.close()
    time.advance(61_000)
    assert.equal(chats.holding, 0)
    assert.equal(folderWatches.count(), 0)
  } finally {
    chats.stop()
    await t.cleanup()
  }
})
