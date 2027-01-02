/** The check behind every change of a settings file (`setup/doc.ts`): what may be different afterwards, and what may not. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { editDoc } from "../src/setup/doc.ts"

test("AS-23: a list changes item by item, so comments and dates beside the change stay", () => {
  const json = '{\n  "allow": [\n    "Read(a)", // the orchard\n    "Read(b)",\n    "Read(c)" // the choir\n  ]\n}\n'
  assert.equal(editDoc("json", json, ["allow"], ["Read(a)", "Read(c)"]), json.replace('    "Read(b)",\n', ""))
  assert.equal(editDoc("json", json, ["allow"], ["Read(a)", "Read(b)", "Read(c)", "Read(d)"]), json.replace('"Read(c)" // the choir', '"Read(c)", // the choir\n    "Read(d)"'))
  const toml = "days = [2026-03-21, 2026-06-21, 5]\n"
  assert.equal(editDoc("toml", toml, ["days"], ["2026-03-21", "2026-06-21", 6]), toml.replace("5", "6"))
})

test("a file with nan in it can be changed", () => {
  assert.equal(editDoc("toml", "loudness = nan\nsongs = 1\n", ["songs"], 2), "loudness = nan\nsongs = 2\n")
})

test("a table that TOML never wrote goes with the last thing under it, one that was written stays", () => {
  assert.equal(editDoc("toml", "model = \"m\"\n\n[tree.quince]\nrow = 1\n", ["tree", "quince"], undefined), "model = \"m\"\n")
  assert.equal(editDoc("toml", "[tree]\n[tree.quince]\nrow = 1\n", ["tree", "quince"], undefined), "[tree]\n")
  assert.equal(editDoc("toml", "[tree]\nrow = 1\n", ["tree"], {}), "[tree]\n")
  assert.equal(editDoc("toml", "[tree.quince]\nrow = 1\n", ["tree"], {}), "[tree]\n")
})
