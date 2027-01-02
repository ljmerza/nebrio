/** Bringing a sealed session's work and throwing it away, as requests: what is asked, what is told, what is noted, and a stop at every step. */
import { afterEach, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { WORK } from "../../src/values.ts"
import { footprint } from "../changes/kit.ts"
import { fsck } from "../work/check.ts"
import { until } from "../helpers/world.ts"
import { commit, killed, tree } from "../work/kit.ts"
import { answerOf, bare, BEGUN, CLEARED, desk, ID, kinds, NAME, type Desk } from "./kit.ts"

const LONG = { timeout: 120_000 }
const OUT = ["LICENSE", ".husky/pre-commit"]
/** The server is killed at this step of laying the work on top. */
const breakAt = (d: Desk, seen: any, step: string, n: number): void => {
  const judge = { home: d.w.home, platform: "linux" as const, settings: { projectsFolder: d.w.projects, allowedFolders: [] }, workedIn: [], privatePlaces: [path.join(d.w.home, ".claude")] }
  const at = { copy: d.copy.root, real: d.real.root, beganAtCommit: d.real.headId()! }
  assert.ok(killed({ way: "bring", step, n, keep: d.keep, judge, at, digest: seen.digest, mark: seen.real.mark }), "it came to its end")
}

describe("bringing", LONG, () => {
  let d: Desk
  afterEach(() => d.close())
  const onTop = (w: any, ...leaveOut: string[]) => ({ digest: w.digest, realMark: w.real.mark, how: { kind: "on_top", leaveOut } })
  const branch = (w: any, name = "nebrio/cut-recordings") => ({ digest: w.digest, realMark: w.real.mark, how: { kind: "branch", name } })
  const brought = () => {
    const f = path.join(d.w.stateRoot, "copies", ID, "brought.json")
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).times : []
  }

  test("TS-10, TS-11: on top: asked in the sample's words with both folders and what stays out; then laid, told and noted", async () => {
    d = await desk()
    const w = await d.read()
    const git = footprint(d.real.git)
    const { asked, a } = await d.yes("sealed.work.bring", onTop(w, ...OUT))
    const s = answerOf("sealed.work.bring.answer~needs-confirmation").refused.confirmation
    assert.deepEqual(Object.keys(asked).sort(), Object.keys(s).sort())
    assert.equal(asked.kind, s.kind)
    assert.equal(d.said(asked.says), s.says.replace("Read MusicXML files", NAME).replace("4 files", "3 files").replace(".husky/pre-commit", "CLAUDE.md").replace("LICENSE.", `${OUT.join(", ")}.`))
    const t = answerOf("sealed.work.bring.answer").ok
    assert.deepEqual({ ...a.ok, at: 0, notBrought: a.ok.notBrought.toSorted() }, { ...t, at: 0, notBrought: t.notBrought.toSorted() })
    const now = tree(d.real.root)
    assert.deepEqual(Object.keys(now), [".env", "CLAUDE.md", "LICENSE", "recordings/cut.py", "recordings/waves.png"])
    assert.deepEqual([now.LICENSE, now[".env"]], ["644 MIT\n", "644 KEY=1\n"])
    assert.deepEqual(footprint(d.real.git), git, "NS-28: nothing is committed")
    assert.deepEqual((await d.record()).copy!.brought, { at: a.ok.at, how: "on_top" })
    assert.deepEqual(brought(), [{ at: a.ok.at, how: "on_top", files: 3, digest: w.digest }])
    assert.deepEqual(d.w.copies.at(-1), { sessionId: ID, copy: (await d.record()).copy })
    assert.deepEqual(fs.readdirSync(d.keep).sort(), ["brought.json", "copy"])
    assert.deepEqual(d.w.problems, [])
  })

  test("TS-11: the sample's own case, letter for letter: the marked that come, the left out, the closed", async () => {
    d = await desk({
      work: (copy) => {
        fs.mkdirSync(path.join(copy.root, ".husky"))
        for (const n of [".env", ".husky/pre-commit", "a.txt", "b.txt", "c.txt", "LICENSE"]) fs.writeFileSync(path.join(copy.root, n), "x\n")
      },
    })
    d.w.isolated.set(ID, { name: "Read MusicXML files", state: "ended" })
    const q = (await d.ask("sealed.work.bring", onTop(await d.read(), "LICENSE"))).refused.confirmation
    const s = answerOf("sealed.work.bring.answer~needs-confirmation").refused.confirmation
    assert.deepEqual({ ...q, says: d.said(q.says), id: "", expiresAt: 0 }, { ...s, id: "", expiresAt: 0 })
  })

  test("TS-12: the writer is gone after the last file, before it can say so: the answer is as whole as ever, and it is noted once", async () => {
    d = await desk({ threads: { work: new URL("../work/slow.ts", import.meta.url) } })
    fs.writeFileSync(`${d.copy.root}-ends`, "")
    const w = await d.read()
    const { a } = await d.yes("sealed.work.bring", onTop(w, ...OUT))
    const t = answerOf("sealed.work.bring.answer").ok
    assert.deepEqual({ ...a.ok, at: 0, notBrought: a.ok?.notBrought.toSorted() }, { ...t, at: 0, notBrought: t.notBrought.toSorted() })
    assert.deepEqual(brought(), [{ at: a.ok.at, how: "on_top", files: 3, digest: w.digest }])
    assert.ok(!fs.existsSync(path.join(d.keep, "bringing.json")))
  })

  test("as a branch: asked in the sample's words, with a warning for what git would run; nothing is checked out", async () => {
    d = await desk({
      work: (copy) => {
        for (let n = 1; n <= 3; n++) commit(copy, { ...BEGUN, "a.txt": `${n}\n` }, `Step ${n}`)
        fs.mkdirSync(path.join(copy.root, ".husky"))
        fs.writeFileSync(path.join(copy.root, ".husky/pre-commit"), "npm test\n")
      },
    })
    const w = await d.read()
    const was = tree(d.real.root)
    const { asked, a } = await d.yes("sealed.work.bring", branch(w, "nebrio/Read-MusicXML-files"))
    const s = answerOf("sealed.work.bring.answer~branch-with-marked").refused.confirmation
    assert.deepEqual({ ...asked, says: d.said(asked.says), id: "", expiresAt: 0 }, { ...s, id: "", expiresAt: 0 })
    assert.deepEqual({ ...a.ok, at: 0 }, { how: "branch", branch: "nebrio/Read-MusicXML-files", files: 2, commits: 4, notBrought: [], at: 0 })
    assert.ok(fsck(d.real.git)["refs/heads/nebrio/Read-MusicXML-files"])
    assert.deepEqual(tree(d.real.root), was)
    assert.equal(d.real.headId(), (await d.record()).copy!.beganAtCommit, "the person's own branch stands where it stood")
    assert.deepEqual((await d.record()).copy!.brought, { at: a.ok.at, how: "branch", branch: "nebrio/Read-MusicXML-files" })
    assert.deepEqual(brought(), [{ at: a.ok.at, how: "branch", branch: "nebrio/Read-MusicXML-files", files: 2, digest: w.digest }])
    assert.deepEqual(bare(await d.ask("sealed.work.bring", { ...branch(await d.read(), "nebrio/Read-MusicXML-files") })).refused.cause, "needs_confirmation")
    const again = await d.yes("sealed.work.bring", branch(await d.read(), "nebrio/Read-MusicXML-files"))
    assert.deepEqual(bare(again.a), answerOf("sealed.work.bring.answer~name-taken"))
  })

  test("TS-10: a byte changed between question and yes is stale; commits there and the same files are told in the samples' words", async () => {
    d = await desk()
    let w = await d.read()
    const stale = answerOf("sealed.work.bring.answer~stale")
    const was = tree(d.real.root)
    const one = await d.yes("sealed.work.bring", onTop(w), () => fs.writeFileSync(d.inCopy("LICENSE"), "Other\n"))
    assert.deepEqual(bare(one.a), stale)
    assert.deepEqual(bare(await d.ask("sealed.work.bring", onTop(w))), stale, "and so it is before any question")
    w = await d.read()
    const two = await d.yes("sealed.work.bring", onTop(w), () => {
      for (let n = 0; n < 3; n++) d.real.commit(BEGUN, `On ${n}`)
    })
    assert.deepEqual(bare(two.a), answerOf("sealed.work.bring.answer~moved-on"))
    w = await d.read()
    const three = await d.yes("sealed.work.bring", onTop(w), () => fs.writeFileSync(d.inReal("recordings/cut.py"), "mine\n"))
    assert.deepEqual(bare(three.a), answerOf("sealed.work.bring.answer~same-files"))
    assert.deepEqual(bare(await d.ask("sealed.work.bring", onTop(await d.read()))), answerOf("sealed.work.bring.answer~same-files"))
    assert.deepEqual({ ...tree(d.real.root), "recordings/cut.py": was["recordings/cut.py"] }, was)
    assert.deepEqual([(await d.record()).copy!.brought, brought()], [undefined, []])
  })

  test("TS-10: a yes is good for what it was given for: another leave-out, way or name is asked anew; another device's is none", async () => {
    d = await desk()
    const w = await d.read()
    const q = (await d.ask("sealed.work.bring", onTop(w, ...OUT))).refused.confirmation
    for (const other of [onTop(w), onTop(w, "LICENSE"), branch(w)]) assert.equal((await d.ask("sealed.work.bring", { ...other, confirmed: [q.id] })).refused.cause, "needs_confirmation")
    const c2 = await d.w.live(await d.w.addDevice())
    assert.equal((await c2.ask("sealed.work.bring", { sessionId: ID, ...onTop(w, ...OUT), confirmed: [q.id] })).refused.cause, "needs_confirmation")
    assert.ok(!fs.existsSync(d.inReal("recordings/waves.png")))
  })

  test("TS-9: the folder on the way is swapped for a link out between question and yes: nothing is written outside", async () => {
    d = await desk()
    const w = await d.read()
    const outside = path.join(d.w.home, ".ssh")
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, "cut.py"), "o\n")
    const was = footprint(outside)
    const r = await d.yes("sealed.work.bring", onTop(w), () => {
      fs.renameSync(d.inReal("recordings"), d.inReal("recordings-off"))
      fs.symlinkSync(outside, d.inReal("recordings"))
    })
    assert.equal(r.a.refused.cause, "folder_changed")
    assert.deepEqual(footprint(outside), was)
  })

  test("each refusal: at work, a bad name, a way nobody knows, a file that isn't there, nothing left", async () => {
    d = await desk()
    const w = await d.read()
    d.w.isolated.set(ID, { name: NAME, state: "working" })
    assert.equal((await d.ask("sealed.work.bring", onTop(w))).refused.cause, "busy")
    d.w.isolated.set(ID, { name: NAME, state: "waiting" })
    for (const name of ["-x", "/x", "a b", "a..b", "a\u202eb", "HEAD", "x.lock"]) assert.deepEqual([(await d.ask("sealed.work.bring", branch(w, name))).refused.cause, name], ["invalid", name])
    assert.equal((await d.ask("sealed.work.bring", { ...onTop(w), how: { kind: "by_post" } })).refused.cause, "invalid")
    assert.deepEqual([(await d.ask("sealed.work.bring", onTop(w, "nobody"))).refused].map((r) => [r.cause, r.field]), [["invalid", "how.leaveOut"]])
    const all = w.files.map((f: any) => f.path)
    const none = await d.yes("sealed.work.bring", onTop(w, ...all))
    assert.deepEqual([none.a.refused.cause, none.a.refused.field], ["invalid", "how.leaveOut"])
  })

  test("two sessions' work into one folder at once: the second is told so in the sample's words; one copy does one thing at a time", async () => {
    d = await desk({ threads: { work: new URL("../work/slow.ts", import.meta.url) } })
    // This one's writer waits for a file beside it, by its folder's name.
    const slow = path.join(d.w.stateRoot, "copies", "s-1")
    fs.mkdirSync(slow, { recursive: true })
    const at = { copy: path.join(slow, "waits"), real: d.real.root, beganAtCommit: d.real.headId()! }
    fs.cpSync(d.copy.root, at.copy, { recursive: true })
    const w = await d.read()
    const q = (await d.ask("sealed.work.bring", onTop(w))).refused.confirmation
    const stop = new AbortController()
    const first = d.w.piece.work.bring({ at, keep: slow, digest: w.digest, mark: w.real.mark, how: { kind: "on_top", leaveOut: [] }, signal: stop.signal })
    await until("its thread runs", () => d.w.piece.work.threads > 0)
    const busy = answerOf("sealed.work.bring.answer~busy")
    assert.deepEqual(bare(await d.ask("sealed.work.bring", { ...onTop(w), confirmed: [q.id] })), { refused: { ...busy.refused, retryAfterSeconds: WORK.busySeconds } })
    stop.abort()
    await first
  })

  test("TS-12: the server is killed after the third file: at its start all are the old ones; killed after the last: brought, and noted", async () => {
    d = await desk()
    const w = await d.read()
    const was = tree(d.real.root)
    breakAt(d, w, "placed", 2)
    assert.notDeepEqual(tree(d.real.root), was)
    await d.w.restart()
    assert.deepEqual(tree(d.real.root), was)
    assert.deepEqual([(await d.record()).copy!.brought, fs.readdirSync(d.keep)], [undefined, ["copy"]])
    breakAt(d, w, "over", 0)
    await d.w.restart()
    const { copy } = await d.record()
    assert.equal(copy!.brought!.how, "on_top")
    assert.deepEqual(brought().map((t: any) => [t.how, t.files, t.digest, t.at]), [["on_top", 5, w.digest, copy!.brought!.at]], "a file that moved counts once")
    await d.w.restart()
    assert.equal(brought().length, 1, "noted once")
    assert.deepEqual(d.w.copies.at(-1), { sessionId: ID, copy })
  })
})

