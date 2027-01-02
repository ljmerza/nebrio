/**
 * Codex's calls to MCP servers, told to the sessions as they run. Whether Codex says all of it isn't measured yet, so nothing is told until that
 * is switched on; here it is, but for the first test. What is told is counted as the sessions would.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import type { AgentNews, ToolCallNews } from "../src/ports.ts"
import { Calls, type CallBody } from "../src/codex/tool-calls.ts"
import { LIMIT, rig, StandInWatcher, until, sleep, type Rig, type WorldOptions } from "./kit.ts"
import { MARKED, mcpCall, type Conn } from "./stand-in/server.ts"
import type { CodexOptions } from "../src/codex/codex.ts"

const closing: (() => Promise<void>)[] = []
after(async () => {
  for (const c of closing.reverse()) await c()
})

/** Counts as the sessions do: a set for each session, unknown until something is said of it, and gone with the session. */
class Counting extends StandInWatcher {
  readonly calls: ToolCallNews[] = []
  /** Everything handed over, in order: `began`, `call:begins`, … */
  readonly order: string[] = []
  readonly #running = new Map<string, Set<string> | undefined>()
  override hear(n: AgentNews): void {
    super.hear(n)
    this.order.push(n.kind === "turn_ended" ? `turn_ended:${n.how}` : n.kind)
  }
  hearToolCall(n: ToolCallNews): void {
    this.calls.push(structuredClone(n))
    this.order.push(`call:${n.kind}`)
    const now = this.#running.get(n.sessionId)
    if (n.kind === "now") this.#running.set(n.sessionId, new Set(n.calls.map((c) => c.callId)))
    else if (n.kind === "not_known") this.#running.set(n.sessionId, undefined)
    else if (n.kind === "begins") now?.add(n.callId)
    else now?.delete(n.callId)
  }
  /** How many run; undefined: it isn't known. */
  says(id: string): number | undefined {
    return this.#running.get(id)?.size
  }
  said(id: string, kind: ToolCallNews["kind"]): ToolCallNews[] {
    return this.calls.filter((c) => c.sessionId === id && c.kind === kind)
  }
}

type Tools = Rig & { both: Counting }
async function make(tag: string, o: { world?: WorldOptions; codex?: Partial<CodexOptions> } = {}): Promise<Tools> {
  const both = new Counting()
  const r = await rig(tag, { ...o, codex: { tellsToolCalls: true, ...o.codex, sessions: both } })
  closing.push(() => r.close())
  return Object.assign(r, { both })
}
async function begin(r: Tools, o: { pickUp?: string } = {}): Promise<string> {
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false, ...o })
  return sessionId
}
const runs = (r: Tools, id: string, n: number | undefined) => until(() => r.both.says(id) === n, 30_000, `${n} running, not ${r.both.says(id)}`)
const ended = (r: Tools, id: string, n = 1) => until(() => r.both.count(id, "turn_ended") === n, 30_000, "turn end")
const names = (c: ToolCallNews | undefined) => (c?.kind === "now" ? c.calls.map((x) => x.callId) : undefined)
const client = (r: Tools): Conn => r.world.server.allConns.at(-1)!

test("T-15.1: two calls run and are counted until each has ended; then it is known that none runs", LIMIT, async () => {
  const r = await make("tccount")
  const id = await begin(r)
  // A new session: known from the start, and none.
  await runs(r, id, 0)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  assert.deepEqual(r.both.said(id, "begins").map((c) => c.kind === "begins" && [c.callId, c.name, c.helperId]), [
    ["call_t1", { server: "orchard", tool: "find_tree" }, undefined],
    ["call_t2", { server: "songs", tool: "next" }, undefined],
  ])
  await r.codex.send(id, "call_t1", [])
  await runs(r, id, 1)
  // One that failed has ended as well.
  await r.codex.send(id, "call_t2 failed", [])
  await runs(r, id, 0)
  assert.equal(r.both.count(id, "turn_ended"), 0, "its turn still runs")
  await r.codex.send(id, "end", [])
  await ended(r, id)
  assert.equal(r.both.says(id), 0)
})

