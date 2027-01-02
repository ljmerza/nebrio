/**
 * Whether a stopped session goes on, and the periods of the report: the words are read from PROTOCOL.md §6.5 and §6.10, and each is taken, and nothing beside them.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import { readAppFrame, writeAnswer, writeEvent } from "../src/index.ts"
import { type Obj, sample, unsent } from "./helpers.ts"

const protocol = contractDocument("PROTOCOL.md")

/** The words in the first column of the table that begins with `head`. */
function wordsOf(head: string): string[] {
  const from = protocol.indexOf(head)
  assert.ok(from >= 0, head)
  const table = protocol.slice(from).split("\n\n")[0]
  return table.split("\n").slice(2).map((l) => /^\| `([a-z_]+)`/.exec(l)?.[1] ?? assert.fail(l))
}

describe("session.go_on (§6.5, §6.10)", () => {
  const read = (action: unknown) => readAppFrame(JSON.stringify({ ...sample("session.go_on.request"), action }))
  const stopped = (whatNext: Obj) => () => {
    const v = sample("session_changed~stopped-mended")
    v.session.stop.whatNext = whatNext
    return writeEvent(v as never)
  }
  const at = "$.session.stop.whatNext"

  test("three words: when the way is clear, not at all, now; any other is refused", () => {
    for (const action of ["leave_it", "now", "when_clear"]) assert.equal(read(action).kind, "request", action)
    for (const action of ["later", "", null, true]) {
      const r = read(action)
      assert.ok(r.kind === "refused", String(action))
      assert.deepEqual([r.refusal.cause, r.refusal.field], ["invalid", "action"])
    }
  })

  test("the kinds are the table's", () => {
    const kinds: Record<string, Obj> = {
      by_itself: { kind: "by_itself", after: "limit" },
      ready: { kind: "ready", says: "Start it.", lapsesAt: 1 },
      if_arranged: { kind: "if_arranged", says: "Say so." },
      something_first: { kind: "something_first", first: "pay" },
      not_from_here: { kind: "not_from_here" },
    }
    assert.deepEqual(Object.keys(kinds), wordsOf("| Word | Left to do | The app offers |"))
    for (const c of Object.values(kinds)) assert.ok(stopped(c)(), c.kind)
    unsent(stopped({ kind: "perhaps" }), `${at}.kind`)
  })

  test("what waits for the person says why in a sentence: with an end where the way is clear, without one where it is shut", () => {
    unsent(stopped({ kind: "ready", says: "Start it." }), `${at}.lapsesAt`)
    unsent(stopped({ kind: "ready", lapsesAt: 1 }), `${at}.says`)
    unsent(stopped({ kind: "if_arranged", says: "Say so.", lapsesAt: 1 }), `${at}.lapsesAt`)
    unsent(stopped({ kind: "if_arranged" }), `${at}.says`)
  })

  test("AS-27: what has to be put right first is named, with no time from which it goes on", () => {
    const words = wordsOf("| `something_first.first` |")
    assert.equal(words.length, 7)
    for (const first of words) assert.ok(stopped({ kind: "something_first", first })(), first)
    unsent(stopped({ kind: "something_first", first: "cleared" }), `${at}.first`)
    unsent(stopped({ kind: "something_first", first: "pay", at: 1 }), `${at}.at`)
  })
})

describe("the activity report (§6.10)", () => {
  test("a fortnight and a year, asked for and answered; any other period is refused", () => {
    for (const period of ["fortnight", "year"]) {
      assert.equal(readAppFrame(JSON.stringify({ ...sample("activity.report.request"), period })).kind, "request", period)
      const v = sample("activity.report.answer")
      v.ok.period = period
      assert.ok(writeAnswer(v as never), period)
    }
    const r = readAppFrame(JSON.stringify({ ...sample("activity.report.request"), period: "one_day" }))
    assert.ok(r.kind === "refused")
    assert.deepEqual([r.refusal.cause, r.refusal.field], ["invalid", "period"])
  })

  test("as many stretches as a year has weeks, and not one more", () => {
    const withWeeks = (n: number) => () => {
      const v = sample("activity.report.answer")
      v.ok.when = Array.from({ length: n }, () => v.ok.when[0])
      return writeAnswer(v as never)
    }
    assert.ok(withWeeks(52)())
    unsent(withWeeks(53), "$.ok.when")
  })
})
