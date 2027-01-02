/**
 * Who gives way when every place is taken (`places.ts`): counted, without a socket.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Places } from "../src/places.ts"
import { CONNECTIONS_PER_DEVICE_MAX, STRANGERS_MAX, STRANGERS_PER_SOURCE_MAX } from "../src/values.ts"

function filled(sources: string[], busy: Set<string> = new Set()) {
  const p = new Places<string>((who) => busy.has(who))
  for (const s of sources) for (let i = 0; i < STRANGERS_PER_SOURCE_MAX; i++) assert.equal(p.enter(`${s}${i}`, s), null)
  return p
}

test("at an address that has its fill the oldest that asks for nothing gives way, and the oldest of all where every one asks", () => {
  const busy = new Set(["a0", "a1"])
  const p = filled(["a"], busy)
  assert.equal(p.enter("new", "a"), "a2")
  for (let i = 0; i < STRANGERS_PER_SOURCE_MAX; i++) busy.add(`a${i}`)
  busy.add("new")
  assert.equal(p.enter("newer", "a"), "a0")
  assert.deepEqual(p.counts(), { strangers: STRANGERS_PER_SOURCE_MAX, devices: 0 })
})

test("where all are taken, one at the address with the most gives way, never the phone that just came", () => {
  const p = filled(["a", "b", "c", "d"])
  assert.equal(p.counts().strangers, STRANGERS_MAX)
  assert.equal(p.enter("phone", "home"), "a0")
  for (let i = 0; i < 100; i++) assert.notEqual(p.enter(`again${i}`, "a"), "phone")
  assert.equal(p.counts().strangers, STRANGERS_MAX)
})

test("a device's own are counted by themselves, and what is over its number stays with the strangers", () => {
  const p = new Places<number>(() => false)
  for (let i = 0; i < CONNECTIONS_PER_DEVICE_MAX + 1; i++) {
    p.enter(i, "home")
    p.prove(i, "dv-pear")
  }
  assert.deepEqual(p.counts(), { strangers: 1, devices: CONNECTIONS_PER_DEVICE_MAX })
  p.leave(0)
  p.prove(CONNECTIONS_PER_DEVICE_MAX, "dv-pear")
  p.enter(99, "home")
  p.prove(99, "dv-plum")
  assert.deepEqual(p.counts(), { strangers: 0, devices: CONNECTIONS_PER_DEVICE_MAX + 1 })
})
