/** The copy-before store (STORAGE §2.8): quick, whole, small enough, never a closed file, and gone when it is time. */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { openServerStorage, realDisk, systemClock as storageClock, type ServerStorage } from "../../../storage/src/index.ts"
import { ChangeStore } from "../../src/changes/store.ts"
import { BEFORE } from "../../src/values.ts"
import { Judge } from "../../src/judge.ts"
import { realFs, systemTimer } from "../../src/ports.ts"
import { TestClock } from "../helpers/world.ts"
import { bench, type Bench } from "./kit.ts"

const DAY = 24 * 60 * 60_000

describe("the files as they were before", { timeout: 120_000 }, () => {
  let b: Bench
  let storage: ServerStorage
  let clock: TestClock
  let listed: Set<string>
  let problems: string[]
  let between: ((real: string) => Promise<void> | void) | undefined
  let proj: string
  let touched: string[]
  const S = "6b1f0e2a-orchard"
  const open = (o: { session?: number; waitMs?: number } = {}): ChangeStore =>
    new ChangeStore({
      folder: storage.folder, clock, timer: systemTimer,
      judge: new Judge({ home: b.home, settings: () => b.judge.settings, workedIn: () => [], privatePlaces: b.judge.privatePlaces, between: (r) => between?.(r), fs: { ...realFs, lstat: (p) => (touched.push(p), realFs.lstat(p)) } }),
      head: async (real) => (real === proj ? "a".repeat(40) : null), listed: (id) => listed.has(id), report: (p) => problems.push(p), ...(o.session ? { sessionMax: o.session } : {}), ...(o.waitMs ? { waitMs: o.waitMs } : {}),
    })
  const at = (p: string): string => path.join(proj, p)
  const dir = (id = S): string => path.join(b.root, "state", "changes", id)
  const index = (id = S): any => JSON.parse(fs.readFileSync(path.join(dir(id), "index.json"), "utf8"))
  const edit = (p: string, o: object = {}) => ({ sessionId: S, folder: proj, tool: "Edit", input: { file_path: p }, ...o })

  beforeEach(async () => {
    b = await bench()
    proj = path.join(b.code, "orchard")
    fs.mkdirSync(proj)
    const o = await openServerStorage({ root: path.join(b.root, "state"), disk: realDisk, clock: storageClock, notify: () => {}, settings: { projectsFolder: b.code, phoneWayIn: true } })
    assert.ok(o.ok)
    storage = o.storage
    clock = new TestClock()
    listed = new Set([S])
    problems = []
    between = undefined
    touched = []
  })
  afterEach(async () => {
    await storage.idle()
    await b.done()
  })

  test("the agent may write only when the file as it was is safe on the disk: to the byte, for the owner alone (0600 in 0700), as the contract describes it", async () => {
    const s = open()
    const was = Buffer.from([0, 255, 10, 65])
    fs.writeFileSync(at("a.bin"), was)
    await s.beforeEdit(edit(at("a.bin"), { callId: "t1" }))
    assert.deepEqual(index(), { format: 1, sessionId: S, startHeads: [], files: [{ folder: proj, path: "a.bin", blob: 1, size: 4, closed: false, firstAt: clock.t }], bytes: 4 })
    assert.deepEqual(fs.readFileSync(path.join(dir(), "1")), was)
    assert.equal(fs.statSync(dir()).mode & 0o777, 0o700)
    for (const f of ["index.json", "1"]) assert.equal(fs.statSync(path.join(dir(), f)).mode & 0o777, 0o600)
  })

  test("only the first time counts, after a restart too; calls at once for one file share one copy", async () => {
    let s = open()
    fs.writeFileSync(at("a"), "first")
    await Promise.all([s.beforeEdit(edit(at("a"))), s.beforeEdit(edit(at("a"))), s.beforeEdit(edit("a", { tool: "Write" }))])
    fs.writeFileSync(at("a"), "second")
    await s.beforeEdit(edit(at("a")))
    s = open()
    await s.beforeEdit(edit(at("a")))
    assert.equal(index().files.length, 1)
    assert.equal(fs.readFileSync(path.join(dir(), "1"), "utf8"), "first")
    const { kept } = await s.of(S)
    assert.deepEqual(kept, [{ real: at("a"), state: "copy", file: path.join(dir(), "1"), size: 5, at: clock.t }])
  })

  test("not there before, empty, a notebook, and a folder that is still to be made are each told apart", async () => {
    const s = open()
    fs.writeFileSync(at("empty"), "")
    fs.writeFileSync(at("n.ipynb"), "{}")
    await s.beforeEdit(edit(at("empty")))
    await s.beforeEdit(edit(at("deep/er/new"), { tool: "Write" }))
    await s.beforeEdit({ sessionId: S, tool: "NotebookEdit", input: { notebook_path: at("n.ipynb") } })
    assert.deepEqual((await s.of(S)).kept.map((k) => [path.relative(proj, k.real), k.state, k.size]), [["empty", "copy", 0], ["deep/er/new", "absent", 0], ["n.ipynb", "copy", 2]])
    assert.deepEqual((await open().of(S)).kept.map((k) => k.state), ["copy", "absent", "copy"], "and read back so")
  })

  test("CS-42, NS-4: a closed file is noted, never copied: by its name, by its place, and through a link", async () => {
    const s = open()
    fs.mkdirSync(path.join(b.home, ".ssh"))
    fs.writeFileSync(path.join(b.home, ".ssh/id_ed25519"), "PRIVATE-WORDS")
    fs.writeFileSync(at(".env"), "SECRET-WORDS")
    fs.symlinkSync(path.join(b.home, ".ssh/id_ed25519"), at("key"))
    for (const f of [at(".env"), at("key"), "/etc/hosts", path.join(b.root, "state/settings.json")]) await s.beforeEdit(edit(f))
    assert.deepEqual(index().files.map((f: any) => [f.closed, f.blob, f.size]), [[true, undefined, 0], [true, undefined, 0], [true, undefined, 0], [true, undefined, 0]])
    assert.deepEqual(fs.readdirSync(dir()), ["index.json"])
    assert.deepEqual((await s.of(S)).kept, [])
    assert.deepEqual(touched.filter((p) => p.includes(".ssh") || p.endsWith("/.env")), [path.join(b.home, ".ssh"), path.join(b.home, ".ssh/id_ed25519")], "what is closed by its name isn't even asked for; a link's end is, to know it")
  })

  test("one file under two names at once has one copy", async () => {
    const s = open()
    fs.writeFileSync(at("real"), "r")
    fs.symlinkSync("real", at("ln"))
    await Promise.all([s.beforeEdit(edit(at("ln"))), s.beforeEdit(edit(at("real")))])
    assert.equal(index().files.length, 1)
    assert.equal(index().bytes, 1)
  })

  test("a link inside the project leads to the file that is really written", async () => {
    const s = open()
    fs.writeFileSync(at("real"), "r")
    fs.symlinkSync("real", at("ln"))
    await s.beforeEdit(edit(at("ln")))
    assert.deepEqual((await s.of(S)).kept.map((k) => k.real), [at("real")])
  })

  test("a file swapped for a link to a secret while it is being opened isn't read (CS-41)", async () => {
    fs.writeFileSync(at("a"), "a")
    fs.writeFileSync(path.join(b.home, "secret"), "SECRET-WORDS")
    between = () => {
      fs.rmSync(at("a"))
      fs.symlinkSync(path.join(b.home, "secret"), at("a"))
    }
    const s = open()
    await s.beforeEdit(edit(at("a")))
    assert.deepEqual(fs.readdirSync(dir()), ["index.json"])
    assert.equal((await s.of(S)).kept[0]!.state, "not_copied")
  })

  test("2 MB a file and 200 MB a session: more isn't copied, and is said to be so", async () => {
    assert.deepEqual([BEFORE.fileBytes, BEFORE.sessionBytes], [2 * 1024 * 1024, 200 * 1024 * 1024])
    const s = open({ session: 2 * 1024 * 1024 + 10 })
    fs.writeFileSync(at("just"), Buffer.alloc(2 * 1024 * 1024))
    fs.writeFileSync(at("over"), Buffer.alloc(3 * 1024 * 1024))
    for (const f of ["x1", "x2"]) fs.writeFileSync(at(f), "12345678")
    await s.beforeEdit(edit(at("over")))
    await s.beforeEdit(edit(at("just")))
    await Promise.all([s.beforeEdit(edit(at("x1"))), s.beforeEdit(edit(at("x2")))])
    assert.deepEqual((await s.of(S)).kept.map((k) => k.state), ["not_copied", "copy", "copy", "not_copied"])
    assert.equal(index().bytes, 2 * 1024 * 1024 + 8)
    assert.equal(index().files[0].size, 3 * 1024 * 1024)
    assert.ok(index().files.filter((f: any) => f.blob === undefined).every((f: any) => f.size > 0), "a file that can't be had now is another thing than one that never was")
  })

  test("it never holds the agent up: a disk that hangs is given 300 ms, and what is read later isn't taken for the time before", async () => {
    let go = (): void => {}
    between = () => new Promise<void>((r) => (go = r))
    fs.writeFileSync(at("a"), "before")
    const s = open()
    const t = Date.now()
    await s.beforeEdit(edit(at("a")))
    const took = Date.now() - t
    assert.ok(took >= 280 && took < 600, `${took} ms`)
    fs.writeFileSync(at("a"), "after!")
    go()
    await s.idle()
    assert.deepEqual((await s.of(S)).kept.map((k) => k.state), ["not_copied"])
    assert.ok(!fs.existsSync(path.join(dir(), "1")))
  })

  test("nothing it is given makes it fail, or write anywhere else", async () => {
    const s = open()
    const bad: any[] = [
      edit(at("a"), { sessionId: "../../x" }), edit(at("a"), { sessionId: "" }), edit(at("a"), { sessionId: ".." }), edit("", {}), edit("a\0b"), edit(at("a"), { input: null }), edit(at("a"), { input: { file_path: 7 } }),
      edit(at("a"), { tool: "Read" }), edit(at("a"), { tool: "Bash" }), { ...edit("rel"), folder: undefined }, edit(proj), null, {},
    ]
    for (const c of bad) await s.beforeEdit(c)
    assert.ok(!fs.existsSync(path.join(b.root, "state", "changes")) || fs.readdirSync(path.join(b.root, "state", "changes")).every((n) => n === S))
    assert.deepEqual((await s.of(S)).kept, [])
    assert.deepEqual((await s.of("../../x")).kept, [])
    fs.writeFileSync(path.join(b.root, "state", "changes-x"), "")
    fs.rmSync(path.join(b.root, "state", "changes"), { recursive: true, force: true })
    fs.symlinkSync(b.home, path.join(b.root, "state", "changes"))
    fs.writeFileSync(at("a"), "x")
    await s.beforeEdit(edit(at("a")))
    await s.idle()
    assert.ok(problems.length > 0, "said in the log")
    assert.ok(!fs.existsSync(path.join(b.home, S)), "a link in place of the store isn't followed")
  })

  test("a call that was refused leaves no copy, unless another call for the file ran", async () => {
    const s = open()
    for (const f of ["a", "b"]) fs.writeFileSync(at(f), f)
    await s.beforeEdit(edit(at("a"), { callId: "1" }))
    await s.beforeEdit(edit(at("b"), { callId: "2" }))
    await s.beforeEdit(edit(at("b"), { callId: "3" }))
    await s.notEdited({ sessionId: S, callId: "1" })
    await s.notEdited({ sessionId: S, callId: "2" })
    await s.notEdited({ sessionId: S, callId: "nobody" })
    await s.notEdited({ sessionId: "other", callId: "1" })
    assert.deepEqual((await s.of(S)).kept.map((k) => path.basename(k.real)), ["b"])
    assert.deepEqual(fs.readdirSync(dir()).sort(), ["2", "index.json"])
    assert.equal(index().bytes, 1)
    fs.writeFileSync(at("a"), "a later")
    await s.beforeEdit(edit(at("a"), { callId: "4" }))
    assert.equal(fs.readFileSync(path.join(dir(), "3"), "utf8"), "a later")
  })

  test("where HEAD was when the session began is kept once for a folder; none outside a repository or a closed folder", async () => {
    const s = open()
    await s.sessionBegan(S, proj)
    await s.sessionBegan(S, proj)
    await s.sessionBegan(S, b.code)
    await s.sessionBegan(S, "/etc")
    await s.sessionBegan(S, "not/absolute")
    assert.deepEqual(index().startHeads, [{ folder: proj, head: "a".repeat(40) }])
    assert.deepEqual([...(await open().of(S)).heads], [[proj, "a".repeat(40)]])
  })

  for (const [what, text] of [["not JSON", "{oops"], ["another shape", '{"format":1,"files":3}'], ["another session's", '{"format":1,"sessionId":"x","startHeads":[],"files":[],"bytes":0}'], ["a blob's name that leads out", null]] as const) {
    test(`a damaged index (${what}): that session's store goes, the others stay, and it begins anew`, async () => {
      fs.writeFileSync(at("a"), "a")
      const first = open()
      await first.beforeEdit(edit(at("a")))
      await first.beforeEdit(edit(at("a"), { sessionId: "other" }))
      const f = path.join(dir(), "index.json")
      fs.writeFileSync(f, text ?? JSON.stringify({ ...index(), files: [{ ...index().files[0], blob: "../../settings.json" }] }))
      const s = open()
      assert.deepEqual((await s.of(S)).kept, [])
      assert.ok(!fs.existsSync(dir()))
      assert.equal((await s.of("other")).kept.length, 1)
      await s.beforeEdit(edit(at("a")))
      assert.equal(index().files.length, 1)
      assert.ok(problems.includes("changes_store_damaged"))
    })
  }

  test("a newer server's index is left as it is: nothing read, nothing written", async () => {
    fs.mkdirSync(dir(), { recursive: true })
    const text = '{"format":2,"later":true}'
    fs.writeFileSync(path.join(dir(), "index.json"), text)
    fs.writeFileSync(at("a"), "a")
    const s = open()
    await s.beforeEdit(edit(at("a")))
    assert.deepEqual((await s.of(S)).kept, [])
    assert.equal(fs.readFileSync(path.join(dir(), "index.json"), "utf8"), text)
    assert.deepEqual(fs.readdirSync(dir()), ["index.json"])
  })

  test("kept while the session is in the list and 7 days after, by the disk, so a restart changes nothing", async () => {
    clock.t = Date.now()
    fs.writeFileSync(at("a"), "a")
    const age = (id: string, days: number): void => fs.utimesSync(path.join(dir(id), "index.json"), new Date(clock.t - days * DAY), new Date(clock.t - days * DAY))
    const first = open()
    for (const id of [S, "went", "just"]) await first.beforeEdit(edit(at("a"), { sessionId: id }))
    await first.idle()
    const s = open()
    age(S, 30)
    age("went", 9)
    age("just", 6)
    // Nobody is in the list yet, as just after a start: the first sweep only notes it.
    listed.clear()
    await s.sweep()
    assert.deepEqual(fs.readdirSync(path.dirname(dir())).sort(), [S, "just", "went"].sort())
    listed.add(S)
    clock.advance(60 * 60_000)
    await s.sweep()
    assert.deepEqual(fs.readdirSync(path.dirname(dir())).sort(), [S, "just"].sort())
    assert.ok(Math.abs(fs.statSync(path.join(dir(), "index.json")).mtimeMs - Date.now()) < 60_000, "seen in the list just now")
    assert.equal((await s.of(S)).kept.length, 1)
  })
})
