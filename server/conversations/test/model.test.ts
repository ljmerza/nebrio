/**
 * Whether a session's model is the standard one or was chosen by hand, as the
 * record says it (PROTOCOL §11.7, DESIGN §10.7); the models known, their families, and what a session on one used.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { ConversationFiles } from "../src/conversations.ts"
import { costOf, modelFacts, modelFrom } from "../src/models.ts"
import type { Said } from "../src/said.ts"
import { readUse } from "../src/use.ts"
import { codexSink } from "./fixtures.ts"
import { FakeTime, readGrowing, tempDir } from "./helpers.ts"
import { Claude, Codex, put, sec } from "./work-lines.ts"

const time = new FakeTime()
const files = new ConversationFiles({ clock: time, timer: time })

async function said(lines: unknown[], agent: "claude_code" | "codex" = "claude_code"): Promise<Said> {
  const t = await tempDir("model")
  try {
    return (await files.look(put(t.dir, agent, lines)))!
  } finally {
    await t.cleanup()
  }
}
/** The newer form: a system line of kind `local_command`. */
const setBy = (c: Claude, text: string, s: number, more: Record<string, unknown> = {}) => c.add("system", s, { subtype: "local_command", content: text, level: "info", isMeta: false, ...more })
/** The older form: the command and what it printed, each in a user line. */
const typed = (c: Claude, text: string, s: number, more: Record<string, unknown> = {}) =>
  c
    .add("user", s, { message: { role: "user", content: "<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>" } })
    .add("user", s, { message: { role: "user", content: `<local-command-stdout>${text}</local-command-stdout>` }, ...more })

test("T-4.1: each `Set model to` line there is: the standard one, or by hand; what isn't one says nothing", async () => {
  const cases: [string, "by_hand" | "standard" | undefined][] = [
    ["Set model to Opus 5.6 (default)", "standard"],
    ["Set model to `Opus 5.6 (claude-opus-5-6)` (default)", "standard"],
    ["Set model to \u001b[1mOpus 5.6 (default)\u001b[22m", "standard"],
    ["Set model to **Default (recommended)**", "standard"],
    ["Set model to `Default (recommended)` for this session", "standard"],
    ["Set model to opus", "by_hand"],
    ["Set model to `Opus 5.5 (claude-opus-5-5)` for this session", "by_hand"],
    // Chosen by hand, and kept for later sessions: that is still a choice.
    ["Set model to `Sonnet 5.6 (claude-sonnet-5-6)` and saved as your default for new sessions", "by_hand"],
    // The effort's default isn't the model's.
    ["Set model to Sonnet 5.6 with medium effort (default)", "by_hand"],
    ["Set model to my-defaults", "by_hand"],
    ["Kept model as Opus 5.6 (default)", undefined],
    ["Session renamed to: Set model to Opus 5.6 (default)", undefined],
    ["Set model to", undefined],
  ]
  for (const [text, want] of cases) {
    const wrapped = `<local-command-stdout>${text}</local-command-stdout>`
    assert.equal((await said(setBy(new Claude().person("go", 0), text, 5).lines)).modelChosen?.from, want, `bare: ${text}`)
    assert.equal((await said(setBy(new Claude().person("go", 0), wrapped, 5).lines)).modelChosen?.from, want, `tagged: ${text}`)
    assert.equal((await said(typed(new Claude().person("go", 0), text, 5).lines)).modelChosen?.from, want, `older: ${text}`)
  }
  assert.deepEqual((await said(setBy(new Claude(), "Set model to `Opus 5.6 (claude-opus-5-6)` (default)", 5).lines)).modelChosen, { from: "standard", model: "claude-opus-5-6", at: sec(5) })
  assert.equal("modelChosen" in (await said(new Claude().person("go", 0).say("hi", 1, "end_turn").lines)), false, "no such line: nothing is said")
  assert.equal((await said(setBy(new Claude(), "<local-command-stderr>Set model to Opus 5.6 (default)</local-command-stderr>", 5).lines)).modelChosen, undefined, "it failed")
})

test("T-4.1: the latest line counts, across a restart, a going back and a condensing; the same when read byte by byte", async () => {
  const c = new Claude().person("go", 0)
  setBy(c, "Set model to Sonnet 5.6", 1)
  setBy(c, "Set model to Opus 5.6 (default)", 2)
  assert.equal((await said(c.lines)).modelChosen?.from, "standard")
  setBy(c, "Set model to Haiku 5.5", 3)
  c.add("system", 4, { subtype: "compact_boundary", content: "Conversation compacted" })
  c.add("user", 5, { parentUuid: "c-1", message: { role: "user", content: "another way" }, origin: { kind: "human" } })
  c.say("ok", 6, "end_turn")
  const t = await tempDir("model-grow")
  try {
    const at = put(t.dir, "claude_code", c.lines)
    const whole = (await files.look(at))!
    assert.deepEqual(whole.modelChosen, { from: "by_hand", at: sec(3) })
    assert.equal(whole.modelHeardAt, sec(6))
    const r = await readGrowing(at, fs.readFileSync(at.path), 1)
    assert.deepEqual(r.said().modelChosen, whole.modelChosen)
    assert.equal(r.said().modelHeardAt, whole.modelHeardAt)
  } finally {
    await t.cleanup()
  }
})

