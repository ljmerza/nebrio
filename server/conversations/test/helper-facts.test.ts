/**
 * What the conversation's own file doesn't say of a helper: that it became an isolated session, that nothing is heard of it any more,
 * what it did last and used (the board), and how far a workflow is.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { ChatEntry } from "../../codec/src/index.ts"
import { readBoardRow } from "../../../contract/ts/board.ts"
import { newContext } from "../../../contract/ts/read.ts"
import { BoardHelpers } from "../src/board.ts"
import type { ChatUpdate } from "../src/chat.ts"
import { Chats, ConversationFiles } from "../src/conversations.ts"
import { NAMELESS_HELPER, NAMELESS_WORKFLOW } from "../src/derive.ts"
import { BOARD_HELPERS, CHAT_LIMITS, HELPER_SILENT_LOOK_MS, HELPER_SILENT_MS, WORKFLOW_NAME, WORKFLOW_STAGE } from "../src/limits.ts"
import type { TurnedCall } from "../src/ports.ts"
import type { ConversationAt, Said, SaidHelper } from "../src/said.ts"
import { FakeTurned } from "./fakes.ts"
import { FakeTime, jsonl, tempDir, until } from "./helpers.ts"
import { Claude, Codex, put, sec } from "./work-lines.ts"

type Helper = Extract<ChatEntry, { kind: "helper" }>
type Workflow = Extract<ChatEntry, { kind: "workflow" }>

/** `agent-<id>` of a helper started in the background by the call `callId`. */
const started = (c: Claude, callId: string, id: string, what: string, s: number): Claude =>
  c.call(callId, "Agent", { description: what, prompt: "x", run_in_background: true }, s).result(callId, s, "Async agent launched successfully.", { isAsync: true, status: "async_launched", agentId: id, description: what })

function helperFile(at: ConversationAt, id: string, c: Claude, writtenAt?: number): string {
  c.extra = { isSidechain: true, agentId: id }
  const file = put(path.join(path.dirname(at.path), at.sessionId, "subagents"), "claude_code", c.lines.map((l) => ({ ...(l as object), ...c.extra })), `agent-${id}`).path
  if (writtenAt !== undefined) fs.utimesSync(file, writtenAt / 1000, writtenAt / 1000)
  return file
}

test("T-18.1 (the chat): a helper's entry says which isolated session did its work, by the call's own id, as in chat_update~turned-helpers", async () => {
  const t = await tempDir("turned")
  const time = new FakeTime()
  const turned = new FakeTurned()
  const want = (loadSample("chat_update~turned-helpers").value as { upserts: Helper[] }).upserts
  const c = new Claude().person("go", 0)
  want.forEach((h, i) => started(c, h.id, h.helperId, h.purpose.text, i + 1))
  started(c, "t9", "agent-t9", "An ordinary one", 9)
  const at = put(t.dir, "claude_code", c.lines)
  const chats = new Chats({ clock: time, timer: time, locate: () => ({ at }), turned })
  try {
    const got = new Map<string, Helper>()
    const updates: ChatUpdate[] = []
    const take = (entries: ChatEntry[]): void => {
      for (const e of entries) if (e.kind === "helper") got.set(e.helperId, e as Helper)
    }
    const a = await chats.follow({ sessionId: "s" }, undefined, { send: (u) => (updates.push(u), take(u.upserts)) })
    assert.ok("ok" in a)
    take(a.ok.entries)
    assert.ok([...got.values()].every((h) => h.turnedInto === undefined && h.state === "running"))
    for (const h of want) turned.set("s", h.id, { ...h.turnedInto, ...(h.endedAt !== undefined ? { endedAt: h.endedAt } : {}) })
    turned.set("another", "t9", { sessionId: "not-its-own" })
    time.advance(CHAT_LIMITS.joinMs)
    const kept = ({ helperId, purpose, state, endedAt, turnedInto }: Helper) => ({ helperId, purpose, state, endedAt, turnedInto })
    assert.deepEqual(want.map((h) => kept(got.get(h.helperId)!)), want.map(kept))
    assert.equal(got.get("agent-t9")!.turnedInto, undefined)
    // The record as it was handed back stands where the go-between's words would, masked and cut.
    turned.set("s", "t1", { sessionId: "c41e77a0-turned", outcome: "finished", record: `Done. Key sk-ant-${"Q".repeat(40)} ${"word ".repeat(200)}`, endedAt: sec(50) })
    time.advance(CHAT_LIMITS.joinMs)
    const { report, state } = got.get("agent-t1")!
    assert.deepEqual([state, report!.covered, report!.cut, report!.text.startsWith("Done. Key ⟦hidden⟧")], ["succeeded", true, true, true])
  } finally {
    chats.stop()
    assert.equal(turned.listeners, 0)
    await t.cleanup()
  }
})

