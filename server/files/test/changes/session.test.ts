/** What a session itself changed: its calls put together, then held against the disk and the copies of before. */
import { describe, test, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { ChangePlace } from "../../../codec/src/index.ts"
import type { CommandCall, FileCall, WorkCall } from "../../src/ports.ts"
import { Calls } from "../../src/changes/calls.ts"
import type { Kept, SessionAsk } from "../../src/changes/jobs.ts"
import { Kit, runJob } from "../../src/changes/look.ts"
import { bench, type Bench } from "./kit.ts"
import { GitMaker } from "./git-maker.ts"

let n = 0
type Touch = FileCall["files"][number]
const file = (files: Touch | Touch[], at: number, o: Partial<FileCall> = {}): FileCall => ({
  kind: "file", certain: true, callId: `c${++n}`, tool: "Edit", startedAt: at, endedAt: at + 10, state: "done", files: [files].flat(), ...o,
})
const command = (text: string, from: number, to: number | undefined, o: Partial<CommandCall> = {}): CommandCall => ({
  kind: "command", callId: `c${++n}`, startedAt: from, ...(to !== undefined ? { endedAt: to } : {}), state: "done", command: text, ...o,
})
const put = (...calls: WorkCall[]): Calls => {
  const c = new Calls()
  c.take({ whole: true, calls })
  return c
}
const lines = (p: ChangePlace): string[] =>
  (p.whoChanged ?? []).map((f) => `${f.how} ${f.path}${f.from ? `<${f.from}` : ""}${f.added !== undefined ? ` +${f.added} -${f.removed}` : ""}${f.closed ? " closed" : ""}${f.certain ? "" : " maybe-others"}`)

describe("a session's calls put together", { timeout: 120_000 }, () => {
  const one = (...calls: WorkCall[]) => put(...calls).workedOn().map(({ path: p, how, origin, wasMade, maybe, firstOverAt }) => ({ p, how, origin, wasMade, maybe, firstOverAt }))

  test("made stays made while it is changed; made and taken away again is nothing", () => {
    assert.deepEqual(one(file({ path: "/a", how: "made" }, 1), file({ path: "/a", how: "changed" }, 50)), [{ p: "/a", how: "made", origin: "/a", wasMade: true, maybe: false, firstOverAt: 11 }])
    assert.deepEqual(one(file({ path: "/a", how: "made" }, 1), file({ path: "/a", how: "removed" }, 50)), [])
    assert.equal(one(file({ path: "/a", how: "changed" }, 1), file({ path: "/a", how: "removed" }, 50))[0]!.how, "removed")
    assert.equal(one(file({ path: "/a", how: "removed" }, 1), file({ path: "/a", how: "made" }, 50))[0]!.how, "changed")
  })

  test("a move is followed back to where it began, also through several, and home again", () => {
    const moved = [file({ path: "/a", how: "changed" }, 1), file({ path: "/b", how: "moved", from: "/a" }, 50), file({ path: "/c", how: "moved", from: "/b" }, 90)]
    assert.deepEqual(one(...moved), [{ p: "/c", how: "moved", origin: "/a", wasMade: false, maybe: false, firstOverAt: 11 }])
    assert.equal(one(...moved, file({ path: "/a", how: "moved", from: "/c" }, 120))[0]!.how, "changed")
    assert.equal(one(file({ path: "/a", how: "made" }, 1), file({ path: "/b", how: "moved", from: "/a" }, 9))[0]!.how, "made")
  })

  test("refused, running and copied calls count for nothing; failed ones only maybe; times put them in order", () => {
    assert.deepEqual(one(file({ path: "/a", how: "changed" }, 1, { state: "not_run" }), file({ path: "/b", how: "changed" }, 1, { state: "running" }), file({ path: "/c", how: "changed" }, 1, { copied: true })), [])
    assert.equal(one(file({ path: "/a", how: "changed" }, 1, { state: "failed" }))[0]!.maybe, true)
    const both = one(file({ path: "/a", how: "changed" }, 80), file({ path: "/a", how: "made" }, 40), file({ path: "/a", how: "changed" }, 1, { state: "failed" }))
    assert.deepEqual(both, [{ p: "/a", how: "made", origin: "/a", wasMade: true, maybe: false, firstOverAt: 11 }])
  })

  test("what is told again replaces what was told; a helper's call isn't the session's with the same id", () => {
    const c = put(file({ path: "/a", how: "changed" }, 1, { callId: "x", state: "running" }), file({ path: "/h", how: "made" }, 1, { callId: "x", helperId: "h" }))
    assert.deepEqual(c.workedOn().map((t) => t.path), ["/h"])
    c.take({ whole: false, calls: [file({ path: "/a", how: "changed" }, 1, { callId: "x" })] })
    assert.deepEqual(c.workedOn().map((t) => t.path).sort(), ["/a", "/h"])
    c.take({ whole: true, calls: [] })
    assert.deepEqual(c.workedOn(), [])
  })

  test("a command's window goes until it ended, or until now", () => {
    assert.deepEqual(put(command("a", 5, 9), command("b", 7, undefined), command("no", 1, 2, { state: "not_run" })).windows(100), [{ from: 5, to: 9, text: "a" }, { from: 7, to: 100, text: "b" }])
  })
})

describe("what the session itself changed", { timeout: 120_000 }, () => {
  let b: Bench
  let k = 0
  before(async () => {
    b = await bench()
  })
  after(() => b.done())

  const repo = (files: Record<string, string>): { g: GitMaker; at: (p: string) => string } => {
    const g = GitMaker.init(path.join(b.code, `s${++k}`))
    g.begin(files)
    return { g, at: (p) => path.join(g.root, p) }
  }
  /** A copy as the store would keep it, taken at `at`. */
  const copy = (real: string, text: string | null, at = 0): Kept => {
    if (text === null) return { real, state: "absent", size: 0, at }
    const f = path.join(b.root, `kept${++k}`)
    fs.writeFileSync(f, text)
    return { real, state: "copy", file: f, size: text.length, at }
  }
  const ask = (calls: WorkCall[], kept: Kept[] = [], now = Date.now()): SessionAsk => ({ workedOn: put(...calls).workedOn(), windows: put(...calls).windows(now), kept })

  test("N-1.1: against the copies of before: changed, made, moved, removed, each with its lines, newest first", () => {
    const { g, at } = repo({ "lamps.txt": "hall\nstairs\nporch\nyard\n", "fuses.txt": "6 A\n10 A\n16 A\n", "cellar.txt": "dark\n" })
    fs.writeFileSync(at("lamps.txt"), "hall\nporch, two bulbs\nyard\n")
    fs.writeFileSync(at("wiring.txt"), "red to red\nblue to blue\n")
    fs.rmSync(at("fuses.txt"))
    fs.renameSync(at("cellar.txt"), at("vault.txt"))
    fs.writeFileSync(at("vault.txt"), "light\ndark\n")
    const s = ask(
      [file({ path: at("lamps.txt"), how: "changed" }, 10), file({ path: at("wiring.txt"), how: "made" }, 20), file({ path: at("fuses.txt"), how: "removed" }, 30), file({ path: at("vault.txt"), how: "moved", from: at("cellar.txt") }, 40)],
      [copy(at("lamps.txt"), "hall\nstairs\nporch\nyard\n"), copy(at("wiring.txt"), null), copy(at("fuses.txt"), "6 A\n10 A\n16 A\n"), copy(at("cellar.txt"), "dark\n")],
    )
    const p = b.look(g.root, { session: s })
    assert.deepEqual(lines(p), ["moved vault.txt<cellar.txt +1 -0", "removed fuses.txt +0 -3", "made wiring.txt +2 -0", "changed lamps.txt +1 -2"])
    assert.equal(p.bySessionTotal, 4)
    const d = b.diff(g.root, "vault.txt", { kind: "session" }, s)
    assert.ok(d.r === "view" && d.view.kind === "text")
    assert.deepEqual([d.view.how, d.view.from, d.view.added, d.view.removed], ["moved", "cellar.txt", 1, 0])
  })

  test("the copy is what counts, not the last commit: what the owner had there before isn't the session's", () => {
    const { g, at } = repo({ "a.txt": "1\n" })
    fs.writeFileSync(at("a.txt"), "1\nowner's\nagent's\n")
    const s = ask([file({ path: at("a.txt"), how: "changed" }, 10)], [copy(at("a.txt"), "1\nowner's\n")])
    assert.deepEqual(lines(b.look(g.root, { session: s })), ["changed a.txt +1 -0"])
    const d = b.diff(g.root, "a.txt", { kind: "session" }, s)
    assert.ok(d.r === "view" && d.view.kind === "text")
    assert.deepEqual(d.view.hunks, [{ oldStart: 1, newStart: 1, lines: [" 1", " owner's", "+agent's"] }])
  })

  test("without a copy, or with one taken after the first call was over, the counts aren't known, and the comparison is gone", () => {
    const { g, at } = repo({ "a.txt": "1\n", "b.txt": "1\n" })
    fs.writeFileSync(at("a.txt"), "2\n")
    fs.writeFileSync(at("b.txt"), "2\n")
    const s = ask([file({ path: at("a.txt"), how: "changed" }, 10), file({ path: at("b.txt"), how: "changed" }, 20)], [copy(at("b.txt"), "between\n", 31)])
    assert.deepEqual(lines(b.look(g.root, { session: s })), ["changed b.txt", "changed a.txt"])
    for (const f of ["a.txt", "b.txt"]) assert.deepEqual(b.diff(g.root, f, { kind: "session" }, s), { r: "gone", what: "copy" })
    const lost = copy(at("a.txt"), "1\n")
    fs.rmSync(lost.file!)
    const t = ask([file({ path: at("a.txt"), how: "changed" }, 10)], [lost])
    assert.deepEqual(lines(b.look(g.root, { session: t })), ["changed a.txt"])
    assert.deepEqual(b.diff(g.root, "a.txt", { kind: "session" }, t), { r: "gone", what: "copy" })
  })

  test("as it was before again, or a failed call that did nothing: not listed; a failed one that did: listed", () => {
    const { g, at } = repo({ "a.txt": "1\n", "b.txt": "1\n", "c.txt": "1\n" })
    fs.writeFileSync(at("c.txt"), "2\n")
    const failed = { state: "failed" as const }
    const s = ask(
      [file({ path: at("a.txt"), how: "changed" }, 10), file({ path: at("b.txt"), how: "changed" }, 20, failed), file({ path: at("c.txt"), how: "changed" }, 30, failed)],
      [copy(at("a.txt"), "1\n"), copy(at("c.txt"), "1\n")],
    )
    assert.deepEqual(lines(b.look(g.root, { session: s })), ["changed c.txt +1 -1"])
  })

  test("NS-4: a closed file is only named, copy or not, also through a link and in the comparison", () => {
    const { g, at } = repo({ ".env": "SECRET=1\n" })
    fs.mkdirSync(path.join(b.home, ".ssh"), { recursive: true })
    fs.writeFileSync(path.join(b.home, ".ssh/id_ed25519"), "PRIVATE-WORDS\n")
    fs.symlinkSync(path.join(b.home, ".ssh/id_ed25519"), at("key"))
    fs.writeFileSync(at(".env"), "SECRET=2\n")
    const s = ask([file({ path: at(".env"), how: "changed" }, 10), file({ path: at("key"), how: "changed" }, 20)], [copy(at(".env"), "SECRET=1\n"), copy(at("key"), "PRIVATE-WORDS\n")])
    const p = b.look(g.root, { session: s })
    assert.deepEqual(lines(p), ["changed key closed", "changed .env closed"])
    for (const f of [".env", "key"]) {
      const d = b.diff(g.root, f, { kind: "session" }, s)
      assert.ok(d.r === "view" && d.view.kind === "closed", f)
      assert.doesNotMatch(JSON.stringify([p, d]), /SECRET|PRIVATE-WORDS/)
    }
  })

  test("N-1.1: what changed while a command ran is listed as not certain, with the last commit's counts; the rest isn't", () => {
    const { g, at } = repo({ "a.txt": "1\n", "rm.txt": "1\n", "edit.txt": "1\n" })
    const t = Date.now()
    fs.writeFileSync(at("a.txt"), "2\n")
    fs.writeFileSync(at("edit.txt"), "2\n")
    fs.rmSync(at("rm.txt"))
    const s = ask([command("sed -i s/1/2/ a.txt; rm rm.txt", t - 5, Date.now() + 5), file({ path: at("edit.txt"), how: "changed" }, t)])
    const said = lines(b.look(g.root, { session: s }))
    assert.ok(said.includes("changed a.txt +1 -1 maybe-others"))
    assert.ok(said.includes("removed rm.txt +0 -1 maybe-others"))
    assert.ok(said.includes("changed edit.txt"), "a tool's own stays the tool's")
    // A file's own time can't be set back, so it is the window that is moved.
    const none = b.look(g.root, { session: { ...s, windows: [{ from: t - 90_000, to: t - 60_000, text: "ls" }] } })
    assert.deepEqual(lines(none), ["changed edit.txt"])
  })

  test("N-1.1: without a repository, files a command wrote are named without counts", () => {
    const dir = path.join(b.code, `plain${++k}`)
    fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true })
    fs.writeFileSync(path.join(dir, "node_modules/x.js"), "")
    fs.writeFileSync(path.join(dir, "out.txt"), "1\n")
    fs.writeFileSync(path.join(dir, ".env"), "SECRET\n")
    const p = b.look(dir, { session: ask([command("make", Date.now() - 1000, undefined)]) })
    assert.equal(p.repo, null)
    assert.equal(p.uncommitted, undefined)
    assert.deepEqual(lines(p).sort(), ["made .env closed maybe-others", "made out.txt maybe-others"])
  })

  test("files changed outside every folder of the session are a place of their own: open, closed or gone", () => {
    const { g } = repo({ a: "" })
    const other = path.join(b.code, `other${++k}`)
    fs.mkdirSync(other)
    fs.writeFileSync(path.join(other, "z.txt"), "z\n")
    const s = ask([file({ path: path.join(other, "z.txt"), how: "made" }, 1), file({ path: "/etc/hosts", how: "changed" }, 2), file({ path: path.join(b.code, "went/x"), how: "changed" }, 3)])
    const places = runJob({ kind: "look", judge: b.judge, ms: 5000, places: [{ folder: g.root, real: g.root, commits: null }], session: s }, new Kit())
    assert.deepEqual(places.map((p) => [p.folder, p.access]), [[g.root, "open"], [other, "open"], ["/etc", "closed"], [path.join(b.code, "went"), "gone"]])
    assert.deepEqual(lines(places[1]!), ["made z.txt +1 -0"])
    assert.deepEqual(Object.keys(places[2]!), ["folder", "access"])
    assert.deepEqual(Object.keys(places[3]!), ["folder", "access"])
  })

  test("500 of the session's files at most, with the number of all of them", () => {
    const { g, at } = repo({ a: "" })
    for (let i = 0; i < 510; i++) fs.writeFileSync(at(`f${i}`), "")
    const p = b.look(g.root, { session: ask([file(Array.from({ length: 510 }, (_, i) => ({ path: at(`f${i}`), how: "made" as const })), 1)]) })
    assert.equal(p.whoChanged!.length, 500)
    assert.equal(p.bySessionTotal, 510)
  })
})
