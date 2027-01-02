/**
 * The helpers a Codex session waits for (DESIGN §10.31, PROTOCOL §11.18), told to the sessions as a set, and what can't be told of it. How helpers look on
 * Codex's wire isn't recorded: what is made up here stands in `test/stand-in/server.ts` and below. What is told is counted as the sessions would.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { writeAnswer } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { CodexServer, type CodexOptions } from "../src/codex/codex.ts"
import { Helpers, type HelperBody } from "../src/codex/helpers.ts"
import { helpersOf } from "../src/codex/words.ts"
import { CALLS_REMEMBERED } from "../src/numbers.ts"
import type { HelperNews, HelperNow } from "../src/ports.ts"
import { LIMIT, PROGRAM, rig, sent, sleep, StandInWatcher, until, type Rig } from "./kit.ts"
import { TEXTS } from "./texts.ts"

const closing: (() => Promise<void>)[] = []
after(async () => {
  for (const c of closing.reverse()) await c()
})

/** Counts as the sessions do: a set for each session, unknown until something is said of it. */
class Counting extends StandInWatcher {
  readonly told: HelperNews[] = []
  /** Everything handed over, in order. */
  readonly order: string[] = []
  readonly #running = new Map<string, Map<string, HelperNow> | undefined>()
  override hear(n: Parameters<StandInWatcher["hear"]>[0]): void {
    super.hear(n)
    this.order.push(n.kind)
  }
  hearHelpers(n: HelperNews): void {
    this.told.push(structuredClone(n))
    this.order.push(`waits:${n.kind}`)
    const now = this.#running.get(n.sessionId)
    if (n.kind === "now") this.#running.set(n.sessionId, new Map(n.helpers.map((h) => [h.helperId, h])))
    else if (n.kind === "not_known") this.#running.set(n.sessionId, undefined)
    else if (n.kind === "runs") now?.set(n.helper.helperId, n.helper)
    else now?.delete(n.helperId)
  }
  /** Who runs; undefined: it isn't known. */
  says(id: string): string[] | undefined {
    const now = this.#running.get(id)
    return now && [...now.keys()].sort()
  }
  ends(id: string): string[] {
    return this.told.flatMap((n) => (n.sessionId === id && n.kind === "ended" ? [`${n.helperId}:${n.how}`] : []))
  }
}

type Waiting = Rig & { both: Counting }
async function make(tag: string, codex: Partial<CodexOptions> = {}): Promise<Waiting> {
  const both = new Counting()
  const r = await rig(tag, { codex: { ...codex, sessions: both } })
  closing.push(() => r.close())
  return Object.assign(r, { both })
}
const begin = async (r: Waiting): Promise<string> => (await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })).sessionId
const runs = (r: Waiting, id: string, who: string[] | undefined) => until(() => JSON.stringify(r.both.says(id)) === JSON.stringify(who), 30_000, `${who} running, not ${r.both.says(id)}`)
const over = (r: Waiting, id: string, n = 1) => until(() => r.both.count(id, "turn_ended") === n, 30_000, "turn end")
const A = "019b0000-0000-7000-8000-00000000000a"
const B = "019b0000-0000-7000-8000-00000000000b"

const activity = (id: string, kind: string, helper: string) => ({ type: "subAgentActivity", id, kind, agentThreadId: helper, agentPath: helper === A ? "/root/reader" : "/root/writer" })
/** An item as Codex sends it on the thread `on`, to who listens to the session. */
const say = (r: Waiting, session: string, item: Record<string, unknown>, on = session) =>
  r.world.server.inject(session, { method: "item/started", params: { item, threadId: on, turnId: "made-up-turn", startedAtMs: Date.now() }, emittedAtMs: Date.now() })
const turn = (r: Waiting, session: string, helper: string, what: "completed" | "started", id: string, status = what === "started" ? "inProgress" : "completed") =>
  r.world.server.inject(session, { method: `turn/${what}`, params: { threadId: helper, turn: { id, items: [], status, error: null } }, emittedAtMs: Date.now() })
