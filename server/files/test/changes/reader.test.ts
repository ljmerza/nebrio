/** The repository reader: every way git keeps things, from repositories written as plain files (no git is run). */
import { describe, test, before, after } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import { bench, short, type Bench } from "./kit.ts"
import { GitMaker, oid, type Files } from "./git-maker.ts"

const long = (n: number, change?: Record<number, string>): string => Array.from({ length: n }, (_, i) => change?.[i] ?? `line ${i}`).join("\n") + "\n"
const FILES: Files = {
  "a.txt": long(40), "b.txt": long(41), "dir/sub/x.ts": "x\n", "dir/wharf.ts": "ebb\ntar\n", "run.sh": { mode: 0o100755, data: "#!/bin/sh\n" },
  ln: { mode: 0o120000, data: "a.txt" }, "dir.md": "between dir and dir/\n",
}

describe("reading a repository", { timeout: 120_000 }, () => {
  let b: Bench
  let n = 0
  const make = (o?: { branch?: string; config?: string }): GitMaker => GitMaker.init(path.join(b.code, `r${++n}`), o)
  before(async () => {
    b = await bench()
  })
  after(() => b.done())

  test("the test's own maker writes ids that are known from git itself", () => {
    assert.equal(oid("blob", Buffer.from("test content\n")), "d670460b4b4aece5915caf5c68d12f560a9fe3e4") // Pro Git, "Git Objects"
    assert.equal(oid("blob", Buffer.alloc(0)), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391")
    assert.equal(oid("tree", Buffer.alloc(0)), "4b825dc642cb6eb9a060e54bf8d69288fbee4904")
  })

  for (const version of [2, 3, 4] as const) {
    for (const packed of [undefined, "whole", "ofs", "ref"] as const) {
      test(`N-1.1: index version ${version}, objects ${packed ?? "loose"}: nothing changed is nothing; what changed is said with its lines`, () => {
        const g = make()
        g.begin(FILES, "Begin", { version, ...(version === 3 ? { skipWorktree: ["b.txt"] } : {}) })
        if (packed) g.pack(packed === "whole" ? {} : { delta: packed })
        const p = b.look(g.root)
        assert.deepEqual(short(p), [])
        assert.equal(p.uncommittedTotal, 0)
        assert.equal(p.incomplete, undefined)
        assert.deepEqual(p.repo, { branch: "main", head: g.headId()!.slice(0, 7), isMain: true, worktree: false, uncommittedLines: { added: 0, removed: 0 } })
        fs.writeFileSync(path.join(g.root, "a.txt"), long(40, { 3: "three", 30: "thirty\nand one" }))
        fs.rmSync(path.join(g.root, "dir/wharf.ts"))
        fs.writeFileSync(path.join(g.root, "dir/new.ts"), "1\n2\n3")
        const q = b.look(g.root)
        assert.deepEqual(short(q), ["changed a.txt +3 -2", "made dir/new.ts +3 -0", "removed dir/wharf.ts +0 -2"])
        assert.deepEqual(q.repo!.uncommittedLines, { added: 6, removed: 4 })
      })
    }
  }

  test("a commit of more files than are listed is there all the same, with the number of all of them, and said not to be counted whole", () => {
    const g = make()
    g.commit(Object.fromEntries(Array.from({ length: 20_050 }, (_, i) => [`d${i % 100}/f${i}`, ""])), "Enormous", { at: 1000 })
    g.begin({ a: "a\n" }, "Small again")
    const p = b.look(g.root, { ms: 60_000 })
    assert.deepEqual(p.commits!.map((c) => [c.firstLine.text, c.files]), [["Small again", 20_051], ["Enormous", 20_050]])
    assert.deepEqual([p.incomplete?.why, p.incomplete?.says], ["too_many_files", "One of these commits changes too many files to count them all."])
  })

  test("only the times differ: the contents are asked, and the file isn't a change", () => {
    const g = make()
    g.begin(FILES, "Begin", { noStat: true })
    assert.deepEqual(short(b.look(g.root)), [])
    fs.writeFileSync(path.join(g.root, "dir/wharf.ts"), "ebb\nrat\n") // the same size
    assert.deepEqual(short(b.look(g.root)), ["changed dir/wharf.ts +1 -1"])
  })

  test("a file written in the index's own moment is compared by content, whatever its times say", () => {
    const g = make()
    g.begin(FILES)
    const f = path.join(g.root, "dir/wharf.ts")
    fs.writeFileSync(f, "ebb\ntar\n")
    const st = fs.statSync(f)
    g.index(FILES)
    fs.writeFileSync(f, "ebb\nrat\n")
    fs.utimesSync(f, st.atime, st.mtime)
    fs.utimesSync(path.join(g.git, "index"), st.atime, st.mtime)
    assert.deepEqual(short(b.look(g.root)), ["changed dir/wharf.ts +1 -1"])
  })

  test("staged or not, it is the last commit against the file now", () => {
    const g = make()
    g.begin(FILES)
    const staged = { ...FILES, "a.txt": long(40, { 1: "staged" }), "new.txt": "new\n" }
    delete (staged as Files)["b.txt"]
    g.checkout(staged)
    fs.rmSync(path.join(g.root, "b.txt"))
    g.age(staged)
    g.index(staged)
    assert.deepEqual(short(b.look(g.root)), ["changed a.txt +1 -1", "removed b.txt +0 -41", "made new.txt +1 -0"])
    // Staged, and then put back on disk: nothing is different from the last commit.
    g.checkout({ "a.txt": FILES["a.txt"]! })
    assert.deepEqual(short(b.look(g.root)), ["removed b.txt +0 -41", "made new.txt +1 -0"])
  })

  test("the index's word for a folder's tree spares reading it, and is held to the commit's", () => {
    const g = make()
    const t = g.trees(FILES)
    g.begin(FILES, "Begin", { cacheTree: t })
    // Not needed any more, and not asked for: every folder is the same.
    for (const id of Object.values(t)) fs.rmSync(g.looseFile(id))
    const p = b.look(g.root, { commits: null })
    assert.deepEqual([short(p), p.incomplete], [[], undefined])
    const h = make()
    h.begin(FILES)
    const other = { ...FILES, "dir/wharf.ts": "ebb\noar\n" }
    h.checkout(other)
    h.age(other)
    h.index(other, { cacheTree: h.trees(other) })
    assert.deepEqual(short(b.look(h.root)), ["changed dir/wharf.ts +1 -1"])
  })

  test("rights, a file that became a link, a file where a folder was", () => {
    const g = make()
    g.begin(FILES)
    fs.chmodSync(path.join(g.root, "dir/wharf.ts"), 0o755)
    fs.rmSync(path.join(g.root, "a.txt"))
    fs.symlinkSync("b.txt", path.join(g.root, "a.txt"))
    assert.deepEqual(short(b.look(g.root)), ["changed a.txt +1 -40", "changed dir/wharf.ts +0 -0"])
    const h = make({ config: "[core]\n\tfileMode = false\n" })
    h.begin(FILES)
    fs.chmodSync(path.join(h.root, "dir/wharf.ts"), 0o755)
    assert.deepEqual(short(b.look(h.root)), [])
    fs.rmSync(path.join(h.root, "dir"), { recursive: true })
    fs.writeFileSync(path.join(h.root, "dir"), "now a file\n")
    assert.deepEqual(short(b.look(h.root)), ["made dir +1 -0", "removed dir/sub/x.ts +0 -1", "removed dir/wharf.ts +0 -2"])
  })

  test("a folder swapped for a link: what is behind it isn't the repository's", () => {
    const g = make()
    g.begin(FILES)
    fs.renameSync(path.join(g.root, "dir"), path.join(b.code, `elsewhere${n}`))
    fs.symlinkSync(path.join(b.code, `elsewhere${n}`), path.join(g.root, "dir"))
    assert.deepEqual(short(b.look(g.root)), ["made dir +1 -0", "removed dir/sub/x.ts +0 -1", "removed dir/wharf.ts +0 -2"])
  })

  test("N-1.1: moved: the same bytes, and more alike than not; not when it is another file", () => {
    const g = make()
    g.begin({ "recipes/bread.md": long(30), "salt.txt": "a pinch\nand no more\n", "crumbs.txt": "for\nthe\nbirds\n", "yeast-a.raw": Buffer.from([0x59, 0, 0xc7, 0x1f, 0, 0x80, 9]) })
    fs.renameSync(path.join(g.root, "salt.txt"), path.join(g.root, "recipes/salt.txt"))
    fs.renameSync(path.join(g.root, "yeast-a.raw"), path.join(g.root, "yeast-b.raw"))
    fs.rmSync(path.join(g.root, "recipes/bread.md"))
    fs.writeFileSync(path.join(g.root, "recipes/loaf.md"), long(30, { 0: "# Loaf" }))
    fs.rmSync(path.join(g.root, "crumbs.txt"))
    fs.writeFileSync(path.join(g.root, "table.txt"), "six chairs\n")
    assert.deepEqual(short(b.look(g.root)), [
      "removed crumbs.txt +0 -3", "moved recipes/loaf.md<recipes/bread.md +1 -1", "moved recipes/salt.txt<salt.txt +0 -0", "made table.txt +1 -0", "moved yeast-b.raw<yeast-a.raw binary",
    ])
  })

  test("what git isn't told of: the lists of each folder and the repository's own, `!`, `**`, folders only", () => {
    const g = make()
    g.begin({ ".gitignore": "*.log\n!keep.log\n/build/\nnode_modules/\ndocs/**/tmp\n# a word\n\\#odd\n", "src/.gitignore": "gen-?[0-9].ts\n", "src/a.ts": "a\n" })
    fs.mkdirSync(path.join(g.git, "info"))
    fs.writeFileSync(path.join(g.git, "info/exclude"), "mine.txt\n")
    for (const f of ["#odd", "build/out.js", "docs/a/b/tmp", "docs/tmpx", "gen-a1.ts", "keep.log", "mine.txt", "node_modules/p/i.js", "src/build/in.js", "src/gen-a1.ts", "src/gen-ab.ts", "src/node_modules/i.js", "sub/mine.txt", "x.log"]) {
      fs.mkdirSync(path.dirname(path.join(g.root, f)), { recursive: true })
      fs.writeFileSync(path.join(g.root, f), "x\n")
    }
    assert.deepEqual(b.look(g.root).uncommitted!.map((f) => f.path), ["docs/tmpx", "gen-a1.ts", "keep.log", "src/build/in.js", "src/gen-ab.ts"])
  })

  test("a submodule is one entry, not gone into; so is a repository inside that git isn't told of", () => {
    const g = make()
    const files: Files = { "a.txt": "a\n", sub: { mode: 0o160000, id: "1".repeat(40) } }
    g.begin(files)
    fs.writeFileSync(path.join(g.root, "sub/inside.txt"), "x\n")
    assert.deepEqual(short(b.look(g.root)), [])
    g.index({ ...files, sub: { mode: 0o160000, id: "2".repeat(40) } })
    GitMaker.init(path.join(g.root, "nested")).begin({ "in.txt": "x\n" })
    const p = b.look(g.root)
    assert.deepEqual(short(p), ["made nested", "changed sub"])
    const d = b.diff(g.root, "sub", { kind: "uncommitted" })
    assert.ok(d.r === "view" && d.view.kind === "text")
    assert.deepEqual(d.view.hunks[0]!.lines, [`-Subproject commit ${"1".repeat(40)}`, `+Subproject commit ${"2".repeat(40)}`])
  })

  test("a file stored elsewhere is its pointer: the file it stands for isn't a change, another is", () => {
    const g = make()
    const big = Buffer.from("the real contents, stored elsewhere\n")
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${createHash("sha256").update(big).digest("hex")}\nsize ${big.length}\n`
    g.begin({ "big.psd": pointer })
    fs.writeFileSync(path.join(g.root, "big.psd"), big)
    assert.deepEqual(short(b.look(g.root)), [])
    fs.writeFileSync(path.join(g.root, "big.psd"), "other\n")
    assert.deepEqual(short(b.look(g.root)), ["changed big.psd +1 -3"])
  })

  test("left out on purpose, meant to be added, in a conflict", () => {
    const g = make()
    g.begin(FILES)
    fs.rmSync(path.join(g.root, "a.txt"))
    fs.writeFileSync(path.join(g.root, "soon.txt"), "soon\n")
    fs.writeFileSync(path.join(g.root, "both.txt"), "<<<<<<<\nmine\n")
    g.index({ ...FILES, "soon.txt": "" }, { skipWorktree: ["a.txt"], intentToAdd: ["soon.txt"], stages: { "both.txt": ["base\n", "mine\n", "theirs\n"] } })
    assert.deepEqual(short(b.look(g.root)), ["made both.txt +2 -0", "made soon.txt +1 -0"])
  })

  test("before the first commit, without an index, and with a detached head", () => {
    const g = make({ branch: "trunk" })
    fs.writeFileSync(path.join(g.root, "a.txt"), "a\n")
    const p = b.look(g.root)
    assert.deepEqual([p.repo!.branch, p.repo!.head, p.repo!.isMain, short(p), p.commits], ["trunk", "", false, ["made a.txt +1 -0"], []])
    const h = make()
    const id = h.begin(FILES)
    fs.rmSync(path.join(h.git, "index"))
    fs.writeFileSync(path.join(h.root, "dir/wharf.ts"), "ebb\n")
    assert.deepEqual(short(b.look(h.root)), ["changed dir/wharf.ts +0 -1"])
    fs.writeFileSync(path.join(h.git, "HEAD"), `${id}\n`)
    const q = b.look(h.root)
    assert.equal(q.repo!.branch, undefined)
    assert.deepEqual([q.repo!.head, q.repo!.isMain], [id.slice(0, 7), false])
  })

  test("N-1.4: a worktree, with its own head and index; packed refs; which branch is the main one", () => {
    const g = make({ config: '[remote "origin"]\n\turl = x\n[branch "fix"]\n\tremote = origin\n\tmerge = refs/heads/fix\n' })
    const first = g.begin(FILES)
    const wt = g.worktree(path.join(b.code, `wt${n}`), { branch: "fix", at: first })
    wt.checkout(FILES)
    wt.age(FILES)
    wt.index(FILES)
    fs.writeFileSync(path.join(wt.root, "a.txt"), "short\n")
    const p = b.look(wt.root)
    assert.deepEqual([p.repo!.branch, p.repo!.isMain, p.repo!.worktree, short(p)], ["fix", false, true, ["changed a.txt +1 -40"]])
    // The remote says that its head is `develop`: then `main` isn't the main one.
    fs.rmSync(path.join(g.git, "refs/heads"), { recursive: true })
    g.packedRefs({ "refs/heads/main": first, "refs/heads/fix": first, "refs/remotes/origin/develop": first })
    assert.equal(b.look(g.root).repo!.isMain, true)
    fs.mkdirSync(path.join(g.git, "refs/remotes/origin"), { recursive: true })
    fs.writeFileSync(path.join(g.git, "refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/develop\n")
    assert.deepEqual([b.look(g.root).repo!.isMain, b.look(g.root).repo!.head], [false, first.slice(0, 7)])
  })

  test("N-1.4: ahead of and behind what it follows, through merges and clocks that were wrong", () => {
    const g = make({ config: '[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n' })
    const base = g.begin({ a: "a\n" })
    assert.equal(b.look(g.root).repo!.upstream, undefined)
    g.ref("refs/remotes/origin/main", base)
    assert.deepEqual(b.look(g.root).repo!.upstream, { name: "origin/main", ahead: 0, behind: 0 })
    const t = g.clock
    const x = g.commit({ a: "a\n" }, "x", { at: t - 90_000 }) // dated long before its parent
    const theirs1 = g.commit({ a: "b\n" }, "t1", { parents: [base], ref: "refs/remotes/origin/main", at: t + 10 })
    g.commit({ a: "c\n" }, "t2", { parents: [theirs1], ref: "refs/remotes/origin/main", at: t + 20 })
    g.commit({ a: "a\n" }, "merge", { parents: [x, theirs1], at: t + 30 })
    assert.deepEqual(b.look(g.root).repo!.upstream, { name: "origin/main", ahead: 2, behind: 1 })
  })

  test("N-1.3: commits, newest first, with their files and lines; from where the session began, or by the time", () => {
    const g = make()
    const t = g.clock
    const c0 = g.begin({ a: "a\n", "sub/b": "b\n" }, "Zero", { at: t })
    const c1 = g.commit({ a: "a\nb\n", "sub/b": "b\n" }, "One\n\nA body.", { at: t + 100 })
    const c2 = g.commit({ a: "a\nb\n", "sub/c": "b\n", pic: Buffer.from([0, 1, 2]) }, "\n Two", { at: t + 200 })
    g.pack({ delta: "ofs" })
    const row = (p: ReturnType<Bench["look"]>) => p.commits!.map((c) => [c.id, c.firstLine.text, c.files, c.added, c.removed])
    const all = [[c2, "Two", 2, 0, 0], [c1, "One", 1, 1, 0], [c0, "Zero", 2, 2, 0]]
    assert.deepEqual(row(b.look(g.root)), all)
    assert.equal(b.look(g.root).commits![0]!.at, (t + 200) * 1000)
    assert.deepEqual(row(b.look(g.root, { commits: { max: 200, notFrom: c1 } })), all.slice(0, 1))
    assert.deepEqual(row(b.look(g.root, { commits: { max: 200, notFrom: c2 } })), [])
    assert.deepEqual(row(b.look(g.root, { commits: { max: 200, since: t + 50 } })), all.slice(0, 2))
    assert.deepEqual(row(b.look(g.root, { commits: { max: 2 } })), all.slice(0, 2))
    // Where it began is gone: the time says it.
    assert.deepEqual(row(b.look(g.root, { commits: { max: 200, notFrom: "9".repeat(40), since: t + 150 } })), all.slice(0, 1))
    // Before there was any commit: all of them.
    assert.deepEqual(row(b.look(g.root, { commits: { max: 200, notFrom: "0".repeat(40) } })), all)
  })

  test("a folder below the repository's first one shows what is in it, named from it", () => {
    const g = make()
    g.begin(FILES)
    fs.writeFileSync(path.join(g.root, "dir/wharf.ts"), "ebb\n")
    fs.writeFileSync(path.join(g.root, "a.txt"), "not here\n")
    fs.writeFileSync(path.join(g.root, "dir/z.ts"), "z\n")
    const p = b.look(path.join(g.root, "dir"))
    assert.deepEqual(short(p), ["changed wharf.ts +0 -1", "made z.ts +1 -0"])
    const d = b.diff(path.join(g.root, "dir"), "wharf.ts", { kind: "uncommitted" })
    assert.ok(d.r === "view" && d.view.kind === "text")
    assert.deepEqual([d.view.path, d.view.hunks], ["wharf.ts", [{ oldStart: 1, newStart: 1, lines: [" ebb", "-tar"] }]])
  })

  test("no repository is null; a list longer than 2,000 is cut and says how many there are", () => {
    const f = path.join(b.code, "plain")
    fs.mkdirSync(f)
    const p = b.look(f)
    assert.deepEqual(p, { folder: f, access: "open", repo: null })
    const g = make()
    g.begin({ a: "a\n" })
    for (let i = 0; i < 2100; i++) fs.writeFileSync(path.join(g.root, `f${i}`), "x\n")
    const q = b.look(g.root)
    assert.deepEqual([q.uncommitted!.length, q.uncommittedTotal, q.incomplete, q.repo!.uncommittedLines], [2000, 2100, undefined, undefined])
  })
})
