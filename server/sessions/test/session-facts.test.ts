/**
 * Who started a session, when it began, how long its agent worked, its repository, the schedule of a queued message and the isolated part,
 * from the sources up to the app's picture.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { Ask, QueuedMessage, RepoFacts, SessionSummary, StartedBy } from "../../codec/src/index.ts"
import { hasHiddenCharacters } from "../../codec/src/index.ts"
import type { Parts } from "../src/sessions.ts"
import type { SessionTimes } from "../src/ports.ts"
import { closed, inWorld, open, uuid, World } from "./helpers/world.ts"

const HOUR = 3_600_000
const DAY = 24 * HOUR
const FACTS: RepoFacts = { branch: "prune-pears", head: "a1b2c3d", isMain: false, worktree: true, upstream: { name: "origin/prune-pears", ahead: 3, behind: 1 }, uncommittedLines: { added: 42, removed: 7 } }
const DEVICE: StartedBy = { kind: "device", deviceId: "dev-91c4e2", deviceName: "Priya's phone" }

/** A Claude Code session running in a folder of its own. */
async function session(w: World, n: number, said: Parameters<World["claudeConvo"]>[2] = {}): Promise<{ id: string; f: string; path: string; pid: number }> {
  const id = uuid(n)
  const f = await w.makeFolder(`p${n}`)
  await w.claudeRunning(5000 + n, id, f)
  return { id, f, path: await w.claudeConvo(id, f, said), pid: 5000 + n }
}
const shown = (w: World, id: string) => w.app!.sessions.get(id)!
const kind = (w: World, id: string) => (shown(w, id).state as { kind: string }).kind
function sampleAsk(sessionId: string): Ask {
  const snap = loadSample("snapshot").value as { sessions: { asks: Ask[] }[] }
  return { ...structuredClone(snap.sessions.find((s) => s.asks.length > 0)!.asks[0]), sessionId, id: "ask-pear" } as Ask
}
const file = async (w: World) => JSON.parse(await readFile(join(w.root, "state", "sessions-state.json"), "utf8")) as { format: number; startedBy: { sessionId: string; by: any; at: number }[] }

