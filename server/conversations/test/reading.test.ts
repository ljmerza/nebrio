/**
 * Reading the agents' files into entries: every line kind of both agents, a day of each, the same entries
 * however the file arrives (whole, again, one byte at a time, random pieces), and newer or older versions.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { claudeSink, codexSink, CLAUDE_SINK_ENTRIES, CLAUDE_SINK_BEFORE_GOING_BACK, CODEX_SINK_ENTRIES } from "./fixtures.ts"
import { claudeDay, dayWithCodex } from "./days.ts"
import { assertReadable, brief, jsonl, plain, readGrowing, readWhole, seeded, tempDir } from "./helpers.ts"
import { readChatEntry } from "../../../contract/ts/chat.ts"
import { newContext } from "../../../contract/ts/read.ts"
import type { ConversationAt } from "../src/said.ts"
import { Claude, Codex, put } from "./work-lines.ts"
import { GO_ON_AFTER_LIMIT, GO_ON_AFTER_SIGN_IN } from "../src/going-on.ts"

test("who wrote what waits in Claude Code's queue? One of its notices, if it begins with a tag they have; else the person, a `<` at the beginning or not", async () => {
  const t = await tempDir("queued")
  try {
    const typed = ["<ul> has no end in list.html", "<fieldset>", "  <b>loud</b>", "Caveats first", "<task-notifications> is a table"]
    const notices = ["<task-notification>\n<task-id>b7</task-id>\n</task-notification>", " <system-reminder>x</system-reminder>", "[SYSTEM NOTIFICATION - NOT USER INPUT] x", "<local-command-stdout>x</local-command-stdout>"]
    const c = new Claude().person("go", 0)
    for (const content of [...typed, ...notices]) c.raw({ type: "queue-operation", operation: "enqueue", timestamp: "2027-05-11T07:30:00.000Z", content })
    assert.deepEqual((await readWhole(put(t.dir, "claude_code", c.lines))).said().queued.map((q) => q.text), typed)
  } finally {
    await t.cleanup()
  }
})

test("a message that leaves Claude Code's queue: only where the agent never got it does the chat say so, with its words", async () => {
  const t = await tempDir("queue-reasons")
  try {
    const waits = (content: string) => ({ type: "queue-operation", operation: "enqueue", timestamp: "2027-05-11T07:30:00.000Z", content })
    const leaves = (reason?: string, commandUuid?: string) => ({ type: "queue-operation", operation: "remove", timestamp: "2027-05-11T07:30:09.000Z", reason, commandUuid })
    const given = (prompt: string, source_uuid?: string) => ({ type: "attachment", timestamp: "2027-05-11T07:30:09.000Z", attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt, source_uuid } })
    const notice = "<task-notification>\n<task-id>b7</task-id>\n</task-notification>"
    const never = (why: string, words: string) => `The agent never read this. ${why}: “${words}”`
    const cases: [what: string, lines: object[], returned: (string | undefined)[], waiting: string[]][] = [
      ["taken up, its line first", [waits("prune the pears"), waits("then the figs"), leaves("absorbed_mid_turn", "u1"), given("prune the pears", "u1")], [], ["then the figs"]],
      ["taken up, the message first", [waits("prune the pears"), waits("then the figs"), given("prune the pears", "u1"), leaves("absorbed_mid_turn", "u1")], [], ["then the figs"]],
      ["taken up before a command that was there first", [waits("/compact"), waits("then the figs"), leaves("absorbed_mid_turn", "u1")], [], ["/compact"]],
      ["taken up out of its order", [waits("prune the pears"), waits("then the figs"), leaves("absorbed_mid_turn", "u1"), given("then the figs", "u1")], [], ["prune the pears"]],
      ["thrown away with the turn", [waits(notice), waits("prune the pears"), waits("then the figs"), leaves("cleared_on_cancel")], [never("It still waited when the turn was stopped", "prune the pears")], ["then the figs"]],
      ["turned away by a hook", [waits("prune the pears"), leaves("dropped_by_hook")], [never("A hook of yours turned it away", "prune the pears")], []],
      ["a notice that went to its helper", [waits("prune the pears"), waits(notice), leaves("delivered_to_agent")], [], ["prune the pears"]],
      ["a reason not known", [waits("prune the pears"), leaves("put_elsewhere")], [], []],
      ["no reason given", [waits("prune the pears"), leaves()], [], []],
      ["back into the box", [waits("prune the pears"), { type: "queue-operation", operation: "popAll", timestamp: "2027-05-11T07:30:09.000Z", content: "prune the pears" }], [undefined], []],
    ]
    for (const [what, lines, returned, waiting] of cases) {
      const c = new Claude().person("go", 0)
      for (const line of lines) c.raw(line)
      const r = await readWhole(put(t.dir, "claude_code", c.lines))
      assert.deepEqual(r.deriver.entries().flatMap((e) => (e.kind === "event" && e.what === "message_returned" ? [e.says] : [])), returned, what)
      assert.deepEqual(r.said().queued.map((q) => q.text), waiting, what)
    }
  } finally {
    await t.cleanup()
  }
})

test("Claude Code: every line kind gives the expected entries", async () => {
  const t = await tempDir("claude-sink")
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "c-sink", path: path.join(t.dir, "c-sink.jsonl") }
    fs.writeFileSync(at.path, jsonl(claudeSink()))
    const r = await readWhole(at)
    assert.deepEqual(r.deriver.entries().map(brief), CLAUDE_SINK_ENTRIES)
    assert.equal(r.damagedLines, 1, "only the damaged line is lost")
    const said = r.said()
    assert.equal(said.title?.text, "Mending the count")
    assert.equal(said.title?.source, "given")
    assert.equal(said.folder, "/w/orchard")
    assert.equal(said.agentVersion, "2.1.346")
    assert.deepEqual(said.leftFor, { sessionId: "c-next", how: "copied" })
    assert.deepEqual(said.todo, { now: "Reporting", next: [], later: 0 })
    assert.equal(said.helpers[0]?.state, "succeeded")
    assert.equal(said.helpers[0]?.tokens, 4100)
    assert.deepEqual(said.backgroundCommands.map((b) => b.id), ["b222"])
    assert.equal(said.turn.kind, "closed")
  } finally {
    await t.cleanup()
  }
})

test("Claude Code: before going back, the turns that were later gone back over", async () => {
  const t = await tempDir("claude-sink-49")
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "c-sink", path: path.join(t.dir, "c.jsonl") }
    fs.writeFileSync(at.path, jsonl(claudeSink().slice(0, 49)))
    const r = await readWhole(at)
    const late = r.deriver.entries().filter((e) => e.order >= 33000).map(brief)
    assert.deepEqual(late, CLAUDE_SINK_BEFORE_GOING_BACK)
    assert.equal(r.said().model, "claude-sonnet-5-5")
    assert.equal(r.said().wall, undefined, "the limit lifted")
  } finally {
    await t.cleanup()
  }
})

test("a chart is any MCP server's tool `chart` that is given a `spec`, of either agent; without one it is a step; its title is cleaned", async () => {
  const t = await tempDir("charts")
  try {
    const spec = { mark: "bar", data: [1, 2] }
    const calls = [["drawing", "chart", { title: "Tre\u202ees", spec }], ["another", "chart", { spec }], ["drawing", "chart", { title: "No spec" }], ["drawing", "charts", { spec }]] as const
    const c = new Claude().person("go", 0)
    const x = new Codex().meta().start(0)
    calls.forEach(([server, tool, args], i) => {
      c.call(`c${i}`, `mcp__${server}__${tool}`, args, i + 1).result(`c${i}`, i + 1, "ok")
      x.ev(i + 1, { type: "mcp_tool_call_end", call_id: `c${i}`, invocation: { server, tool, arguments: args }, result: { Ok: { content: [] } } })
    })
    for (const [agent, lines] of [["claude_code", c.lines], ["codex", x.lines]] as const) {
      const r = await readWhole(put(t.dir, agent, lines, agent))
      const got = r.deriver.entries().filter((e) => e.kind === "chart" || e.kind === "tool")
      assert.deepEqual(got.map((e) => e.kind), ["chart", "chart", "tool", "tool"], agent)
      assert.deepEqual(got.slice(0, 2).map((e) => e.kind === "chart" && [e.spec, e.fallback]), [[spec, "Chart: Tre⟨U+202E⟩es"], [spec, "A chart"]], agent)
    }
  } finally {
    await t.cleanup()
  }
})

test("Codex: every line kind gives the expected entries", async () => {
  const t = await tempDir("codex-sink")
  try {
    const at: ConversationAt = { agent: "codex", sessionId: "x-sink", path: path.join(t.dir, "rollout-x-sink.jsonl") }
    fs.writeFileSync(at.path, jsonl(codexSink()))
    const r = await readWhole(at)
    assert.deepEqual(r.deriver.entries().map(brief), CODEX_SINK_ENTRIES)
    assert.equal(r.damagedLines, 1)
    const said = r.said()
    assert.equal(said.mode, "on-request/workspace-write")
    assert.equal(said.model, "gpt-5.5")
    assert.equal(said.turn.kind === "closed" && said.turn.how, "wall")
    assert.equal(said.wall?.code, "usage_limit_exceeded")
    assert.deepEqual(said.todo, { now: "Sing", next: [], later: 0 })
  } finally {
    await t.cleanup()
  }
})

test("every entry read from the sinks and the days is one the codec reads back", async () => {
  const t = await tempDir("readable")
  try {
    const files: ConversationAt[] = []
    const c = path.join(t.dir, "c.jsonl")
    fs.writeFileSync(c, jsonl(claudeSink()))
    files.push({ agent: "claude_code", sessionId: "c", path: c })
    const x = path.join(t.dir, "x.jsonl")
    fs.writeFileSync(x, jsonl(codexSink()))
    files.push({ agent: "codex", sessionId: "x", path: x })
    for (const [agent, id, lines] of [["claude_code", "cd", claudeDay()], ["codex", "xd", dayWithCodex()]] as const) {
      const p = path.join(t.dir, `${id}.jsonl`)
      fs.writeFileSync(p, jsonl([...lines]))
      files.push({ agent, sessionId: id, path: p })
    }
    for (const at of files) {
      const r = await readWhole(at)
      assertReadable(plain(r.deriver.entries()))
      assert.equal(r.damagedLines, at.sessionId.endsWith("d") ? 0 : 1, path.basename(at.path))
    }
  } finally {
    await t.cleanup()
  }
})

test("a day at Claude Code's terminal: person's words told apart, steps joined to their results", async () => {
  const t = await tempDir("claude-day")
  try {
    const f = path.join(t.dir, "day.jsonl")
    fs.writeFileSync(f, jsonl(claudeDay()))
    const r = await readWhole({ agent: "claude_code", sessionId: "day", path: f })
    const b = r.deriver.entries().map(brief)
    assert.deepEqual(
      b.filter((x) => x.includes(" person[")).map((x) => x.replace(/^L\d+\.\d+ person\[terminal\] /, "")),
      ["hello", "throw the notes away", "write the trees down", "leave it running", "make a plan"],
    )
    assert.ok(b.some((x) => /tool Bash\/run failed "Ran rm notes.txt && echo gone" !Refused/.test(x)), "refused at the terminal")
    assert.ok(b.some((x) => /ask\/plan "Plant the orchard" plan_approved/.test(x)))
    assert.deepEqual(r.said().backgroundCommands.map((x) => x.command), ["sleep 600"])
    assert.equal(r.said().title?.text, "Orchard notes")
  } finally {
    await t.cleanup()
  }
})

test("a day at Codex's terminal: words told once, a turn's waiting for the person not counted", async () => {
  const t = await tempDir("codex-day")
  try {
    const f = path.join(t.dir, "day.jsonl")
    fs.writeFileSync(f, jsonl(dayWithCodex()))
    const r = await readWhole({ agent: "codex", sessionId: "day", path: f })
    const b = r.deriver.entries().map(brief)
    // Eight seconds with five of waiting for a yes; eleven with nine of waiting for an answer.
    assert.deepEqual(b.filter((x) => x.includes("turn_end")).map((x) => x.split(" ")[2]), ["3s", "2s"], b.join("\n"))
    assert.equal(b.filter((x) => x.includes("reply All done.")).length, 2)
    assert.equal(b.filter((x) => x.includes("person[")).length, 3)
    assert.equal(b.filter((x) => x.includes("event stopped")).length, 1)
  } finally {
    await t.cleanup()
  }
})

test("V-5: a Claude Code turn's seconds are its own working time (3 + 40 waiting + 2 minutes reads as five)", async () => {
  const t = await tempDir("turn-seconds")
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "timed", path: path.join(t.dir, "timed.jsonl") }
    const lines = [
      { type: "user", uuid: "a", parentUuid: null, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: "Do it" } },
      { type: "assistant", uuid: "b", parentUuid: "a", timestamp: "2027-03-04T09:45:00.000Z", message: { id: "m", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" } },
      // Claude Code's own count leaves out the forty minutes spent waiting for the person.
      { type: "system", subtype: "turn_duration", durationMs: 300_000, uuid: "c", parentUuid: "b", timestamp: "2027-03-04T09:45:00.100Z" },
    ]
    fs.writeFileSync(at.path, jsonl(lines))
    const r = await readWhole(at)
    assert.ok(r.deriver.entries().map(brief).includes("L2.0 turn_end 300s"))
  } finally {
    await t.cleanup()
  }
})

async function sameEverywhere(at: ConversationAt, bytes: Buffer, rand: () => number, byteByByte: boolean): Promise<void> {
  fs.writeFileSync(at.path, bytes)
  const whole = await readWhole(at)
  const want = plain(whole.deriver.entries())
  const wantSaid = JSON.stringify(whole.said())
  const again = await readWhole(at)
  assert.deepEqual(plain(again.deriver.entries()), want, "read again")
  if (byteByByte) {
    const byByte = await readGrowing(at, bytes, 1)
    assert.deepEqual(plain(byByte.deriver.entries()), want, "grown one byte at a time")
    assert.equal(JSON.stringify(byByte.said()), wantSaid)
  }
  const random = await readGrowing(at, bytes, () => 1 + Math.floor(rand() * (byteByByte ? 200 : 3000)))
  assert.deepEqual(plain(random.deriver.entries()), want, "grown in random pieces")
  assert.equal(JSON.stringify(random.said()), wantSaid)
}

test("the same entries, ids and order whether read whole, again, one byte at a time or in random pieces", async () => {
  const { rand } = seeded("growth")
  const t = await tempDir("growth")
  try {
    // Every line kind, and a day of each agent: one byte at a time and in random pieces, cut anywhere.
    await sameEverywhere({ agent: "claude_code", sessionId: "c", path: path.join(t.dir, "c.jsonl") }, Buffer.from(jsonl(claudeSink())), rand, true)
    await sameEverywhere({ agent: "codex", sessionId: "x", path: path.join(t.dir, "x.jsonl") }, Buffer.from(jsonl(codexSink())), rand, true)
    await sameEverywhere({ agent: "claude_code", sessionId: "c2", path: path.join(t.dir, "c2.jsonl") }, Buffer.from(jsonl(claudeDay())), rand, true)
    await sameEverywhere({ agent: "codex", sessionId: "x2", path: path.join(t.dir, "x2.jsonl") }, Buffer.from(jsonl(dayWithCodex())), rand, true)
  } finally {
    await t.cleanup()
  }
})

test("a reply written over several lines is one entry, growing; text after a step starts a new reply", async () => {
  const t = await tempDir("parts")
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "p", path: path.join(t.dir, "p.jsonl") }
    const a = (uuid: string, parent: string, content: unknown[], stop: string | null = null) => ({
      type: "assistant",
      uuid,
      parentUuid: parent,
      timestamp: "2027-03-04T09:00:01.000Z",
      message: { id: "m1", model: "claude-opus-5-5", content, stop_reason: stop },
    })
    const lines = [
      { type: "user", uuid: "u", parentUuid: null, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: "Go" } },
      a("a1", "u", [{ type: "text", text: "First part." }]),
      a("a2", "a1", [{ type: "text", text: "Second part." }]),
      a("a3", "a2", [{ type: "tool_use", id: "t", name: "Glob", input: { pattern: "*.ts" } }]),
      { type: "user", uuid: "r", parentUuid: "a3", timestamp: "2027-03-04T09:00:02.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "a.ts" }] }, toolUseResult: { filenames: ["a.ts"] } },
      a("a4", "r", [{ type: "text", text: "After the step." }]),
    ]
    fs.writeFileSync(at.path, jsonl(lines))
    const r = await readWhole(at)
    assert.deepEqual(r.deriver.entries().map(brief), [
      "L0.0 person[terminal] Go",
      "L1.0 reply First part.\n\nSecond part.",
      'L3.0 tool Glob/search succeeded "Looked for *.ts"',
      "L5.0 reply(writing) After the step.",
    ])
  } finally {
    await t.cleanup()
  }
})

test("newer and older versions — missing fields, unknown kinds and fields, damaged lines cost only themselves", async () => {
  const t = await tempDir("versions")
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "v", path: path.join(t.dir, "v.jsonl") }
    const lines: unknown[] = [
      { type: "user", message: { role: "user", content: "No uuid, no time, no version" } },
      { type: "assistant", message: { content: [{ type: "text", text: "No id, no model, no stop reason" }] } },
      { type: "assistant", message: { id: "x", content: [{ type: "tool_use", name: "Bash" }] } }, // a call without an id
      { type: "assistant", message: { id: "y", content: "not a list" } },
      { type: "assistant", message: null },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "never-called", content: 5 }] } },
      { type: "system", subtype: "turn_duration", durationMs: "soon" },
      { type: "brand-new-kind", payload: { deep: [1, 2, 3] } },
      { type: "assistant", message: { id: "z", content: [{ type: "hologram", data: "…" }, { type: "text", text: "Still read", newField: true }] }, extraField: { a: 1 } },
      "[1,2,3]",
      "null",
      '"a string"',
      "{ broken",
      "",
      { type: "user", message: { role: "user", content: "Last words" }, timestamp: "not a time" },
    ]
    fs.writeFileSync(at.path, jsonl(lines))
    const r = await readWhole(at)
    assert.deepEqual(r.deriver.entries().map(brief), [
      "L0.0 person[terminal] No uuid, no time, no version",
      "L1.0 reply No id, no model, no stop reason",
      // A turn's end whose time isn't a number still ends the turn.
      "L6.0 turn_end",
      "L8.0 reply Still read",
      "L14.0 person[terminal] Last words",
    ])
    assert.equal(r.damagedLines, 4)
    // And Codex.
    const cx: ConversationAt = { agent: "codex", sessionId: "w", path: path.join(t.dir, "w.jsonl") }
    fs.writeFileSync(
      cx.path,
      jsonl([
        { type: "event_msg", payload: { type: "user_message" } },
        { type: "event_msg", payload: { type: "user_message", message: "Words" } },
        { type: "event_msg" },
        { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: "{not json", call_id: "c" } },
        { type: "response_item", payload: { type: "function_call_output", call_id: "c", output: [{ type: "input_text", text: "Process exited with code 0\nOutput:\nok" }] } },
        { type: "event_msg", payload: { type: "item_completed", item: { type: "SomethingNew", id: "n" } } },
        { type: "event_msg", payload: { type: "agent_message", message: "Reply" } },
        { type: "event_msg", payload: { type: "task_complete" } },
      ]),
    )
    const rc = await readWhole(cx)
    assert.deepEqual(rc.deriver.entries().map(brief), [
      "L1.0 person[terminal] Words",
      'L3.0 tool exec_command/run succeeded "Ran a command" exit=0 out="ok"',
      "L6.0 reply Reply",
      "L7.0 turn_end",
    ])
  } finally {
    await t.cleanup()
  }
})

test("the server's own word to go on is shown as that, with either agent, and never as the person's message", async () => {
  const t = await tempDir("going-on")
  try {
    for (const [name, lines] of [
      ["a", new Claude().person("Mend it", 0).say("I began", 1).person(GO_ON_AFTER_LIMIT, 60).say("Mended", 61, "end_turn").lines],
      ["b", new Claude().person(` ${GO_ON_AFTER_SIGN_IN}\n`, 0).say("Mended", 1, "end_turn").person("Thanks", 9).lines],
      // Codex writes the same words down as its person's too.
      ["c", null],
      ["d", new Claude().person("Mend it", 0).add("assistant", 1, { isApiErrorMessage: true, error: "rate_limit", message: { id: "e", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit · resets 3pm" }], stop_reason: "stop_sequence" } }).person(GO_ON_AFTER_LIMIT, 60).say("Mended", 61, "end_turn").lines],
    ] as [string, unknown[] | null][]) {
      const at = lines ? put(t.dir, "claude_code", lines, name) : put(t.dir, "codex", new Codex().meta().start(0).ev(0, { type: "user_message", message: "Mend it" }).end(1).start(60).ev(60, { type: "user_message", message: GO_ON_AFTER_LIMIT }).end(61).lines, name)
      const r = await readWhole(at)
      const all = r.deriver.entries()
      assert.equal(all.filter((e) => e.kind === "event" && e.what === "started_again").length, 1)
      // Why it had stopped is said only where the conversation tells: that text also goes after an outage.
      assert.equal((all.find((e) => e.kind === "event" && e.what === "started_again") as { says?: string } | undefined)?.says, name === "b" ? "You are signed in again, and it continued" : name === "d" ? "The limit reset, and it continued" : undefined)
      assert.ok(!all.some((e) => e.kind === "person" && /cut off/.test(e.text)))
      assert.equal(r.said().firstMessage, name === "b" ? "Thanks" : "Mend it")
    }
  } finally {
    await t.cleanup()
  }
})

test("V-42: an entry of a kind the app doesn't know is read by the codec as unrecognised, and the rest stays", () => {
  const ctx = newContext("tolerant")
  const r = readChatEntry({ kind: "hologram", id: "L9.0", order: 9000 }, "entry", ctx) as unknown as Record<string, unknown>
  assert.equal(r.unrecognised, true)
  assert.equal(r.rawKind, "hologram")
  const known = readChatEntry({ kind: "reply", id: "L10.0", order: 10000, markdown: "Hi", writing: false }, "entry", ctx) as unknown as Record<string, unknown>
  assert.equal(known.markdown, "Hi")
})
