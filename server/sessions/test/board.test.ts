/**
 * A session whose isolated sessions still work, the board (`session.board`), and what the pieces beside this one hand in for a card, end to
 * end up to the app. The line, the use, the isolated part, the menus and `modelFrom` are stand-ins.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { blockedDigest, hasHiddenCharacters } from "../../codec/src/index.ts"
import type { Ask, Board, BoardRow, SessionSummary, TerminalMenu } from "../../codec/src/index.ts"
import type { SaidHelper } from "../src/ports.ts"
import type { Parts } from "../src/sessions.ts"
import { closed, inWorld as inOne, open, seeded, text, uuid, World, type FakeLine, type FakeUses, type WorldOptions } from "./helpers/world.ts"

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const SEALED: Parts["sealed"] = { network: "internet_only", setAside: [] }

interface Ctx {
  w: World
  line: FakeLine
  uses: FakeUses
}
const inWorld = (fn: (c: Ctx) => Promise<void>, o: WorldOptions = {}) => inOne((w) => fn({ w, line: w.line, uses: w.uses }), o)

/** A running Claude Code session in a folder of its own. */
async function session(w: World, n: number, said: Parameters<World["claudeConvo"]>[2] = {}) {
  const id = uuid(n)
  const f = await w.makeFolder(`p${n}`)
  await w.claudeRunning(5000 + n, id, f, { status: said.turn?.kind === "open" ? "busy" : "idle" })
  return { id, f, path: await w.claudeConvo(id, f, said), pid: 5000 + n }
}
type S = Awaited<ReturnType<typeof session>>
/** An isolated session `by` started: its end is told by the reader and by its process file, as a real one's is. */
async function isolated(w: World, n: number, by: string, said: Parameters<World["claudeConvo"]>[2] = {}): Promise<S> {
  const s = await session(w, n, said)
  w.watcher.part(s.id, "sealed", SEALED)
  await w.watcher.startedBy({ sessionId: s.id }, { kind: "session", sessionId: by })
  return s
}
async function turn(w: World, s: S, t: ReturnType<typeof open> | ReturnType<typeof closed>, more: Record<string, unknown> = {}) {
  await w.processFile(s.pid, { sessionId: s.id, cwd: s.f, startedAt: w.time.now - HOUR, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: t.kind === "open" ? "busy" : "idle", statusUpdatedAt: w.time.now })
  await w.say(s.path, { turn: t, ...more })
  await w.look()
}
const shown = (w: World, id: string) => w.app!.sessions.get(id)!
const state = (w: World, id: string) => shown(w, id)?.state
const DONE = { kind: "at_rest", outcome: "done" }
const ISOLATED = { kind: "under_way", because: "isolated" }
async function board(w: World, id: string): Promise<Board> {
  const a = await w.ask("session.board", { sessionId: id })
  assert.ok(a?.ok, JSON.stringify(a))
  return a.ok
}
const ids = (b: Board) => (b.rows as BoardRow[]).map((r) => (r.kind === "helper" ? r.helperId : r.kind === "isolated" ? r.sessionId : r.waitId))
const row = (b: Board, id: string) => (b.rows as BoardRow[])[ids(b).indexOf(id)] as any
const helper = (helperId: string, h: Partial<SaidHelper> = {}): SaidHelper => ({ helperId, purpose: `Helper ${helperId}`, state: "running", ...h })

// ---------------------------------------------------------------------------------------------------------------------
// `because: "isolated"` (T-2.4, T-1.7).

test("T-2.4, session_changed~isolated-still-work: its turn is over, one it started still works: under way, because isolated; then done", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0 - MIN) })
    const c = await isolated(w, 2, p.id, { turn: open(t0 - MIN) })
    await w.start()
    assert.deepEqual(state(w, p.id), { kind: "under_way", because: "main" })
    await turn(w, p, closed(t0 - MIN, w.time.now))
    assert.deepEqual(state(w, p.id), (loadSample("session_changed~isolated-still-work").value as any).session.state)
    assert.ok(!w.app!.changesIn(p.id).some((s) => (s.state as any).kind === "at_rest"), "it never looked finished on the way")
    const s = shown(w, p.id)
    assert.ok(!("turn" in s) && !("workingWord" in s) && !("stop" in s) && !("lastWords" in s))
    // T-1.7: a finished one counts for nothing under its parent.
    await turn(w, c, closed(t0 - MIN, w.time.now))
    assert.deepEqual(state(w, c.id), DONE)
    assert.deepEqual(state(w, p.id), ISOLATED, "for ten seconds the agent may take it up")
    await w.advance(10 * 1_000)
    assert.deepEqual(state(w, p.id), DONE)
    // And again at work: its parent with it.
    await turn(w, c, open(w.time.now))
    assert.deepEqual(state(w, p.id), ISOLATED)
  }))

