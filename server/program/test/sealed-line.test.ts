/** Several isolated sessions at once from the command line, and the line (PROTOCOL §11.1, §11.2, §11.10), on the stand-in Docker and the stand-in Claude Code. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { Ancestor } from "../src/from-agent.ts"
import { command } from "../src/owner-client.ts"
import { stateOf, until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { makeRepo } from "./kit/repo.ts"
import { idIn, withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const waitIn = (out: string): string | undefined => /; (\S+) waits in the line/.exec(out)?.[1]
const running = (x: SealedWorld): number => x.s.core.picture.view().sealedLine!.running
const waiting = (x: SealedWorld): { waitId: string; place?: number; state: { kind: string; says?: string } }[] => x.s.core.picture.view().sealedLine!.waiting as never

/** Takes the only place, with the limit set to one. */
async function full(x: SealedWorld): Promise<string> {
  assert.equal((await x.sealed(["limit", "1"])).code, 0)
  const first = path.join(x.w.home, "projects", "first")
  fs.mkdirSync(first)
  const r = await x.sealed(["take the place", "--no-follow", "--folder", first])
  assert.equal(r.code, 0, r.err)
  return idIn(r.out)!
}
const other = (x: SealedWorld, name: string): string => {
  const d = path.join(x.w.home, "projects", name)
  fs.mkdirSync(d)
  return d
}
/** The number that may run, given by the paired device. */
async function allow(x: SealedWorld, count: number): Promise<void> {
  const { answer } = await yes(x.live, "sealed.limit.set", { limit: { kind: "up_to", count } })
  assert.ok(answer.ok, JSON.stringify(answer))
}
/** A command typed in an agent's shell: told by the process it came from, its marks unset. */
const fromAgent = (pid: number): { parents(): Promise<Ancestor[]> } => ({ parents: async () => [{ pid: pid + 1, argv: ["bash"], marked: false }, { pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] })

test("T-1.2: with every place taken a start without --wait is 75 with its cause; with --wait it joins the line, is seen there with its place, starts by itself when a place is free and is followed to its end", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const first = await full(x)
    const no = await x.sealed(["another one", "--folder", other(x, "a"), "--json"])
    const said = lines(no.out)
    assert.deepEqual([no.code, said.length, said[0].cause, said[0].exitCode], [75, 1, "places_taken", 75])

    const b = x.begin(["the one that waits", "--wait", "--json", "--folder", other(x, "b")])
    const queued = await until(() => lines(b.io.out())[0], "the first line")
    assert.deepEqual([queued.place, queued.running, queued.limit], [1, 1, 1])
    const people = await x.sealed(["line"])
    assert.match(people.out, new RegExp(`1\\. ${queued.waitId}  "the one that waits"`))
    const j = JSON.parse((await x.sealed(["line", "--json"])).out)
    assert.equal(j.line.waiting[0].waitId, queued.waitId)
    const status = await x.sealed(["status", queued.waitId])
    assert.match(status.out, /waits in the line, place 1/)
    // The phone sees the same line.
    await until(() => x.live.frames.some((f) => f.type === "sealed_line_changed" && JSON.stringify(f).includes(queued.waitId)), "the line on the phone")

    assert.equal((await x.sealed(["stop", first])).code, 0)
    await until(() => lines(b.io.out()).some((l) => l.kind === "said"), "it to start and speak")
    assert.ok(lines(b.io.out()).some((l) => l.kind === "waiting" && l.for === "place"))
    assert.equal(waiting(x).length, 0)
    assert.equal((await x.sealed(["stop", queued.waitId])).code, 0, "its id goes on working")
    assert.equal(await b.done, 5, b.io.text())
    assert.deepEqual([lines(b.io.out()).at(-1).kind, lines(b.io.out()).at(-1).how], ["ended", "stopped"])
  }))

test("T-1.2: one that waits is taken out by its id, with stop too; whoever follows it hears that it ended; the line outlives the command that joined it", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await full(x)
    const a = await x.sealed(["first in line", "--wait", "--no-follow", "--folder", other(x, "a")])
    const b = await x.sealed(["second in line", "--wait", "--no-follow", "--folder", other(x, "b")])
    assert.deepEqual([a.code, b.code], [0, 0])
    const [ida, idb] = [waitIn(a.out)!, waitIn(b.out)!]
    assert.deepEqual(waiting(x).map((w) => [w.waitId, w.place]), [[ida, 1], [idb, 2]])
    const f = x.begin(["follow", idb])
    await until(() => /waits in the line/.test(f.io.out()), "to be following")
    assert.equal((await x.sealed(["line", "remove", ida])).code, 0)
    assert.deepEqual(waiting(x).map((w) => [w.waitId, w.place]), [[idb, 1]])
    assert.equal((await x.sealed(["stop", idb])).code, 0)
    assert.notEqual(await f.done, 0)
    assert.equal(waiting(x).length, 0)
    assert.match((await x.sealed(["line", "remove", idb])).out, /already/)
  }))

