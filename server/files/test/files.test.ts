/**
 * files.list, files.open and files.view_private as an app asks for them (CS-39 … CS-45).
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { makeWorld, sample, type World, type LiveClient } from "./helpers/world.ts"

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])

describe("files through the way in and the live core", { timeout: 120_000 }, () => {
  let w: World
  let app: LiveClient
  let orchard: string
  before(async () => {
    w = await makeWorld()
    app = await w.live()
    orchard = path.join(w.projects, "orchard")
    await fsp.mkdir(path.join(orchard, "src"), { recursive: true })
    await fsp.writeFile(path.join(orchard, "README.md"), "# Orchard\n\nImports CSVs.")
    await fsp.writeFile(path.join(orchard, ".env"), "API_KEY=hush-pear-1")
    await fsp.writeFile(path.join(orchard, ".env.example"), "API_KEY=")
    await fsp.mkdir(path.join(w.home, ".GnuPG"), { recursive: true })
    await fsp.writeFile(path.join(w.home, ".GnuPG", "pubring.kbx"), "made-up keys")
    await fsp.symlink(path.join(w.home, ".GnuPG"), path.join(orchard, "seals"))
  })
  after(async () => {
    await w.close()
  })

  test("CS-40, CS-42: an environment file is listed but locked (secret); its sample opens", async () => {
    const a = await app.ask("files.list", { path: orchard, hidden: true, foldersOnly: false })
    assert.ok(a.ok, JSON.stringify(a))
    const env = a.ok.entries.find((e: any) => e.name === ".env")
    assert.deepEqual(env.access, { open: false, why: "kept_shut" })
    assert.equal(env.size, 19, "its size and age are shown, as in the sample; never its contents")
    const example = a.ok.entries.find((e: any) => e.name === ".env.example")
    assert.deepEqual(example.access, { open: true })
    const names = a.ok.entries.map((e: any) => e.name)
    assert.deepEqual(names.slice(0, 2), ["seals", "src"], "folders first")
    const o = await app.ask("files.open", { path: path.join(orchard, ".env") })
    assert.deepEqual(o.refused, { cause: "file_refused", says: sample("files.open.answer~secret-file").refused.says, retry: "no", file: { why: "kept_shut" } })
    const s = await app.ask("files.open", { path: path.join(orchard, ".env.example") })
    assert.equal(s.ok.kind, "text")
    assert.equal(s.ok.text, "API_KEY=")
    // Whoever asks gets the same: the file never leaves by a link in a chat either.
    assert.equal(await w.piece.fileExists(path.join(orchard, ".env")), false)
    assert.equal(await w.piece.fileExists(path.join(orchard, ".env.example")), true)
  })

  test("hidden:false still lists dot-files (a locked file must not look missing) but hides dot-folders", async () => {
    await fsp.mkdir(path.join(orchard, ".cache"), { recursive: true })
    const a = await app.ask("files.list", { path: orchard, hidden: false, foldersOnly: false })
    const names = a.ok.entries.map((e: any) => e.name)
    assert.ok(names.includes(".env"))
    assert.ok(!names.includes(".cache"))
  })

  test("CS-41: a link named seals to the folder of GnuPG, written with capitals, is private", async () => {
    const o = await app.ask("files.open", { path: path.join(orchard, "seals", "pubring.kbx") })
    assert.equal(o.refused.cause, "file_refused")
    assert.equal(o.refused.file.why, "kept_shut")
    const l = await app.ask("files.list", { path: path.join(orchard, "seals"), hidden: true, foldersOnly: false })
    assert.equal(l.refused.file.why, "kept_shut")
    const listed = await app.ask("files.list", { path: orchard, hidden: true, foldersOnly: false })
    const e = listed.ok.entries.find((x: any) => x.name === "seals")
    assert.equal(e.link, true)
    assert.equal(e.access.open, false)
  })

  test("a folder with more than a listing holds: the first thousand by name, and how many there are", async () => {
    const gauges = path.join(w.projects, "gauges")
    await fsp.mkdir(gauges)
    // One reading for each quarter of an hour of twelve days: 1,152, and a folder that comes before them all.
    const readings = Array.from({ length: 12 * 24 * 4 }, (_, k) => `day-${1 + Math.floor(k / 96)}-quarter-${k % 96}.csv`)
    for (const name of readings) await fsp.writeFile(path.join(gauges, name), "")
    await fsp.mkdir(path.join(gauges, "weirs"))
    const a = await app.ask("files.list", { path: gauges, hidden: false, foldersOnly: false })
    assert.equal(a.ok.entries.length, 1000)
    assert.equal(a.ok.total, readings.length + 1)
    assert.deepEqual(a.ok.entries.slice(0, 3).map((e: any) => e.name), ["weirs", "day-1-quarter-0.csv", "day-1-quarter-1.csv"], "what can be opened further, then files, numbers as numbers")
  })

  test("a 64 MB log is too big to view and offers a download; one of 3 GB is refused before any byte", async () => {
    const log = path.join(orchard, "huge.log")
    await fsp.writeFile(log, "line of a log\n".repeat(50_000))
    await fsp.truncate(log, 64 * 1024 * 1024)
    const a = await app.ask("files.open", { path: log })
    assert.equal(a.ok.kind, "too_big")
    assert.equal(a.ok.size, 64 * 1024 * 1024)
    assert.equal(a.ok.viewLimit, 32 * 1024 * 1024)
    assert.equal(a.ok.downloadable, true)
    assert.equal(a.ok.downloadLimit, 2 * 1024 ** 3)
    const img = path.join(orchard, "scan.tiff")
    await fsp.writeFile(img, "")
    await fsp.truncate(img, 3 * 1024 ** 3)
    const b = await app.ask("files.open", { path: img })
    assert.equal(b.refused.cause, "file_refused")
    assert.equal(b.refused.file.why, "in_words")
    const d = await w.http("GET", `/v1/files/content?path=${encodeURIComponent(img)}`)
    assert.equal(d.status, 413)
    assert.equal(d.json().cause, "too_large")
    assert.equal(d.json().size, 3 * 1024 ** 3)
    assert.equal(d.json().limit, 2 * 1024 ** 3)
  })

  test("CS-43: a screenshot in the scratch folder is viewed once by ticket; a key named .png is not a picture", async () => {
    w.sessions.set("77aa01c4-ledger", { folder: orchard, jobId: "job-1" })
    const tmp = path.join(w.claude, "jobs", "job-1", "tmp")
    await fsp.mkdir(tmp, { recursive: true })
    const pic = Buffer.concat([PNG, Buffer.alloc(1000, 7)])
    await fsp.writeFile(path.join(tmp, "screenshot-1.png"), pic)
    await fsp.writeFile(path.join(tmp, "key.png"), "-----BEGIN PRIVATE KEY-----")
    await fsp.symlink(path.join(orchard, "README.md"), path.join(tmp, "out.png"))
    const a = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "screenshot-1.png", sessionId: "77aa01c4-ledger" })
    assert.equal(a.ok.view.kind, "picture")
    assert.equal(a.ok.view.mime, "image/png")
    assert.equal(a.ok.view.size, pic.length)
    assert.match(a.ok.ticket, /^vt_/)
    const v = await w.http("GET", `/v1/view/${a.ok.ticket}`)
    assert.equal(v.status, 200)
    assert.deepEqual(v.body, pic)
    assert.equal(v.headers["content-type"], "image/png")
    const again = await w.http("GET", `/v1/view/${a.ok.ticket}`)
    assert.equal(again.status, 404, "a ticket is used once")
    const k = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "key.png", sessionId: "77aa01c4-ledger" })
    assert.deepEqual(k.refused, { cause: "file_refused", says: sample("files.view_private.answer~not-a-picture").refused.says, retry: "no", file: { why: "kept_shut" } })
    const out = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "out.png", sessionId: "77aa01c4-ledger" })
    assert.equal(out.refused.cause, "file_refused", "the scratch folder is where it ends, also for a link")
    const climb = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "../../../.claude.json", sessionId: "77aa01c4-ledger" })
    assert.ok(climb.refused)
    // No listing and no download there.
    const l = await app.ask("files.list", { path: tmp, hidden: true, foldersOnly: false })
    assert.equal(l.refused.file.why, "kept_shut")
    const d = await w.http("GET", `/v1/files/content?path=${encodeURIComponent(path.join(tmp, "screenshot-1.png"))}`)
    assert.equal(d.status, 403)
    await fsp.writeFile(path.join(tmp, ".env"), pic)
    const env = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: ".env", sessionId: "77aa01c4-ledger" })
    assert.equal(env.refused.file.why, "kept_shut", "a secret name stays closed whatever its bytes")
    const cx = await app.ask("files.view_private", { kind: "scratch_picture", agent: "codex", name: "screenshot-1.png", sessionId: "77aa01c4-ledger" })
    assert.equal(cx.refused.cause, "machine_cannot")
  })

  test("CS-43: a ticket is the device's own; another device can't use it, and it lapses after half a minute", async () => {
    const tmp = path.join(w.claude, "jobs", "job-1", "tmp")
    const a = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "screenshot-1.png", sessionId: "77aa01c4-ledger" })
    const other = await w.addDevice("Tablet")
    const v = await w.http("GET", `/v1/view/${a.ok.ticket}`, { device: other })
    assert.equal(v.status, 404)
    const mine = await w.http("GET", `/v1/view/${a.ok.ticket}`)
    assert.equal(mine.status, 200, "the other device's try didn't use it up")
    const b = await app.ask("files.view_private", { kind: "scratch_picture", agent: "claude_code", name: "screenshot-1.png", sessionId: "77aa01c4-ledger" })
    w.clock.advance(31_000)
    const late = await w.http("GET", `/v1/view/${b.ok.ticket}`)
    assert.equal(late.status, 404)
    assert.ok(tmp)
  })

  test("plans the agents wrote are viewable as text, view only", async () => {
    await fsp.mkdir(path.join(w.claude, "plans"), { recursive: true })
    await fsp.writeFile(path.join(w.claude, "plans", "tidy-imports.md"), "# Plan\n\n1. Tidy")
    const a = await app.ask("files.view_private", { kind: "plan", agent: "claude_code", name: "tidy-imports.md" })
    assert.equal(a.ok.view.kind, "text")
    assert.equal(a.ok.view.markdown, true)
    assert.equal(a.ok.ticket, undefined)
    const b = await app.ask("files.view_private", { kind: "plan", agent: "claude_code", name: "settings.json" })
    assert.ok(b.refused)
    const c = await app.ask("files.view_private", { kind: "plan", agent: "claude_code", name: "missing.md" })
    assert.equal(c.refused.file.why, "in_words")
  })

  test("an attachment past its ninety days says where another may lie, and how long one is kept here", async () => {
    const gone = path.join(w.stateRoot, "attachments", "up-old", "data")
    const a = await app.ask("files.open", { path: gone })
    assert.deepEqual(a.refused, { cause: "file_refused", says: sample("files.open.answer~not-kept").refused.says, retry: "no", file: { why: "in_words", keptDays: 90 } })
  })

  test("CS-45: a file the server's user can't read answers no_permission with a fixed sentence and no path", { skip: process.getuid?.() === 0 }, async () => {
    const f = path.join(orchard, "locked.txt")
    await fsp.writeFile(f, "x")
    await fsp.chmod(f, 0o000)
    try {
      const a = await app.ask("files.open", { path: f })
      assert.equal(a.refused.file.why, "in_words")
      assert.ok(!a.refused.says.includes("/"), a.refused.says)
      assert.ok(!/EACCES/.test(a.refused.says))
    } finally {
      await fsp.chmod(f, 0o644)
    }
  })

  test("a folder for a file, a file for a folder, and something not there are told apart", async () => {
    const a = await app.ask("files.open", { path: path.join(orchard, "src") })
    assert.equal(a.refused.file.why, "in_words")
    const b = await app.ask("files.list", { path: path.join(orchard, "README.md"), hidden: false, foldersOnly: false })
    assert.equal(b.refused.file.why, "in_words")
    const c = await app.ask("files.open", { path: path.join(orchard, "nope.md") })
    assert.equal(c.refused.file.why, "in_words")
    const d = await app.ask("files.open", { path: "relative/path" })
    assert.ok(d.refused)
  })

  test("a session's folder: relative paths, the listing root, and a session not here", async () => {
    w.sessions.set("6b1f0e2a-orchard", { folder: orchard })
    const a = await app.ask("files.open", { path: "README.md", sessionId: "6b1f0e2a-orchard" })
    assert.equal(a.ok.kind, "text")
    assert.equal(a.ok.markdown, true)
    const l = await app.ask("files.list", { sessionId: "6b1f0e2a-orchard", hidden: false, foldersOnly: false })
    assert.equal(l.ok.path, orchard)
    const g = await app.ask("files.list", { sessionId: "no-such", hidden: false, foldersOnly: false })
    assert.equal(g.refused.cause, "gone")
    w.sessions.set("vanished", { folder: path.join(w.projects, "deleted") })
    const f = await app.ask("files.list", { sessionId: "vanished", hidden: false, foldersOnly: false })
    assert.equal(f.refused.cause, "folder_gone")
  })

  test("crumbs lead back up to the projects folder", async () => {
    const a = await app.ask("files.list", { path: path.join(orchard, "src"), hidden: false, foldersOnly: false })
    assert.deepEqual(a.ok.crumbs.map((c: any) => c.name), ["code", "orchard", "src"])
    const r = await app.ask("files.list", { root: "projects", hidden: false, foldersOnly: false })
    assert.equal(r.ok.path, w.projects)
  })

  test("CS-55, CS-58: nothing this part reported holds a path, a file name or file bytes", () => {
    const text = JSON.stringify(w.problems)
    for (const word of ["orchard", "hush-pear", "screenshot", "README", w.home]) assert.ok(!text.includes(word), word)
  })
})