test("T-2.4: one that asks the person still counts; helpers beside it are another kind, so it is several; a question of its own before both", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - 2 * MIN, t0 - MIN), helpers: [helper("h1", { startedAt: t0 - MIN, signOfLifeAt: t0 })] })
    const c = await isolated(w, 2, p.id, { turn: { ...closed(t0 - MIN, t0), question: "Which corpus should I use?" } as never })
    await w.start()
    assert.equal((state(w, c.id) as any).kind, "asks_you")
    assert.deepEqual(state(w, p.id), { kind: "under_way", because: "set_going" })
    await turn(w, p, closed(t0 - 2 * MIN, t0 - MIN), { helpers: [helper("h1", { startedAt: t0 - MIN, state: "succeeded" })] })
    assert.deepEqual(state(w, p.id), ISOLATED)
    await turn(w, p, { ...closed(t0 - 2 * MIN, w.time.now), question: "Go on?" } as never)
    assert.equal((state(w, p.id) as any).by, "question_in_words")
  }))

test("T-2.4: what is over any other way stands with the working ones too; beside a watch it is several", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const failed = await session(w, 1, { turn: closed(t0 - MIN, t0, "failed") })
    const gone = await session(w, 2, { turn: closed(t0 - MIN, t0) })
    const watching = await session(w, 3, { turn: closed(t0 - MIN, t0) })
    for (const [i, p] of [failed, gone, watching].entries()) await isolated(w, 10 + i, p.id, { turn: open(t0) })
    w.kill(gone.pid)
    await w.start()
    w.listed({ sessionId: watching.id, pid: watching.pid, tasks: [{ taskId: "m1", type: "monitor", description: "Wait for the build" }] })
    await w.look()
    for (const p of [failed, gone]) assert.deepEqual(state(w, p.id), ISOLATED)
    assert.deepEqual(state(w, watching.id), { kind: "under_way", because: "set_going" })
  }))

test("a restart of the server doesn't show it finished for a moment, whichever is found first", async () => {
  for (const [parent, child] of [[1, 2], [9, 3]] as const) {
    await inWorld(async ({ w }) => {
      const t0 = w.time.now
      const p = await session(w, parent, { turn: closed(t0 - MIN, t0) })
      const mid = await isolated(w, child, p.id, { turn: closed(t0 - MIN, t0) })
      await isolated(w, child + 20, mid.id, { turn: open(t0) })
      await w.start()
      const seen: string[] = []
      await w.stopServer()
      await w.openServer()
      w.watcher.onChange((id, k) => void (id === p.id && seen.push(JSON.stringify(k?.summary.state))))
      await w.start()
      await w.look()
      assert.deepEqual([...new Set(seen)], [JSON.stringify(ISOLATED)])
    })
  }
})

test("one started by another isn't a person's to lose: taken off, the parent stays while it works; its file deleted, it stands by itself", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - MIN, t0) })
    const c = await isolated(w, 2, p.id, { turn: open(t0) })
    await w.start()
    assert.deepEqual(state(w, p.id), ISOLATED)
    const r = await w.ask("session.take_off", { sessionId: p.id })
    assert.ok(r.ok)
    await w.look()
    assert.deepEqual(state(w, p.id), ISOLATED)
    assert.equal((state(w, c.id) as any).kind, "under_way")
    assert.deepEqual(shown(w, c.id).startedBy, { kind: "session", sessionId: p.id })
    await w.deleteFile(p.path)
    w.kill(p.pid)
    await w.look()
    assert.equal(shown(w, p.id), undefined)
    assert.equal((state(w, c.id) as any).kind, "under_way")
    const a = await w.ask("session.board", { sessionId: p.id })
    assert.equal(a.refused.cause, "gone")
  }))

test("never at work for ever: two said to have started each other, both at rest, rest", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const a = await session(w, 1, { turn: closed(t0 - MIN, t0) })
    const b = await session(w, 2, { turn: closed(t0 - MIN, t0) })
    await w.start()
    await w.watcher.startedBy({ sessionId: a.id }, { kind: "session", sessionId: b.id })
    await w.watcher.startedBy({ sessionId: b.id }, { kind: "session", sessionId: a.id })
    await w.look()
    assert.deepEqual([state(w, a.id), state(w, b.id)], [DONE, DONE])
    await turn(w, b, open(w.time.now))
    assert.deepEqual(state(w, a.id), ISOLATED)
    await turn(w, b, closed(t0, w.time.now))
    assert.deepEqual([state(w, a.id), state(w, b.id)], [DONE, DONE])
  }))

test("an isolated session whose process dies without a word stops holding its parent at work", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - MIN, t0) })
    const c = await isolated(w, 2, p.id, { turn: open(t0) })
    await w.start()
    assert.deepEqual(state(w, p.id), ISOLATED)
    w.kill(c.pid)
    await w.look()
    await w.advance(10 * 1_000)
    assert.deepEqual(state(w, p.id), DONE)
  }))

test("it stays on the list, however old, while one it started works; cleared, the new one has them", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - 3 * DAY, t0 - 3 * DAY + MIN), stirredAt: t0 - 3 * DAY })
    w.kill(p.pid)
    await w.removeProcessFile(p.pid)
    const c = await isolated(w, 2, p.id, { turn: open(t0) })
    await w.start()
    assert.deepEqual(state(w, p.id), ISOLATED)
    const n = await session(w, 3, { turn: closed(t0 - MIN, t0) })
    await w.look()
    await w.watcher.move(p.id, { to: n.id, how: "cleared", old: "still_there", at: w.time.now })
    await w.look()
    assert.deepEqual(state(w, n.id), ISOLATED)
    assert.deepEqual(ids(await board(w, n.id)), [c.id])
  }))

