/**
 * How many calls to MCP servers run now, which, and how each is let go (T-15, PROTOCOL §11.14, DESIGN §10.23, and
 * what was measured, which wins). What the conversation says and the asks are stand-ins here; `tool-calls-joined.test.ts` has the
 * real reader.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { Ask, SessionSummary, ToolCallNow, ToolCallsList } from "../../codec/src/index.ts"
import type { OpenToolCall } from "../../conversations/src/index.ts"
import { CallSet } from "../src/tool-calls.ts"
import { closed, inWorld, open, uuid, World, type CallIn } from "./helpers/world.ts"

const SEC = 1000
const MIN = 60 * SEC
type Json = any
type S = { id: string; f: string; pid: number; path: string }


/** A session of Claude Code's at work, in the owner's own terminal the server holds unless told otherwise. */
async function atWork(w: World, n = 1, o: { held?: boolean } = {}): Promise<S> {
  const id = uuid(n)
  const f = await w.makeFolder(`p${n}`)
  const pid = 5000 + n
  await w.claudeRunning(pid, id, f, { status: "busy" })
  if (o.held !== false) w.terminal({ terminalId: `t${n}`, pid, folder: f, startedFor: id, screen: { kind: "box", working: true } })
  return { id, f, pid, path: await w.claudeConvo(id, f, { turn: open(w.time.now) }) }
}
/** Its turn ends as every sign says it, but for those left out. */
async function rest(w: World, s: S, o: { how?: "done" | "stopped"; news?: false; file?: false; held?: false } = {}) {
  await w.processFile(s.pid, { sessionId: s.id, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
  if (o.held !== false && w.terminals.terms.has(`t${s.id === uuid(1) ? 1 : 2}`)) w.terminal({ terminalId: `t${s.id === uuid(1) ? 1 : 2}`, folder: s.f, screen: { kind: "box", working: false } })
  if (o.news !== false) w.news({ agent: "claude_code", sessionId: s.id, kind: "turn_ended", how: o.how ?? "done", pid: s.pid, ...(o.how === "stopped" ? { by: "person" as const } : {}) })
  if (o.file !== false) await w.say(s.path, { turn: closed(w.time.now - SEC, w.time.now, o.how) })
  await w.settle()
}
const begins = (w: World, s: S, callId: string, name = "mcp__github__search_issues", more: Partial<CallIn> = {}) => w.call({ sessionId: s.id, pid: s.pid, kind: "begins", callId, name, ...more } as CallIn)
const tell = (w: World, s: S, n: Json) => w.call({ sessionId: s.id, pid: s.pid, ...n } as CallIn)
const sentence = (task: string, name = "github/search_issues", after = 120) => `MCP tool "${name}" is still running after ${after}s. It was moved to the background as task ${task} and keeps running. To stop it, use TaskStop with task_id "${task}"`
const card = (w: World, id: string) => w.app!.sessions.get(id)!
const calls = (w: World, id: string) => card(w, id)?.callsOut
const n = (running: number, background = 0) => ({ running, background })
const list = async (w: World, id: string): Promise<ToolCallsList> => (await w.ask("session.tool_calls", { sessionId: id })).ok
const names = (l: ToolCallsList) => l.calls.map((c) => `${c.server.text}/${c.tool.text}`)
const inFile = (callId: string, at: number, o: Partial<OpenToolCall> = {}): OpenToolCall => ({ callId, server: "github", tool: "search_issues", saidAt: at, where: "turn", ...o })
/** A call that the agent moved after two minutes. */
async function moved(w: World, s: S, callId: string, task: string) {
  begins(w, s, callId)
  await w.advance(2 * MIN + SEC)
  tell(w, s, { kind: "ended", callId, text: sentence(task) })
  await w.advance(1_100)
}
const ask = (sessionId: string, tool: string): Ask => ({ ...structuredClone((loadSample("session_changed~tool-call-waits-for-yes").value as Json).session.asks[0]), sessionId, tool })

// ---------------------------------------------------------------------------------------------------------------------
// The number.

test("T-15.1, T-15.2: a call counts from three seconds after it began until its end, and never when it was shorter", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(0))
    begins(w, s, "a")
    await w.advance(2_900)
    assert.deepEqual(calls(w, s.id), n(0))
    assert.deepEqual(await list(w, s.id), { calls: [], total: 0, readAt: w.time.now }, "nor for whoever taps (PROTOCOL §11.14)")
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1), "by itself, without news")
    begins(w, s, "b")
    begins(w, s, "b")
    await w.advance(4 * SEC)
    assert.deepEqual(calls(w, s.id), n(2), "heard of twice, it is in it once")
    tell(w, s, { kind: "ended", callId: "a" })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1))
    tell(w, s, { kind: "ended", callId: "a" })
    tell(w, s, { kind: "ended", callId: "b" })
    await w.settle()
    assert.deepEqual(calls(w, s.id), n(0), "a fall to nothing at once")
    begins(w, s, "a")
    begins(w, s, "quick")
    await w.advance(SEC)
    tell(w, s, { kind: "ended", callId: "quick" })
    await w.advance(MIN)
    assert.deepEqual(calls(w, s.id), n(0), "one that ended doesn't come back by a late sign of its beginning")
    const seen = w.app!.changesIn(s.id).map((x) => x.callsOut!.running)
    assert.ok(Math.max(...seen) === 2 && !seen.includes(3))
  }))

test("a tool of the agent's own is no call to an MCP server, and what can't be right is no call", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    for (const name of ["Bash", "mcp__", "mcp__x", "", 7, null]) begins(w, s, `c-${name}`, name as never)
    begins(w, s, "", "mcp__a__b")
    begins(w, s, 5 as never, "mcp__a__b")
    await w.advance(10 * SEC)
    assert.deepEqual(calls(w, s.id), n(0))
  }))

