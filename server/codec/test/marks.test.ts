import assert from "node:assert/strict"
import { test } from "node:test"
import { isPile, withoutPiles } from "../src/index.ts"

const WRITTEN = ["cafe\u0301", "Vie\u0323\u0302t", "\u0939\u093f\u0928\u094d\u0926\u0940", "\u0e17\u0e35\u0e48", "\u05e9\u05c1\u05b8\u05dc\u05d5\u05b9\u05dd", "\u1019\u103c\u103d\u1031\u1037"]

test("marks a language writes stay, whatever its script; of a pile the rest goes, or is said", () => {
  for (const t of WRITTEN) assert.equal(withoutPiles(t), t)
  assert.equal(withoutPiles("e\u0301\u0302\u0303\u0304!"), "e\u0301\u0302!")
  assert.equal(withoutPiles("\u1019\u103c\u103d\u1031\u1037\u1037!"), "\u1019\u103c\u103d\u1031\u1037!")
  assert.equal(withoutPiles("e\u0301\u0302\u0303", () => "?"), "e\u0301\u0302?")
  assert.deepEqual(["\u0301\u0302", "\u0301\u0302\u0303", "\u103c\u103d\u1031\u1037", "\u103c\u103d\u1031\u1037\u1037"].map(isPile), [false, true, false, true])
})