test("TS-100: a turn that ends without a word on the calls it waited for, and one that is interrupted, leave none", LIMIT, async () => {
  const r = await make("tcturn")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  await r.codex.send(id, "end", [])
  await ended(r, id)
  await runs(r, id, 0)
  assert.deepEqual(r.both.said(id, "ended").map((c) => c.kind === "ended" && c.callId).sort(), ["call_t1", "call_t2"])

  const q = await make("tcstop")
  const other = await begin(q)
  await q.codex.send(other, "call tools", [])
  await runs(q, other, 2)
  assert.deepEqual(await q.codex.stop(other), { outcome: "done" })
  await runs(q, other, 0)
  // What Codex says late of that turn brings nothing back.
  const [t] = q.world.store.threads.get(other)!.turns
  for (const c of ["call_t1", "call_t9"]) q.world.server.inject(other, { method: "item/started", params: { item: mcpCall(c, "orchard", "find_tree"), threadId: other, turnId: t!.id, startedAtMs: Date.now() }, emittedAtMs: Date.now() })
  await sleep(50)
  assert.equal(q.both.said(other, "begins").length, 2)
  assert.equal(q.both.says(other), 0)
})

test("TS-100: an end that comes before its beginning, and either twice, count nothing on", LIMIT, async () => {
  const r = await make("tcorder", { world: { standIn: { reorder: true } } })
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await until(() => r.both.said(id, "begins").length >= 1)
  const turnId = r.world.store.threads.get(id)!.turns[0]!.id
  const say = (which: "completed" | "started", c: string) =>
    r.world.server.inject(id, { method: `item/${which}`, params: { item: { ...mcpCall(c, "docs", "read"), ...(which === "completed" ? { status: "completed" } : {}) }, threadId: id, turnId, startedAtMs: Date.now() }, emittedAtMs: Date.now() })
  for (const [w, c] of [["completed", "x1"], ["started", "x1"], ["started", "x2"], ["started", "x2"], ["completed", "x2"], ["completed", "x2"], ["started", "x2"]] as const) say(w, c)
  await until(() => r.both.said(id, "ended").length === 1)
  await sleep(50)
  const of = (k: ToolCallNews["kind"], c: string) => r.both.said(id, k).filter((x) => "callId" in x && x.callId === c).length
  assert.deepEqual([of("begins", "x1"), of("begins", "x2"), of("ended", "x2")], [0, 1, 1])
})

for (const [how, standIn] of [["Codex says them again", { resends: true, hidesUnfinished: true }], ["they stand in the turn", {}], ["neither: they were running and their turn goes on", { hidesUnfinished: true }]] as const) {
  test(`TS-100: the connection drops in the middle: nothing is said of the calls until it is back, and then those that still run (${how})`, LIMIT, async () => {
    const r = await make("tcdrop", { world: { standIn } })
    const id = await begin(r)
    await r.codex.send(id, "call tools", [])
    await runs(r, id, 2)
    const since = r.both.said(id, "begins")[0]!.at
    // One ends while nobody hears it.
    const live = r.world.server.live.get(id)!
    r.world.server.dropConnections()
    live.active!.feed!("call_t1")
    await until(() => r.both.said(id, "not_known").length === 1)
    assert.equal(r.both.calls.at(-1)!.kind, "not_known")
    await until(() => r.both.said(id, "now").length === 2, 30_000, "said anew")
    const now = r.both.said(id, "now")[1]!
    assert.deepEqual(names(now), ["call_t2"])
    assert.ok(now.kind === "now" && Math.abs(now.calls[0]!.startedAt - since) < 100, "with the time it had")
    await runs(r, id, 1)
    await r.codex.send(id, "call_t2", [])
    await runs(r, id, 0)
  })
}

test("TS-100: where Codex can't say what a turn did, nothing is said of its calls after a drop, never none; at the turn's end it is known again", LIMIT, async () => {
  const r = await make("tcblind", { world: { standIn: { features: { turnsList: false } } } })
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  r.world.server.dropConnections()
  await until(() => r.world.server.allConns.length === 2 && client(r).received.some((m) => m.method === "thread/read"), 30_000, "joined again")
  await sleep(80)
  assert.equal(r.both.said(id, "now").length, 1)
  assert.equal(r.both.says(id), undefined)
  await r.codex.send(id, "end", [])
  await ended(r, id)
  await runs(r, id, 0)
})

test("TS-100: Codex's server dies and comes back: the turn is over, and nothing of it runs", LIMIT, async () => {
  const r = await make("tcdies")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  await r.world.killShared()
  await runs(r, id, undefined)
  await r.world.startShared()
  await until(() => r.both.count(id, "turn_ended") === 1, 30_000, "turn end")
  await runs(r, id, 0)
})

