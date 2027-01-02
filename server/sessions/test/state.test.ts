/**
 * What each session is doing, end to end up to the app's picture.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { Ask, TerminalMenu } from "../../codec/src/index.ts"
import { closed, inWorld, open, uuid } from "./helpers/world.ts"

export function sampleAsk(sessionId: string, id = "ask-pear"): Ask {
  const snap = loadSample("snapshot").value as { sessions: { asks: Ask[] }[] }
  const a = structuredClone(snap.sessions.find((s) => s.asks.length > 0)!.asks[0]) as Ask & { sessionId: string; id: string }
  a.sessionId = sessionId
  a.id = id
  return a
}

export function sampleMenu(): TerminalMenu {
  return structuredClone((loadSample("session_changed").value as { session: { menu: TerminalMenu } }).session.menu)
}

const k = (x: unknown) => (x as { kind?: string }).kind

test("V-2: helpers still reading keep it at work; it finishes once, when the last one ends", () =>
  inWorld(async (w) => {
    const id = uuid(1)
    const f = await w.makeFolder("research")
    await w.claudeRunning(5001, id, f, { status: "busy" })
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    await w.advance(5_000)
    const helpers = [
      { helperId: "h1", purpose: "Read the seed lists", state: "running" as const, startedAt: t0, signOfLifeAt: w.time.now },
      { helperId: "h2", purpose: "Count the crates in the barn", state: "running" as const, startedAt: t0, signOfLifeAt: w.time.now },
    ]
    await w.say(path, { turn: closed(t0, w.time.now), helpers })
    await w.processFile(5001, { sessionId: id, cwd: f, startedAt: t0, procStart: "35007", kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    w.news({ agent: "claude_code", sessionId: id, kind: "step", tool: "Read", summary: "Reading README.md", helperId: "h1", pid: 5001 })
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "helpers" })
    assert.equal(w.app!.activity.get(id)!.helpers.length, 2)
    assert.equal(w.app!.activity.get(id)!.helpers[0].doing?.text, "Reading README.md")
    await w.advance(30_000)
    await w.say(path, { helpers: [{ ...helpers[0], state: "succeeded", signOfLifeAt: w.time.now }, { ...helpers[1], signOfLifeAt: w.time.now }] })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "helpers" })
    await w.say(path, { helpers: [{ ...helpers[0], state: "succeeded" }, { ...helpers[1], state: "succeeded" }] })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "helpers" }, "the agent may take it up")
    await w.advance(10_000)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    const restings = w.app!.changesIn(id).filter((s, i, all) => k(s.state) === "at_rest" && (i === 0 || k(all[i - 1].state) !== "at_rest"))
    assert.equal(restings.length, 1, "finished once")
  }))

test("V-2: a helper whose program went and that is silent too long counts as ended, not known how: never at work for ever", () =>
  inWorld(async (w) => {
    const id = uuid(2)
    const f = await w.makeFolder("silent")
    await w.claudeRunning(5002, id, f)
    const t0 = w.time.now
    await w.claudeConvo(id, f, { turn: closed(t0 - 1000, t0), helpers: [{ helperId: "h1", purpose: "Wait", state: "running", startedAt: t0, signOfLifeAt: t0 }] })
    await w.start()
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "helpers" })
    await w.advance(20 * 60_000)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "helpers" }, "its program lives: a long command is silent too")
    w.kill(5002)
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    assert.equal(w.app!.activity.get(id)?.helpers[0]?.state ?? "ended_unknown", "ended_unknown")
  }))

test("V-3: a development server left running: counted, the session rests, finished once", () =>
  inWorld(async (w) => {
    const id = uuid(3)
    const f = await w.makeFolder("web")
    await w.claudeRunning(5003, id, f)
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    await w.advance(2_000)
    await w.say(path, { turn: closed(t0, w.time.now), backgroundCommands: [{ id: "b1", command: "npm run stall", startedAt: t0 + 500 }], lastWords: { text: "The server runs on :5173." } })
    await w.advance(1_100)
    const s = w.app!.sessions.get(id)!
    assert.deepEqual(s.state, { kind: "at_rest", outcome: "done" })
    assert.deepEqual(s.backgroundCommands, { running: 1, cantTell: 0 })

    await w.advance(60_000)
    const restings = w.app!.changesIn(id).filter((x, i, all) => k(x.state) === "at_rest" && (i === 0 || k(all[i - 1].state) !== "at_rest"))
    assert.equal(restings.length, 1)
  }))

test("V-29 VS-20: the owner of a background command crashed: can't tell, not counted; dropped after a day; output never read", () =>
  inWorld(async (w) => {
    const id = uuid(4)
    const f = await w.makeFolder("crash")
    await w.claudeRunning(5004, id, f)
    const t0 = w.time.now
    await w.claudeConvo(id, f, { turn: closed(t0 - 5000, t0), backgroundCommands: [{ id: "b1", command: "python serve.py --token=quince482137", startedAt: t0 - 4000 }] })
    await w.start()
    assert.deepEqual(w.app!.sessions.get(id)!.backgroundCommands, { running: 1, cantTell: 0 })
    w.kill(5004)
    await w.look()
    assert.deepEqual(w.app!.sessions.get(id)!.backgroundCommands, { running: 0, cantTell: 1 })
    assert.ok(!JSON.stringify(w.app!.events).includes("serve.py"), "a card counts them and says nothing else of them")
    w.time.now += 25 * 3_600_000
    await w.watcher.refresh()
    assert.deepEqual(w.summary(id)!.backgroundCommands, { running: 0, cantTell: 0 })
  }))

test("V-27: a turn ends with a question: it asks the person, by a question in words, masked and cut", () =>
  inWorld(async (w) => {
    const id = uuid(5)
    const f = await w.makeFolder("q")
    await w.claudeRunning(5005, id, f)
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    await w.say(path, { turn: { ...closed(t0, w.time.now + 1), question: `Shall I push with token ghp_PearPlumQuinceSloeMedlarDamson482137 to main? ${"really ".repeat(80)}` } })
    await w.advance(1_100)
    const st = w.appState(id) as { kind: string; by: string; question: { text: string; cut: boolean; covered: boolean } }
    assert.equal(st.kind, "asks_you")
    assert.equal(st.by, "question_in_words")
    assert.equal(st.question.covered, true)
    assert.equal(st.question.cut, true)
    assert.ok(!st.question.text.includes("ghp_Pear"))
    // Answered: a new turn starts; the question is settled.
    await w.say(path, { turn: open(w.time.now) })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
  }))

test("V-38: three minutes of work, forty waiting on an ask, two more: the turn says it waited forty minutes", () =>
  inWorld(async (w) => {
    const id = uuid(6)
    const f = await w.makeFolder("wait")
    await w.claudeRunning(5006, id, f, { status: "busy" })
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    await w.advance(3 * 60_000)
    w.watcher.part(id, "asks", [{ ...sampleAsk(id), openedAt: w.time.now }])
    await w.advance(1_100)
    const waiting = w.app!.sessions.get(id)!
    assert.equal(k(waiting.state), "asks_you")
    assert.equal(waiting.turn?.startedAt, t0)
    assert.ok(waiting.turn?.waitingSince !== undefined)
    await w.advance(40 * 60_000 - 1_100)
    w.watcher.part(id, "asks", null)
    await w.advance(2 * 60_000)
    const s = w.app!.sessions.get(id)!
    assert.deepEqual(s.state, { kind: "under_way", because: "main" })
    assert.equal(s.turn?.startedAt, t0)
    assert.equal(s.turn?.waitedSeconds, 40 * 60)
    assert.equal(s.turn?.waitingSince, undefined)
    await w.say(path, { turn: closed(t0, w.time.now) })
    await w.advance(1_100)
    assert.equal(w.app!.sessions.get(id)!.turn, undefined)
  }))

test("it never asks the person for what is settled: an ask taken away puts it back to work", () =>
  inWorld(async (w) => {
    const id = uuid(7)
    const f = await w.makeFolder("settled")
    await w.claudeRunning(5007, id, f, { status: "busy" })
    await w.claudeConvo(id, f, { turn: open(w.time.now) })
    await w.start()
    w.watcher.part(id, "asks", [{ ...sampleAsk(id), openedAt: w.time.now }])
    await w.advance(1_100)
    assert.equal(w.app!.sessions.get(id)!.asks.length, 1)
    assert.equal(k(w.appState(id)), "asks_you")
    w.watcher.part(id, "asks", [])
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
  }))

test("a menu on the held terminal's screen: it asks the person by menu, the menu guarded; gone, back to the box", () =>
  inWorld(async (w) => {
    const id = uuid(8)
    const f = await w.makeFolder("menu")
    await w.claudeRunning(5008, id, f)
    await w.claudeConvo(id, f)
    w.terminal({ terminalId: "t8", pid: 5008, folder: f })
    await w.start()
    const menu = sampleMenu()
    w.terminal({ terminalId: "t8", folder: f, screen: { kind: "menu", which: "model", menu } })
    await w.advance(1_100)
    const s = w.app!.sessions.get(id)!
    assert.deepEqual(s.state, { kind: "asks_you", by: "menu" })
    assert.equal(k(s.menu), "choices")
    w.terminal({ terminalId: "t8", folder: f, screen: { kind: "box", working: false } })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    assert.equal(w.app!.sessions.get(id)!.menu, undefined)
  }))

test("the screen working beats a file that hasn't caught up; the working word shows, kept for the turn", () =>
  inWorld(async (w) => {
    const id = uuid(9)
    const f = await w.makeFolder("screen")
    await w.claudeRunning(5009, id, f)
    await w.claudeConvo(id, f, { turn: closed(w.time.now - 9000, w.time.now - 5000) })
    w.terminal({ terminalId: "t9", pid: 5009, folder: f })
    await w.start()
    w.terminal({ terminalId: "t9", folder: f, screen: { kind: "box", working: true, workingWord: "Pondering…" } })
    await w.advance(1_100)
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    assert.equal(w.app!.sessions.get(id)!.workingWord, "Pondering…")
    w.terminal({ terminalId: "t9", folder: f, screen: { kind: "box", working: true, workingWord: "Brewing…" } })
    await w.advance(1_100)
    assert.equal(w.app!.sessions.get(id)!.workingWord, "Pondering…")
  }))

test("never at work for ever: processes can't be read, the turn open, nothing new for half an hour: stopped", () =>
  inWorld(async (w) => {
    const id = uuid(10)
    const f = await w.makeFolder("stale")
    await w.claudeConvo(id, f, { turn: open(w.time.now) })
    w.computer.failing = true
    await w.start()
    assert.deepEqual(w.appState(id), { kind: "under_way", because: "main" })
    await w.advance(31 * 60_000)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "stopped" })
    assert.ok(w.problems.some((p) => p.kind === "scan_failed"))
  }))

test("never done for what can't be known: the process dies mid-turn, nothing says how: stopped", () =>
  inWorld(async (w) => {
    const id = uuid(11)
    const f = await w.makeFolder("died")
    await w.claudeRunning(5011, id, f, { status: "busy" })
    await w.claudeConvo(id, f, { turn: open(w.time.now) })
    await w.start()
    w.kill(5011)
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "stopped" })
  }))

test("activity: what it is doing (news newest), to-do list, tokens; summary and activity whole and guarded", () =>
  inWorld(async (w) => {
    const id = uuid(12)
    const f = await w.makeFolder("act")
    await w.claudeRunning(5012, id, f, { status: "busy" })
    const t0 = w.time.now
    await w.claudeConvo(id, f, {
      turn: open(t0),
      open: [{ callId: "c1", tool: "Read", summary: "Reading src/a.ts", startedAt: t0 }],
      todo: { now: "Write the header", next: ["Read it back"], later: 1 },
      tokensWritten: 1800,
      model: "claude-opus-5-5",
      mode: "acceptEdits",
    })
    await w.start()
    let a = w.app!.activity.get(id)!
    assert.equal(a.doing?.text, "Reading src/a.ts")
    assert.deepEqual(a.todo, { now: { text: "Write the header", cut: false, covered: false, cleaned: false }, next: [{ text: "Read it back", cut: false, covered: false, cleaned: false }], later: 1 })
    assert.equal(a.tokensWritten, 1800)
    const s = w.app!.sessions.get(id)!
    assert.equal(s.model?.label, "Opus 5.5")
    assert.equal(s.caution, "accept_edits")
    w.news({ agent: "claude_code", sessionId: id, kind: "step", tool: "Bash", summary: "Running npm test with password=barnacle-7-tin", pid: 5012 })
    await w.advance(1_100)
    a = w.app!.activity.get(id)!
    assert.ok(a.doing?.text.startsWith("Running npm test"))
    assert.equal(a.doing?.covered, true)
  }))

test("pull requests of a finished job: counted, those needing the person, and why", () =>
  inWorld(async (w) => {
    const id = uuid(13)
    const f = await w.makeFolder("prs")
    await w.claudeRunning(5013, id, f, { kind: "bg", jobId: "job-13" })
    const pr1 = "https://github.com/priya/choirbook/pull/1"
    const pr2 = "https://github.com/priya/choirbook/pull/2"
    const pr3 = "https://github.com/priya/choirbook/pull/3"
    await w.job("job-13", { state: "done", sessionId: id, children: [{ kind: "pr", href: pr1 }, { kind: "pr", href: pr2 }, { kind: "pr", href: pr3 }] })
    await w.prCache({ [pr1]: { state: "OPEN", checks: { failed: 1, pending: 0 } }, [pr2]: { state: "MERGED" }, [pr3]: { state: "OPEN", review: "APPROVED", checks: { failed: 0 } } })
    await w.claudeConvo(id, f, { turn: closed(w.time.now - 9000, w.time.now - 1000) })
    await w.start()
    const s = w.app!.sessions.get(id)!
    assert.deepEqual(s.state, { kind: "at_rest", outcome: "done" })
    assert.deepEqual(s.pullRequests, { count: 2, needingYou: 1, why: ["failing_check"], tendsThemItself: false })
  }))

test("a background job running an older version than installed says so", () =>
  inWorld(
    async (w) => {
      const id = uuid(14)
      const f = await w.makeFolder("old")
      await w.claudeRunning(5014, id, f, { kind: "bg", jobId: "job-of-quinces", version: "2.1.300" })
      await w.job("job-of-quinces", { state: "working", sessionId: id })
      await w.claudeConvo(id, f, { turn: open(w.time.now) })
      await w.start()
      assert.equal(w.app!.sessions.get(id)!.agentBehind, true)
    },
    { versionInstalled: () => "2.1.345" },
  ))

test("news arriving late, twice and out of order: the newest says, the file decides how", () =>
  inWorld(async (w) => {
    const id = uuid(15)
    const f = await w.makeFolder("news")
    await w.claudeRunning(5015, id, f, { status: "busy" })
    const t0 = w.time.now
    const path = await w.claudeConvo(id, f, { turn: open(t0) })
    await w.start()
    await w.advance(5_000)
    // The turn ends; the file says so at once.
    await w.say(path, { turn: closed(t0, w.time.now) })
    await w.processFile(5015, { sessionId: id, cwd: f, procStart: "35105", kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    const endedAt = w.time.now
    await w.advance(2_000)
    // Then the news of its beginning arrives late, twice, and after the news of its end.
    w.news({ agent: "claude_code", sessionId: id, kind: "turn_ended", how: "done", pid: 5015, at: endedAt })
    w.news({ agent: "claude_code", sessionId: id, kind: "turn_began", pid: 5015, at: t0 })
    w.news({ agent: "claude_code", sessionId: id, kind: "turn_began", pid: 5015, at: t0 })
    w.news({ agent: "claude_code", sessionId: id, kind: "step", tool: "Read", summary: "Reading", pid: 5015, at: t0 + 10 })
    await w.advance(20_000)
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "done" })
    const states = w.app!.changesIn(id).map((s) => k(s.state))
    assert.deepEqual(states.slice(states.indexOf("at_rest")).filter((x) => x !== "at_rest"), [], "no flicker back to work")
    assert.ok(states.includes("at_rest"))
  }))

test("session_changed~stopped-question-open: a stop stands beside a menu that opens after it, and no turn runs; once the agent works again it is gone", () =>
  inWorld(async (w) => {
    const want = (loadSample("session_changed~stopped-question-open").value as any).session
    const f = await w.makeFolder("choirbook")
    const id = uuid(1)
    const path = await w.claudeConvo(id, f)
    const show = (screen: unknown) => w.terminal({ terminalId: "t1", folder: f, startedFor: id, screen } as never)
    show({ kind: "box", working: true })
    await w.start()
    w.news({ agent: "claude_code", sessionId: id, kind: "turn_began", terminalId: "t1" })
    await w.advance(5_000)
    // The limit ends the turn: only the file says so.
    await w.say(path, { turn: { kind: "closed", startedAt: w.time.now - 5_000, endedAt: w.time.now, how: "wall" } })
    show({ kind: "box", working: false })
    w.watcher.part(id, "stop", want.stop)
    await w.advance(20_000)
    show({ kind: "menu", which: "model", menu: want.menu })
    await w.advance(2_000)
    const card = () => w.app!.sessions.get(id)! as any
    assert.deepEqual([card().state, card().stop, card().menu, card().turn], [want.state, want.stop, want.menu, undefined])
    show({ kind: "menu", which: "model", menu: { kind: "unreadable", showingId: "unreadable-abcdefgh" } })
    await w.advance(2_000)
    assert.deepEqual(card().menu, { kind: "unreadable", showingId: `unreadable-${card().shortId}` })
    show({ kind: "box", working: true })
    await w.advance(2_000)
    assert.deepEqual([card().state.kind, card().stop], ["under_way", undefined])
  }))
