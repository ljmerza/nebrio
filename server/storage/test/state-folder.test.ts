import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { StorageError } from "../src/disk.ts"
import { parseJson, serialise } from "../src/state-folder.ts"
import { obj, int } from "../../../contract/ts/read.ts"
import { FaultyDisk, FakeClock, Stopped, withRoot, folderFor, listDir, modeOf, exists, writeRaw } from "./helpers.ts"

const anyShape = obj({ format: int() })

test("a write puts the whole content in place with the permissions asked, whatever the umask", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    await folder.writeFile("a.json", "one")
    assert.equal(fs.readFileSync(path.join(root, "a.json"), "utf8"), "one")
    assert.equal(modeOf(root, "a.json"), 0o600)
    await folder.writeFile("b/c.txt", "two", { mode: 0o644 })
    assert.equal(modeOf(root, "b/c.txt"), 0o644)
    assert.equal(modeOf(root, "b"), 0o700)
    // Rewriting a file with looser permissions makes it right.
    fs.chmodSync(path.join(root, "a.json"), 0o666)
    await folder.writeFile("a.json", "three")
    assert.equal(modeOf(root, "a.json"), 0o600)
    assert.deepEqual(listDir(root), ["a.json", "b"])
  }))

test("the write steps are: temp beside it, write, permissions, flush, close, rename, flush the folder", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const { folder } = folderFor(root, disk)
    await folder.writeFile("x.json", "old")
    disk.armed = true
    await folder.writeFile("x.json", "new")
    assert.deepEqual(
      disk.steps.map((s) => s.op),
      ["lstat", "open", "write", "fchmod", "fsync", "close", "rename", "fsync-dir"],
    )
    assert.match(path.basename(disk.steps[1]!.path), /^x\.json\.tmp-[0-9a-f]{12}$/)
    assert.equal(path.dirname(disk.steps[1]!.path), root)
  }))

test("stopped between any two steps of a write: old or new, never half; the leftover temp is cleaned at start", () =>
  withRoot(async (root) => {
    const old = "O".repeat(5000)
    const neu = "N".repeat(7000)
    // Count the steps first.
    const probe = new FaultyDisk()
    writeRaw(root, "x.json", old)
    probe.armed = true
    await folderFor(root, probe).folder.writeFile("x.json", neu)
    const total = probe.step
    assert.ok(total >= 8)
    const seen = new Set<string>()
    for (let k = 1; k <= total; k++) {
      writeRaw(root, "x.json", old)
      const disk = new FaultyDisk()
      disk.armed = true
      disk.stopAt = k
      await assert.rejects(folderFor(root, disk).folder.writeFile("x.json", neu), (e) => e instanceof Stopped || (e instanceof StorageError && e.why === "io"))
      // The next start.
      const content = fs.readFileSync(path.join(root, "x.json"), "utf8")
      assert.ok(content === old || content === neu, `step ${k}: half a file`)
      seen.add(content === old ? "old" : "new")
      const { folder } = folderFor(root)
      await folder.cleanTemps("")
      assert.deepEqual(listDir(root), ["x.json"], `step ${k}: leftovers`)
    }
    assert.deepEqual([...seen].sort(), ["new", "old"])
  }))

test("a full disk, a read-only folder: the caller is told and what was there is still there", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const { folder } = folderFor(root, disk)
    await folder.writeFile("x.json", "kept")
    for (const [op, code, why] of [
      ["write", "ENOSPC", "full"],
      ["fsync", "EIO", "io"],
      ["open", "EROFS", "read_only"],
      ["rename", "EDQUOT", "full"],
    ] as const) {
      disk.fail = (o) => (o === op ? code : undefined)
      await assert.rejects(folder.writeFile("x.json", "lost"), (e) => e instanceof StorageError && e.why === why && e.code === code)
      assert.equal(fs.readFileSync(path.join(root, "x.json"), "utf8"), "kept")
      assert.deepEqual(listDir(root), ["x.json"], `${op}: temp left behind`)
    }
    disk.fail = null
    // A real read-only folder.
    fs.chmodSync(root, 0o500)
    await assert.rejects(folder.writeFile("x.json", "lost"), (e) => e instanceof StorageError && e.why === "read_only")
    fs.chmodSync(root, 0o700)
    assert.equal(fs.readFileSync(path.join(root, "x.json"), "utf8"), "kept")
  }))