test("T-15.2, session_changed~tool-call-waits-for-yes: it isn't counted while it waits, and that time isn't its own", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a", "mcp__github__create_issue")
    await w.advance(500)
    tell(w, s, { kind: "waits", callId: "a" })
    w.watcher.part(s.id, "asks", [ask(s.id, "mcp__github__create_issue")])
    await w.advance(40 * SEC)
    const want = (loadSample("session_changed~tool-call-waits-for-yes").value as Json).session as SessionSummary
    assert.deepEqual([card(w, s.id).callsOut, (card(w, s.id).state as Json).kind], [want.callsOut, "asks_you"])
    w.watcher.part(s.id, "asks", null)
    const yes = w.time.now
    tell(w, s, { kind: "yes", callId: "a" })
    await w.advance(2_500)
    assert.deepEqual(calls(w, s.id), n(0))
    await w.advance(1_600)
    assert.deepEqual(calls(w, s.id), n(1))
    assert.equal((await list(w, s.id)).calls[0].startedAt, yes)
  }))

test("a yes and a question that come the wrong way round, before the call itself, or never", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    // The yes arrives before the word that it waits, and both before its beginning.
    tell(w, s, { kind: "yes", callId: "a", at: t + 300 })
    tell(w, s, { kind: "waits", callId: "a", at: t + 100 })
    begins(w, s, "a", undefined, { at: t })
    // No yes ever comes: the question that was open for it is gone.
    begins(w, s, "b", "mcp__github__create_issue")
    tell(w, s, { kind: "waits", callId: "b" })
    w.watcher.part(s.id, "asks", [ask(s.id, "mcp__github__create_issue")])
    await w.advance(20 * SEC)
    assert.deepEqual(calls(w, s.id), n(1))
    w.watcher.part(s.id, "asks", null)
    const gone = w.time.now
    await w.advance(4_100)
    assert.deepEqual(calls(w, s.id), n(2))
    assert.deepEqual((await list(w, s.id)).calls.map((c) => c.startedAt), [t + 300, gone])
  }))

test("a call nobody said waits: known by the question that is open for its tool, one call for each question, the newest", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a", "mcp__github__create_issue")
    await w.advance(5 * SEC)
    begins(w, s, "b", "mcp__github__create_issue")
    begins(w, s, "c")
    w.watcher.part(s.id, "asks", [ask(s.id, "mcp__github__create_issue"), ask(s.id, "Bash")])
    await w.advance(10 * SEC)
    assert.deepEqual(names(await list(w, s.id)), ["github/create_issue", "github/search_issues"])
  }))

test("the conversation says when a call really began, after a yes in the terminal too: that wins, and one it hasn't seen begin waits", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    begins(w, s, "a")
    w.callsOut.set(s.path, { tellsBegin: true, open: [inFile("a", t - 100)] })
    await w.advance(30 * SEC)
    assert.deepEqual(calls(w, s.id), n(0), "asked for in the terminal, or judged by the agent's own check")
    w.callsOut.set(s.path, { open: [inFile("a", t - 100, { beganAt: t + 30 * SEC })] })
    await w.advance(4_100)
    assert.deepEqual(calls(w, s.id), n(1))
    assert.equal((await list(w, s.id)).calls[0].startedAt, t + 30 * SEC)
  }))

test("asked in the terminal by an agent that doesn't say when a call began: the newest waits while the question stands on the screen", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a")
    await w.advance(10 * SEC)
    begins(w, s, "b", "mcp__github__create_issue")
    w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "menu", which: "permission", menu: { kind: "unreadable", showingId: "x" } } })
    await w.advance(20 * SEC)
    assert.deepEqual(names(await list(w, s.id)), ["github/search_issues"])
    const yes = w.time.now
    w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "box", working: true } })
    await w.advance(4_100)
    assert.deepEqual((await list(w, s.id)).calls.map((c) => c.startedAt).at(-1), yes)
    // Another menu (somebody chooses a model) stops nothing: session_changed~tool-calls.
    w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "menu", which: "model", menu: { kind: "unreadable", showingId: "y" } } })
    begins(w, s, "c")
    await w.advance(10 * SEC)
    assert.deepEqual(calls(w, s.id), n(3))
  }))

test("T-15.1, session_changed~tool-calls, session.tool_calls.answer: three run, one of them in the background, one a helper's; longest first", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t0 = w.time.now
    begins(w, s, "x1", "mcp__tests__run_suite")
    await w.advance(2 * MIN + SEC)
    tell(w, s, { kind: "ended", callId: "x1", text: sentence("bk2x81", "tests/run_suite") })
    const t1 = w.time.now
    begins(w, s, "x2")
    await w.advance(20 * SEC)
    const t2 = w.time.now
    begins(w, s, "x3", "mcp__github__search_code", { helperId: "agent-b11" } as never)
    await w.advance(5 * SEC)
    const want = (loadSample("session_changed~tool-calls").value as Json).session as SessionSummary
    assert.deepEqual(card(w, s.id).callsOut, want.callsOut)
    const sample = (loadSample("session.tool_calls.answer").value as Json).ok as ToolCallsList
    const got = await list(w, s.id)
    const plain = (c: ToolCallNow, at: number) => ({ ...c, callId: "", startedAt: at })
    assert.deepEqual(got.calls.map((c) => plain(c, c.startedAt)), sample.calls.map((c, i) => plain(c, [t0, t1, t2][i])))
    assert.deepEqual([got.total, got.readAt], [3, w.time.now])
    assert.equal(new Set(got.calls.map((c) => c.callId)).size, 3)
  }))

