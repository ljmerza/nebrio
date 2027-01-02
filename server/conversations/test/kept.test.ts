/** The two small tools that many readers here share: what was read of a file and is kept, and a few at a time. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { eachOf } from "../src/few.ts"
import { Kept } from "../src/kept.ts"

test("what was read of a file is kept while its size and time stay, for so many files, those asked for last", async () => {
  const kept = new Kept<string>(2)
  const read: string[] = []
  const ask = (path: string, size = 1, mtimeMs = 1) => kept.of(path, { size, mtimeMs }, async () => (read.push(path), `${path} of ${size} at ${mtimeMs}`))
  assert.deepEqual(await Promise.all([ask("pear"), ask("pear")]), ["pear of 1 at 1", "pear of 1 at 1"])
  assert.equal(await ask("pear", 2), "pear of 2 at 1")
  assert.equal(await ask("pear", 2, 5), "pear of 2 at 5")
  assert.deepEqual(read.splice(0), ["pear", "pear", "pear"])
  await ask("plum")
  await ask("pear", 2, 5)
  await ask("quince") // the plum was asked for before the pear was again
  await ask("pear", 2, 5)
  await ask("plum")
  assert.deepEqual(read, ["plum", "quince", "plum"])
})

test("what couldn't be read is asked for anew", async () => {
  const kept = new Kept<string>(2)
  const of = { size: 1, mtimeMs: 1 }
  await assert.rejects(kept.of("pear", of, () => Promise.reject(new Error("EIO"))), /EIO/)
  assert.equal(await kept.of("pear", of, async () => "ripe"), "ripe")
})

test("a few at a time: never more than that, all in the end, the answers in the order asked", async () => {
  let now = 0
  let most = 0
  const answers = await eachOf([5, 1, 4, 2, 3, 0], 3, async (n) => {
    most = Math.max(most, ++now)
    for (let i = 0; i < n; i++) await null
    now--
    return n * 10
  })
  assert.deepEqual([answers, most, now], [[50, 10, 40, 20, 30, 0], 3, 0])
  assert.deepEqual(await eachOf([], 3, async (n) => n), [])
})