test("TS-1 (owner_program): `nebrio sealed limit 10` while it is 3, and no limit at all: exit 69, still 3; `limit 1` is done and what runs goes on; back to 3 is a paired device's alone", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.match((await x.sealed(["limit"])).out, /1 isolated session/, "one at a time until a device says more")
    assert.equal((await x.sealed(["limit", "3"])).code, 69)
    await allow(x, 3)
    assert.match((await x.sealed(["limit"])).out, /3 isolated/)
    for (const w of ["10", "5", "no-limit"]) {
      const r = await x.sealed(["limit", w, "--json", "--yes"])
      const [o] = lines(r.out)
      assert.deepEqual([r.code, o.exitCode], [69, 69], w)
      assert.deepEqual(x.s.core.picture.view().settings.sealedLimit, { kind: "up_to", count: 3 }, w)
    }
    const ids: string[] = []
    for (const n of ["a", "b"]) ids.push(idIn((await x.sealed(["work", "--no-follow", "--folder", other(x, n), "please"])).out)!)
    assert.equal(running(x), 2)
    assert.equal((await x.sealed(["limit", "1"])).code, 0)
    assert.equal(running(x), 2, "what runs goes on")
    assert.equal((await x.sealed(["one more", "--folder", other(x, "c")])).code, 75)
    assert.equal((await x.sealed(["limit", "3"])).code, 69)
    // Straight at the socket, past this command's own look: the same.
    const raw = await command(x.s.lies.commandSocket, { cmd: "sealed_limit", count: 10 })
    assert.equal((raw as any).answer.exitCode, 69)
    await allow(x, 3)
    assert.match((await x.sealed(["limit"])).out, /3/)
    for (const id of ids) assert.equal((await x.sealed(["stop", id])).code, 0)
  }))

test("TS-3 (owner_program): joined, then the switch turned off, then a place freed: nothing starts, and it is in the line as one that couldn't", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const first = await full(x)
    const r = await x.sealed(["later please", "--wait", "--no-follow", "--folder", other(x, "a")])
    const id = waitIn(r.out)!
    const made = x.d.containers().length
    const off = await yes(x.live, "settings.change", { setting: "sealed_command", on: false })
    assert.ok(off.answer.ok)
    await x.s.sealed!.command.stop(first, { kind: "computer" })
    await until(() => running(x) === 0, "the place to be free")
    await new Promise((ok) => setTimeout(ok, 500)) // several of the line's own looks
    assert.equal(waiting(x).find((w) => w.waitId === id)?.state.kind, "could_not_start")
    assert.equal(running(x), 0)
    assert.ok(x.d.containers().length <= made, "no container was made for it")
    // On again: a yes given before isn't kept.
    const on = await yes(x.live, "settings.change", { setting: "sealed_command", on: true })
    assert.ok(on.answer.ok)
    await new Promise((ok) => setTimeout(ok, 500))
    assert.equal(running(x), 0)
    const f = await x.sealed(["follow", id])
    assert.notEqual(f.code, 0)
    assert.match(f.out + f.err, /couldn't start/)
  }))

test("TS-3 (owner_program): `line remove` and `stop` from another session's shell, its marks unset: 77 and it stays; the session that asked, and the owner's own shell, may", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await full(x)
    const mine = await x.sealed(["what one agent asked for", "--wait", "--no-follow", "--folder", other(x, "a")], fromAgent(9_400_001))
    const id = waitIn(mine.out)!
    assert.ok(id, mine.out + mine.err)
    for (const args of [["line", "remove", id], ["stop", id]]) {
      const r = await x.sealed([...args, "--json"], fromAgent(9_400_101))
      assert.equal(r.code, 77, r.out)
      assert.equal(lines(r.out)[0].exitCode, 77)
      assert.equal(waiting(x).length, 1)
    }
    // Marks of the session that asked, borrowed by another agent, aren't believed over where it runs.
    const borrowed = await x.sealed(["line", "remove", id], { ...fromAgent(9_400_101), env: { ...x.w.env, CLAUDE_CODE_SESSION_ID: "agent-9400001" } })
    assert.equal(borrowed.code, 77)
    assert.equal((await x.sealed(["line", "remove", id], fromAgent(9_400_001))).code, 0, "who asked for it")
    const again = await x.sealed(["what one agent asked for", "--wait", "--no-follow", "--folder", path.join(x.w.home, "projects", "a")], fromAgent(9_400_001))
    assert.equal((await x.sealed(["line", "remove", waitIn(again.out)!])).code, 0, "the owner's own shell")
  }))

