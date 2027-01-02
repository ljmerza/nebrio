/**
 * What a session used (`session.use`): tokens with helpers, each reply once; memory share; cost when said.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { BoardHelpers } from "../src/board.ts"
import { readUse } from "../src/use.ts"
import { codexSink } from "./fixtures.ts"
import { jsonl, tempDir } from "./helpers.ts"

const usage = (input: number, read: number, write: number, output: number) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output })

test("Claude Code: each reply counted once (its largest counts), helpers included, memory from the last reply, cost when Claude Code said it", async () => {
  const t = await tempDir("use-claude")
  try {
    const file = path.join(t.dir, "s1.jsonl")
    const a = (uuid: string, id: string, u: Record<string, number>, extra: Record<string, unknown> = {}) => ({ type: "assistant", uuid, timestamp: "2027-03-04T09:00:00.000Z", message: { id, model: "claude-opus-5-5", content: [{ type: "text", text: "x" }], usage: u }, ...extra })
    fs.writeFileSync(
      file,
      jsonl([
        { type: "user", uuid: "u", message: { role: "user", content: "hi" } },
        // One reply over three lines: the counts repeat and grow.
        a("a1", "m1", usage(100, 1000, 500, 5)),
        a("a2", "m1", usage(100, 1000, 500, 40)),
        a("a3", "m1", usage(100, 1000, 500, 40)),
        a("a4", "m2", usage(10, 150_000, 0, 60)),
        { type: "cost-state", totalCostUSD: 0.86 },
      ]),
    )
    const hdir = path.join(t.dir, "s1", "subagents")
    fs.mkdirSync(path.join(hdir, "workflows", "wf_1"), { recursive: true })
    fs.writeFileSync(path.join(hdir, "agent-h1.jsonl"), jsonl([a("h1", "hm1", usage(7, 70, 700, 7), { isSidechain: true })]))
    fs.writeFileSync(path.join(hdir, "workflows", "wf_1", "agent-h2.jsonl"), jsonl([a("h2", "hm2", usage(3, 30, 300, 3), { isSidechain: true })]))
    fs.writeFileSync(path.join(hdir, "agent-h1.meta.json"), "{}")
    const use = await readUse({ agent: "claude_code", sessionId: "s1", path: file }, { usesPlanWindows: true, readAt: 42 })
    assert.deepEqual(use, {
      memory: { kind: "share", percent: 75, certain: false },
      tokens: { fresh: 120, written: 1500, reread: 151_100, output: 110 },
      cost: { amount: { microUsd: 860_000 }, saidByAgent: true, partlyUnpriced: false },
      usesPlanWindows: true,
      readAt: 42,
    })
  } finally {
    await t.cleanup()
  }
})

test("Claude Code: what was spent before a copy was made isn't the copy's own, nor what a helper that is a fork was given its helper's", async () => {
  const t = await tempDir("use-copied")
  try {
    const at = { agent: "claude_code" as const, sessionId: "s2", path: path.join(t.dir, "s2.jsonl") }
    const helpers = path.join(t.dir, "s2", "subagents")
    const said = (uuid: string, id: string, u: Record<string, number>, extra: Record<string, unknown> = {}) => ({ type: "assistant", uuid, message: { id, model: "claude-opus-5-5", content: [{ type: "text", text: "x" }], usage: u }, ...extra })
    const copied = said("c1", "old", usage(40, 100_000, 900, 30), { forkedFrom: { sessionId: "s1", messageUuid: "a1" } })
    const read = () => readUse(at, { usesPlanWindows: true, readAt: 1 })
    fs.writeFileSync(at.path, jsonl([copied]))
    const first = await read()
    assert.equal(first?.tokens, undefined, "nothing was spent here yet")
    assert.deepEqual(first?.memory, { kind: "share", percent: 50, certain: false }, "but the memory is as full as the original's")
    assert.equal(first?.costUnsaid, "no_price")

    fs.writeFileSync(at.path, jsonl([copied, said("a2", "new", usage(1, 20, 300, 4_000))]))
    fs.mkdirSync(helpers, { recursive: true })
    // Its beginning is its parent's: the copied reply, now without a mark, and the session's own.
    fs.writeFileSync(path.join(helpers, "agent-f1.jsonl"), jsonl([said("h1", "old", usage(40, 100_000, 900, 30)), said("h2", "new", usage(1, 20, 300, 4_000)), said("h3", "forks", usage(5, 50, 500, 5))].map((l) => ({ ...l, isSidechain: true, agentId: "f1" }))))
    fs.writeFileSync(path.join(helpers, "agent-f1.meta.json"), JSON.stringify({ agentType: "fork", description: "Prune", isFork: true, spawnDepth: 1 }))
    assert.deepEqual((await read())?.tokens, { fresh: 6, written: 800, reread: 70, output: 4_005 })
    const { rows } = await new BoardHelpers().rows(at, [{ helperId: "f1", purpose: "Prune", state: "succeeded" }])
    assert.equal(rows[0]?.use?.tokens, 560, "the row has what the fork itself used")
  } finally {
    await t.cleanup()
  }
})

test("Claude Code: just after condensing the memory can't be told; no cost said is no price; a missing file is null", async () => {
  const t = await tempDir("use-condensed")
  try {
    const file = path.join(t.dir, "s.jsonl")
    fs.writeFileSync(
      file,
      jsonl([
        { type: "assistant", uuid: "a", message: { id: "m", model: "claude-opus-5-5[1m]", content: [], usage: usage(1, 2, 3, 4) } },
        { type: "system", subtype: "compact_boundary", uuid: "b" },
      ]),
    )
    const use = await readUse({ agent: "claude_code", sessionId: "s", path: file }, { usesPlanWindows: false, readAt: 1 })
    assert.deepEqual(use?.memory, { kind: "unknown", why: "just_condensed" })
    assert.equal(use?.costUnsaid, "no_price")
    assert.equal(await readUse({ agent: "claude_code", sessionId: "none", path: path.join(t.dir, "none.jsonl") }, { usesPlanWindows: false, readAt: 1 }), null)
    const other = await readUse({ agent: "claude_code", sessionId: "s", path: file }, { usesPlanWindows: false, readAt: 1, paidElsewhere: true })
    assert.equal(other?.costUnsaid, "other_provider")
  } finally {
    await t.cleanup()
  }
})

test("Codex: running totals, its own window (certain), no cost", async () => {
  const t = await tempDir("use-codex")
  try {
    const file = path.join(t.dir, "x.jsonl")
    fs.writeFileSync(file, jsonl(codexSink()))
    const use = await readUse({ agent: "codex", sessionId: "x", path: file }, { usesPlanWindows: true, readAt: 9 })
    // After the sink's last token count the conversation was condensed.
    assert.deepEqual(use?.memory, { kind: "unknown", why: "just_condensed" })
    assert.deepEqual(use?.tokens, { fresh: 2400, written: 0, reread: 3000, output: 610 })
    assert.equal(use?.costUnsaid, "codex")
    // Before condensing: the share of its own window.
    const before = path.join(t.dir, "y.jsonl")
    fs.writeFileSync(before, jsonl(codexSink().slice(0, 23)))
    const u2 = await readUse({ agent: "codex", sessionId: "y", path: before }, { usesPlanWindows: true, readAt: 9 })
    assert.deepEqual(u2?.memory, { kind: "share", percent: 2, certain: true })
    // No counts at all: not known.
    const empty = path.join(t.dir, "z.jsonl")
    fs.writeFileSync(empty, jsonl(codexSink().slice(0, 1)))
    assert.deepEqual((await readUse({ agent: "codex", sessionId: "z", path: empty }, { usesPlanWindows: true, readAt: 9 }))?.memory, { kind: "unknown", why: "not_known" })
  } finally {
    await t.cleanup()
  }
})