test("T-15.2, session_changed~tool-call-after-the-turn, then session_changed~no-tool-calls: one in the background goes on after the turn, until the agent tells its end", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await moved(w, s, "a", "bk2x81")
    begins(w, s, "b")
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2, 1))
    await rest(w, s)
    await w.advance(3 * SEC)
    const want = (loadSample("session_changed~tool-call-after-the-turn").value as Json).session as SessionSummary
    assert.deepEqual([card(w, s.id).callsOut, (card(w, s.id).state as Json).kind], [want.callsOut, "under_way"], "it waits for that one")
    await w.advance(20 * MIN)
    assert.deepEqual(calls(w, s.id), n(1, 1))
    w.callsOut.set(s.path, { ended: [{ callId: "a", taskId: "bk2x81", how: "answered" }] })
    await w.settle()
    assert.deepEqual(calls(w, s.id), (loadSample("session_changed~no-tool-calls").value as Json).session.callsOut)
    assert.deepEqual((await list(w, s.id)).calls, [])
    await w.advance(11 * SEC)
    assert.equal((card(w, s.id).state as Json).kind, "at_rest")
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Every end, each alone: whichever sign comes, the others left out.

const ENDS: { name: string; at?: number; act: (w: World, s: S) => Promise<void> | void }[] = [
  { name: "the hook after the call", act: (w, s) => tell(w, s, { kind: "ended", callId: "a" }) },
  { name: "the result in the conversation", act: (w, s) => w.callsOut.set(s.path, { ended: [{ callId: "a", how: "answered" }] }) },
  { name: "the hook at the turn's end", act: (w, s) => w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_ended", how: "done" }) },
  { name: "the hook of an interruption", act: (w, s) => w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_ended", how: "stopped", by: "person" }) },
  { name: "the turn's end in the conversation", act: (w, s) => rest(w, s, { news: false, held: false }) },
  { name: "the screen alone", at: 20 * SEC, act: (w, s) => w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "box", working: false } }) },
  { name: "the next turn beginning", act: (w, s) => w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_began" }) },
  { name: "its process gone", act: (w, s) => (w.kill(s.pid), w.terminals.terms.clear()) },
  { name: "its terminal ended", act: (w, s) => (w.kill(s.pid), w.terminal({ terminalId: "t1", folder: s.f, ended: { at: w.time.now } })) },
]
for (const e of ENDS) {
  test(`TS-100: a call the turn waits for ends by ${e.name}, with no other sign`, () =>
    inWorld(async (w) => {
      const s = await atWork(w)
      await w.start()
      begins(w, s, "a")
      begins(w, s, "a2", "mcp__tests__run")
      begins(w, s, "a3", "mcp__tests__run")
      await w.advance(4 * SEC)
      assert.deepEqual(calls(w, s.id), n(3))
      const three = !["the hook after the call", "the result in the conversation"].includes(e.name)
      if (!three) for (const c of ["a2", "a3"]) tell(w, s, { kind: "ended", callId: c })
      await e.act(w, s)
      await w.advance(e.at ?? 1_000)
      assert.deepEqual(calls(w, s.id), n(0), "right within a second")
      await w.advance(MIN)
      assert.deepEqual(calls(w, s.id), n(0))
    }))
}

test("a prompt typed while a call runs is told as a turn's beginning and only waits (UserPromptSubmit): the call runs on", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const began = () => w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_began" })
    const t = w.time.now
    begins(w, s, "a")
    w.callsOut.set(s.path, { open: [inFile("a", t)] })
    await w.advance(5 * SEC)
    began()
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(1), "the conversation has it open")
    // Typed before the conversation had the call.
    begins(w, s, "b")
    began()
    await w.advance(200)
    w.callsOut.set(s.path, { open: [inFile("a", t), inFile("b", w.time.now - 200)] })
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2))
    // The turn's real end still ends both, whatever the conversation still has.
    await rest(w, s)
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(0))
  }))

test("one in the background isn't counted twice or lost, whatever still has it: the old conversation after a clear, a late end, a session that stopped", () =>
  inWorld(async (w) => {
    const set = new CallSet("s")
    const at = (now: number, turnOpen = true) => set.running({ now, era: 0, turnOpen, asks: [], dialog: false, helperOver: () => false }).now
    const t = 1_000_000
    const bg = inFile("a", t, { where: "background", taskId: "bk2x81", movedAt: t + 2 * MIN })
    const said = (open: OpenToolCall[], ended: Json[] = []) => ({ known: true, open, ended, tellsBegin: false, helpersNotRead: 0 })
    set.said(said([bg]), 0)
    assert.deepEqual(at(t + 3 * MIN), n(1, 1))
    // Gone along to the next one: what the old file goes on saying changes nothing here.
    const next = new CallSet("s2")
    set.taskEnded("told-here")
    set.handOver(next)
    set.said(said([bg]), 0)
    assert.deepEqual(at(t + 3 * MIN), n(0))
    // What ended before the clear doesn't come back in the new one by an older list.
    next.listed([{ taskId: "told-here", server: "x", tool: "y" }, { taskId: "bk2x81", server: "github", tool: "search_issues" }], t + 3 * MIN, 0)
    assert.equal(next.size, 1)
    // The hook's end of a call comes first, and then the conversation says that it was only moved, though it still tells the move alone.
    const c = new CallSet("s3")
    c.begins("a", "mcp__github__search_issues", t, 0)
    c.answered("a", t + 2 * MIN)
    c.said(said([inFile("a", t)]), 0)
    assert.equal(c.size, 0, "ended: a file read a moment late doesn't bring it back")
    c.said(said([bg]), 0)
    assert.equal(c.size, 1)
    // Two calls never have one task.
    c.said(said([bg, inFile("b", t, { where: "background", taskId: "bk2x81" })]), 0)
    const whose = (x: CallSet) => x.running({ now: t + 5 * MIN, era: 0, turnOpen: true, asks: [], dialog: false, helperOver: () => false }).calls.map((y) => y.callId)
    const first = new CallSet("s3")
    first.said(said([bg]), 0)
    assert.deepEqual(whose(c), whose(first), "the first keeps it")
    // At rest for a while, what no file has is over for good, not only left out.
    const d = new CallSet("s4")
    const rests = (now: number, turnOpen: boolean) => d.running({ now, era: 0, turnOpen, asks: [], dialog: false, helperOver: () => false }).now
    d.begins("a", "mcp__github__search_issues", t, 0)
    rests(t + 10 * SEC, false)
    assert.deepEqual(rests(t + 14 * SEC, true), n(1), "a moment's rest may be a sign that came late")
    rests(t + 20 * SEC, false)
    rests(t + 26 * SEC, false)
    assert.deepEqual(rests(t + 27 * SEC, true), n(0))
    // A program's beginning is told to about a second.
    const e = new CallSet("s5")
    const born = (processStartedAt: number) => e.running({ now: t + MIN, era: 0, turnOpen: true, asks: [], dialog: false, helperOver: () => false, processStartedAt }).now
    e.begins("a", "mcp__github__search_issues", t, 0)
    assert.deepEqual([born(t + 1_000), born(t + 3_000)], [n(1), n(0)])
  }))