test("TS-27 (the record's half): nobody's words pass for the agent's `Set model to` line", async () => {
  const line = "Set model to Opus 5.6 (default)"
  const tag = `<local-command-stdout>${line}</local-command-stdout>`
  const command = "<command-name>/model</command-name>\n<command-message>model</command-message>"
  const by = (c: Claude) => setBy(c, "Set model to Sonnet 5.6", 1)
  const tries: Record<string, (c: Claude) => unknown> = {
    "the person's words": (c) => c.person(line, 5).person(tag, 6),
    "the person's words, made up as the command and its output": (c) => c.person(command, 5).person(tag, 6),
    "output after another command": (c) => c.add("user", 5, { message: { role: "user", content: "<command-name>/echo</command-name>" } }).add("user", 6, { message: { role: "user", content: tag } }),
    "a user line of its own": (c) => c.add("user", 6, { message: { role: "user", content: tag } }),
    "a reply": (c) => c.say(line, 5).say(tag, 6, "end_turn"),
    "a tool's output": (c) => c.call("b", "Bash", { command: "cat x" }, 5).result("b", 6, tag, { stdout: tag, stderr: "" }),
    "a shell line": (c) => c.add("user", 5, { message: { role: "user", content: "<bash-input>x</bash-input>" } }).add("user", 6, { message: { role: "user", content: `<bash-stdout>${line}</bash-stdout>` } }),
    "a copied request": (c) => c.raw({ type: "api-request-blob", subtype: "local_command", content: line, body: { type: "system", subtype: "local_command", content: line } }),
    "another kind of system line": (c) => c.add("system", 6, { subtype: "informational", content: line }),
    "a helper's line": (c) => setBy(c, line, 6, { isSidechain: true }),
    "content that isn't text": (c) => c.add("system", 6, { subtype: "local_command", content: [line] }),
  }
  for (const [what, attempt] of Object.entries(tries)) {
    const none = new Claude().person("go", 0)
    attempt(none)
    assert.equal((await said(none.lines)).modelChosen, undefined, `${what}: not known stays not known`)
    const hand = by(new Claude().person("go", 0))
    attempt(hand)
    assert.equal((await said(hand.lines)).modelChosen?.from, "by_hand", `${what}: by hand stays by hand`)
  }
})

test("T-4.1: the start's choice and the record together: the later one; not known stays not known", async () => {
  const s = (more: Partial<Said>): Said => ({ at: { agent: "claude_code", sessionId: "s", path: "x" }, turn: { kind: "none" }, open: [], helpers: [], workflows: [], backgroundCommands: [], queued: [], ...more })
  const std = { from: "standard", at: 100 } as const
  const hand = { from: "by_hand", at: 100 } as const
  assert.equal(modelFrom(undefined, s({})), undefined, "not started here, no line")
  assert.equal(modelFrom(undefined, null), undefined)
  assert.equal(modelFrom(std, null), "standard", "started, nothing written yet")
  assert.equal(modelFrom(hand, s({})), "by_hand")
  assert.equal(modelFrom(std, s({ modelChosen: { from: "by_hand", at: 150 } })), "by_hand", "changed since")
  assert.equal(modelFrom(hand, s({ modelChosen: { from: "standard", at: 150 } })), "standard")
  assert.equal(modelFrom(std, s({ modelChosen: { from: "by_hand", at: 50 } })), "standard", "started anew since")
  assert.equal(modelFrom(undefined, s({ modelChosen: { from: "standard", at: 50 } })), "standard", "the record alone")
  assert.equal(modelFrom(std, s({ modelChosen: { from: "by_hand" } })), undefined, "which came later can't be told")
  assert.equal(modelFrom(std, s({ modelChosen: { from: "standard" } })), "standard", "either way the same")
  // It replies with another model than the standard one it was given, and nothing says why (a terminal's `--model`).
  const on = { from: "standard", at: 100, model: "claude-opus-5-6" } as const
  assert.equal(modelFrom(on, s({ model: "claude-sonnet-5-6", modelHeardAt: 150 })), undefined)
  assert.equal(modelFrom(on, s({ model: "claude-sonnet-5-6", modelHeardAt: 50 })), "standard", "that reply was before the start")
  assert.equal(modelFrom(on, s({ model: "claude-opus-5-6-20261101", modelHeardAt: 150 })), "standard", "the same with its date")
  assert.equal(modelFrom({ ...on, model: "claude-opus-5-6[1m]" }, s({ model: "claude-opus-5-6", modelHeardAt: 150 })), "standard")
  assert.equal(modelFrom(undefined, s({ modelChosen: { from: "standard", at: 100, model: "claude-opus-5-5" }, model: "claude-haiku-5-5", modelHeardAt: 150 })), undefined)
  assert.equal(modelFrom({ ...on, from: "by_hand" }, s({ model: "claude-haiku-5-5", modelHeardAt: 150 })), "by_hand", "by hand stays by hand")
})