/** What Codex itself has of a helper's thread. */
function thread(r: Waiting, session: string, helper: string, is: "active" | "idle" | "notLoaded", last?: string): void {
  const s = r.world.server
  const t = { ...structuredClone(s.store.threads.get(session)!), id: helper, parentThreadId: session, turns: last === undefined ? [] : [{ id: `t-${helper}`, items: [], status: last }] }
  s.store.threads.set(helper, t as never)
  if (is === "notLoaded") s.live.delete(helper)
  else s.live.set(helper, { t, subscribers: new Set(), ...(is === "active" ? { active: { turn: { id: "x", items: [], status: "inProgress" }, stopped: false } } : {}) } as never)
}

test("T-19.1: a helper is told as what its session waits for from its beginning to its end, with what Codex calls it; a new session is known to wait for none", LIMIT, async () => {
  const r = await make("hlrun")
  const id = await begin(r)
  assert.deepEqual(r.both.says(id), [])
  await r.codex.send(id, "helpers", [])
  await over(r, id)
  const [now, began, ended, ...more] = r.both.told
  assert.deepEqual(now, { agent: "codex", sessionId: id, at: now!.at, kind: "now", helpers: [] })
  assert.ok(began!.kind === "runs" && ended!.kind === "ended")
  assert.deepEqual([began.helper.kind, began.helper.name, began.helper.startedAt, began.helper.under], ["helper", "/root/reader", began.at, undefined])
  assert.deepEqual([ended.helperId, ended.how, more], [began.helper.helperId, "succeeded", []], "its end is said three times and told once")
  // The board's own news stay as they are.
  assert.ok(r.both.kinds(id).includes("helper_ended"))
  assert.ok(r.both.order.indexOf("waits:ended") < r.both.order.indexOf("turn_ended"))
})

test("TS-143: a helper goes on after the session's own turn: the session still waits for it, a message goes straight in, and its end is told once however late words come", LIMIT, async () => {
  const r = await make("hlafter")
  const id = await begin(r)
  await r.codex.send(id, "hello", [])
  await over(r, id)
  thread(r, id, A, "active")
  say(r, id, activity("i1", "started", A))
  await runs(r, id, [A])
  assert.deepEqual(await r.codex.send(id, "hello", []), { outcome: "done" })
  await over(r, id, 2)
  await sleep(50)
  assert.deepEqual(r.both.says(id), [A], "asked at the turn's end, Codex says that it runs")
  turn(r, id, A, "started", "h1")
  turn(r, id, A, "completed", "h1", "failed")
  await runs(r, id, [])
  // The same beginnings, heard again, and a later word of another kind.
  say(r, id, activity("i1", "started", A))
  turn(r, id, A, "started", "h1")
  say(r, id, activity("i2", "completed", A))
  say(r, id, { type: "collabAgentToolCall", id: "c1", tool: "spawnAgent", status: "completed", receiverThreadIds: [A], agentsStates: {} })
  say(r, id, activity("i3", "started", B))
  await runs(r, id, [B])
  assert.deepEqual(r.both.ends(id), [`${A}:failed`])
  // New work brings it back.
  turn(r, id, A, "started", "h2")
  await runs(r, id, [A, B])
  turn(r, id, A, "completed", "h2", "interrupted")
  await runs(r, id, [B])
  assert.deepEqual(r.both.ends(id), [`${A}:failed`, `${A}:stopped`])
})

test("a helper of a helper stands under it; one whose thread is closed ended, nobody said how", LIMIT, async () => {
  const r = await make("hlunder")
  const id = await begin(r)
  say(r, id, activity("i1", "started", A))
  say(r, id, activity("i2", "started", B), A)
  await runs(r, id, [A, B])
  const told = r.both.told.flatMap((n) => (n.kind === "runs" ? [[n.helper.helperId, n.helper.under]] : []))
  assert.deepEqual(told, [[A, undefined], [B, A]])
  r.world.server.inject(id, { method: "thread/closed", params: { threadId: B }, emittedAtMs: Date.now() })
  await runs(r, id, [A])
  assert.deepEqual(r.both.ends(id), [`${B}:ended_unknown`])
})

