/** The copy a session works on (TS-8; T-1.4, the copy): a repository of its own, with nothing that leads back. */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { makeCopy } from "../../src/work/copy.ts"
import { WorkKit } from "../../src/work/reader.ts"
import { footprint, listen, short } from "../changes/kit.ts"
import { fsck, filesOf, objectsOf } from "./check.ts"
import { desk, tree, type Desk } from "./kit.ts"

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 37) % 256))])

describe("the copy", { timeout: 120_000 }, () => {
  let d: Desk
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  test("holds every file of the commit, clean and sound, on the same branch; what isn't committed isn't in it", () => {
    const files = { "a.txt": "a\n", "dir/b.sh": { mode: 0o100755, data: "#!/bin/sh\n" }, "dir/deep/ü b.png": PNG, "to-a": { mode: 0o120000, data: "a.txt" }, "empty": "" }
    d.real.begin(files)
    d.real.pack({ delta: "ofs" })
    fs.writeFileSync(path.join(d.real.root, "a.txt"), "not committed\n")
    fs.writeFileSync(path.join(d.real.root, "new.txt"), "nor this\n")
    const was = footprint(d.real.root)
    const h = listen(() => d.copyTo())
    const m = h.value
    assert.ok(m.r === "made", JSON.stringify(m))
    assert.deepEqual({ ...m, bytes: 0 }, { r: "made", real: d.real.root, inside: "", beganAtCommit: d.real.headId(), beganOnBranch: "main", files: 5, bytes: 0, submodules: 0, pointers: 0, closed: [] })
    const to = path.join(d.keep, "orchard")
    assert.deepEqual(tree(to), { "a.txt": "644 a\n", "dir/b.sh": "755 #!/bin/sh\n", "dir/deep/ü b.png": `644 ${PNG.toString("latin1")}`, empty: "644 ", "to-a": "-> a.txt" })
    assert.deepEqual(fsck(path.join(to, ".git")), { "refs/heads/main": d.real.headId() })
    assert.equal(Object.keys(filesOf(path.join(to, ".git"), d.real.headId()!)).length, 5)
    assert.equal(fs.statSync(to).mode & 0o777, 0o700)
    // Seen by the reader of changes, whose judge lets it: nothing is changed in it.
    const seen = d.b.judge
    seen.settings = { ...seen.settings, projectsFolder: d.keep }
    seen.privatePlaces = []
    assert.deepEqual(short(d.b.look(to)), [])
    assert.deepEqual(footprint(d.real.root), was, "the real folder is as it was, times too")
    assert.deepEqual(h.started, [])
    assert.deepEqual(h.wrote.filter((p) => p.startsWith("follows links")), [])
  })

  test("TS-8: no alternates, no remotes, no hooks, none of the settings, no shared file, no way back, and no older history", () => {
    d.real.begin({ "secret-once.txt": "taken out since\n", "a.txt": "a\n" })
    d.real.begin({ "a.txt": "a\n" }, "Two")
    d.real.config(`[remote "origin"]\n\turl = https://token@example.org/x\n[core]\n\thooksPath = ${d.b.root}/hooks\n\tfsmonitor = touch x\n[user]\n\temail = priya@example.org\n`)
    fs.mkdirSync(path.join(d.real.git, "hooks"))
    fs.writeFileSync(path.join(d.real.git, "hooks", "pre-commit"), "#!/bin/sh\n", { mode: 0o755 })
    fs.mkdirSync(path.join(d.real.git, "info"), { recursive: true })
    fs.writeFileSync(path.join(d.real.git, "info", "exclude"), "private-name\n")
    assert.equal(d.copyTo().r, "made")
    const git = path.join(d.keep, "orchard", ".git")
    const all = tree(git)
    assert.deepEqual(Object.keys(all).filter((p) => !/^objects\/pack\/pack-/.test(p)).sort(), ["HEAD", "config", "index", "refs/heads/main", "shallow"])
    for (const [p, text] of Object.entries(all)) for (const word of [d.real.root, d.b.code, "origin", "priya", "fsmonitor", "private-name"]) assert.ok(!text.includes(word), `${p} holds ${word}`)
    for (const p of Object.keys(all)) assert.equal(fs.lstatSync(path.join(git, p)).nlink, 1, `${p} is shared with nobody`)
    assert.ok(!Object.values(tree(d.keep, { git: true })).some((v) => v.startsWith("->")))
    fsck(git)
    assert.equal([...objectsOf(git).values()].filter((o) => o.kind === "commit").length, 1, "the one commit, no history")
    assert.ok(![...objectsOf(git).values()].some((o) => o.data.includes("taken out since")))
  })

  test("from a folder below the top, and from a worktree: the whole repository, and where in it the session was", () => {
    const id = d.real.begin({ "a.txt": "a\n", "sub/b.txt": "b\n" })
    const m = d.copyTo(path.join(d.real.root, "sub"))
    assert.ok(m.r === "made" && m.inside === "sub" && m.real === d.real.root)
    const w = d.real.worktree(path.join(d.b.code, "side"), { branch: "side", at: id })
    w.checkout({ "a.txt": "a\n", "sub/b.txt": "b\n" })
    const s = d.copyTo(w.root, { to: path.join(d.keep, "two") })
    assert.ok(s.r === "made" && s.real === w.root && s.beganOnBranch === "side", JSON.stringify(s))
    assert.ok(fs.statSync(path.join(d.keep, "two", ".git")).isDirectory(), "not a worktree")
    fsck(path.join(d.keep, "two", ".git"))
  })

  test("submodules are empty and pointers stay pointers, and both are counted; closed files are named", () => {
    d.real.begin({ "a.txt": "a\n", sub: { mode: 0o160000, id: "1".repeat(40) }, "big.bin": "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 5\n", ".env": "KEY=1\n" })
    const m = d.copyTo()
    assert.ok(m.r === "made", JSON.stringify(m))
    assert.deepEqual([m.files, m.submodules, m.pointers, m.closed], [3, 1, 1, [".env"]])
    assert.deepEqual(fs.readdirSync(path.join(d.keep, "orchard", "sub")), [])
    fsck(path.join(d.keep, "orchard", ".git"))
  })

  test("no repository, no commit, too large, something there already: said, and nothing is left behind", () => {
    fs.mkdirSync(path.join(d.b.code, "plain"))
    assert.deepEqual(d.copyTo(path.join(d.b.code, "plain")), { r: "no_repository" })
    assert.deepEqual(d.copyTo(), { r: "no_commit" })
    d.real.begin({ "a.txt": "x".repeat(5000), "b.txt": "y".repeat(5000) })
    assert.deepEqual(d.copyTo(undefined, { max: 9000 }), { r: "too_large", size: 10_000, limit: 9000 })
    // The files fit, but not with the objects beside them.
    assert.equal(d.copyTo(undefined, { max: 10_050 }).r, "too_large")
    assert.deepEqual(fs.readdirSync(d.keep), [])
    fs.mkdirSync(path.join(d.keep, "orchard"))
    fs.writeFileSync(path.join(d.keep, "orchard", "mine"), "x", { mode: 0o600 })
    assert.equal(d.copyTo().r, "failed")
    assert.deepEqual(tree(d.keep), { "orchard/mine": "600 x" })
  })

  test("TS-9: a repository whose folders hold git's own names, or ways out, makes no copy", () => {
    const g = d.real
    const blob = g.object("blob", "x")
    const row = (mode: string, name: string, id: string): Buffer => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, "hex")])
    const evil = g.object("tree", row("100644", "config", blob))
    for (const t of [row("40000", ".git", evil), row("100644", "..", blob), row("100644", "a/b", blob), Buffer.concat([row("120000", "x", g.object("blob", "/tmp")), row("40000", "x", evil)])]) {
      g.commit({}, "Trap", { tree: g.object("tree", t) })
      const m = d.copyTo()
      assert.equal(m.r, "failed", t.toString("latin1"))
      assert.deepEqual(fs.readdirSync(d.keep), [])
    }
  })

  test("a copy that is told to stop, or that has no time, leaves nothing", () => {
    d.real.begin({ "a.txt": "a\n" })
    const stop = new SharedArrayBuffer(4)
    Atomics.store(new Int32Array(stop), 0, 1)
    const job = { kind: "copy", judge: d.b.judge, ms: 1, within: 5000, folder: d.real.root, to: path.join(d.keep, "x"), max: 1e9 } as const
    assert.deepEqual(makeCopy({ ...job, stop }, new WorkKit()), { r: "failed", why: "stopped" })
    assert.deepEqual(makeCopy({ ...job, within: 0 }, new WorkKit()), { r: "failed", why: "time" })
    assert.deepEqual(fs.readdirSync(d.keep), [])
  })
})