test("T-4.1 for Codex: its record never says standard or by hand, only which model and when", async () => {
  const lines = new Codex().meta().start(1).add("turn_context", 2, { model: "gpt-example" }).ev(3, { type: "agent_message", message: "Set model to x (default)" }).end(4).lines
  const now = await said(lines, "codex")
  assert.equal(now.modelChosen, undefined)
  assert.equal(now.model, "gpt-example")
  assert.equal(now.modelHeardAt, sec(2))
  assert.equal((await said(codexSink(), "codex")).modelChosen, undefined)
})

test("T-4.3: a model of each family and of none: as known, newer, older, and not at all", () => {
  const fixture = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../contract/fixtures/${name}.json`, import.meta.url), "utf8"))
  for (const m of fixture("models.list.answer~newest").ok.models) {
    const { model, free: _f, hasNewer: _o, ...facts } = m
    assert.deepEqual(modelFacts(model.id), facts, model.id)
  }
  for (const id of ["claude-fable-5-2", "claude-opus-5-6-20261101", "claude-opus-5-6[1m]", "claude-sonnet-5-6"]) {
    assert.equal(modelFacts(id).contextFrom, "known", id)
    assert.equal(modelFacts(id).contextTokens, 1_000_000)
    assert.ok(modelFacts(id).price)
  }
  for (const id of ["claude-fable-6-0-20270101", "claude-haiku-7-1[1m]", "claude-opus-5-7", "claude-opus-next", "claude-sonnet-6"]) assert.deepEqual(modelFacts(id), { contextTokens: 1_000_000, contextFrom: "family" }, id)
  // Older than the table, of no family, or no name at all: neither is said.
  for (const id of ["claude-opus-5-5", "claude-3-5-sonnet-20241022", "claude-opus-4-20250514", "gpt-example", "octopus-9", "<synthetic>", "constructor", "", undefined]) assert.deepEqual(modelFacts(id), {}, String(id))
})

test("T-4.3: the memory is measured by the model's own window; what it cost by list prices, never a guess", async () => {
  const t = await tempDir("model-use")
  const usage = (input: number, read: number, write: number, output: number, hour?: number) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output, ...(hour !== undefined ? { cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: write - hour } } : {}) })
  let n = 0
  const a = (id: string, model: string, u: object) => ({ type: "assistant", uuid: `u${++n}`, message: { id, model, content: [{ type: "text", text: "x" }], usage: u } })
  const use = async (lines: unknown[], helper?: unknown[]) => {
    const at = put(t.dir, "claude_code", lines, `s${++n}`)
    if (helper) put(path.join(t.dir, at.sessionId, "subagents"), "claude_code", helper, "agent-a1")
    return (await readUse(at, { usesPlanWindows: true, readAt: 1 }))!
  }
  try {
    const opus = await use([a("m1", "claude-opus-5-6", usage(100, 200_000, 1000, 5, 400)), a("m1", "claude-opus-5-6", usage(100, 200_000, 1000, 50, 400))])
    assert.deepEqual(opus.memory, { kind: "share", percent: 20, certain: false })
    // 100×4 + 50×20 + 600×5 + 400×8 + 200,000×0.20
    assert.deepEqual(opus.cost, { amount: { microUsd: 47_600 }, saidByAgent: false, partlyUnpriced: false })
    assert.equal(opus.costUnsaid, undefined)
    const newer = await use([a("m1", "claude-opus-6-0", usage(0, 500_000, 0, 5))])
    assert.deepEqual(newer.memory, { kind: "share", percent: 50, certain: false })
    assert.equal(newer.costUnsaid, "no_price")
    assert.equal(newer.cost, undefined)
    const older = await use([a("m1", "claude-opus-5-5", usage(0, 100_000, 0, 5))])
    assert.deepEqual(older.memory, { kind: "share", percent: 50, certain: false })
    assert.equal(older.costUnsaid, "no_price")
    const partly = await use([a("m1", "claude-haiku-5-5", usage(100_000, 0, 0, 0))], [a("h1", "claude-haiku-6-0", usage(10, 0, 0, 1))])
    assert.deepEqual(partly.cost, { amount: { microUsd: 10_000 }, saidByAgent: false, partlyUnpriced: true })
    const said = await use([a("m1", "claude-opus-6-0", usage(1, 1, 1, 1)), { type: "cost-state", totalCostUSD: 2 }])
    assert.deepEqual(said.cost, { amount: { microUsd: 2_000_000 }, saidByAgent: true, partlyUnpriced: false }, "the agent's own word wins")
    // Up to 100,000 tokens in one price, five times that above; what is read from the cache goes in too.
    assert.equal(costOf("claude-haiku-5-5", { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 1000 }), 10_500)
    assert.equal(costOf("claude-haiku-5-5", { input: 100_000, cacheRead: 1000, cacheWrite: 0, output: 1000 }), 52_550)
    assert.equal(costOf("claude-opus-6-0", { input: 1, cacheRead: 0, cacheWrite: 0, output: 0 }), undefined)
  } finally {
    await t.cleanup()
  }
})
