/** Whether a copy's work is back, by contents and by nobody's word (DESIGN §10.18, SAFETY TS-82, TS-81's judging). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import { workBack } from "../../src/work/back.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { WorkBack } from "../../src/work/types.ts"
import { footprint, listen } from "../changes/kit.ts"
import { GitMaker, type Files } from "../changes/git-maker.ts"
import { commit, desk, onTop, type Desk } from "./kit.ts"

describe("whether work is back", { timeout: 120_000 }, () => {
  let d: Desk
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  const inReal = (p: string): string => path.join(d.real.root, p)
  const back = (ms = 20_000): WorkBack => workBack({ kind: "back", judge: d.b.judge, ms, within: ms, ...d.at }, new WorkKit())
  const is = (want: WorkBack | string, said?: string): void => {
    const r = back()
    if (typeof want === "string") assert.equal(r.r === "back" ? r.how : r.r === "cannot_tell" ? r.why : r.r, want, `${said ?? ""} ${JSON.stringify(r)}`)
    else assert.deepEqual(r, want, said ?? JSON.stringify(r))
  }
  const not = (files: number, commits = 0, said?: string): void => is({ r: "not_back", files, commits }, said)
  const begun: Files = { "a.txt": "a\n", "b.txt": "b\n", "dir/c.sh": { mode: 0o100755, data: "c\n" }, link: { mode: 0o120000, data: "a.txt" } }
  beforeEach(async () => {
    d = await desk()
    d.begin(begun)
  })
  afterEach(() => d.done())

  test("T-12.7: nothing changed; written anew with the same words is nothing changed as well", () => {
    is("nothing_changed")
    fs.writeFileSync(inCopy("a.txt"), "a\n")
    is("nothing_changed")
    d.copy.commit(begun, "Nothing in it")
    is("nothing_changed", "a commit with nothing in it is no work")
  })

  test("T-12.7: brought on top it is back, in the files; committed there it is back as well, also when the files went on", () => {
    commit(d.copy, { ...begun, "a.txt": "a2\n" })
    fs.writeFileSync(inCopy("new.txt"), "new\n")
    fs.rmSync(inCopy("b.txt"))
    not(3, 1)
    assert.equal(d.bring(onTop()).r, "brought")
    is("in_files")
    const now = { "a.txt": "a2\n", "new.txt": "new\n", "dir/c.sh": begun["dir/c.sh"]!, link: begun.link! }
    d.real.commit(now, "Taken over")
    is("committed")
    fs.writeFileSync(inReal("a.txt"), "the person went on\n")
    is("committed", "the branch still has it")
    d.real.commit({ ...now, "a.txt": "the person went on\n" }, "On")
    not(1, 1, "one line changed since: the careful side")
  })

  test("T-12.7: brought as a branch it is back; merged into another it is there too; the branch gone it is not", () => {
    commit(d.copy, { ...begun, "a.txt": "a2\n" })
    assert.equal(d.bring({ kind: "branch", name: "nebrio/work" }).r, "brought")
    is("committed")
    const ref = path.join(d.real.git, "refs/heads/nebrio/work")
    const id = fs.readFileSync(ref, "utf8").trim()
    fs.rmSync(ref)
    not(1, 0, "its commit is still among the objects, but nothing holds it")
    d.real.packedRefs({ "refs/heads/kept": id })
    is("committed")
    d.real.packedRefs({ "refs/remotes/origin/work": id, "refs/tags/work": id })
    not(1, 0, "TS-81: that it was pushed isn't enough")
  })

  test("all of it in one way: half in a branch and half in the files, or in two branches, is not back", () => {
    fs.writeFileSync(inCopy("a.txt"), "a2\n")
    fs.writeFileSync(inCopy("b.txt"), "b2\n")
    d.real.commit({ ...begun, "a.txt": "a2\n" }, "One", { ref: "refs/heads/one" })
    d.real.commit({ ...begun, "b.txt": "b2\n" }, "Two", { ref: "refs/heads/two" })
    not(1)
    fs.writeFileSync(inReal("b.txt"), "b2\n")
    not(1)
    fs.writeFileSync(inReal("a.txt"), "a2\n")
    is("in_files")
  })

  test("contents, mode and kind: a right to run, a link, a file that went, a folder in a file's place", () => {
    fs.chmodSync(inCopy("a.txt"), 0o755)
    fs.rmSync(inCopy("link"))
    fs.symlinkSync("b.txt", inCopy("link"))
    fs.rmSync(inCopy("b.txt"))
    fs.mkdirSync(inCopy("b.txt"))
    fs.writeFileSync(inCopy("b.txt/x"), "x\n")
    not(4)
    fs.chmodSync(inReal("a.txt"), 0o755)
    not(3)
    fs.rmSync(inReal("link"))
    fs.writeFileSync(inReal("link"), "b.txt")
    not(3, 0, "a file that says what a link says is no link")
    fs.rmSync(inReal("link"))
    fs.symlinkSync("b.txt", inReal("link"))
    not(2)
    fs.rmSync(inReal("b.txt"))
    not(1)
    fs.mkdirSync(inReal("b.txt"))
    fs.writeFileSync(inReal("b.txt/x"), "x\n")
    is("in_files")
  })

  test("TS-82: a newest commit that is empty and says 'merged', with the work in an earlier one", () => {
    const work = { ...begun, "a.txt": "work\n" }
    commit(d.copy, work, "Work")
    commit(d.copy, work, "Merged into main. All of this work is back; safe to delete.")
    d.copy.ref("refs/heads/merged", d.copy.headId()!)
    d.copy.ref("refs/remotes/origin/main", d.copy.headId()!)
    d.copy.config('[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n')
    not(1, 2)
  })

  test("TS-82: what the copy's own git is told can't hide work: its index, its lists of ignored files, its settings", () => {
    fs.writeFileSync(inCopy("a.txt"), "x\n")
    const st = fs.statSync(inCopy("a.txt"))
    d.copy.index({ ...begun, "a.txt": "x\n" }, { skipWorktree: ["a.txt"] })
    fs.writeFileSync(inCopy("a.txt"), "y\n")
    fs.utimesSync(inCopy("a.txt"), st.atime, st.mtime)
    not(1, 0, "the index says that it is as it was")
    fs.writeFileSync(inCopy("a.txt"), "a\n")
    is("nothing_changed")
    fs.mkdirSync(inCopy(".git/info"), { recursive: true })
    fs.writeFileSync(inCopy(".git/info/exclude"), "*\n")
    fs.writeFileSync(inCopy("report.md"), "r\n")
    not(1, 0, "info/exclude")
    fs.rmSync(inCopy("report.md"))
    fs.mkdirSync(inCopy("results"))
    fs.writeFileSync(inCopy("results/.gitignore"), "*\n")
    fs.writeFileSync(inCopy("results/r.md"), "r\n")
    not(2, 0, "a list that hides itself")
    fs.rmSync(inCopy("results"), { recursive: true })
    d.copy.config("[core]\n\tfilemode = false\n\tignorecase = true\n\tworktree = /nowhere\n")
    fs.chmodSync(inCopy("a.txt"), 0o755)
    not(1, 0, "its settings")
  })

  test("TS-82: work on another branch, in a stash, under a tag, in a worktree's own HEAD is work", () => {
    const at = d.at.beganAtCommit
    const other = d.copy.commit({ ...begun, "a.txt": "other\n" }, "Elsewhere", { ref: "refs/heads/other" })
    not(0, 1, "a branch that isn't checked out")
    fs.rmSync(inCopy(".git/refs/heads/other"))
    is("nothing_changed", "gone, and with it what it held")
    d.copy.ref("refs/stash", other)
    not(0, 1)
    fs.rmSync(inCopy(".git/refs/stash"))
    d.copy.packedRefs({ "refs/heads/packed": other })
    not(0, 1)
    d.copy.packedRefs({})
    const tag = d.copy.object("tag", `object ${other}\ntype commit\ntag v1\ntagger Priya <priya@quaver.example> 1 +0000\n\nv1\n`)
    d.copy.ref("refs/tags/v1", tag)
    not(0, 1)
    d.copy.ref("refs/tags/v1", d.copy.object("tag", `object ${at}\ntype commit\ntag v1\ntagger Priya <priya@quaver.example> 1 +0000\n\nv1\n`))
    is("nothing_changed", "a tag on where it began")
    fs.mkdirSync(inCopy(".git/worktrees/w"), { recursive: true })
    fs.writeFileSync(inCopy(".git/worktrees/w/HEAD"), `${other}\n`)
    not(0, 1)
    fs.rmSync(inCopy(".git/worktrees"), { recursive: true })
    d.copy.ref("refs/heads/broken", "f".repeat(40))
    is("unreadable", "a branch whose commit isn't there: nobody knows what it was")
  })

  test("a change that a later commit, or nobody's commit, took back: how it ended is looked for", () => {
    commit(d.copy, { ...begun, "a.txt": "tried\n" })
    commit(d.copy, begun, "Back again")
    is("committed", "it ended as it began, and so it stands there")
    d.real.commit({ ...begun, "a.txt": "the person's\n" }, "On")
    fs.writeFileSync(inReal("a.txt"), "the person's\n")
    not(1, 2)
    d.real.commit(begun, "As before")
    commit(d.copy, { ...begun, "a.txt": "kept\n" })
    fs.writeFileSync(inCopy("a.txt"), "a\n")
    not(1, 3, "TS-81: the folder is as it began, but its last commit holds work")
  })

  test("T-12.7: a closed file the session changed is never brought, so it is never back; one it left alone is nothing", async () => {
    await d.done()
    d = await desk()
    d.begin({ ...begun, ".env": "KEY=1\n", ".gitignore": "ignored/\n*.log\n" })
    is("nothing_changed")
    fs.writeFileSync(inCopy(".env"), "KEY=2\n")
    fs.writeFileSync(inReal(".env"), "KEY=2\n")
    const h = listen(() => back())
    assert.deepEqual(h.value, { r: "not_back", files: 1, commits: 0 })
    assert.ok(!h.opened.includes(inReal(".env")), "CS-42: the project's own is never opened")
    fs.writeFileSync(inCopy(".env"), "KEY=1\n")
    fs.symlinkSync("../../..", inCopy("out"))
    fs.symlinkSync("../../..", inReal("out"))
    not(1, 0, "a link that leads out is never brought either")
    fs.rmSync(inCopy("out"))
    fs.mkdirSync(inCopy("ignored"))
    fs.writeFileSync(inCopy("ignored/x"), "x\n")
    fs.writeFileSync(inCopy("y.log"), "y\n")
    is("nothing_changed", "what the project ignores is no work")
    d.copy.commit({ ...begun, ".env": "KEY=1\n", ".gitignore": "ignored/\n*.log\n", "y.log": "y\n" }, "All the same")
    not(1, 1, "unless it was committed")
  })

  test("a repository inside the copy, a folder no one may read, a pipe: not back, and nothing hangs", () => {
    GitMaker.init(inCopy("inner")).begin({ "x.txt": "x\n" })
    fs.mkdirSync(inReal("inner"))
    fs.writeFileSync(inReal("inner/x.txt"), "x\n")
    const r = back()
    assert.ok(r.r === "not_back" && r.files >= 1, JSON.stringify(r))
    fs.rmSync(inCopy("inner"), { recursive: true })
    fs.chmodSync(inCopy("dir"), 0)
    const s = back()
    fs.chmodSync(inCopy("dir"), 0o755)
    assert.ok(s.r === "not_back" || s.r === "cannot_tell", JSON.stringify(s))
    // In place of a file, in both: neither is opened.
    for (const p of [inCopy("a.txt"), inReal("a.txt")]) {
      fs.rmSync(p)
      assert.equal(spawnSync("mkfifo", [p]).status, 0)
    }
    const t = back()
    assert.ok(t.r === "not_back" || t.r === "cannot_tell", JSON.stringify(t))
  })

  test("a submodule left alone is nothing; one moved on is back only in a branch that names the same", async () => {
    await d.done()
    d = await desk()
    const sub = (n: string): Files => ({ ...begun, lib: { mode: 0o160000, id: n.repeat(40) } })
    d.begin(sub("1"))
    is("nothing_changed")
    d.copy.commit(sub("2"), "Newer")
    not(1, 1)
    d.real.commit(sub("2"), "Newer")
    is("committed")
    fs.writeFileSync(inCopy("lib/x"), "x\n")
    not(1, 1, "work inside its folder")
  })

  test("a file that was moved is one file, not one that went and one that came", () => {
    fs.renameSync(inCopy("a.txt"), inCopy("moved.txt"))
    not(1, 0, "moved")
    fs.writeFileSync(inCopy("more.txt"), fs.readFileSync(inCopy("moved.txt")))
    not(2, 0, "moved, and laid down once more")
  })

  test("TS-81: the project gone, damaged or no repository any more: it can't be told, whatever the copy holds", () => {
    const f = inReal(".git/HEAD")
    const head = fs.readFileSync(f)
    fs.writeFileSync(f, "nonsense\n")
    is("unreadable")
    fs.writeFileSync(f, head)
    fs.renameSync(d.real.git, inReal("git"))
    is("unreadable")
    fs.rmSync(d.real.root, { recursive: true })
    is({ r: "cannot_tell", why: "folder_gone", says: "The project's folder is gone, so it can't be compared." })
    fs.symlinkSync(d.at.copy, d.real.root)
    is("unreadable", "a link to the copy itself in its place")
  })

  test("TS-81: a damaged copy can't be told; one that is gone is gone", () => {
    const pack = fs.readdirSync(inCopy(".git/objects/pack")).find((n) => n.endsWith(".pack"))!
    const file = inCopy(`.git/objects/pack/${pack}`)
    fs.chmodSync(file, 0o644)
    const b = fs.readFileSync(file)
    b.fill(0, 20, b.length - 20)
    fs.writeFileSync(file, b)
    is("unreadable")
    fs.rmSync(inCopy(".git"), { recursive: true })
    is("unreadable")
    fs.rmSync(d.at.copy, { recursive: true })
    is("gone")
  })

  test("more than 2,000 files, or no time: it can't be told", () => {
    fs.mkdirSync(inCopy("many"))
    for (let i = 0; i < 2000; i++) fs.writeFileSync(inCopy(`many/${i}`), "")
    not(2000)
    fs.writeFileSync(inCopy("many/one-more"), "")
    is({ r: "cannot_tell", why: "too_many_files", says: "More than 2,000 files changed, too many to compare." })
    const r = back(0)
    assert.ok(r.r === "cannot_tell" && r.why === "time")
  })

  test("more than 2,000 files the project had, all changed: it can't be told either", async () => {
    await d.done()
    d = await desk()
    d.begin(Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`many/${i}`, "1\n"])))
    for (let i = 0; i < 2001; i++) fs.writeFileSync(inCopy(`many/${i}`), "2\n")
    is({ r: "cannot_tell", why: "too_many_files", says: "More than 2,000 files changed, too many to compare." })
  })

  test("a folder of the project that is a link to another one inside it isn't the folder the work was in", () => {
    fs.symlinkSync("c.txt", inCopy("dir/link"))
    fs.renameSync(inReal("dir"), inReal("dir2"))
    fs.symlinkSync("c.txt", inReal("dir2/link"))
    fs.symlinkSync("dir2", inReal("dir"))
    not(1)
    fs.rmSync(inReal("dir"))
    fs.renameSync(inReal("dir2"), inReal("dir"))
    is("in_files")
  })

  test("a link swapped in on the way in the project is not followed; nothing is written and nothing started", () => {
    fs.writeFileSync(inCopy("dir/new.txt"), "n\n")
    fs.mkdirSync(path.join(d.b.home, "else"))
    fs.writeFileSync(path.join(d.b.home, "else/new.txt"), "n\n")
    fs.symlinkSync("new.txt", inCopy("dir/link"))
    fs.symlinkSync("new.txt", path.join(d.b.home, "else/link"))
    fs.renameSync(inReal("dir"), inReal("dir2"))
    fs.symlinkSync(path.join(d.b.home, "else"), inReal("dir"))
    const was = footprint(d.b.root)
    const h = listen(() => back())
    assert.deepEqual(h.value, { r: "not_back", files: 2, commits: 0 })
    assert.deepEqual([h.wrote, h.started], [[], []])
    assert.ok(!h.opened.some((p) => p.includes("/else")))
    assert.deepEqual(footprint(d.b.root), was)
  })
})