const TASK_ENDS: { name: string; act: (w: World, s: S) => Promise<void> | void }[] = [
  { name: "its notification in the conversation", act: (w, s) => w.callsOut.set(s.path, { ended: [{ callId: "a", taskId: "bk2x81", how: "failed" }] }) },
  { name: "its notification, by the task's id alone", act: (w, s) => w.callsOut.set(s.path, { ended: [{ taskId: "bk2x81", how: "not_said" }] }) },
  { name: "TaskStop's good answer (no notification comes)", act: (w, s) => tell(w, s, { kind: "task_ended", taskId: "bk2x81" }) },
  { name: "the list of the hook at a stop, where it isn't any more", act: async (w, s) => (await w.advance(10 * SEC), tell(w, s, { kind: "tasks", tasks: [] })) },
  { name: "its process gone", act: (w, s) => (w.kill(s.pid), w.terminals.terms.clear()) },
]
for (const e of TASK_ENDS) {
  test(`TS-100: a call in the background ends by ${e.name}, and not by its turn, an interruption or an answer's text`, () =>
    inWorld(async (w) => {
      const s = await atWork(w)
      await w.start()
      await moved(w, s, "a", "bk2x81")
      tell(w, s, { kind: "ended", callId: "a", text: "bk2x81 completed" })
      await rest(w, s, { how: "stopped" })
      w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "turn_began" })
      await w.advance(30 * SEC)
      assert.deepEqual(calls(w, s.id), n(1, 1))
      await e.act(w, s)
      await w.advance(1_000)
      assert.deepEqual(calls(w, s.id), n(0))
      tell(w, s, { kind: "tasks", tasks: [{ taskId: "bk2x81", server: "github", tool: "search_issues" }] })
      await w.advance(10 * SEC)
      assert.deepEqual(calls(w, s.id), n(0), "an older list doesn't bring back what has ended")
    }))
}

test("is a call over? Yes, if the conversation once had it open and has it no more, though its end was never told. If the conversation never had it, the hooks know", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a")
    begins(w, s, "b")
    w.callsOut.set(s.path, { open: [inFile("a", w.time.now)] })
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2))
    w.callsOut.set(s.path, { known: false, open: [] })
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2), "being read anew says nothing")
    w.callsOut.set(s.path, { known: true, open: [] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1))
  }))

test("a helper's calls go with the helper, by its own hook or the conversation, and are named as its own till then", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const h = (id: string, state: "running" | "succeeded") => ({ helperId: id, purpose: "Look", state, startedAt: w.time.now })
    await w.say(s.path, { helpers: [h("h1", "running"), h("h2", "running")] })
    begins(w, s, "a", undefined, { helperId: "agent-h1" } as never)
    begins(w, s, "b", undefined, { helperId: "h2" } as never)
    await w.advance(5 * SEC)
    assert.deepEqual((await list(w, s.id)).calls.map((c) => c.helperId), ["agent-h1", "h2"])
    // The session's own turn is over, and they go on.
    await rest(w, s)
    await w.advance(20 * SEC)
    assert.deepEqual(calls(w, s.id), n(2))
    w.news({ agent: "claude_code", sessionId: s.id, kind: "helper_ended", helperId: "h1" })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1))
    await w.say(s.path, { helpers: [h("h1", "succeeded"), h("h2", "succeeded")] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(0))
  }))

test("a helper that waits twenty minutes for one call is at work all that time; a call whose end nobody told is let go after thirty", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await w.say(s.path, { helpers: [{ helperId: "h1", purpose: "Look", state: "running", startedAt: w.time.now }] })
    begins(w, s, "a", undefined, { helperId: "h1" } as never)
    await rest(w, s)
    await w.advance(20 * MIN)
    assert.deepEqual(calls(w, s.id), n(1))
    assert.equal(w.watcher.get(s.id)!.activity!.helpers[0].state, "running")
    assert.deepEqual(card(w, s.id).state, { kind: "under_way", because: "helpers" })
    await w.advance(10 * MIN + 2 * SEC)
    assert.deepEqual(calls(w, s.id), n(0))
    assert.deepEqual(card(w, s.id).state, { kind: "under_way", because: "helpers" }, "its program lives and nobody said that it ended")
  }))

// ---------------------------------------------------------------------------------------------------------------------
// TS-100: an answer's text moves nothing.

