/**
 * Searching inside conversations: only the person's and the agent's words, newest first, one hit for each conversation, so many at the
 * most, within its time, extracts masked and cut with the found words marked.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { WentBack } from "../src/went-back.ts"
import { extractAround, type HitRow, type SearchCandidate } from "../src/search.ts"
import { SEARCH_BUDGET_MS, SEARCH_EXTRACT, SEARCH_FROM, SEARCH_HITS, SEARCH_MARKS } from "../src/limits.ts"
import { jsonl, tempDir, search } from "./helpers.ts"

type Named = SearchCandidate & HitRow

function claudeConversation(file: string, words: { person?: string; agent?: string; tool?: string }, mtime: number): void {
  const lines: unknown[] = [{ type: "user", uuid: "a", parentUuid: null, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: words.person ?? "Count the pears" } }]
  if (words.tool) {
    lines.push({ type: "assistant", uuid: "b", parentUuid: "a", timestamp: "2027-03-04T09:00:01.000Z", message: { id: "m0", content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "cat notes" } }] } })
    lines.push({ type: "user", uuid: "c", parentUuid: "b", timestamp: "2027-03-04T09:00:02.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: words.tool }] }, toolUseResult: { stdout: words.tool, stderr: "" } })
  }
  lines.push({ type: "assistant", uuid: "d", parentUuid: words.tool ? "c" : "a", timestamp: "2027-03-04T09:00:03.000Z", message: { id: "m1", content: [{ type: "text", text: words.agent ?? "Hi." }], stop_reason: "end_turn" } })
  fs.writeFileSync(file, jsonl(lines))
  fs.utimesSync(file, mtime / 1000, mtime / 1000)
}

test("C-36: \"ferry timetable\" — hits from inside conversations, newest first, with the words around and marks", async () => {
  const t = await tempDir("search")
  try {
    const cands: Named[] = []
    const now = Date.now()
    for (let i = 0; i < 5; i++) {
      const file = path.join(t.dir, `s${i}.jsonl`)
      claudeConversation(file, i === 1 ? { person: "Can you check the Ferry Timetable for Sundays and add it to the fixtures please, it changed last week" } : i === 3 ? { agent: "The ferry timetable is in data/ferry.csv." } : {}, now - i * 60_000)
      cands.push({ at: { agent: "claude_code", sessionId: `s${i}`, path: file }, name: `Session ${i}`, project: "ferry" })
    }
    const cx = path.join(t.dir, "x.jsonl")
    fs.writeFileSync(cx, jsonl([{ timestamp: "2027-03-04T09:00:00.000Z", type: "event_msg", payload: { type: "user_message", message: "ferry timetable again" } }]))
    fs.utimesSync(cx, (now - 10 * 60_000) / 1000, (now - 10 * 60_000) / 1000)
    cands.push({ at: { agent: "codex", sessionId: "x", path: cx }, name: "Codex one", project: "ferry" })
    const r = await search(cands, "ferry timetable", { clock: { now: () => Date.now() } })
    assert.equal(r.incomplete, false)
    assert.deepEqual(r.hits.map((h) => [h.sessionId, h.speaker]), [["s1", "person"], ["s3", "agent"], ["x", "person"]])
    const h = r.hits[0]!
    assert.equal(h.name.text, "Session 1")
    assert.equal(h.project, "ferry")
    assert.equal(h.at, Date.parse("2027-03-04T09:00:00.000Z"))
    const [start, len] = h.marks[0]!
    assert.equal(h.extract.slice(start, start + len), "Ferry Timetable")
    assert.ok(h.extract.length <= SEARCH_EXTRACT)
    // Under three characters: nothing is searched.
    assert.deepEqual(await search(cands, "fe", { clock: { now: () => Date.now() } }), { hits: [], incomplete: false })
  } finally {
    await t.cleanup()
  }
})

test("C-36: words only in a tool's output are not found", async () => {
  const t = await tempDir("search-tool")
  try {
    const file = path.join(t.dir, "s.jsonl")
    claudeConversation(file, { tool: "ferry timetable: 9:00 10:00" }, Date.now())
    const r = await search([{ at: { agent: "claude_code", sessionId: "s", path: file }, name: "s", project: "p" }], "ferry timetable", { clock: { now: () => Date.now() } })
    assert.deepEqual(r.hits, [])
  } finally {
    await t.cleanup()
  }
})

test("words that were gone back over aren't found, whether the file says it or only this server; an earlier place is", async () => {
  const t = await tempDir("search-back")
  try {
    const person = (uuid: string, parentUuid: string | null, content: string) => ({ type: "user", uuid, parentUuid, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content } })
    const agent = (uuid: string, parentUuid: string, text: string) => ({ type: "assistant", uuid, parentUuid, timestamp: "2027-03-04T09:00:01.000Z", message: { id: `m-${uuid}`, content: [{ type: "text", text }], stop_reason: "end_turn" } })
    const before = [person("a", null, "The quince tree needs a stake"), agent("b", "a", "Which side?"), person("c", "b", "Graft the medlar on the quince"), agent("d", "c", "The medlar is grafted.")]
    const file = path.join(t.dir, "s.jsonl")
    const cands: Named[] = [{ at: { agent: "claude_code", sessionId: "s", path: file }, name: "s", project: "orchard" }]
    const clock = { now: () => 0 }
    const found = async (words: string, wentBack?: WentBack): Promise<string[]> => (await search(cands, words, { clock, wentBack })).hits.map((h) => h.extract)

    // Nobody went back.
    fs.writeFileSync(file, jsonl(before))
    assert.deepEqual(await found("medlar"), ["The medlar is grafted."])
    assert.deepEqual(await found("quince"), ["Graft the medlar on the quince"])
    // The next prompt hangs on an earlier line: the two between are left. That line holds none of the words asked for.
    fs.writeFileSync(file, jsonl([...before, person("e", "b", "On the north side")]))
    assert.deepEqual(await found("medlar"), [])
    assert.deepEqual(await found("quince"), ["The quince tree needs a stake"])
    assert.deepEqual(await found("north side"), ["On the north side"])
    // Nothing written since: only the server that pressed the keys can say it.
    fs.writeFileSync(file, jsonl(before))
    const wentBack = new WentBack()
    wentBack.set(file, "L2.0", before.length, 0)
    assert.deepEqual(await found("medlar", wentBack), [])
    assert.deepEqual(await found("quince", wentBack), ["The quince tree needs a stake"])
  } finally {
    await t.cleanup()
  }
})

test("so many conversations and no more; gives up at its time with what it has (incomplete)", async () => {
  assert.deepEqual([SEARCH_FROM, SEARCH_HITS, SEARCH_BUDGET_MS], [3, 40, 4_000])
  const t = await tempDir("search-many")
  try {
    const cands: Named[] = []
    const now = Date.now()
    for (let i = 0; i < SEARCH_HITS + 5; i++) {
      const file = path.join(t.dir, `s${i}.jsonl`)
      claudeConversation(file, { person: `about the kite number ${i}` }, now - i * 1000)
      cands.push({ at: { agent: "claude_code", sessionId: `s${i}`, path: file }, name: `S${i}`, project: "p" })
    }
    const all = await search(cands, "kite", { clock: { now: () => 0 } })
    assert.equal(all.hits.length, SEARCH_HITS)
    assert.deepEqual(all.hits.slice(0, 3).map((h) => h.sessionId), ["s0", "s1", "s2"])
    // A clock that stands just before the time is up until the third file has been read, and then at it.
    let told = 0
    const clock = { now: () => (told >= 3 ? SEARCH_BUDGET_MS : told ? SEARCH_BUDGET_MS - 1 : 0) }
    const slow = await search(cands.map((c) => ({ ...c, get name() { return (told++, c.name) } })), "kite", { clock })
    assert.equal(slow.incomplete, true)
    assert.ok(slow.hits.length > 0 && slow.hits.length < SEARCH_HITS)
  } finally {
    await t.cleanup()
  }
})

test("an extract holds at most its length, signs for the cut among them, the match in it and whole characters", () => {
  const long = extractAround(`${"🌳 tree ".repeat(200)}the return slip${" 🌳 tree".repeat(200)}`, "return slip")!
  assert.ok(long.extract.length <= SEARCH_EXTRACT && long.extract.length > SEARCH_EXTRACT - 5, String(long.extract.length))
  assert.ok(long.extract.startsWith("…") && long.extract.endsWith("…") && !/^…[\uDC00-\uDFFF]|[\uD800-\uDBFF]…$/.test(long.extract))
  assert.deepEqual(long.marks.map(([s, n]) => long.extract.slice(s, s + n)), ["return slip"])
  // Words longer than the extract: as much of them as there is room for, marked.
  const words = "a very long question ".repeat(9).trim()
  const cut = extractAround(`He asked: ${words} and went.`, words)!
  assert.ok(cut.extract.length <= SEARCH_EXTRACT)
  assert.equal(cut.marks.length, 1)
  assert.ok(cut.marks[0]![0] + cut.marks[0]![1] <= cut.extract.length)
  // Many places: so many marks and no more.
  assert.equal(extractAround("tree ".repeat(60), "tree")!.marks.length, SEARCH_MARKS)
  // A character that can't be seen is made visible (VS-2).
  assert.ok(extractAround("the return slip\u202e is here", "return slip")!.extract.includes("⟨U+202E⟩"))
})

test("VS-17: extracts are masked before they are cut; a match inside a secret is no hit", () => {
  const key = "sk-ant-" + "Q".repeat(40)
  const ex = extractAround(`use ${key} for the ferry timetable lookups`, "ferry timetable")!
  assert.ok(!ex.extract.includes("QQQQ"))
  assert.ok(ex.extract.includes("⟦hidden⟧"))
  const [s, l] = ex.marks[0]!
  assert.equal(ex.extract.slice(s, s + l), "ferry timetable")
  assert.equal(extractAround(`token=ferrytimetable123`, "ferrytimetable"), null)
})

test("words are found over a line's end, and with signs JSON writes otherwise", async () => {
  const t = await tempDir("search-lines")
  try {
    const file = path.join(t.dir, "s.jsonl")
    claudeConversation(file, { person: 'Prune the pear\n  trees, says the \t"old gardener" in C:\\orchard (today)' }, Date.now())
    const c = [{ at: { agent: "claude_code" as const, sessionId: "s", path: file }, name: "s", project: "p" }]
    for (const [query, marked] of [["pear trees", "pear trees"], ['the "Old  gardener"', 'the "old gardener"'], ["c:\\Orchard (today)", "C:\\orchard (today)"]] as const) {
      const { hits } = await search(c, query, { clock: { now: () => 0 } })
      assert.deepEqual(hits.map((h) => h.marks.map(([from, n]) => h.extract.slice(from, from + n))), [[marked]], query)
    }
    assert.deepEqual((await search(c, "trees pear", { clock: { now: () => 0 } })).hits, [])
  } finally {
    await t.cleanup()
  }
})
