/** Tickets for a side of a comparison: bytes in memory, not too many of them, gone after half a minute. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Tickets } from "../../src/tickets.ts"
import { TestClock } from "../helpers/world.ts"

test("CS-43: a picture waits thirty seconds for the one device it is meant for, which can fetch it once; beyond 128 MB the oldest give way", () => {
  const clock = new TestClock()
  const later: (() => void)[] = []
  const t = new Tickets(clock, { after: (_ms, fn) => (later.push(fn), () => {}) })
  const put = (mb: number): string => t.issue({ deviceId: "d", what: new Uint8Array(mb * 1024 * 1024), size: mb * 1024 * 1024, mime: "image/png" })
  const [a, b, c] = [put(48), put(48), put(48)]
  assert.ok(t.take(a, "d") === null)
  assert.ok(t.take(b, "other") === null)
  assert.equal(t.take(b, "d")?.size, 48 * 1024 * 1024)
  assert.ok(t.take(b, "d") === null)
  clock.advance(30_001)
  assert.ok(t.take(c, "d") === null)
  put(1)
  for (const fn of later) fn()
  assert.equal(t.size, 0)
})