test("T-18.1 (the chat): every outcome of a turned helper: only `finished` is done, an unknown one is not known", async () => {
  const states: [TurnedCall["outcome"], Helper["state"]][] = [
    [undefined, "running"], ["still_runs", "running"], ["asks", "running"], ["finished", "succeeded"], ["failed", "failed"], ["out_of_time", "failed"], ["refused", "failed"],
    ["not_started", "failed"], ["stopped", "stopped"], ["nobody_waited", "stopped"], ["not_known", "ended_unknown"], ["a_later_word" as never, "ended_unknown"],
  ]
  const t = await tempDir("turned-all")
  const time = new FakeTime()
  const turned = new FakeTurned()
  // Whatever the go-between itself came to: its end says nothing of the session's.
  const at = put(t.dir, "claude_code", started(new Claude().person("go", 0), "c", "h", "x", 1).notice("h", "completed", "Agent completed", 5).lines)
  const chats = new Chats({ clock: time, timer: time, locate: () => ({ at }), turned })
  try {
    for (const [outcome, state] of states) {
      turned.set("s", "c", { sessionId: "iso", ...(outcome ? { outcome } : {}) })
      time.advance(CHAT_LIMITS.joinMs)
      const page = await chats.page({ sessionId: "s" }, 1e12, 50)
      assert.ok("ok" in page)
      const h = page.ok.entries.find((e) => e.kind === "helper") as Helper
      // A word the contract hasn't would keep the whole page back: it stays here with what holds it.
      const said = outcome === ("a_later_word" as never) ? undefined : { sessionId: "iso", ...(outcome ? { outcome } : {}) }
      assert.deepEqual([h.state, h.turnedInto], [state, said], String(outcome))
      assert.equal(h.endedAt === undefined, state === "running", String(outcome))
    }
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

test("a helper nothing is heard of for a minute, whose agent has gone, ended nobody knows how; when it speaks again that is taken back", async () => {
  assert.equal(HELPER_SILENT_MS, 60_000)
  const t = await tempDir("silent")
  const time = new FakeTime()
  time.t = sec(100)
  let runs: boolean | undefined = true
  const at = put(t.dir, "claude_code", started(new Claude().person("go", 0), "c", "h", "Look round", 1).lines)
  const file = helperFile(at, "h", new Claude("h").person("do", 1).say("Reading.", 60), sec(60))
  const o = { clock: time, timer: time, agentRuns: () => runs }
  const files = new ConversationFiles(o)
  const chats = new Chats({ ...o, locate: () => ({ at }) })
  try {
    let said: Said | undefined
    let shown: Helper | undefined
    files.watch(at, (s) => void (said = s))
    const a = await chats.follow({ sessionId: "s" }, undefined, { send: (u) => void (shown = (u.upserts.find((e) => e.kind === "helper") as Helper | undefined) ?? shown) })
    assert.ok("ok" in a)
    shown = a.ok.entries.find((e) => e.kind === "helper") as Helper
    await until(() => said !== undefined, "the first word")
    /** Time passes; whoever looks at files gets to do so. */
    const pass = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0; left -= HELPER_SILENT_LOOK_MS / 2) {
        time.advance(Math.min(left, HELPER_SILENT_LOOK_MS / 2))
        await new Promise((r) => setTimeout(r, 6))
      }
      time.advance(300)
    }
    // As long as the agent's program runs, a helper may take its time; and when nobody knows whether it does.
    await pass(HELPER_SILENT_MS + HELPER_SILENT_LOOK_MS)
    runs = undefined
    await pass(HELPER_SILENT_LOOK_MS * 2)
    assert.deepEqual([said!.helpers[0]!.state, shown!.state], ["running", "running"])
    // The agent has gone, but something was written a moment ago.
    fs.utimesSync(file, time.now() / 1000, time.now() / 1000)
    const wrote = time.now()
    runs = false
    await pass(HELPER_SILENT_MS - HELPER_SILENT_LOOK_MS)
    assert.deepEqual([said!.helpers[0]!.state, shown!.state], ["running", "running"])
    await pass(HELPER_SILENT_LOOK_MS * 2)
    await until(() => (time.advance(300), said!.helpers[0]!.state === "ended_unknown" && shown!.state === "ended_unknown"), "the list and the chat")
    assert.equal(said!.helpers[0]!.signOfLifeAt, wrote)
    assert.equal(shown!.endedAt, undefined, "when it ended isn't known either")
    // It wasn't gone after all.
    fs.appendFileSync(at.path, jsonl(new Claude("n").notice("h", "completed", "Agent completed", 9999).lines))
    await until(() => (time.advance(300), said!.helpers[0]!.state === "succeeded" && shown!.state === "succeeded"), "its end")
  } finally {
    chats.stop()
    files.stop()
    await t.cleanup()
  }
})

test("chat_update~helper-with-what-it-used: a sub-agent's entry has its kind, and what it used in all once it is over", async () => {
  const t = await tempDir("used")
  const time = new FakeTime()
  const want = (loadSample("chat_update~helper-with-what-it-used").value as { upserts: Helper[] }).upserts[0]!
  const c = new Claude().person("go", 0).call(want.id, "Agent", { description: want.purpose.text, prompt: "x", subagent_type: want.helperType }, 1)
  c.result(want.id, 9, want.report!.text, { status: "completed", agentId: want.helperId, content: [{ type: "text", text: want.report!.text }], totalTokens: want.tokens, totalToolUseCount: want.toolUses })
  const at = put(t.dir, "claude_code", c.lines)
  const chats = new Chats({ clock: time, timer: time, locate: () => ({ at }) })
  const now = async (): Promise<Helper> => {
    const page = await chats.page({ sessionId: "s" }, 1e12, 50)
    assert.ok("ok" in page)
    return page.ok.entries.find((e) => e.kind === "helper") as Helper
  }
  const facts = ({ helperType, tokens, toolUses }: Helper) => ({ helperType, tokens, toolUses })
  try {
    assert.ok("ok" in (await chats.follow({ sessionId: "s" }, undefined, { send: () => {} })))
    assert.deepEqual(facts(await now()), facts(want))
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

test("chat_update~helper-without-beginning: a helper's entry names no beginning where the file has none, not even once its end is known", async () => {
  const t = await tempDir("no-start")
  const time = new FakeTime()
  const x = new Codex().meta().start(0).ev(7, { type: "agent_message", message: "I ask a helper." })
  // Codex's own line about it, of a version that wrote no times.
  x.lines.push({ type: "event_msg", payload: { type: "sub_agent_activity", agent_thread_id: "h-1", agent_path: "/root/reader", kind: "started" } })
  const at = put(t.dir, "codex", x.lines)
  const chats = new Chats({ clock: time, timer: time, locate: () => ({ at }) })
  try {
    let shown: Helper | undefined
    const take = (entries: ChatEntry[]): void => entries.forEach((e) => e.kind === "helper" && (shown = e as Helper))
    const a = await chats.follow({ sessionId: "s" }, undefined, { send: (u) => take(u.upserts) })
    assert.ok("ok" in a)
    take(a.ok.entries)
    assert.deepEqual([shown!.state, "startedAt" in shown!], ["running", false])
    fs.appendFileSync(at.path, jsonl([{ type: "event_msg", timestamp: new Date(sec(9)).toISOString(), payload: { type: "sub_agent_activity", agent_thread_id: "h-1", agent_path: "/root/reader", kind: "interrupted" } }]))
    await until(() => (time.advance(CHAT_LIMITS.joinMs), shown!.state !== "running"), "its end")
    assert.deepEqual([shown!.endedAt, "startedAt" in shown!], [sec(9), false])
    const [want] = (loadSample("chat_update~helper-without-beginning").value as { upserts: Helper[] }).upserts
    assert.equal("startedAt" in want!, false)
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

test("a workflow without a name has a word of its own; a long name and stage are cut, a secret in them covered; whoever follows sees it move", async () => {
  const t = await tempDir("workflow-words")
  const time = new FakeTime()
  const run = (c: Claude, id: string, name: string | undefined, s: number) =>
    c.call(`c-${id}`, "Workflow", {}, s).result(`c-${id}`, s, "Workflow launched in background.", { status: "async_launched", taskId: `task-${id}`, taskType: "local_workflow", ...(name !== undefined ? { workflowName: name } : {}), runId: id })
  const c = new Claude().person("go", 0)
  run(c, "wf_1", undefined, 1)
  run(c, "wf_2", `slow-start sk-ant-${"Q".repeat(40)} ${"n".repeat(300)}`, 2)
  const at = put(t.dir, "claude_code", c.lines)
  const chats = new Chats({ clock: time, timer: time, locate: () => ({ at }) })
  try {
    const got = new Map<string, Workflow>()
    const take = (entries: ChatEntry[]): void => entries.forEach((e) => e.kind === "workflow" && got.set((e as Workflow).runId, e as Workflow))
    const journal = path.join(t.dir, "s", "subagents", "workflows", "wf_1", "journal.jsonl")
    fs.mkdirSync(path.dirname(journal), { recursive: true })
    const a = await chats.follow({ sessionId: "s" }, undefined, { send: (u) => take(u.upserts) })
    assert.ok("ok" in a)
    take(a.ok.entries)
    assert.equal(got.get("wf_1")!.name, NAMELESS_WORKFLOW)
    const long = got.get("wf_2")!.name
    assert.ok(long.length <= WORKFLOW_NAME && long.startsWith("slow-start ⟦hidden⟧") && long.endsWith("…"), long)
    fs.writeFileSync(journal, jsonl([{ type: "started", key: "k", agentId: "a1", phase: `Measure ${"p".repeat(300)}` }]))
    await until(() => (time.advance(CHAT_LIMITS.joinMs), got.get("wf_1")!.running === 1), "its stage")
    assert.ok(got.get("wf_1")!.stage.startsWith("Measure ") && got.get("wf_1")!.stage.length <= WORKFLOW_STAGE)
  } finally {
    chats.stop()
    await t.cleanup()
  }
})

// ---------------------------------------------------------------- the board

const usage = (input: number, output: number) => ({ input_tokens: input, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: output })

test("TS-34: a helper's row on the board shows the line its own chat shows last, covered and cut, and nothing of an output or a file", async () => {
  const t = await tempDir("board")
  try {
    const key = `sk-ant-${"Q".repeat(40)}`
    const main = new Claude().person("go", 0)
    started(main, "c1", "h1", `Try the key ${key}`, 1)
    started(main, "c2", "h2", "Read", 2)
    started(main, "c3", "h3", "Say", 3)
    started(main, "c4", "h4", "Nothing yet", 4)
    const at = put(t.dir, "claude_code", main.lines)
    helperFile(at, "h1", new Claude("h1").person("do", 1).call("x", "Bash", { command: `curl -H "x-api-key: ${key}" ${"a".repeat(400)}` }, 2).result("x", 3, "PLANTED-OUTPUT", { stdout: "PLANTED-OUTPUT", stderr: "" }))
    helperFile(at, "h2", new Claude("h2").person("do", 1).call("x", "Read", { file_path: "/w/orchard/organ/blower.py" }, 2).result("x", 3, "PLANTED-FILE", { type: "text", file: { filePath: "/w/orchard/organ/blower.py", content: "PLANTED-FILE", numLines: 1 } }))
    helperFile(at, "h3", new Claude("h3").person("do", 1).call("x", "Bash", { command: "ls" }, 2).result("x", 3, "", {}).say(`\n**Two** things.\nThe second line.`, 4))
    const files = new ConversationFiles({ clock: new FakeTime(), timer: new FakeTime() })
    const { rows } = await new BoardHelpers().rows(at, (await files.look(at))!.helpers)
    const by = new Map(rows.map((r) => [r.helperId, r]))
    const h1 = by.get("h1")!
    assert.ok(h1.name.covered && h1.last!.covered && h1.last!.cut && h1.last!.text.startsWith("Ran curl"))
    assert.equal(by.get("h2")!.last!.text, "Read organ/blower.py")
    assert.equal(by.get("h3")!.last!.text, "**Two** things.")
    assert.equal(by.get("h4")!.last, undefined, "nothing read yet")
    const all = JSON.stringify(rows)
    for (const word of ["QQQQ", "PLANTED"]) assert.ok(!all.includes(word), word)
  } finally {
    await t.cleanup()
  }
})

test("the board's helpers: those at work first, then the newest; with parent, tokens and a price only where all of it is known; so many and no more", async () => {
  const t = await tempDir("board-rows")
  try {
    const reply = (id: string, model: string, tokens: number) => ({ type: "assistant", uuid: id, timestamp: new Date(sec(5)).toISOString(), message: { id, model, content: [{ type: "text", text: "x" }], usage: usage(tokens, tokens) } })
    const at = put(t.dir, "claude_code", new Claude().person("go", 0).lines)
    const file = helperFile(at, "a", new Claude("a").raw(reply("m1", "claude-opus-5-6", 1000)).raw(reply("m1", "claude-opus-5-6", 1000)))
    helperFile(at, "b", new Claude("b").raw(reply("m1", "claude-opus-5-6", 1000)).raw(reply("m2", "claude-opus-9-9", 1000)))
    const h = (helperId: string, more: Partial<SaidHelper>): SaidHelper => ({ helperId, purpose: helperId, parent: "s", state: "running", startedAt: sec(1), ...more })
    const helpers = [h("old", { state: "succeeded", startedAt: sec(1), endedAt: sec(2) }), h("a", { startedAt: sec(3) }), h("new", { state: "ended_unknown", startedAt: undefined, signOfLifeAt: sec(4), parent: "a" }), h("b", { startedAt: sec(6) })]
    const board = new BoardHelpers()
    const { rows, total } = await board.rows(at, helpers)
    assert.equal(total, 4)
    assert.deepEqual(rows.map((r) => r.helperId), ["b", "a", "old", "new"])
    for (const r of rows) assert.ok(readBoardRow(JSON.parse(JSON.stringify(r)), "row", newContext()))
    assert.deepEqual(rows[1], { kind: "helper", helperId: "a", name: { text: "a", cut: false, covered: false, cleaned: false }, state: "running", startedAt: sec(3), last: { text: "x", cut: false, covered: false, cleaned: false }, use: { tokens: 2000, microUsd: 24_000 } })
    assert.deepEqual(rows[0]!.use, { tokens: 4000 }, "a part without a price: no price")
    assert.deepEqual([rows[3]!.parent, rows[3]!.use], ["a", undefined])
    // As in the sample: when it began isn't known, so the row doesn't say it.
    const bare = (loadSample("session.board.answer~helper-without-beginning").value as { ok: { rows: object[] } }).ok.rows[1]!
    assert.deepEqual(Object.keys(rows[3]!).sort(), Object.keys(bare).sort())
    assert.deepEqual((await board.rows(at, helpers, { paidElsewhere: true })).rows[1]!.use, { tokens: 2000 })
    // Read again once it has grown.
    fs.appendFileSync(file, jsonl([reply("m3", "claude-opus-5-6", 1)]))
    assert.equal((await board.rows(at, helpers)).rows[1]!.use!.tokens, 2002)
    const many = Array.from({ length: BOARD_HELPERS + 5 }, (_, i) => h(`n${i}`, { startedAt: undefined }))
    const all = await board.rows(at, many)
    assert.deepEqual([all.rows.length, all.total, "startedAt" in all.rows[0]!], [BOARD_HELPERS, BOARD_HELPERS + 5, false])
    assert.equal(NAMELESS_HELPER, "A sub-agent")
  } finally {
    await t.cleanup()
  }
})