test("T-15.2: this server starts anew in the middle of a turn: somebody's running session is joined, and its calls are known with the time they began", LIMIT, async () => {
  const r = await make("tcjoin")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  const began = r.both.said(id, "begins").map((c) => c.at)
  const next = await make("tcjoin2", { codex: { runner: r.world } })
  await next.codex.open()
  await until(() => next.both.said(id, "now").length === 1, 30_000, "what runs")
  const now = next.both.said(id, "now")[0]!
  assert.deepEqual(names(now), ["call_t1", "call_t2"])
  assert.ok(now.kind === "now" && now.calls.every((c, i) => Math.abs(c.startedAt - began[i]!) < 100))
  // Told after the turn it belongs to, so that the turn's beginning doesn't end it.
  assert.ok(next.both.order.indexOf("turn_began") < next.both.order.indexOf("call:now"))
  await runs(next, id, 2)
  // Let go of: it isn't heard any more, so nothing is said of it, before it is said to have left.
  await next.codex.end(id)
  assert.deepEqual(next.both.order.slice(-2), ["call:not_known", "left"])
})

test("T-15.2: a session is shown in a terminal while a call runs: the call goes on counting", LIMIT, async () => {
  let started!: () => void
  const wait = new Promise<void>((r) => (started = r))
  const r = await make("tcterm", { codex: { terminals: { start: async () => (await wait, { terminalId: "t1" }), end: () => true } } })
  const { sessionId: id } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: true })
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  started()
  await until(() => r.both.kinds(id).filter((k) => k === "began:picked_up").length === 1)
  await sleep(50)
  assert.equal(r.both.says(id), 2)
})

test("T-15.1: a helper's calls are named as its own, go on after the session's turn, and end with the helper's turn, with the helper, or when it is quiet", LIMIT, async () => {
  const r = await make("tchelp")
  const id = await begin(r)
  await r.codex.send(id, "helpers", [])
  await ended(r, id)
  const helper = "01a275e4-9999-7000-8000-00000000beef"
  const s = r.world.server
  const call = (c: string, turnId: string) => s.inject(id, { method: "item/started", params: { item: mcpCall(c, "docs", "read"), threadId: helper, turnId, startedAtMs: Date.now() }, emittedAtMs: Date.now() })
  const gone = (c: string) => until(() => r.both.said(id, "ended").some((x) => x.kind === "ended" && x.callId === c), 30_000, `${c} ended`)
  call("h1", "ht1")
  await until(() => r.both.said(id, "begins").length === 1)
  const [b] = r.both.said(id, "begins")
  assert.equal(b!.kind === "begins" && b!.helperId, helper)
  // The session's own next turn, begun and ended, isn't the helper's.
  await r.codex.send(id, "hello", [])
  await ended(r, id, 2)
  assert.equal(r.both.said(id, "ended").length, 0)
  s.inject(id, { method: "turn/completed", params: { threadId: helper, turn: { id: "ht1", items: [], status: "interrupted", error: null } }, emittedAtMs: Date.now() })
  await gone("h1")
  call("h1b", "ht1")
  call("h2", "ht2")
  s.inject(id, { method: "thread/status/changed", params: { threadId: helper, status: { type: "idle" } }, emittedAtMs: Date.now() })
  await gone("h2")
  call("h3", "ht3")
  s.inject(id, { method: "thread/closed", params: { threadId: helper }, emittedAtMs: Date.now() })
  await gone("h3")
  assert.deepEqual(r.both.said(id, "begins").map((c) => "callId" in c && c.callId), ["h1", "h2", "h3"])
})

test("TS-100: a turn that takes another's place ends that one's calls; `idle` in the middle of a turn ends none", LIMIT, async () => {
  const r = await make("tcplace")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  const say = (method: string, params: Record<string, unknown>) => r.world.server.inject(id, { method, params: { threadId: id, ...params }, emittedAtMs: Date.now() })
  say("thread/status/changed", { status: { type: "idle" } })
  await sleep(50)
  assert.equal(r.both.said(id, "ended").length, 0)
  say("turn/started", { turn: { id: "next", status: "inProgress", error: null } })
  await until(() => r.both.said(id, "ended").length === 2, 30_000, "the old turn's calls")
  say("turn/completed", { turn: { id: "next", status: "completed", error: null } })
  await ended(r, id)
})

test("TS-100: a session Codex has put away is one of whose calls nothing is known", LIMIT, async () => {
  const r = await make("tcaway")
  const id = await begin(r)
  await runs(r, id, 0)
  r.world.server.inject(id, { method: "thread/status/changed", params: { threadId: id, status: { type: "notLoaded" } }, emittedAtMs: Date.now() })
  await until(() => r.both.said(id, "not_known").length === 1)
  await runs(r, id, undefined)
})