describe("after /clear, the copy in the first id's folder", LONG, () => {
  let d: Desk
  afterEach(() => d.close())
  const copies = () => fs.readdirSync(path.join(d.w.stateRoot, "copies"))
  const onTop = (w: any) => ({ digest: w.digest, realMark: w.real.mark, how: { kind: "on_top", leaveOut: OUT } })

  test("STORAGE §2.10: read, compared, brought and thrown away there; noted with the new id, and no folder is made for that", async () => {
    d = await desk()
    await d.cleared()
    assert.equal((await d.ask("sealed.work.read", { sessionId: ID })).refused.cause, "moved")
    const w = await d.read()
    assert.equal(w.sessionId, CLEARED)
    assert.equal((await d.ask("sealed.work.diff", { digest: w.digest, path: "LICENSE" })).ok.kind, "text")
    const { a } = await d.yes("sealed.work.bring", onTop(w))
    assert.equal(a.ok?.files, 3, JSON.stringify(a))
    assert.deepEqual([(await d.record(CLEARED)).copy!.brought, (await d.record(ID)).copy!.brought], [{ at: a.ok.at, how: "on_top" }, undefined])
    assert.equal(JSON.parse(fs.readFileSync(path.join(d.keep, "brought.json"), "utf8")).times.length, 1)
    assert.deepEqual([copies(), d.w.copies.map((c) => c.sessionId)], [[ID], [CLEARED]])
    assert.deepEqual(bare((await d.yes("sealed.work.discard", {})).a), answerOf("sealed.work.discard.answer"))
    await d.w.piece.idle()
    assert.deepEqual([copies(), d.w.problems], [[], []])
  })

  test("TS-12: a bringing that was cut off in there is put back at the start, or noted with the new id", async () => {
    d = await desk()
    await d.cleared()
    const w = await d.read()
    const was = tree(d.real.root)
    breakAt(d, w, "placed", 2)
    await d.w.restart()
    assert.deepEqual(tree(d.real.root), was)
    breakAt(d, w, "over", 0)
    await d.w.restart()
    const { brought } = (await d.record(CLEARED)).copy!
    assert.equal(brought?.how, "on_top")
    assert.equal((await d.record(ID)).copy!.brought, undefined)
    assert.deepEqual([copies(), fs.readdirSync(d.keep).sort()], [[ID], ["brought.json", "copy"]])
  })

  test("where it lies is never guessed: one nobody can place is gone, though a folder has its id; and a word that is no id leads nowhere", async () => {
    d = await desk()
    for (const lies of [undefined, "../copies", ".", "a/b"]) {
      if (lies === undefined) d.w.lies.delete(ID)
      else d.w.lies.set(ID, lies)
      assert.deepEqual(bare(await d.ask("sealed.work.read")), answerOf("sealed.work.proposal.answer~gone"), `${lies}`)
      assert.equal((await d.ask("sealed.work.discard")).refused?.cause, "gone", "nothing is said to be thrown away that wasn't seen")
    }
    assert.ok(fs.existsSync(d.copy.root))
  })
})