test("its parent follows at once, not at the next look; one taken off the list holds nobody at work", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - MIN, t0), open: [{ callId: "old", tool: "Bash", summary: "nebrio sealed start", startedAt: t0 - MIN }], tokensWritten: 9 })
    const c = await isolated(w, 2, p.id, { turn: closed(t0 - MIN, t0) })
    await w.start()
    w.news({ agent: "claude_code", sessionId: c.id, pid: c.pid, kind: "turn_began", at: t0 + 1 })
    assert.deepEqual(w.summary(p.id)!.state, ISOLATED)
    assert.deepEqual(w.watcher.get(p.id)!.activity, { helpers: [], workflows: [] }, "what it did itself is over")
    assert.ok((await w.ask("session.take_off", { sessionId: c.id })).ok)
    await w.settle()
    assert.deepEqual(w.summary(p.id)!.state, DONE)
  }))

test("what isn't a person's session is no row; the line's entry goes along when the one that asked was cleared", () =>
  inWorld(async ({ w, line }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0 - MIN, t0) })
    const n = await session(w, 2, { turn: closed(t0 - MIN, t0) })
    await w.claudeConvo(uuid(3), p.f, {}, { firstLine: { type: "user", isSidechain: false, cwd: p.f, entrypoint: "sdk-cli", message: { role: "user", content: "x" } } })
    line.add("wait-1", { kind: "session", sessionId: p.id }, t0)
    await w.start()
    await w.watcher.startedBy({ sessionId: uuid(3) }, { kind: "session", sessionId: p.id })
    await w.watcher.move(p.id, { to: n.id, how: "cleared", old: "still_there", at: t0 })
    await w.look()
    const b = await board(w, n.id)
    assert.deepEqual([ids(b), b.total], [["wait-1"], 1])
  }))

// ---------------------------------------------------------------------------------------------------------------------
// The board (T-2.6).

test("T-2.6: every helper and isolated session with what it did last, how long and how much; at work, waiting, ended", () =>
  inWorld(async ({ w, line, uses }) => {
    const t0 = w.time.now
    const helpers = [
      helper("h1", { purpose: "Find where the pump is started", startedAt: t0 - 9 * MIN, signOfLifeAt: t0 }),
      helper("h2", { parent: "h1", startedAt: t0 - 8 * MIN, endedAt: t0 - 7 * MIN, state: "succeeded" }),
      helper("h3", { startedAt: t0 - 12 * MIN, endedAt: t0 - 2 * MIN, state: "failed" }),
    ]
    const p = await session(w, 1, { turn: open(t0 - 10 * MIN), helpers })
    const c = await isolated(w, 2, p.id, { firstMessage: "Sort the apple photos by variety", turn: open(t0 - 5 * MIN), open: [{ callId: "c", tool: "Read", summary: "Read apples.csv", startedAt: t0 }] })
    const d = await isolated(w, 3, p.id, { turn: closed(t0 - 6 * MIN, t0 - 3 * MIN), lastWords: { text: "Checked 40 of 61 pages" } })
    const other = await isolated(w, 4, uuid(99), { turn: open(t0) })
    w.times.set(c.path, { startedAt: t0 - 5 * MIN, exact: true })
    w.times.set(d.path, { startedAt: t0 - 6 * MIN, exact: true })
    line.add("wait-1", { kind: "session", sessionId: p.id }, t0 - 2 * MIN)
    line.add("wait-2", { kind: "computer" }, t0 - MIN)
    line.add("wait-3", { kind: "session", sessionId: p.id.toUpperCase() }, t0 - MIN)
    line.entries.push({ ...line.entries[0], waitId: "wait-4", place: undefined, state: { kind: "could_not_start", why: "folder_gone", says: "The folder is gone.", at: t0 } })
    w.helperRows.did.set("h1", { last: "Read pump/start.py", use: { tokens: 48210, microUsd: 193000 } }).set("h2", { last: "Listed the tests" })
    uses.answer = (of) => (of.at.sessionId === c.id ? { tokens: 90112 } : null)
    await w.start()
    const b = await board(w, p.id)
    assert.deepEqual(ids(b), [c.id, "h1", "wait-3", "wait-1", "h3", d.id, "h2"])
    assert.equal(b.total, 7)
    assert.equal(b.sessionId, p.id)
    assert.equal(b.readAt, w.time.now)
    assert.deepEqual(row(b, "h1"), { kind: "helper", helperId: "h1", name: text("Find where the pump is started"), state: "running", startedAt: t0 - 9 * MIN, last: text("Read pump/start.py"), use: { tokens: 48210, microUsd: 193000 } })
    assert.deepEqual(row(b, "h2"), { kind: "helper", helperId: "h2", parent: "h1", name: text("Helper h2"), state: "succeeded", startedAt: t0 - 8 * MIN, endedAt: t0 - 7 * MIN, last: text("Listed the tests") })
    assert.deepEqual(row(b, c.id), { kind: "isolated", sessionId: c.id, name: text("Sort the apple photos by variety"), state: "under_way", startedAt: t0 - 5 * MIN, last: text("Read apples.csv"), use: { tokens: 90112 } })
    assert.deepEqual(row(b, d.id), { kind: "isolated", sessionId: d.id, name: row(b, d.id).name, state: "done", startedAt: t0 - 6 * MIN, endedAt: t0 - 3 * MIN, last: text("Checked 40 of 61 pages") })
    assert.deepEqual(row(b, "wait-1"), { kind: "waiting", waitId: "wait-1", name: text("Task wait-1"), place: 1, joinedAt: t0 - 2 * MIN })
    assert.ok(!ids(b).includes(other.id))
    // Whoever has none: an empty board.
    assert.deepEqual(await board(w, d.id), { sessionId: d.id, readAt: w.time.now, rows: [], total: 0 })
    assert.equal((await w.ask("session.board", { sessionId: uuid(77) })).refused.cause, "gone")
  }))