test("a file that is a link is never written through, and a folder where a file should be is refused", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    const outside = path.join(path.dirname(root), "outside.txt")
    fs.writeFileSync(outside, "theirs")
    fs.symlinkSync(outside, path.join(root, "x.json"))
    await assert.rejects(folder.writeFile("x.json", "mine"), (e) => e instanceof StorageError && e.why === "link")
    assert.equal(fs.readFileSync(outside, "utf8"), "theirs")
    assert.ok(fs.lstatSync(path.join(root, "x.json")).isSymbolicLink())

    fs.mkdirSync(path.join(root, "y.json"))
    fs.writeFileSync(path.join(root, "y.json", "inside"), "stays")
    await assert.rejects(folder.writeFile("y.json", "mine"), (e) => e instanceof StorageError && e.why === "folder")
    assert.equal(fs.readFileSync(path.join(root, "y.json", "inside"), "utf8"), "stays")

    // A link where a folder of ours should be.
    fs.mkdirSync(path.join(path.dirname(root), "elsewhere"))
    fs.symlinkSync(path.join(path.dirname(root), "elsewhere"), path.join(root, "identity"))
    await assert.rejects(folder.writeFile("identity/server-id", "x"), (e) => e instanceof StorageError && e.why === "link")
    assert.deepEqual(fs.readdirSync(path.join(path.dirname(root), "elsewhere")), [])
    // A file where a folder should be.
    fs.writeFileSync(path.join(root, "app"), "a file")
    await assert.rejects(folder.writeFile("app/offer.json", "x"), (e) => e instanceof StorageError && e.why === "folder")
    assert.deepEqual(listDir(root).filter((n) => n.includes(".tmp-")), [])
  }))

test("a hundred writes to one file in the same moment queue up, and the last one asked for is what stands there", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    const { folder } = folderFor(root, disk)
    let active = 0
    let most = 0
    disk.hold = (op) => {
      if (op !== "open") return undefined
      active++
      most = Math.max(most, active)
      return new Promise((r) => setTimeout(r, 1))
    }
    const order: number[] = []
    const writes = Array.from({ length: 100 }, (_, i) =>
      folder.writeFile("x.json", String(i)).then(() => {
        active--
        order.push(i)
        assert.equal(fs.readFileSync(path.join(root, "x.json"), "utf8"), String(i))
      }),
    )
    await Promise.all(writes)
    assert.equal(most, 1)
    assert.deepEqual(order, Array.from({ length: 100 }, (_, i) => i))
    assert.equal(fs.readFileSync(path.join(root, "x.json"), "utf8"), "99")
  }))

test("reading tells apart missing, damaged, newer, ok, link, folder and no permission", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    assert.equal((await folder.readJson("none.json", anyShape)).kind, "missing")
    assert.equal((await folder.readJson("no/folder.json", anyShape)).kind, "missing")
    writeRaw(root, "ok.json", { format: 1, extra: { deep: [1] } })
    const ok = await folder.readJson("ok.json", anyShape)
    assert.equal(ok.kind, "ok")
    assert.deepEqual(ok.kind === "ok" && ok.value, { format: 1, extra: { deep: [1] } })
    for (const [content, detail] of [
      ["{", "not JSON"],
      ["[1]", "not an object"],
      ['{"a":1}', "no valid format"],
      ['{"format":"1"}', "no valid format"],
      ['{"format":0}', "no valid format"],
      ['{"format":1.5}', "no valid format"],
    ] as const) {
      writeRaw(root, "bad.json", content)
      const r = await folder.readJson("bad.json", anyShape)
      assert.equal(r.kind, "damaged", content)
      assert.equal(r.kind === "damaged" && r.detail, detail)
    }
    fs.writeFileSync(path.join(root, "bad.json"), Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))
    assert.deepEqual(await folder.readJson("bad.json", anyShape), { kind: "damaged", detail: "not UTF-8" })
    writeRaw(root, "newer.json", { format: 2, whatever: true })
    assert.deepEqual(await folder.readJson("newer.json", anyShape), { kind: "newer", format: 2, read: { format: 2, whatever: true } })

    fs.symlinkSync(path.join(root, "ok.json"), path.join(root, "link.json"))
    const l = await folder.readJson("link.json", anyShape)
    assert.ok(l.kind === "unreadable" && l.error.why === "link")
    fs.mkdirSync(path.join(root, "dir.json"))
    const d = await folder.readJson("dir.json", anyShape)
    assert.ok(d.kind === "unreadable" && d.error.why === "folder")
    writeRaw(root, "locked.json", { format: 1 }, 0o000)
    const p = await folder.readJson("locked.json", anyShape)
    assert.ok(p.kind === "unreadable" && p.error.why === "no_permission")
  }))

