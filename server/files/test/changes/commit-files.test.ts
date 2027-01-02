/** The files of a commit by name, `CommitItem.paths`, each of which can then be opened with `changes.diff`. */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { ChangePlace, CommitItem } from "../../../codec/src/index.ts"
import { commit as commitInCopy, desk, type Desk } from "../work/kit.ts"
import { makeWorld, sample, type World } from "../helpers/world.ts"
import { bench, listen, type Bench } from "./kit.ts"
import { Kit } from "../../src/changes/look.ts"
import { REPO, WORK } from "../../src/values.ts"
import { GitMaker, type Files } from "./git-maker.ts"

const LINK = 0o120000
const many = (n: number, name: (i: number) => string, data = "x\n"): Files => Object.fromEntries(Array.from({ length: n }, (_, i) => [name(i), data]))
/** `10a`, `10b`…: of one length, so by the alphabet they stand as they were made. */
const no = (i: number): string => (36 ** 3 + i).toString(36)

describe("the files of a commit", { timeout: 120_000 }, () => {
  let b: Bench
  let g: GitMaker
  beforeEach(async () => {
    b = await bench()
    g = GitMaker.init(path.join(b.code, "orchard"))
  })
  afterEach(() => b.done())
  const newest = (p: ChangePlace): CommitItem => p.commits![0]!
  const shownAs = (p: string, commit: string, folder = g.root): string => {
    const d = b.diff(folder, p, { kind: "commit", commit })
    return d.r === "view" ? `${d.view.kind}${"how" in d.view ? ` ${d.view.how}` : ""}` : d.r
  }

  test("N-1.3: made, changed, removed, moved (by where it is now), a picture, a submodule: each is named once and opens", () => {
    const tides = "high at six\nlow at noon\nhigh at seven\nlow at one\n"
    g.begin({ "harbour.csv": "north,3\n", "old/ferry.txt": "stopped\n", "notes/tide.md": tides, quay: "stone\n" })
    const chart = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(40, 1)])
    const id = g.commit({ "harbour.csv": "north,4\n", "almanac/tides.md": tides, "buoy.rs": "fn ring() {}\n", "chart.png": chart, "sluice-kit": { mode: 0o160000, id: "ab".repeat(20) }, quay: "stone\n" }, "All of it")
    const want = {
      "almanac/tides.md": "text moved", "buoy.rs": "text made", "chart.png": "picture", "harbour.csv": "text changed", "old/ferry.txt": "text removed", "sluice-kit": "text made",
    }
    const c = newest(b.look(g.root))
    assert.deepEqual([...c.paths!].sort(), Object.keys(want))
    assert.equal(c.files, 6)
    assert.deepEqual(Object.fromEntries([...c.paths!].sort().map((p) => [p, shownAs(p, id)])), want)
  })

  test("N-1.3: a commit that changed nothing names none, and says so: a list that is missing would mean that nobody looked", () => {
    const files = { "a.txt": "a\n" }
    g.begin(files)
    g.commit(files, "Nothing")
    const c = newest(b.look(g.root))
    assert.deepEqual([c.files, c.paths], [0, []])
  })

  test("NS-4: a closed file is counted and not named, in whatever case, and nor is a link that leads to a closed place", () => {
    fs.mkdirSync(path.join(b.home, ".ssh"))
    fs.writeFileSync(path.join(b.home, ".ssh/id_rsa"), "PRIVATE-WORDS\n")
    g.begin({ "a.txt": "a\n", "old.pem": "OLD-WORDS\n" })
    g.commit({ "a.txt": "b\n", ".ENV": "K=WORDS\n", ".envrc": "WORDS\n", "conf/.aws/x": "WORDS\n", k: { mode: LINK, data: path.join(b.home, ".ssh/id_rsa") }, ".env.example": "K=\n" }, "Closed")
    const h = listen(() => b.look(g.root))
    const c = newest(h.value)
    assert.deepEqual([c.files, c.paths], [7, [".env.example", "a.txt"]])
    assert.ok(!h.opened.some((p) => p.includes(".ssh")))
  })

  test("NS-4: an ordinary file in the commit that is closed now isn't named: beside a list that says it is closed, the writer would refuse the whole answer", () => {
    fs.mkdirSync(path.join(b.home, ".ssh"))
    fs.writeFileSync(path.join(b.home, ".ssh/id_rsa"), "PRIVATE-WORDS\n")
    g.begin({ "a.txt": "a\n", "src/key": "once a file\n" })
    fs.rmSync(path.join(g.root, "src/key"))
    fs.symlinkSync(path.join(b.home, ".ssh/id_rsa"), path.join(g.root, "src/key"))
    const p = b.look(g.root)
    assert.deepEqual(p.uncommitted!.map((f) => [f.path, f.closed]), [["src/key", true]])
    assert.deepEqual([newest(p).files, newest(p).paths], [2, ["a.txt"]])
  })

  test("NS-4: nor is one that only the session's own list says is closed: what isn't committed doesn't have it", () => {
    fs.mkdirSync(path.join(b.home, ".ssh"))
    const to = path.join(b.home, ".ssh/id_rsa")
    fs.writeFileSync(to, "PRIVATE-WORDS\n")
    g.begin({ "a.txt": "a\n", "src/key": "once a file\n" })
    g.begin({ "a.txt": "a\n", "src/key": { mode: LINK, data: to } }, "A link now")
    const session = { workedOn: [{ path: path.join(g.root, "src/key"), origin: path.join(g.root, "src/key"), wasMade: false, maybe: false, how: "changed" as const }], windows: [], kept: [] }
    const p = b.look(g.root, { session })
    assert.deepEqual([p.whoChanged!.map((f) => [f.path, f.closed]), p.uncommitted], [[["src/key", true]], []])
    assert.deepEqual(p.commits!.map((c) => c.paths), [[], ["a.txt"]])
  })

  test("NS-4: where a link leads is asked anew at each look, also of a commit that is remembered", () => {
    const to = path.join(b.code, "elsewhere")
    fs.writeFileSync(to, "open\n")
    g.begin({ "a.txt": "a\n", k: { mode: LINK, data: to } })
    const kit = new Kit()
    assert.deepEqual(newest(b.look(g.root, { kit })).paths, ["a.txt", "k"])
    fs.mkdirSync(path.join(b.home, ".ssh"))
    fs.writeFileSync(path.join(b.home, ".ssh/id_rsa"), "PRIVATE-WORDS\n")
    fs.rmSync(to)
    fs.symlinkSync(path.join(b.home, ".ssh/id_rsa"), to)
    // Nothing in the repository changed, and the link's own words didn't either.
    const p = b.look(g.root, { kit })
    assert.deepEqual([newest(p).files, newest(p).paths], [2, ["a.txt"]])
  })

  test("N-1.3: at most 100 names, the number of all beside them; each of them opens", () => {
    g.begin(many(130, (i) => `slip-${no(i)}`))
    const c = newest(b.look(g.root))
    assert.deepEqual([c.files, c.paths!.length, c.paths![0], c.paths![99]], [130, 100, `slip-${no(0)}`, `slip-${no(99)}`])
    assert.equal(shownAs(c.paths![99]!, c.id), "text made")
  })

  test("N-1.3: a commit of more files than are compared: those it names open all the same, and one past them is said not to be known", () => {
    g.begin({ first: "1\n" })
    const id = g.commit(many(20_050, (i) => `box-${no(i % 100)}/slip-${no(i)}`, ""), "Enormous")
    const c = newest(b.look(g.root, { ms: 60_000 }))
    assert.deepEqual([c.files, c.paths!.length], [20_051, 100])
    assert.equal(shownAs(c.paths![0]!, id), "text made")
    assert.deepEqual(b.diff(g.root, `box-${no(99)}/slip-${no(20_049)}`, { kind: "commit", commit: id }), { r: "cant", why: "too_many_files" })
  })

  test("N-1.3: seen from a folder further down: its own files, named from there; the others are only counted", () => {
    g.begin({ "top.txt": "1\n", "web/a.ts": "1\n", "web/ui/b.ts": "1\n", "webby/c.ts": "1\n" })
    const web = path.join(g.root, "web")
    const c = newest(b.look(web))
    assert.deepEqual([c.files, c.paths], [4, ["a.ts", "ui/b.ts"]])
    for (const p of c.paths!) assert.equal(shownAs(p, c.id, web), "text made")
  })

  test("NS-5: hidden characters in a name are made visible, two names never read the same, also where one holds such a sign itself, and it opens by what was shown", () => {
    g.begin({ "safe\u202etxt.exe": "x\n", "two\nlines": "1\n", "two⟨U+000A⟩lines": "2\n" })
    const c = newest(b.look(g.root))
    assert.deepEqual([c.files, [...c.paths!].sort()], [3, ["safe⟨U+202E⟩txt.exe", "two⟨U+000A⟩lines", "two⟨U+27E8⟩U+000A⟩lines"]])
    for (const p of c.paths!) assert.equal(shownAs(p, c.id), "text made")
  })

  test("NS-3: names without end don't fill the answer: those of the commits listed first come first, the others are counted, and none is cut", () => {
    const deep = (i: number, k: number): string => `${`${k}-${"n".repeat(240)}/`.repeat(8)}slip-${no(i)}`
    g.begin({ a: "a\n" })
    for (let k = 0; k < 12; k++) g.commit(many(100, (i) => deep(i, k)), `Long ${k}`)
    g.commit({ [`${"x".repeat(250)}/`.repeat(17) + "f"]: "too long a name for the message\n" }, "Longest")
    const p = b.look(g.root, { ms: 60_000 })
    const names = p.commits!.map((c) => c.paths!)
    assert.ok(Buffer.byteLength(JSON.stringify(names)) <= REPO.namesBytes + 1000)
    assert.equal(names[1]!.length, 100)
    assert.equal(names.at(-1)!.length, 0, "the oldest has none left")
    assert.ok(names.flat().every((n) => n.length <= 4096))
    assert.equal(p.commits!.length, 14)
    assert.ok(p.commits!.slice(1, 13).every((c) => c.files >= 100), "all of them counted")
  })
})

