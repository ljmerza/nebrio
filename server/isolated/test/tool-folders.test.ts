/** Unpacked packages in an old copy: a day after its end they go, for they come again from the lock file; nothing that may be anybody's work does. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { IDS, logged, oldCopies, type OldCopies } from "./helpers/old-copies.ts"
import { lay, type Files } from "../../box/test/helpers/repo.ts"
import { until } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const MINUTE = 60_000
const DAY = 24 * 3600_000
const { sort, look } = IDS
/** Unpacked packages as the tools leave them. */
const NODE: Files = { "node_modules/.package-lock.json": "{}\n", "node_modules/hedge-trim/index.js": "module.exports = 1\n" }
const PROJECT: Files = {
  ".gitignore": "node_modules/\n.venv\n/engine/target\n", "package-lock.json": "{}\n", "api/uv.lock": "version = 1\n", "engine/Cargo.lock": "version = 3\n",
  "docs/target/plan.txt": "aims\n", "docs/Cargo.lock": "version = 3\n", "kept/yarn.lock": "# yarn lockfile v1\n", "kept/.gitignore": "!node_modules/\n",
}
const has = (at: string, p: string): boolean => fs.existsSync(path.join(at, p))
const rested = (k: OldCopies) => until(() => logged(k, "tool_folders").length > 0)

test("a day after the end what a package tool unpacked beside a lock file goes, when the project ignores it; the copy, its work and what is said of it stay", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { files: PROJECT })
  const outside = path.join(k.w.home, "cache")
  lay(outside, { "big.bin": "x" })
  const at = await k.made(sort, {
    ...NODE, "node_modules/store": { link: outside }, "api/.venv/pyvenv.cfg": "home = /usr\n", "api/.venv/bin/python": { link: "/usr/bin/python3" },
    "engine/target/CACHEDIR.TAG": "Signature\n", "engine/target/debug/app": "x", "photos/sort.py": "print(2)\n",
  })
  const was = (await k.works())[sort]
  assert.equal(was.kind, "not_back")
  const { bytes } = (await k.read()).copies[0]
  await k.later(DAY - MINUTE)
  await new Promise((r) => setTimeout(r, 200))
  assert.ok(has(at, "node_modules"), "not before a day is over")
  await k.later(MINUTE)
  await rested(k)
  assert.deepEqual(["node_modules", "api/.venv", "engine/target"].map((p) => has(at, p)), [false, false, false])
  assert.deepEqual(["package-lock.json", "api/uv.lock", "engine/Cargo.lock", "photos/sort.py", "docs/target/plan.txt"].map((p) => has(at, p)), [true, true, true, true, true])
  assert.deepEqual(logged(k, "tool_folders"), [{ kind: "tool_folders", went: 3 }])
  assert.ok(has(outside, "big.bin"), "a link goes as a link")
  const now = await k.read()
  assert.deepEqual(now.copies[0].work, was)
  assert.ok(now.copies[0].bytes < bytes)
  // Once for each end: gone into and ended again, it is looked at anew.
  assert.ok((await k.w.back(sort)).ok)
  lay(at, NODE)
  await k.later(5 * DAY)
  await new Promise((r) => setTimeout(r, 200))
  assert.ok(has(at, "node_modules"), "never out of one that runs")
  await k.w.end(sort)
  await k.later(DAY)
  await until(() => !has(at, "node_modules"))
})

test("whatever isn't plainly a tool's stays: not ignored by the project, only by the copy, without a lock file or the tool's mark, with something of git's or of the session's in it, a link", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { files: { ...PROJECT, "tracked/yarn.lock": "# yarn lockfile v1\n", "tracked/node_modules/.yarn-integrity": "{}\n" } })
  const elsewhere = path.join(k.w.home, "theirs")
  lay(elsewhere, { ".package-lock.json": "{}\n", "a.js": "1\n" })
  const at = await k.made(look, {
    // The project's own list takes it back, or never named it.
    "kept/node_modules/.yarn-integrity": "{}\n", "docs/target/CACHEDIR.TAG": "x\n",
    // Only the copy ignores this one.
    "new/.gitignore": "target/\n", "new/Cargo.lock": "version = 3\n", "new/target/CACHEDIR.TAG": "x\n",
    // No lock file beside it; no mark in it.
    "lone/node_modules/.package-lock.json": "{}\n", "api/.venv/notes.txt": "mine\n",
    "node_modules": { link: elsewhere },
  })
  // A file of the session's in an ignored folder, put into git all the same.
  const two = await k.made(sort, { "engine/target/CACHEDIR.TAG": "x\n", "engine/target/mine.txt": "work\n" }, { commit: "Everything" })
  await k.later(2 * DAY)
  await new Promise((r) => setTimeout(r, 500))
  for (const p of ["kept/node_modules", "docs/target", "new/target", "lone/node_modules", "api/.venv", "node_modules", "tracked/node_modules"]) assert.ok(has(at, p), p)
  assert.ok(has(two, "engine/target/mine.txt"))
  assert.ok(has(elsewhere, "a.js"))
  assert.deepEqual(logged(k, "tool_folders"), [])
})

test("a project that is gone, or work that can't be read whole: nothing is taken out", TIMEOUT, async (t) => {
  const k = await oldCopies(t, { files: PROJECT })
  const at = await k.made(sort, NODE)
  fs.renameSync(k.repo, `${k.repo}-moved`)
  await k.later(2 * DAY)
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(has(at, "node_modules"))
  // It is there again: tried again some hours later, but its work can't be read whole.
  fs.renameSync(`${k.repo}-moved`, k.repo)
  const { work } = k.w
  const read = work.read.bind(work)
  let reads = 0
  work.read = (async (at: never) => {
    reads++
    return { ...(await read(at)), incomplete: { why: "time", says: "It took too long." } }
  }) as never
  await k.later(DAY / 4)
  await until(() => reads > 0)
  await new Promise((r) => setTimeout(r, 100))
  assert.ok(has(at, "node_modules"))
  work.read = read as never
  await k.later(DAY / 4)
  await until(() => !has(at, "node_modules"))
})