test("set aside: renamed with its time, never over another, the newest three kept, content untouched", () =>
  withRoot(async (root) => {
    const clock = new FakeClock(1000)
    const { folder } = folderFor(root, undefined, clock)
    const names: string[] = []
    for (let i = 0; i < 5; i++) {
      writeRaw(root, "f.json", `damaged ${i}`)
      names.push(await folder.setAside("f.json"))
      if (i !== 1) clock.advance(10)
    }
    // Two in the same millisecond get distinct names.
    assert.equal(names[1], "f.json.damaged-1010")
    assert.equal(names[2], "f.json.damaged-1010-1")
    assert.deepEqual(listDir(root), ["f.json.damaged-1010-1", "f.json.damaged-1020", "f.json.damaged-1030"])
    assert.equal(fs.readFileSync(path.join(root, "f.json.damaged-1030"), "utf8"), "damaged 4")
  }))

test("serialise puts format first and parseJson reads it back", () => {
  const s = serialise({ b: 1, format: 1, a: { z: 1 } })
  assert.ok(s.startsWith('{\n  "format": 1,'))
  assert.deepEqual(parseJson(Buffer.from(s), anyShape), { kind: "ok", value: { format: 1, b: 1, a: { z: 1 } } })
})

test("paths must stay inside the state folder", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    for (const bad of ["", "../x", "./a", "/etc/passwd", "a/../../x", "a//b"]) {
      await assert.rejects(folder.writeFile(bad, "x"), StorageError, bad)
    }
    assert.throws(() => folder.abs("a/../b"), StorageError)
  }))

test("safe operations for other parts: append, open private, list, remove, remove a tree, move — never through links", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    await folder.appendFile("log/nebrio-host.log", "one\n")
    await folder.appendFile("log/nebrio-host.log", "two\n", { sync: true })
    assert.equal(fs.readFileSync(path.join(root, "log/nebrio-host.log"), "utf8"), "one\ntwo\n")
    assert.equal(modeOf(root, "log/nebrio-host.log"), 0o600)
    const outside = path.join(path.dirname(root), "outside.log")
    fs.writeFileSync(outside, "theirs")
    fs.symlinkSync(outside, path.join(root, "log/debug.log"))
    await assert.rejects(folder.appendFile("log/debug.log", "x"), (e) => e instanceof StorageError && e.why === "link")
    assert.equal(fs.readFileSync(outside, "utf8"), "theirs")

    const h = await folder.openPrivate("attachments/u1/data")
    await h.write(Buffer.from("abc"), 0, 3, 0)
    await h.write(Buffer.from("def"), 0, 3, 3)
    await h.close()
    assert.equal(fs.readFileSync(path.join(root, "attachments/u1/data"), "utf8"), "abcdef")
    assert.equal(modeOf(root, "attachments/u1/data"), 0o600)
    fs.symlinkSync(outside, path.join(root, "attachments/u1/data2"))
    await assert.rejects(folder.openPrivate("attachments/u1/data2"), (e) => e instanceof StorageError && e.why === "link")

    await folder.writeFile("attachments/u1/meta.json", "{}")
    assert.deepEqual(await folder.list("attachments/u1"), ["data", "data2", "meta.json"])
    fs.symlinkSync(path.join(root, "attachments"), path.join(root, "sealed"))
    await assert.rejects(folder.list("sealed"), (e) => e instanceof StorageError && e.why === "link")
    assert.deepEqual(await folder.list("nothing-here"), [])

    await folder.move("attachments/u1/meta.json", "attachments/u1/meta2.json")
    assert.ok(exists(root, "attachments/u1/meta2.json") && !exists(root, "attachments/u1/meta.json"))

    assert.equal(await folder.remove("attachments/u1/data2"), true)
    assert.equal(fs.readFileSync(outside, "utf8"), "theirs")
    assert.equal(await folder.remove("attachments/u1/data2"), false)
    await assert.rejects(folder.remove("attachments/u1"), (e) => e instanceof StorageError && e.why === "folder")

    // A tree holding a link to a folder outside: the link goes, what it points at stays.
    const ext = path.join(path.dirname(root), "ext")
    fs.mkdirSync(ext)
    fs.writeFileSync(path.join(ext, "precious"), "keep")
    fs.symlinkSync(ext, path.join(root, "attachments/u1/to-ext"))
    fs.mkdirSync(path.join(root, "attachments/u1/sub"))
    fs.writeFileSync(path.join(root, "attachments/u1/sub/f"), "x")
    assert.equal(await folder.removeTree("attachments/u1"), true)
    assert.ok(!exists(root, "attachments/u1"))
    assert.equal(fs.readFileSync(path.join(ext, "precious"), "utf8"), "keep")
    // `sealed` is a link: removing it removes the link only.
    assert.equal(await folder.removeTree("sealed"), true)
    assert.ok(exists(root, "attachments"))
  }))
