/** Sessions on a copy of their project: what the copy holds, that nothing leads from it to the real folder, whose it is, and what is kept of it at the end. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { writeEvent } from "../../codec/src/index.ts"
import type { Work } from "../../files/src/work/work.ts"
import { SAYS } from "../../box/src/words.ts"
import { oldCopies, type OldCopies } from "./helpers/old-copies.ts"
import { NARROW, NO_INTERNET } from "./helpers/shelf.ts"
import { all, commit, head, lay, repository, type Files } from "../../box/test/helpers/repo.ts"
import { sample, SESSION, SESSION2, until } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const DAY = 24 * 3600_000
const apart = (a: string, b: string): boolean => a !== b && !a.startsWith(`${b}/`) && !b.startsWith(`${a}/`)
const patchOf = (k: OldCopies, id = SESSION): string => path.join(k.w.state, "sealed", `${id}.patch`)
/** What its record says it left; as a card has it, the contract's writer takes it. */
function left(k: OldCopies, id = SESSION): any {
  const { leftWork } = k.w.record(id)
  const e = sample("session_changed~finishes-soon")
  if (leftWork) writeEvent({ ...e, session: { ...e.session, sealed: { ...e.session.sealed, leftWork } } } as never)
  return leftWork
}
/** The files piece, but for some of it. */
function but(k: OldCopies, more: Partial<Record<keyof Work, unknown>>): void {
  Object.assign(k.w.work, more)
}

test("TS-8: a copy holds what was committed, and nothing in its container leads to the real folder, to other copies, or to what is kept beside it", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  lay(k.repo, { "photos/sort.py": "not committed\n", ".git/hooks/post-commit": { exec: "#!/bin/sh\n" }, ".git/config": '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://token@example.org/x\n' })
  assert.ok(!("refused" in (await k.w.weigh({ folder: k.repo, onCopy: true }))))
  assert.ok(!fs.existsSync(k.copies) || fs.readdirSync(k.copies).length === 0, "a look makes nothing")
  const before = all(k.repo, true)
  const top = await k.begin(SESSION)
  assert.deepEqual(all(k.repo, true), before, "the real repository is only read")
  assert.equal(top, path.join(k.copies, SESSION, "copy"))
  assert.equal(fs.statSync(path.join(k.copies, SESSION)).mode & 0o777, 0o700)
  assert.equal(fs.readFileSync(path.join(top, "photos/sort.py"), "utf8"), "print(1)\n")
  assert.equal(head(top), head(k.repo))
  assert.ok(!fs.existsSync(path.join(top, ".git/hooks/post-commit")))
  for (const [p, words] of Object.entries(all(path.join(top, ".git"), true))) for (const s of [k.repo, "example.org/x"]) assert.ok(!words.includes(s), `${p} holds ${s}`)
  const { name, run } = k.w.box()
  const mounts = k.w.docker.containers.get(name)!.Mounts
  for (const m of mounts) {
    assert.ok(apart(m.Source, k.repo), m.Source)
    assert.ok(m.Source === top || apart(m.Source, k.copies), m.Source)
    // Its own history is its own: nothing lies over it.
    assert.ok(!m.Destination.startsWith(path.join(top, ".git")), m.Destination)
  }
  assert.deepEqual(mounts.filter((m) => m.Source === top).map((m) => m.RW), [true])
  assert.ok(!JSON.stringify(run).includes(k.repo))
  assert.deepEqual(k.w.record().copy, { real: k.repo, beganAtCommit: head(k.repo), beganOnBranch: "main" })
})

test("TS-8: begun in a folder of the repository it works in the same folder of the copy, and the whole copy is its own", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.begin(SESSION, path.join(k.repo, "photos"))
  const top = path.join(k.copies, SESSION, "copy")
  assert.ok(k.w.docker.containers.get(k.w.box().name)!.Mounts.some((m) => m.Source === top && m.RW))
  assert.ok(k.w.terminals.at(-1)!.args.join(" ").includes(path.join(top, "photos")) || k.w.box().run.join(" ").includes(path.join(top, "photos")))
  lay(top, { "readme.txt": "changed above\n" })
  await k.w.end()
  assert.equal(left(k).files, 1)
})

