/** The reckoning behind "is there memory for one more" (DESIGN §10.34, SAFETY TS-161): the contract's own examples, and what isn't known. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { fits, haveToEnd, isTight, moreFit } from "../src/room.ts"

const GB = 1024 ** 3
const at = (total: number, free: number | null, running: (number | null)[] = [], starting = 0) => ({ total: total * GB, free: free === null ? null : free * GB, running: running.map((r) => (r === null ? null : r * GB)), starting })

test("TS-161: the contract's examples: 8 GB with 5 free are 2 more, 16 with 11 are 7, 32 with 25 are 21", () => {
  assert.deepEqual([moreFit(at(8, 5)), moreFit(at(16, 11)), moreFit(at(32, 25))], [2, 7, 21])
})
test("counting one by one comes to the same: each that is being started takes its whole gigabyte", () => {
  for (const [total, free, most] of [[8, 5, 2], [16, 11, 7], [32, 25, 21]] as const) {
    let n = 0
    while (moreFit(at(total, free, [], n)) > 0) n++
    assert.equal(n, most)
  }
})
test("one that runs still may come to need what it lacks to 1 GB, and one that holds more takes nothing twice", () => {
  assert.equal(moreFit(at(16, 6, [0.25])), 1)
  assert.equal(moreFit(at(16, 6, [3])), 2)
  assert.equal(moreFit(at(16, 6, [null])), moreFit(at(16, 6, [0])))
})
test("memory that can't be read is enough for one and not for a second; a computer that is short itself lets none start in Docker's machine", () => {
  assert.deepEqual([moreFit(at(16, null)), moreFit(at(16, null, [0.2])), moreFit(at(16, null, [], 1))], [1, 0, 0])
  assert.equal(moreFit({ ...at(8, 7), short: true }), 0)
})
test("the sizes: how many that fill it fit, reckoned from all memory less what is kept", () => {
  assert.deepEqual([2, 4, 8, 16].map((gb) => fits(16 * GB, gb)), [7, 3, 1, 0])
  assert.deepEqual([2, 4, 8].map((gb) => fits(8 * GB, gb)), [3, 1, 0])
})
test("TS-162: only as many give way as one more needs, and none where all of them wouldn't be enough", () => {
  // 16 GB, 4.4 free, three at rest with 300 MB each: each one that ends gives back what it holds and what it might have come to need.
  assert.equal(moreFit(at(16, 4.4, [0.3, 0.3, 0.3])), 0)
  assert.equal(haveToEnd(at(16, 5.4, [0.3, 0.3, 0.3]), [0.3 * GB, 0.3 * GB, 0.3 * GB]), 2)
  assert.equal(haveToEnd(at(16, 1.5, [0.3]), [0.3 * GB]), null)
  assert.deepEqual([isTight(at(16, 0.9)), isTight(at(16, 1.1))], [true, false])
})
