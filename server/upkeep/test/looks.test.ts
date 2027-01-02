/** When the server looks for a release and for the agents' versions. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { HOUR, MINUTE } from "../src/numbers.ts"
import { Looks } from "../src/upkeep/looks.ts"
import { FakeTime, settle } from "./kit.ts"
import { FakeGithub } from "./release-kit.ts"

function looks(o: { on?: boolean; later?: number; fail?: boolean } = {}) {
  const time = new FakeTime()
  const github = new FakeGithub()
  const w = { on: o.on ?? true, order: [] as string[], agents: 0 }
  const spread: number[] = []
  const l = new Looks({
    timer: time,
    releases: github.source,
    selfUpdate: () => ({ looks: () => w.on, looking: () => w.order.push("looking"), take: async () => { w.order.push("server"); if (o.fail) throw new Error("broken") } }) as never,
    appOffers: () => ({ take: async () => void w.order.push("app") }) as never,
    agents: async () => { w.agents++; if (o.fail) throw new Error("broken") },
    random: (below) => (spread.push(below), o.later ?? 0),
  })
  return { l, w, time, github, spread }
}

test("ten minutes after the start, then every eight hours, each a random part of an hour later", async () => {
  const { l, w, time, spread } = looks({ later: 7 * MINUTE })
  l.start()
  await time.advance(17 * MINUTE - 1)
  assert.equal(w.agents, 0)
  await time.advance(1)
  assert.equal(w.agents, 1)
  await time.advance(8 * HOUR + 7 * MINUTE - 1)
  assert.equal(w.agents, 1)
  await time.advance(1)
  await settle(20)
  assert.equal(w.agents, 2)
  assert.deepEqual(w.order, ["looking", "app", "server", "looking", "app", "server"], "the app first: the server may be another one afterwards")
  assert.ok(spread.every((s) => s === HOUR))
  l.stop()
  assert.equal(time.pending(), 0)
})

test("CS-54: with the switch off nothing is asked of the release's place; the agents are looked at all the same", async () => {
  const { l, w, time, github } = looks({ on: false })
  l.start()
  await time.advance(24 * HOUR)
  assert.deepEqual([github.asked.length, w.order, w.agents], [0, [], 3])
  l.stop()
})

test("one that fails keeps neither the other nor the next from coming", async () => {
  const { l, w, time } = looks({ fail: true })
  l.start()
  await time.advance(9 * HOUR)
  await settle(20)
  assert.deepEqual([w.agents, w.order.filter((x) => x === "server").length], [2, 2])
  l.stop()
})

test("whoever asks while a look goes on gets that one", async () => {
  const { l, w } = looks()
  await Promise.all([l.release(), l.release()])
  assert.equal(w.order.filter((x) => x === "looking").length, 1)
})