describe("throwing away", LONG, () => {
  let d: Desk
  afterEach(() => d.close())

  test("TS-81: asked in the sample's words with what is lost; then all of it goes, and a link in it takes nothing along", async () => {
    d = await desk()
    const patch = path.join(d.w.stateRoot, "sealed", `${ID}.patch`)
    fs.writeFileSync(patch, "p")
    const keptUntil = d.w.clock.now() + 1e9
    await d.change((r) => void (r.leftWork = { kind: "kept", files: 6, bytes: 1, keptUntil } as never))
    fs.writeFileSync(path.join(d.w.home, "mine.txt"), "m\n")
    const { asked, a } = await d.yes("sealed.work.discard", {}, () => fs.symlinkSync(d.w.home, d.inCopy("home")))
    const s = answerOf("sealed.work.discard.answer~needs-confirmation").refused.confirmation
    assert.deepEqual({ ...asked, says: d.said(asked.says), id: "", expiresAt: 0 }, { ...s, id: "", expiresAt: 0 })
    // One more file is lost than was said: that is asked about anew.
    assert.match(a.refused.confirmation.says, / and 7 changed files /)
    assert.deepEqual(bare(await d.ask("sealed.work.discard", { confirmed: [a.refused.confirmation.id] })), answerOf("sealed.work.discard.answer"))
    await d.w.piece.idle()
    assert.deepEqual([fs.existsSync(d.keep), fs.existsSync(patch)], [false, false])
    assert.equal(fs.readFileSync(path.join(d.w.home, "mine.txt"), "utf8"), "m\n")
    const r = await d.record()
    assert.deepEqual([r.copy!.keptUntil, (r.leftWork as any).keptUntil], [d.w.clock.now(), d.w.clock.now()])
    assert.deepEqual(bare(await d.ask("sealed.work.discard")), { ok: { done: true, already: true } })
    assert.equal((await d.ask("sealed.work.read")).refused.cause, "gone")
  })

  test("what is lost is counted by contents: nothing changed, all of it in the folder, not to be told", async () => {
    d = await desk({ work: () => {} })
    const says = async () => d.said((await d.ask("sealed.work.discard")).refused.confirmation.says)
    assert.match(await says(), /, in which nothing was changed\. This can't be undone\.$/)
    fs.writeFileSync(d.inCopy("LICENSE"), "Mine\n")
    assert.match(await says(), /, with 1 changed file that were not brought back\./)
    fs.writeFileSync(d.inReal("LICENSE"), "Mine\n")
    assert.match(await says(), /, all of whose changes are in your folder\./)
    fs.renameSync(d.real.root, `${d.real.root}-off`)
    assert.match(await says(), /, whose changes couldn't be compared with your folder: whatever wasn't brought back is lost\./)
  })

  test("a stop in the middle of it: the next start takes the rest away, and nobody finds half a copy", async () => {
    d = await desk()
    fs.renameSync(d.copy.root, path.join(d.keep, "going"))
    await d.w.restart()
    await d.w.piece.idle()
    assert.equal(fs.existsSync(d.keep), false)
    assert.deepEqual(kinds(d.w.problems), [])
  })
})
