/**
 * The decision alone: every pair of pieces of evidence that can disagree, each arriving late, twice, out of order or
 * never; the clock set back.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { stateWith } from "../src/awaited.ts"
import { decide, later, type Claim, type DecideInput, type WhatScreenSays, type Source } from "../src/decide.ts"
import { DIALOG_SETTLES, HOW_ENDED_WITHIN, SCREEN_SETTLES, TURN_STALE_AFTER } from "../src/limits.ts"

let seq = 0
const c = (source: Source, kind: Claim["kind"], at: number, more: Partial<Claim> = {}): Claim => ({ source, kind, at, era: 0, seq: ++seq, ...more })
const input = (claims: Claim[], more: Partial<DecideInput> = {}): DecideInput => ({
  agent: "claude_code",
  claims,
  asks: 0,
  alive: true,
  computerWentDown: false,
  stirredAt: 0,
  ...more,
})
const screen = (s: Partial<WhatScreenSays>): WhatScreenSays => ({ kind: "box", since: 0, era: 0, seq: ++seq, ...s })

const SOURCES: Source[] = ["file", "news", "process", "job"]
const HOW_SOURCES: Source[] = ["file", "news", "job"]

describe("each pair of sources about the main turn", () => {
  for (const a of SOURCES) {
    for (const b of SOURCES) {
      test(`${a} says a turn runs, then ${b} says it rests: the newer wins`, () => {
        const open = c(a, "open", 1000, { startedAt: 1000 })
        const rest = c(b, "rest", 2000, HOW_SOURCES.includes(b) ? { how: "done" } : {})
        // In either order of arrival.
        for (const claims of [[open, rest], [rest, open]]) {
          const d = decide(input(claims), 2000 + HOW_ENDED_WITHIN + 1)
          if (HOW_SOURCES.includes(b)) assert.deepEqual(d.state, { kind: "at_rest", outcome: "done" })
          // A process file says only "idle": how the turn ended is never made up (never "done" for what can't be known).
          else assert.deepEqual(d.state, { kind: "at_rest", outcome: "stopped" })
        }
      })
      test(`${a} says it rests, then ${b} says a new turn runs: at work`, () => {
        const rest = c(a, "rest", 1000, HOW_SOURCES.includes(a) ? { how: "done" } : {})
        const open = c(b, "open", 2000, { startedAt: 2000 })
        for (const claims of [[open, rest], [rest, open]]) {
          const d = decide(input(claims), 2500)
          assert.deepEqual(d.state, { kind: "under_way", because: "main", turnStartedAt: 2000 })
        }
      })
    }
  }
})

describe("arriving late, twice, out of order, never", () => {
  test("a rest claim arriving late (older than the open) loses", () => {
    const open = c("news", "open", 5000, { startedAt: 5000 })
    const late = c("file", "rest", 4000, { how: "done" })
    assert.equal(decide(input([open, late]), 6000).state.kind, "under_way")
  })
  test("the same claim twice changes nothing", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const rest = c("file", "rest", 2000, { how: "failed", failure: "boom" })
    const once = decide(input([open, rest]), 3000).state
    const twice = decide(input([open, rest, { ...rest, seq: ++seq }, { ...open, seq: ++seq }]), 3000).state
    assert.deepEqual(once, twice)
    assert.deepEqual(once, { kind: "at_rest", outcome: "failed", failure: "boom" })
  })
  test("how it ended never comes: at work for a while, then stopped, never done", () => {
    const open = c("news", "open", 1000, { startedAt: 1000 })
    const idle = c("process", "rest", 2000)
    const d1 = decide(input([open, idle]), 2000 + 1000)
    assert.equal(d1.state.kind, "under_way")
    assert.equal(d1.again, 2000 + HOW_ENDED_WITHIN)
    const d2 = decide(input([open, idle]), 2000 + HOW_ENDED_WITHIN)
    assert.deepEqual(d2.state, { kind: "at_rest", outcome: "stopped" })
  })
  test("how comes after the confirming wait: it is taken", () => {
    const open = c("news", "open", 1000, { startedAt: 1000 })
    const idle = c("process", "rest", 2000)
    const how = c("file", "rest", 2000, { how: "done" })
    assert.deepEqual(decide(input([open, idle, how]), 2000 + HOW_ENDED_WITHIN * 3).state, { kind: "at_rest", outcome: "done" })
  })
  test("no evidence at all: a fresh session rests done (nothing ran)", () => {
    assert.deepEqual(decide(input([]), 0).state, { kind: "at_rest", outcome: "done" })
  })
  test("a turn open with nothing alive known goes stale: never at work for ever", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const d = decide(input([open], { alive: undefined, stirredAt: 1000 }), 2000)
    assert.equal(d.state.kind, "under_way")
    assert.equal(d.again, 1000 + TURN_STALE_AFTER)
    assert.deepEqual(decide(input([open], { alive: undefined, stirredAt: 1000 }), 1000 + TURN_STALE_AFTER).state, { kind: "at_rest", outcome: "stopped" })
  })
})

describe("the screen against the files", () => {
  test("the screen says working, the file says done: the screen wins (it is the freshest)", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const rest = c("file", "rest", 2000, { how: "done" })
    const d = decide(input([open, rest], { screen: screen({ working: true, since: 2500 }) }), 3000)
    assert.equal(d.state.kind, "under_way")
  })
  test("the screen goes quiet between two steps: not taken for the end until it settles", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const d = decide(input([open], { screen: screen({ working: false, since: 3000 }) }), 3500)
    assert.equal(d.state.kind, "under_way")
    assert.equal(d.again, 3000 + SCREEN_SETTLES)
  })
  test("the screen quiet and the file done: done", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const rest = c("file", "rest", 2000, { how: "done" })
    assert.deepEqual(decide(input([open, rest], { screen: screen({ working: false, since: 2000 }) }), 2000 + SCREEN_SETTLES).state, { kind: "at_rest", outcome: "done" })
  })
  test("the screen quiet, the file still open: waits to confirm, then stopped", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const s = screen({ working: false, since: 2000 })
    assert.equal(decide(input([open], { screen: s }), 2000 + SCREEN_SETTLES + 10).state.kind, "under_way")
    assert.deepEqual(decide(input([open], { screen: s }), 2000 + HOW_ENDED_WITHIN).state, { kind: "at_rest", outcome: "stopped" })
  })
  test("a menu on the screen while the file says at rest: asks_you by menu", () => {
    const rest = c("file", "rest", 2000, { how: "done" })
    const menu = { kind: "choices", showingId: "m1", question: { text: "Pick", cut: false, covered: false, cleaned: false }, options: [], multiple: false, more: false } as never
    const d = decide(input([rest], { screen: screen({ kind: "menu", menu }) }), 3000)
    assert.equal(d.state.kind, "asks_you")
    assert.equal((d.state as { by: string }).by, "menu")
  })
  test("a menu after the turn: none runs, though an older word still has it open; one that comes up while the agent works is of its turn", () => {
    const [open, rest] = [c("news", "open", 1000, { startedAt: 1000 }), c("file", "rest", 2000, { how: "wall" })]
    const of = (fromWorking: boolean) => decide(input([open, rest], { screen: screen({ kind: "menu", fromWorking }) }), 3000).state
    assert.deepEqual(of(false), { kind: "asks_you", by: "menu", menu: "unreadable", turnOpen: false, turnStartedAt: undefined })
    assert.equal((of(true) as { turnOpen: boolean }).turnOpen, true)
    assert.deepEqual(decide(input([open], { screen: screen({ kind: "menu" }) }), 3000).state, { kind: "asks_you", by: "menu", menu: "unreadable", turnOpen: true, turnStartedAt: 1000 })
  })
  test("an unreadable wait on the screen: asks_you, menu unreadable", () => {
    const d = decide(input([], { screen: screen({ kind: "unreadable" }) }), 3000)
    assert.deepEqual(d.state, { kind: "asks_you", by: "menu", menu: "unreadable", turnOpen: true, turnStartedAt: undefined })
  })
  test("a dead terminal's screen is not believed", () => {
    const rest = c("file", "rest", 2000, { how: "done" })
    assert.deepEqual(decide(input([rest], { alive: false, screen: screen({ working: true }) }), 3000).state, { kind: "at_rest", outcome: "done" })
  })
})

describe("asks, questions, helpers, watches, life", () => {
  test("an open ask wins over everything; settled (taken away) it no longer counts", () => {
    const rest = c("file", "rest", 2000, { how: "done" })
    assert.equal(decide(input([rest], { asks: 1 }), 3000).state.kind, "asks_you")
    assert.equal(decide(input([rest], { asks: 0 }), 3000).state.kind, "at_rest")
  })
  test("an ask just answered: its dialog, still on the screen, isn't a menu that waits, also when it is read only after the answer; one that stays is", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    const of = (since: number, now: number) => decide(input([open], { screen: screen({ kind: "menu", since }), asksWentAt: 3000 }), now)
    const d = of(2000, 3010)
    assert.deepEqual(d.state, { kind: "under_way", because: "main", turnStartedAt: 1000 })
    assert.equal(d.again, 3000 + DIALOG_SETTLES)
    assert.equal(of(3005, 3010).state.kind, "under_way")
    assert.equal(of(2000, 3000 + DIALOG_SETTLES).state.kind, "asks_you")
    const waiting = c("process", "waiting", 2000)
    assert.equal(decide(input([open, waiting], { asksWentAt: 3000 }), 3010).state.kind, "under_way")
    assert.equal(decide(input([open, waiting], { asksWentAt: 3000 }), 3000 + DIALOG_SETTLES).state.kind, "asks_you")
  })
  test("a question in words, then a newer turn: the question is settled", () => {
    const q = c("file", "rest", 2000, { how: "done", question: "Which branch?" })
    assert.deepEqual(decide(input([q]), 3000).state, { kind: "asks_you", by: "question_in_words", question: "Which branch?", turnOpen: false })
    const open = c("news", "open", 4000, { startedAt: 4000 })
    assert.equal(decide(input([q, open]), 4100).state.kind, "under_way")
  })
  test("what it waits for holds only a turn that is over: neither the turn itself nor a question gives way", () => {
    const rest = c("file", "rest", 2000, { how: "failed" })
    assert.deepEqual(stateWith(decide(input([rest]), 3000).state, { because: "helpers" }), { kind: "under_way", because: "helpers" })
    assert.deepEqual(stateWith(decide(input([rest]), 3000).state, {}), { kind: "at_rest", outcome: "failed" })
    const works = decide(input([rest, c("file", "open", 2500, { startedAt: 2500 })]), 3000)
    assert.deepEqual(stateWith(works.state, { because: "watching" }), { kind: "under_way", because: "main", turnStartedAt: 2500 })
    assert.equal(works.turnBeganAt, 2500)
    assert.equal(stateWith(decide(input([rest], { asks: 1 }), 3000).state, { because: "helpers" }).kind, "asks_you")
  })
  test("the process dies mid-turn: stopped; cut off by a restart when the computer went down; failed when the job says", () => {
    const open = c("file", "open", 1000, { startedAt: 1000 })
    assert.deepEqual(decide(input([open], { alive: false }), 2000).state, { kind: "at_rest", outcome: "stopped" })
    assert.deepEqual(decide(input([open], { alive: false, computerWentDown: true }), 2000).state, { kind: "at_rest", outcome: "computer_went_down" })
    assert.deepEqual(decide(input([open], { alive: false, jobFailed: "crashed" }), 2000).state, { kind: "at_rest", outcome: "failed", failure: "crashed" })
  })
  test("what the file says of a failed turn stands, though the agent's telling is heard after it", () => {
    const told = (at: number) => c("news", "rest", at, { how: "failed", startedAt: 1000 })
    const wall = c("file", "rest", 2000, { how: "wall" })
    assert.deepEqual(decide(input([wall, told(2600)]), 3000).state, { kind: "at_rest", outcome: "stopped" })
    assert.deepEqual(decide(input([c("file", "rest", 2000, { how: "failed", failure: "boom" }), told(2600)]), 3000).state, { kind: "at_rest", outcome: "failed", failure: "boom" })
    // Of an earlier turn it says nothing.
    assert.deepEqual(decide(input([c("file", "rest", 900, { how: "wall" }), told(2600)]), 3000).state, { kind: "at_rest", outcome: "failed" })
    assert.deepEqual(decide(input([wall, c("news", "rest", 2000 + HOW_ENDED_WITHIN, { how: "failed" })]), 2001 + HOW_ENDED_WITHIN).state, { kind: "at_rest", outcome: "failed" })
  })

  test("a wall (limit) is stopped; so is a turn that Codex's own software ended", () => {
    assert.deepEqual(decide(input([c("file", "rest", 1, { how: "wall" })]), 2).state, { kind: "at_rest", outcome: "stopped" })
    assert.deepEqual(decide(input([c("news", "rest", 1, { how: "stopped", by: "agent_software" })], { agent: "codex" }), 2).state, { kind: "at_rest", outcome: "stopped" })
  })
  test("a dialog waiting (process file) with no screen: asks_you by an unreadable menu", () => {
    const d = decide(input([c("process", "waiting", 1)]), 2)
    assert.equal(d.state.kind, "asks_you")
  })
})

describe("the clock set back", () => {
  test("a claim from after the clock went back is newer, whatever its time says", () => {
    const open = { ...c("file", "open", 1_000_000, { startedAt: 1_000_000 }), era: 0 }
    const rest = { ...c("file", "rest", 10, { how: "done" }), era: 1 }
    assert.ok(later(rest, open) > 0)
    assert.deepEqual(decide(input([open, rest]), 20).state, { kind: "at_rest", outcome: "done" })
  })
  test("within one era, times decide; arrival breaks ties", () => {
    const a = c("file", "open", 5, { startedAt: 5 })
    const b = c("news", "rest", 5, { how: "done" })
    assert.ok(later(b, a) > 0)
  })
})
