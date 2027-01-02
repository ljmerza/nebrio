/** What's new, read as text from the place updates come from, kept, and answered from what is kept when that place can't be reached. */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import type { StateFolder } from "../../storage/src/index.ts"
import { HOUR, NOTES_ANSWER_MS } from "../src/numbers.ts"
import { ReleaseNotes } from "../src/upkeep/release-notes.ts"
import type { PublishedNote } from "../src/upkeep/releases.ts"
import { FakeTime, sample, settle, storageAt, tempDir, until } from "./kit.ts"
import { FakeGithub, HOME } from "./release-kit.ts"

const LIMIT = { timeout: 60_000 }
const AT = Date.UTC(2026, 11, 13)
const note = (version: string, markdown = `- ${version}`): PublishedNote => ({ version, at: AT, markdown })
const UNREACHED = sample("release.notes.answer~unavailable").ok.unavailable

async function kit(t: { after(fn: () => void): void }) {
  const root = tempDir(t, "notes")
  const time = new FakeTime()
  const storage = await storageAt(join(root, "state"), time)
  const k = { looks: 0, result: [note("1.5.0"), note("1.10.0", "- new"), note("1.4.0")] as PublishedNote[] | null, gate: null as Promise<void> | null }
  const source = { notes: async () => (k.looks++, await k.gate, k.result && [...k.result]) }
  const make = (folder: StateFolder = storage.folder) => new ReleaseNotes({ folder, source, clock: time, timer: time })
  return { root, time, storage, k, make, n: make(), file: (of: string) => join(root, "state", "release-notes", `${of}.json`) }
}
const versions = (r: { notes: { version: string }[] }) => r.notes.map((x) => x.version)

test("newest first, since the version asked about, which isn't among them; server and app have one number and one page", LIMIT, async (t) => {
  const { n, time } = await kit(t)
  assert.deepEqual(await n.read("server"), { notes: [["1.10.0", "- new"], ["1.5.0", "- 1.5.0"], ["1.4.0", "- 1.4.0"]].map(([version, markdown]) => ({ version, at: AT, markdown, cut: false })), readAt: time.now() })
  assert.deepEqual(versions(await n.read("server", "1.4.0")), ["1.10.0", "1.5.0"])
  assert.deepEqual(versions(await n.read("server", "4.0.0")), [])
  assert.deepEqual(versions(await n.read("app", "1.5.0")), ["1.10.0"])
  assert.equal((await n.read("app", "whatever")).notes.length, 3, "a version that can't be compared leaves nothing out")
})

test("fetched once for many who ask, kept, and used again after a restart until an hour has gone", LIMIT, async (t) => {
  const e = await kit(t)
  let go!: () => void
  e.k.gate = new Promise((r) => (go = r))
  const all = Promise.all([e.n.read("server"), e.n.read("app"), e.n.read("server")])
  go()
  await all
  assert.equal(e.k.looks, 1)
  const kept = JSON.parse(readFileSync(e.file("server"), "utf8"))
  assert.deepEqual([kept.format, kept.of, kept.notes[0], kept.fetchedAt], [1, "server", { version: "1.10.0", at: AT, markdown: "- new" }, e.time.now()])
  assert.equal(statSync(e.file("server")).mode & 0o777, 0o644)
  await e.make().read("server")
  assert.equal(e.k.looks, 1)
  await e.time.advance(HOUR)
  await e.make().read("server")
  assert.equal(e.k.looks, 2)
})

test("a page that can't be reached is said in the sample's words, with what is kept", LIMIT, async (t) => {
  const e = await kit(t)
  const readAt = e.time.now()
  await e.n.read("server")
  await e.time.advance(HOUR)
  e.k.result = null
  const r = await e.n.read("server", "1.5.0")
  assert.deepEqual([versions(r), r.readAt, r.unavailable], [["1.10.0"], readAt, UNREACHED])
  rmSync(e.file("server"))
  assert.deepEqual(await e.make().read("server"), { notes: [], readAt: e.time.now(), unavailable: UNREACHED })
})

