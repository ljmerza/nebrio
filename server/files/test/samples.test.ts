/** What is said and how it is shaped, against the contract's own samples: asked for as an app does, compared letter for letter. */
import { after, before, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { countWords, fileRefused, LEADS_OUT, sizeWords, type WhyMore } from "../src/words.ts"
import { FILES, GB } from "../src/values.ts"
import { GitMaker } from "./changes/git-maker.ts"
import { makeWorld, sample, type LiveClient, type World } from "./helpers/world.ts"

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(40, 1)])

test("each reason a file stays closed is said and shaped as its sample has it", () => {
  const rows: [string, Parameters<typeof fileRefused>[0], WhyMore, string?][] = [
    ["files.open.answer~mac-switch-off", "mac_switch_off", { place: "Documents" }], ["files.open.answer~gone", "gone", {}], ["files.open.answer~is-folder", "is_folder", {}],
    ["files.open.answer~no-permission", "no_permission", {}], ["files.open.answer~not-folder", "not_folder", {}], ["files.open.answer~out-of-reach", "out_of_reach", {}],
    ["files.open.answer~private-place", "private_place", {}], ["files.open.answer~secret-file", "telling_name", {}], ["files.open.answer~ask-first", "ask_first", {}],
    ["files.open.answer~swapped", "swapped", {}], ["files.open.answer~too-big", "too_big", { size: 60 * GB }], ["files.open.answer~not-kept", "not_kept", {}],
    ["files.view_private.answer~not-a-picture", "no_picture", {}], ["files.view_private.answer~out-of-reach", "out_of_reach", {}, LEADS_OUT],
    ["files.list.answer~ask-first", "ask_first", { of: "folder" }], ["changes.follow.answer~ask-first", "ask_first", { of: "folder" }], ["changes.diff.answer~file-refused", "telling_name", {}],
  ]
  for (const [name, why, more, says] of rows) assert.deepEqual(fileRefused(why, more, says), sample(name).refused, name)
  assert.deepEqual([sizeWords(FILES.downloadBytes + 1), sizeWords(FILES.viewBytes), sizeWords(999), countWords(39_208)], ["2 GB", "32 MB", "999 bytes", "39,208"])
})

describe("asked for as an app does", { timeout: 60_000 }, () => {
  let w: World
  let c: LiveClient
  let g: GitMaker
  const keys = (o: object) => Object.keys(o).sort()
  before(async () => {
    w = await makeWorld({ web: true })
    c = await w.live()
    g = GitMaker.init(path.join(w.projects, "choirbook"))
    const begun = { "altos.txt": "Ann\n", "bin.so": Buffer.from([0x7f, 0x45, 0x00, 0xd2, 0x31]), ".env": "ORGAN_PIN=20\n", "src/pages.ts": "export const pages = 48\n", "docs/printer.md": "# Printer\nTray one: A4.\nTray two: A5.\nWarm up first.\nBoth sides.\nStaple left.\nCount twice.\n" }
    g.begin(begun)
    fs.writeFileSync(path.join(g.root, "bin.so"), Buffer.from([0x7f, 0x45, 0x00, 0x00, 0xd2, 0x32]))
    fs.writeFileSync(path.join(g.root, ".env"), "ORGAN_PIN=21\n")
    fs.mkdirSync(path.join(g.root, "data"))
    fs.writeFileSync(path.join(g.root, "data/big.csv"), "ann,alto,row 2\n".repeat(10_000))
  })
  after(() => w.close())

  test("comparisons: binary, closed, cut, unchanged, and a commit that isn't there", async () => {
    const diff = (p: string, side: unknown = { kind: "uncommitted" }) => c.ask("changes.diff", { target: { kind: "folder", folder: g.root }, folder: g.root, path: p, side })
    const closed = (await diff(".env")).ok
    assert.deepEqual(closed, sample("changes.diff.answer~closed").ok)
    const same = (await diff("src/pages.ts")).ok
    assert.deepEqual(same, sample("changes.diff.answer~unchanged").ok)
    const binary = (await diff("bin.so")).ok
    assert.deepEqual([keys({ ...binary, mime: "" }), binary.kind, binary.sizeBefore, binary.sizeAfter], [keys(sample("changes.diff.answer~binary").ok), "binary", 5, 6])
    const cut = (await diff("data/big.csv")).ok
    assert.deepEqual([keys(cut), cut.cut, cut.totalLines], [keys(sample("changes.diff.answer~cut").ok), true, 10_000])
    assert.deepEqual((await diff("altos.txt", { kind: "commit", commit: "0".repeat(40) })).refused, sample("changes.diff.answer~gone").refused)
  })

  test("following: the fifth page, a session that is gone, and the end of one", async () => {
    const at = (n: number) => {
      const p = path.join(w.projects, `p${n}`)
      fs.mkdirSync(p, { recursive: true })
      return { target: { kind: "folder", folder: p } }
    }
    for (let n = 0; n < 4; n++) assert.ok((await c.ask("changes.follow", at(n))).ok)
    const often = (await c.ask("changes.follow", at(4))).refused
    const s = sample("changes.follow.answer~wait-first").refused
    assert.deepEqual([often.cause, often.says, often.retry], [s.cause, s.says, s.retry])
    assert.deepEqual((await c.ask("changes.unfollow", at(0))).ok, sample("changes.unfollow.answer").ok)
    assert.deepEqual((await c.ask("changes.follow", { target: { kind: "session", sessionId: "nobody" } })).refused, sample("changes.follow.answer~gone").refused)
  })

  test("files: a picture and one too big to look at; a new project, and one with a bad name; a web link", async () => {
    fs.writeFileSync(path.join(g.root, "cover.png"), PNG)
    const p = (await c.ask("files.open", { path: path.join(g.root, "cover.png") })).ok
    assert.ok(keys(sample("files.open.answer~picture").ok).every((k) => k in p), JSON.stringify(p))
    const big = path.join(g.root, "big.log")
    fs.writeFileSync(big, Buffer.alloc(FILES.viewBytes + 1, "one line\n"))
    const s = sample("files.open.answer~too-big-to-view").ok
    const b = (await c.ask("files.open", { path: big })).ok
    assert.deepEqual({ ...b, etag: "" }, { ...s, size: FILES.viewBytes + 1, etag: "" })
    fs.rmSync(big)
    assert.deepEqual((await c.ask("folders.create_project", { name: "concert-tickets" })).ok, { path: path.join(w.projects, "concert-tickets") })
    assert.deepEqual((await c.ask("folders.create_project", { name: "a/b" })).refused, sample("folders.create_project.answer~bad-name").refused)
    fs.mkdirSync(path.join(g.root, "site"))
    const l = await c.ask("web.open", { target: { kind: "folder", path: path.join(g.root, "site") } })
    assert.match(l.ok?.url ?? JSON.stringify(l), /^https:\/\/127\.0\.0\.1:\d+\/w\/[^/]+\/$/)
    assert.deepEqual(keys(l.ok), keys(sample("web.open.answer").ok))
  })
})