describe("the files of a commit, sent", { timeout: 120_000 }, () => {
  let w: World
  afterEach(() => w.close())

  test("N-1.3: the shape of `changes.follow.answer~commits-with-files`, through the way in; a name from it opens, and a later commit comes with its files", async () => {
    w = await makeWorld()
    const c = await w.live()
    const g = GitMaker.init(path.join(w.projects, "orchard"))
    g.begin({ "a.txt": "1\n", "src/key": "once a file\n" })
    fs.mkdirSync(path.join(w.home, ".ssh"), { recursive: true })
    fs.writeFileSync(path.join(w.home, ".ssh/id_rsa"), "PRIVATE-WORDS\n")
    fs.rmSync(path.join(g.root, "src/key"))
    fs.symlinkSync(path.join(w.home, ".ssh/id_rsa"), path.join(g.root, "src/key"))
    const target = { kind: "folder", folder: g.root }
    const a = await c.ask("changes.follow", { target })
    assert.ok(a.ok, JSON.stringify(a.refused))
    const [item] = a.ok.places[0].commits
    assert.deepEqual(Object.keys(item).sort(), Object.keys(sample("changes.follow.answer~commits-with-files").ok.places[0].commits[0]).sort())
    assert.deepEqual([item.files, item.paths], [2, ["a.txt"]])
    const d = await c.ask("changes.diff", { target, folder: g.root, path: item.paths[0], side: { kind: "commit", commit: item.id } })
    assert.deepEqual([d.ok.kind, d.ok.how, d.ok.added], ["text", "made", 1])
    g.commit({ "a.txt": "1\n", "src/key": "once a file\n", "b.txt": "2\n" }, "More")
    for (let i = 0; i < 600 && !c.frames.some((f) => f.type === "changes_changed" && f.view.places[0].commits.length === 2); i++) await new Promise((r) => setTimeout(r, 20))
    const e = c.frames.findLast((f) => f.type === "changes_changed")!
    assert.deepEqual(e.view.places[0].commits.map((x: CommitItem) => x.paths), [["b.txt"], ["a.txt"]])
  })
})

