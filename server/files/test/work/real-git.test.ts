/**
 * What is written, held against git itself: `git fsck --strict` and `git apply`, in the test only and
 * without anybody's settings. Skipped, and said so, where git isn't there or may not be run.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { git, noGit } from "../helpers/real-git.ts"
import { commit, desk, tree } from "./kit.ts"
import { removeScratch, scratch } from "../helpers/world.ts"

test("TS-8, TS-9: git finds the copy, the branch and the patch sound", { timeout: 60_000, skip: noGit }, async () => {
  const d = await desk()
  const out = await scratch()
  try {
    const bin = Buffer.from(Array.from({ length: 500 }, (_, i) => i % 256))
    const files = { "a.txt": "a\nb\n", "dir/ü.bin": bin, "run.sh": { mode: 0o100755, data: "r\n" }, link: { mode: 0o120000, data: "a.txt" } }
    d.begin(files)
    git(d.at.copy, "fsck", "--strict", "--full")
    assert.equal(git(d.at.copy, "status", "--porcelain"), "")
    commit(d.copy, { ...files, "a.txt": "a\nc\n" })
    fs.cpSync(d.at.copy, out, { recursive: true, verbatimSymlinks: true })
    fs.writeFileSync(path.join(d.at.copy, "dir/ü.bin"), Buffer.concat([bin, bin]))
    fs.writeFileSync(path.join(d.at.copy, "a.txt"), "a\nc")
    fs.writeFileSync(path.join(d.at.copy, "with space"), "new\n")
    fs.rmSync(path.join(d.at.copy, "run.sh"))
    assert.equal(d.patch().r, "patch")
    git(out, "apply", "--check", d.patchFile)
    git(out, "apply", d.patchFile)
    assert.deepEqual(tree(out), tree(d.at.copy))
    assert.equal(d.bring({ kind: "branch", name: "nebrio/work" }).r, "brought")
    git(d.real.root, "fsck", "--strict", "--full")
    assert.equal(git(d.real.root, "rev-list", "--count", `${d.at.beganAtCommit}..nebrio/work`).trim(), "2")
  } finally {
    await removeScratch(out)
    await d.done()
  }
})
