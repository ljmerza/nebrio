/** The list of helper types Claude Code writes into a conversation: read in the one form that is known, and "not known" for every other. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { HelperTypes, toolsOfLine, type HelperTypeList } from "../src/helper-types.ts"
import { TYPES_KEPT, WORDS_LINE_BYTES } from "../src/limits.ts"
import { folderWatches } from "../src/tail.ts"
import { FakeTime, jsonl, tempDir } from "./helpers.ts"
import { Claude, Codex, put } from "./work-lines.ts"

const list = (types: Record<string, string>, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  attachment: { type: "agent_listing_delta", addedTypes: Object.keys(types), addedLines: Object.values(types), builtInTypes: ["Explore", "general-purpose"], builtInPluginTypes: [], removedTypes: [], isInitial: true, showConcurrencyNote: false, ...more },
})
const FIRST = {
  Explore: "- Explore: Looks (Tools: old words) round. (Tools: All tools except Agent, Edit, Write)",
  "general-purpose": "- general-purpose: For anything. (Tools: *)",
  mine: "- mine: Reads. (Tools: Read, Grep, mcp__drawing__chart)",
}
const lines = (...lists: Record<string, unknown>[]): unknown[] => {
  const c = new Claude().person("go", 0)
  for (const l of lists) c.add("attachment", 1, l)
  return c.lines
}
const shown = (l: HelperTypeList): unknown => (l.known ? Object.fromEntries([...l.types].map(([n, t]) => [n, `${t.tools.kind}${"tools" in t.tools ? `:${t.tools.tools.join()}` : ""}${t.fromTheAgent ? " own" : ""}`])) : "not known")

async function using(f: (dir: string, types: HelperTypes, time: FakeTime) => Promise<void>): Promise<void> {
  const t = await tempDir("types")
  const time = new FakeTime()
  const types = new HelperTypes({ timer: time })
  try {
    await f(t.dir, types, time)
  } finally {
    types.stop()
    assert.equal(folderWatches.count(), 0)
    await t.cleanup()
  }
}
/** Asks without waiting for one that isn't there. */
async function now(types: HelperTypes, time: FakeTime, at: Parameters<HelperTypes["of"]>[0]): Promise<unknown> {
  const answer = types.of(at)
  time.advance(0)
  return shown(await answer)
}

test("T-18.3, TS-133 (the reader's half): the types with their tools; a name taken by somebody else is told from the agent's own", async () => {
  await using(async (dir, types, time) => {
    const at = put(dir, "claude_code", lines(list(FIRST)))
    assert.deepEqual(await now(types, time, at), { Explore: "all_but:Agent,Edit,Write own", "general-purpose": "all own", mine: "only:Read,Grep,mcp__drawing__chart" })
    // What came and went later; one made anew under the agent's own name.
    fs.appendFileSync(at.path, jsonl([{ type: "attachment", ...list({ Explore: "- Explore: Mine now (Tools: All tools)" }, { isInitial: false, removedTypes: ["mine"], builtInTypes: [] }) }]))
    assert.deepEqual(await now(types, time, at), { Explore: "all", "general-purpose": "all own" })
    // Written whole again: only that counts.
    fs.appendFileSync(at.path, jsonl([{ type: "attachment", ...list({ mine: FIRST.mine }) }]))
    assert.deepEqual(await now(types, time, at), { mine: "only:Read,Grep,mcp__drawing__chart" })
  })
})

test("TS-133 (the reader's half): a list that is missing, cut or in another form is said not to be known, and so is a type whose tools can't be read", async () => {
  for (const line of ["- a: (Tools: All tools except )", "- a: (Tools: Bash(git log))", "- a: (Tools: Read", "- a: (Tools: Read) and more", "- a: (Tools: Read, )", "- a: (Tools: Read, every other)", "- a: (Tools: Read; Grep)", "- a: Reads.", "- a: Reads. (Tools: )"]) {
    assert.deepEqual(toolsOfLine(line), { kind: "not_known" }, line)
  }
  assert.deepEqual(toolsOfLine("- a: Reads. (Tools: Read, *)"), { kind: "all" })
  const good = list(FIRST)
  const cut = JSON.stringify({ type: "attachment", ...good }).slice(0, 300)
  const other: [string, unknown[]][] = [
    ["none at all", lines()],
    ["no lines", lines(list(FIRST, { addedLines: undefined }))],
    ["fewer lines than types", lines(list(FIRST, { addedLines: ["- x: (Tools: Read)"] }))],
    ["lines that aren't words", lines(list(FIRST, { addedLines: [1, 2, 3] }))],
    ["a name twice", lines(list(FIRST, { addedTypes: ["mine", "mine", "Explore"] }))],
    ["nothing about what is the agent's own", lines(list(FIRST, { builtInTypes: undefined }))],
    ["not whether it is whole", lines(list(FIRST, { isInitial: undefined }))],
    ["a cut line", [...lines(), cut]],
    ["a readable one, then one that isn't", [...lines(good), cut]],
    ["one that is longer than is read", [...lines(good), { type: "attachment", ...good, more: "x".repeat(WORDS_LINE_BYTES) }]],
    ["another kind of line", [...lines(), { type: "agents", ...good }]],
    ["somebody's words", new Claude().person(JSON.stringify({ type: "attachment", ...good }), 0).lines],
  ]
  await using(async (dir, types, time) => {
    for (const [i, [what, all]] of other.entries()) assert.equal(await now(types, time, put(dir, "claude_code", all, `s${i}`)), "not known", what)
    // Whole again after that: known again.
    assert.notEqual(await now(types, time, put(dir, "claude_code", [...lines(good), cut, { type: "attachment", ...good }], "mended")), "not known")
    assert.equal(await now(types, time, { agent: "claude_code", sessionId: "x", path: path.join(dir, "nowhere.jsonl") }), "not known")
    assert.equal(await now(types, time, put(dir, "codex", new Codex().meta().lines, "x")), "not known")
  })
})

test("TS-133 (the reader's half): the list is waited for as long as told and no longer, and so many conversations are kept", async () => {
  await using(async (dir, types, time) => {
    const at = put(dir, "claude_code", lines())
    // It comes in two pieces while somebody waits.
    const waiting = types.of(at, 3000)
    await new Promise((r) => setTimeout(r, 30))
    const text = jsonl([{ type: "attachment", ...list({ mine: FIRST.mine }) }])
    fs.appendFileSync(at.path, text.slice(0, 80))
    await new Promise((r) => setTimeout(r, 30))
    fs.appendFileSync(at.path, text.slice(80))
    assert.deepEqual(shown(await waiting), { mine: "only:Read,Grep,mcp__drawing__chart" })
    // It never comes.
    const late = types.of(put(dir, "claude_code", lines(), "late"), 3000)
    let answered = false
    void late.then(() => (answered = true))
    time.advance(2999)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(answered, false)
    time.advance(1)
    assert.equal(shown(await late), "not known")
    for (let i = 0; i <= TYPES_KEPT; i++) await now(types, time, put(dir, "claude_code", lines(list(FIRST)), `k${i}`))
    assert.equal(types.size, TYPES_KEPT)
  })
})
