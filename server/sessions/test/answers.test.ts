/** The answers and events of the contract's samples, made from what the watcher sees; and the look-ups with the real finder of conversations. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { Finder } from "../../conversations/src/index.ts"
import { knownSessions, sessionsInTerminals } from "../src/offers.ts"
import type { SaidHelper } from "../src/ports.ts"
import { closed, inWorld, open, uuid, World } from "./helpers/world.ts"

type Json = any
const MIN = 60_000
const DAY = 24 * 60 * MIN
const sample = (name: string): Json => loadSample(name).value
/** A turn of a minute. */
const minuteOf = (at: number, how?: "done" | "stopped") => closed(at - MIN, at, how)

async function session(w: World, n: number, said: Json = {}, folder = "choirbook") {
  const f = await w.makeFolder(folder)
  await w.claudeRunning(5000 + n, uuid(n), f, { status: said.turn?.kind === "open" ? "busy" : "idle" })
  return { id: uuid(n), f, pid: 5000 + n, path: await w.claudeConvo(uuid(n), f, said) }
}

test("session.board.answer: a helper, one under it, an isolated one that asks, one that waits and one out of time, each as in the sample", () =>
  inWorld(async (w) => {
    const want = sample("session.board.answer").ok
    const [h1, asks, waits, h2, over] = want.rows
    const startsAt = (r: Json) => r.startedAt
    const helpers: SaidHelper[] = [
      { helperId: h1.helperId, purpose: h1.name.text, state: "running", startedAt: startsAt(h1), signOfLifeAt: want.readAt },
      { helperId: h2.helperId, purpose: h2.name.text, state: "ended_unknown", startedAt: startsAt(h2), parent: h1.helperId } as SaidHelper,
    ]
    const parent = await session(w, 1, { turn: open(want.readAt - 2 * MIN), helpers })
    const a = await session(w, 2, { firstMessage: asks.name.text, turn: { ...minuteOf(want.readAt - MIN), question: asks.last.text }, lastWords: { text: asks.last.text } })
    const b = await session(w, 3, { firstMessage: over.name.text, turn: minuteOf(over.endedAt, "stopped"), lastWords: { text: over.last.text }, stirredAt: over.endedAt })
    w.times.set(a.path, { exact: true, startedAt: asks.startedAt })
    w.times.set(b.path, { exact: true, startedAt: over.startedAt })
    w.kill(b.pid)
    w.helperRows.did.set(h1.helperId, { last: h1.last.text, use: h1.use })
    w.uses.answer = (of) => (of.at.sessionId === a.id ? { tokens: asks.use.tokens } : over.use)
    w.line.add(waits.waitId, { kind: "session", sessionId: parent.id }, waits.joinedAt, { name: waits.name })
    await w.start()
    for (const c of [a, b]) await w.watcher.startedBy({ sessionId: c.id }, { kind: "session", sessionId: parent.id })
    w.watcher.part(b.id, "sealed", { network: "internet_only", setAside: [], overBecause: "time_up", endsAt: over.endedAt } as never)
    await w.settle()
    const got = (await w.ask("session.board", { sessionId: parent.id })).ok
    const ids = new Map([[a.id, asks.sessionId], [b.id, over.sessionId]])
    assert.deepEqual({ ...got, sessionId: want.sessionId, rows: got.rows.map((r: Json) => (r.sessionId ? { ...r, sessionId: ids.get(r.sessionId) } : r)) }, want)
  }, { start: sample("session.board.answer").ok.readAt }))

test("session.board.answer~helper-without-beginning, session_activity~helper-without-beginning: nothing is said of a beginning the files don't tell", () =>
  inWorld(async (w) => {
    const want = sample("session.board.answer~helper-without-beginning").ok
    const [h1, h2] = want.rows
    const s = await session(w, 1, { turn: open(want.readAt - 2 * MIN), helpers: [
      { helperId: h2.helperId, purpose: h2.name.text, state: h2.state, parent: h2.parent, signOfLifeAt: want.readAt - MIN },
      { helperId: h1.helperId, purpose: h1.name.text, state: h1.state, startedAt: h1.startedAt, signOfLifeAt: want.readAt },
    ] })
    w.helperRows.did.set(h1.helperId, { last: h1.last.text, use: h1.use })
    await w.start()
    assert.deepEqual((await w.ask("session.board", { sessionId: s.id })).ok, { ...want, sessionId: s.id })
    const [one, without] = sample("session_activity~helper-without-beginning").activity.helpers
    await w.say(s.path, { helpers: [one, without].map((h: Json) => ({ helperId: h.helperId, purpose: h.purpose.text, state: h.state, tokens: h.tokens, signOfLifeAt: want.readAt, ...(h.startedAt === undefined ? {} : { startedAt: h.startedAt }), ...(h.parent ? { parent: h.parent } : {}) })) })
    await w.advance(1_100)
    assert.deepEqual(w.app!.activity.get(s.id)!.helpers[1], without)
  }, { start: sample("session.board.answer~helper-without-beginning").ok.readAt }))

