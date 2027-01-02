/** Copies through the whole piece: threads, tickets and the way in together. */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import type { CopyAt } from "../../src/index.ts"
import { LINKS } from "../../src/values.ts"
import { GitMaker } from "../changes/git-maker.ts"
import { LiveClient, makeWorld, until, type World } from "../helpers/world.ts"
import { apply, fsck } from "./check.ts"
import { onTop, tree, untimed } from "./kit.ts"

const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex")

describe("copies through the piece", { timeout: 120_000 }, () => {
  let w: World
  let g: GitMaker
  let keep: string
  const open = async (program?: URL): Promise<void> => {
    w = await makeWorld(program ? { threads: { work: program } } : {})
    g = GitMaker.init(path.join(fs.realpathSync(w.projects), "orchard"))
    g.begin({ "a.txt": "a\n", "b.txt": "b\n" })
    keep = path.join(w.stateRoot, "copies", "s-1")
    fs.mkdirSync(keep, { recursive: true })
  }
  const copied = async (name = "orchard"): Promise<CopyAt> => {
    const m = await w.piece.work.copy({ folder: g.root, to: path.join(keep, name) })
    assert.ok(m.r === "made", JSON.stringify(m))
    return { copy: path.join(keep, name), real: m.real, beganAtCommit: m.beganAtCommit }
  }
  const seen = async (at: CopyAt) => {
    const r = await w.piece.work.read(at)
    assert.ok(r.r === "read", JSON.stringify(r))
    return r
  }
  afterEach(async () => {
    const { work } = w.piece
    await w.close()
    assert.equal(work.threads, 0, "nothing is left running")
  })

  describe("with its own thread", () => {
    beforeEach(() => open())

    test("T-1.4: copied, worked on, read, compared, brought both ways; the patch fetched by this device, once, as an attachment", async () => {
      const at = await copied()
      fs.writeFileSync(path.join(at.copy, "a.txt"), "a\n2\n")
      const png = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(40, 1)])
      fs.writeFileSync(path.join(at.copy, "p.png"), png)
      const r = await seen(at)
      assert.deepEqual(r.files.map((f) => f.path), ["a.txt", "p.png"])
      const id = w.devices[0]!.deviceId
      const d = await w.piece.work.diff({ at, digest: r.digest, path: "a.txt", deviceId: id })
      assert.ok(d.r === "view" && d.view.kind === "text" && d.view.added === 1)
      const p = await w.piece.work.diff({ at, digest: r.digest, path: "p.png", deviceId: id })
      assert.ok(p.r === "view" && p.view.kind === "picture" && p.view.after)
      const pic = await w.http("GET", `/v1/view/${p.view.after.ticket}`)
      assert.deepEqual([pic.status, pic.headers["content-type"], pic.headers["content-disposition"]], [200, "image/png", "inline"])
      assert.deepEqual(pic.body, png)

      const file = path.join(w.stateRoot, "s-1.patch")
      const made = await w.piece.work.patch({ at, to: file })
      assert.ok(made.r === "patch" && made.files === 2)
      const other = await w.addDevice()
      const ask = () => w.piece.work.openPatch({ file, sha256: made.sha256, name: "sort photos.patch", deviceId: id })
      const t = (await ask())!
      assert.deepEqual({ ...t, ticket: "" }, { ticket: "", name: "sort photos.patch", bytes: made.bytes, sha256: made.sha256 })
      assert.equal((await w.http("GET", `/v1/view/${t.ticket}`, { device: other })).status, 404, "CS-43: another device's")
      const got = await w.http("GET", `/v1/view/${t.ticket}`)
      assert.deepEqual([got.status, got.headers["content-type"], got.headers["content-length"]], [200, "text/x-patch", String(made.bytes)])
      assert.match(String(got.headers["content-disposition"]), /^attachment; filename="sort_photos\.patch"/)
      assert.equal(sha(got.body), made.sha256)
      assert.equal((await w.http("GET", `/v1/view/${t.ticket}`)).status, 404, "once")
      const late = (await ask())!
      w.clock.advance(LINKS.ticketMs + 1)
      assert.equal((await w.http("GET", `/v1/view/${late.ticket}`)).status, 404, "it lives no longer than it is good for")

      const b = await w.piece.work.bring({ at, keep, digest: r.digest, mark: r.real.mark, how: { kind: "branch", name: "nebrio/sort" } })
      assert.ok(b.r === "brought" && b.commits === 1, JSON.stringify(b))
      assert.ok(fsck(g.git)["refs/heads/nebrio/sort"])
      apply(g.root, got.body)
      assert.deepEqual(tree(g.root), tree(at.copy), "the fetched patch is the work")
      g.checkout({ "a.txt": "a\n" })
      fs.rmSync(path.join(g.root, "p.png"))
      const o = await w.piece.work.bring({ at, keep, digest: r.digest, mark: r.real.mark, how: onTop() })
      assert.deepEqual(untimed(o), { r: "brought", how: "on_top", files: 2, commits: 0, notBrought: [], notBroughtTotal: 0 })
      assert.deepEqual(tree(g.root), tree(at.copy))
      assert.equal((await w.piece.work.undo(keep)).r, "brought", "told until it was noted")
      assert.deepEqual(await w.piece.work.settle(keep), { r: "nothing" })
      assert.deepEqual(await w.piece.work.undo(keep), { r: "nothing" })
      assert.deepEqual(w.problems, [])
    })

    test("STORAGE §2.9: a kept patch whose bytes changed, a link in its place, or none: no ticket; one that changes after: cut off", async () => {
      const file = path.join(w.stateRoot, "x.patch")
      const text = Buffer.alloc(300_000, "x\n")
      fs.writeFileSync(file, text)
      const ask = (sha256 = sha(text)) => w.piece.work.openPatch({ file, sha256, name: "../../x\r\n\u202e.patch", deviceId: w.devices[0]!.deviceId })
      assert.equal((await ask())?.name, "x.patch")
      assert.equal(await ask(sha(Buffer.from("other"))), null)
      const t = (await ask())!
      fs.appendFileSync(file, "more")
      assert.equal((await w.http("GET", `/v1/view/${t.ticket}`)).status, 404)
      assert.equal(await ask(), null)
      fs.renameSync(file, `${file}-2`)
      assert.equal(await ask(), null)
      fs.writeFileSync(`${file}-2`, text)
      fs.symlinkSync(`${file}-2`, file)
      assert.equal(await ask(), null)
    })

    test("TS-8, CS-39: a folder no session may work in isn't copied; the copies themselves can't be opened or listed from a device", async () => {
      const out = path.join(w.root, "elsewhere")
      GitMaker.init(out).begin({ "a.txt": "a\n" })
      const m = await w.piece.work.copy({ folder: out, to: path.join(keep, "x") })
      assert.ok(m.r === "refused" && m.opened.why === "out_of_reach", JSON.stringify(m))
      assert.deepEqual(fs.readdirSync(keep), [])
      const at = await copied()
      const c: LiveClient = await w.live()
      for (const [type, fields] of [["files.open", { path: path.join(at.copy, "a.txt") }], ["files.list", { root: "folder", path: at.copy, hidden: false, foldersOnly: false }]] as const) {
        const a = await c.ask(type, fields)
        assert.ok(a.refused, JSON.stringify(a))
      }
    })

    test("a copy that went is gone for each; a state folder reached through a link is the same folder", async () => {
      const at = await copied()
      const by = path.join(w.root, "by")
      fs.symlinkSync(w.stateRoot, by)
      fs.writeFileSync(path.join(at.copy, "a.txt"), "2\n")
      const there = { ...at, copy: path.join(by, "copies", "s-1", "orchard") }
      assert.equal((await seen(there)).digest, (await seen(at)).digest)
      fs.rmSync(at.copy, { recursive: true })
      assert.equal((await w.piece.work.read(at)).r, "gone")
      assert.equal((await w.piece.work.diff({ at, digest: "0", path: "a.txt", deviceId: "d" })).r, "no_copy")
      assert.equal((await w.piece.work.patch({ at, to: path.join(keep, "p") })).r, "gone")
      assert.equal((await w.piece.work.bring({ at, keep, digest: "0", mark: "0", how: onTop() })).r, "gone")
    })
  })

  describe("orders forced", () => {
    beforeEach(() => open(new URL("./slow.ts", import.meta.url)))
    const change = (at: CopyAt): void => fs.writeFileSync(path.join(at.copy, "a.txt"), "2\n")

    test("one bringing at a time into a folder: the second is busy, and can come after", async () => {
      const at = await copied()
      const slow = await copied("waits")
      change(at)
      change(slow)
      const r = await seen(at)
      const first = w.piece.work.bring({ at: slow, keep, digest: r.digest, mark: r.real.mark, how: onTop() })
      await new Promise((x) => setTimeout(x, 50))
      const two = path.join(w.stateRoot, "copies", "s-2")
      fs.mkdirSync(two)
      assert.deepEqual(await w.piece.work.bring({ at, keep: two, digest: r.digest, mark: r.real.mark, how: onTop() }), { r: "busy" })
      fs.writeFileSync(`${slow.copy}-go`, "")
      assert.equal((await first).r, "brought")
      assert.equal((await w.piece.work.bring({ at, keep: two, digest: r.digest, mark: r.real.mark, how: onTop() })).r, "folder_changed")
    })

    test("a device removed meanwhile ends what it asked for; the server's stop ends everything; nothing was brought", async () => {
      const slow = await copied("waits")
      change(slow)
      const was = tree(g.root)
      const stop = new AbortController()
      const go = (signal?: AbortSignal) => w.piece.work.bring({ at: slow, keep, digest: "0".repeat(64), mark: "x", how: onTop(), ...(signal ? { signal } : {}) })
      const first = go(stop.signal)
      await until("its thread runs", () => w.piece.work.threads > 0)
      await new Promise((x) => setTimeout(x, 50))
      stop.abort()
      assert.deepEqual(await first, { r: "failed", why: "stopped" })
      assert.deepEqual(await go(stop.signal), { r: "failed", why: "stopped" })
      const second = go()
      await new Promise((x) => setTimeout(x, 50))
      await w.piece.stop()
      assert.deepEqual(await second, { r: "failed", why: "stopped" })
      assert.deepEqual(tree(g.root), was)
    })

    test("a copy that takes long leaves a thread for what a person waits for", async () => {
      const at = await copied()
      const slow = await copied("waits")
      const patches = [1, 2, 3].map((n) => w.piece.work.patch({ at: slow, to: path.join(keep, `p${n}`) }))
      await new Promise((x) => setTimeout(x, 50))
      assert.equal((await seen(at)).filesTotal, 0)
      fs.writeFileSync(`${slow.copy}-go`, "")
      for (const p of await Promise.all(patches)) assert.equal(p.r, "nothing")
      assert.ok(w.piece.work.threads <= 2)
    })

    test("TS-12: its thread dies: what was there is there and that is said; reading says it isn't known, never 'nothing changed'", async () => {
      const at = await copied("dies")
      change(at)
      const was = tree(g.root)
      const r = await w.piece.work.read(at)
      assert.ok(r.r === "read" && r.incomplete && r.real.state === "cannot_tell")
      assert.deepEqual(await w.piece.work.bring({ at, keep, digest: "0", mark: "0", how: onTop() }), { r: "failed", why: "other" })
      assert.deepEqual(tree(g.root), was)
      assert.deepEqual(w.problems.map((p) => (p.kind === "work_failed" ? p.what : p.kind)), ["read", "bring"])
    })

    test("TS-12: its thread dies after the last step: it was brought, and that is what is said", async () => {
      const at = await copied("ends")
      change(at)
      const other = await copied()
      change(other)
      const r = await seen(other)
      const made = await w.piece.work.bring({ at, keep, digest: r.digest, mark: r.real.mark, how: onTop() })
      const list = JSON.parse(fs.readFileSync(path.join(keep, "bringing.json"), "utf8"))
      assert.deepEqual(made, { r: "brought_untold", time: { how: "on_top", digest: r.digest, files: 1, at: list.overAt } })
      await w.piece.work.settle(keep)
      assert.deepEqual(tree(g.root), tree(other.copy))
      assert.deepEqual(fs.readdirSync(keep).filter((n) => n.startsWith("br")), [])
    })
  })
})
