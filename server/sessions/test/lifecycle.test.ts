/**
 * When sessions end, move and come back: resting, ended, cut off by a restart of the computer, cleared, gone back,
 * copied, taken off, back in use, off the list after two days; redirects for ninety days; the server stopped and
 * started; the clock set back.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile, stat } from "node:fs/promises"
import { closed, inWorld, open, uuid, World } from "./helpers/world.ts"
import { Finder } from "../../conversations/src/index.ts"
import { knownSessions } from "../src/offers.ts"

const k = (x: unknown) => (x as { kind?: string } | undefined)?.kind
const DAY = 24 * 3_600_000

/** Moves the clock a long way, a step at a time (the watcher looks every few seconds; fewer rounds with big steps). */
async function longWait(w: World, ms: number) {
  const step = 3_600_000
  for (let left = ms; left > 0; left -= step) {
    w.time.now += Math.min(step, left) - 5_000
    // The app speaks first after the jump, as a connected app would have all along.
    w.app?.end.frame(JSON.stringify({ type: "tick", at: w.time.now }))
    await w.advance(5_000)
  }
}

test("ended: the process exits after a finished turn; it rests, listed two days from its last activity, then leaves for history", () =>
  inWorld(async (w) => {
    const id = uuid(1)
    const f = await w.makeFolder("ended")
    await w.claudeRunning(5001, id, f)
    const t0 = w.time.now
    await w.claudeConvo(id, f, { turn: closed(t0 - 9000, t0), lastWords: { text: "Done." }, firstMessage: "Mend the gate" })
    await w.start()
    w.kill(5001)
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    await longWait(w, DAY)
    assert.ok(w.app!.sessions.has(id))
    await longWait(w, DAY + 60_000)
    assert.ok(!w.app!.sessions.has(id))
    assert.deepEqual(w.app!.gone.at(-1), { sessionId: id, why: "ended", moved: undefined })
    const look = await w.ask("session.lookup", { sessionId: id })
    assert.equal(look.ok.kind, "history")
    assert.equal(look.ok.item.outcome, "done")
    assert.equal(look.ok.item.lastWords.text, "Done.")
    assert.equal(look.ok.item.name.text, "Mend the gate")
  }))

test("A-52: power loss with three open: cut off by a restart in the snapshot; written to, it resumes; after fourteen days, history", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("power")
    const ids = [uuid(1), uuid(2), uuid(3)]
    const paths: string[] = []
    for (const [i, id] of ids.entries()) {
      await w.claudeRunning(5100 + i, id, f, { status: "busy" })
      paths.push(await w.claudeConvo(id, f, { turn: open(w.time.now) }))
    }
    await w.start()
    for (const id of ids) assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    await w.restartComputer()
    const snap = w.app!.events.find((e) => e.type === "snapshot")
    for (const id of ids) assert.deepEqual(snap.sessions.find((s: { id: string }) => s.id === id).state, { kind: "at_rest", outcome: "computer_went_down" })
    // Written to: picked up again in a new process, a new turn.
    await w.claudeRunning(6100, ids[0], f, { status: "busy" })
    await w.say(paths[0], { turn: open(w.time.now) })
    await w.look()
    assert.deepEqual(w.appState(ids[0]), { kind: "under_way", because: "main" })
    await longWait(w, 13 * DAY)
    assert.ok(w.app!.sessions.has(ids[1]), "a holiday long it is there")
    await longWait(w, DAY + 60_000)
    assert.ok(!w.app!.sessions.has(ids[1]))
    const look = await w.ask("session.lookup", { sessionId: ids[1] })
    assert.equal(look.ok.kind, "history")
    assert.equal(look.ok.item.outcome, "computer_went_down")
    assert.ok(w.app!.sessions.has(ids[0]), "the one in use stays")
  }))