test("TS-8: no session gets another's copy or the folder of all copies, and none a copy whose folder leads elsewhere now", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const top = await k.begin(SESSION)
  await k.w.end()
  const boxes = k.w.docker.calls.filter((c) => c[0] === "run").length
  for (const o of [{ folder: top }, { folder: path.join(k.copies, SESSION), onCopy: true }, { folder: k.copies }, { folder: k.w.folder, readFolders: [top] }, { folder: k.w.folder, readFolders: [k.copies] }, { folder: k.w.folder, writeFolders: [top] }]) {
    const no = await k.w.start({ sessionId: SESSION2, ...o })
    assert.ok(!no.ok, JSON.stringify(o))
  }
  fs.renameSync(top, `${top}-was`)
  fs.symlinkSync(k.repo, top)
  assert.ok(!(await k.w.back()).ok)
  fs.rmSync(top)
  fs.renameSync(`${top}-was`, top)
  assert.equal(k.w.docker.calls.filter((c) => c[0] === "run").length, boxes)
  assert.ok((await k.w.back()).ok)
})

test("TS-7: the project's list is the real folder's as the session began, committed or not; nothing the session or anybody makes of it later counts", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  lay(k.repo, { ".nebrio/protected": "LICENSE\n/db/\nreadme.txt\n" })
  const list = { kind: "read", lines: ["LICENSE", "/db/", "readme.txt"] }
  const top = await k.begin(SESSION)
  assert.deepEqual(k.w.record().protectedList, list)
  lay(top, { ".nebrio/protected": "" })
  commit(top, "Take the list away")
  lay(k.repo, { ".nebrio/protected": null })
  await k.w.end()
  await k.w.restart()
  await k.w.back()
  assert.deepEqual(k.w.record().protectedList, list)
  // It is written where no container can.
  for (const m of k.w.docker.containers.get(k.w.box().name)!.Mounts) assert.ok(!path.join(k.w.state, "sealed", `${SESSION}.json`).startsWith(`${m.Source}/`), m.Source)
})

test("TS-7: a list that can't be read is noted as that, never as none", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { files: { ".nebrio/protected": "x\n".repeat(300) } })
  await k.begin(SESSION)
  assert.equal(k.w.record().protectedList.kind, "unreadable")
})

test("a folder without a repository or a commit, one too large, one that is closed to sessions, and a files piece that fails: said why, and nothing is left", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { extra: { room: { gb: 400 } } })
  const { projects, home, other } = k.w
  const [empty, big, closed] = [path.join(projects, "empty"), path.join(projects, "big"), path.join(home, ".ssh", "keys")]
  fs.mkdirSync(path.join(empty, ".git", "objects"), { recursive: true })
  fs.writeFileSync(path.join(empty, ".git", "HEAD"), "ref: refs/heads/main\n")
  fs.mkdirSync(big)
  repository(big, { "a.bin": "x".repeat(9000) })
  fs.mkdirSync(closed, { recursive: true })
  repository(closed, { id: "KEY" })
  const no = async (folder: string): Promise<any> => {
    const a = await k.w.start({ folder, onCopy: true })
    assert.ok(!a.ok, folder)
    assert.equal(k.w.record(), undefined)
    assert.ok(!fs.existsSync(k.copies) || fs.readdirSync(k.copies).length === 0, folder)
    return a.refused
  }
  for (const f of [other, empty]) assert.deepEqual([(await no(f)).cause, (await no(f)).says], ["invalid", SAYS.copy.nothingToCopy])
  // Where the history lies in a repository around it.
  const [outer, inner] = [path.join(projects, "outer"), path.join(projects, "outer", "vendor", "lib")]
  fs.mkdirSync(outer)
  repository(outer, { "a.txt": "a\n" })
  lay(inner, { ".git": "gitdir: ../../.git/modules/vendor/lib\n", "b.txt": "b\n" })
  const { cause, says, field } = sample("session.start.answer~cannot-copy").refused
  assert.deepEqual([(await no(inner)).cause, (await no(inner)).says, (await no(inner)).field], [cause, says, field])
  const large = await no(big)
  assert.deepEqual([large.cause, large.limit, large.limitUnit], ["too_large", 4000, "bytes"])
  assert.equal((await no(closed)).cause, "forbidden")
  const real = k.w.work.copy.bind(k.w.work)
  for (const [copy, says] of [
    [async () => ({ r: "failed", why: "disk_full" }), SAYS.copy.diskFull], [async () => { throw new Error("x") }, SAYS.copy.failed],
    [async () => ({ r: "made", real: "/x", inside: "", beganAtCommit: "a".repeat(40), files: 1, bytes: 1, submodules: 0, pointers: 0, closed: [] }), SAYS.copy.failed],
  ] as const) {
    but(k, { copy })
    assert.equal((await no(k.repo)).says, says)
  }
  but(k, { copy: real })
  // One that can't be started drops the copy it was given.
  k.w.docker.failWhen = (a) => a[0] === "run"
  await no(k.repo)
})

