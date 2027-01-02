/** What both line readers take from a text: a change's lines and their numbers, and a terminal's words without its codes. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { hunksFromDiff, withoutTerminalCodes } from "../src/happen.ts"

test("a change's own lines may begin as a diff's head does; only what stands before the first place is the head", () => {
  const diff = "--- a/pears.sql\n+++ b/pears.sql\n@@ -1,4 +1,4 @@\n create table pears;\n--- the old remark\n+++ row;\n\n drop table plums;\n@@ -9 +9 @@\n-- one\n+two\n"
  assert.deepEqual(hunksFromDiff(diff), {
    hunks: [
      { header: "@@ -1,4 +1,4 @@", lines: [" create table pears;", "--- the old remark", "+++ row;", " ", " drop table plums;"] },
      { header: "@@ -9 +9 @@", lines: ["-- one", "+two"] },
    ],
    added: 2,
    removed: 2,
  })
  // Without a head or a place, as Codex may write it.
  assert.deepEqual(hunksFromDiff("-pear\n+quince\n\\ No newline at end of file\n"), { hunks: [{ header: "@@", lines: ["-pear", "+quince"] }], added: 1, removed: 1 })
  assert.deepEqual(hunksFromDiff(""), { hunks: [], added: 0, removed: 0 })
})

test("a terminal's codes go, whatever they set (ECMA-48), and its words stay", () => {
  assert.equal(withoutTerminalCodes("\u001b[1mripe\u001b[0m \u001b[38:2::120:40:9mpears\u001b[m \u001b[>4;1mand\u001b[?25l \u001b]8;;https://quaver.example/\u001b\\plums\u001b]8;;\u0007"), "ripe pears and plums")
})
