import assert from "node:assert/strict"
import { test } from "node:test"
import { FakeClock, realClock } from "./fake-clock.ts"

test("nothing runs until time is let go by, then in the order it is due", async () => {
  const clock = new FakeClock(1000)
  const seen: string[] = []
  clock.setTimeout(() => seen.push(`b${clock.now()}`), 20)
  clock.setTimeout(() => seen.push(`a${clock.now()}`), 10)
  clock.setTimeout(() => seen.push(`c${clock.now()}`), 20)
  assert.equal(clock.next, 10)
  await clock.advance(9)
  assert.deepEqual(seen, [])
  await clock.advance(11)
  assert.deepEqual(seen, ["a1010", "b1020", "c1020"])
  assert.equal(clock.waiting, 0)
})

test("a timer set by a promise that a timer kept runs within the same stretch", async () => {
  const clock = new FakeClock(0)
  const seen: number[] = []
  const wait = (ms: number) => new Promise<void>((done) => void clock.setTimeout(done, ms))
  const work = (async () => {
    for (let i = 0; i < 3; i++) {
      await wait(10)
      seen.push(clock.monotonic())
    }
  })()
  await clock.advance(30)
  await work
  assert.deepEqual(seen, [10, 20, 30])
})

test("an interval comes back until it is cleared, also from within", async () => {
  const clock = new FakeClock()
  let n = 0
  const timer = clock.setInterval(() => {
    if (++n === 3) clock.clear(timer)
  }, 40)
  await clock.advance(1000)
  assert.equal(n, 3)
  assert.throws(() => clock.setInterval(() => {}, 0))
})

test("the wall's clock can jump, back too, without a timer running or the other clock moving", async () => {
  const clock = new FakeClock(5000)
  let ran = false
  clock.setTimeout(() => (ran = true), 100)
  clock.jump(-4000)
  assert.deepEqual([clock.now(), clock.monotonic(), ran], [1000, 0, false])
  clock.sleep(1_000_000)
  await clock.advance(99)
  assert.equal(ran, false)
  await clock.advance(1)
  assert.equal(ran, true)
  await assert.rejects(clock.advance(-1))
})

test("the real clock has the same calls", { timeout: 60_000 }, async () => {
  let cleared = false
  realClock.clear(realClock.setTimeout(() => (cleared = true), 1))
  await new Promise<void>((done) => void realClock.setTimeout(done, 5))
  assert.equal(cleared, false)
  assert.ok(realClock.monotonic() > 0 && realClock.now() > 0)
})