test("TS-100: a call Codex dates later than now has begun by now, so that its end isn't before its beginning", LIMIT, async () => {
  const r = await make("tclater")
  const id = await begin(r)
  const later = Date.now() + 3_600_000
  const say = (which: string, status: string) => r.world.server.inject(id, { method: `item/${which}`, params: { item: { ...mcpCall("c1", "docs", "read"), status }, threadId: id, startedAtMs: later }, emittedAtMs: later })
  say("started", "inProgress")
  await until(() => r.both.said(id, "begins").length === 1)
  assert.ok(r.both.said(id, "begins")[0]!.at <= Date.now())
  say("completed", "completed")
  await until(() => r.both.said(id, "ended").length === 1)
  assert.ok(r.both.said(id, "ended")[0]!.at <= Date.now())
})

test("TS-100: a quiet session let go of is no longer known; one in which something happened meanwhile is joined again and said anew", LIMIT, async () => {
  const r = await make("tcquiet")
  const id = await begin(r)
  await r.codex.send(id, "hello", [])
  await ended(r, id)
  const next = await make("tcquiet2", { codex: { runner: r.world, idleLetGoMs: 300 } })
  await next.codex.open()
  const other = r.world.server.allConns.at(-1)!
  await r.codex.send(id, "hello", [])
  await until(() => next.both.said(id, "now").length === 1, 30_000, "joined")
  const left = () => other.received.filter((m) => m.method === "thread/unsubscribe").length
  // Codex takes its time with the answer, and a turn begins.
  r.world.server.o.delayMs = 150
  await until(() => left() === 1, 30_000, "asked to let go")
  other.send({ method: "turn/started", params: { threadId: id, turn: { id: "meanwhile", status: "inProgress", error: null } }, emittedAtMs: Date.now() })
  await until(() => next.both.said(id, "now").length === 2, 30_000, "said anew")
  r.world.server.o.delayMs = 0
  const kinds = () => next.both.calls.filter((c) => c.sessionId === id).map((c) => c.kind)
  assert.deepEqual(kinds(), ["now", "not_known", "now"])
  await until(() => !next.codex.drives(id), 30_000, "let go")
  assert.deepEqual(kinds(), ["now", "not_known", "now", "not_known"])
})

test("TS-100: a session that Codex closes while it is still being asked what runs there: the late answer is told of nobody", LIMIT, async () => {
  const r = await make("tcasked")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  const next = await make("tcasked2", { codex: { runner: r.world } })
  // Its answer is on its way for longer than all that is asked after it.
  r.world.server.o.delayMs = 300
  await next.codex.open()
  const other = r.world.server.allConns.at(-1)!
  await until(() => other.received.some((m) => m.method === "thread/turns/list" && (m.params as { itemsView?: string }).itemsView === "full"), 30_000, "asked")
  r.world.server.o.delayMs = 0
  other.send({ method: "thread/closed", params: { threadId: id }, emittedAtMs: Date.now() })
  await until(() => next.both.order.at(-1) === "left")
  await sleep(400)
  assert.equal(next.both.said(id, "now").length, 0)
  assert.equal(next.both.order.at(-1), "left")
})

test("TS-99: what a call was given and what it gave back is in nothing this part hands over, reports or lets be shown", LIMIT, async () => {
  const r = await make("tcmark")
  const id = await begin(r)
  await r.codex.send(id, "call tools", [])
  await runs(r, id, 2)
  r.world.server.dropConnections()
  await until(() => r.both.said(id, "now").length === 2)
  await r.codex.send(id, "call_t1", [])
  await runs(r, id, 1)
  await r.codex.send(id, "call_t2 failed", [])
  await runs(r, id, 0)
  assert.ok(JSON.stringify(r.world.server.allConns.flatMap((c) => c.sent)).includes(MARKED), "Codex did say it")
  const all = JSON.stringify([r.both.calls, r.both.heard, r.problems, r.desk.asks])
  assert.ok(!all.includes(MARKED))
})

