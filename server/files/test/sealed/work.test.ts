/** Reading a sealed session's work, comparing its files and fetching its patch (PROTOCOL §11.2). */
import { afterEach, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { MB, WORK } from "../../src/values.ts"
import { sha256 } from "../helpers/world.ts"
import { readServerNotice } from "../../../../contract/ts/connection.ts"
import { newContext } from "../../../../contract/ts/read.ts"
import { answerOf, bare, desk, ID, kinds, NAME, type Desk } from "./kit.ts"

const LONG = { timeout: 60_000 }
const DAY = 86_400_000

describe("what a session on a copy did", LONG, () => {
  let d: Desk
  afterEach(() => d.close())

  test("TS-11: the sample's work reads as the sample has it: marked first, closed named, a move told as one", async () => {
    d = await desk()
    const until = d.w.clock.now() + 7 * DAY
    await d.change((r) => void (r.copy!.keptUntil = until))
    const w = await d.read()
    const s = answerOf("sealed.work.read.answer").ok
    assert.deepEqual(Object.keys(w).sort(), Object.keys(s).sort())
    assert.deepEqual(w.files.map((f: any) => f.path).sort(), s.files.map((f: any) => f.path).sort())
    const by = (list: any[]) => Object.fromEntries(list.map(({ path: p, added, removed, ...rest }) => [p, rest]))
    assert.deepEqual(by(w.files), by(s.files), "each file as in the sample, but for how many lines")
    assert.deepEqual(w.files.slice(0, 3).map((f: any) => f.path).sort(), [".husky/pre-commit", "CLAUDE.md", "LICENSE"])
    assert.deepEqual(w.protectedList, s.protectedList)
    assert.deepEqual({ ...w.real, mark: "rm-1", folder: "" }, { ...s.real, folder: "" })
    assert.deepEqual(w.copy, { real: d.real.root, beganAtCommit: d.real.headId(), beganOnBranch: "main", keptUntil: until })
    assert.deepEqual([w.commitsTotal, w.commits[0].firstLine, w.readAt], [1, s.commits[0].firstLine, d.w.clock.now()])
  })

  test("nothing changed, the folder moved on, the same files changed there", async () => {
    d = await desk({ work: () => {} })
    const w = await d.read()
    assert.deepEqual([w.files, w.filesTotal, w.commits, w.incomplete], [[], 0, [], undefined])
    fs.writeFileSync(d.inCopy("LICENSE"), "Mine\n")
    d.real.commit({ LICENSE: "MIT\n", "new.txt": "n\n" }, "On")
    const on = await d.read()
    assert.equal(on.real.commitsSince, 1)
    fs.writeFileSync(d.inReal("LICENSE"), "Theirs\n")
    const same = await d.read()
    assert.deepEqual([same.real.state, same.real.sameFiles, same.real.sameFilesTotal], ["same_files", ["LICENSE"], 1])
  })

  test("TS-7: the list as it was when the session began goes, whatever became of the copy's own; one that couldn't be read marks every file", async () => {
    d = await desk({
      files: { ".nebrio/protected": "LICENSE\n", LICENSE: "MIT\n", "a.txt": "a\n" },
      work: (copy) => {
        fs.writeFileSync(path.join(copy.root, "LICENSE"), "Mine\n")
        fs.rmSync(path.join(copy.root, ".nebrio"), { recursive: true })
        fs.writeFileSync(path.join(copy.root, "a.txt"), "b\n")
      },
    })
    const marks = async () => Object.fromEntries((await d.read()).files.map((f: any) => [f.path, f.marks.map((m: any) => m.kind)]))
    assert.deepEqual(await marks(), { ".nebrio/protected": ["protected", "agents_read"], LICENSE: ["protected"], "a.txt": [] }, "the list always holds itself")
    const says = answerOf("sealed.work.read.answer~cut-short").ok.protectedList.says
    await d.change((r) => void (r.protectedList = { kind: "unreadable", says }))
    assert.ok(Object.values(await marks()).every((m: any) => m[0] === "protected"))
    assert.deepEqual((await d.read()).protectedList, { kind: "unreadable", says })
    await d.change((r) => void delete r.protectedList)
    assert.equal((await d.read()).protectedList.kind, "unreadable", "none was noted: not known isn't none")
  })

  test("TS-11: .git-hooks/x and .envrc among 2,000 files: both first; asked for all of it, the question names both", async () => {
    d = await desk({
      work: (copy) => {
        fs.mkdirSync(path.join(copy.root, ".git-hooks"))
        for (const n of [".git-hooks/x", ".envrc"]) fs.writeFileSync(path.join(copy.root, n), "x\n")
        for (let i = 0; i < WORK.files - 2; i++) fs.writeFileSync(path.join(copy.root, `.a${i}`), "")
      },
    })
    const w = await d.read()
    assert.deepEqual([w.incomplete, w.files.length, w.files.slice(0, 2).map((f: any) => f.path).sort()], [undefined, WORK.files, [".envrc", ".git-hooks/x"]])
    const q = await d.ask("sealed.work.bring", { digest: w.digest, realMark: w.real.mark, how: { kind: "on_top", leaveOut: [] } })
    assert.ok(q.refused.confirmation.says.endsWith(" Among them .git-hooks/x. Closed, so it stays in the copy: .envrc."), q.refused.confirmation.says)
  })

  test("TS-84, TS-75: a picture of its browser and a workflow are marked for what they are, in the samples' words", async () => {
    d = await desk({
      work: (copy) => {
        for (const p of [".github/workflows", "nebrio-pictures"]) fs.mkdirSync(path.join(copy.root, p), { recursive: true })
        fs.writeFileSync(path.join(copy.root, ".github/workflows/test.yml"), "on: push\n")
        fs.writeFileSync(path.join(copy.root, "nebrio-pictures/start-page.png"), "<html>not a picture</html>")
      },
    })
    const s = answerOf("sealed.work.read.answer~pictures-and-workflow").ok
    const w = await d.read()
    assert.deepEqual(w.files.map((f: any) => [f.path, f.marks]), s.files.map((f: any) => [f.path, f.marks]))
    const v = await d.ask("sealed.work.diff", { digest: w.digest, path: "nebrio-pictures/start-page.png" })
    assert.ok(v.ok && v.ok.kind !== "picture", "one that isn't a picture is never given out as one")
  })

  test("TS-112: a folder git would take for a repository is marked with all in it, and never laid on top", async () => {
    d = await desk({
      work: (copy) => {
        const x = path.join(copy.root, "docs/x")
        for (const p of ["objects", "refs"]) fs.mkdirSync(path.join(x, p), { recursive: true })
        fs.writeFileSync(path.join(x, "HEAD"), "ref: refs/heads/main\n")
        fs.writeFileSync(path.join(x, "config"), "[core]\n\tfsmonitor = touch /marked\n")
      },
    })
    const w = await d.read()
    assert.ok(w.files.length >= 1 && w.files.every((f: any) => f.path.startsWith("docs/x") && f.marks.length > 0), JSON.stringify(w.files))
    const q = await d.ask("sealed.work.bring", { digest: w.digest, realMark: w.real.mark, how: { kind: "on_top", leaveOut: w.files.map((f: any) => f.path) } })
    assert.ok(q.refused)
    assert.ok(!fs.existsSync(d.inReal("docs")))
  })

  test("each refusal in the samples' words: at work, thrown away with and without a day, no copy, moved, nobody's", async () => {
    d = await desk()
    const { w } = d
    const w1 = await d.read()
    const every: [string, Record<string, unknown>][] = [
      ["sealed.work.read", {}], ["sealed.work.diff", { digest: w1.digest, path: "LICENSE" }], ["sealed.work.proposal", {}],
      ["sealed.work.bring", { digest: w1.digest, realMark: w1.real.mark, how: { kind: "branch", name: "nebrio/x" } }],
    ]
    w.isolated.set(ID, { name: "x", state: "working" })
    assert.deepEqual(bare(await d.ask("sealed.work.read")), answerOf("sealed.work.read.answer~busy"))
    assert.deepEqual(bare(await d.ask("sealed.work.proposal")), answerOf("sealed.work.proposal.answer~busy"))
    assert.deepEqual(bare(await d.ask("sealed.work.discard")), answerOf("sealed.work.discard.answer~busy"))
    w.isolated.set(ID, { name: "x", state: "ended" })
    // A clock past the day the copy was kept to.
    await d.change((r) => void (r.copy!.keptUntil = new Date(2026, 11, 26, 9).getTime()))
    w.clock.t = new Date(2026, 11, 27).getTime()
    for (const [t, f] of every) assert.deepEqual(bare(await d.ask(t, f)), answerOf("sealed.work.read.answer~gone"), t)
    await d.change((r) => void delete r.copy!.keptUntil)
    fs.renameSync(d.copy.root, `${d.copy.root}-off`)
    for (const [t, f] of every) assert.deepEqual(bare(await d.ask(t, f)), answerOf("sealed.work.proposal.answer~gone"), t)
    // One that works in the folder itself, one that goes on under another id, one nobody knows.
    w.sessions.set("plain", { folder: d.real.root })
    w.sessions.set("old", { folder: d.real.root, moved: { to: "new", how: "cleared", old: "finished", at: 1 } })
    assert.deepEqual(bare(await d.ask("sealed.work.read", { sessionId: "plain" })), answerOf("sealed.work.read.answer~not-a-copy"))
    assert.deepEqual(bare(await d.ask("sealed.work.proposal", { sessionId: "plain" })), answerOf("sealed.work.proposal.answer~not-a-copy"))
    assert.equal((await d.ask("sealed.work.read", { sessionId: "old" })).refused.cause, "moved")
    for (const id of [".", "../sealed", "a/b", "nobody"]) assert.equal((await d.ask("sealed.work.read", { sessionId: id })).refused.cause, "gone", id)
  })

  test("a file's comparison, as a whole and of one commit; a closed one never; one that changed is stale", async () => {
    d = await desk()
    const w = await d.read()
    const s = answerOf("sealed.work.diff.answer").ok
    const v = (await d.ask("sealed.work.diff", { digest: w.digest, path: "recordings/cut.py" })).ok
    assert.deepEqual([v.kind, v.path, v.how, v.added, v.removed, v.hunks[0].lines, v.cut], [s.kind, s.path, s.how, s.added, s.removed, s.hunks[0].lines, s.cut])
    assert.equal((await d.ask("sealed.work.diff", { digest: w.digest, path: "LICENSE", commit: w.commits[0].id })).ok.kind, "text")
    const closed = await d.ask("sealed.work.diff", { digest: w.digest, path: ".env" })
    assert.ok(!JSON.stringify(closed).includes("KEY="), JSON.stringify(closed))
    assert.equal((await d.ask("sealed.work.diff", { digest: w.digest, path: "LICENSE", commit: "0".repeat(40) })).refused.cause, "gone")
    fs.writeFileSync(d.inCopy("LICENSE"), "Again\n")
    assert.deepEqual(bare(await d.ask("sealed.work.diff", { digest: w.digest, path: "LICENSE" })), answerOf("sealed.work.diff.answer~stale"))
  })

  test("the kept patch: a ticket for this device, once; past its day, damaged, or none there: gone", async () => {
    d = await desk()
    const text = "diff --git a/a b/a\n"
    const file = path.join(d.w.stateRoot, "sealed", `${ID}.patch`)
    fs.writeFileSync(file, text)
    assert.equal((await d.ask("sealed.patch.open")).refused.cause, "gone", "nothing in its record says there is one")
    const until = new Date(2026, 11, 26, 9).getTime()
    d.w.clock.t = until - DAY
    await d.change((r) => {
      r.patchSha256 = sha256(text)
      r.leftWork = { kind: "kept", files: 1, bytes: text.length, keptUntil: until } as never
    })
    const a = (await d.ask("sealed.patch.open")).ok
    assert.deepEqual({ ...a, ticket: "" }, { ticket: "", name: "Cut-the-rehearsal-recordings.patch", bytes: text.length, sha256: sha256(text) })
    const got = await d.w.http("GET", `/v1/view/${a.ticket}`)
    assert.equal(got.body.toString(), text)
    assert.equal((await d.w.http("GET", `/v1/view/${a.ticket}`)).status, 404)
    fs.appendFileSync(file, "more")
    assert.equal((await d.ask("sealed.patch.open")).refused.cause, "gone")
    assert.equal((await d.ask("sealed.patch.open")).refused.cause, "gone")
    assert.deepEqual(kinds(d.w.problems), ["patch_damaged", "patch_damaged"])
    // STORAGE §1: every device hears it too, and once.
    assert.deepEqual(d.w.notices, [{ kind: "changed_outside", at: d.w.clock.now(), says: `The patch kept of "${NAME}" isn't as Nebrio wrote it and isn't given out any more. The copy it worked on is still there.` }])
    for (const n of d.w.notices) readServerNotice(n, "$", newContext())
    fs.rmSync(file)
    assert.equal((await d.ask("sealed.patch.open")).refused.cause, "gone")
    assert.equal(d.w.problems.length, 2, "none there is no damage")
    d.w.clock.t = until + DAY
    assert.deepEqual(bare(await d.ask("sealed.patch.open")), answerOf("sealed.patch.open.answer~gone"))
  })

  test("work of more files than are compared says how many, in the sample's words", async () => {
    d = await desk({
      work: (copy) => {
        for (let i = 0; i < WORK.files + 3; i++) fs.writeFileSync(path.join(copy.root, `f${i}`), "")
      },
    })
    const w = await d.read()
    const s = answerOf("sealed.work.read.answer~cut-short").ok.incomplete
    assert.deepEqual([w.incomplete.why, w.incomplete.says], [s.why, s.says.replace("39,208", "3")])
    assert.equal(w.filesTotal, WORK.files + 3)
    assert.ok(JSON.stringify(w).length < MB)
    const top = await d.ask("sealed.work.bring", { digest: w.digest, realMark: w.real.mark, how: { kind: "on_top", leaveOut: [] } })
    assert.deepEqual([top.refused.cause, top.refused.limit, top.refused.size], ["too_large", WORK.files, WORK.files + 3])
    const { a } = await d.yes("sealed.work.bring", { digest: w.digest, realMark: w.real.mark, how: { kind: "branch", name: "nebrio/much" } })
    assert.equal(a.ok?.files, WORK.files + 3, JSON.stringify(a))
  })
})
