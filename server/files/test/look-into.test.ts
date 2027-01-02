/** How far one yes to looking may reach (PROTOCOL §6.4, SAFETY VS-10): the folder of what is asked about, and never one with something closed in it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import { Judge } from "../src/judge.ts"
import { looksInto } from "../src/look-into.ts"
import { LOOK_INTO } from "../src/values.ts"
import { removeScratch, scratch } from "./helpers/world.ts"

async function world(run: (w: { root: string; home: string; judge: Judge; put(file: string): Promise<string> }) => Promise<void>): Promise<void> {
  const root = await fs.realpath(await scratch())
  const home = path.join(root, "home")
  await fs.mkdir(home)
  const judge = new Judge({ home, settings: () => ({ projectsFolder: path.join(home, "code"), allowedFolders: [] }), workedIn: () => [], privatePlaces: [path.join(home, ".claude")] })
  const put = async (file: string) => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, "sand")
    return file
  }
  try {
    await run({ root, home, judge, put })
  } finally {
    await removeScratch(root)
  }
}

test("a file's folder, or the folder itself that is listed or searched, wherever a link led", () => world(async ({ root, home, judge, put }) => {
  const file = await put(path.join(root, "shared", "tides", "march.txt"))
  const tides = path.dirname(file)
  assert.deepEqual(await looksInto(judge, file, { reads: true }), { within: tides, tooWide: false })
  assert.deepEqual(await looksInto(judge, tides, { reads: true }), { within: tides, tooWide: false })
  await fs.symlink(tides, path.join(home, "sea"))
  assert.deepEqual(await looksInto(judge, path.join(home, "sea", "march.txt"), { reads: true }), { within: tides, tooWide: false })
  assert.equal(await looksInto(judge, path.join(tides, "april.txt"), { reads: true }), null, "not there")
  assert.equal(await looksInto(judge, "tides/march.txt", { reads: true }), null, "from nowhere")
}))

test("home and what home lies in are too wide, for a file right in them too", () => world(async ({ root, home, judge, put }) => {
  await put(path.join(home, "list.txt"))
  for (const p of [home, path.join(home, "list.txt"), root, "/"]) assert.equal((await looksInto(judge, p, { reads: true }))?.tooWide, true, p)
}))

test("VS-10: never a closed place, a secret's name, or a program's own folder under a dot; a session's own folder there is its own", () => world(async ({ root, home, judge, put }) => {
  const own = path.join(home, ".knots")
  for (const p of [path.join(home, ".ssh", "config"), path.join(home, ".claude", "x"), path.join(root, "shared", ".env"), path.join(root, "copy", ".aws", "config"), path.join(own, "bowline.md")]) {
    await put(p)
    assert.equal(await looksInto(judge, p, { reads: true }), null, p)
  }
  assert.equal(await looksInto(judge, "/etc/hostname", { reads: true }), null)
  assert.deepEqual(await looksInto(judge, path.join(own, "bowline.md"), { reads: true, own }), { within: own, tooWide: false })
  assert.equal(await looksInto(judge, path.join(own, "bowline.md"), { reads: true, own: home }), null, "home as the session's folder opens nothing under a dot")
  await fs.symlink(path.join(home, ".ssh", "config"), path.join(root, "shared", "notes"))
  assert.equal(await looksInto(judge, path.join(root, "shared", "notes"), { reads: true }), null, "by its link")
}))

test("a search counts for all that lies beneath: one secret's name deep down, or more than can be gone through, and the person is asked", () => world(async ({ root, judge, put }) => {
  const top = path.join(root, "shared")
  await put(path.join(top, "a", "b", "c", "plain.txt"))
  assert.equal((await looksInto(judge, top, { reads: true }))?.within, top)
  await put(path.join(top, "a", "b", "c", "id_ed25519"))
  assert.equal(await looksInto(judge, top, { reads: true }), null)
  assert.equal((await looksInto(judge, top, { reads: false }))?.within, top, "names alone are no secret")
  assert.equal((await looksInto(judge, path.join(top, "a", "b", "c", "plain.txt"), { reads: true }))?.within, path.join(top, "a", "b", "c"), "a file by its name is only itself")
  const wide = path.join(root, "wide")
  await fs.mkdir(wide)
  for (let i = 0; i <= LOOK_INTO.entries; i += 1000) await Promise.all(Array.from({ length: 1000 }, (_, k) => fs.writeFile(path.join(wide, `n${i + k}`), "")))
  assert.equal(await looksInto(judge, wide, { reads: true }), null)
}))