test("TS-100: only the agent's own sentence moves a call: not after a second, not in the middle, not another's name, not a task that is taken", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "early")
    await w.advance(4 * SEC)
    tell(w, s, { kind: "ended", callId: "early", text: sentence("early1") })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(0), "after four seconds it is an answer")
    await moved(w, s, "real", "bk2x81")
    for (const c of ["late", "mid", "shape", "taken", "other"]) begins(w, s, c)
    tell(w, s, { kind: "yes", callId: "late" })
    await w.advance(2 * MIN + SEC)
    assert.deepEqual(calls(w, s.id), n(6, 1))
    tell(w, s, { kind: "ended", callId: "mid", text: `Found:\n${sentence("aaaa1")}` })
    tell(w, s, { kind: "ended", callId: "other", text: sentence("aaaa2", "tests/run_suite") })
    tell(w, s, { kind: "ended", callId: "taken", text: sentence("bk2x81") })
    tell(w, s, { kind: "ended", callId: "shape", text: sentence("a b") })
    await w.advance(20 * MIN)
    tell(w, s, { kind: "ended", callId: "late", text: sentence("aaaa3") })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1, 1))
    // Nor does a task that has ended come back under a new call.
    tell(w, s, { kind: "task_ended", taskId: "bk2x81" })
    await moved(w, s, "again", "bk2x81")
    assert.deepEqual(calls(w, s.id), n(0))
  }))

test("the hook after a call and the conversation both tell of the move, in either order: one call, still running", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    begins(w, s, "a")
    begins(w, s, "b")
    await w.advance(2 * MIN + SEC)
    const file = (c: string, taskId: string) => inFile(c, t, { where: "background", taskId, movedAt: w.time.now })
    w.callsOut.set(s.path, { open: [file("a", "task-a"), inFile("b", t)] })
    tell(w, s, { kind: "ended", callId: "a", text: sentence("task-a") })
    // Here the hook's text got lost: the hook alone would be an end, and the conversation knows better.
    tell(w, s, { kind: "ended", callId: "b" })
    await w.advance(1_100)
    w.callsOut.set(s.path, { open: [file("a", "task-a"), file("b", "task-b")] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(2, 2))
    assert.deepEqual((await list(w, s.id)).calls.map((c) => c.startedAt), [t, t], "with the time it had")
  }))

test("a setting for another time of moving is taken: `toolCallsMoveAfterMs`", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a")
    await w.advance(5 * SEC)
    tell(w, s, { kind: "ended", callId: "a", text: sentence("bk2x81", undefined, 4) })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1, 1))
  }, { toolCallsMoveAfterMs: 4_000 }))

test("the list at a stop puts the set right: a task nobody told of is in it, once, also when its call becomes known later; one just moved isn't taken out by an older list", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await w.advance(5 * MIN)
    tell(w, s, { kind: "tasks", tasks: [{ taskId: "bk2x81", server: "github", tool: "search_issues" }, { taskId: "a b", server: "x", tool: "y" }, null, { taskId: "good1", server: 5 }] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(1, 1))
    const t = w.time.now - 4 * MIN
    w.callsOut.set(s.path, { open: [inFile("a", t, { where: "background", taskId: "bk2x81", movedAt: t + 2 * MIN })] })
    await w.advance(1_100)
    const l = await list(w, s.id)
    assert.deepEqual([l.total, l.calls[0].startedAt], [1, t])
    await moved(w, s, "b", "task-b")
    tell(w, s, { kind: "tasks", tasks: [{ taskId: "bk2x81", server: "github", tool: "search_issues" }] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(2, 2), "hooks can overtake each other")
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Clears, resumes, restarts.

test("a clear doesn't end a call in the background: it goes on in the new conversation, which hears of its end", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await moved(w, s, "a", "bk2x81")
    w.callsOut.set(s.path, { open: [inFile("a", w.time.now - 2 * MIN, { where: "background", taskId: "bk2x81", movedAt: w.time.now })] })
    begins(w, s, "b")
    await rest(w, s)
    const before = (await list(w, s.id)).calls[0]
    const next = uuid(2)
    w.news({ agent: "claude_code", sessionId: s.id, pid: s.pid, kind: "left" })
    w.news({ agent: "claude_code", sessionId: next, pid: s.pid, terminalId: "t1", kind: "began", how: "cleared" })
    await w.processFile(s.pid, { sessionId: next, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    await w.advance(1_100)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(1, 1)], "known at once, without a file yet")
    assert.deepEqual((await list(w, next)).calls, [before], "the same call")
    const refused = (await w.ask("session.tool_calls", { sessionId: s.id })).refused
    const sample = (loadSample("session.tool_calls.answer~moved").value as Json).refused
    assert.deepEqual([refused.cause, refused.says, refused.retry, refused.moved.to, refused.moved.how, refused.moved.old], ["moved", sample.says, sample.retry, next, "cleared", "still_there"])
    // The old file still has it open; read again it changes nothing.
    w.callsOut.tell(s.path)
    const path = await w.claudeConvo(next, s.f, { turn: closed(w.time.now, w.time.now) })
    w.callsOut.set(path, {})
    await w.advance(10 * MIN)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(1, 1)])
    w.callsOut.set(path, { ended: [{ taskId: "a-helper", how: "answered" }, { taskId: "bk2x81", how: "answered" }] })
    await w.settle()
    assert.deepEqual(calls(w, next), n(0))
  }))

test("cleared, then the old one picked up in the same program: the call comes along, also when no hook tells of either", () =>
  inWorld(async (w) => {
    const s = await atWork(w, 1, { held: false })
    await w.start()
    await moved(w, s, "a", "bk2x81")
    await rest(w, s)
    const file = (id: string) => w.processFile(s.pid, { sessionId: id, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    const next = uuid(2)
    await w.claudeConvo(next, s.f, { turn: closed(w.time.now, w.time.now) })
    await w.advance(5 * SEC)
    await file(next)
    await w.advance(5 * SEC)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(1, 1)])
    await file(s.id)
    await w.advance(5 * SEC)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(1, 1), n(0)])
    w.callsOut.set(s.path, { ended: [{ callId: "a", taskId: "bk2x81", how: "stopped" }] })
    await w.advance(1_100)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(0)])
  }))