test("TS-3: a waiting folder swapped for a link to the home folder: could_not_start, and nothing runs", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const first = await full(x)
    const dir = other(x, "a")
    const id = waitIn((await x.sealed(["later", "--wait", "--no-follow", "--folder", dir])).out)!
    fs.rmdirSync(dir)
    fs.symlinkSync(x.w.home, dir)
    assert.equal((await x.sealed(["stop", first])).code, 0)
    const w = await until(() => waiting(x).find((y) => y.waitId === id && y.state.kind === "could_not_start"), "it to be refused its place")
    assert.ok(w.state.says)
    assert.equal(running(x), 0)
    assert.match((await x.sealed(["line"])).out, /couldn't start/)
  }))

test("TS-3: twenty wait and no more: the next is 75, the line is full; the order is the order of joining", { timeout: 120_000 }, () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await full(x)
    const ids: string[] = []
    for (let i = 0; i < 20; i++) ids.push(waitIn((await x.sealed([`number ${i}`, "--wait", "--no-follow", "--folder", other(x, `n${i}`)])).out)!)
    assert.deepEqual(waiting(x).map((w) => w.waitId), ids)
    const r = await x.sealed(["one too many", "--wait", "--json", "--folder", other(x, "n20")])
    const [o] = lines(r.out)
    assert.deepEqual([r.code, o.cause, o.exitCode], [75, "line_full", 75])
    assert.equal(waiting(x).length, 20)
  }))

test("--copy works on a copy: the folder itself isn't touched; two on copies of one repository run at once; without a repository it is refused", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await allow(x, 3)
    const none = await x.sealed(["tidy", "--copy", "--no-follow", "please"])
    assert.notEqual(none.code, 0, "no repository, no copy")
    // Git can't be run here: a repository written as plain files.
    makeRepo(x.folder, { "a.txt": "a\n" })
    const ids: string[] = []
    for (const t of ["please ask, one", "please ask, two"]) {
      const r = await x.sealed([t, "--copy", "--no-follow"])
      assert.equal(r.code, 0, r.err)
      ids.push(idIn(r.out)!)
    }
    assert.equal(running(x), 2)
    const cards = ids.map((id) => x.s.watcher.get(id)?.summary)
    assert.ok(cards.every(Boolean))
    await until(() => ids.every((id) => stateOf(x.s, id) === "at_rest"), "both to have worked")
    assert.deepEqual(fs.readdirSync(x.folder).sort(), [".git", "a.txt"], "what they wrote is in their copies")
    const wide = await x.sealed(["in the folder itself", "--no-follow"])
    assert.equal(wide.code, 0, "one in the folder itself may run beside them")
    assert.equal((await x.sealed(["the folder again", "--no-follow", "--json"])).code !== 0, true, "two never change the same folder")
  }))

test("`note`: always is never given at the computer (69), the two lower ones are; `line`, `limit` and `note` with other words are 64 or 1, and a sentence that begins with them is a task", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.equal((await x.sealed(["note", "always", "--yes"])).code, 69)
    assert.equal((await x.sealed(["note", "may-offer"])).code, 69, "it isn't told anything yet: more is a device's to give")
    const { answer, asked } = await yes(x.live, "isolated_note.set", { note: "always" })
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.deepEqual(asked, ["isolated_always"])
    assert.equal((await x.sealed(["note", "always"])).code, 69)
    assert.equal((await x.sealed(["note", "may-offer"])).code, 0)
    assert.equal((await x.sealed(["note", "not-told"])).code, 0)
    await until(() => x.s.core.picture.view().settings.isolatedNote === "not_told", "the setting to follow")
    assert.equal((await x.sealed(["note", "sometimes"])).code, 64)
    assert.equal((await x.sealed(["limit", "many"])).code, 64)
    assert.equal((await x.sealed(["line", "up"])).code, 1)
    const r = await x.sealed(["line", "up", "the", "imports", "--no-follow"])
    assert.equal(r.code, 0, r.err)
    assert.ok(idIn(r.out))
  }))

test("an option that lacks its value is 64, said in the contract's record, and nothing starts", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    for (const o of ["--clean=", "--clean=all", "--finish", "--preset", "--reach", "--site", "--tools"]) {
      const r = await x.sealed(["a task", o, "--json"])
      const [said] = lines(r.out)
      assert.deepEqual([r.code, said.cause, said.exitCode], [64, "usage", 64], o)
    }
    assert.equal(x.d.containers().length, 0)
  }))

test("cli.refused from `nebrio sealed`: switched off 69, no server 70", () =>
  withSealed({ on: false }, async (x) => {
    for (const args of [["a task"], ["a task", "--wait"], ["a task", "--copy"]]) {
      const r = await x.sealed([...args, "--json"])
      assert.deepEqual([r.code, lines(r.out)[0].cause], [69, "turned_off"], args.join(" "))
    }
    const r = await x.sealed(["a task", "--json", "--wait"], { env: { ...x.w.env, NEBRIO_STATE: path.join(x.w.dir, "nowhere") } })
    assert.deepEqual([r.code, lines(r.out)[0].cause], [70, "server_not_running"])
  }))
