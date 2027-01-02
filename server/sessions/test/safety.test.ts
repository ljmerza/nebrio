/** The Safety rows and the persons' needs that hold for the watch over sessions as a whole, each from its trace on disk to the app. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { chmod, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { SaidHelper } from "../src/ports.ts"
import { Player, type Agent } from "./helpers/player.ts"
import { inWorld as inOne, uuid, World, type WorldOptions } from "./helpers/world.ts"

type Json = any
const DAY = 24 * 3_600_000
const DONE = { kind: "at_rest", outcome: "done" }

const inWorld = (fn: (w: World, p: Player) => Promise<void>, o: WorldOptions = {}) => inOne((w) => fn(w, new Player(w)), o)
const card = (w: World, id: string): Json => w.app!.sessions.get(id)

test("AS-30: a copy says nothing of the limit its original stopped at; a stop of its own is shown", () =>
  inWorld(async (w, p) => {
    const old = w.time.now - 2 * DAY
    const wall = { kind: "closed" as const, startedAt: old - 60_000, endedAt: old, how: "wall" as const }
    const f = await w.makeFolder("cider-press")
    await w.claudeRunning(41, uuid(1), f, { status: "idle" })
    await w.claudeRunning(42, uuid(2), f, { status: "idle" })
    await w.claudeConvo(uuid(1), f, { turn: wall, stirredAt: old })
    const path = await w.claudeConvo(uuid(2), f, { turn: wall, stirredAt: old })
    await w.start()
    assert.deepEqual(card(w, uuid(2)).state, { kind: "at_rest", outcome: "stopped" }, "as the file has it, while nobody knows of the copying")
    await w.watcher.move(uuid(1), { to: uuid(2), how: "copied", old: "still_there", at: w.time.now })
    const sample = (loadSample("session_changed~stopped-sign-in-refused").value as Json).session.stop
    const stop = (since: number) => ({ ...sample, since }) as never
    for (const id of [uuid(1), uuid(2)]) w.watcher.part(id, "stop", stop(old))
    await w.say(path, { stirredAt: old + 1 })
    await w.look()
    assert.deepEqual(card(w, uuid(1)).state, { kind: "at_rest", outcome: "stopped" })
    assert.ok(card(w, uuid(1)).stop, "the original's own stop stands")
    assert.deepEqual([card(w, uuid(2)).state, card(w, uuid(2)).stop], [DONE, undefined])
    // The same after the server starts again.
    await w.restartServer()
    for (const id of [uuid(1), uuid(2)]) w.watcher.part(id, "stop", stop(old))
    await w.look()
    assert.deepEqual([card(w, uuid(2)).state, card(w, uuid(2)).stop], [DONE, undefined])
    // It works by itself, and stops at a limit today.
    w.time.now += 1_000
    const b: Agent = { id: uuid(2), n: 2, pid: 42, folder: f, path, startedAt: w.time.now }
    await p.turn(b)
    await p.pause()
    await w.say(path, { turn: { ...wall, startedAt: w.time.now - 3_000, endedAt: w.time.now } })
    await w.claudeRunning(42, uuid(2), f, { status: "idle", statusUpdatedAt: w.time.now })
    w.watcher.part(uuid(2), "stop", stop(w.time.now))
    await w.look()
    assert.deepEqual(card(w, uuid(2)).state, { kind: "at_rest", outcome: "stopped" })
    assert.ok(card(w, uuid(2)).stop)
  }))

test("NS-6: which session a held terminal shows is told by its id alone, never a path; one that isn't known is nobody's", () =>
  inWorld(async (w, p) => {
    await w.start()
    const a = await p.start(1, { held: true })
    await p.pause()
    assert.equal(w.berths.shown.get("t1"), a.id)
    const b = await p.clear(a, 2)
    await p.pause()
    assert.equal(w.berths.shown.get("t1"), b.id)
    // Started for something that is no session's id: a path, as an environment could carry it.
    w.terminal({ terminalId: "t9", pid: 999, folder: a.folder, startedFor: "../../run/other.sock" })
    w.process({ pid: 999, argv: ["claude"], cwd: a.folder })
    await w.look()
    assert.equal(w.berths.shown.get("t9") ?? null, null)
    for (const v of w.berths.shown.values()) assert.match(v ?? uuid(1), /^[0-9a-f-]{36}$/)
  }))

test("TS-45: what a session was allowed is on its card after a restart at every step, a pick-up, a clear and a going back; a damaged record takes nothing back", () =>
  inWorld(async (w, p) => {
    const less = { network: "maker_only", clean: "own_left_out" }
    const dir = join(w.root, "state", "sealed")
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // Whoever runs it writes the record before the new conversation begins.
    const record = (id: string) => writeFile(join(dir, `${id}.json`), JSON.stringify({ format: 1, sessionId: id, network: "less", less, writeFolder: "/w", readFolders: [], setAside: [] }), { mode: 0o600 })
    const stands = async (id: string) => {
      await w.look()
      assert.deepEqual([card(w, id).sealed.network, card(w, id).sealed.less], ["less", less], id)
      await w.restartServer()
      await w.look()
      assert.deepEqual([card(w, id).sealed.network, card(w, id).sealed.less], ["less", less], `${id}, after a restart`)
    }
    await w.start()
    await record(uuid(1))
    const a = await p.start(1, { held: true })
    await stands(a.id)
    await record(uuid(2))
    const b = await p.clear(a, 2)
    await stands(b.id)
    await record(uuid(3))
    const c = await p.goBack(b, 3)
    await stands(c.id)
    p.quit(c)
    await stands(c.id)
    w.process({ pid: 7001, argv: ["claude", "--resume", c.id], cwd: c.folder })
    await p.turn({ ...c, pid: 7001, terminalId: undefined })
    await stands(c.id)
    await writeFile(join(dir, `${c.id}.json`), "{ torn", { mode: 0o600 })
    await w.look()
    assert.deepEqual(card(w, c.id).sealed.less, less, "the last one that could be read stands")
  }))

test("T-15.4: a server that can't say how long the agent worked sends no number, and never a nought", () =>
  inWorld(async (w, p) => {
    await w.start()
    const a = await p.start(1)
    await p.turn(a)
    await w.advance(60_000)
    for (const s of w.app!.changesIn(a.id)) assert.ok(!("agentSeconds" in s))
  }))

test("T-2.1: helpers at work are under the card with name and state, and so is an isolated one, by who started it", () =>
  inWorld(async (w, p) => {
    await w.start()
    const a = await p.start(1)
    const b = await p.start(2)
    w.watcher.startedBy({ sessionId: b.id }, { kind: "session", sessionId: a.id, how: "its_own_choice" } as never)
    w.watcher.part(b.id, "sealed", { network: "internet_only", setAside: [] } as never)
    await p.turn(a)
    await p.turn(b)
    const helper: SaidHelper = { helperId: "h1", purpose: "Look for the callers", state: "running", startedAt: w.time.now }
    await w.say(a.path, { helpers: [helper] })
    await w.look()
    const h = (w.app!.activity.get(a.id) as Json).helpers
    assert.deepEqual([h.length, h[0].purpose.text, h[0].state], [1, "Look for the callers", "running"])
    assert.deepEqual([card(w, b.id).startedBy.sessionId, card(w, b.id).state.kind, card(w, b.id).name.text.text.length > 0], [a.id, "under_way", true])
  }))

test("T-2.3: what a heading counts is told by the card: one a person started never carries another's mark", () =>
  inWorld(async (w, p) => {
    await w.start()
    const [a, b, c] = [await p.start(1), await p.start(2), await p.start(3)]
    w.watcher.startedBy({ sessionId: b.id }, { kind: "session", sessionId: a.id, how: "its_own_choice" } as never)
    w.watcher.startedBy({ sessionId: c.id }, { kind: "schedule", scheduleId: "s1" } as never)
    await w.look()
    assert.deepEqual([a, b, c].map((s) => card(w, s.id).startedBy?.kind), [undefined, "session", "schedule"])
  }))

test("T-7.1: what waits for the person is on the card as its state, with its question, and goes with the answer", () =>
  inWorld(async (w, p) => {
    await w.start()
    const a = await p.start(1, { held: true })
    await p.turn(a)
    await p.pause()
    await w.say(a.path, { turn: { kind: "closed", endedAt: w.time.now, how: "done", question: "Shall I go on?" } } as never)
    await w.claudeRunning(a.pid, a.id, a.folder, { status: "idle", statusUpdatedAt: w.time.now })
    w.terminal({ terminalId: "t1", folder: a.folder, screen: { kind: "box", working: false } })
    await p.pause()
    assert.deepEqual([card(w, a.id).state.kind, card(w, a.id).state.question.text], ["asks_you", "Shall I go on?"])
    await p.turn(a)
    await p.pause()
    assert.equal(card(w, a.id).state.kind, "under_way")
  }))

test("VS-19, CS-55: marked words in everything that is taken in are in no line of the owner's log", () =>
  inWorld(async (w, p) => {
    const MARK = "MARKED-WORD"
    await w.start()
    const f = await w.makeFolder(`${MARK}-folder`)
    const claude = join(f, ".claude")
    await mkdir(claude, { recursive: true })
    await writeFile(join(claude, "settings.json"), `{ "${MARK}`)
    await mkdir(join(w.claude, "commands"), { recursive: true })
    await writeFile(join(w.claude, "commands", `${MARK}.md`), `---\ndescription: ${MARK}`)
    await chmod(join(w.claude, "commands", `${MARK}.md`), 0)
    const a = await p.start(1, { held: true })
    w.process({ pid: 42, argv: ["claude", MARK, "--append-system-prompt", MARK], cwd: f })
    await w.processFile(43, { sessionId: MARK, cwd: MARK, kind: MARK, status: MARK, name: MARK })
    await writeFile(join(w.claude, "sessions", "44.json"), `{ "${MARK}`)
    const path = await w.claudeConvo(uuid(2), f, {
      lastWords: { text: MARK }, title: { text: MARK, source: "agent" }, helpers: [{ helperId: `${MARK}/../x`, purpose: MARK, state: "running" }],
    } as never)
    w.news({ agent: "claude_code", sessionId: a.id, pid: a.pid, at: w.time.now, kind: "step", tool: MARK, summary: MARK } as never)
    for (const name of ["modelFrom", "provider", "sealed"]) w.watcher.part(a.id, name as never, { kind: MARK, network: MARK, [MARK]: MARK } as never)
    await mkdir(join(w.root, "state", "sealed"), { recursive: true, mode: 0o700 })
    await writeFile(join(w.root, "state", "sealed", `${uuid(2)}.json`), `{ "${MARK}`, { mode: 0o600 })
    const said = Object.assign(new Error(MARK), { name: MARK + " " + MARK, why: MARK })
    w.uses.answer = () => Promise.reject(said)
    w.typing.say = () => Promise.reject(new TypeError(MARK))
    await w.look()
    await w.ask("commands.list", { agent: "claude_code", sessionId: uuid(2) })
    await w.ask("session.board", { sessionId: uuid(2) })
    await w.ask("session.lookup", { sessionId: MARK })
    await w.ask("session.rename", { sessionId: a.id, name: MARK })
    await w.say(path, { lastWords: { text: `${MARK} 2` } } as never)
    w.conversations.failLook = true
    w.computer.failing = true
    await w.advance(120_000)
    assert.ok(new Set(w.problems.map((x) => x.kind)).size >= 4, JSON.stringify(w.problems))
    assert.ok(!JSON.stringify(w.problems).includes(MARK), JSON.stringify(w.problems))
  }))
