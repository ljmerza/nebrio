/** What a push goes by, through the whole piece: the judge and threads together. */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { CopyAt, OutgoingHow } from "../../src/index.ts"
import { GitMaker } from "../changes/git-maker.ts"
import { makeWorld, until, type World } from "../helpers/world.ts"
import { footprint } from "../changes/kit.ts"

const one: OutgoingHow = { kind: "one", leaveOut: [], title: "Sort", text: "" }
const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/hedge-trim": { version: "1.3.0", resolved: "https://registry.npmjs.org/hedge-trim/-/hedge-trim-1.3.0.tgz", integrity: `sha512-${Buffer.alloc(64, 7).toString("base64")}` } } })

describe("pushing, old copies and packages through the piece", { timeout: 120_000 }, () => {
  let w: World
  let g: GitMaker
  let keep: string
  let away: string
  const project = (name: string): GitMaker => {
    const p = GitMaker.init(path.join(fs.realpathSync(w.projects), name))
    p.begin({ "a.txt": "a\n", "b.txt": "b\n", "package-lock.json": LOCK })
    p.config('[remote "origin"]\n\turl = git@github.com:priya/orchard.git\n')
    return p
  }
  const open = async (program?: URL): Promise<void> => {
    w = await makeWorld(program ? { threads: { work: program } } : {})
    g = project("orchard")
    keep = path.join(w.stateRoot, "copies", "s-1")
    away = path.join(w.stateRoot, "outgoing", "s-1")
    for (const p of [keep, away]) fs.mkdirSync(p, { recursive: true })
  }
  const copied = async (name = "orchard"): Promise<CopyAt> => {
    const m = await w.piece.work.copy({ folder: g.root, to: path.join(keep, name) })
    assert.ok(m.r === "made", JSON.stringify(m))
    return { copy: path.join(keep, name), real: m.real, beganAtCommit: m.beganAtCommit }
  }
  const change = (at: CopyAt): void => fs.writeFileSync(path.join(at.copy, "a.txt"), "2\n")
  const digestOf = async (at: CopyAt): Promise<string> => {
    const r = await w.piece.work.read(at)
    assert.ok(r.r === "read", JSON.stringify(r))
    return r.digest
  }
  afterEach(async () => {
    const { work } = w.piece
    await w.close()
    assert.equal(work.threads, 0, "nothing is left running")
  })

  describe("with its own thread", () => {
    beforeEach(() => open())

    test("TS-71, TS-81: worked on, asked, made for a push, brought back by hand: each says what is so", async () => {
      const at = await copied()
      assert.deepEqual(await w.piece.work.back(at), { r: "nothing_changed" })
      change(at)
      const b = await w.piece.work.back(at)
      assert.equal(b.r, "not_back")
      const digest = await digestOf(at)
      const l = await w.piece.work.leaving({ at, digest })
      assert.ok(l.r === "leaving" && l.commitsTotal === 0 && l.uncommitted[0] === "a.txt", JSON.stringify(l))
      const real = footprint(g.root)
      const to = path.join(away, "repository")
      const m = await w.piece.work.outgoing({ at, digest, how: one, to })
      assert.ok(m.r === "made", JSON.stringify(m))
      assert.equal(fs.readFileSync(path.join(to, ".git/HEAD"), "utf8"), `${m.commit}\n`)
      assert.deepEqual(footprint(g.root), real)
      assert.equal((await w.piece.work.outgoing({ at, digest, how: one, to })).r, "failed", "never into one that is there")
      fs.writeFileSync(path.join(g.root, "a.txt"), "2\n")
      const back = await w.piece.work.back(at)
      assert.ok(back.r === "back" && back.how === "in_files", JSON.stringify(back))
      fs.rmSync(at.copy, { recursive: true })
      assert.equal((await w.piece.work.back(at)).r, "gone")
      assert.deepEqual(w.problems, [])
    })

    test("TS-72, TS-78: the place and the packages of a project; neither of a copy, nor of a folder no session may work in", async () => {
      const at = await copied()
      const p = await w.piece.work.place(g.root)
      assert.ok(p.r === "place" && p.host === "github.com" && p.path === "priya/orchard", JSON.stringify(p))
      const k = await w.piece.work.packages({ folder: g.root })
      assert.ok(k.r === "read" && k.packages.length === 1 && k.packages[0]!.name === "hedge-trim", JSON.stringify(k))
      const out = path.join(w.root, "elsewhere")
      GitMaker.init(out).begin({ "package-lock.json": LOCK })
      for (const folder of [out, at.copy]) {
        assert.equal((await w.piece.work.place(folder)).r, "refused", folder)
        assert.equal((await w.piece.work.packages({ folder })).r, "refused", folder)
      }
    })
  })

  describe("orders forced", () => {
    beforeEach(() => open(new URL("./slow.ts", import.meta.url)))

    test("TS-82: its thread dies: it can't be told, never 'back' and never 'nothing changed'; nothing is made", async () => {
      const at = await copied("dies")
      const b = await w.piece.work.back(at)
      assert.ok(b.r === "cannot_tell" && b.says !== "", JSON.stringify(b))
      assert.deepEqual(await w.piece.work.leaving({ at, digest: "0" }), { r: "incomplete" })
      const to = path.join(away, "repository")
      assert.deepEqual(await w.piece.work.outgoing({ at, digest: "0", how: one, to }), { r: "failed", why: "other" })
      assert.ok(!fs.existsSync(to))
      const p = project("dies")
      const q = await w.piece.work.place(p.root)
      assert.ok(q.r === "cannot" && q.why === "cannot_tell", JSON.stringify(q))
      assert.deepEqual(await w.piece.work.packages({ folder: p.root }), { r: "failed", why: "other" })
      assert.deepEqual(w.problems.map((x) => (x.kind === "work_failed" ? x.what : x.kind)), ["back", "leaving", "outgoing", "place", "packages"])
    })

    test("TS-82: a thread that is stuck for good is ended in time, and it can't be told", async () => {
      const at = await copied("stuck")
      const b = await w.piece.work.back(at)
      assert.ok(b.r === "cannot_tell" && b.why === "time", JSON.stringify(b))
    })

    test("called off, or the server stops: nothing is made, and what is asked after gets no answer that frees a copy", async () => {
      const at = await copied("waits")
      change(at)
      const to = path.join(away, "repository")
      const stop = new AbortController()
      const first = w.piece.work.outgoing({ at, digest: "0", how: one, to, signal: stop.signal })
      await until("it waits", () => fs.existsSync(`${at.copy}-there`))
      stop.abort()
      assert.deepEqual(await first, { r: "failed", why: "stopped" })
      fs.rmSync(`${at.copy}-there`)
      const second = w.piece.work.back(at)
      await until("it waits", () => fs.existsSync(`${at.copy}-there`))
      await w.piece.stop()
      assert.equal((await second).r, "cannot_tell")
      assert.equal((await w.piece.work.back(at)).r, "cannot_tell")
      assert.equal((await w.piece.work.outgoing({ at, digest: "0", how: one, to })).r, "failed")
      assert.deepEqual(fs.readdirSync(away), [])
    })
  })
})
