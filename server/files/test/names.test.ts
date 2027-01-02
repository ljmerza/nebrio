/** Lists 1 and 2 stand here as the contract has them, row by row, and close what the public collection of gitleaks knows by name alone. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import { CLOSED_PLACES, MAC_ASKS_BEFORE, SECRET_NAMES, SYSTEM_PLACES, secretName } from "../src/names.ts"

const LISTS = fs.readFileSync(new URL("../../../contract/LISTS.md", import.meta.url), "utf8")
const MAC = "\n**On a Mac, judged without being touched**"
/** The first column of a part's table; the Mac's own one, at the end of part 1, is apart. */
function rows(part: number | "mac"): string[] {
  const from = part === "mac" ? LISTS.indexOf(MAC) : LISTS.indexOf(`\n## ${part}. `)
  const text = LISTS.slice(from, part === 1 ? LISTS.indexOf(MAC) : LISTS.indexOf(`\n## ${part === "mac" ? 2 : part + 1}. `))
  return [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]!)
}

test("every place of list 1 is closed, and none is here that isn't in it", () => {
  const listed = rows(1)
  assert.ok(listed.length > 100)
  assert.deepEqual(CLOSED_PLACES.map((p) => p.place), listed.filter((p) => !p.startsWith("/")))
  for (const p of listed.filter((p) => p.startsWith("/"))) assert.ok(SYSTEM_PLACES.includes(p), p)
})

test("CS-48: the places a Mac asks about are the contract's, all of them", () => {
  assert.deepEqual(MAC_ASKS_BEFORE.map(([place]) => place.replace(/^~\//, "")).sort(), rows("mac").sort())
  // Each with the key it is here for.
  for (const [place, keys] of MAC_ASKS_BEFORE) {
    const row = LISTS.split("\n").find((l) => l.startsWith(`| \`${place.replace(/^~\//, "")}\` |`) && l.includes("UsageDescription"))
    for (const key of keys.split(", ")) assert.ok(row?.includes(`\`${key}\``), `${place}: ${key}`)
  }
})

test("every name of list 2 is closed; the one beside them was recorded", () => {
  // The table after it has the parts of a name that mark a sample, which stays open.
  const marks = ["dist", "example", "sample"]
  const both = rows(2)
  assert.deepEqual(both.slice(-marks.length), marks)
  for (const mark of marks) assert.equal(secretName(`.env.${mark}`), false, mark)
  const listed = both.slice(0, -marks.length)
  assert.ok(listed.length > 80)
  assert.deepEqual(SECRET_NAMES.map((s) => s.name).filter((n) => !listed.includes(n)), [".credentials.json"])
  assert.deepEqual(listed.filter((n) => !SECRET_NAMES.some((s) => s.name === n)), [])
})

test("each entry says what it holds and where that is known from", () => {
  for (const e of [...CLOSED_PLACES.map((p) => ({ at: p.place, says: p.holds, from: p.from })), ...SECRET_NAMES.map((s) => ({ at: s.name, says: s.why, from: s.from }))]) {
    assert.ok(e.says.length > 3 && !/the same$/.test(e.says), e.at)
    assert.ok(e.from.length > 3, e.at)
  }
})

test("what gitleaks takes for a secret by a file's name alone is closed", () => {
  // All of its rules with a `path` were gone through (the copy of December 2026). Two name a file of secrets: `pkcs12-file` and `nuget-config-password`. The
  // others narrow a rule about contents to an ending every project is full of (`.php`, `.tf`, `.yaml`), and those files stay open.
  for (const name of ["harbour.p12", "harbour.pfx", "NuGet.Config", "nuget.config"]) assert.equal(secretName(name), true, name)
  for (const name of ["deploy.yaml", "index.php", "main.tf"]) assert.equal(secretName(name), false, name)
})
