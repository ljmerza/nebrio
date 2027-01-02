/**
 * Every server file (devices.json has its own, `devices.test.ts`): missing, cut off, of a wrong shape, from a newer version, a link or
 * a folder in its place, wrong rights, what isn't known kept through a write, the disk full, a folder nobody can write in.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { StorageError } from "../src/disk.ts"
import { FILES, Files } from "../src/files.ts"
import type { OwnerNotice } from "../src/notices.ts"
import { FaultyDisk, FakeClock, withRoot, folderFor, readJsonFile, writeRaw, writeSealed, modeOf, exists, listDir } from "./helpers.ts"
import { cases, noteCases, type Case } from "./cases.ts"
import { samples, wrongShape, notes, T0 } from "./samples.ts"

/** Every path in `v` to a key starting with "future". */
function futurePaths(v: unknown, at: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(v)) return v.flatMap((x, i) => futurePaths(x, [...at, i]))
  if (typeof v === "object" && v !== null) return Object.entries(v).flatMap(([k, x]) => (k.startsWith("future") ? [[...at, k]] : futurePaths(x, [...at, k])))
  return []
}
const getPath = (v: any, p: (string | number)[]): unknown => p.reduce((o, k) => (o == null ? undefined : o[k]), v)

const putSample = async (root: string, c: Case, mode = 0o600): Promise<void> => {
  if (c.sealedBut) await writeSealed(root, c.file, samples[c.file]!, c.sealedBut)
  else writeRaw(root, c.file, samples[c.file]!)
  fs.chmodSync(path.join(root, c.file), mode)
}
const beside = (root: string, c: Case): string[] => listDir(root, path.dirname(c.file)).filter((n) => n.startsWith(`${path.basename(c.file)}.`))
/** The notices that say what follows from the loss say also how it was lost. */
const how = (ns: OwnerNotice[]): unknown[] => ns.flatMap((n) => (["kept_messages_lost", "list_lost", "providers_lost", "settings_reset"].includes(n.kind) ? [[(n as any).why, (n as any).stays ?? false]] : []))
const isWhy = (why: string) => (e: unknown): boolean => e instanceof StorageError && e.why === why

/** A change the disk or the store refuses: refused, or (what is remembered in memory too) said to be only there. */
async function assertRefused(c: Case, change: Promise<unknown>, why: string): Promise<void> {
  if (c.staysInMemory) assert.equal(await change, "in_memory")
  else await assert.rejects(change, isWhy(why))
}

