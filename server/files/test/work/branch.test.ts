/** Bringing the work as a new branch: the one thing the server writes into a `.git` (NS-28 as grown, TS-8, TS-9, TS-12). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import * as zlib from "node:zlib"
import { footprint, listen, swap } from "../changes/kit.ts"
import { oid } from "../changes/git-maker.ts"
import { goodBranch } from "../../src/work/gitwrite.ts"
import type { BringWay } from "../../src/work/types.ts"
import { filesOf, fsck, objectsOf } from "./check.ts"
import { commit, desk, tree, type Desk } from "./kit.ts"

const branch = (name = "nebrio/work"): BringWay => ({ kind: "branch", name })

describe("bringing as a branch", { timeout: 120_000 }, () => {
  let d: Desk
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  const tip = (name = "nebrio/work"): string => fs.readFileSync(path.join(d.real.git, "refs/heads", name), "utf8").trim()
  const text = (id: string): string => objectsOf(d.real.git).get(id)!.data.toString()
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  test("T-1.4, NS-28: the session's commits as they are and one more for the rest; nothing is checked out, no other thing in .git changes", () => {
    d.begin({ "a.txt": "a\n", "dir/b.txt": "b\n" })
    const c1 = commit(d.copy, { "a.txt": "a2\n", "dir/b.txt": "b\n" }, "One")
    const c2 = commit(d.copy, { "a.txt": "a2\n", "dir/b.txt": "b\n", "dir/c.sh": { mode: 0o100755, data: "c\n" } }, "Two")
    fs.writeFileSync(inCopy("dir/ü.txt"), "u\n")
    fs.rmSync(inCopy("dir/b.txt"))
    fs.mkdirSync(path.join(d.copy.git, "hooks"))
    fs.writeFileSync(path.join(d.copy.git, "hooks/post-checkout"), "#!/bin/sh\n", { mode: 0o755 })
    fs.writeFileSync(path.join(d.real.root, "a.txt"), "the person's own change in the same file\n")
    const was = footprint(d.real.root)
    const h = listen(() => d.bring(branch()))
    assert.deepEqual(h.value, { r: "brought", how: "branch", branch: "nebrio/work", files: 4, commits: 3, notBrought: [], notBroughtTotal: 0 })
    assert.deepEqual(h.started, [])
    const refs = fsck(d.real.git)
    assert.deepEqual(Object.keys(refs), ["refs/heads/main", "refs/heads/nebrio/work"])
    assert.deepEqual(filesOf(d.real.git, tip()), { "a.txt": "100644 a2\n", "dir/c.sh": "100755 c\n", "dir/ü.txt": "100644 u\n" })
    assert.match(text(tip()), new RegExp(`^tree .*\\nparent ${c2}\\nauthor Isolated session <> \\d+ \\+0000\\n`))
    assert.match(text(c2), new RegExp(`\\nparent ${c1}\\n`))
    const now = footprint(d.real.root)
    for (const [p, v] of Object.entries(was)) if (!/^\.git\/(objects|refs)/.test(p)) assert.equal(now[p], v, p)
    assert.deepEqual(Object.keys(now).filter((p) => !(p in was) && !/^\.git\/objects\/[0-9a-f]{2}(\/[0-9a-f]{38})?$/.test(p)).sort(), [".git/refs/heads/nebrio", ".git/refs/heads/nebrio/work"], "TS-8: no hook, no lock, nothing half written")
  })

  test("everything committed: no commit is made up; nothing at all: nothing", () => {
    d.begin({ "a.txt": "a\n" })
    assert.deepEqual(d.bring(branch()), { r: "nothing", notBrought: [] })
    const c = commit(d.copy, { "a.txt": "b\n" })
    assert.ok(d.bring(branch()).r === "brought" && tip() === c)
  })

  test("closed files stay as they were in every commit, and only there new commits take the old ones' place", () => {
    d.begin({ "a.txt": "a\n", ".env": "K=old\n" })
    const c1 = commit(d.copy, { "a.txt": "1\n", ".env": "K=old\n" }, "Clean")
    commit(d.copy, { "a.txt": "1\n", ".env": "K=rarest\n", "keys/id_rsa": "rarest too\n" }, "With a secret")
    commit(d.copy, { "a.txt": "2\n", ".env": "K=rarest\n", "keys/id_rsa": "rarest too\n" }, "After it")
    const r = d.bring(branch())
    assert.ok(r.r === "brought" && r.commits === 3, JSON.stringify(r))
    assert.deepEqual([...r.notBrought].sort(), [".env", "keys/id_rsa"])
    fsck(d.real.git)
    assert.deepEqual(filesOf(d.real.git, tip()), { ".env": "100644 K=old\n", "a.txt": "100644 2\n" })
    assert.ok(objectsOf(d.real.git).has(c1), "the one before is itself")
    assert.ok(![...objectsOf(d.real.git).values()].some((o) => o.data.includes("rarest")), "not even as an object nobody names")
  })

  test("merges and a branch of the session's own come whole; so does one that begins anew, without a parent", () => {
    d.begin({ "a.txt": "a\n" })
    const base = d.at.beganAtCommit
    const x = d.copy.commit({ "a.txt": "x\n" }, "X", { parents: [base], ref: null })
    const y = d.copy.commit({ "a.txt": "a\n", "y.txt": "y\n" }, "Y", { parents: [base], ref: null })
    const files = { "a.txt": "x\n", "y.txt": "y\n" }
    d.copy.checkout(files)
    const m = d.copy.commit(files, "Merge", { parents: [x, y] })
    d.copy.index(files)
    const r = d.bring(branch())
    assert.ok(r.r === "brought" && r.commits === 3 && tip() === m, JSON.stringify(r))
    fsck(d.real.git)
    d.copy.commit(files, "No parent", { parents: [] })
    assert.equal(d.bring(branch("lone")).r, "brought")
    fsck(d.real.git)
    assert.deepEqual(filesOf(d.real.git, tip("lone")), { "a.txt": "100644 x\n", "y.txt": "100644 y\n" })
  })

  test("a name that is there, below or above one that is, packed, or git wouldn't take", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy("a.txt"), "b\n")
    d.real.ref("refs/heads/x/y", d.at.beganAtCommit)
    d.real.packedRefs({ "refs/heads/packed": d.at.beganAtCommit, "refs/heads/p/q": d.at.beganAtCommit })
    fs.writeFileSync(path.join(d.real.git, "refs/heads/held.lock"), "")
    const was = footprint(path.join(d.real.git, "refs"))
    for (const n of ["held", "main", "p", "packed", "packed/a", "x", "x/y", "x/y/z"]) assert.deepEqual(d.bring(branch(n)), { r: "name_taken" }, n)
    for (const n of ["", "-a", "a..b", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "/a", "a/", "a//b", ".a", "a/.b", "a.lock", "a.", "@", "HEAD", "a@{1}", "../../x", "a\nb", "x".repeat(201)]) {
      assert.equal(goodBranch(n), false, n)
      assert.deepEqual(d.bring(branch(n)), { r: "bad_name" }, n)
    }
    assert.deepEqual(footprint(path.join(d.real.git, "refs")), was)
    assert.equal(d.bring(branch("schön/1")).r, "brought")
    assert.ok(fs.existsSync(path.join(d.real.git, "refs/heads/schön/1")))
  })

  test("TS-12: somebody makes the same branch in the very moment: theirs stays", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy("a.txt"), "b\n")
    const theirs = d.at.beganAtCommit
    const putBack = swap("linkSync", (real) => (a, b) => {
      if (String(b).endsWith("/race")) d.real.ref("refs/heads/race", theirs)
      real(a, b)
    })
    try {
      assert.deepEqual(d.bring(branch("race")), { r: "name_taken" })
    } finally {
      putBack()
    }
    assert.equal(tip("race"), theirs)
    assert.deepEqual(fs.readdirSync(path.join(d.real.git, "refs/heads")).sort(), ["main", "race"])
  })

  test("TS-9: the real folder's refs or objects swapped for a link: nothing written outside", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy("a.txt"), "b\n")
    const out = path.join(d.b.home, "outside")
    fs.renameSync(path.join(d.real.git, "refs"), out)
    fs.symlinkSync(out, path.join(d.real.git, "refs"))
    const seen = tree(out)
    const r = d.bring(branch())
    assert.notEqual(r.r, "brought")
    assert.deepEqual(tree(out), seen)
  })

  test("TS-9: objects git would call broken, or that would make it run something, never get into the real repository", () => {
    d.begin({ "a.txt": "a\n" })
    const blob = d.copy.object("blob", "x")
    const row = (mode: string, name: string, id: string): Buffer => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, "hex")])
    const evil = d.copy.object("tree", row("100644", "config", blob))
    const mod = d.copy.object("blob", '[submodule "x"]\n\tpath = x\n\turl = -u./payload\n')
    const up = d.copy.object("blob", '[submodule "../../x"]\n\tpath = x\n\turl = https://example.org\n')
    const trees: Record<string, Buffer> = {
      "a .git": row("40000", ".git", evil), "a .GIT": row("40000", ".GIT", evil), "git~1": row("40000", "git~1", evil), "a hidden mark in .git": row("40000", ".g\u200cit", evil),
      "a mode of its own": row("100666", "a", blob), "twice": Buffer.concat([row("100644", "a", blob), row("100644", "a", blob)]), "out of order": Buffer.concat([row("100644", "b", blob), row("100644", "a", blob)]),
      ".gitmodules as a link": row("120000", ".gitmodules", blob), "an address that is an option": row("100644", ".gitmodules", mod), "a submodule outside": row("100644", ".gitmodules", up),
    }
    for (const [what, t] of Object.entries(trees)) {
      d.copy.commit({}, "Trap", { tree: d.copy.object("tree", t), parents: [d.at.beganAtCommit] })
      const r = d.bring(branch())
      if (t === trees["an address that is an option"] || t === trees["a submodule outside"]) {
        // One file that stays here costs only itself: the commits come without it, and nothing of it does.
        assert.equal(r.r, "brought", what)
        for (const bad of [mod, up, d.copy.object("tree", t)]) assert.ok(!objectsOf(d.real.git).has(bad), what)
        assert.ok(fsck(d.real.git)["refs/heads/nebrio/work"], what)
        fs.rmSync(path.join(d.real.git, "refs/heads/nebrio/work"))
        continue
      }
      // Git's own folder by its plain name isn't even read as a folder; the rest is what a strict check of git's refuses.
      assert.deepEqual(r, /^a \.git$/i.test(what) ? { r: "incomplete" } : { r: "failed", why: "unsound" }, what)
      assert.equal(fs.existsSync(path.join(d.real.git, "refs/heads/nebrio/work")), false, what)
    }
    const tr = d.copy.trees({ "a.txt": "b\n" })[""]!
    for (const [what, body] of Object.entries({
      "no author": `tree ${tr}\nparent ${d.at.beganAtCommit}\n\nx\n`, "a line of its own": `tree ${tr}\nparent ${d.at.beganAtCommit}\nauthor Priya <priya> 1 +0000\ncommitter Priya <priya> 1 +0000\ntree ${tr}\n\nx\n`,
      "a time that isn't one": `tree ${tr}\nparent ${d.at.beganAtCommit}\nauthor Priya <priya> 99999999999999999999 +0000\ncommitter Priya <priya> 1 +0000\n\nx\n`,
    })) {
      d.copy.moveHead(d.copy.object("commit", body))
      const r = d.bring(branch())
      assert.deepEqual(r, { r: "failed", why: "unsound" }, what)
    }
    assert.deepEqual(Object.keys(fsck(d.real.git)), ["refs/heads/main"])
  })

  test("TS-9: an object that isn't what its name says is never carried over", () => {
    d.begin({ "a.txt": "a\n" })
    commit(d.copy, { "a.txt": "good\n" })
    const id = oid("blob", Buffer.from("good\n"))
    fs.rmSync(d.copy.looseFile(id), { force: true })
    fs.writeFileSync(d.copy.looseFile(id), zlib.deflateSync(Buffer.from("blob 5\0evil\n")))
    const r = d.bring(branch())
    assert.deepEqual(r, { r: "failed", why: "unreadable" })
    assert.ok(!objectsOf(d.real.git).has(id))
  })

  test("a worktree's folder: the branch goes where its repository keeps them", async () => {
    const id = d.real.begin({ "a.txt": "a\n" })
    const w = d.real.worktree(path.join(d.b.code, "side"), { branch: "side", at: id })
    w.checkout({ "a.txt": "a\n" })
    w.index({ "a.txt": "a\n" })
    const m = d.copyTo(w.root)
    assert.ok(m.r === "made")
    d.at = { copy: path.join(d.keep, "orchard"), real: m.real, beganAtCommit: m.beganAtCommit }
    fs.writeFileSync(inCopy("a.txt"), "b\n")
    assert.equal(d.bring(branch()).r, "brought")
    assert.ok(fsck(d.real.git)["refs/heads/nebrio/work"])
  })
})
