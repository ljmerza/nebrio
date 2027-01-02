/** The set of what a session waits for, alone (PROTOCOL §11.18, DESIGN §10.31): what counts and until when, the numbers, the state, the list. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { writeAnswer } from "../../codec/src/index.ts"
import { listOf, stateWith, waitsFor, weigh, type Thing, type WaitsInput, type Words } from "../src/awaited.ts"
import type { Decided } from "../src/decide.ts"
import { AWAITED_CALM, COUNTS_MOST, COUNTS_WITHOUT_SIGN } from "../src/limits.ts"
import { seeded, text } from "./helpers/world.ts"

const T = 1_797_000_000_000
const SEC = 1_000
const HOUR = 3_600_000
const thing = (key: string, kind: Thing["kind"], o: Partial<Thing> = {}): Thing => ({ key, kind, name: text(key), state: "running", startedAt: T, ...o })
const NOTHING: Words = { ofOne: () => undefined, ofLike: () => undefined }
const ones = (o: Record<string, boolean>): Words => ({ ofOne: (k) => o[k], ofLike: () => undefined })
const DONE: Decided = { kind: "at_rest", outcome: "done" }
const waits = (things: Thing[], o: Partial<WaitsInput> = {}) => waitsFor({ things, words: NOTHING, now: T + SEC, seenEndedAt: () => undefined, over: false, ...o })
const counts = (things: Thing[], o: Partial<WaitsInput> = {}) => waits(things, o).awaited.counted.map((c) => `${c.count} ${c.kind}`).join(", ")
const why = (things: Thing[], o: Partial<WaitsInput> = {}) => Object.fromEntries(weigh(things, o.words ?? NOTHING, o.now ?? T + SEC).all.map((w) => [w.thing.key, w.counts ? (w.leaf ? "leaf" : "holds") : (w.whyNot ?? "ended")]))

test("each kind once and in its order, whatever order they come in; the state's word for each mix", () => {
  const all = (["watch", "command", "tool_call", "helper", "announced", "isolated", "workflow", "agent_program"] as const).map((k) => thing(k, k))
  assert.equal(counts(all), "1 helper, 1 workflow, 1 isolated, 1 agent_program, 1 announced, 1 command, 1 tool_call, 1 watch")
  const because = (...kinds: Thing["kind"][]) => waits(kinds.map((k, i) => thing(`${i}`, k))).because
  assert.deepEqual([because("helper"), because("helper", "workflow"), because("isolated"), because("watch", "watch"), because("command"), because("helper", "isolated"), because("tool_call"), because()], ["helpers", "helpers", "isolated", "watching", "set_going", "set_going", "set_going", undefined])
})

test("leaves count: one command with twelve under it is twelve; when the last has ended and it still runs, it counts again", () => {
  const command = thing("c", "command")
  const twelve = Array.from({ length: 12 }, (_, i) => thing(`p${i}`, "agent_program", { under: "c", startedAt: T + i }))
  assert.equal(counts([command, ...twelve]), "12 agent_program")
  assert.equal(counts([command, ...twelve.map((t) => ({ ...t, state: "succeeded" as const, endedAt: T + 10 }))]), "1 command")
  assert.equal(why([command, ...twelve]).c, "holds")
  // Three deep, and one whose parent isn't there stands by itself.
  assert.equal(counts([thing("a", "helper"), thing("b", "command", { under: "a" }), thing("d", "agent_program", { under: "b" }), thing("e", "helper", { under: "gone" })]), "1 helper, 1 agent_program")
  // Round in a circle, or under itself: it ends, and each counts.
  assert.doesNotThrow(() => counts([thing("a", "helper", { under: "b" }), thing("b", "helper", { under: "a" }), thing("s", "helper", { under: "s" })]))
})

test("TS-142: a command, a watch and a call count eight hours; a program and a script eight hours after their last sign and one day in all; helpers, workflows and isolated ones always", () => {
  for (const kind of ["command", "tool_call", "watch"] as const) {
    assert.deepEqual(why([thing("x", kind)], { now: T + COUNTS_WITHOUT_SIGN - 1 }), { x: "leaf" })
    assert.deepEqual(why([thing("x", kind, { signAt: T + HOUR })], { now: T + COUNTS_WITHOUT_SIGN }), { x: "too_long" }, "no sign of it is one")
  }
  for (const kind of ["agent_program", "announced"] as const) {
    const at = (h: number, signAt: number) => why([thing("x", kind, { signAt: T + signAt })], { now: T + h })
    assert.deepEqual([at(COUNTS_WITHOUT_SIGN - 1, 0), at(COUNTS_WITHOUT_SIGN, 0), at(12 * HOUR, 5 * HOUR), at(13 * HOUR, 5 * HOUR), at(COUNTS_MOST - 1, COUNTS_MOST - 60_000), at(COUNTS_MOST, COUNTS_MOST - 60_000)].map((x) => x.x), ["leaf", "too_long", "leaf", "too_long", "leaf", "too_long"])
  }
  for (const kind of ["helper", "isolated", "workflow"] as const) assert.deepEqual(why([thing("x", kind)], { now: T + 100 * COUNTS_MOST }), { x: "leaf" })
  // It says when to look again, and then the session rests at once: nothing ended that the agent could take up.
  const things = [thing("x", "command")]
  const before = waits(things, { now: T + HOUR })
  assert.equal(before.again, T + COUNTS_WITHOUT_SIGN)
  const after = waits(things, { now: before.again! })
  assert.deepEqual([after.because, after.awaited], [undefined, { counted: [], alsoRuns: [{ kind: "command", count: 1 }], ended: 0, endedBadly: 0 }])
})

test("what a finished command left behind doesn't count by itself; beginnings nobody knows make nothing too old", () => {
  assert.deepEqual(why([thing("x", "command", { leftBehind: true })]), { x: "nobody_told" })
  assert.deepEqual(why([thing("x", "command", { leftBehind: true })], { words: ones({ x: true }) }), { x: "leaf" })
  const { startedAt: _t, ...unknown } = thing("x", "command")
  assert.deepEqual(why([unknown], { now: T + COUNTS_MOST * 9 }), { x: "leaf" })
})

test("the person's word goes before every time; for all that runs under it, but for a row with a word of its own; never for a helper", () => {
  const things = [thing("c", "command"), thing("p", "agent_program", { under: "c" }), thing("q", "agent_program", { under: "c" }), thing("h", "helper", { under: "c" })]
  assert.deepEqual(why(things, { words: ones({ c: false }) }), { c: "holds", p: "person", q: "person", h: "leaf" })
  assert.deepEqual(why(things.slice(0, 3), { words: ones({ c: false }) }), { c: "person", p: "person", q: "person" })
  assert.deepEqual(why(things.slice(0, 3), { words: ones({ c: false, q: true }) }), { c: "holds", p: "person", q: "leaf" })
  assert.deepEqual(why(things.slice(0, 3), { words: ones({ c: true }), now: T + 3 * COUNTS_MOST }), { c: "holds", p: "leaf", q: "leaf" })
  // Of this one before of all like it, and said of its like it is told so.
  const like: Words = { ofOne: (k) => (k === "a" ? true : undefined), ofLike: (t) => (t.kind === "command" ? false : undefined) }
  assert.deepEqual(why([thing("a", "command"), thing("b", "command")], { words: like }), { a: "leaf", b: "alike" })
  assert.deepEqual(waits(things.slice(0, 3), { words: ones({ c: false }) }).awaited.alsoRuns, [{ kind: "agent_program", count: 2 }, { kind: "command", count: 1 }])
  // "Doesn't count" is no end: no ten seconds are waited.
  assert.equal(waits(things.slice(0, 3), { words: ones({ c: false }) }).because, undefined)
})

test("ten seconds after the last one ended it is still at work, for the same reason; not after a newer turn began, nor when the program is gone", () => {
  const ended = (key: string, kind: Thing["kind"], at: number, o: Partial<Thing> = {}) => thing(key, kind, { state: "succeeded", endedAt: T + at, ...o })
  const two = [ended("a", "helper", 0), ended("b", "command", 2 * SEC)]
  const at = (ms: number, o: Partial<WaitsInput> = {}) => waits(two, { now: T + ms, ...o })
  assert.deepEqual([at(3 * SEC).because, at(3 * SEC).again], ["set_going", T + 2 * SEC + AWAITED_CALM])
  assert.equal(at(2 * SEC + AWAITED_CALM - 1).because, "set_going")
  assert.equal(at(2 * SEC + AWAITED_CALM).because, undefined)
  assert.equal(at(3 * SEC, { turnBeganAt: T + 2 * SEC }).because, undefined)
  assert.equal(at(3 * SEC, { turnBeganAt: T + 2 * SEC - 1 }).because, "set_going")
  assert.equal(at(3 * SEC, { over: true }).because, undefined)
  assert.deepEqual(at(3 * SEC).awaited, { counted: [], alsoRuns: [], ended: 2, endedBadly: 0 })
  // One that no longer counted when it ended is no reason to wait.
  assert.equal(waits([ended("a", "command", COUNTS_WITHOUT_SIGN)], { now: T + COUNTS_WITHOUT_SIGN + SEC }).because, undefined)
  assert.equal(waits([ended("a", "command", 0)], { words: ones({ a: false }) }).because, undefined)
  // The clock set back, or a file's time ahead of it: never a wait without an end.
  assert.equal(waits([ended("a", "command", HOUR)], { now: T, seenEndedAt: () => T + HOUR }).because, undefined)
  assert.equal(waits([ended("a", "command", HOUR)], { now: T + SEC, seenEndedAt: () => T }).because, "set_going")
  assert.equal(waits([ended("a", "command", HOUR)], { now: T + 11 * SEC, seenEndedAt: () => T }).because, undefined)
})

test("TS-144: failed and ended without a word are counted since the person last wrote, one failure once; stopped and done are not", () => {
  const e = (key: string, state: Thing["state"], at: number, o: Partial<Thing> = {}) => thing(key, "agent_program", { state, endedAt: T + at, ...o })
  const things = [e("a", "failed", 1), e("b", "ended_unknown", 2), e("c", "succeeded", 3), e("d", "stopped", 4), thing("cmd", "command", { state: "failed", endedAt: T + 5 }), e("under", "failed", 5, { under: "cmd" })]
  const badly = (o: Partial<WaitsInput> = {}) => waits(things, { now: T + HOUR, ...o }).awaited.endedBadly
  assert.equal(badly(), 3)
  assert.equal(badly({ personWroteAt: T + 1 }), 2)
  assert.equal(badly({ personWroteAt: T + 5 }), 0)
  assert.equal(badly({ now: T + COUNTS_MOST + SEC }), 0)
  // "3 of 5 failed": all that ended, whatever way; the command whose failure is that of what ran under it is no sixth.
  const ended = (o: Partial<WaitsInput> = {}) => waits(things, { now: T + HOUR, ...o }).awaited.ended
  assert.deepEqual([ended(), ended({ personWroteAt: T + 1 }), ended({ personWroteAt: T + 5 }), ended({ now: T + COUNTS_MOST + SEC })], [5, 4, 0, 0])
  // A command and the two under it are two, unless it failed by itself: then "1 of 3".
  const both = (state: Thing["state"]) => waits([thing("c", "command", { state, endedAt: T + 3 }), e("p", "succeeded", 1, { under: "c" }), e("q", "succeeded", 2, { under: "c" })], { now: T + HOUR }).awaited
  assert.deepEqual([both("succeeded"), both("failed")], [{ counted: [], alsoRuns: [], ended: 2, endedBadly: 0 }, { counted: [], alsoRuns: [], ended: 3, endedBadly: 1 }])
})

// ---------------------------------------------------------------------------------------------------------------------

const list = (things: Thing[], o: Partial<WaitsInput> = {}) => listOf(waits(things, o).all, { now: o.now ?? T + HOUR, personWroteAt: o.personWroteAt, idOf: (k) => `th-${k}`, cantSee: [] })
const sent = (l: object) => writeAnswer({ requestId: "r-1", to: "session.awaited", seq: 1, repeat: false, ok: l } as never)

test("the list: what hasn't ended first, longest first; then what ended, latest first; at most 200, and the total counts all", () => {
  const { startedAt: _t, ...noTime } = thing("z", "command")
  const l = list([
    thing("e1", "helper", { state: "failed", endedAt: T + 5 }), noTime, thing("b", "command", { startedAt: T + 2 }), thing("e2", "helper", { state: "succeeded", endedAt: T + 9 }),
    thing("a", "watch", { startedAt: T + 1 }), thing("old", "helper", { state: "succeeded", endedAt: T + 1 }),
  ], { personWroteAt: T + 2 })
  assert.deepEqual(l.things.map((t) => t.thingId), ["th-a", "th-b", "th-z", "th-e2", "th-e1"])
  sent(l)
  const many = list(Array.from({ length: 260 }, (_, i) => thing(`${i}`, "command", { startedAt: T + i, under: i > 250 ? "0" : undefined })))
  assert.deepEqual([many.things.length, many.total], [200, 260])
  sent(many)
})

test("what can be said of each: never of a helper, a workflow, an isolated session or a call; an agent program has nothing like it", () => {
  const like = { kept: "x", shown: text("x") }
  const l = list((["helper", "workflow", "isolated", "agent_program", "announced", "command", "tool_call", "watch"] as const).map((k, i) => thing(k, k, { startedAt: T + i, ...(["announced", "command", "watch"].includes(k) ? { like } : {}) })))
  assert.deepEqual(l.things.filter((t) => t.canSay).map((t) => [t.kind, t.alike?.text]), [["agent_program", undefined], ["announced", "x"], ["command", "x"], ["watch", "x"]])
  assert.deepEqual(l.things.map((t) => t.program), [undefined, undefined, undefined, "claude_code", undefined, undefined, undefined, undefined])
  sent(l)
})

test("TS-143: twelve that end in any order, a thousand ways: the numbers fall one by one, one rest at the end, and every card and list is one the contract takes", () => {
  const random = seeded(143)
  const KINDS = ["helper", "agent_program", "command", "isolated", "announced", "watch", "workflow", "tool_call"] as const
  for (let round = 0; round < 1_000; round++) {
    const things = Array.from({ length: 12 }, (_, i) => thing(`${i}`, KINDS[Math.floor(random() * KINDS.length)], { startedAt: T + Math.floor(random() * 60) * SEC, ...(i > 0 && random() < 0.5 ? { under: `${Math.floor(random() * i)}` } : {}) }))
    const order = things.map((t) => ({ t, r: random() })).sort((a, b) => a.r - b.r).map((x) => x.t)
    let now = T + 100 * SEC
    let rests = 0
    let was: string | undefined
    for (const next of [...order, undefined]) {
      for (const step of [0, 9 * SEC, SEC]) {
        now += step
        const w = waits(things, { now })
        const state = stateWith(DONE, w)
        const open = things.filter((t) => t.state === "running").length
        if (state.kind === "at_rest" && was !== "at_rest") rests++
        was = state.kind
        assert.equal(w.awaited.counted.length === 0, open === 0)
        assert.ok(w.awaited.counted.reduce((n, c) => n + c.count, 0) <= open)
        if (round % 50 === 0) sent(list(things, { now }))
      }
      if (next) Object.assign(next, { state: random() < 0.3 ? "failed" : "succeeded", endedAt: now })
    }
    assert.equal(rests, 1)
    assert.equal(was, "at_rest")
  }
})