test("the connection drops: who runs isn't known, which isn't none; joined again it is said whole, with who ended and who began meanwhile", LIMIT, async () => {
  const r = await make("hldrop", { retryMs: { first: 300, max: 300 } })
  const id = await begin(r)
  await r.codex.send(id, "hello", [])
  await over(r, id)
  thread(r, id, A, "active")
  say(r, id, activity("i1", "started", A))
  await runs(r, id, [A])
  r.world.server.dropConnections()
  await runs(r, id, undefined)
  thread(r, id, A, "idle", "completed")
  thread(r, id, B, "active")
  const last = r.world.server.store.threads.get(id)!.turns.at(-1)! as unknown as { items: unknown[] }
  last.items.push(activity("i1", "started", A), activity("i4", "started", B))
  const n = r.both.told.length
  await runs(r, id, [B])
  assert.deepEqual(r.both.told.slice(n).map((x) => x.kind), ["ended", "now"])
  assert.deepEqual(r.both.ends(id), [`${A}:succeeded`])
  // What it does from now on is known to be this session's.
  turn(r, id, B, "completed", "h9")
  await runs(r, id, [])
})

test("TS-142: a helper whose end nobody told is asked about, at the turn's end and from time to time: ended as Codex has it, and never where Codex can't say", LIMIT, async () => {
  const r = await make("hlasked", { idleLetGoMs: 400 })
  const id = await begin(r)
  await r.codex.send(id, "hello", [])
  await over(r, id)
  // One at work again after an earlier turn.
  thread(r, id, A, "active", "completed")
  thread(r, id, B, "idle")
  say(r, id, activity("i1", "started", A))
  say(r, id, activity("i2", "started", B))
  await runs(r, id, [A, B])
  const asked = () => sent(r.world.server, "thread/read").length
  const n = asked()
  await until(() => asked() >= n + 4)
  assert.deepEqual(r.both.says(id), [A, B], "one works; one hasn't begun")
  thread(r, id, A, "notLoaded", "failed")
  thread(r, id, B, "notLoaded")
  await runs(r, id, [])
  assert.deepEqual(r.both.ends(id).sort(), [`${A}:failed`, `${B}:ended_unknown`])
  const quiet = asked()
  await sleep(300)
  assert.equal(asked(), quiet, "with nobody running nothing is asked")
  // A Codex that answers neither question.
  Object.assign(r.world.server.f, { threadRead: false, turnsList: false })
  say(r, id, activity("i3", "started", A))
  await runs(r, id, [A])
  const m = asked()
  await until(() => asked() >= m + 3)
  assert.deepEqual(r.both.says(id), [A])
})

test("somebody else's session isn't let go while a helper of it runs", LIMIT, async () => {
  const r = await make("hlkeep", { idleLetGoMs: 300 })
  const id = await begin(r)
  await r.codex.send(id, "hello", [])
  await over(r, id)
  const other = new Counting()
  const second = new CodexServer({ texts: TEXTS, program: PROGRAM, runner: r.world, desk: r.desk, sessions: other, pollMs: 10, daemonStartWaitMs: 2_000, joinWithinMs: 2_000, idleLetGoMs: 300 })
  closing.push(async () => second.close())
  await second.open()
  await until(() => second.drives(id), 30_000, "joined")
  thread(r, id, A, "active")
  say(r, id, activity("i1", "started", A))
  await until(() => other.says(id)?.length === 1)
  await sleep(700)
  assert.ok(second.drives(id))
  turn(r, id, A, "completed", "h1")
  await until(() => !second.drives(id), 30_000, "let go")
  assert.equal(other.says(id), undefined)
})