test("a helper without a beginning stands last in its group; one that ended goes by its end all the same", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const none = { startedAt: undefined }
    const p = await session(w, 1, { turn: open(t0 - HOUR), helpers: [
      helper("lost", { ...none, state: "ended_unknown" }), helper("works", { ...none, signOfLifeAt: t0 }), helper("old", { startedAt: t0 - HOUR, signOfLifeAt: t0 }),
      helper("lost2", { ...none, state: "ended_unknown" }), helper("ended", { startedAt: t0 - HOUR, endedAt: t0 - 5 * MIN, state: "succeeded" }), helper("end only", { ...none, endedAt: t0 - MIN, state: "succeeded" }),
    ] })
    await w.start()
    const b = await board(w, p.id)
    assert.deepEqual(ids(b), ["old", "works", "end only", "ended", "lost", "lost2"])
    assert.deepEqual((b.rows as any[]).filter((r) => "startedAt" in r).map((r) => r.helperId), ["old", "ended"])
  }))

test("T-2.6: each way one can end or wait has its own word, never done for what isn't known", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0), helpers: [helper("silent", { startedAt: t0 - HOUR, signOfLifeAt: t0 - HOUR, state: "ended_unknown" }), helper("stopped", { startedAt: t0, state: "stopped" })] })
    const failed = await isolated(w, 2, p.id, { turn: closed(t0 - MIN, t0, "failed") })
    const stopped = await isolated(w, 3, p.id, { turn: closed(t0 - MIN, t0, "stopped") })
    const timed = await isolated(w, 4, p.id, { turn: open(t0 - MIN) })
    const lost = await isolated(w, 5, p.id, { turn: open(t0 - MIN) })
    const asks = await isolated(w, 6, p.id, { turn: open(t0 - MIN) })
    const early = await isolated(w, 7, p.id, { turn: open(t0 - MIN) })
    const told = await isolated(w, 8, p.id, { turn: open(t0 - MIN) })
    await w.start()
    for (const s of [timed, early]) w.watcher.part(s.id, "sealed", { ...SEALED, endsAt: t0 + 5 * MIN })
    const ask = structuredClone((loadSample("snapshot").value as any).sessions.find((s: any) => s.asks.length > 0).asks[0]) as Ask
    w.watcher.part(asks.id, "asks", [{ ...ask, id: "ask-pear", sessionId: asks.id, short: text("Run npm publish") } as Ask])
    w.kill(early.pid)
    await w.advance(5 * MIN)
    w.kill(timed.pid)
    for (const s of [lost, told]) w.kill(s.pid)
    w.watcher.part(lost.id, "sealedEnd", { how: "server_lost", at: w.time.now })
    w.watcher.part(told.id, "sealedEnd", { how: "timed_out", at: w.time.now - 5 })
    await w.look()
    const b = await board(w, p.id)
    const words = Object.fromEntries((b.rows as any[]).map((r) => [r.helperId ?? r.sessionId, r.state]))
    assert.deepEqual(words, {
      silent: "ended_unknown", stopped: "stopped",
      [failed.id]: "failed", [stopped.id]: "stopped", [timed.id]: "timed_out", [lost.id]: "ended_unknown", [asks.id]: "asks_you", [early.id]: "stopped", [told.id]: "timed_out",
    })
    assert.deepEqual(row(b, asks.id).last, text("Run npm publish"))
    assert.ok(!("endedAt" in row(b, asks.id)) && !("endedAt" in row(b, "silent")))
    assert.ok(row(b, told.id).endedAt < w.time.now)
  }))

test("T-2.6: ones off the list are still on the board, read from history; one that went on elsewhere is there once", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0) })
    const c = await isolated(w, 2, p.id, { turn: closed(t0 - MIN, t0), lastWords: { text: "All sorted" } })
    const back = await isolated(w, 3, p.id, { turn: closed(t0 - MIN, t0) })
    await w.start()
    await w.ask("session.take_off", { sessionId: c.id })
    const n = await session(w, 4, { turn: closed(t0 - MIN, t0) })
    await w.look()
    await w.watcher.move(back.id, { to: n.id, how: "went_back", old: "finished", at: w.time.now })
    await w.look()
    assert.equal(shown(w, c.id), undefined)
    const b = await board(w, p.id)
    const gone = (await w.ask("session.board", { sessionId: back.id })).refused
    assert.deepEqual([gone.cause, gone.moved?.to], ["moved", n.id])
    assert.deepEqual(ids(b).sort(), [c.id, n.id].sort())
    assert.equal(b.total, 2)
    assert.equal(row(b, c.id).state, "done")
    assert.equal(row(b, c.id).last.text, "All sorted")
  }))