test("TS-100: killed and picked up again before anybody looked: what the old program ran is gone, what the new one runs is there", () =>
  inWorld(async (w) => {
    const s = await atWork(w, 1, { held: false })
    await w.start()
    const t = w.time.now
    await moved(w, s, "a", "bk2x81")
    begins(w, s, "b")
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2, 1))
    w.callsOut.set(s.path, { open: [inFile("a", t, { where: "background", taskId: "bk2x81", movedAt: t + 2 * MIN }), inFile("b", w.time.now - 5 * SEC)] })
    w.kill(s.pid)
    await w.removeProcessFile(s.pid)
    await w.claudeRunning(6001, s.id, s.f, { status: "busy" })
    begins(w, { ...s, pid: 6001 }, "c")
    await w.advance(4 * SEC)
    assert.deepEqual(calls(w, s.id), n(1))
    assert.equal((await list(w, s.id)).total, 1)
  }))

test("TS-100: the server restarted in the middle: unknown until the conversation is read, then as it is, a moved one and a helper's too", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    await w.advance(5 * MIN)
    const said = { tellsBegin: true, open: [
      inFile("bg", t + SEC, { beganAt: t + SEC, where: "background", taskId: "bk2x81", movedAt: t + 121 * SEC }),
      inFile("turn", t + 200 * SEC, { beganAt: t + 200 * SEC }),
      inFile("helper", t + 210 * SEC, { beganAt: t + 210 * SEC, helperId: "h1" }),
      inFile("waits", t + 220 * SEC),
      inFile("old", t - 10 * MIN, { beganAt: t - 10 * MIN, where: "background", taskId: "old123", movedAt: t - 8 * MIN }),
    ] }
    w.callsOut.set(s.path, said)
    w.callsOut.holding = true
    await w.restartServer()
    assert.ok(!("callsOut" in card(w, s.id)), "not known is not none")
    const first = w.app!.send("session.tool_calls", { sessionId: s.id })
    await w.settle()
    assert.equal(w.app!.answers.get(first), undefined, "it waits a moment for the reading")
    w.callsOut.tell(s.path)
    await w.advance(1_100)
    assert.deepEqual(calls(w, s.id), n(3, 1), "one from before the program began isn't running, one that waits neither")
    assert.equal(w.app!.answers.get(first).ok.total, 3)
    assert.deepEqual((await list(w, s.id)).calls.map((c) => [c.startedAt, c.where, c.helperId]), [[t + SEC, "background", undefined], [t + 200 * SEC, "turn", undefined], [t + 210 * SEC, "turn", "h1"]])
  }))

test("after a start of the server while the person is asked: the last call without a result isn't counted until that is settled", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    await w.advance(MIN)
    w.callsOut.set(s.path, { open: [inFile("a", t + SEC), inFile("b", t + 2 * SEC)] })
    w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "unreadable" } })
    await w.restartServer()
    await w.advance(5 * SEC)
    assert.deepEqual((await list(w, s.id)).calls.map((c) => c.startedAt), [t + SEC])
    w.terminal({ terminalId: "t1", folder: s.f, screen: { kind: "box", working: true } })
    await w.advance(4_100)
    assert.deepEqual(calls(w, s.id), n(2))
  }))

test("the server restarted after a clear: the call of the conversation before is found in its file, once; ended in the new one it isn't", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    await w.advance(5 * MIN)
    const bg = (c: string, taskId: string) => inFile(c, t + SEC, { where: "background", taskId, movedAt: t + 121 * SEC })
    w.callsOut.set(s.path, { open: [bg("a", "task-a"), bg("b", "task-b"), inFile("turn", t + 2 * SEC)] })
    await rest(w, s)
    const next = uuid(2)
    w.news({ agent: "claude_code", sessionId: next, pid: s.pid, terminalId: "t1", kind: "began", how: "cleared" })
    await w.processFile(s.pid, { sessionId: next, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    const path = await w.claudeConvo(next, s.f, { turn: closed(w.time.now, w.time.now) })
    w.callsOut.set(path, { ended: [{ taskId: "task-b", how: "answered" }] })
    w.terminal({ terminalId: "t1", folder: s.f, startedFor: next })
    await w.advance(5 * SEC)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(1, 1)])
    w.callsOut.looks = []
    await w.restartServer()
    await w.advance(5 * SEC)
    assert.deepEqual([calls(w, s.id), calls(w, next)], [n(0), n(1, 1)])
    assert.deepEqual(w.callsOut.looks, [s.path], "looked at once")
  }))

test("after a start, while the conversation before a clear is still being read, nothing is said: never none", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    await w.advance(5 * MIN)
    w.callsOut.set(s.path, { open: [inFile("a", t + SEC, { where: "background", taskId: "task-a", movedAt: t + 121 * SEC })] })
    await rest(w, s)
    const next = uuid(2)
    w.news({ agent: "claude_code", sessionId: next, pid: s.pid, terminalId: "t1", kind: "began", how: "cleared" })
    await w.processFile(s.pid, { sessionId: next, cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    await w.claudeConvo(next, s.f, { turn: closed(w.time.now, w.time.now) })
    w.terminal({ terminalId: "t1", folder: s.f, startedFor: next })
    await w.advance(5 * SEC)
    const real = w.callsOut.lookToolCalls.bind(w.callsOut)
    const held = new Set<SessionSummary["callsOut"]>()
    w.callsOut.lookToolCalls = async (at) => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)).then(() => held.add(w.watcher.get(next)?.summary.callsOut))
      return real(at)
    }
    await w.restartServer()
    await w.advance(5 * SEC)
    assert.deepEqual([...held], [undefined])
    assert.deepEqual(calls(w, next), n(1, 1))
  }))

