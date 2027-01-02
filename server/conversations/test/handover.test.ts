/**
 * The hand-over for the other agent (PROTOCOL 6.5): the words said, all of them or from one of the person's messages on, masked, within 120,000 characters.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { handover } from "../src/handover.ts"
import { HANDOVER } from "../src/limits.ts"
import { WentBack } from "../src/went-back.ts"
import { claudeSink, codexSink } from "./fixtures.ts"
import { handed, jsonl, readWhole, tempDir } from "./helpers.ts"

const T0 = Date.parse("2027-05-11T07:30:00.000Z")

/** A conversation of `n` exchanges, each question and answer `size` characters long. */
function exchanges(n: number, size: number): unknown[] {
  return Array.from({ length: n }, (_, i) => [
    { type: "user", uuid: `u${i}`, parentUuid: i ? `a${i - 1}` : null, timestamp: new Date(T0 + i * 60_000).toISOString(), message: { role: "user", content: `Bed ${i}: `.padEnd(size, "how deep ") } },
    { type: "assistant", uuid: `a${i}`, parentUuid: `u${i}`, message: { id: `m${i}`, content: [{ type: "text", text: `Answer ${i}: `.padEnd(size, "two spades ") }], stop_reason: "end_turn" } },
  ]).flat()
}

test("the person's and the agent's words in order, masked; what was gone back over, tool output and commands are not there", async () => {
  const t = await tempDir("handover")
  try {
    const at = { agent: "claude_code" as const, sessionId: "c", path: path.join(t.dir, "c.jsonl") }
    fs.writeFileSync(at.path, jsonl(claudeSink()))
    const h = await handed(at)
    assert.deepEqual([h.leftOutChars, h.begins.text], [0, "Mend the count in @src/rows.ts please"])
    assert.ok(h.text.startsWith("Said so far, with Claude Code:\n\nPerson:\nMend the count in @src/rows.ts please\n\nAgent:\nLooking.\n\n"))
    assert.ok(h.text.includes("Agent:\nMended. Shall I commit?"))
    assert.ok(!h.text.includes("Plan it"), "gone back over")
    assert.ok(h.text.endsWith("Agent:\nAgain.\n\n"))
    assert.ok(!/row 3 is short|make count/.test(h.text))
    const cx = { agent: "codex" as const, sessionId: "x", path: path.join(t.dir, "x.jsonl") }
    fs.writeFileSync(cx.path, jsonl(codexSink()))
    const hx = await handed(cx)
    assert.ok(hx.text.startsWith("Said so far, with Codex:\n\nPerson:\nMend the missing bar\n\nAgent:\nThe bar is there now. Anything else?"))
    assert.equal(hx.text.split("Mend the missing bar").length, 2, "it stands there one time")
    // A message is named by the id it has in the chat.
    for (const a of [at, cx]) {
      for (const m of (await readWhole(a)).deriver.entries().filter((e) => e.kind === "person")) assert.ok((await handed(a, { from: m.id })).text.split("Person:\n")[1]!.startsWith((m as { text: string }).text.slice(0, 20)))
    }
    assert.equal(await handover({ ...cx, path: path.join(t.dir, "nothing") }), null)
  } finally {
    await t.cleanup()
  }
})

test("from the message named on; one that is no message of the person's", async () => {
  const t = await tempDir("handover-from")
  try {
    const at = { agent: "claude_code" as const, sessionId: "f", path: path.join(t.dir, "f.jsonl") }
    fs.writeFileSync(at.path, jsonl(exchanges(5, 200)))
    const entries = (await readWhole(at)).deriver.entries()
    const mine = entries.filter((e) => e.kind === "person").map((e) => e.id)
    const all = await handed(at)
    assert.deepEqual([all.messages, all.begins.text.slice(0, 6), all.begins.cut, all.leftOutChars], [10, "Bed 0:", true, 0])
    const one = await handed(at, { from: mine[3]! })
    assert.deepEqual([one.messages, one.text.includes("Bed 3:"), one.text.includes("Bed 2:"), one.leftOutChars], [4, true, false, 0], "nothing of what was asked for is missing")
    const reply = entries.find((e) => e.kind === "reply")!
    for (const from of [reply.id, "L999.0", ""]) assert.equal(await handover(at, { from }), "no_message", from)
    // Gone back to a message through this server, which the file doesn't say yet: it and what followed are out.
    const wentBack = new WentBack()
    wentBack.set(at.path, mine[4]!, 10, T0)
    const back = await handed(at, { wentBack })
    assert.deepEqual([back.messages, back.text.includes("Bed 4:"), back.text.includes("Bed 3:")], [8, false, true])
    assert.equal(await handover(at, { wentBack, from: mine[4]! }), "no_message")
  } finally {
    await t.cleanup()
  }
})

test("within the limit: it begins with the earliest message from which all fits, and secrets are masked", async () => {
  const t = await tempDir("handover-big")
  try {
    const at = { agent: "claude_code" as const, sessionId: "b", path: path.join(t.dir, "b.jsonl") }
    const lines = exchanges(100, 2_400)
    lines.push({ type: "user", uuid: "last", parentUuid: "a99", message: { role: "user", content: `The key is sk-ant-${"Z".repeat(40)}` } })
    fs.writeFileSync(at.path, jsonl(lines))
    const h = await handed(at)
    assert.ok(h.text.length <= HANDOVER && h.text.length > HANDOVER - 5_000, "one exchange more would not fit")
    assert.ok(h.leftOutChars > 300_000)
    assert.match(h.text, /^Said so far, with Claude Code:\n\nPerson:\nBed \d+:/)
    assert.ok(h.text.includes("Answer 99:") && !h.text.includes("ZZZZ"))
    assert.equal(h.text.split("Person:\n")[1]!.startsWith(h.begins.text.slice(0, 8)), true)
  } finally {
    await t.cleanup()
  }
})

test("a last message longer than all that may go along: its end goes, and what is left out is counted", async () => {
  const t = await tempDir("handover-long")
  try {
    const at = { agent: "claude_code" as const, sessionId: "l", path: path.join(t.dir, "l.jsonl") }
    fs.writeFileSync(at.path, jsonl(exchanges(2, 300)))
    const h = await handed(at, { limit: 200 })
    assert.deepEqual([h.text.length, h.messages], [200, 2])
    assert.ok(h.text.includes("\n\n…") && (await handed(at)).text.endsWith(h.text.slice(-60)))
    assert.ok(h.leftOutChars > 1_000)
  } finally {
    await t.cleanup()
  }
})