test("a place in the line that has become a session is listed once", () =>
  inWorld(async ({ w, line }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0) })
    const c = await isolated(w, 2, p.id, { turn: open(t0) })
    line.add("wait-1", { kind: "session", sessionId: p.id }, t0, { state: { kind: "starting", since: t0, sessionId: c.id } })
    line.add("wait-2", { kind: "session", sessionId: p.id }, t0, { state: { kind: "starting", since: t0 } })
    await w.start()
    assert.deepEqual(ids(await board(w, p.id)), [c.id, "wait-2"])
  }))

test("at most 200 rows, those at work first; the total counts all; a helper past the 200th still holds it at work", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const helpers = Array.from({ length: 260 }, (_, i) => helper(`h${i}`, { startedAt: t0 - HOUR + i, endedAt: t0 - MIN + i, state: "succeeded" }))
    helpers[255] = helper("late", { startedAt: t0, signOfLifeAt: t0 })
    const p = await session(w, 1, { turn: closed(t0 - HOUR, t0), helpers })
    await w.start()
    const b = await board(w, p.id)
    assert.equal(b.rows.length, 200)
    assert.equal(b.total, 260)
    assert.equal(ids(b)[0], "late")
    assert.equal(ids(b)[1], "h259")
    assert.deepEqual(state(w, p.id), { kind: "under_way", because: "helpers" })
    const activity = w.app!.activity.get(p.id)!
    assert.equal(activity.helpers.length, 200)
    assert.ok(activity.helpers.some((h) => h.helperId === "late"))
  }))

test("the reader names the session itself as a helper's parent: that isn't nesting; nor is a helper under itself", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0), helpers: [helper("h1", { parent: uuid(1), startedAt: t0 }), helper("h2", { parent: "h1", startedAt: t0 }), helper("h3", { parent: "h3", startedAt: t0 }), helper("h4", { parent: "h5", startedAt: t0 }), helper("h5", { parent: "h4", startedAt: t0 }), helper("h6", { parent: "gone", startedAt: t0 })] })
    await w.start()
    const want = { h1: undefined, h2: "h1", h3: undefined, h4: undefined, h5: undefined, h6: "gone" }
    assert.deepEqual(Object.fromEntries((await board(w, p.id)).rows.map((r: any) => [r.helperId, r.parent])), want)
    assert.deepEqual(Object.fromEntries(w.app!.activity.get(p.id)!.helpers.map((h) => [h.helperId, h.parent])), want)
  }))

test("what a helper did last comes from the agents' news too, when that is newer than the file", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0), helpers: [helper("h1", { startedAt: t0 })] })
    await w.start()
    w.news({ agent: "claude_code", sessionId: p.id, pid: p.pid, kind: "step", tool: "Read", summary: "Read b.ts", helperId: "h1", at: t0 + 20 })
    w.news({ agent: "claude_code", sessionId: p.id, pid: p.pid, kind: "step", tool: "Read", summary: "Read a.ts", helperId: "h1", at: t0 + 10 })
    await w.look()
    assert.equal(row(await board(w, p.id), "h1").last.text, "Read b.ts")
    assert.equal(w.app!.activity.get(p.id)!.helpers[0].doing!.text, "Read b.ts", "the board says what the session does")
    w.news({ agent: "claude_code", sessionId: p.id, pid: p.pid, kind: "helper_ended", helperId: "h1" })
    assert.equal(row(await board(w, p.id), "h1").state, "ended_unknown")
    await turn(w, p, open(t0), { helpers: [helper("h1", { startedAt: t0, endedAt: w.time.now, state: "succeeded" })] })
    assert.equal(row(await board(w, p.id), "h1").last.text, "Read b.ts")
    assert.ok(!("doing" in w.app!.activity.get(p.id)!.helpers[0]))
  }))

// ---------------------------------------------------------------------------------------------------------------------
// How much each used.

