/** What a session on a copy did, and how the real folder stands (PROTOCOL §11.2; T-1.4, reading; the server's half of TS-10). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import { footprint, listen } from "../changes/kit.ts"
import { linkStays, readWork, WorkKit } from "../../src/work/reader.ts"
import { filesOf } from "./check.ts"
import { commit, desk, onTop, rows, tree, type Desk } from "./kit.ts"

const sha = (s: string | Uint8Array): string => createHash("sha256").update(s).digest("hex")

describe("the work of a copy", { timeout: 120_000 }, () => {
  let d: Desk
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  const inReal = (p: string): string => path.join(d.real.root, p)
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  test("nothing changed is nothing: no files, no commits, the digest of where it began alone", () => {
    d.begin({ "a.txt": "a\n" })
    const r = d.read()
    assert.deepEqual([r.files, r.filesTotal, r.commits, r.commitsTotal, r.incomplete], [[], 0, [], 0, undefined])
    assert.equal(r.digest, sha(d.at.beganAtCommit))
    assert.deepEqual({ ...r.real, mark: "" }, { folder: d.real.root, state: "as_it_was", branch: "main", commitsSince: 0, sameFiles: [], sameFilesTotal: 0, mark: "" })
  })

  test("T-1.4: commits oldest first, each file against where the copy began, what isn't committed told apart, closed files only named", () => {
    const pic = "planks and rope ".repeat(30)
    d.begin({ "ferry.txt": "07:10\n08:40\n", "gulls.txt": "eleven\n", "pier.txt": pic, ".env": "DOCK=4\n", "tide.txt": "low\n" })
    const one = { "ferry.txt": "07:10\n08:40\n21:15\n", "pier.txt": pic, ".env": "DOCK=5\n", "tide.txt": "high\n", "gulls.txt": "eleven\n" }
    const c1 = commit(d.copy, one, "First")
    const c2 = commit(d.copy, { ...one, "fog.txt": "thick\n", "tide.txt": "low\n" }, "Second")
    fs.rmSync(inCopy("gulls.txt"))
    fs.mkdirSync(inCopy("summer"))
    fs.renameSync(inCopy("pier.txt"), inCopy("summer/pier.txt"))
    fs.writeFileSync(inCopy("horn.sh"), "#!/bin/sh\n", { mode: 0o755 })
    const before = [footprint(d.at.copy), footprint(d.real.root)]
    const h = listen(() => d.read())
    const r = h.value
    assert.deepEqual(rows(r), [
      "changed .env closed:telling_name", "changed ferry.txt +1 -0", "made fog.txt +1 -0", "removed gulls.txt +0 -1 open", "made horn.sh +1 -0 open", "moved summer/pier.txt<pier.txt +0 -0 open",
    ])
    assert.deepEqual(r.commits.map((c) => [c.id, c.firstLine.text, c.files]), [[c1, "First", 3], [c2, "Second", 2]])
    // PROTOCOL §11.2, written out by hand.
    const lines = [
      d.at.beganAtCommit, c1, c2,
      `"gulls.txt" removed 000000 -`,
      `"horn.sh" made 100755 ${sha("#!/bin/sh\n")}`,
      `"pier.txt" removed 000000 -`,
      `"summer/pier.txt" made 100644 ${sha(pic)}`,
    ]
    assert.equal(r.digest, sha(lines.join("\n")))
    assert.deepEqual([footprint(d.at.copy), footprint(d.real.root)], before, "TS-9: reading writes nothing, in neither")
    assert.deepEqual([h.wrote, h.started], [[], []])
  })

  test("TS-10: one byte, a mode, a name or a commit changes the digest; the same work has the same", () => {
    d.begin({ "a.txt": "a\n", "b.txt": "b\n" })
    const seen = new Set([d.read().digest])
    const isNew = (what: string): void => {
      const now = d.read().digest
      assert.ok(!seen.has(now), what)
      assert.equal(d.read().digest, now)
      seen.add(now)
    }
    fs.writeFileSync(inCopy("a.txt"), "A\n")
    isNew("a byte")
    fs.writeFileSync(inCopy("a.txt"), "B\n")
    isNew("another byte")
    fs.chmodSync(inCopy("a.txt"), 0o755)
    isNew("a mode")
    fs.writeFileSync(inCopy("n"), "")
    isNew("a file")
    fs.renameSync(inCopy("n"), inCopy("m"))
    isNew("a name")
    commit(d.copy, { "a.txt": "B\n", "b.txt": "b\n" }, "Same files in a commit")
    isNew("a commit")
  })

  test("the session's own git can't hide a change: times set back, a history cut off; and what an index of its own hides is never brought", () => {
    d.begin({ "a.txt": "aaaa\n", "b.txt": "bbbb\n", "c.txt": "cccc\n" })
    const st = fs.statSync(inCopy("a.txt"))
    fs.writeFileSync(inCopy("a.txt"), "AAAA\n")
    fs.utimesSync(inCopy("a.txt"), st.atime, st.mtime)
    assert.deepEqual(rows(d.read()), ["changed a.txt +1 -1 open"])
    // An index of its own making hides what it likes from the reader. What isn't seen then isn't brought either, in no way.
    fs.rmSync(inCopy("b.txt"))
    fs.writeFileSync(inCopy("c.txt"), "CCCC\n")
    d.copy.index({ "a.txt": "aaaa\n", "b.txt": "bbbb\n", "c.txt": "CCCC\n" }, { skipWorktree: ["b.txt"] })
    assert.deepEqual(rows(d.read()), ["changed c.txt +1 -1 open"])
    const b = d.bring({ kind: "branch", name: "seen" })
    assert.equal(b.r, "brought")
    assert.deepEqual(filesOf(d.real.git, fs.readFileSync(path.join(d.real.git, "refs/heads/seen"), "utf8").trim()), { "a.txt": "100644 aaaa\n", "b.txt": "100644 bbbb\n", "c.txt": "100644 CCCC\n" })
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), { "a.txt": "644 aaaa\n", "b.txt": "644 bbbb\n", "c.txt": "644 CCCC\n" })
    // A commit without parents, called the beginning by the copy's own list of where its history ends.
    const id = d.copy.commit({ "a.txt": "AAAA\n" }, "Beginning", { parents: [] })
    fs.writeFileSync(path.join(d.copy.git, "shallow"), `${id}\n`)
    assert.equal(d.read().commitsTotal, 1)
    assert.ok(rows(d.read()).some((x) => x.startsWith("changed a.txt")))
  })

  test("TS-10: a commit can't be hidden by the copy's own list of where its history ends, nor by taking that list away", () => {
    d.begin({ "a.txt": "a\n" })
    const c1 = commit(d.copy, { "a.txt": "1\n" }, "One")
    const c2 = commit(d.copy, { "a.txt": "2\n" }, "Two")
    const list = path.join(d.copy.git, "shallow")
    fs.writeFileSync(list, `${d.at.beganAtCommit}\n${c2}\n`)
    assert.deepEqual(d.read().commits.map((c) => c.id), [c1, c2])
    fs.rmSync(list)
    assert.deepEqual(d.read().commits.map((c) => c.id), [c1, c2])
    assert.ok(d.bring({ kind: "branch", name: "both" }).r === "brought")
  })

  test("TS-8: a copy whose .git became a link, a file, or borrows from elsewhere is not read; one that went is gone", () => {
    d.begin({ "a.txt": "a\n" })
    const git = d.copy.git
    fs.mkdirSync(path.join(git, "objects", "info"), { recursive: true })
    fs.writeFileSync(path.join(git, "objects", "info", "alternates"), `${d.real.git}/objects\n`)
    const r = d.read()
    assert.ok(r.incomplete, "nothing can be brought from it")
    assert.equal(r.real.state, "cannot_tell")
    assert.match(r.incomplete.says, /Nothing can be brought from here\.$/)
    fs.rmSync(git, { recursive: true })
    fs.symlinkSync(d.real.git, git)
    const h = listen(() => d.read())
    assert.ok(h.value.incomplete)
    assert.ok(!h.opened.some((p) => p.startsWith(d.real.git)))
    fs.rmSync(git)
    fs.writeFileSync(git, `gitdir: ${d.real.git}\n`)
    assert.ok(d.read().incomplete)
    fs.rmSync(d.at.copy, { recursive: true })
    assert.throws(() => d.read(), /gone/)
  })

  test("TS-9: links that stay inside are work like any other; those that lead out, or could, are closed, and come first", () => {
    d.begin({ "a/x.txt": "x\n", "b.txt": "b\n" })
    for (const [p, to] of Object.entries({ in: "a/x.txt", "a/up": "../b.txt", ssh: path.join(d.b.home, ".ssh"), "a/out": "../../neighbour", "a/turn": "x/../../b.txt", git: ".git/config", abs: d.real.root })) fs.symlinkSync(to, inCopy(p))
    assert.deepEqual(rows(d.read()).map((r) => r.replace(/ \+1 -0/, "")), [
      "made a/out closed:out_of_reach open out", "made a/turn closed:out_of_reach open out", "made abs closed:out_of_reach open out", "made git closed:out_of_reach open out", "made ssh closed:out_of_reach open out", "made a/up open", "made in open",
    ])
    assert.equal(linkStays("a/b/c", "../../x"), true)
    for (const [at, said] of [["a", ".."], ["a", "../x"], ["a/b", "../../x"], ["a", "/x"], ["a", ""], ["a", "b/../../x"], ["a", "x\0y"], ["a", "b/.GIT/hooks"]] as const) assert.equal(linkStays(at, said), false, `${at} -> ${said}`)
  })

  test("set-user bits are said of a file that has them", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy("tool"), "x\n")
    fs.chmodSync(inCopy("tool"), 0o4755)
    assert.deepEqual(rows(d.read()), ["made tool +1 -0 open rights"])
  })

  test("the real folder: moved on, the same files committed, changed, staged or added, on another branch, gone, a link", () => {
    const files = { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }
    d.begin(files)
    fs.writeFileSync(inCopy("a.txt"), "session\n")
    fs.writeFileSync(inCopy("new.txt"), "session\n")
    const marks = new Set<string>()
    const now = (): string => {
      const r = d.read().real
      assert.equal(d.read().real.mark, r.mark, "the same until something changes")
      assert.ok(!marks.has(r.mark), "another mark each time")
      marks.add(r.mark)
      return `${r.state} ${r.branch ?? "-"} ${r.commitsSince ?? "?"} [${r.sameFiles.join(" ")}] ${r.sameFilesTotal}`
    }
    assert.equal(now(), "as_it_was main 0 [] 0")
    // What the person does in other files isn't the work's business, and doesn't change the mark.
    const was = d.read().real.mark
    fs.writeFileSync(inReal("b.txt"), "mine\n")
    assert.equal(d.read().real.mark, was)
    commit(d.real, { ...files, "b.txt": "mine\n" }, "Mine")
    assert.equal(now(), "moved_on main 1 [] 0")
    fs.writeFileSync(inReal("a.txt"), "mine\n")
    assert.equal(now(), "same_files main 1 [a.txt] 1")
    fs.writeFileSync(inReal("a.txt"), "mine again\n")
    assert.equal(now(), "same_files main 1 [a.txt] 1")
    fs.writeFileSync(inReal("a.txt"), "a\n")
    fs.writeFileSync(inReal("new.txt"), "session\n")
    assert.equal(now(), "same_files main 1 [new.txt] 1")
    fs.rmSync(inReal("new.txt"))
    d.real.index({ ...files, "b.txt": "mine\n", "a.txt": "staged\n" })
    assert.equal(now(), "same_files main 1 [a.txt] 1")
    commit(d.real, { "a.txt": "a\n", "b.txt": "mine\n", "new.txt": "n\n" }, "Added the same name")
    assert.equal(now(), "same_files main 2 [new.txt] 1")
    d.real.ref("refs/heads/other", d.at.beganAtCommit)
    fs.writeFileSync(path.join(d.real.git, "HEAD"), "ref: refs/heads/other\n")
    d.real.checkout(files)
    fs.rmSync(inReal("new.txt"))
    d.real.index(files)
    assert.equal(now(), "as_it_was other 0 [] 0")
    fs.writeFileSync(path.join(d.real.git, "index"), "broken")
    assert.equal(now(), "cannot_tell other ? [] 0")
    fs.renameSync(d.real.root, `${d.real.root}-2`)
    assert.equal(now(), "gone - ? [] 0")
    fs.symlinkSync(`${d.real.root}-2`, d.real.root)
    assert.match(now(), /^cannot_tell/)
  })

  test("one file's lines since the copy began or in one commit; closed ones closed; another digest is stale", () => {
    d.begin({ "a.txt": "1\n", ".env": "KEY=1\n" })
    const c = commit(d.copy, { "a.txt": "1\n2\n", ".env": "KEY=rarest\n" })
    fs.writeFileSync(inCopy("a.txt"), "1\n2\n3\n")
    const { digest } = d.read()
    const lines = (x: ReturnType<Desk["diff"]>): unknown => (x.r === "view" && x.view.kind === "text" ? x.view.hunks.flatMap((h) => h.lines) : x)
    assert.deepEqual(lines(d.diff("a.txt", digest)), [" 1", "+2", "+3"])
    assert.deepEqual(lines(d.diff("a.txt", digest, c)), [" 1", "+2"])
    const env = d.diff(".env", digest)
    assert.ok(env.r === "view" && env.view.kind === "closed" && !JSON.stringify(env).includes("rarest"))
    assert.ok(JSON.stringify(d.diff("other", digest)).includes("unchanged"))
    assert.deepEqual(d.diff("a.txt", digest, d.at.beganAtCommit), { r: "gone", what: "commit" })
    fs.writeFileSync(inCopy("a.txt"), "x\n")
    assert.deepEqual(d.diff("a.txt", digest), { r: "stale" })
  })

  test("over 2,000 files, over 5 s: incomplete, never 'nothing changed', and nothing can be laid on top", () => {
    d.begin({ "a.txt": "a\n" })
    for (let i = 0; i < 2100; i++) fs.writeFileSync(inCopy(`f${i}`), "")
    const r = d.read()
    assert.equal(r.filesTotal, 2100)
    assert.equal(r.incomplete?.why, "too_many_files")
    assert.match(r.incomplete!.says, /^Stopped after 2,000 files; 100 not compared\. These can't be laid on top of your folder from here; the whole work can still be brought as a new branch\.$/)
    assert.equal(r.files.length, 2000, "as many as are compared; the total says there are more")
    assert.equal(d.bring({ kind: "on_top", leaveOut: [] }).r, "too_many")
    const none = readWork({ kind: "read", judge: d.b.judge, ms: 1, within: 0, protects: { kind: "none" }, ...d.at }, new WorkKit())
    assert.ok(none.r === "read" && none.incomplete?.why === "time" && none.real.state === "cannot_tell")
  })

  test("names with line ends, quotes and hidden marks can't make two different works read the same, and are shown visibly", () => {
    d.begin({ "a.txt": "a\n" })
    fs.writeFileSync(inCopy('x\n"y" made'), "1\n")
    fs.writeFileSync(inCopy("ok\u202egnp.exe"), "1\n")
    fs.writeFileSync(Buffer.concat([Buffer.from(`${d.at.copy}/`), Buffer.from([0x62, 0xff])]), "1\n")
    const one = d.read()
    assert.equal(one.files.length, 3)
    assert.ok(one.files.some((f) => f.path.includes("⟨U+202E⟩")))
    fs.renameSync(Buffer.concat([Buffer.from(`${d.at.copy}/`), Buffer.from([0x62, 0xff])]), Buffer.concat([Buffer.from(`${d.at.copy}/`), Buffer.from([0x62, 0xfe])]))
    assert.notEqual(d.read().digest, one.digest)
  })
})
