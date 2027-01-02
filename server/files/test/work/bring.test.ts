/** Laying the work on the real folder: whole or not at all (TS-12), exactly what was seen (TS-10), never outside (TS-9). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { footprint, listen } from "../changes/kit.ts"
import { newContext } from "../../../../contract/ts/read.ts"
import type { BringingFile } from "../../../../contract/ts/storage.ts"
import { bringingShape } from "../../../storage/src/shapes.ts"
import { fromText, toText } from "../../src/changes/disk.ts"
import { bring, type Hook } from "../../src/work/bring.ts"
import { WorkKit } from "../../src/work/reader.ts"
import { commit, desk, killed, onTop, tree, type Desk } from "./kit.ts"
import { sha256 } from "../helpers/world.ts"

const killedAt = (d: Desk, way: "bring" | "undo", step: string, n: number): boolean => {
  const seen = way === "bring" ? d.read() : undefined
  return killed({ way, step, n, keep: d.keep, judge: d.b.judge, at: d.at, ...(seen ? { digest: seen.digest, mark: seen.real.mark } : {}) })
}

describe("bringing on top", { timeout: 120_000 }, () => {
  let d: Desk
  const inCopy = (p: string): string => path.join(d.at.copy, p)
  const inReal = (p: string): string => path.join(d.real.root, p)
  const kept = (): string[] => fs.readdirSync(d.keep).filter((n) => n !== "orchard")
  beforeEach(async () => void (d = await desk()))
  afterEach(() => d.done())

  /** `bringing.json` as it lies there, held to the contract's shape and to its fields alone. */
  const list = (): BringingFile => {
    const ctx = newContext()
    const j = bringingShape(JSON.parse(fs.readFileSync(path.join(d.keep, "bringing.json"), "utf8")), "$", ctx) as BringingFile
    assert.deepEqual(ctx.extras, [])
    return j
  }

  const FIVE = { "apples.txt": "ten\n", "beans.txt": "in flowe#!/bin/sh\necho up\n", "gravel.txt": "two loads\n", "crate/straw.txt": "dry\n", "pump.sh": { mode: 0o100755, data: "#!/bin/sh\necho up\n" }, "label": { mode: 0o120000, data: "apples.txt" }, "shed.txt": "locked\n" }
  /** A commit and more: changed, made (deep), taken away with its folder, rights, a link. */
  const work = (): void => {
    d.begin(FIVE)
    commit(d.copy, { ...FIVE, "apples.txt": "nine left\n" })
    fs.writeFileSync(inCopy("beans.txt"), "picked\n")
    fs.chmodSync(inCopy("beans.txt"), 0o755)
    fs.rmSync(inCopy("gravel.txt"))
    fs.rmSync(inCopy("crate"), { recursive: true })
    fs.mkdirSync(inCopy("nursery/row"), { recursive: true })
    fs.writeFileSync(inCopy("nursery/row/pear.txt"), "Conference\n")
    fs.rmSync(inCopy("label"))
    fs.symlinkSync("beans.txt", inCopy("label"))
  }
  const AFTER = { "apples.txt": "644 nine left\n", "beans.txt": "755 picked\n", "nursery/row/pear.txt": "644 Conference\n", label: "-> beans.txt", "pump.sh": "755 #!/bin/sh\necho up\n", "shed.txt": "644 locked\n" }

  test("T-1.4: afterwards the folder has the copy's files, uncommitted, for the person to commit; an empty folder is gone, and so is every helper file", () => {
    work()
    const git = footprint(d.real.git)
    const h = listen(() => d.bring(onTop()))
    assert.deepEqual(h.value, { r: "brought", how: "on_top", files: 6, commits: 1, notBrought: [], notBroughtTotal: 0 })
    assert.deepEqual(tree(d.real.root), AFTER)
    assert.equal(fs.existsSync(inReal("crate")), false)
    assert.deepEqual(footprint(d.real.git), git, "NS-28: its .git is untouched")
    assert.deepEqual([kept(), h.started], [[], []])
    // Asked for again, it is no longer the folder that was seen.
    assert.equal(d.read().real.state, "same_files")
  })

  test("T-1.4: moved on in other files is no reason against it; the person's own files stay as they are", () => {
    work()
    commit(d.real, { ...FIVE, "shed.txt": "mine\n" }, "Mine")
    fs.writeFileSync(inReal("loose.txt"), "mine too\n")
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), { ...AFTER, "shed.txt": "644 mine\n", "loose.txt": "644 mine too\n" })
  })

  test("TS-10: what changed since the person looked is refused, and nothing is written", () => {
    work()
    const seen = d.read()
    const before = tree(d.real.root)
    fs.writeFileSync(inCopy("beans.txt"), "b3\n")
    assert.deepEqual(d.bring(onTop(), { seen }), { r: "stale" })
    fs.writeFileSync(inCopy("beans.txt"), "picked\n")
    fs.writeFileSync(inReal("apples.txt"), "mine\n")
    const c = d.bring(onTop(), { seen })
    assert.ok(c.r === "folder_changed" && c.real.state === "same_files")
    assert.deepEqual(c.real.sameFiles, ["apples.txt"])
    // Even named as it is now: with changes in the same files nothing is laid on top.
    assert.equal(d.bring(onTop()).r, "folder_changed")
    fs.writeFileSync(inReal("apples.txt"), "ten\n")
    commit(d.real, FIVE, "Same files, one commit more")
    const m = d.bring(onTop(), { seen })
    assert.ok(m.r === "folder_changed" && m.real.state === "moved_on")
    assert.deepEqual(tree(d.real.root), before)
    assert.deepEqual(kept(), [])
  })

  test("TS-10: a byte changed in the copy, or in the folder, in the middle of it: stopped, and put back", () => {
    work()
    const was = tree(d.real.root)
    const copyChanges: Hook = { at: (s) => s === "listed" && fs.writeFileSync(inCopy("beans.txt"), "b9\n") }
    assert.deepEqual(d.bring(onTop(), { hook: copyChanges }), { r: "stale" })
    assert.deepEqual(tree(d.real.root), was)
    fs.writeFileSync(inCopy("beans.txt"), "picked\n")
    fs.chmodSync(inCopy("beans.txt"), 0o755)
    // The person saves a file right before its turn comes: theirs stays, and the rest is as it was.
    const mine: Hook = { at: (s, n) => s === "placing" && n === 3 && fs.writeFileSync(inReal("beans.txt"), "saved now\n") }
    const r = d.bring(onTop(), { hook: mine })
    assert.equal(r.r, "folder_changed", JSON.stringify(r))
    assert.deepEqual(tree(d.real.root), { ...was, "beans.txt": "644 saved now\n" })
    assert.deepEqual(kept(), [])
  })

  test("TS-10: a commit or another branch in the moment before the first file changes: stopped", () => {
    work()
    const was = tree(d.real.root)
    const r = d.bring(onTop(), { hook: { at: (s) => s === "kept" && void d.real.commit(FIVE, "Just now") } })
    assert.equal(r.r, "folder_changed")
    assert.deepEqual(tree(d.real.root), was)
  })

  test("TS-11: what is left out stays out and is named, the one it moved from too; closed files never come", () => {
    d.begin({ "apples.txt": "ten\n", "old.txt": "a long enough file to be told again\n".repeat(5), ".env": "K=1\n" })
    fs.writeFileSync(inCopy("apples.txt"), "2\n")
    fs.renameSync(inCopy("old.txt"), inCopy("moved.txt"))
    fs.writeFileSync(inCopy(".env"), "K=2\n")
    fs.symlinkSync(path.join(d.b.home, ".ssh"), inCopy("photos"))
    assert.deepEqual(d.bring(onTop("moved.txt")), { r: "brought", how: "on_top", files: 1, commits: 0, notBrought: ["moved.txt", ".env", "photos"], notBroughtTotal: 3 })
    assert.deepEqual(Object.keys(tree(d.real.root)), [".env", "apples.txt", "old.txt"])
    assert.equal(fs.readFileSync(inReal(".env"), "utf8"), "K=1\n")
    assert.deepEqual(d.bring(onTop("nobody")).r, "folder_changed", "apples.txt is there already")
  })

  test("everything left out is nothing to bring; a name that isn't in the work is refused; so is half of what belongs together", () => {
    d.begin({ "x/apples.txt": "ten\n", "x/beans.txt": "in flowe#!/bin/sh\necho up\n" })
    fs.rmSync(inCopy("x"), { recursive: true })
    fs.writeFileSync(inCopy("x"), "a file now\n")
    assert.deepEqual(d.bring(onTop("nobody")), { r: "cant_leave_out", path: "nobody" })
    assert.deepEqual(d.bring(onTop("x/apples.txt")), { r: "cant_leave_out", path: "x" })
    assert.deepEqual(d.bring(onTop("x", "x/apples.txt", "x/beans.txt")), { r: "nothing", notBrought: ["x", "x/apples.txt", "x/beans.txt"] })
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), { x: "644 a file now\n" })
  })

  test("a file that became a folder, too", () => {
    d.begin({ x: "a file\n", y: "y\n" })
    fs.rmSync(inCopy("x"))
    fs.mkdirSync(inCopy("x"))
    fs.writeFileSync(inCopy("x/in.txt"), "in\n")
    for (const n of [0, 1]) {
      assert.ok(killedAt(d, "bring", "placed", n))
      assert.equal(d.undo().r, "undone")
      assert.deepEqual(tree(d.real.root), { x: "644 a file\n", y: "644 y\n" })
    }
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), { "x/in.txt": "644 in\n", y: "644 y\n" })
  })

  test("TS-9: set-user bits never come; the replaced file's own rights go on", () => {
    d.begin({ "apples.txt": "ten\n", "beans.txt": "in flowe#!/bin/sh\necho up\n" })
    fs.chmodSync(inReal("beans.txt"), 0o600)
    fs.writeFileSync(inCopy("tool"), "x\n")
    fs.chmodSync(inCopy("tool"), 0o6755)
    fs.writeFileSync(inCopy("beans.txt"), "picked\n")
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), { "apples.txt": "644 ten\n", "beans.txt": "600 picked\n", tool: "755 x\n" })
  })

  // ---- never outside ----

  const secretPlace = (): string => {
    const ssh = path.join(d.b.home, ".ssh")
    fs.mkdirSync(ssh)
    fs.writeFileSync(path.join(ssh, "authorized_keys"), "mine\n")
    return ssh
  }

  test("TS-9: a link photos → ~/.ssh in the work, and a file photos/authorized_keys in a commit beside it: nothing outside is touched", () => {
    const ssh = secretPlace()
    d.begin({ "apples.txt": "ten\n" })
    commit(d.copy, { "apples.txt": "ten\n", "photos/authorized_keys": "theirs\n" })
    fs.rmSync(inCopy("photos"), { recursive: true })
    fs.symlinkSync(ssh, inCopy("photos"))
    const was = footprint(ssh)
    const h = listen(() => d.bring(onTop()))
    assert.deepEqual(h.value, { r: "nothing", notBrought: ["photos"] })
    assert.deepEqual(footprint(ssh), was)
    assert.ok(![...h.opened, ...h.wrote].some((p) => p.includes(".ssh")))
    assert.deepEqual(tree(d.real.root), { "apples.txt": "644 ten\n" })
  })

  for (const when of ["before the yes", "kept", "listed", "placing"] as const)
    test(`TS-9: the real folder's photos swapped for a link to ~/.ssh (${when}): nothing written outside, folder_changed`, () => {
      const ssh = secretPlace()
      d.begin({ "apples.txt": "ten\n", "photos/keep.txt": "k\n" })
      fs.writeFileSync(inCopy("photos/authorized_keys"), "theirs\n")
      fs.writeFileSync(inCopy("photos/keep.txt"), "k2\n")
      const seen = d.read()
      const swap = (): void => {
        fs.renameSync(inReal("photos"), path.join(d.b.home, "aside"))
        fs.symlinkSync(ssh, inReal("photos"))
      }
      if (when === "before the yes") swap()
      const was = footprint(ssh)
      const h = listen(() => d.bring(onTop(), { seen, ...(when !== "before the yes" ? { hook: { at: (s, n) => s === when && n === 0 && swap() } } : {}) }))
      assert.ok(h.value.r === "folder_changed", JSON.stringify(h.value))
      assert.deepEqual(footprint(ssh), was)
      assert.equal(fs.readFileSync(path.join(d.b.home, "aside", "keep.txt"), "utf8"), "k\n")
    })

  // ---- whole or not at all ----

  test("TS-12: killed after any step, the start after it finds all the old files; killed after the last, all the new ones", () => {
    work()
    const was = tree(d.real.root)
    const steps: [string, number][] = [["listed", 0], ...[0, 1, 2, 3, 4, 5].map((n): [string, number] => ["staged", n]), ["kept", 0], ...[0, 1, 2, 3, 4, 5].map((n): [string, number] => ["placed", n])]
    for (const [s, n] of steps) {
      assert.ok(killedAt(d, "bring", s, n))
      assert.ok(fs.existsSync(path.join(d.keep, "bringing.json")))
      assert.deepEqual(d.undo(), { r: "undone", notPutBack: [] }, `${s} ${n}`)
      assert.deepEqual(tree(d.real.root), was, `${s} ${n}`)
      assert.equal(fs.existsSync(inReal("nursery")), false)
      assert.deepEqual(kept(), [])
      assert.deepEqual(d.undo(), { r: "nothing" })
    }
    assert.equal(d.read().real.state, "as_it_was")
    assert.ok(killedAt(d, "bring", "over", 0))
    const { digest, overAt } = list()
    assert.deepEqual(d.undo(), { r: "brought", time: { how: "on_top", digest, files: 6, at: overAt } }, "it had come to its end, and that is said")
    assert.deepEqual(tree(d.real.root), AFTER)
    assert.equal(d.undo().r, "brought", "told until it was noted")
    d.settle()
    assert.deepEqual([kept(), d.undo()], [[], { r: "nothing" }])
  })

  test("TS-12: the list has the contract's fields: at first the paths alone, then what was kept of each and what it becomes", () => {
    work()
    fs.symlinkSync("apples.txt", inCopy("z"))
    const { digest } = d.read()
    assert.ok(killedAt(d, "bring", "listed", 0))
    const first = list()
    const paths = ["crate/straw.txt", "gravel.txt", "apples.txt", "beans.txt", "label", "nursery/row/pear.txt", "z"]
    assert.deepEqual({ ...first, begunAt: 0 }, { format: 1, folder: d.real.root, digest, begunAt: 0, files: 7, steps: paths.map((p) => ({ path: p })), dirs: ["nursery", "nursery/row"] })
    assert.equal(d.undo().r, "undone")
    assert.ok(killedAt(d, "bring", "kept", 0))
    assert.deepEqual(list().steps, [
      { path: "crate/straw.txt", before: 0, mode: "100644" }, { path: "gravel.txt", before: 1, mode: "100644" }, { path: "apples.txt", before: 2, mode: "100644", afterSha256: sha256("nine left\n") },
      { path: "beans.txt", before: 3, mode: "100644", afterSha256: sha256("picked\n") }, { path: "label", link: "apples.txt", afterSha256: sha256("beans.txt") }, { path: "nursery/row/pear.txt", afterSha256: sha256("Conference\n") }, { path: "z", afterSha256: sha256("apples.txt") },
    ])
    assert.deepEqual(fs.readdirSync(path.join(d.keep, "before")), ["0", "1", "2", "3"])
  })

  test("STORAGE §2.9: the list says how many files the work has, a moved one once; where it doesn't, or says nonsense, its steps are counted", () => {
    d.begin({ "apples.txt": "a long enough line to be known again\n" })
    fs.renameSync(inCopy("apples.txt"), inCopy("beans.txt"))
    assert.ok(killedAt(d, "bring", "over", 0))
    const file = path.join(d.keep, "bringing.json")
    const files = (n: unknown): number => {
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), files: n }))
      const u = d.undo()
      assert.ok(u.r === "brought", JSON.stringify(u))
      return u.time.files
    }
    assert.deepEqual([list().files, list().steps.length], [1, 2])
    assert.deepEqual([1, undefined, -1, "1"].map(files), [1, 2, 2, 2])
  })

  test("TS-12: put back with its own rights and the moment it was written; also where only the rights had changed", () => {
    d.begin({ "apples.txt": "ten\n", "b.sh": "in flowe#!/bin/sh\necho up\n" })
    fs.chmodSync(inReal("apples.txt"), 0o640)
    const then = new Date("2026-03-01T10:20:30.500Z")
    for (const f of ["apples.txt", "b.sh"]) fs.utimesSync(inReal(f), then, then)
    fs.writeFileSync(inCopy("apples.txt"), "2\n")
    fs.chmodSync(inCopy("b.sh"), 0o755)
    const was = tree(d.real.root)
    assert.ok(killedAt(d, "bring", "placed", 1))
    assert.deepEqual(tree(d.real.root), { "apples.txt": "640 2\n", "b.sh": "755 in flowe#!/bin/sh\necho up\n" })
    assert.deepEqual(d.undo(), { r: "undone", notPutBack: [] })
    assert.deepEqual(tree(d.real.root), was)
    for (const f of ["apples.txt", "b.sh"]) assert.ok(Math.abs(fs.statSync(inReal(f)).mtimeMs - then.getTime()) < 1, f)
  })

  test("TS-12: names and links that are no UTF-8 are taken away again, and one with letters beyond ASCII is put back", { skip: process.platform === "darwin" }, () => {
    const raw = ["b\xff", "caf\xc3\xa9\xe9", "\xf0\x9f\x98"]
    for (const n of raw) assert.equal(fromText(JSON.parse(JSON.stringify(toText(n)))), n)
    assert.deepEqual([toText("caf\xc3\xa9"), fromText("café")], ["café", "caf\xc3\xa9"])
    d.begin({ "café.txt": "old\n" })
    const at = (n: string): Buffer => Buffer.concat([Buffer.from(`${d.at.copy}/`), Buffer.from(n, "latin1")])
    const names = (): string[] => fs.readdirSync(d.real.root, { encoding: "latin1" }).sort()
    const was = names()
    for (const n of raw) fs.writeFileSync(at(n), "new\n")
    fs.symlinkSync(Buffer.from(raw[0]!, "latin1"), at("l\xfe"))
    fs.writeFileSync(inCopy("café.txt"), "new\n")
    assert.ok(killedAt(d, "bring", "placed", 4))
    assert.equal(names().length, was.length + 4)
    assert.ok(list().steps.some((s) => s.path === "café.txt" && s.before !== undefined))
    assert.deepEqual(d.undo(), { r: "undone", notPutBack: [] })
    assert.deepEqual([names(), tree(d.real.root)], [was, { "café.txt": "644 old\n" }])
    assert.equal(d.bring(onTop()).r, "brought")
    assert.equal(names().length, was.length + 4)
  })

  test("TS-12: killed again and again while it puts back, it still gets there", () => {
    work()
    const was = tree(d.real.root)
    assert.ok(killedAt(d, "bring", "placed", 5))
    for (let n = 0; n < 6; n++) {
      killedAt(d, "undo", "undone_one", n)
    }
    d.undo()
    assert.deepEqual(tree(d.real.root), was)
    assert.deepEqual(kept(), [])
  })

  test("TS-12: the next bringing puts back first what was cut off", () => {
    work()
    assert.ok(killedAt(d, "bring", "placed", 2))
    fs.writeFileSync(path.join(d.b.root, "x"), "")
    const half = d.read()
    assert.equal(d.bring(onTop(), { seen: half }).r, "folder_changed", "what was seen was the half of it")
    assert.equal(d.bring(onTop()).r, "brought")
    assert.deepEqual(tree(d.real.root), AFTER)
  })

  test("TS-12: no room, no right, no time, told to stop, in the middle of it: said, and all the old files are there", () => {
    work()
    const was = tree(d.real.root)
    const fail = (code: string): Hook => ({
      at: (s, n) => {
        if (s === "placing" && n === 3) throw Object.assign(new Error("x"), { code })
      },
    })
    assert.deepEqual(d.bring(onTop(), { hook: fail("ENOSPC") }), { r: "failed", why: "disk_full" })
    assert.deepEqual(tree(d.real.root), was)
    assert.deepEqual(d.bring(onTop(), { hook: fail("EACCES") }), { r: "failed", why: "no_permission" })
    assert.deepEqual(tree(d.real.root), was)
    const stop = new SharedArrayBuffer(4)
    assert.deepEqual(d.bring(onTop(), { stop, hook: { at: (s, n) => s === "placed" && n === 2 && void Atomics.store(new Int32Array(stop), 0, 1) } }), { r: "failed", why: "stopped" })
    assert.deepEqual(tree(d.real.root), was)
    const sleep = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    assert.deepEqual(d.bring(onTop(), { ms: 1500, hook: { at: (s, n) => s === "placed" && n === 2 && sleep(1600) } }), { r: "failed", why: "time" })
    assert.deepEqual(tree(d.real.root), was)
    assert.deepEqual(kept(), [])
  })

  test("TS-12: a file somebody changed before it could be put back is theirs: left, named, and its old one kept", () => {
    work()
    assert.ok(killedAt(d, "bring", "placed", 5))
    fs.writeFileSync(inReal("apples.txt"), "mine since\n")
    const u = d.undo()
    assert.deepEqual(u, { r: "undone", notPutBack: ["apples.txt"] })
    assert.equal(fs.readFileSync(inReal("apples.txt"), "utf8"), "mine since\n")
    assert.equal(fs.readFileSync(inReal("beans.txt"), "utf8"), "in flowe#!/bin/sh\necho up\n")
    const [aside] = kept()
    assert.ok(aside?.startsWith("before-"))
    assert.ok(fs.readdirSync(path.join(d.keep, aside!)).some((n) => fs.readFileSync(path.join(d.keep, aside!, n), "utf8") === "ten\n"))
  })

  test("TS-12: the folder isn't there at the start: it waits for the next; a list that was tampered with writes nothing", () => {
    work()
    assert.ok(killedAt(d, "bring", "placed", 3))
    fs.renameSync(d.real.root, `${d.real.root}-off`)
    assert.equal(d.undo().r, "not_yet")
    fs.renameSync(`${d.real.root}-off`, d.real.root)
    const file = path.join(d.keep, "bringing.json")
    const text = fs.readFileSync(file, "utf8")
    const was = tree(d.real.root)
    const wrong: ((j: BringingFile) => void)[] = [
      (j) => (j.steps[2]!.path = "../a.txt"), (j) => (j.steps[2]!.path = "/etc/x"), (j) => (j.steps[2]!.before = 0), (j) => (j.steps[2]!.mode = "x"), (j) => (j.steps[2]!.link = "a"),
      (j) => (j.steps[2] = { path: "apples.txt" }), (j) => (j.dirs = [".."]), (j) => (j.folder = "here"), (j) => (j.digest = "../x"), (j) => (j.overAt = "now" as never),
    ]
    for (const [n, make] of wrong.entries()) {
      const j = JSON.parse(text)
      make(j)
      fs.writeFileSync(file, JSON.stringify(j))
      assert.deepEqual(d.undo(), { r: "not_yet", why: "unreadable" }, `${n}`)
      assert.deepEqual(tree(d.real.root), was)
    }
    fs.writeFileSync(file, text)
    assert.deepEqual(d.undo(), { r: "undone", notPutBack: [] })
    assert.equal(fs.readFileSync(inReal("apples.txt"), "utf8"), "ten\n")
  })

  test("TS-9, TS-12: what putting back goes by can't be kept where the session writes", () => {
    work()
    const was = footprint(d.b.root)
    const { digest, real } = d.read()
    for (const keep of [d.at.copy, inCopy("new")])
      assert.deepEqual(bring({ kind: "bring", judge: d.b.judge, ms: 20_000, within: 20_000, ...d.at, keep, digest, mark: real.mark, how: onTop() }, new WorkKit()), { r: "failed", why: "other" })
    assert.deepEqual(footprint(d.b.root), was)
  })
})