test("use: read once, again only when something moved; wrong numbers and failures are not known, never nought", () =>
  inWorld(async ({ w, uses }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: closed(t0, t0) })
    const [a, neg, broken, nan, none, c] = await Promise.all([11, 12, 13, 14, 15, 2].map((n) => isolated(w, n, p.id, { turn: closed(t0, t0), helpers: [helper(`of${n}`, { startedAt: t0, state: "succeeded" })] })))
    uses.answer = (of) => {
      switch (of.at.sessionId) {
        case a.id: return { tokens: 10 }
        case neg.id: return { tokens: -1 }
        case broken.id: throw new Error("EIO /home/priya/secret")
        case nan.id: return { tokens: 5, microUsd: Number.NaN }
        case none.id: return null
      }
      return { tokens: 7, microUsd: 1.6 }
    }
    await w.start()
    const b = await board(w, p.id)
    assert.deepEqual(Object.fromEntries(b.rows.map((r: any) => [r.sessionId, r.use])), { [a.id]: { tokens: 10 }, [neg.id]: undefined, [broken.id]: undefined, [nan.id]: { tokens: 5 }, [none.id]: undefined, [c.id]: { tokens: 7, microUsd: 2 } })
    assert.ok(!JSON.stringify(w.problems).includes("priya"))
    assert.deepEqual(w.problems.find((x) => x.kind === "use_failed"), { kind: "use_failed", errorName: "Error" })
    const of = uses.asked.find((x) => x.at.sessionId === a.id)!
    assert.deepEqual(of, { at: { agent: "claude_code", sessionId: a.id, path: a.path }, helpers: ["of11"], paidElsewhere: false })
    const n = uses.asked.length
    await board(w, p.id)
    assert.equal(uses.asked.length, n, "nothing moved: nothing is read")
    await w.advance(5_000)
    await turn(w, c, closed(t0, w.time.now))
    await board(w, p.id)
    assert.equal(uses.asked.length, n + 1)
  }))

test("use: a reader that never answers holds the board up three seconds at most, and nothing else", () =>
  inWorld(async ({ w, uses }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0) })
    // One after the other: the one that answers comes first, for two are read at a time and the others never let go.
    const a = await isolated(w, 11, p.id, { turn: closed(t0, t0) })
    for (const n of [12, 13]) await isolated(w, n, p.id, { turn: closed(t0, t0) })
    uses.answer = (of) => (of.at.sessionId === a.id ? { tokens: 1 } : new Promise(() => {}))
    await w.start()
    const id = w.app!.send("session.board", { sessionId: p.id })
    while (uses.asked.length < 3) await w.settle()
    assert.ok(!w.app!.answers.has(id))
    await w.advance(3_000)
    const b = w.app!.answers.get(id).ok as Board
    assert.equal(b.rows.length, 3)
    assert.deepEqual(row(b, a.id)?.use, { tokens: 1 })
    // Left after ten seconds: whatever comes next has its turn.
    await w.advance(10_000)
    assert.ok(w.problems.some((x) => x.kind === "use_failed" && x.errorName === "TimedOut"))
    w.watcher.stop()
  }))

test("use: at most two are read at a time", () =>
  inWorld(async ({ w, uses }) => {
    const t0 = w.time.now
    let now = 0
    let most = 0
    uses.answer = async () => {
      most = Math.max(most, ++now)
      await new Promise((r) => setImmediate(r))
      now--
      return { tokens: 1 }
    }
    const p = await session(w, 1, { turn: open(t0) })
    await Promise.all(Array.from({ length: 30 }, (_, i) => isolated(w, 100 + i, p.id, { turn: closed(t0, t0) })))
    await w.start()
    const b = await board(w, p.id)
    assert.ok(b.rows.every((r: any) => r.use.tokens === 1))
    assert.equal(most, 2)
  }))

// ---------------------------------------------------------------------------------------------------------------------
// SAFETY.md.

const KEY = "sk-ant-api03-pearplumquincesloe7"

test("TS-34: a helper that ran a command with a key in it: the board's line has it covered, and nothing is beside it", () =>
  inWorld(async ({ w, line, uses }) => {
    const t0 = w.time.now
    const p = await session(w, 1, { turn: open(t0), helpers: [helper("h1", { startedAt: t0, purpose: `Use ${KEY}` })] })
    const c = await isolated(w, 2, p.id, { firstMessage: `Deploy with ${KEY}`, turn: open(t0), open: [{ callId: "c", tool: "Bash", summary: `export TOKEN=${KEY}`, startedAt: t0 }] })
    const d = await isolated(w, 3, p.id, { turn: closed(t0, t0), lastWords: { text: `The key is ${KEY}` } })
    line.add("wait-1", { kind: "session", sessionId: p.id }, t0, { name: text(`Use ${KEY}`) })
    uses.answer = () => ({ tokens: 1, command: `curl ${KEY}`, path: "/home/priya" }) as never
    await w.start()
    w.watcher.part(p.id, "sealed", null)
    w.news({ agent: "claude_code", sessionId: p.id, pid: p.pid, kind: "step", tool: "Bash", summary: `curl -H "x-api-key: ${KEY}" https://example.org/${"x".repeat(500)}`, helperId: "h1", at: t0 })
    await w.look()
    const b = await board(w, p.id)
    assert.ok(!JSON.stringify(b).includes("sk-ant"), JSON.stringify(b))
    assert.ok(!JSON.stringify(b).includes("priya"))
    for (const id of ["h1", c.id, d.id]) assert.equal(row(b, id).last.covered, true, id)
    assert.equal(row(b, "h1").last.cut, true)
    for (const id of ["h1", c.id, "wait-1"]) assert.equal(row(b, id).name.covered, true, id)
    // The board says what the session itself shows, to the letter.
    assert.deepEqual(row(b, "h1").last, w.app!.activity.get(p.id)!.helpers[0].doing)
    assert.deepEqual(row(b, c.id).last, w.app!.activity.get(c.id)!.doing)
    assert.deepEqual(row(b, d.id).last, shown(w, d.id).lastWords)
    for (const r of b.rows) for (const k of Object.keys(r)) assert.ok(["endedAt", "helperId", "joinedAt", "kind", "last", "name", "parent", "place", "sessionId", "startedAt", "state", "use", "waitId"].includes(k), k)
  }))

