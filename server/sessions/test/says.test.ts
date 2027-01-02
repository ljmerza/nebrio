/** The sentences this part sends, letter for letter as the contract's samples have them; names for what has none. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { hasHiddenCharacters } from "../../codec/src/index.ts"
import { howToStop, NAMELESS, OWN_COMMANDS, SAYS } from "../src/says.ts"

type Json = any
const sample = (name: string): Json => loadSample(name).value
/** Each sentence with its sample's; `computer` is the made-up one of the samples. */
const refusal = (name: string): string => sample(name).refused.says

test("each sentence that has a sample is the sample's, letter for letter", () => {
  assert.equal(SAYS.gone, refusal("session.board.answer~gone"))
  assert.equal(SAYS.ended, refusal("session.tool_calls.answer~gone"))
  assert.equal(SAYS.watchedOnly, refusal("session.tool_call.stop.answer~only-watched"))
  assert.equal(SAYS.thingEnded("Print proofs"), refusal("session.awaited.count.answer~gone"))
  assert.equal(SAYS.helpersCount, refusal("session.awaited.count.answer~forbidden"))
  assert.equal(SAYS.nothingAlike, refusal("session.awaited.count.answer~invalid"))
  assert.equal(SAYS.ended, refusal("session.awaited.answer~gone"))
  const said = refusal("session.start.answer~folder-gone")
  assert.equal(SAYS.folderAway(/ on (.+)\.$/.exec(said)![1]), said)
  assert.equal(howToStop({ job: false }), sample("session_changed~stopped-only-watched").session.howToStop)
  assert.equal(howToStop({ job: true, jobId: "0c9d" }), sample("session_changed~pull-requests").session.howToStop)
})

test("every sentence is one plain line of at most 300, ends as one, and none says what to press where the server could", () => {
  const all = [...Object.values(SAYS).map((s) => (typeof s === "string" ? s : s("Study"))), howToStop({ job: false }), howToStop({ job: true }), howToStop({ job: true, jobId: "a1b2", folder: "/home/me/it's" })]
  for (const s of all) assert.ok(s.endsWith(".") && s.length <= 300 && !hasHiddenCharacters(s) && !s.includes("\n"), s)
  assert.match(howToStop({ job: true, jobId: "a1b2", folder: "/home/me/it's" }), /CLAUDE_CONFIG_DIR='\/home\/me\/it'\\''s' claude attach a1b2/)
  for (const n of Object.values(NAMELESS)) assert.ok(n.length > 0 && n.length <= 40)
})

test("the agent's own commands are in order, each once, each with its words", () => {
  const names = OWN_COMMANDS.map((c) => c.name)
  assert.deepEqual(names, [...new Set(names)].sort())
  for (const c of OWN_COMMANDS) assert.ok(/^\/[a-z-]+$/.test(c.name) && c.does !== "" && (c.takes === undefined || /^<.+>$/.test(c.takes)), c.name)
})
