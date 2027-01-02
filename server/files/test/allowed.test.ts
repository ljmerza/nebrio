/** The yes for a folder beside the projects (PROTOCOL §6.7, SAFETY CS-39): asked for by whoever wants to look, kept, listed, taken back. */
import { after, before, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { makeWorld, sample, type LiveClient, type World } from "./helpers/world.ts"

describe("folders with a yes of their own", { timeout: 120_000 }, () => {
  let w: World
  let phone: LiveClient
  let songs: string
  before(async () => {
    w = await makeWorld()
    phone = await w.live()
    songs = path.join(w.home, "songs")
    await fsp.mkdir(path.join(songs, "spring"), { recursive: true })
    await fsp.writeFile(path.join(songs, "spring", "first.md"), "- a")
    await fsp.writeFile(path.join(w.home, "loose.md"), "x")
    w.places.push({ folder: songs })
  })
  after(async () => {
    await w.close()
  })
  const kept = () => w.storage.settings.allowedFolders()
  const file = () => path.join(songs, "spring", "first.md")
  const allow = async (p: string) => {
    const asked = await phone.ask("folders.allow", { path: p })
    assert.equal(asked.refused?.cause, "needs_confirmation", JSON.stringify(asked))
    return { says: asked.refused.confirmation.says, answer: await phone.ask("folders.allow", { path: p, confirmed: [asked.refused.confirmation.id] }) }
  }

  test("the first look is refused, the question names the folder, and with the yes every device sees it", async () => {
    assert.deepEqual((await phone.ask("files.open", { path: file() })).refused, sample("files.open.answer~ask-first").refused)
    const { says, answer } = await allow(file())
    assert.equal(says, sample("folders.allow.answer~needs-confirmation").refused.confirmation.says.replace("/home/priya/songs", songs))
    assert.deepEqual(answer.ok, { folder: songs, already: false })
    assert.deepEqual(kept(), [{ folder: songs, since: w.clock.now(), deviceName: "Test phone" }])
    assert.deepEqual(w.told, [w.devices[0]!.deviceId])
    const tablet = await w.live(await w.addDevice("Tablet 2"))
    assert.equal((await tablet.ask("files.open", { path: file() })).ok.kind, "text")
    const list = await tablet.ask("files.list", { path: path.join(songs, "spring"), hidden: false, foldersOnly: false })
    assert.deepEqual(list.ok.crumbs.map((c: { name: string }) => c.name), ["songs", "spring"])
    // Asked for again, nothing is asked and nobody is told.
    assert.deepEqual((await tablet.ask("folders.allow", { path: songs })).ok, { folder: songs, already: true })
    assert.equal(w.told.length, 1)
  })

  test("no yes is offered for home, for a file right in it, for what is closed, nor for anything outside", async () => {
    for (const p of [w.home, path.join(w.home, "loose.md"), path.join(w.home, ".ssh"), path.join(songs, ".env"), "/etc"]) {
      const a = await phone.ask("folders.allow", { path: p })
      assert.deepEqual([a.refused?.cause, a.refused?.file?.why], ["file_refused", "kept_shut"], p)
    }
    assert.equal(kept().length, 1)
  })

  test("without a yes choosing a folder shows names of folders, and home nothing else", async () => {
    const names = await phone.ask("files.list", { root: "home", hidden: false, foldersOnly: true })
    assert.ok(names.ok.entries.some((e: { name: string }) => e.name === "songs"))
    assert.ok(names.ok.entries.every((e: { kind: string }) => e.kind === "folder"))
    assert.equal((await phone.ask("files.list", { root: "home", hidden: false, foldersOnly: false })).refused.file.why, "kept_shut")
  })

  test("a yes for a wider folder takes the place of those in it; one for a folder whose name begins alike doesn't", async () => {
    await fsp.mkdir(path.join(w.home, "choir", "book"), { recursive: true })
    await fsp.mkdir(path.join(w.home, "choirs"))
    for (const f of ["choir/book", "choirs", "choir"]) assert.ok((await allow(path.join(w.home, f))).answer.ok)
    assert.deepEqual(kept().map((f) => path.relative(w.home, f.folder)), ["choir", "choirs", "songs"])
  })

  test("taken back it is closed at the next look, and taking it back again changes nothing", async () => {
    const before = w.told.length
    assert.deepEqual((await phone.ask("folders.take_back", { folder: songs })).ok, { done: true, already: false })
    assert.equal((await phone.ask("files.open", { path: file() })).refused.file.why, "ask_first")
    assert.deepEqual((await phone.ask("folders.take_back", { folder: songs })).ok, { done: true, already: true })
    assert.equal(w.told.length, before + 1)
  })

  test("a hundred is the end of it", async () => {
    await w.allow(...Array.from({ length: 100 }, (_, i) => path.join(w.home, `f-${i}`)))
    const a = await phone.ask("folders.allow", { path: songs })
    assert.deepEqual([a.refused.cause, a.refused.says], ["forbidden", "100 folders are open to your devices already. Take one of them back first."])
    assert.equal(w.badReplies.length, 0)
  })
})
