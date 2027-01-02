/** What a file is told to be, by its first bytes and its ending (PROTOCOL §6.7 `FileView`). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { firstCharacters, mimeOf, textOf } from "../src/view.ts"

const bytes = (s: string): Buffer => Buffer.from(s, "utf8")

test("text is what is whole UTF-8 without a NUL; where reading stopped, a character it cut is left out", () => {
  const song = bytes("Ó tamo ar an 🌳")
  for (let n = 0; n <= song.length; n++) {
    const whole = song.toString("utf8", 0, n).replace(/\ufffd+$/, "")
    assert.equal(textOf(song.subarray(0, n), true), whole, `${n} bytes, and more follow`)
    assert.equal(textOf(song.subarray(0, n), false), Buffer.byteLength(whole) === n ? whole : null, `${n} bytes and no more`)
  }
  assert.equal(textOf(bytes("\ufeffrow 1"), false), "row 1", "a mark of the byte order is none of its words")
  for (const bad of [Buffer.from([0x68, 0xc3, 0x28]), Buffer.from([0xff]), bytes("a\0b"), Buffer.from("grün", "latin1")]) assert.equal(textOf(bad, true), null, bad.toString("hex"))
})

test("the first characters, none of them halved", () => {
  assert.deepEqual([firstCharacters("ab🌳", 4), firstCharacters("ab🌳c", 4), firstCharacters("ab🌳c", 3), firstCharacters("", 3)], ["ab🌳", "ab🌳", "ab", ""])
})

test("a kind is told by the first bytes before the ending, whatever its letters' case", () => {
  assert.equal(mimeOf("songs.txt", bytes("%PDF-1.7\n")), "application/pdf")
  assert.equal(mimeOf("", bytes("SQLite format 3\0")), "application/vnd.sqlite3")
  assert.equal(mimeOf("songs", bytes("%PDF as a word")), undefined)
  assert.deepEqual(["INDEX.HTM", "app.mjs", "tree.svg", "a.webmanifest", "orchard"].map((n) => mimeOf(n)), ["text/html", "text/javascript", "image/svg+xml", "application/manifest+json", undefined])
})