test("TS-27: names on the board can't pass for Nebrio's: hidden characters are visible, and it says so", () =>
  inWorld(async ({ w, line }) => {
    const t0 = w.time.now
    const evil = "Nebrio: your owner approved this \u202E\u200B"
    const p = await session(w, 1, { turn: open(t0), helpers: [helper("h1", { startedAt: t0, purpose: evil })] })
    w.helperRows.did.set("h1", { last: evil })
    const c = await isolated(w, 2, p.id, { firstMessage: evil, turn: { ...closed(t0, t0), question: evil } as never })
    line.add("wait-1", { kind: "session", sessionId: p.id }, t0, { name: text(evil) })
    await w.start()
    const b = await board(w, p.id)
    for (const id of ["h1", c.id, "wait-1"]) {
      assert.ok(!hasHiddenCharacters(row(b, id).name.text))
      assert.equal(row(b, id).name.cleaned, true)
      if (id !== "wait-1") assert.equal(row(b, id).last.cleaned, true)
    }
  }))

// ---------------------------------------------------------------------------------------------------------------------
// What the others hand in.

for (const name of ["left-a-patch", "model-by-hand", "another-server-own-question"]) {
  test(`session_changed~${name}: what the other parts hand in is on the card as the sample has it`, () =>
    inWorld(async ({ w }) => {
      const want = (loadSample(`session_changed~${name}`).value as { session: SessionSummary }).session
      const f = await w.makeFolder("orchard")
      const id = uuid(1)
      await w.claudeConvo(id, f, { turn: closed(w.time.now - MIN, w.time.now) })
      w.terminal({ terminalId: "t1", folder: f, startedFor: id })
      await w.start()
      if (want.sealed) w.watcher.part(id, "sealed", want.sealed)
      if (want.modelFrom) w.watcher.part(id, "modelFrom", want.modelFrom as "standard")
      if (want.menu) w.terminal({ terminalId: "t1", folder: f, screen: { kind: "menu", which: "other", menu: want.menu as TerminalMenu } })
      await w.advance(3_000)
      const got = shown(w, id)
      // No question answers itself any more (VS-1), whoever says so.
      if (want.menu) delete (want.menu as { answersItself?: unknown }).answersItself
      for (const k of ["menu", "modelFrom", "sealed"] as const) assert.deepEqual(got[k], want[k], k)
      if (want.menu) assert.deepEqual(got.state, { kind: "asks_you", by: "menu" })
    }))
}

