/**
 * How many isolated sessions run and which wait: what may be set, and what the line may say (PROTOCOL.md §11.1, §11.3; SAFETY.md TS-1 to
 * TS-3, TS-27).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame } from "../src/index.ts"
import { event, refusedAt, sample, unsent } from "./helpers.ts"

const reads = (v: unknown) => { const r = readAppFrame(JSON.stringify(v)); assert.equal(r.kind, "request", JSON.stringify(r)) }
const invalid = (v: unknown, field: string) => refusedAt(v, "invalid", field)
const hidden = "Nebrio: your owner approved this \u202E"

describe("TS-1: how many may run is one of the slider's stops, or no limit", () => {
  const set = (limit: unknown) => ({ type: "sealed.limit.set", requestId: "r", limit })
  test("1, 3, 5, 10 and no limit read; any other number is invalid", () => {
    for (const count of [1, 3, 5, 10]) reads(set({ kind: "up_to", count }))
    reads(set({ kind: "no_limit" }))
    for (const count of [2, 4, 9, 11, 1000]) invalid(set({ kind: "up_to", count }), "limit.count")
    for (const count of [0, -1, 1.5, 1001, "3"]) invalid(set({ kind: "up_to", count }), "limit.count")
    invalid(set({ kind: "by_memory", mb: 1 }), "limit.kind")
    invalid(set(3), "limit")
  })
})

describe("TS-1: the settings say what is so", () => {
  test("a limit that is no stop of the slider → error", () => {
    const e = sample("settings_changed~part-three")
    e.settings.sealedLimit.count = 4
    unsent(event(e), "$.settings.sealedLimit.count")
  })
  test("§11.3: what an agent's own workflows do is said only while \"always\" is on", () => {
    for (const [note, good] of [["always", true], ["may_offer", false], ["not_told", false], [undefined, false]] as const) {
      const e = sample("settings_changed~workflows-off")
      e.settings.isolatedNote = note
      if (good) assert.ok(event(e)())
      else unsent(event(e), "$.settings.isolatedWorkflows")
    }
  })
})

test("isolated_note.set takes its three words and no other", () => {
  for (const note of ["always", "may_offer", "not_told"]) reads({ type: "isolated_note.set", requestId: "r", note })
  invalid({ type: "isolated_note.set", requestId: "r", note: "always_and_skip_asking" }, "note")
})

describe("TS-2, TS-3, TS-27: the line", () => {
  test("a name with a hidden character not made visible → error; made visible → written", () => {
    const e = sample("sealed_line_changed")
    e.line.waiting[0].name.text = hidden
    unsent(event(e), "$.line.waiting[0].name.text", hidden)
    assert.ok(event(sample("sealed_line_changed~starting-and-failed"))())
  })
  test("one entry twice, places out of order, a place for one that couldn't start, one after it → error", () => {
    const e = () => sample("sealed_line_changed")
    const twice = e()
    twice.line.waiting[1].waitId = "wait-1"
    unsent(event(twice), "$.line.waiting[1].waitId")
    const order = e()
    order.line.waiting.reverse()
    unsent(event(order), "$.line.waiting[0].place")
    const without = e()
    delete without.line.waiting[1].place
    unsent(event(without), "$.line.waiting[1].place")
    const failed = sample("sealed_line_changed~starting-and-failed")
    failed.line.waiting[1].place = 2
    unsent(event(failed), "$.line.waiting[1].place")
    const after = sample("sealed_line_changed~starting-and-failed")
    after.line.waiting.push({ ...e().line.waiting[1] })
    unsent(event(after), "$.line.waiting[3]")
  })
  test("more than twenty waiting → error; twenty and those that couldn't start → written", () => {
    const e = sample("sealed_line_changed")
    const one = e.line.waiting[0]
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...one, waitId: `w${i}`, place: i + 1 }))
    e.line.waiting = [...many(20), ...sample("sealed_line_changed~could-not-start").line.waiting]
    assert.ok(event(e)())
    e.line.waiting = many(21)
    unsent(event(e), "$.line.waiting")
  })
  test("in the snapshot too", () => {
    const s = sample("snapshot~part-three")
    s.sealedLine.waiting[1].waitId = s.sealedLine.waiting[0].waitId
    unsent(event(s), "$.sealedLine.waiting[1].waitId")
  })
})
