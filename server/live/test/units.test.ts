/**
 * One unit alone: what goes at once, what waits and until when, and which changes may wait (PROTOCOL.md §3.3).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { activityPace, eachInMinutes, inMinutes, sessionPace, Unit, type Pace } from "../src/units.ts"
import { FakeTime, session, type Json } from "./helpers.ts"

interface Tree { apples: number; name: string }
const tree = (apples: number, name = "Bramley"): Tree => ({ apples, name })

/** A unit whose apples may wait a minute; `sent` is all that went, and `before` what was held then. */
function unit(pace: Pace<Tree> = inMinutes<Tree>("apples")) {
  const time = new FakeTime()
  const sent: { value: Tree; beside: Json; before: Tree | undefined }[] = []
  const later: (() => void)[] = []
  let locked = false
  const it = new Unit<Tree>({ clock: time, timer: time, whenUnlocked: (op) => void (locked ? later.push(op) : op()) }, (value, beside, before) => void sent.push({ value, beside, before }), pace)
  const lock = (on: boolean) => {
    locked = on
    if (!on) for (const op of later.splice(0)) op()
  }
  return { it, time, sent, lock, apples: () => sent.map((s) => s.value.apples) }
}

describe("a unit", () => {
  it("what may wait goes when its time since the last sending is up, the latest alone; nobody holds it before", async () => {
    const { it, time, sent, apples } = unit()
    it.put(tree(1))
    await time.advance(20_000)
    it.put(tree(2))
    it.put(tree(3))
    assert.deepEqual([apples(), it.held?.apples, it.waits, time.pending], [[1], 1, true, 1])
    await time.advance(39_999)
    assert.deepEqual(apples(), [1])
    await time.advance(1)
    assert.deepEqual([apples(), sent[1].before, it.waits], [[1, 3], tree(1), false])
    await time.advance(60_000)
    it.put(tree(4))
    assert.deepEqual(apples(), [1, 3, 4], "after a quiet minute at once")
  })

  it("another change goes at once, and what waited is never sent after it", async () => {
    const { it, time, sent } = unit()
    it.put(tree(1))
    it.put(tree(2))
    it.put(tree(2, "Cox"))
    await time.advance(120_000)
    assert.deepEqual([sent.map((s) => s.value), time.pending], [[tree(1), tree(2, "Cox")], 0])
  })

  it("back to what everybody holds: nothing goes and nothing waits, unless there is something to say beside it", async () => {
    const { it, time, sent } = unit()
    it.put(tree(1))
    it.put(tree(2))
    it.put(tree(1))
    assert.deepEqual([it.waits, time.pending], [false, 0])
    it.put(tree(1), { paired: "ladder" }, true)
    it.put(tree(2), { changedBy: "Priya's phone" })
    assert.deepEqual(sent.map((s) => s.beside), [{}, { paired: "ladder" }, { changedBy: "Priya's phone" }])
  })

  it("the clock is set back an hour: what may not wait goes at once as ever, and what may wait doesn't wait the hour out", async () => {
    const { it, time, apples } = unit()
    it.put(tree(1))
    time.setBack(3_600_000)
    it.put(tree(1, "Cox"))
    time.setBack(3_600_000)
    it.put(tree(2, "Cox"))
    it.put(tree(3, "Cox"))
    await time.advance(60_000)
    assert.deepEqual(apples(), [1, 1, 2, 3])
  })

  it("its moment comes while a snapshot is taken: it goes right after, and not at all if it was dropped meanwhile", async () => {
    for (const dropped of [false, true]) {
      const { it, time, apples, lock } = unit()
      it.put(tree(1))
      it.put(tree(2))
      lock(true)
      await time.advance(60_000)
      assert.deepEqual(apples(), [1])
      if (dropped) it.drop()
      lock(false)
      assert.deepEqual(apples(), dropped ? [1] : [1, 2])
    }
  })
})

describe("which changes may wait", () => {
  it("a list's entries only while they are the same ones in the same order", () => {
    const pace = eachInMinutes<Tree>("name", "apples")
    assert.equal(pace([tree(1), tree(1, "Cox")], [tree(2), tree(3, "Cox")]), 60_000)
    assert.equal(pace([tree(1), tree(1, "Cox")], [tree(1, "Cox"), tree(1)]), 0)
    assert.equal(pace([tree(1)], [tree(1), tree(1, "Cox")]), 0)
  })

  it("a session's: the shortest wait of all that changed, and none for a field of which nothing is said", () => {
    const one = session("s-1", { agentSeconds: 1 }) as Json
    const ms = (change: Json) => sessionPace(one as never, { ...one, ...change } as never)
    assert.deepEqual([ms({ agentSeconds: 2 }), ms({ agentSeconds: 2, stirredAt: 5 }), ms({ agentSeconds: 2, refusedCalls: 77 })], [60_000, 1_000, 0])
    assert.equal(activityPace({}, {}), 1_000)
  })
})