for (const c of cases) {
  test(`${c.file}: missing → nothing of this yet; nothing is written just by opening`, () =>
    withRoot(async (root) => {
      const { folder, notices } = folderFor(root)
      const s = await c.open(folder)
      assert.equal(s.found, "missing")
      assert.ok(c.isEmpty(s.get()))
      assert.deepEqual(notices, [])
      assert.deepEqual(listDir(root), [])
    }))

  for (const [label, content] of [
    ["cut off", '{"format": 1, "cut'],
    ["empty", ""],
    ["of a wrong shape", JSON.stringify(wrongShape[c.file])],
    ["from a newer version", JSON.stringify({ format: 2, fromTheFuture: true })],
  ] as const) {
    test(`${c.file}: ${label} → ${c.goes ? "its folder is deleted" : "kept beside"}, told, begins as STORAGE says`, () =>
      withRoot(async (root) => {
        writeRaw(root, c.file, content)
        const { folder, notices } = folderFor(root)
        const s = await c.open(folder)
        const why = label === "from a newer version" ? "newer" : "damaged"
        assert.equal(s.found, why)
        const storedAs = `${c.file}.damaged-${T0}`
        assert.deepEqual(notices[0], { kind: "set_aside", file: c.file, storedAs, why })
        assert.ok((c.isLost ?? c.isEmpty)(s.get()))
        if (c.alsoTold) assert.ok(notices.some((n) => n.kind === c.alsoTold), c.alsoTold)
        for (const h of how(notices)) assert.deepEqual(h, [why, false])
        if (c.goes) assert.ok(!exists(root, c.goes))
        else assert.equal(fs.readFileSync(path.join(root, storedAs), "utf8"), content)
        await s.change()
        assert.ok(c.isChanged(readJsonFile(root, c.file)))
        if (!c.goes) assert.equal(fs.readFileSync(path.join(root, storedAs), "utf8"), content, "what was kept beside is untouched")
      }))
  }

  test(`${c.file}: somebody put a link or a folder there → it stays, nothing is read or written through it, no change is taken, and the owner hears of it`, () =>
    withRoot(async (root) => {
      const target = path.join(path.dirname(root), "elsewhere.json")
      fs.writeFileSync(target, JSON.stringify(samples[c.file]))
      fs.mkdirSync(path.dirname(path.join(root, c.file)), { recursive: true })
      fs.symlinkSync(target, path.join(root, c.file))
      const { folder, notices } = folderFor(root)
      const s = await c.open(folder)
      assert.equal(s.found, "unreadable")
      assert.ok((c.isLost ?? c.isEmpty)(s.get()), "nothing read through the link")
      assert.deepEqual(notices[0], { kind: "left_in_place", file: c.file, why: "unreadable" })
      for (const h of how(notices)) assert.deepEqual(h, ["damaged", true])
      await assertRefused(c, s.change(), "blocked")
      assert.ok(fs.lstatSync(path.join(root, c.file)).isSymbolicLink())
      assert.equal(fs.readFileSync(target, "utf8"), JSON.stringify(samples[c.file]))

      fs.unlinkSync(path.join(root, c.file))
      fs.mkdirSync(path.join(root, c.file))
      const s2 = await c.open(folderFor(root).folder)
      assert.equal(s2.found, "unreadable")
      await assertRefused(c, s2.change(), "blocked")
      assert.ok(fs.statSync(path.join(root, c.file)).isDirectory())
    }))

  test(`${c.file}: what this version doesn't know is kept through a write; wrong rights are put right by it`, () =>
    withRoot(async (root) => {
      await putSample(root, c, 0o666)
      const { folder, notices } = folderFor(root)
      const s = await c.open(folder)
      assert.equal(s.found, "file")
      assert.deepEqual(notices, [])
      await s.change()
      const after = readJsonFile(root, c.file)
      assert.equal(Object.keys(after)[0], "format")
      assert.ok(c.isChanged(after))
      const paths = futurePaths(samples[c.file])
      assert.ok(paths.length >= 1)
      for (const p of paths) assert.deepEqual(getPath(after, p), getPath(samples[c.file], p), `kept: ${p.join(".")}`)
      assert.equal(modeOf(root, c.file), c.mode ?? 0o600)
      const again = await c.open(folderFor(root).folder)
      assert.equal(again.found, "file")
      assert.deepEqual(again.get(), after)
      assert.deepEqual(beside(root, c), [])
    }))

  test(`${c.file}: the disk full → the change is ${c.staysInMemory ? "only in memory" : "refused"} and said so, the file as it was, nothing left beside it`, () =>
    withRoot(async (root) => {
      await putSample(root, c)
      const before = fs.readFileSync(path.join(root, c.file), "utf8")
      const disk = new FaultyDisk()
      const s = await c.open(folderFor(root, disk).folder)
      disk.fail = (op) => (op === "write" ? "ENOSPC" : undefined)
      await assertRefused(c, s.change(), "full")
      assert.ok(!c.isChanged(s.get()))
      assert.equal(fs.readFileSync(path.join(root, c.file), "utf8"), before)
      assert.deepEqual(beside(root, c), [])
      disk.fail = null
      await s.change()
      assert.ok(c.isChanged(readJsonFile(root, c.file)), "and with room again it is taken")
    }))

  test(`${c.file}: damaged and its folder can't be written → left as it is, never written over`, () =>
    withRoot(async (root) => {
      writeRaw(root, c.file, "garbage")
      const dir = path.dirname(path.join(root, c.file))
      fs.chmodSync(dir, 0o500)
      const { folder, notices } = folderFor(root)
      const s = await c.open(folder)
      fs.chmodSync(dir, 0o700)
      assert.ok(notices.some((n) => n.kind === "left_in_place" && n.file === c.file && n.why === "damaged"))
      for (const h of how(notices)) assert.deepEqual(h, ["damaged", true])
      await assertRefused(c, s.change(), "blocked")
      assert.equal(fs.readFileSync(path.join(root, c.file), "utf8"), "garbage")
    }))
}

test("the fields a file may lack are looked at where they are there", () =>
  withRoot(async (root) => {
    const bad: [string, (v: any) => void][] = [
      ["activity/2026.json", (v) => (v.partial = false)],
      ["schedules.json", (v) => (v.schedules[0].doneUntil = "noon")],
      ["schedules.json", (v) => delete v.schedules[0].run.begunAt],
      ["schedules.json", (v) => (v.schedules[0].facts = "all of it")],
      ["turned-calls.json", (v) => (v.calls[0].endedAt = "noon")],
      ["awaited.json", (v) => (v.announced[0].last = "page 3")],
      ["awaited.json", (v) => (v.announced[0].progress.of = 0)],
      ["awaited.json", (v) => delete v.announced[0].ended.at],
      ["continuations.json", (v) => (v.arrangements[0].claimedAt = "noon")],
      ["sessions-state.json", (v) => (v.startedBy[0].leftAt = "noon")],
    ]
    for (const [file, spoil] of bad) {
      const c = cases.find((x) => x.file === file)!
      const v = structuredClone(samples[file]!)
      writeRaw(root, file, v)
      assert.equal((await c.open(folderFor(root).folder)).found, "file", file)
      spoil(v)
      writeRaw(root, file, v)
      assert.equal((await c.open(folderFor(root).folder)).found, "damaged", `${file}: ${spoil}`)
    }
  }))

test("how many files brought work has may be missing, but is a number where it is there", () =>
  withRoot(async (root) => {
    const file = "copies/s-1/bringing.json"
    const { files: _, ...without } = notes[file]!
    for (const [v, read] of [[without, true], [{ ...without, files: 3 }, true], [{ ...without, files: "three" }, false]] as const) {
      writeRaw(root, file, v)
      assert.equal((await new Files(folderFor(root).folder).note(FILES.bringing, "s-1")).get() !== null, read, JSON.stringify(v))
    }
  }))