test("session.board.answer~empty, ~gone: nothing under it, and a session nobody knows", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    const { ok } = await w.ask("session.board", { sessionId: s.id })
    const want = sample("session.board.answer~empty").ok
    assert.deepEqual(ok, { ...want, sessionId: s.id, readAt: w.time.now })
    assert.deepEqual((await w.ask("session.board", { sessionId: uuid(9) })).refused, sample("session.board.answer~gone").refused)
  }))

test("session_activity: what it does, its list, its helpers and workflows, to the letter", () =>
  inWorld(async (w) => {
    const want = sample("session_activity").activity
    const t = want.helpers[0].startedAt
    const s = await session(w, 1, {
      turn: open(t), tokensWritten: want.tokensWritten, todo: { now: want.todo.now.text, next: want.todo.next.map((x: any) => x.text), later: 0 },
      open: [{ callId: "c", tool: "Read", summary: want.doing.text, startedAt: want.stepStartedAt }],
      helpers: want.helpers.map((h: Json) => ({ helperId: h.helperId, purpose: h.purpose.text, startedAt: h.startedAt, state: h.state, tokens: h.tokens, ...(h.parent ? { parent: h.parent } : {}) })),
      workflows: want.workflows,
    })
    await w.start()
    w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "step", tool: "Grep", summary: want.helpers[0].doing.text, helperId: want.helpers[0].helperId })
    await w.advance(1_100)
    assert.deepEqual(w.app!.activity.get(s.id), want)
  }, { start: sample("session_activity").activity.stepStartedAt }))

test("session_gone, session_gone~ended: went back in the same terminal, and off the list by itself", () =>
  inWorld(async (w) => {
    const s = await session(w, 1, { turn: minuteOf(w.time.now) })
    const old = await session(w, 3, { turn: minuteOf(w.time.now) })
    await w.claudeConvo(uuid(2), s.f)
    await w.start()
    w.kill(old.pid)
    await w.watcher.move(s.id, { to: uuid(2), how: "went_back", old: "gone", at: w.time.now })
    const at = w.time.now
    await w.look()
    const { seq: _s, type: _t, ...moved } = sample("session_gone")
    assert.deepEqual(w.app!.gone, [{ ...moved, sessionId: s.id, moved: { ...moved.moved, to: uuid(2), at } }])
    w.time.now += 2 * DAY
    await w.look()
    assert.deepEqual(w.app!.gone.filter((g) => g.sessionId === old.id).map((g) => g.why), [sample("session_gone~ended").why])
  }))

test("session.take_off.answer: it goes on in its terminal, and is off the list", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await w.start()
    assert.deepEqual((await w.ask("session.take_off", { sessionId: s.id })).ok, sample("session.take_off.answer").ok)
    await w.look()
    assert.ok(!w.app!.sessions.has(s.id))
    const ended = await session(w, 2)
    await w.look()
    w.kill(5002)
    await w.look()
    assert.deepEqual((await w.ask("session.take_off", { sessionId: ended.id })).ok, { stillRunsInTerminal: false }, "one that ended runs nowhere")
  }))

test("a job that can't be ended stays on the list, and the answer says that it is still there", () =>
  inWorld(async (w) => {
    const f = await w.makeFolder("choirbook")
    await w.claudeConvo(uuid(1), f, { turn: open(w.time.now) })
    await w.job("job-7", { state: "working", sessionId: uuid(1) })
    await w.start()
    const asked = (await w.ask("session.take_off", { sessionId: uuid(1) })).refused
    assert.equal(asked.cause, "needs_confirmation")
    const { refused } = await w.ask("session.take_off", { sessionId: uuid(1) }, { confirmed: [asked.confirmation.id] })
    assert.deepEqual([refused.cause, refused.says, refused.retry], ["server_broke", "This background job can't be ended from here.", "later"])
    assert.ok(w.app!.sessions.has(uuid(1)))
    assert.ok(w.problems.some((p) => p.kind === "job_not_ended") && !JSON.stringify(w.problems).includes("MARKED"))
  }, { requests: { endJob: async () => { throw new Error("MARKED") } } }))

