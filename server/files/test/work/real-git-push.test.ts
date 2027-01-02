/**
 * The repository a push is made from, held against git itself: `git fsck` and a push into a folder, in the
 * test only and without anybody's settings. Skipped, and said so, where git isn't there or may not be run.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { makeOutgoing } from "../../src/work/outgoing.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { OutgoingHow } from "../../src/work/types.ts"
import { git, noGit } from "../helpers/real-git.ts"
import { commit, desk } from "./kit.ts"

test("TS-71: git finds the repository for a push sound, and pushes from it what was shown", { timeout: 60_000, skip: noGit }, async () => {
  const d = await desk()
  try {
    const files = { "a.txt": "a\n", "dir/b.txt": "b\n" }
    d.begin(files)
    const tip = commit(d.copy, { ...files, "a.txt": "a2\n" }, "The session's")
    const ways: [string, OutgoingHow][] = [["one", { kind: "one", leaveOut: [], title: "Sort", text: "Why." }], ["as", { kind: "as_they_are" }]]
    for (const [name, how] of ways) {
      const to = path.join(d.b.root, "state", name)
      const m = makeOutgoing({ kind: "outgoing", judge: d.b.judge, ms: 20_000, within: 20_000, ...d.at, digest: d.read().digest, how, to }, new WorkKit())
      assert.ok(m.r === "made", JSON.stringify(m))
      if (name === "as") assert.equal(m.commit, tip)
      git(to, "fsck", "--strict", "--full")
      const place = path.join(d.b.root, "state", `${name}.git`)
      fs.mkdirSync(place)
      git(place, "init", "--bare", "-q")
      git(to, "push", "-q", place, `${m.commit}:refs/heads/nebrio/sort`)
      git(place, "fsck", "--strict", "--full")
      assert.equal(git(place, "rev-parse", "refs/heads/nebrio/sort").trim(), m.commit)
      assert.equal(git(place, "rev-list", "--count", "nebrio/sort").trim(), "2")
      assert.equal(git(place, "show", "nebrio/sort:a.txt"), "a2\n")
    }
  } finally {
    await d.done()
  }
})
