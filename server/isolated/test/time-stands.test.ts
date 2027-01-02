/** An isolated session that waits for the person (PROTOCOL §11.1, VS-1): its time stands still, it takes no place from others, and nothing ends it. By a clock that goes on for thirty days. */
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { queued, running } from "./helpers/commands.ts"
import { settle, until, World, type WorldOptions } from "./helpers/world.ts"

const TIMEOUT = { timeout: 60_000 }
const MIN = 60_000
const DAY = 1_440 * MIN
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, { limit: 1, ...o })
const status = (w: World, id: string): any => (w.sealed.command.status(id) as any).sessions[0]
const says = (w: World, id: string, state: object) => void w.cards.set(id, { ...w.cards.get(id)!, id, state } as never)
const WORKS = { kind: "under_way", because: "main" }
const waits = (by: string) => ({ kind: "asks_you", by })
/** Some of its seconds go by, and what they wrote is on disk. */
async function seconds(w: World, n = 3): Promise<void> {
  for (let i = 0; i < n; i++) {
    w.h.move(10_000)
    await settle()
    await w.storage.idle()
  }
}
async function days(w: World, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    w.h.jump(DAY)
    await seconds(w, 1)
  }
}

for (const by of ["ask", "menu"]) {
  test(`thirty days with its question open (${by}), over a restart of the server: it runs on with the minutes it had, and they count again from the answer`, TIMEOUT, async (t) => {
    const w = await world(t)
    const id = await running(w, 1, { minutes: 45 })
    says(w, id, WORKS)
    w.h.move(15 * MIN)
    await seconds(w)
    const { endsAt } = w.record(id)
    says(w, id, waits(by))
    await seconds(w)
    const since = w.record(id).waitsSince
    assert.ok(since <= w.h.now && since > w.h.now - 60_000)
    assert.equal(status(w, id).endsAt, undefined, "no end is named that isn't one")
    await days(w, 15)
    await w.restart()
    await days(w, 15)
    assert.deepEqual([status(w, id).state, w.record(id).endsAt, w.record(id).waitsSince, w.record(id).endToldAt], ["running", endsAt, since, undefined])

    says(w, id, WORKS)
    await seconds(w)
    const rec = w.record(id)
    assert.equal(rec.waitsSince, undefined)
    assert.equal(rec.endsAt - endsAt, rec.waitedMs)
    const left = rec.endsAt - w.h.now
    assert.ok(left > 28 * MIN && left < 30 * MIN, String(left / MIN))
    assert.equal(status(w, id).endsAt, rec.endsAt)
    // Its own time over, it ends as every other.
    w.h.move(left + 1_000)
    await until(() => status(w, id).state === "ended")
    assert.equal(status(w, id).how, "timed_out")
  })
}

test("while it waits another has its place; answered, both go on, and none is ended for it", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 45 })
  says(w, id, WORKS)
  await queued(w, 2, { minutes: 45 })
  await seconds(w)
  assert.equal(w.line().waiting.length, 1)
  says(w, id, waits("ask"))
  await seconds(w)
  await until(() => w.line().waiting.length === 0)
  const other = (w.sealed.command.status() as any).sessions.find((s: any) => s.sessionId !== id).sessionId
  await until(() => status(w, other).state === "running")
  assert.deepEqual([w.line().running, w.line().waiting.length], [1, 0])
  says(w, id, WORKS)
  says(w, other, WORKS)
  await seconds(w)
  assert.deepEqual([status(w, id).state, status(w, other).state], ["running", "running"])
})

test("a question it ended its turn with holds nothing: its work is done, and its time runs", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 30 })
  says(w, id, waits("question_in_words"))
  await seconds(w)
  assert.equal(w.record(id).waitsSince, undefined)
  w.h.move(30 * MIN)
  await until(() => status(w, id).state === "ended")
})