test("T-19.2: what can't be told of a Codex session is named in the contract's words, and goes over the wire beside its helpers", LIMIT, async () => {
  const r = await make("hlcant")
  assert.deepEqual(r.codex.cantSee, ["agent_programs", "commands", "left_running"])
  const s = JSON.parse(JSON.stringify(loadSample("session.awaited.answer~cant-see").value)) as { ok: { cantSee: string[] } }
  assert.ok(s.ok.cantSee.every((w) => (r.codex.cantSee as string[]).includes(w)), "at least what the sample names")
  const written = JSON.parse(writeAnswer({ ...s, ok: { ...s.ok, cantSee: r.codex.cantSee } } as unknown as Parameters<typeof writeAnswer>[0])) as typeof s
  assert.deepEqual(written.ok.cantSee, r.codex.cantSee)
})

test("Codex's words on helpers: who began, who runs, how one ended; an unknown word says nothing of either", () => {
  const said = (item: Record<string, unknown>) => helpersOf(item).map((s) => [s.what, s.runs, s.how])
  assert.deepEqual(["started", "completed", "interrupted", "interacted", undefined].map((k) => said(activity("x", k!, A))[0]), [
    ["began", undefined, undefined], ["ended", undefined, "succeeded"], ["ended", undefined, "stopped"], ["seen", undefined, undefined], ["seen", undefined, undefined],
  ])
  const call = (o: Record<string, unknown>) => said({ type: "collabAgentToolCall", id: "c", tool: "wait", status: "completed", receiverThreadIds: [A], agentsStates: {}, ...o })
  const state = (status: unknown) => call({ agentsStates: { [A]: { status } } })
  for (const w of ["pendingInit", "running"]) assert.deepEqual(state(w), [["seen", true, undefined]], w)
  for (const [w, how] of [["completed", "succeeded"], ["errored", "failed"], ["interrupted", "stopped"], ["shutdown", "stopped"], ["notFound", "ended_unknown"]]) assert.deepEqual(state(w), [["seen", undefined, undefined], ["ended", undefined, how]], w)
  for (const w of ["somethingNewer", "constructor", undefined]) assert.deepEqual(state(w), [["seen", undefined, undefined]], String(w))
  assert.deepEqual(call({}), [["seen", undefined, undefined]])
  assert.deepEqual(call({ tool: "spawnAgent" }), [["seen", true, undefined]])
  assert.deepEqual(call({ tool: "spawnAgent", status: "failed" }), [["seen", undefined, undefined]])
  assert.deepEqual(call({ tool: "spawnAgent", agentsStates: { [A]: { status: "completed" } } }), [["seen", undefined, undefined], ["ended", undefined, "succeeded"]])
})

test("the set: nothing is told before it is known, a name that comes late is told, and what ended long ago is forgotten at last", () => {
  const told: HelperBody[] = []
  const h = new Helpers((b) => void told.push(b))
  h.runs({ helperId: "a" }, 1, "i1")
  h.lost(1)
  assert.deepEqual(told, [])
  h.now(2)
  assert.deepEqual(told, [{ kind: "now", helpers: [{ kind: "helper", helperId: "a" }] }])
  h.runs({ helperId: "a", name: "reader" }, 3)
  h.runs({ helperId: "a", name: "other" }, 3)
  assert.deepEqual(told.slice(1), [{ kind: "runs", helper: { kind: "helper", helperId: "a", name: "reader" } }])
  h.lost(4)
  h.lost(5)
  assert.deepEqual(told.slice(2), [{ kind: "not_known" }])
  h.ended("never-heard-of", "failed", 6)
  assert.equal(told.length, 3)
  h.runs({ helperId: "never-heard-of" }, 7)
  assert.equal(h.running.length, 1, "it had ended before it was heard to run")
  for (let i = 0; i <= CALLS_REMEMBERED; i++) h.ended(`x${i}`, "succeeded", 8)
  h.runs({ helperId: "never-heard-of" }, 9)
  assert.equal(h.running.length, 2)
})