test("the server killed while a copy was made leaves nothing of it; one that somebody worked in is kept, and its end finished", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  fs.mkdirSync(path.join(k.copies, SESSION), { recursive: true, mode: 0o700 })
  fs.chmodSync(k.copies, 0o700)
  lay(path.join(k.copies, SESSION, "copy"), { half: "x" })
  await k.w.restart()
  assert.deepEqual(fs.readdirSync(k.copies), [])
  const top = await k.begin(SESSION)
  lay(top, { "new.txt": "work\n", ".envrc": "export CHOIR_PITCH=442\n" })
  await k.w.restart({ gone: true, while: () => k.w.docker.containers.clear() })
  assert.equal(fs.readFileSync(path.join(top, "new.txt"), "utf8"), "work\n")
  // Nothing is set aside from a copy: it is all work to be looked at, and named by the look.
  assert.ok(fs.existsSync(path.join(top, ".envrc")))
  assert.deepEqual([k.w.record().setAside, k.w.record().look.kind, left(k).kind], [[], "found", "kept"])
})

test("PROTOCOL §11.1: where a copy lies is known for each id that worked in it: running, after `/clear`, ended, over a restart, and thrown away", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  await k.begin(SESSION)
  const lies = () => Promise.all([SESSION, SESSION2, "4e1c9d95-9d76-4c41-ad76-3a9e9f4f5a07"].map((id) => k.w.sealed.isolatedSessions.copyLiesWith(id)))
  assert.deepEqual(await lies(), [SESSION, undefined, undefined])
  await k.w.clear(SESSION, SESSION2)
  assert.deepEqual(await lies(), [SESSION, SESSION, undefined])
  await k.w.end(SESSION2)
  await k.w.restart()
  assert.deepEqual(await lies(), [SESSION, SESSION, undefined])
  fs.rmSync(path.join(k.copies, SESSION), { recursive: true })
  await k.w.restart()
  assert.deepEqual(await lies(), [SESSION, SESSION, undefined])
})

test("a conversation that goes on under another id has the same copy, and one container at a time has it", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const top = await k.begin(SESSION)
  lay(top, { "new.txt": "1\n" })
  await k.w.restart()
  await k.w.clear(SESSION, SESSION2)
  assert.deepEqual(k.w.record(SESSION2).copy, k.w.record().copy)
  await k.w.end(SESSION2)
  assert.deepEqual([k.w.record(SESSION2).writeFolder, k.w.record(SESSION2).protectedList], [k.w.record(SESSION).writeFolder, k.w.record(SESSION).protectedList])
  assert.ok((await k.w.back(SESSION2)).ok)
  assert.ok(!(await k.w.back(SESSION)).ok)
  assert.equal((await k.works())[SESSION].kind, "running")
})

test("with less reach on a copy: only the copy is mounted, its card has both, and it is as closed under another id", TIMEOUT, async (t) => {
  for (const less of [NO_INTERNET, NARROW("pypi.org")]) {
    const k = await oldCopies(t)
    const r = await k.w.begin({ folder: k.repo, onCopy: true, network: "less", less })
    assert.ok(!k.w.docker.containers.get(k.w.box().name)!.Mounts.some((m) => !apart(m.Source, k.repo)))
    lay(r.folder, { "readme.txt": "Changed\n" })
    await k.w.clear(SESSION, SESSION2)
    await k.w.end(SESSION2)
    for (const id of [SESSION, SESSION2]) {
      const rec = k.w.record(id)
      assert.deepEqual([rec.less, rec.copy.real], [less, k.repo])
    }
    assert.equal(left(k, SESSION2).kind, "kept")
  }
})

test("what wasn't committed is kept as a patch, with nothing in it of a closed file: how much stands on the card, and only the owner reads it", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const top = await k.begin(SESSION)
  lay(top, { "photos/sort.py": "print(2)\n" })
  commit(top, "Committed, so not in it")
  lay(top, { "readme.txt": "UNCOMMITTED\n", "new.txt": "NEW\n", "photos/list.txt": null, ".env": "KEY=SECRET\n" })
  await k.w.end()
  const text = fs.readFileSync(patchOf(k), "utf8")
  const l = left(k)
  assert.deepEqual([l.kind, l.files, l.bytes, l.keptUntil], ["kept", 3, Buffer.byteLength(text), l.at + 7 * DAY])
  assert.equal(fs.statSync(patchOf(k)).mode & 0o777, 0o600)
  assert.equal(k.w.record().patchSha256, createHash("sha256").update(text).digest("hex"))
  for (const part of ["+UNCOMMITTED", "+NEW", "photos/list.txt"]) assert.ok(text.includes(part), part)
  for (const part of ["SECRET", "print(2)"]) assert.ok(!text.includes(part), part)
  // Seven days, and gone into again it is part of the work once more.
  await k.later(7 * DAY)
  await until(() => !fs.existsSync(patchOf(k)))
  assert.ok((await k.w.back()).ok)
  assert.equal(k.w.record().leftWork, undefined)
  lay(top, { "more.txt": "y\n" })
  await k.w.end()
  assert.equal(left(k).files, 4)
  assert.ok(fs.existsSync(patchOf(k)))
})