test("as it ships nothing is told of calls to MCP servers, and Codex is asked nothing for it; neither to a listener that doesn't take them", LIMIT, async () => {
  const both = new Counting()
  for (const o of [{ sessions: both }, { tellsToolCalls: true }] as Partial<CodexOptions>[]) {
    const r = await rig("tcoff", { codex: o })
    closing.push(() => r.close())
    const w = o.sessions ? both : r.watcher
    const { sessionId: id } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
    await r.codex.send(id, "call tools", [])
    await until(() => w.count(id, "step") === 2)
    r.world.server.dropConnections()
    await until(() => r.world.server.allConns.length === 2)
    await r.codex.send(id, "end", [])
    await until(() => w.count(id, "turn_ended") === 1)
    assert.ok(!r.world.server.allConns.flatMap((c) => c.received).some((m) => m.method === "thread/turns/list" && (m.params as { itemsView?: string }).itemsView === "full"))
    assert.deepEqual(w.kinds(id), ["began:new", "turn_began", "step", "step", "turn_ended:done"])
  }
  assert.deepEqual(both.calls, [])
})

// ---- The set alone ------------------------------------------------------------------------------------------------------

function alone() {
  const told: CallBody[] = []
  const c = new Calls((b) => told.push(b))
  const start = (id: string, turnId?: string, helperId?: string, round = 1) => c.item("started", mcpCall(id, "s", "t"), { at: 10, round, ...(turnId ? { turnId } : {}), ...(helperId ? { helperId } : {}) })
  const over = () => told.flatMap((b) => (b.kind === "ended" ? [b.callId] : []))
  return { c, told, start, over }
}

test("a turn's end takes its own calls and no other turn's; one that names no turn takes all of the session's, and a helper's stay", () => {
  const { c, start, over } = alone()
  start("a", "t1")
  start("b", "t2")
  start("c")
  start("h", "ht", "helper")
  c.afterTurn("t1", 11)
  assert.deepEqual(over(), ["a", "c"])
  c.afterTurn(undefined, 12)
  assert.deepEqual(over(), ["a", "c", "b"])
  c.afterTurn(undefined, 13, "helper")
  assert.deepEqual(over(), ["a", "c", "b", "h"])
})

test("items that are no calls to MCP servers, or that don't say which, are passed over; one said to begin that has ended doesn't run; a time from nowhere isn't believed", () => {
  const { c, told } = alone()
  const from = { at: 10, round: 1 }
  for (const x of [null, "x", {}, { type: "commandExecution", id: "a" }, { ...mcpCall("a", "s", "t"), id: 7 }, mcpCall("", "s", "t"), mcpCall("a", "", "t"), { ...mcpCall("a", "s", "t"), tool: null }, { ...mcpCall("a", "s", "t"), status: "failed" }]) c.item("started", x, from)
  assert.deepEqual(told, [])
  c.item("started", mcpCall("b", "s", "t"), { ...from, startedAt: 99 })
  c.now(1, 20, "t1", [])
  assert.deepEqual(told.at(-1), { kind: "now", calls: [{ callId: "b", name: { server: "s", tool: "t" }, startedAt: 10 }] })
})

test("after joining again: a helper's calls aren't heard of any more unless said again, and those of a turn that is over are gone", () => {
  const { c, told, start } = alone()
  start("a", "t1")
  start("h1", "ht", "helper")
  start("h2", "ht", "helper")
  start("h2", "ht", "helper", 2)
  c.now(2, 20, null)
  assert.deepEqual((told.at(-1) as { calls: { callId: string }[] }).calls.map((x) => x.callId), ["h2"])
  c.lost(21)
  c.lost(22)
  assert.equal(told.filter((b) => b.kind === "not_known").length, 1)
})

test("after joining again in a turn: only that turn's calls and none of a helper's; the terminal's word is dated before the turn's calls, whatever a helper runs; what ended long ago is forgotten at last", () => {
  const { c, told, start } = alone()
  start("a", "t1")
  start("b", "t2")
  start("h", "ht", "helper")
  c.now(2, 20, "t2", [])
  assert.deepEqual((told.at(-1) as { calls: { callId: string }[] }).calls.map((x) => x.callId), ["b"])
  assert.equal(c.before(50), 9)
  // Which turn goes on isn't known: the session's own stay, a helper's don't.
  start("h9", "ht", "helper", 2)
  c.now(3, 30, undefined, [])
  assert.deepEqual((told.at(-1) as { calls: { callId: string }[] }).calls.map((x) => x.callId), ["b"])
  const q = alone()
  q.start("h", "ht", "helper")
  assert.equal(q.c.before(50), 50)
  // A thousand ids are remembered as ended, not all there ever were.
  for (let i = 0; i <= 1_000; i++) q.c.item("completed", mcpCall(`e${i}`, "s", "t"), { at: 10, round: 1 })
  const n = q.told.length
  q.start("e1000")
  assert.equal(q.told.length, n)
  q.start("e0")
  assert.equal(q.told.length, n + 1)
})
