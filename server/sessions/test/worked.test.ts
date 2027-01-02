/** The agent's time, and where a session's moves lead: no world needed. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { judgeClaudeHead } from "../src/agent-files.ts"
import { workedSeconds } from "../src/worked.ts"
import { Moves } from "../src/starters.ts"
import { shownName } from "../src/guard.ts"
import { seeded } from "./helpers/world.ts"

test("the agent's time: not known, ended turns alone, a running turn, waits seen by one side or by both", () => {
  assert.equal(workedSeconds(undefined, 1e6, []), undefined)
  assert.equal(workedSeconds({ exact: true }, 1e6, []), undefined)
  assert.equal(workedSeconds({ exact: true, turn: { waitedMs: 0 } }, 1e6, []), undefined, "a turn whose start isn't known says nothing")
  assert.equal(workedSeconds({ exact: true, agentSeconds: 7, turn: { waitedMs: 0 } }, 1e6, []), 7)
  assert.equal(workedSeconds({ exact: true, agentSeconds: 7, turn: { startedAt: 0, waitedMs: 0 } }, 60_000, []), 67)
  const turn = { startedAt: 100_000, waitedMs: 10_000 }
  assert.equal(workedSeconds({ exact: true, turn }, 200_000, []), 90)
  assert.equal(workedSeconds({ exact: true, turn }, 200_000, [{ from: 110_000, to: 120_000 }]), 90, "the same wait isn't taken off twice")
  assert.equal(workedSeconds({ exact: true, turn }, 200_000, [{ from: 110_000, to: 120_000 }, { from: 150_000 }]), 40)
  assert.equal(workedSeconds({ exact: true, turn: { ...turn, waitingSince: 150_000 } }, 200_000, []), 40)
  assert.equal(workedSeconds({ exact: true, turn: { ...turn, waitedMs: 0 } }, 200_000, [{ from: 0, to: 90_000 }]), 100, "a wait of the turn before isn't this one's")
  assert.equal(workedSeconds({ exact: true, turn: { ...turn, waitedMs: 0 } }, 120_000, [{ from: 130_000, to: 190_000 }]), 20, "nor one after its last sign")
  assert.equal(workedSeconds({ exact: true, agentSeconds: 5, turn }, 50_000, [{ from: 60_000, to: 10_000 }]), 5, "the clock went back")
})

const move = (from: string, to: string, how: "cleared" | "copied" | "went_back" = "cleared") => ({ from, move: { to, how, old: "gone" as const, at: 1 } })

test("moves: followed to the newest in any order of recording, never through a copy, round in a circle to the last recorded", () => {
  assert.equal(new Moves([move("b", "c"), move("a", "b")]).newest("a"), "c")
  assert.equal(new Moves([move("A", "B")]).newest("a"), "b")
  assert.equal(new Moves([move("a", "b", "copied")]).newest("a"), "a")
  const back = new Moves([move("a", "b"), move("b", "a")])
  assert.deepEqual([back.newest("a"), back.newest("b")], ["a", "a"])
  const lead = new Moves([move("x", "a"), move("b", "a"), move("a", "b")])
  assert.deepEqual([lead.newest("x"), lead.newest("a"), lead.newest("b")], ["b", "b", "b"])
  assert.equal(new Moves([move("a", "a")]).newest("a"), "a")
})

test("moves of any shape end, and all in one circle end at the same place", () => {
  const rnd = seeded(7)
  for (let run = 0; run < 300; run++) {
    const ids = "abcdefgh".split("")
    const m = new Moves(ids.filter(() => rnd() < 0.8).sort(() => rnd() - 0.5).map((from) => move(from, ids[Math.floor(rnd() * 8)])))
    for (const { from, to } of m.steps) assert.equal(m.newest(from), m.newest(to), JSON.stringify(m.steps))
  }
})

test("NS-5: a name is cut by the contract's count without splitting a character", () => {
  assert.equal(shownName("a".repeat(80), 80), "a".repeat(80))
  const cut = shownName("\u{1F600}".repeat(80), 80)
  assert.ok(cut.length <= 80 && cut.endsWith("…") && !/[\uD800-\uDBFF]…/.test(cut))
  assert.equal(shownName("a\tb\r\nc\u{E0041}", 80), "a⟨U+0009⟩b⟨U+000D⟩⟨U+000A⟩c⟨U+E0041⟩")
})

test("a copy of a whole request in a conversation file: it doesn't say whose session it is", () => {
  const blob = { type: "api-request-blob", isSidechain: true, agentId: "a1", entrypoint: "sdk-ts", cwd: "/elsewhere", content: [{ type: "tool_use", name: "Edit" }] }
  assert.deepEqual(judgeClaudeHead([blob, { type: "user", cwd: "/a", entrypoint: "cli" }]), { person: true, cwd: "/a" })
})