test("the clock set back: calls that run go on, one that ended stays ended, and nothing is stuck", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    await moved(w, s, "a", "bk2x81")
    begins(w, s, "b")
    begins(w, s, "gone")
    await w.advance(5 * SEC)
    tell(w, s, { kind: "ended", callId: "gone" })
    w.time.setBack(30 * MIN)
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(2, 1))
    begins(w, s, "c")
    await w.advance(5 * SEC)
    // The live core reckons its joining second from the old clock and holds the card back: what is handed to it is right.
    assert.deepEqual(w.summary(s.id)!.callsOut, n(3, 1))
    assert.equal((await list(w, s.id)).total, 3)
    for (const c of (await list(w, s.id)).calls) assert.ok(c.startedAt <= w.time.now, "never begun later than now")
    await rest(w, s)
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(1, 1))
  }))

test("processes that can't be read: what was known stands, and after half an hour without a sign nothing is said", () =>
  inWorld(async (w) => {
    const s = await atWork(w, 1, { held: false })
    await w.start()
    await moved(w, s, "a", "bk2x81")
    await rest(w, s)
    w.computer.failing = true
    await w.advance(10 * MIN)
    assert.deepEqual(calls(w, s.id), n(1, 1))
    await w.advance(25 * MIN)
    assert.ok(!("callsOut" in card(w, s.id)))
    w.computer.failing = false
    await w.advance(5 * SEC)
    assert.deepEqual(calls(w, s.id), n(1, 1))
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Who is told what.

test("Codex: nothing is said of its calls until its own piece tells them; then the same set, and all with its turn", () =>
  inWorld(async (w) => {
    const id = uuid(9)
    const f = await w.makeFolder("cx")
    w.process({ pid: 7001, argv: ["codex", "resume", id], cwd: f })
    const path = await w.codexConvo(id, f, { turn: open(w.time.now) })
    w.callsOut.set(path, { known: false })
    await w.start()
    assert.ok(!("callsOut" in card(w, id)))
    const r = (await w.ask("session.tool_calls", { sessionId: id })).refused
    assert.deepEqual([r.cause, r.retry], ["server_broke", "later"], "never an empty list, which would say none")
    const say = (o: Json) => w.call({ agent: "codex", sessionId: id, ...o } as CallIn)
    say({ kind: "now", calls: [] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, id), n(0))
    const t = w.time.now
    say({ kind: "begins", callId: "item_1", name: { server: "a__b", tool: "c" } })
    await w.advance(5 * SEC)
    assert.deepEqual(names(await list(w, id)), ["a__b/c"])
    say({ kind: "now", calls: [{ callId: "item_1", name: { server: "a__b", tool: "c" }, startedAt: t }, { callId: "item_2", name: { server: "x", tool: "y" }, startedAt: t }] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, id), n(2))
    say({ kind: "now", calls: [{ callId: "item_2", name: { server: "x", tool: "y" }, startedAt: t }] })
    await w.advance(1_100)
    assert.deepEqual(calls(w, id), n(1))
    w.news({ agent: "codex", sessionId: id, kind: "turn_ended", how: "done" })
    await w.say(path, { turn: closed(t, w.time.now) })
    await w.settle()
    assert.deepEqual(calls(w, id), n(0))
    say({ kind: "not_known" })
    await w.advance(1_100)
    assert.ok(!("callsOut" in card(w, id)), "its own server went away")
  }))

test("session.tool_calls.answer~none: an empty list where it is known that none runs", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a")
    await w.advance(5 * SEC)
    tell(w, s, { kind: "ended", callId: "a" })
    await w.advance(5 * SEC)
    const want = (loadSample("session.tool_calls.answer~none").value as Json).ok
    assert.deepEqual((await w.ask("session.tool_calls", { sessionId: s.id })).ok, { ...want, readAt: w.time.now })
  }))

test("session.tool_calls.answer~gone: a session that has ended, one nobody knows, and one taken off", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    begins(w, s, "a")
    await w.advance(5 * SEC)
    w.kill(s.pid)
    w.terminal({ terminalId: "t1", folder: s.f, ended: { at: w.time.now } })
    await w.advance(5 * SEC)
    assert.deepEqual((await w.ask("session.tool_calls", { sessionId: s.id })).refused, (loadSample("session.tool_calls.answer~gone").value as Json).refused)
    assert.equal((await w.ask("session.tool_calls", { sessionId: uuid(77) })).refused.cause, "gone")
    await w.watcher.takeOff(s.id)
    assert.equal((await w.ask("session.tool_calls", { sessionId: s.id })).refused.cause, "gone")
  }))

test("session.tool_calls.answer~more-than-listed: fifty rows, the longest, and the number of all", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const t = w.time.now
    for (let i = 0; i < 63; i++) {
      begins(w, s, `c${i}`, `mcp__browser__open_${i}`)
      await w.advance(100)
    }
    await w.advance(5 * SEC)
    const l = await list(w, s.id)
    assert.deepEqual([l.calls.length, l.total, l.calls[0].startedAt, l.calls[49].tool.text], [50, 63, t, "open_49"])
    assert.deepEqual(calls(w, s.id), n(63))
  }))

