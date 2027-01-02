import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { refused } from "./kit/samples.ts"
import { anew, begin, card, refusal, talked, terminalOf, waitsFor, world, type Bench } from "./kit/world.ts"

// What a session set going may run on after its own turn is over (PROTOCOL §11.18): that holds up nothing but what would end it.
const LIMIT = { timeout: 60_000 }
const ask = (w: Bench, what: string, sessionId: string, more: object = {}) => w.app.ask(`session.${what}`, { sessionId, ...more })
const SEVERAL = [{ kind: "helper", count: 2 }, { kind: "agent_program", count: 12 }, { kind: "command", count: 1 }]

test("what stops is named kind by kind, isolated sessions as what goes on, and an unknown kind isn't left out", LIMIT, () => {
  const two = refused("session.restart.answer~needs-confirmation")
  const helpers = [{ kind: "helper", count: 2 }]
  assert.deepEqual([SAYS.restartShort(helpers), SAYS.restartSays(helpers)], [two.says, two.confirmation.says])
  assert.equal(SAYS.restartShort(SEVERAL), "Two sub-agents, 12 agents and one command are running; restarting stops them.")
  assert.equal(SAYS.restartSays(SEVERAL), "Restarting replaces the program running this session and stops two sub-agents, 12 agents and one command that are running.")
  assert.equal(SAYS.endSays("claude_code", [{ kind: "announced", count: 1 }]), "Claude Code ends this session and stops one piece of work that is running. The conversation stays, and you can resume it.")
  assert.equal(SAYS.moveSays("codex", [{ kind: "tool_call", count: 3 }]), "Moving to Codex ends the program running this session and stops three tool calls that are running.")
  assert.equal(SAYS.restartShort([{ kind: "command", count: 1 }]), "One command is running; restarting stops it.")
  assert.equal(SAYS.restartSays([{ kind: "a_newer_one", count: 2 }]), "Restarting replaces the program running this session and stops two other things that are running.")
  assert.equal(SAYS.restartSays([{ kind: "isolated", count: 1 }]), "Restarting replaces the program running this session. One isolated session it started goes on.")
  assert.equal(SAYS.restartShort([{ kind: "isolated", count: 2 }]), "It waits for two isolated sessions. They go on.")
  assert.equal(SAYS.restartSays([{ kind: "watch", count: 2 }, { kind: "isolated", count: 2 }]), "Restarting replaces the program running this session and stops two watches that are running. Two isolated sessions it started go on.")
})

test("before a restart and an end all it waits for is named, and a restart asks though its own turn is over", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  waitsFor(w, s.id, "set_going", SEVERAL)
  const r = refusal(await ask(w, "restart", s.id))
  assert.deepEqual([r.cause, r.says, r.confirmation.kind, r.confirmation.says], ["needs_confirmation", SAYS.restartShort(SEVERAL), "interrupt_work", SAYS.restartSays(SEVERAL)])
  const other = refusal(await ask(w, "restart", s.id, { accountId: "acc-other" }))
  assert.equal(other.confirmation.kind, "other_account")
  const e = refusal(await ask(w, "end", s.id))
  assert.deepEqual([e.says, e.confirmation.says], [SAYS.endShort, SAYS.endSays("claude_code", SEVERAL)])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("while what it waits for isn't known, the helpers seen at work are named", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  waitsFor(w, s.id, "helpers", undefined, { helpers: [{ state: "running" }, { state: "running" }, { state: "done" }] })
  assert.equal(refusal(await ask(w, "restart", s.id)).says, refused("session.restart.answer~needs-confirmation").says)
})

test("its own turn over, it takes a clear, its MCP servers and a move, whatever runs on; a turn for a reason nobody knows is its own", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: JSON.stringify([{ name: "github", mark: "✔", rest: "connected", heading: "User MCPs" }]) } })
  const s = await talked(w, await begin(w), "Hello")
  const over = waitsFor(w, s.id, "a_newer_reason")
  const asksFirst = async (): Promise<string> => refusal(await ask(w, "move_provider", s.id, { providerId: "prov-a" })).confirmation.kind
  assert.equal(await asksFirst(), "paid_provider")
  over()
  waitsFor(w, s.id, "watching", [{ kind: "watch", count: 1 }])
  assert.equal(await asksFirst(), "interrupt_work")
  assert.equal(refusal(await ask(w, "move_agent", s.id, { tell: { what: "nothing" } })).confirmation.kind, "interrupt_work")
  assert.ok((await ask(w, "tool_servers", s.id)).ok)
  assert.ok((await ask(w, "clear", s.id)).ok)
})

test("Codex: a clear ends the old session, so it waits for what that set going; a model is taken at once", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await ask(w, "start", undefined as never, { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId as string
  const known = { id, summary: { agent: "codex", state: { kind: "under_way", because: "set_going" }, asks: [], provider: { id: "subscription" }, project: { folder: w.folder }, awaited: { counted: [{ kind: "helper", count: 1 }], alsoRuns: [], ended: 0, endedBadly: 0 } } }
  const get = w.watcher.get.bind(w.watcher)
  w.watcher.get = (x) => (x === id ? (known as never) : get(x))
  assert.deepEqual([refusal(await ask(w, "clear", id)).cause, refusal(await ask(w, "clear", id)).says], ["busy", SAYS.stopFirst])
  assert.equal(w.codex.calls.length, 0)
  assert.deepEqual((await ask(w, "set_caution", id, { caution: "ask" })).ok, { turnUnderway: "follows" })
})

test("a move, or a way of working that takes a restart, stops nothing it wasn't asked about", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  waitsFor(w, s.id, "set_going", SEVERAL)
  const to = { caution: "ask", tell: { what: "nothing" } }
  for (const [what, more, says] of [
    ["set_caution", { caution: "refuse_unasked" }, SAYS.restartSays(SEVERAL)], ["move_agent", to, SAYS.moveSays("codex", SEVERAL)], ["move_provider", { providerId: "prov-a" }, SAYS.providerSays(SEVERAL)],
  ] as const) {
    const r = refusal(await ask(w, what, s.id, more))
    assert.deepEqual([r?.cause, r?.confirmation?.kind, r?.confirmation?.says], ["needs_confirmation", "interrupt_work", says], what)
  }
  assert.equal(terminalOf(w, s.id)!.pid, s.pid, "nothing ends before the yes")
  assert.equal(w.codex.started.length, 0)
  const a = await w.app.yes("session.set_caution", { sessionId: s.id, caution: "refuse_unasked" })
  assert.deepEqual(a.ok, { turnUnderway: "follows" })
  await anew(w, s)
})

test("it set something going between the question and the restart: that isn't stopped by the yes to less", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  await card(w, s.id, (c) => c.awaited !== undefined)
  w.models.switchOn = true
  let on!: () => void
  w.models.before = new Promise<void>((r) => (on = r))
  const going = ask(w, "set_caution", s.id, { caution: "refuse_unasked" })
  await new Promise((r) => setTimeout(r, 500))
  waitsFor(w, s.id, "set_going", SEVERAL)
  on()
  const r = refusal(await going)
  assert.deepEqual([r.cause, r.says, r.retry], ["busy", SAYS.beganToWork, "now"])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