test("a session whose turn was over when the computer stopped is not cut off by the restart", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("calm")
    const id = uuid(4)
    await w.claudeRunning(5004, id, f)
    await w.claudeConvo(id, f, { turn: closed(w.time.now - 5000, w.time.now - 1000) })
    await w.start()
    await w.restartComputer()
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
  }))

test("cleared: the old conversation stays listed and points on; the new one says where it came from", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("clear")
    const a = uuid(5)
    const b = uuid(6)
    await w.claudeRunning(5005, a, f)
    await w.claudeConvo(a, f, { turn: closed(w.time.now - 5000, w.time.now - 1000), firstMessage: "First" })
    w.terminal({ terminalId: "t5", pid: 5005, folder: f })
    await w.start()
    // Same process, new conversation.
    const pb = await w.claudeConvo(b, f)
    await w.processFile(5005, { sessionId: b, cwd: f, procStart: "35035", kind: "interactive", entrypoint: "cli", status: "idle" })
    w.news({ agent: "claude_code", sessionId: b, kind: "began", how: "cleared", pid: 5005, terminalId: "t5", path: pb })
    await w.look()
    assert.ok(w.app!.sessions.has(a), "the old one stays after clearing")
    assert.equal(w.app!.sessions.get(a)!.continuedAs?.to, b)
    assert.equal(w.app!.sessions.get(a)!.place, "outside_terminal")
    assert.deepEqual(w.app!.sessions.get(b)!.cameFrom, { sessionId: a, how: "cleared" })
    assert.equal(w.app!.sessions.get(b)!.place, "own_terminal")
    assert.equal(w.watcher.movedTo(a)?.to, b)
    const look = await w.ask("session.lookup", { sessionId: a })
    assert.equal(look.ok.kind, "listed")
  }))

test("V-19: gone back: the old leaves with moved; a second phone's lookup of the old id says moved, the new one is listed", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("back")
    const a = uuid(7)
    const b = uuid(8)
    await w.claudeConvo(a, f, { turn: closed(w.time.now - 5000, w.time.now - 1000) })
    await w.start()
    await w.claudeConvo(b, f)
    await w.watcher.move(a, { to: b, how: "went_back", old: "gone", at: w.time.now })
    await w.look()
    assert.ok(!w.app!.sessions.has(a))
    assert.equal(w.app!.gone.at(-1)!.why, "moved")
    assert.deepEqual(w.app!.sessions.get(b)!.cameFrom, { sessionId: a, how: "went_back" })
    const look = await w.ask("session.lookup", { sessionId: a })
    assert.deepEqual(look.ok, { kind: "moved", moved: { to: b, how: "went_back", old: "gone", at: look.ok.moved.at } })
    const look2 = await w.ask("session.lookup", { sessionId: look.ok.moved.to })
    assert.equal(look2.ok.kind, "listed")
    const r = await w.ask("session.board", { sessionId: a })
    assert.equal(r.refused.cause, "moved")
    assert.equal(r.refused.moved.to, b)
  }))

test("gone back twice: moves are followed to the newest", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("chain")
    await w.claudeConvo(uuid(9), f)
    await w.start()
    await w.claudeConvo(uuid(10), f)
    await w.claudeConvo(uuid(11), f)
    await w.watcher.move(uuid(9), { to: uuid(10), how: "went_back", old: "gone", at: w.time.now })
    await w.watcher.move(uuid(10), { to: uuid(11), how: "went_back", old: "gone", at: w.time.now })
    assert.equal(w.watcher.movedTo(uuid(9))?.to, uuid(11))
    const first = await w.ask("session.lookup", { sessionId: uuid(9) })
    assert.equal(first.ok.moved.to, uuid(10), "a look-up goes one step, and the app looks that one up in turn")
    assert.equal((await w.ask("session.lookup", { sessionId: uuid(10) })).ok.moved.to, uuid(11))
    assert.equal((await w.ask("session.board", { sessionId: uuid(9) })).refused.moved.to, uuid(11))
  }))