test("what can't be in the patch is never passed over: each reason in its words, the copy stays, and the end is finished all the same", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { extra: { copyLimits: { patch: 5000 } } })
  const real = k.w.work.patch.bind(k.w.work)
  const cases: [Files, string | undefined, RegExp | undefined, unknown?][] = [
    [{}, undefined, undefined],
    [{ ".env": "KEY=1\n" }, "unreadable", /\.env/],
    [{ "big.txt": "a line\n".repeat(200_000) }, "too_large", /more than the 0\.0 MB a patch may have/],
    [{ "new.txt": "x\n" }, "disk_full", /^The disk is full/, async () => ({ r: "failed", why: "disk_full" })],
    [{ "new.txt": "x\n" }, "unreadable", /./, async () => ({ r: "failed", why: "unreadable" })],
    [{ "new.txt": "x\n" }, "unreadable", /./, async () => { throw new Error("x") }],
    [{ "new.txt": "x\n" }, "unreadable", /./, async () => ({ r: "gone" })],
  ]
  for (const [i, [files, why, says, patch]] of cases.entries()) {
    const id = `0b8f6a62-6a43-4f1e-9a43-0d6b6c1d2f0${i}`
    but(k, { patch: patch ?? real })
    const top = await k.begin(id)
    lay(top, files)
    await k.w.end(id)
    const l = left(k, id)
    assert.deepEqual([l.kind, l.why], why === undefined ? ["nothing_left", undefined] : ["not_kept", why], String(i))
    if (says) assert.match(l.says, says)
    assert.ok(!fs.existsSync(patchOf(k, id)))
    assert.ok(fs.existsSync(top))
    assert.notEqual(k.w.record(id).look.kind, "looking")
  }
})

test("the patch is made before anything else is done at the end, with no container on the copy; cut off in between, the next start of the server makes it", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const real = k.w.work.patch.bind(k.w.work)
  const seen: string[] = []
  but(k, { patch: async () => {
    seen.push(`${k.w.record().look.kind} ${k.w.docker.names().filter((n) => n === `nebrio-box-${SESSION}`).length} ${k.w.record().leftWork}`)
    return { r: "failed", why: "stopped" }
  } })
  const top = await k.begin(SESSION)
  lay(top, { "new.txt": "x\n" })
  await k.w.end()
  assert.deepEqual([seen[0], k.w.record().leftWork], ["looking 0 undefined", undefined])
  but(k, { patch: real })
  // What an earlier try wrote and never noted is made again.
  fs.writeFileSync(patchOf(k), "half")
  await k.w.restart()
  await until(() => k.w.record().leftWork !== undefined)
  assert.deepEqual([left(k).kind, left(k).files], ["kept", 1])
  assert.ok(fs.readFileSync(patchOf(k), "utf8").includes("+x"))
})

test("in the real folder: how many files aren't committed, only those of the session's own folder, and nothing is said where that can't be told", TIMEOUT, async (t) => {
  const k = await oldCopies(t)
  const id = (i: number): string => `0b8f6a62-6a43-4f1e-9a43-0d6b6c1d2f0${i}`
  const run = async (i: number, folder: string, work: () => void): Promise<any> => {
    await k.w.begin({ sessionId: id(i), folder })
    work()
    await k.w.end(id(i))
    return left(k, id(i))
  }
  const git = all(path.join(k.repo, ".git"))
  assert.deepEqual(await run(0, k.repo, () => {}), { kind: "nothing_left" })
  assert.deepEqual(await run(1, k.repo, () => lay(k.repo, { "new.txt": "x\n", "readme.txt": "y\n" })), { kind: "in_folder", files: 2 })
  assert.deepEqual(await run(2, path.join(k.repo, "photos"), () => lay(k.repo, { "photos/list.txt": "y\n" })), { kind: "in_folder", files: 1 })
  assert.equal(await run(3, k.w.other, () => {}), undefined)
  assert.deepEqual(all(path.join(k.repo, ".git")), git)
})