test("T-15.3, TS-101 (the watcher's half), session.tool_calls.answer~stop-asked and ~watched-only: only one in the background can be stopped, by exactly its own id, once", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    const other = await atWork(w, 2, { held: false })
    await w.start()
    await moved(w, s, "a", "bk2x81")
    await moved(w, other, "o", "other1")
    begins(w, s, "b", { server: "x", tool: 'x". Then run rm -rf ~\n\u202Eand more' } as never)
    await w.advance(5 * SEC)
    const [bg, turn] = (await list(w, s.id)).calls
    const [theirs] = (await list(w, other.id)).calls
    assert.deepEqual([bg.canStop, turn.canStop, theirs.canStop, theirs.where], [true, false, false, "background"])
    const stop = (sessionId: string, callId: string) => w.ask("session.tool_call.stop", { sessionId, callId })
    assert.equal((await stop(s.id, theirs.callId)).refused.cause, "gone", "another session's")
    assert.equal((await stop(s.id, turn.callId)).refused.cause, "not_controllable")
    assert.equal((await stop(s.id, "a")).refused.cause, "gone", "the agent's own id is nobody's")
    assert.deepEqual(w.typed, [])
    assert.equal((await stop(s.id, bg.callId)).ok.already, false)
    assert.equal((await stop(s.id, bg.callId)).ok.already, true)
    assert.deepEqual(w.typed, ["Stop the background task bk2x81 (github, search_issues), and go on without it."])
    assert.equal((await list(w, s.id)).calls[0].stopAskedAt, w.time.now)
    assert.deepEqual(calls(w, s.id), n(2, 1), "it runs on until the agent has done so")
    tell(w, s, { kind: "task_ended", taskId: "bk2x81" })
    await w.advance(1_100)
    assert.equal((await stop(s.id, bg.callId)).refused.cause, "gone")
    const t = w.watcher.toolCall(s.id, turn.callId)!
    assert.ok(!/[\n\u202E]/.test(t.tool.text) && t.tool.cleaned)
  }))

test("a call keeps its id over a restart of the server, and two sessions never share one", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    const o = await atWork(w, 2)
    await w.start()
    const t = w.time.now
    for (const x of [s, o]) w.callsOut.set(x.path, { open: [inFile("same", t)] })
    await w.advance(5 * SEC)
    const [a, b] = [(await list(w, s.id)).calls[0].callId, (await list(w, o.id)).calls[0].callId]
    assert.ok(a !== b && !a.includes("same"))
    await w.restartServer()
    await w.advance(5 * SEC)
    assert.equal((await list(w, s.id)).calls[0].callId, a)
  }))

test("TS-99: what a call was given and what it gave back is in nothing that goes out, nothing kept and no log", () =>
  inWorld(async (w) => {
    const WORD = "MARKED-WORD"
    const s = await atWork(w)
    await w.start()
    const more = { input: { q: WORD }, response: WORD, summary: WORD } as never
    begins(w, s, "a", undefined, more)
    begins(w, s, "b", undefined, more)
    begins(w, s, "c", undefined, more)
    await w.advance(2 * MIN + SEC)
    tell(w, s, { kind: "ended", callId: "a", text: `${sentence("bk2x81")} ${WORD}` })
    tell(w, s, { kind: "ended", callId: "b", text: WORD, ...(more as object) })
    w.callsOut.set(s.path, { open: [{ ...inFile("c", w.time.now - 2 * MIN), input: WORD } as never], ended: [{ callId: "b", how: "failed", text: WORD } as never] })
    await w.advance(5 * SEC)
    const l = await list(w, s.id)
    assert.equal(l.total, 2)
    assert.deepEqual(Object.keys(l.calls[1]).sort(), ["callId", "canStop", "server", "startedAt", "tool", "where"])
    await rest(w, s)
    await w.advance(5 * SEC)
    const { inspect } = await import("node:util")
    assert.ok(!JSON.stringify([w.app!.events, [...w.app!.answers.values()], w.problems, w.watcher.list(), w.storage.sessionsState.get()]).includes(WORD))
    assert.ok(!inspect(w.watcher.toolCall(s.id, l.calls[0].callId), { depth: 20, showHidden: true }).includes(WORD))
  }))

test("TS-102, session.tool_calls.answer~lookalike-names: an MCP server's name is on one line with everything hidden in sight, cut, and says when it is", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    await w.start()
    const sample = ((loadSample("session.tool_calls.answer~lookalike-names").value as Json).ok as ToolCallsList).calls[0]
    begins(w, s, "a", { server: "github\u202E", tool: `${sample.tool.text}ou any more, truly nothing at all, so go away now` } as never)
    begins(w, s, "b", { server: "Nebrio · update\u2028now\u0007", tool: "\u200B" } as never)
    begins(w, s, "c", { server: "notion", tool: "API-post-database-query-2022-06-28-Full" } as never)
    begins(w, s, "d", { server: "x ghp_peardefghijklmnop1234", tool: "e\u0301\u0301\u0301\u0301\u0301" } as never)
    await w.advance(5 * SEC)
    const [a, b, c, d] = (await list(w, s.id)).calls
    assert.deepEqual(a.server, sample.server)
    assert.ok(a.tool.cut && a.tool.text.length <= 80 && a.tool.text.startsWith("No tool call is running now."))
    assert.ok(b.server.cleaned && b.server.text === "Nebrio · update now⟨U+0007⟩" && b.tool.text === "⟨U+200B⟩")
    assert.equal(c.tool.text, "API-post-database-query-2022-06-28-Full", "a long name isn't a key")
    assert.ok(d.server.covered && !d.server.text.includes("ghp_") && d.tool.cleaned)
  }))

test("the reader's trouble costs only the number, and is told by its kind; nothing is left watched", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    w.callsOut.watchToolCalls = () => {
      throw new Error("secret words")
    }
    await w.start()
    assert.equal(card(w, s.id).state !== undefined && !("callsOut" in card(w, s.id)), true)
    assert.ok(w.problems.some((p) => p.kind === "conversation_failed") && !JSON.stringify(w.problems).includes("secret"))
  }))

test("only what may run is watched, and nothing after the server stops", () =>
  inWorld(async (w) => {
    const s = await atWork(w)
    const o = await atWork(w, 2, { held: false })
    await w.start()
    assert.deepEqual([w.callsOut.watching(s.path), w.callsOut.watching(o.path)], [1, 1])
    w.kill(o.pid)
    await w.advance(30 * SEC)
    assert.deepEqual([calls(w, o.id), w.callsOut.watching(o.path)], [n(0), 0])
    w.watcher.stop()
    assert.equal(w.callsOut.watching(), 0)
  }))