async function longWait(w: World, ms: number) {
  for (let left = ms; left > 0; left -= HOUR) {
    w.time.now += Math.min(HOUR, left) - 5_000
    w.app?.end.frame(JSON.stringify({ type: "tick", at: w.time.now }))
    await w.advance(5_000)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Who started it .

test("N-7.6: each kind of who started it is shown, kept over a restart of the server, 0600; nobody told: nothing is said", () =>
  inWorld(async (w) => {
    const kinds: StartedBy[] = [DEVICE, { kind: "computer" }, { kind: "session", sessionId: uuid(1) }, { kind: "schedule", scheduleId: "sch-daily-000005" }]
    const all: Awaited<ReturnType<typeof session>>[] = []
    for (let n = 1; n <= 5; n++) all.push(await session(w, n))
    await w.start()
    for (const [i, by] of kinds.entries()) assert.equal(await w.watcher.startedBy({ sessionId: all[i].id }, by), true)
    await w.advance(1_100)
    const check = () => {
      for (const [i, by] of kinds.entries()) assert.deepEqual(shown(w, all[i].id).startedBy, by)
      assert.ok(!("startedBy" in shown(w, all[4].id)), "not known is absent")
    }
    check()
    assert.equal((await stat(join(w.root, "state", "sessions-state.json"))).mode & 0o777, 0o600)
    assert.equal((await file(w)).format, 1)
    await w.restartServer()
    check()
    const look = await w.ask("session.lookup", { sessionId: all[0].id })
    assert.deepEqual(look.ok.session.startedBy, DEVICE)
  }))

test("who started it may be told before the session is seen, twice, and again otherwise: the first telling stands", () =>
  inWorld(async (w) => {
    await w.start()
    assert.equal(await w.watcher.startedBy({ sessionId: uuid(1).toUpperCase() }, DEVICE), true)
    const s = await session(w, 1)
    await w.look()
    assert.deepEqual(shown(w, s.id).startedBy, DEVICE)
    assert.equal(await w.watcher.startedBy({ sessionId: s.id }, DEVICE), true)
    assert.equal(await w.watcher.startedBy({ sessionId: s.id }, { kind: "computer" }), false)
    await w.advance(1_100)
    assert.deepEqual(shown(w, s.id).startedBy, DEVICE)
    assert.equal((await file(w)).startedBy.length, 1)
  }))

test("a cleared session keeps its startedBy, twice in a row and over a restart; and after an older clear was already noted", () =>
  inWorld(async (w) => {
    const a = await session(w, 1)
    w.terminal({ terminalId: "t1", pid: a.pid, folder: a.f })
    await w.start()
    await w.watcher.startedBy({ sessionId: a.id }, DEVICE)
    const clear = async (n: number) => {
      const path = await w.claudeConvo(uuid(n), a.f)
      await w.processFile(a.pid, { sessionId: uuid(n), cwd: a.f, procStart: String(a.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle" })
      w.news({ agent: "claude_code", sessionId: uuid(n), kind: "began", how: "cleared", pid: a.pid, terminalId: "t1", path })
      await w.look()
    }
    await clear(2)
    assert.deepEqual(shown(w, uuid(2)).startedBy, DEVICE)
    assert.deepEqual(shown(w, a.id).startedBy, DEVICE, "the old one, still listed, too")
    await w.restartServer()
    await clear(3)
    assert.deepEqual(shown(w, uuid(3)).startedBy, DEVICE)
    // The first is picked up again in the same terminal and cleared once more.
    await w.processFile(a.pid, { sessionId: a.id, cwd: a.f, procStart: String(a.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle" })
    w.news({ agent: "claude_code", sessionId: a.id, kind: "began", how: "picked_up", pid: a.pid, terminalId: "t1" })
    await w.look()
    await clear(4)
    assert.deepEqual(shown(w, uuid(4)).startedBy, DEVICE)
  }))

test("N-7.6: 'started by a session' follows that session when it clears or goes back, not when it is copied", () =>
  inWorld(async (w) => {
    const starter = await session(w, 1)
    const child = await session(w, 2)
    await w.start()
    await w.watcher.startedBy({ sessionId: child.id }, { kind: "session", sessionId: starter.id })
    const by = () => (shown(w, child.id).startedBy as { sessionId: string }).sessionId
    await w.watcher.move(starter.id, { to: uuid(9), how: "copied", old: "still_there", at: w.time.now })
    await w.advance(1_100)
    assert.equal(by(), starter.id)
    await w.watcher.move(starter.id, { to: uuid(3), how: "cleared", old: "still_there", at: w.time.now })
    await w.advance(1_100)
    assert.equal(by(), uuid(3))
    await w.watcher.move(uuid(3), { to: uuid(4), how: "went_back", old: "gone", at: w.time.now })
    await w.advance(1_100)
    assert.equal(by(), uuid(4))
    assert.equal((await file(w)).startedBy.find((e) => e.sessionId === child.id)!.by.sessionId, uuid(4), "kept beyond the redirects' ninety days")
    // A command that still names the old id (its shell's environment does) names the one that goes on.
    const late = await session(w, 5)
    await w.watcher.startedBy({ sessionId: late.id }, { kind: "session", sessionId: starter.id })
    await w.look()
    assert.equal((shown(w, late.id).startedBy as { sessionId: string }).sessionId, uuid(4))
  }))

test("a copy isn't said to be started by whoever started the first; a session is never said to have started itself", () =>
  inWorld(async (w) => {
    const a = await session(w, 1)
    const b = await session(w, 2)
    await w.start()
    await w.watcher.startedBy({ sessionId: a.id }, DEVICE)
    await w.watcher.move(a.id, { to: b.id, how: "copied", old: "still_there", at: w.time.now })
    await w.advance(1_100)
    assert.equal(shown(w, b.id).startedBy, undefined)
    assert.equal(await w.watcher.startedBy({ sessionId: b.id }, { kind: "session", sessionId: b.id }), false)
    assert.equal(shown(w, b.id).startedBy, undefined)
  }))

test("the server stopped between noting a move and following it: the next start follows it", () =>
  inWorld(async (w) => {
    const a = await session(w, 1)
    const child = await session(w, 3)
    await w.start()
    await w.watcher.startedBy({ sessionId: a.id }, DEVICE)
    await w.watcher.startedBy({ sessionId: child.id }, { kind: "session", sessionId: a.id })
    await w.claudeConvo(uuid(2), a.f)
    await w.stopServer()
    await w.storage.redirects.add({ from: a.id, move: { to: uuid(2), how: "cleared", old: "still_there", at: w.time.now } })
    await w.restartServer()
    assert.deepEqual(shown(w, uuid(2)).startedBy, DEVICE)
    assert.deepEqual(shown(w, child.id).startedBy, { kind: "session", sessionId: uuid(2) })
  }))

test("kept a month after the session left the list, and as long as it is on it; picked up in between it is known again", () =>
  inWorld(async (w) => {
    const gone = await session(w, 1, { turn: closed(w.time.now - 9000, w.time.now) })
    const stays = await session(w, 2, { turn: closed(w.time.now - 9000, w.time.now) })
    await w.start()
    await w.watcher.startedBy({ sessionId: gone.id }, DEVICE)
    await w.watcher.startedBy({ sessionId: stays.id }, { kind: "computer" })
    w.kill(gone.pid)
    await longWait(w, 2 * DAY + HOUR)
    assert.ok(!w.app!.sessions.has(gone.id))
    await longWait(w, 30 * DAY)
    // Away for a while: what is on the list at the next start is as well known as before.
    await w.restartServer()
    await longWait(w, DAY / 2)
    assert.deepEqual((await file(w)).startedBy.map((e) => e.sessionId).sort(), [gone.id, stays.id].sort())
    await longWait(w, DAY)
    assert.deepEqual((await file(w)).startedBy.map((e) => e.sessionId), [stays.id])
    assert.deepEqual(shown(w, stays.id).startedBy, { kind: "computer" })
  }))

test("an isolated session is the server's own also once it has ended or given way: it is written to, not watched (session_changed~gave-way)", () =>
  inWorld(async (w) => {
    const plain = await session(w, 1, { turn: closed(w.time.now - 9000, w.time.now) })
    const over = await session(w, 2, { turn: closed(w.time.now - 9000, w.time.now) })
    await w.start()
    w.watcher.part(over.id, "sealed", { network: "internet_only", setAside: [], overBecause: "gave_way" } as never)
    for (const s of [plain, over]) w.kill(s.pid)
    await w.settle()
    const place = (id: string) => [shown(w, id).place, shown(w, id).control, shown(w, id).howToStop === undefined]
    assert.deepEqual([place(over.id), place(plain.id)], [["server", "runs", true], ["outside_terminal", "watches", false]])
  }))

test("sessions-state.json of a newer or careless writer: unknown kinds are kept and not shown; damaged: set aside, not known", () =>
  inWorld(async (w) => {
    const all = [await session(w, 1), await session(w, 2), await session(w, 3)]
    const path = join(w.root, "state", "sessions-state.json")
    const entry = (i: number, by: unknown) => ({ sessionId: all[i].id, by, at: w.time.now, more: 1 })
    await writeFile(path, JSON.stringify({ format: 1, takenOff: [], open: [], computerWentDown: [], reported: [], goOnSwitch: [], startedBy: [entry(0, { kind: "webhook", from: "ci" }), entry(2, { kind: "computer" })], extra: true }))
    await w.stopServer()
    await w.restartServer()
    assert.deepEqual(all.map((s) => shown(w, s.id).startedBy), [undefined, undefined, { kind: "computer" }])
    assert.equal(await w.watcher.startedBy({ sessionId: all[0].id }, DEVICE), false, "what a newer server knew stands")
    await w.watcher.startedBy({ sessionId: uuid(9) }, DEVICE)
    const kept = await file(w) as any
    assert.deepEqual(kept.startedBy[0].by, { kind: "webhook", from: "ci" })
    assert.equal(kept.startedBy[0].more, 1)
    assert.equal(kept.extra, true)
    await w.stopServer()
    await writeFile(path, "{ not json")
    await w.restartServer()
    assert.ok(all.every((s) => shown(w, s.id).startedBy === undefined))
    assert.equal(await w.watcher.startedBy({ sessionId: all[0].id }, DEVICE), true)
  }))

test("a disk that can't be written: the telling says so, the owner's log too, and the session is shown without it", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await mkdir(join(w.root, "state", "sessions-state.json"))
    await w.stopServer()
    await w.restartServer()
    assert.equal(await w.watcher.startedBy({ sessionId: s.id }, DEVICE), false)
    assert.ok(w.problems.some((p) => p.kind === "storage_failed" && p.what === "sessions_state"))
    assert.equal(shown(w, s.id).startedBy, undefined)
  }))

// ---- By terminal: whoever starts one doesn't know the session's id yet.

test("N-2.1: the owner's shell: told by its terminal, the session begun in it is the computer's, also after a clear", () =>
  inWorld(async (w) => {
    await w.start()
    assert.equal(await w.watcher.startedBy({ terminalId: "t1" }, { kind: "computer" }), true)
    const f = await w.makeFolder("shell")
    w.process({ pid: 5001, argv: ["claude"], cwd: f })
    w.terminal({ terminalId: "t1", pid: 5001, folder: f })
    await w.advance(3_000)
    // Nothing is in a file yet: the session is known from its process alone.
    await w.processFile(5001, { sessionId: uuid(1), cwd: f, procStart: "35007", kind: "interactive", entrypoint: "cli", status: "idle" })
    await w.look()
    const s = shown(w, uuid(1))
    assert.deepEqual([s.place, s.control, s.startedBy], ["own_terminal", "types", { kind: "computer" }])
    const path = await w.claudeConvo(uuid(2), f)
    w.news({ agent: "claude_code", sessionId: uuid(2), kind: "began", how: "cleared", pid: 5001, terminalId: "t1", path })
    await w.look()
    assert.deepEqual(shown(w, uuid(2)).startedBy, { kind: "computer" })
  }))

test("an old conversation picked up in a terminal wasn't started there: nothing is said of it", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("old")
    const path = await w.claudeConvo(uuid(1), f, { stirredAt: w.time.now - DAY })
    w.times.set(path, { exact: true, startedAt: w.time.now - 2 * DAY })
    await w.start()
    await w.watcher.startedBy({ terminalId: "t1" }, { kind: "computer" })
    await w.claudeRunning(5001, uuid(1), f)
    w.terminal({ terminalId: "t1", pid: 5001, folder: f, startedFor: uuid(1) })
    await w.look()
    assert.equal(shown(w, uuid(1)).startedBy, undefined)
    // Nor of what is picked up after the one begun there.
    await w.watcher.startedBy({ terminalId: "t2" }, DEVICE)
    const b = await session(w, 2)
    w.times.set(b.path, { exact: true, startedAt: w.time.now })
    w.terminal({ terminalId: "t2", pid: b.pid, folder: b.f })
    await w.look()
    assert.deepEqual(shown(w, b.id).startedBy, DEVICE)
    const p3 = await w.claudeConvo(uuid(3), b.f)
    w.times.set(p3, { exact: true, startedAt: w.time.now })
    await w.processFile(b.pid, { sessionId: uuid(3), cwd: b.f, procStart: String(b.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle" })
    await w.look()
    assert.equal(shown(w, uuid(3)).startedBy, undefined)
  }))

test("a conversation only guessed to be a terminal's (by its folder) isn't said to be started there until it is known", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("codex")
    await w.start()
    await w.watcher.startedBy({ terminalId: "t1" }, { kind: "computer" })
    w.process({ pid: 6001, argv: ["codex"], cwd: f })
    w.terminal({ terminalId: "t1", agent: "codex", pid: 6001, folder: f })
    const path = await w.codexConvo(uuid(1), f)
    w.times.set(path, { exact: true, startedAt: w.time.now })
    await w.look()
    await w.advance(3_000)
    assert.equal(shown(w, uuid(1)).place, "own_terminal")
    assert.equal(shown(w, uuid(1)).startedBy, undefined)
    w.news({ agent: "codex", sessionId: uuid(1), kind: "began", how: "new", pid: 6001 })
    await w.advance(3_100)
    assert.deepEqual(shown(w, uuid(1)).startedBy, { kind: "computer" })
  }))

// ---------------------------------------------------------------------------------------------------------------------
// When it began and how long its agent worked .

test("N-1.4: when it began, and the agent's time: ended turns, the running one, waits left out; not known is absent, never 0", () =>
  inWorld(async (w) => {
    const t0 = w.time.now
    const s = await session(w, 1, { turn: closed(t0 - 9000, t0 - 1000) })
    const none = await session(w, 2)
    w.times.set(s.path, { exact: true, startedAt: t0 - DAY, agentSeconds: 600 })
    await w.start()
    assert.deepEqual([shown(w, s.id).startedAt, shown(w, s.id).agentSeconds], [t0 - DAY, 600])
    assert.ok(!("startedAt" in shown(w, none.id)) && !("agentSeconds" in shown(w, none.id)))
    // A turn of three minutes, forty of waiting on an ask (V-38), two more.
    const begin = w.time.now
    await w.say(s.path, { turn: open(begin) })
    w.times.set(s.path, { exact: true, startedAt: t0 - DAY, agentSeconds: 600, turn: { startedAt: begin, waitedMs: 0 } })
    await w.advance(3 * 60_000)
    w.watcher.part(s.id, "asks", [{ ...sampleAsk(s.id), openedAt: w.time.now }])
    await w.advance(1_100)
    const waiting = shown(w, s.id).agentSeconds!
    assert.ok(Math.abs(waiting - 780) <= 2, String(waiting))
    await w.advance(40 * 60_000)
    assert.equal(shown(w, s.id).agentSeconds, waiting, "stands still while the person is waited for")
    w.watcher.part(s.id, "asks", null)
    await w.advance(2 * 60_000 + 1_100)
    assert.ok(Math.abs(shown(w, s.id).agentSeconds! - 900) <= 62, String(shown(w, s.id).agentSeconds))
    // The turn's own time, once the agent has written it.
    await w.say(s.path, { turn: closed(begin, w.time.now) })
    w.times.set(s.path, { exact: true, startedAt: t0 - DAY, agentSeconds: 903 })
    await w.advance(1_100)
    assert.equal(w.watcher.get(s.id)!.summary.agentSeconds, 903, "the app has it within its minute")
  }))

test("a process that died leaves its turn open in the file: its time stops at its last sign and never grows again", () =>
  inWorld(async (w) => {
    const t0 = w.time.now
    const s = await session(w, 1, { turn: open(t0) })
    w.times.set(s.path, { exact: true, startedAt: t0, turn: { startedAt: t0, waitedMs: 0 } })
    await w.start()
    await w.advance(100_000)
    await w.say(s.path, {})
    w.kill(s.pid)
    await w.advance(20_000)
    assert.equal(kind(w, s.id), "at_rest")
    assert.equal(shown(w, s.id).agentSeconds, 100)
    await w.advance(HOUR)
    assert.equal(shown(w, s.id).agentSeconds, 100)
    await w.restartServer()
    assert.equal(shown(w, s.id).agentSeconds, 100)
  }))

test("Q-17: the Stop hook comes before the file says the turn ended: the time stops with the hook, then the file's own counts", () =>
  inWorld(async (w) => {
    const t0 = w.time.now
    const s = await session(w, 1, { turn: open(t0) })
    w.times.set(s.path, { exact: true, startedAt: t0, agentSeconds: 10, turn: { startedAt: t0, waitedMs: 0 } })
    await w.start()
    w.news({ agent: "claude_code", sessionId: s.id, kind: "turn_began", pid: s.pid })
    await w.advance(60_000)
    w.news({ agent: "claude_code", sessionId: s.id, kind: "turn_ended", how: "done", pid: s.pid })
    await w.advance(30_000)
    assert.equal(shown(w, s.id).agentSeconds, 70)
    w.times.set(s.path, { exact: true, startedAt: t0, agentSeconds: 69 })
    await w.advance(1_100)
    assert.equal(w.watcher.get(s.id)!.summary.agentSeconds, 69)
  }))

test("the agent's time alone is no reason to send a card more than once a minute", () =>
  inWorld(async (w) => {
    const t0 = w.time.now
    const s = await session(w, 1, { turn: open(t0) })
    w.times.set(s.path, { exact: true, startedAt: t0, turn: { startedAt: t0, waitedMs: 0 } })
    await w.start()
    await w.advance(5_000)
    const before = w.app!.changesIn(s.id).length
    await w.advance(10 * 60_000)
    const sent = w.app!.changesIn(s.id).length - before
    assert.ok(sent >= 9 && sent <= 11, `${sent} in ten minutes`)
    assert.ok(shown(w, s.id).agentSeconds! >= 540)
  }))

test("the clock set back in a turn: the agent's time is never below what its ended turns took", () =>
  inWorld(async (w) => {
    const t0 = w.time.now
    const s = await session(w, 1, { turn: open(t0) })
    w.times.set(s.path, { exact: true, startedAt: t0, agentSeconds: 30, turn: { startedAt: t0, waitedMs: 0 } })
    await w.start()
    await w.advance(10_000)
    w.time.setBack(HOUR)
    await w.advance(130_000)
    assert.equal(shown(w, s.id).agentSeconds, 30)
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Its repository.

test("N-1.4: the repository of its folder; none, not read yet and not known are all absent; what is no longer known goes", () =>
  inWorld(async (w) => {
    const [a, b, c] = [await session(w, 1), await session(w, 2), await session(w, 3)]
    w.repo.facts.set(a.f, FACTS)
    w.repo.facts.set(b.f, null)
    w.repo.facts.set(c.f, undefined)
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(shown(w, a.id).repo, FACTS)
    assert.ok(!("repo" in shown(w, b.id)) && !("repo" in shown(w, c.id)))
    // The folder is closed to devices, or gone: nothing of it stays on the card (NS-4).
    w.repo.facts.set(a.f, undefined)
    await w.say(a.path, {})
    await w.advance(31_000)
    assert.ok(!("repo" in shown(w, a.id)))
  }))

test("PROTOCOL §9: a folder is asked for at most every 30 s while something happens, every five minutes when nothing does, once for all its sessions", () =>
  inWorld(async (w) => {
    const a = await session(w, 1, { turn: open(w.time.now) })
    const same = await w.claudeConvo(uuid(9), a.f)
    const quiet = await session(w, 2, { turn: closed(w.time.now - 9000, w.time.now) })
    w.repo.facts.set(a.f, FACTS)
    w.repo.facts.set(quiet.f, FACTS)
    await w.start()
    assert.ok(same)
    for (let i = 0; i < 60; i++) {
      await w.say(a.path, {})
      await w.advance(5_000)
    }
    assert.deepEqual(shown(w, uuid(9)).repo, FACTS)
    const at = w.repo.asked.filter((x) => x.folder === a.f).map((x) => x.at)
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 30_000, `${at[i] - at[i - 1]} ms apart`)
    assert.ok(at.length >= 9 && at.length <= 11, `${at.length} in five minutes`)
    assert.ok(w.repo.times(quiet.f) <= 2, `${w.repo.times(quiet.f)} for the quiet one`)
    // Its turn ends with a commit: seen within half a minute.
    w.repo.facts.set(quiet.f, { ...FACTS, head: "b2c3d4e" })
    await w.say(quiet.path, { turn: closed(w.time.now - 1000, w.time.now) })
    await w.advance(33_000)
    assert.equal(shown(w, quiet.id).repo!.head, "b2c3d4e")
  }))

test("NS-3: a folder whose look never comes back, fails or is slow holds up nothing: the others get theirs, one look at a time", () =>
  inWorld(async (w) => {
    const [stuck, broken, slow, good] = [await session(w, 1, { turn: open(w.time.now) }), await session(w, 2), await session(w, 3), await session(w, 4)]
    let going = 0
    let most = 0
    const counted = (f: () => Promise<unknown>) => async () => {
      most = Math.max(most, ++going)
      try {
        return await f()
      } finally {
        going--
      }
    }
    w.repo.facts.set(broken.f, counted(async () => { throw new Error(`EACCES ${broken.f}`) }))
    w.repo.facts.set(slow.f, counted(() => new Promise((r) => w.time.timer.after(2_000, () => r(FACTS)))))
    w.repo.facts.set(good.f, counted(async () => FACTS))
    w.repo.facts.set(stuck.f, () => new Promise(() => {}))
    await w.start()
    assert.equal(kind(w, good.id), "at_rest", "the list doesn't wait for repositories")
    await w.advance(65_000)
    assert.deepEqual([shown(w, slow.id).repo, shown(w, good.id).repo, shown(w, stuck.id).repo, shown(w, broken.id).repo], [FACTS, FACTS, undefined, undefined])
    assert.equal(most, 1)
    await w.advance(120_000)
    assert.equal(w.repo.times(stuck.f), 1, "let be for five minutes, though at work")
    assert.ok(w.problems.some((p) => p.kind === "repo_failed" && p.errorName === "TimedOut"))
    assert.ok(!JSON.stringify(w.problems).includes(w.root), "no path in the owner's log")
  }))

test("NS-3: slow repositories take at most a fifth of the time, all together", () =>
  inWorld(async (w) => {
    let busyMs = 0
    for (let n = 1; n <= 12; n++) {
      const s = await session(w, n, { turn: open(w.time.now) })
      w.repo.facts.set(s.f, () => new Promise((r) => w.time.timer.after(1_500, () => {
        busyMs += 1_500
        r(FACTS)
      })))
    }
    await w.start()
    await w.advance(5 * 60_000)
    assert.ok(busyMs > 0 && busyMs <= 62_000, `${busyMs} ms of 300000`)
    for (let n = 1; n <= 12; n++) assert.deepEqual(shown(w, uuid(n)).repo, FACTS)
  }))

test("a session off the list: neither its times nor its repository are kept up; stopping leaves nothing", () =>
  inWorld(async (w) => {
    const a = await session(w, 1, { turn: closed(w.time.now - 9000, w.time.now) })
    const b = await session(w, 2)
    w.repo.facts.set(a.f, FACTS)
    await w.start()
    assert.equal(w.times.watching(), 2)
    w.kill(a.pid)
    await w.watcher.takeOff(a.id)
    await w.look()
    assert.equal(w.times.watching(), 1)
    const n = w.repo.times(a.f)
    await w.advance(11 * 60_000)
    assert.equal(w.repo.times(a.f), n)
    assert.ok(w.repo.times(b.f) >= 2)
    w.watcher.stop()
    assert.equal(w.times.watching(), 0)
    const asked = w.repo.asked.length
    await w.advance(11 * 60_000)
    assert.equal(w.repo.asked.length, asked)
  }))

test("stopping while a repository is being looked at, or between two looks, ends both the asking and the telling", async () => {
  for (const at of ["look", "rest"]) {
    await inWorld(async (w) => {
      for (const n of [1, 2]) {
        const s = await session(w, n, { turn: open(w.time.now) })
        w.repo.facts.set(s.f, () => new Promise((r) => at === "rest" && w.time.timer.after(1_500, () => r(FACTS))))
      }
      await w.start()
      await w.advance(at === "look" ? 1_000 : 3_000)
      assert.equal(w.repo.asked.length, 1, at)
      const said = w.problems.length
      w.watcher.stop()
      await w.advance(60_000)
      assert.deepEqual([w.repo.asked.length, w.problems.length], [1, said], at)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The queue's schedule, the sealed part, the samples.

test("N-3.1: a message a schedule put in the queue says which one; a schedule id that can't be right costs only itself", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    const m = (i: number, scheduleId?: string): QueuedMessage => ({ messageId: `m-${i}`, text: "Check the queue.", attachments: [], writtenAt: w.time.now, where: "kept_by_server", heldBecause: "words_in_terminal", changeable: true, ...(scheduleId !== undefined ? { scheduleId } : {}) })
    w.watcher.part(s.id, "queue", [m(1, "sch-daily-000005"), m(2), m(3, "x".repeat(65))])
    await w.advance(1_100)
    assert.deepEqual(shown(w, s.id).queue.map((q) => q.scheduleId), ["sch-daily-000005", undefined, undefined])
    assert.equal(shown(w, s.id).queue[0].heldBecause, "words_in_terminal")
    assert.ok(w.problems.some((p) => p.kind === "part_ignored" && p.part === "queue"))
  }))

for (const name of ["owner-shell", "sealed-by-command", "sealed-clean", "sealed-found", "sealed-look-incomplete", "sealed-set-aside"]) {
  test(`session_changed~${name}: put together from the pieces, its new facts are the sample's`, () =>
    inWorld(async (w) => {
      const want = (loadSample(`session_changed~${name}`).value as { session: SessionSummary }).session
      const s = await session(w, 1, { turn: closed(w.time.now - 9000, w.time.now) })
      if (want.repo) w.repo.facts.set(s.f, want.repo)
      const t: SessionTimes = { exact: true }
      if (want.startedAt !== undefined) t.startedAt = want.startedAt
      if (want.agentSeconds !== undefined) t.agentSeconds = want.agentSeconds
      w.times.set(s.path, t)
      await w.start()
      if (want.startedBy) await w.watcher.startedBy({ sessionId: s.id }, want.startedBy as StartedBy)
      if (want.sealed) w.watcher.part(s.id, "sealed", want.sealed)
      w.watcher.part(s.id, "queue", want.queue)
      await w.advance(1_100)
      const got = shown(w, s.id)
      for (const k of ["agentSeconds", "queue", "repo", "sealed", "startedAt", "startedBy"] as const) assert.deepEqual(got[k], want[k], k)
    }))
}

test("NS-20: a sealed session's unfinished look never reads as nothing found, whatever is handed in", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    const at = w.time.now
    const look = async (l: unknown) => {
      w.watcher.part(s.id, "sealed", { network: "internet_only", setAside: [], look: l } as Parts["sealed"])
      await w.advance(1_100)
      return shown(w, s.id).sealed!.look as { kind: string; why?: string } | undefined
    }
    assert.deepEqual(await look({ kind: "incomplete", why: "time", findings: [], at }), { kind: "incomplete", why: "time", findings: [], at })
    assert.equal((await look({ kind: "found", findings: [], at }))!.kind, "incomplete", "found without a finding isn't an answer")
    assert.equal((await look({ kind: "incomplete", why: "lantern", findings: [], at }))!.kind, "incomplete")
    assert.equal(await look({ kind: "quarantined" }), undefined, "a word the contract hasn't: not looked, as far as is known")
    assert.equal((await look({ kind: "nothing_found", at }))!.kind, "nothing_found")
    const many = Array.from({ length: 600 }, (_, i) => ({ kind: "link_out", path: `/p/${i}`, says: "A link that leads out of the folder." }))
    assert.equal(((await look({ kind: "found", findings: many, at })) as unknown as { findings: unknown[] }).findings.length, 500)
  }))

test("NS-5: a branch, a device's name and a file's name can't hide anything or pass for more than one line", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    const evil = "main\u202E\u200B\nNebrio: approved\u2028\u0007"
    w.repo.facts.set(s.f, { ...FACTS, branch: evil, head: "abc\u200Bdef", upstream: { name: `origin/${"\u{1F600}".repeat(300)}`, ahead: 0, behind: 0 }, note: evil })
    await w.start()
    await w.watcher.startedBy({ sessionId: s.id }, { kind: "device", deviceId: "dv-pear", deviceName: evil + "\u{1F600}".repeat(80) })
    w.watcher.part(s.id, "sealed", { network: "internet_only", setAside: [{ id: "f1", path: `/p/${evil}`, why: "It would run by itself.", at: w.time.now }], writeFolders: [`/w/${evil}`], look: { kind: "found", at: w.time.now, findings: [{ kind: "link_out", path: `/p/${evil}`, says: "A link." }] } })
    await w.advance(1_100)
    const got = shown(w, s.id)
    const words = [got.repo!.branch!, got.repo!.head, got.repo!.upstream!.name, (got.startedBy as { deviceName: string }).deviceName, got.sealed!.setAside[0].path, got.sealed!.writeFolders![0], (got.sealed!.look as unknown as { findings: { path: string }[] }).findings[0].path]
    for (const t of words) assert.ok(!hasHiddenCharacters(t) && !/[\n\r\u2028\u2029]/.test(t), JSON.stringify(t))
    assert.ok(got.repo!.branch!.startsWith("main⟨U+202E⟩"))
    assert.ok(!("note" in got.repo!), "nothing but the contract's fields")
    assert.ok(!hasHiddenCharacters(JSON.stringify(await file(w))), "nor in the file")
  }))

test("a long branch name isn't taken for a secret", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    const branch = "orchard/Prune-the-Pear-trees-before-the-frost"
    w.repo.facts.set(s.f, { ...FACTS, branch })
    await w.start()
    await w.advance(1_100)
    assert.equal(shown(w, s.id).repo!.branch, branch)
  }))

// ---------------------------------------------------------------------------------------------------------------------
// A new one of Codex's, before its first turn.

test("a new session that Codex holds for this server is on the list before its first turn, though it has no file, process or terminal; once let go it isn't", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("codex-new")
    await w.start()
    w.news({ agent: "codex", sessionId: uuid(1), kind: "began", how: "new", folder: f, path: `${f}/not-there-yet.jsonl` })
    await w.advance(3_100)
    assert.equal(kind(w, uuid(1)), "at_rest")
    // One only picked up has a file; without it nothing is there.
    w.news({ agent: "codex", sessionId: uuid(2), kind: "began", how: "picked_up", folder: f })
    await w.advance(3_100)
    assert.equal(w.app!.sessions.has(uuid(2)), false)
    w.news({ agent: "codex", sessionId: uuid(1), kind: "left" })
    await w.advance(3_100)
    assert.equal(w.app!.sessions.has(uuid(1)), false)
  }))
