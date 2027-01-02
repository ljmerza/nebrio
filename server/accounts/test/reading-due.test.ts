/** When an allowance's figure has gone stale: by work, by a window's end, by somebody looking; and not by the clock alone. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { ReadingDue, type AccountNow } from "../src/reading-due.ts"
import { baseSummary, FakeTime, LIMIT, makeWorld, until } from "./kit/world.ts"

const MIN = 60_000
const START = 1_797_300_000_000
const at = (min: number, over: Partial<AccountNow> = {}): AccountNow => ({
  now: START + min * MIN,
  working: 0,
  looked: false,
  figure: { readAt: START, ends: [START + 260 * MIN] },
  dependsOn: "one account",
  ...over,
})
const inMinutes = (ms: number | undefined): number | undefined => (ms === undefined ? undefined : Math.round(ms / 6000) / 10)

test("nobody looks and nothing works: only the end of a window makes the figure stale", () => {
  const due = new ReadingDue()
  assert.equal(inMinutes(due.in(at(0))), 260.2)
  assert.equal(due.in(at(0, { figure: { readAt: START, ends: [] } })), undefined)
})

test("work makes it stale by how much was worked: two agents in half the time, a short turn not at all, a longer one once it rests", () => {
  const due = new ReadingDue()
  assert.equal(inMinutes(due.in(at(0, { working: 1 }))), 10)
  assert.equal(inMinutes(due.in(at(4, { working: 2 }))), 3, "six of the ten minutes are left, for two")
  assert.equal(inMinutes(due.in(at(5))), 0.2, "at rest after six minutes of work: once more")
  const short = new ReadingDue()
  short.in(at(0, { working: 1 }))
  assert.equal(inMinutes(short.in(at(2))), 258.2)
  const many = new ReadingDue()
  assert.equal(inMinutes(many.in(at(0, { working: 20 }))), 3, "never before a part of the bar can have moved")
})

test("somebody looks: other computers may have used it for half an hour", () => {
  const due = new ReadingDue()
  assert.equal(inMinutes(due.in(at(12, { looked: true }))), 18)
})

test("a try that brought nothing is made once more, then not before something changed or a day passed", () => {
  const due = new ReadingDue()
  const busy = { working: 1, looked: true }
  due.in(at(0, busy))
  due.tried(at(20).now, false)
  assert.equal(inMinutes(due.in(at(20, busy))), 10)
  due.tried(at(30).now, false)
  assert.equal(inMinutes(due.in(at(30, busy))), 24 * 60)
  assert.ok(inMinutes(due.in(at(31, { ...busy, dependsOn: "another version" })))! <= 3)
})

test("nothing to measure is an answer: it isn't asked again until what it depends on changes", () => {
  const due = new ReadingDue()
  const none = { figure: undefined }
  assert.ok(due.in(at(0, none))! < MIN)
  due.tried(at(1).now, true)
  assert.equal(due.in(at(1, none)), undefined)
  assert.ok(due.in(at(2, { ...none, dependsOn: "another account" }))! < MIN)
})

test("the server reads by itself after a start, after ten minutes of work and not while nothing goes on", LIMIT, async () => {
  const time = new FakeTime(START)
  const w = await makeWorld({
    time,
    standin: { auth: { loggedIn: true, subscriptionType: "max" }, trust: true, usage: { week: { pct: 12, resets: "Dec 18, 6pm (UTC)" }, perModelUnavailable: true } },
  })
  const reads = () => w.calls().filter((c) => c.command === "/usage").length
  const readAt = (): number | undefined => w.app.agent("claude_code")?.allowance?.readAt
  try {
    await time.advance(3_000)
    await until(() => readAt() !== undefined, 30_000, "read after the start")
    assert.equal(reads(), 1)
    w.app.close()
    await time.advance(5 * 60 * MIN)
    assert.equal(reads(), 1, "nothing went on")
    const job = baseSummary("s-long")
    w.sessions.add({ id: "s-long", at: null, summary: { ...job, state: { kind: "under_way", because: "main" } } })
    await time.advance(9 * MIN)
    assert.equal(reads(), 1)
    await time.advance(1.1 * MIN)
    await until(() => reads() === 2, 30_000, "read after ten minutes of work")
  } finally {
    await w.close()
  }
})