test("copied: the original stays; the copy came from it", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("copy")
    const a = uuid(12)
    const b = uuid(13)
    const pa = await w.claudeConvo(a, f)
    await w.start()
    await w.claudeConvo(b, f)
    await w.say(pa, { leftFor: { sessionId: b, how: "copied" } })
    await w.look()
    assert.ok(w.app!.sessions.has(a))
    assert.deepEqual(w.app!.sessions.get(b)!.cameFrom, { sessionId: a, how: "copied" })
  }))

test("NEEDS-3 22.2: one taken off stays on the list while what it started works or asks, and leaves it when that is over; in the history what it started names it", () =>
  inWorld(async (w) => {
    const [a, b] = [uuid(15), uuid(16)]
    const f = await w.makeFolder("grafting")
    await w.claudeConvo(a, f, { turn: closed(w.time.now - 9000, w.time.now - 8000) })
    const child = await w.claudeConvo(b, f, { turn: open(w.time.now - 1000) })
    await w.claudeRunning(5016, b, f)
    await w.start()
    await w.watcher.startedBy({ sessionId: b }, { kind: "session", sessionId: a })
    await w.look()
    assert.ok((await w.ask("session.take_off", { sessionId: a })).ok)
    await w.advance(1_100)
    assert.equal(w.app!.sessions.get(a)?.over, true, "what it started still works under it, and it says that it is over itself")
    assert.equal(w.app!.sessions.get(b)?.over, undefined)
    await w.restartServer()
    assert.ok(w.app!.sessions.has(a))
    await w.say(child, { turn: closed(w.time.now - 1000, w.time.now) })
    await w.look()
    await w.advance(15_000)
    assert.ok(!w.app!.sessions.has(a))
    assert.deepEqual(w.app!.gone.at(-1), { sessionId: a, why: "taken_off", moved: undefined })
    await w.watcher.takeOff(b)
    await w.look()
    const finder = new Finder({ homes: { claude: [w.claude], codex: [w.codex] }, sessions: knownSessions(w.watcher), clock: w.time.clock })
    const items = (await finder.history(7)).days.flatMap((d) => d.items)
    assert.deepEqual(items.map((i) => [i.sessionId, i.starter?.sessionId]).sort(), [[a, undefined], [b, a]])
    assert.equal(items.find((i) => i.sessionId === b)!.starter!.name.text, items.find((i) => i.sessionId === a)!.name.text)
  }))

test("VS-24: taking off never erases; lookup gives history; used again, it is back on the list", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("off")
    const id = uuid(14)
    await w.claudeRunning(5014, id, f)
    const path = await w.claudeConvo(id, f, { turn: closed(w.time.now - 9000, w.time.now - 1000) })
    const before = await readFile(path, "utf8")
    await w.start()
    const r = await w.ask("session.take_off", { sessionId: id })
    assert.deepEqual(r.ok, { stillRunsInTerminal: true })
    await w.advance(1_100)
    assert.ok(!w.app!.sessions.has(id))
    assert.deepEqual(w.app!.gone.at(-1), { sessionId: id, why: "taken_off", moved: undefined })
    assert.equal(await readFile(path, "utf8"), before, "the file is intact")
    assert.ok((await stat(path)).isFile())
    const look = await w.ask("session.lookup", { sessionId: id })
    assert.equal(look.ok.kind, "history")
    assert.equal(look.ok.item.outcome, "taken_off")
    // Stays off through a restart of the server.
    await w.restartServer()
    assert.ok(!w.app!.sessions.has(id))
    // Used again.
    await w.advance(60_000)
    await w.say(path, { turn: open(w.time.now) })
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    assert.equal(w.storage.sessionsState.isTakenOff(id), false)
  }))