test("commands.list.answer, ~codex: each with what it asks and does; a folder that is gone says so", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    await mkdir(join(w.claude, "commands"), { recursive: true })
    await writeFile(join(w.claude, "commands", "review.md"), "---\ndescription: Review a pull request\nargument-hint: <pr number>\n---\nReview $ARGUMENTS\n")
    await w.start()
    const got = (await w.ask("commands.list", { agent: "claude_code", folder: s.f })).ok
    const want = sample("commands.list.answer").ok
    assert.equal(got.supported, true)
    for (const c of want.commands) {
      const is = got.commands.find((x: Json) => x.name === c.name && x.from === c.from)
      assert.ok(is, c.name)
      assert.deepEqual("description" in c ? is : { ...is, description: undefined }, "description" in c ? c : { ...c, description: undefined }, c.name)
    }
    assert.deepEqual((await w.ask("commands.list", { agent: "codex", folder: s.f })).ok, sample("commands.list.answer~codex").ok)
    const { refused } = await w.ask("commands.list", { agent: "claude_code", folder: join(s.f, "gone") })
    assert.deepEqual([refused.cause, refused.says], ["folder_gone", "That folder no longer exists on choirbook."])
    assert.equal((await w.ask("commands.list", { agent: "claude_code", sessionId: uuid(9) })).refused.cause, "gone")
  }))

test("session.lookup, with the real finder: on the list, in the history, moved, and gone", () =>
  inWorld(async (w) => {
    const s = await session(w, 1, { turn: minuteOf(w.time.now) })
    await w.makeFolder("choirbook")
    const past = { stirredAt: w.time.now - 9 * DAY }
    const line = (o: Json) => JSON.stringify({ parentUuid: null, isSidechain: false, uuid: uuid(900), timestamp: new Date(past.stirredAt).toISOString(), userType: "external", entrypoint: "cli", cwd: s.f, sessionId: uuid(2), version: "2.1.357", ...o }) + "\n"
    const old = await w.claudeConvo(uuid(2), s.f, past)
    await writeFile(old, line({ type: "user", message: { role: "user", content: "Old page breaks" }, origin: { kind: "human" }, promptSource: "typed" }) + line({ type: "assistant", message: { id: "m1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } }) + line({ type: "system", subtype: "turn_duration", durationMs: 1_000, messageCount: 2, isMeta: false }))
    await w.start()
    const finder = new Finder({ homes: { claude: [w.claude], codex: [w.codex] }, sessions: knownSessions(w.watcher), clock: w.time.clock })
    assert.deepEqual(await finder.lookup(s.id), { kind: "listed", session: w.watcher.get(s.id)!.summary })
    const { item } = (await finder.lookup(uuid(2))) as Json
    const want = sample("session.lookup.answer~history").ok.item
    assert.deepEqual([item.sessionId, item.name, item.project.name, item.outcome, item.folderAway], [uuid(2), want.name, want.project.name, want.outcome, want.folderAway])
    assert.deepEqual(await finder.lookup(uuid(99)), sample("session.lookup.answer~gone").ok)
    await w.claudeConvo(uuid(3), s.f)
    const at = w.time.now
    await w.watcher.move(s.id, { to: uuid(3), how: "went_back", old: "gone", at: w.time.now })
    await w.look()
    assert.deepEqual(await finder.lookup(s.id), { kind: "moved", moved: { ...sample("session.lookup.answer").ok.moved, to: uuid(3), at } })
    // Taken off, it is in the history as that.
    await w.watcher.takeOff(uuid(3))
    await w.look()
    assert.equal(((await finder.lookup(uuid(3))) as Json).item.outcome, "taken_off")
  }))

test("the terminal of a session, for its screen: which one, or why none; who has it open is told when it shows another", () =>
  inWorld(async (w) => {
    const s = await session(w, 1)
    const out = await session(w, 5, {}, "out")
    w.terminal({ terminalId: "t1", pid: s.pid, folder: s.f, startedFor: s.id })
    await w.start()
    const all = sessionsInTerminals(w.watcher)
    assert.deepEqual(all.terminalOf(s.id), { terminalId: "t1" })
    const refused = (id: string) => (all.terminalOf(id) as Json).refused
    assert.deepEqual([refused(out.id).cause, refused(out.id).says], ["not_controllable", "The server sees this session's terminal but can't type there."])
    assert.equal(refused(uuid(99)).cause, "gone")
    const told: string[] = []
    const leave = all.onOtherSession("t1", (id) => told.push(id))
    w.time.now += 1_000
    await w.claudeConvo(uuid(2), s.f)
    w.news({ agent: "claude_code", sessionId: uuid(2), kind: "began", how: "cleared", pid: s.pid, terminalId: "t1" })
    await w.settle()
    assert.deepEqual([told, all.terminalOf(uuid(2))], [[uuid(2)], { terminalId: "t1" }])
    leave()
    await w.watcher.move(out.id, { to: s.id, how: "went_back", old: "gone", at: w.time.now })
    await w.look()
    assert.deepEqual([refused(out.id).cause, refused(out.id).moved.to], ["moved", uuid(2)], "where that one is now")
  }))