test("a page or a disk that doesn't answer in time doesn't hold the phone up; what comes late is there for the next who asks", LIMIT, async (t) => {
  for (const slow of ["page", "disk"]) {
    const e = await kit(t)
    let go!: () => void
    const held = new Promise<void>((r) => (go = r))
    if (slow === "page") e.k.gate = held
    let first = slow === "disk"
    const folder = new Proxy(e.storage.folder, {
      get(f, k) {
        const v = Reflect.get(f, k, f) as unknown
        if (k === "readFile" && first) return async (rel: string) => ((first = false), await held, f.readFile(rel))
        return typeof v === "function" ? v.bind(f) : v
      },
    })
    const n = e.make(folder)
    let got: Awaited<ReturnType<ReleaseNotes["read"]>> | null = null
    const asked = n.read("server").then((r) => (got = r))
    await settle()
    await e.time.advance(NOTES_ANSWER_MS - 1)
    assert.equal(got, null, slow)
    await e.time.advance(1)
    assert.equal((await asked).unavailable, UNREACHED, slow)
    go()
    await until(() => existsSync(e.file("app")), 5000, "the notes to be kept")
    assert.equal((await n.read("server")).notes.length, 3, slow)
  }
})

test("a damaged, foreign or linked file of notes is as good as none", LIMIT, async (t) => {
  const e = await kit(t)
  const now = e.time.now()
  mkdirSync(join(e.root, "state", "release-notes"), { recursive: true })
  const good = { format: 1, of: "server", notes: [], fetchedAt: now }
  const texts = ["{", "[]", ...[{ format: 2 }, { of: "app" }, { fetchedAt: now + 9e9 }, { notes: [{ version: 5 }] }].map((x) => JSON.stringify({ ...good, ...x }))]
  for (const text of texts) {
    writeFileSync(e.file("server"), text)
    assert.equal((await e.make().read("server")).notes.length, 3, text)
  }
  rmSync(e.file("server"))
  writeFileSync(join(e.root, "elsewhere.json"), "{}")
  symlinkSync(join(e.root, "elsewhere.json"), e.file("server"))
  assert.equal((await e.make().read("server")).notes.length, 3)
  assert.equal(readFileSync(join(e.root, "elsewhere.json"), "utf8"), "{}")
})

test("NS-26: passed on as the text they are, with what hides in them shown, cut at 20,000 characters, twenty at most", LIMIT, async (t) => {
  const e = await kit(t)
  const page = "<script>alert(1)</script>\n![x](https://bad.example/p.png)\n[Update now](https://bad.example)\n\n\tcode "
  e.k.result = [note("2.0.0", `${page}\u202Eevil\u200B\x1b[31m\r\nend`), note("1.9.0", "é😀".repeat(15_000)), ...Array.from({ length: 30 }, (_, i) => note(`1.0.${i}`))]
  const r = await e.n.read("server")
  assert.equal(r.notes.length, 20)
  assert.equal(r.notes[0]!.markdown, `${page}⟨U+202E⟩evil⟨U+200B⟩⟨U+001B⟩[31m\nend`)
  const long = r.notes[1]!
  assert.ok(long.cut && long.markdown.length <= 20_000 && long.markdown.length > 19_990 && long.markdown.isWellFormed())
  assert.deepEqual((await e.make().read("server")).notes, r.notes, "the same from what is kept")
})

test("NS-26: they come from the project's own releases, without drafts, previews and the older program's", LIMIT, async () => {
  const g = new FakeGithub()
  const assets = [{ name: "nebrio-host-1.0.0.tar.gz" }, { name: "nebrio-release.json" }]
  g.list = [
    { tag_name: "v2.9.4", published_at: "2026-11-30T09:00:00Z", body: "The older Nebrio.", assets: [{ name: "nebrio-v2.9.4.json" }] },
    { tag_name: "v2.8.1", body: "The same." },
    { assets, tag_name: "v1.6.0", published_at: "2026-12-13T09:00:00Z", body: "## New" },
    { assets, tag_name: "v1.7.0-rc.1", prerelease: true, body: "early" },
    { assets, tag_name: "v1.8.0", draft: true, body: "not yet" },
    { assets, tag_name: "nightly", body: "?" },
    { assets, tag_name: "v1.5.0", published_at: "nonsense", body: null },
  ]
  assert.deepEqual(await g.source.notes(), [{ version: "1.6.0", at: Date.UTC(2026, 11, 13, 9), markdown: "## New" }, { version: "1.5.0", markdown: "" }])
  assert.deepEqual(g.asked, [`https://api.github.com/repos/${HOME.repository}`, `https://api.github.com/repos/${HOME.repository}/releases?per_page=50`])
  for (const list of [{ a: 1 }, "x".repeat(9_000_000)]) {
    g.list = list
    assert.equal(await g.source.notes(), null)
  }
  g.list = []
  g.number = 4
  assert.equal(await g.source.notes(), null, "another repository's")
})