test("taking off a background job still working asks first, then ends the job", () => {
  const ended: string[] = []
  return inWorld(
    async (w) => {
      const f = await w.makeFolder("job")
      const id = uuid(15)
      await w.claudeRunning(5015, id, f, { kind: "bg", jobId: "job-15", status: "busy" })
      await w.job("job-15", { state: "working", sessionId: id })
      await w.claudeConvo(id, f, { turn: open(w.time.now) })
      await w.start()
      const first = await w.ask("session.take_off", { sessionId: id })
      assert.equal(first.refused.cause, "needs_confirmation")
      assert.equal(first.refused.confirmation.kind, "take_off_running_job")
      assert.deepEqual(ended, [])
      const second = await w.ask("session.take_off", { sessionId: id }, { confirmed: [first.refused.confirmation.id] })
      assert.deepEqual(second.ok, { stillRunsInTerminal: false })
      assert.deepEqual(ended, ["job-15"])
      await w.advance(1_100)
      assert.ok(!w.app!.sessions.has(id))
    },
    { requests: { endJob: async (j) => void ended.push(j) } },
  )
})

test("taking off a session not known: gone", () =>
  inWorld(async (w) => {
    await w.start()
    const r = await w.ask("session.take_off", { sessionId: uuid(99) })
    assert.equal(r.refused.cause, "gone")
  }))

test("C-29: a session deleted an hour ago: it leaves the list (deleted) and lookup says gone", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("del")
    const id = uuid(16)
    const path = await w.claudeConvo(id, f, { turn: closed(w.time.now - 9000, w.time.now - 1000) })
    await w.start()
    assert.ok(w.app!.sessions.has(id))
    await w.deleteFile(path)
    await w.advance(6_000)
    assert.ok(!w.app!.sessions.has(id))
    assert.equal(w.app!.gone.at(-1)!.why, "deleted")
    await w.advance(3_600_000)
    const look = await w.ask("session.lookup", { sessionId: id })
    assert.deepEqual(look.ok, { kind: "gone" })
  }))

test("redirects last ninety days", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("ninety")
    await w.claudeConvo(uuid(17), f)
    await w.claudeConvo(uuid(18), f)
    await w.start()
    await w.watcher.move(uuid(17), { to: uuid(18), how: "went_back", old: "gone", at: w.time.now })
    w.time.now += 89 * DAY
    await w.restartServer()
    assert.equal(w.watcher.movedTo(uuid(17))?.to, uuid(18))
    w.time.now += 2 * DAY
    await w.restartServer()
    assert.equal(w.watcher.movedTo(uuid(17)), null)
  }))

test("V-28: the server restarts with work going: the snapshot shows it working; no stale failure", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("restart")
    const id = uuid(19)
    await w.claudeRunning(5019, id, f, { status: "busy" })
    const t0 = w.time.now
    await w.claudeConvo(id, f, { turn: open(t0) })
    w.terminal({ terminalId: "t19", pid: 5019, folder: f, screen: { kind: "box", working: true } })
    await w.start()
    await w.advance(30_000)
    await w.restartServer()
    const snap = w.app!.events.find((e) => e.type === "snapshot")
    const s = snap.sessions.find((x: { id: string }) => x.id === id)
    assert.deepEqual(s.state, { kind: "under_way", because: "main" })
    assert.equal(s.turn.startedAt, t0)
    const states = w.app!.events.filter((e) => e.type === "session_changed").map((e) => k(e.session.state))
    assert.ok(!states.includes("at_rest"), "no stale failure or stop after the restart")
  }))

test("the clock set back an hour: evidence after it still counts as newer", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("clock")
    const id = uuid(20)
    await w.claudeRunning(5020, id, f, { status: "busy" })
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    await w.advance(10_000)
    w.time.setBack(3_600_000)
    await w.advance(3_000)
    await w.say(path, { turn: closed(t0, w.time.now) })
    await w.processFile(5020, { sessionId: id, cwd: f, procStart: "35140", kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    await w.advance(3_000)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    assert.ok(w.problems.some((p) => p.kind === "clock_set_back"))
  }))