for (const c of noteCases) {
  test(`${c.file}: not there → null; written whole with its rights; damaged or a link → null and told; done with → gone`, () =>
    withRoot(async (root) => {
      const n = await c.open(new Files(folderFor(root).folder))
      assert.equal(n.get(), null)
      await assert.rejects(n.update(() => {}), /nothing is there/)
      await n.put(notes[c.file]!)
      assert.deepEqual(readJsonFile(root, c.file), notes[c.file])
      assert.equal(modeOf(root, c.file), c.mode)
      const again = await c.open(new Files(folderFor(root).folder))
      assert.deepEqual(again.get(), notes[c.file], "a word this version doesn't know isn't damage")
      await again.remove()
      assert.equal(again.get(), null)
      assert.ok(!exists(root, c.file))

      for (const bad of ['{"format": 1', ...(wrongShape[c.file] ? [JSON.stringify(wrongShape[c.file])] : [])]) {
        writeRaw(root, c.file, bad)
        const cut = folderFor(root)
        assert.equal((await c.open(new Files(cut.folder))).get(), null, bad)
        assert.equal(cut.notices[0]?.kind, "set_aside", bad)
      }
      const target = path.join(path.dirname(root), "elsewhere.json")
      fs.writeFileSync(target, JSON.stringify(notes[c.file]))
      fs.mkdirSync(path.dirname(path.join(root, c.file)), { recursive: true })
      fs.symlinkSync(target, path.join(root, c.file))
      const linked = folderFor(root)
      const l = await c.open(new Files(linked.folder))
      assert.equal(l.get(), null)
      assert.equal(linked.notices[0]?.kind, "left_in_place")
      await assert.rejects(l.put(notes[c.file]!), StorageError)
      assert.equal(l.get(), null)
      assert.equal(fs.readFileSync(target, "utf8"), JSON.stringify(notes[c.file]))
    }))
}

test("each file has one owner: opened twice it is the same store, and changes from two sides are both kept", () =>
  withRoot(async (root) => {
    const files = new Files(folderFor(root).folder)
    const [a, b] = await Promise.all([files.open(FILES.installed), files.open(FILES.installed)])
    assert.equal(a, b)
    assert.equal(await files.note(FILES.pushing, "s-1"), await files.note(FILES.pushing, "s-1"))
    const item = (p: string) => ({ kind: "file" as const, path: p, at: T0 })
    await Promise.all([a.update((d) => d.items.push(item("/a"))), b.update((d) => d.items.push(item("/b")))])
    assert.deepEqual((readJsonFile(root, "installed.json") as any).items.map((i: any) => i.path), ["/a", "/b"])
  }))

test("a session's folder deleted: whoever still holds a file of it can't bring it back", () =>
  withRoot(async (root) => {
    const files = new Files(folderFor(root).folder)
    const about = await files.open(FILES.copyAbout, "s-1")
    const other = await files.open(FILES.copyAbout, "s-2")
    await other.update((d) => (d.endedAt = T0))
    const under = about.update((d) => (d.endedAt = T0)).catch(() => {})
    assert.equal(await files.removeFolder("copies/s-1"), true)
    await under
    await assert.rejects(about.update((d) => (d.endedAt = T0 + 1)), isWhy("blocked"))
    assert.deepEqual(listDir(root, "copies"), ["s-2"])
    await (await files.open(FILES.copyAbout, "s-1")).update((d) => (d.endedAt = T0 + 2))
    assert.ok(exists(root, "copies/s-1/about.json"), "a new one under the same id is a new store")
  }))

test("everything is the owner's alone, but for what anybody may read: the release notes and the note on speech", () => {
  assert.deepEqual(Object.entries(FILES).filter(([, k]) => k.mode !== 0o600).map(([n, k]) => [n, k.mode]), [["releaseNotes", 0o644], ["ownSpeech", 0o644]])
})

test("a name from outside can't lead out of its folder", () => {
  for (const bad of ["..", ".", "", "a/b", "../x", ".hidden", "a\0", "x".repeat(300)]) assert.throws(() => FILES.changes.path(bad), StorageError, JSON.stringify(bad))
})

test("sessions a command started: the newest fifty ended ones are kept, and every one that runs", () =>
  withRoot(async (root) => {
    const s = await new Files(folderFor(root, undefined, new FakeClock(T0)).folder).open(FILES.commandSessions)
    await s.update((d) => {
      for (let i = 0; i < 60; i++) d.sessions.push({ sessionId: `e-${i}`, by: { kind: "computer" }, startedAt: T0, ended: { how: "finished", exitCode: 0, at: T0 + i } })
      d.sessions.push({ sessionId: "runs", by: { kind: "computer" }, startedAt: T0 - 1 })
    })
    const ids = s.get().sessions.map((x) => x.sessionId)
    assert.equal(ids.length, 51)
    assert.ok(ids.includes("runs") && ids.includes("e-10") && !ids.includes("e-9"))
  }))