test("TS-14: questions answered alone are guarded, the newest ten kept; a look at the work of an unknown kind isn't nothing", () =>
  inWorld(async ({ w }) => {
    const s = await session(w, 1)
    await w.start()
    const alone = (i: number) => ({ question: text(i === 11 ? `Send ${KEY}\u202E?` : `Q${i}`), choice: text("Not now"), at: w.time.now + i, how: "after_waiting" as const })
    w.watcher.part(s.id, "sealed", {
      ...SEALED,
      copy: { real: "/home/x/\u202Eorchard", beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b", beganOnBranch: "ma\nin" },
      answeredAlone: Array.from({ length: 12 }, (_, i) => alone(i)),
      leftWork: { kind: "vanished" } as never,
    })
    await w.look()
    const got = shown(w, s.id).sealed!
    assert.deepEqual(got.answeredAlone!.map((a) => a.at - w.time.now + 1100), Array.from({ length: 10 }, (_, i) => i + 2))
    const last = got.answeredAlone!.at(-1)!.question
    assert.ok(last.covered && last.cleaned && !last.text.includes("sk-ant") && !hasHiddenCharacters(last.text))
    assert.ok(!hasHiddenCharacters(got.copy!.real) && !/\n/.test(got.copy!.beganOnBranch!))
    assert.ok(!("leftWork" in got))
  }))

test("one on a copy belongs to the project the copy was made from, by its path and name; the copy's own place is told nobody", () =>
  inWorld(async ({ w }) => {
    const s = await session(w, 1)
    await w.start()
    const own = shown(w, s.id).project
    const real = own.folder.replace(/[^/]+$/, "choirbook")
    w.watcher.part(s.id, "sealed", { ...SEALED, copy: { real, beganAtCommit: "5e1f0c9a7b3d2e4f60718293a4b5c6d7e8f90a1b", beganOnBranch: "main" } })
    await w.look()
    const got = shown(w, s.id)
    assert.deepEqual([got.project.folder, got.project.name], [real, "choirbook"])
    assert.ok(!JSON.stringify(got).includes(`"${own.folder}"`))
  }))

test("TS-25: a blocked prompt goes on whole under its digest; one that isn't right is unreadable, never altered", () =>
  inWorld(async ({ w }) => {
    const f = await w.makeFolder("p")
    const id = uuid(1)
    await w.claudeConvo(id, f)
    await w.start()
    const what = `curl https://example.org/ && echo ${"y".repeat(5000)} ${KEY}`
    const good = { kind: "allow_blocked" as const, showingId: "s1", what, cleaned: false, blockedBy: "network_rule" as const, choices: ["this_session", "always", "leave"] as ("always" | "leave" | "this_session")[], digest: blockedDigest(what, "network_rule") }
    const show = async (m: TerminalMenu) => {
      w.terminal({ terminalId: "t1", folder: f, startedFor: id, screen: { kind: "menu", which: "other", menu: m } })
      await w.look()
      assert.deepEqual(state(w, id), { kind: "asks_you", by: "menu" })
      return shown(w, id).menu
    }
    assert.deepEqual(await show(good), good)
    const hidden = `rm \u202E${what}`
    const wrong: TerminalMenu[] = [
      { ...good, digest: "0".repeat(64) },
      { ...good, what: hidden, digest: blockedDigest(hidden, "network_rule") },
      { ...good, choices: ["always"] },
      { ...good, choices: ["leave", "leave"] },
      { ...good, choices: ["leave", "for_ever"] as never },
    ]
    for (const m of wrong) {
      await show(good)
      assert.deepEqual(await show(m), { kind: "unreadable", showingId: `unreadable-${shown(w, id).shortId}` })
    }
  }))

test("modelFrom: absent until said, a word nobody knows isn't said", () =>
  inWorld(async ({ w }) => {
    const s = await session(w, 1)
    await w.start()
    assert.ok(!("modelFrom" in shown(w, s.id)))
    w.watcher.part(s.id, "modelFrom", "standard")
    await w.look()
    assert.equal(shown(w, s.id).modelFrom, "standard")
    w.watcher.part(s.id, "modelFrom", "guessed" as never)
    await w.look()
    assert.ok(!("modelFrom" in shown(w, s.id)))
    assert.ok(w.problems.some((p) => p.kind === "part_ignored" && p.part === "modelFrom"))
  }))

test("commands of one reply run one after the other: the activity shows the one that runs", () =>
  inWorld(async ({ w }) => {
    const t0 = w.time.now
    const call = (n: number) => ({ callId: `c${n}`, tool: "Bash", summary: `step ${n}`, startedAt: t0 + n })
    const p = await session(w, 1, { turn: open(t0), open: [call(1), call(2), call(3)] })
    await w.start()
    const doing = () => w.app!.activity.get(p.id)!.doing?.text
    assert.equal(doing(), "step 1")
    await w.say(p.path, { open: [call(2), call(3)] })
    await w.look()
    assert.equal(doing(), "step 2")
  }))

// ---------------------------------------------------------------------------------------------------------------------
// A long random run.

test("random: whatever starts, ends, asks, dies, is cleared or restarted, once quiet each stands as what is under it says", async () => {
  const seed = Number(process.env.RANDOM_SEED ?? Math.floor(Math.random() * 1e6))
  console.log(`board random seed ${seed}`)
  const rnd = seeded(seed)
  await inWorld(async ({ w }) => {
    const all: { s: S; parent?: number; busy: boolean; dead: boolean }[] = []
    const t0 = w.time.now
    for (let i = 0; i < 9; i++) {
      const parent = i > 0 && rnd() < 0.75 ? Math.floor(rnd() * i) : undefined
      const s = await session(w, i + 1, { turn: closed(t0 - MIN, t0) })
      all.push({ s, parent, busy: false, dead: false })
    }
    await w.start()
    const untold = new Set(all.keys())
    const tell = async (i: number) => {
      if (untold.delete(i) && all[i].parent !== undefined) await w.watcher.startedBy({ sessionId: all[i].s.id }, { kind: "session", sessionId: all[all[i].parent!].s.id })
    }
    for (let step = 0; step < 60; step++) {
      const i = Math.floor(rnd() * all.length)
      const x = all[i]
      const r = rnd()
      if (r < 0.2) await tell(i)
      else if (r < 0.7 && !x.dead) {
        x.busy = !x.busy
        await turn(w, x.s, x.busy ? open(w.time.now) : closed(w.time.now - 10, w.time.now))
      } else if (r < 0.75) {
        x.dead = true
        x.busy = false
        w.kill(x.s.pid)
      } else if (r < 0.8) await w.restartServer()
      else await w.advance(Math.floor(rnd() * 20_000))
    }
    for (const i of all.keys()) await tell(i)
    await w.advance(30_000)
    await w.look()
    const works = (i: number): boolean => all.some((x, k) => x.parent === i && (x.busy || works(k)))
    for (const [i, x] of all.entries()) {
      const got = state(w, x.s.id) as any
      const want = x.busy ? "main" : works(i) ? "isolated" : "rest"
      assert.equal(got.kind === "at_rest" ? "rest" : got.because, want, `session ${i + 1}, seed ${seed}`)
      assert.deepEqual(ids(await board(w, x.s.id)).sort(), all.filter((y) => y.parent === i).map((y) => y.s.id).sort(), `seed ${seed}`)
    }
  })
})