describe("the files of a commit made in a copy", { timeout: 120_000 }, () => {
  let d: Desk
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  test("T-1.4, NS-4: the commits of a session on a copy name their files too, each opens there, and closed ones aren't named", () => {
    d.begin({ "a.txt": "a\n", ".env": "K=1\n" })
    const c1 = commitInCopy(d.copy, { "a.txt": "b\n", ".env": "K=2\n", "src/key": "once a file\n" }, "First")
    fs.rmSync(path.join(d.at.copy, "src/key"))
    fs.symlinkSync("/etc/passwd", path.join(d.at.copy, "src/key"))
    const r = d.read()
    assert.deepEqual(r.commits.map((c) => [c.id, c.files, c.paths]), [[c1, 3, ["a.txt"]]])
    const v = d.diff("a.txt", r.digest, c1)
    assert.ok(v.r === "view" && v.view.kind === "text" && v.view.added === 1, JSON.stringify(v))
  })

  test("T-1.4: a commit in a copy of more files than are compared, taken back since: those it names open there too", () => {
    d.begin({ "a.txt": "a\n" })
    const id = d.copy.commit({ "a.txt": "a\n", ...many(20_050, (i) => `box-${no(i % 100)}/slip-${no(i)}`, "") }, "Enormous")
    d.copy.commit({ "a.txt": "a\n" }, "Taken back")
    const r = d.read()
    assert.deepEqual([r.incomplete, r.commits[0]!.files, r.commits[0]!.paths!.length], [undefined, 20_050, 100])
    const v = d.diff(r.commits[0]!.paths![0]!, r.digest, id)
    assert.ok(v.r === "view" && v.view.kind === "text", JSON.stringify(v))
    assert.deepEqual(d.diff(`box-${no(99)}/slip-${no(20_049)}`, r.digest, id), { r: "cant", why: "too_many_files" })
  })
  test("more files than are even named: nothing can be brought, not as a branch either, and that is said", () => {
    d.begin({ "a.txt": "a\n" })
    d.copy.commit({ "a.txt": "a\n", ...many(REPO.commitFiles + WORK.files + 50, (i) => `box-${no(i % 100)}/slip-${no(i)}`, "") }, "Enormous")
    const all = d.read()
    assert.match(all.incomplete!.says, / Nothing can be brought from here\.$/)
    assert.equal(d.bring({ kind: "branch", name: "nebrio/x" }, { seen: all }).r, "incomplete")
  })
})
