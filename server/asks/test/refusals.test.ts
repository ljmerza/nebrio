/**
 * What is refused, and in which words, when an agent, its terminal or another device was first: each refusal of this part that no other test
 * forces. Nothing is said to have been done that wasn't, and nothing is done twice.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { STOP_SETTLE_MS } from "../src/numbers.ts"
import type { AgentReply } from "../src/ports.ts"
import { hook, type Event } from "./helpers/hook-events.ts"
import { makeRig, type Rig, type RigOptions } from "./helpers/rig.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, CodexStandIn, refusal, sleep, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const T = "t-orchard"
const LIMITS = { timeout: 60_000 }

async function world(run: (w: { rig: Rig; typist: FakeTypist; codex: CodexStandIn }) => Promise<void>, o: RigOptions = {}): Promise<void> {
  const typist = new FakeTypist()
  const codex = new CodexStandIn()
  const rig = await makeRig({ typist: (stillShows) => ((typist.stillShows = stillShows), typist), codex, ...o })
  rig.sessions.add(SID, { terminalId: T })
  try {
    await run({ rig, typist, codex })
  } finally {
    await rig.close()
  }
}
const asks = (rig: Rig): any[] => rig.sessions.get(SID)!.summary.asks
let n = 0
const send = (rig: Rig, more: object = {}) => rig.app.request("message.send", { sessionId: SID, messageId: `m-${n++}`, text: "Then the pears.", attachments: [], ...more })
const stop = (rig: Rig) => rig.app.request("session.stop", { sessionId: SID })
const answer = (rig: Rig, ask: any, reply: object, app = rig.app) => app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply, via: "app" })
async function open(rig: Rig, tool = "Bash", more: Event = {}) {
  const before = asks(rig).map((a) => a.id)
  const call = rig.claude.call(hook("PermissionRequest", SID, tool, more))
  await until(() => asks(rig).length > before.length)
  return { call, ask: asks(rig).find((a) => !before.includes(a.id)) }
}

test("a message the agent, its terminal or Codex doesn't take: why, and whether it may go later; its words aren't kept in secret", LIMITS, () => world(async ({ rig, typist, codex }) => {
  const why = async () => {
    const r = refusal(await send(rig))
    return [r.cause, r.says, r.retry]
  }
  typist.next = [{ outcome: "not_done", why: "invalid" }, { outcome: "not_done", why: "busy" }, { outcome: "not_done", why: "not_controllable" }]
  assert.deepEqual(await why(), ["invalid", "There is nothing to send.", "no"])
  assert.deepEqual(await why(), ["busy", "The terminal is busy or shows another session now; nothing was typed.", "later"])
  assert.deepEqual(await why(), ["not_controllable", "The terminal's screen can't be read well enough to type.", "no"])
  codex.driven.add(SID)
  codex.sendOutcome = { outcome: "not_done", why: "overloaded" }
  assert.deepEqual(await why(), ["busy", "Codex said no to this message, so it wasn't sent. If a turn is running, wait for its end and send it again.", "later"])
  assert.deepEqual(rig.sessions.get(SID)!.summary.queue, [])
  // What became of it couldn't be seen: it counts as sent, and never goes twice.
  codex.sendOutcome = { outcome: "not_known", why: "closed" }
  assert.ok((await send(rig)).ok)
}))

test("a kept message the agent turns away later comes back with its words", LIMITS, () => world(async ({ rig, typist }) => {
  const { call, ask } = await open(rig)
  assert.equal((await send(rig, { messageId: "m-kept" })).ok.delivered, "kept")
  typist.next = [{ outcome: "not_done", why: "invalid" }]
  await answer(rig, ask, { kind: "refuse" })
  await call.answer
  const back = await rig.app.waitFor((f) => f.type === "message_returned")
  assert.deepEqual([back.messageId, back.why, back.text], ["m-kept", "refused_by_agent", "Then the pears."])
}))

test("a stop: nothing to stop is already done; a terminal that has gone, can't be read, or still shows a menu after three seconds says so", LIMITS, () => world(async ({ rig, typist }) => {
  const stale = { outcome: "not_done", why: "stale" } as const
  typist.next = [stale]
  assert.deepEqual((await stop(rig)).ok, { done: true, already: true })
  rig.sessions.setState(SID, { kind: "under_way", because: "main" })
  typist.next = [{ outcome: "not_done", why: "gone" }, { outcome: "not_done", why: "not_controllable" }]
  assert.equal(refusal(await stop(rig)).cause, "gone")
  assert.ok(refusal(await stop(rig)).howAtTerminal)
  // It looks again until the box is back, and no longer than it says.
  typist.next = [stale, stale]
  const waits = stop(rig)
  await rig.time!.advance(1_000)
  assert.deepEqual((await waits).ok, { done: true, already: false })
  assert.equal(typist.stopped.length, 1)
  typist.next = Array.from({ length: 100 }, () => stale)
  rig.sessions.set(SID, (_k, s) => (s.menu = { kind: "unreadable", showingId: "unreadable-1" }))
  const never = stop(rig)
  await rig.time!.advance(STOP_SETTLE_MS + 500)
  assert.equal(refusal(await never).cause, "not_controllable")
  assert.equal(typist.stopped.length, 1)
}, { manual: true }))

test("a stop where there is no terminal, as for one that stood in a helper's place and has ended, sends nobody to one", LIMITS, () => world(async ({ rig }) => {
  const { howToStop: _h, ...like } = structuredClone((loadSample("session_changed~in-place-given").value as any).session)
  assert.deepEqual([like.canStop, like.place], [false, "server"])
  rig.sessions.add(like.id, { place: like.place, control: like.control })
  const r = refusal(await rig.app.request("session.stop", { sessionId: like.id }))
  assert.deepEqual([r.cause, r.howAtTerminal], ["not_controllable", undefined])
}))

test("a stop with a question open refuses that first, by the device that stopped it, and leaves the helpers' alone; Codex that can't be stopped says so", LIMITS, () => world(async ({ rig, typist, codex }) => {
  rig.sessions.setState(SID, { kind: "under_way", because: "main" })
  const main = await open(rig)
  const helper = await open(rig, "Edit", { agent_id: "h1" })
  assert.ok((await stop(rig)).ok)
  assert.equal((await main.call.answer).json.hookSpecificOutput.decision.behavior, "deny")
  assert.deepEqual(asks(rig).map((a) => a.id), [helper.ask.id])
  assert.equal(typist.stopped.length, 1)
  codex.driven.add(SID)
  codex.stop = async () => ({ outcome: "not_done", why: "no turn" })
  assert.equal(refusal(await stop(rig)).cause, "not_controllable")
}))

test("an answer for a session that went elsewhere says where; one for a question another device settled, or that went without an answer, says so", LIMITS, () => world(async ({ rig, codex }) => {
  rig.sessions.moves.set("old", { to: SID, how: "moved_agent", old: "gone", at: 1 })
  const r = refusal(await rig.app.request("ask.answer", { sessionId: "old", askId: "ask-pear", digest: "a".repeat(64), reply: { kind: "refuse" }, via: "app" }))
  assert.deepEqual([r.cause, r.says], ["moved", "Claude Code has taken this over. Continue in its session."])
  const { ask } = await open(rig)
  assert.ok((await answer(rig, ask, { kind: "refuse" })).ok)
  const other = refusal(await answer(rig, ask, { kind: "allow_once" }, rig.appOn(DEVICES.pixel2)))
  assert.deepEqual([other.cause, other.says], ["already_settled", "Priya's phone was quicker: this one has its answer."])
  codex.driven.add(SID)
  const handle = rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "c1", at: Date.now(), kind: "run", command: "make" }, () => {})
  const quiet = asks(rig)[0]
  handle.gone("turn_ended")
  assert.equal(refusal(await answer(rig, quiet, { kind: "allow_once" })).cause, "gone")
}))

test("an ask that vanishes while the thumb is down: nothing is allowed, whoever took it away: the terminal, or the session's end", LIMITS, () => world(async ({ rig }) => {
  const takes: [string, (call: { cut(): void }) => unknown][] = [
    ["Esc at the terminal, or the agent died with its connections", (call) => (call.cut(), sleep(50))],
    ["the session ended", () => rig.claude.send(hook("SessionEnd", SID))],
  ]
  for (const [why, take] of takes) {
    const { call, ask } = await open(rig)
    await take(call)
    const r = refusal(await answer(rig, ask, { kind: "allow_once" }))
    assert.ok(["already_settled", "gone"].includes(r.cause), why)
    await until(() => asks(rig).length === 0)
    const allowed = rig.app.events("ask_settled").filter((e: any) => e.settled.outcome.startsWith("allowed"))
    assert.deepEqual(allowed, [], why)
  }
}))

test("VS-6: an answer meant for a question that went never lands on the one that is open now", LIMITS, () => world(async ({ rig }) => {
  const first = await open(rig)
  await rig.claude.send(hook("SessionEnd", SID))
  const next = await open(rig, "Edit")
  assert.ok(refusal(await answer(rig, first.ask, { kind: "allow_once" })).cause)
  // Nor by naming the one with what was read of the other.
  assert.equal(refusal(await answer(rig, { ...next.ask, digest: first.ask.digest }, { kind: "allow_once" })).cause, "invalid")
  assert.deepEqual(asks(rig).map((a) => a.id), [next.ask.id])
}))

test("the agent dies, its terminal with it: open asks go, messages that waited stay for whoever picks it up, and a yes finds nothing", LIMITS, () => world(async ({ rig, typist }) => {
  const { call, ask } = await open(rig)
  await send(rig, { messageId: "m-waits" })
  call.cut()
  rig.sessions.set(SID, (k) => {
    delete k.terminalId
    delete k.pid
  })
  await until(() => asks(rig).length === 0)
  assert.ok(refusal(await answer(rig, ask, { kind: "allow_once" })).cause)
  assert.deepEqual(typist.said, [])
  assert.deepEqual(rig.sessions.get(SID)!.summary.queue.map((q) => q.messageId), ["m-waits"])
}))

test("Codex's edits, rights, plans of its own and MCP servers: what is answered goes back in its own words, once, also when it throws", LIMITS, () => world(async ({ rig, codex }) => {
  codex.driven.add(SID)
  const told: AgentReply[] = []
  const ask = (more: object) => {
    rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: `c${n++}`, at: Date.now(), ...more } as never, (r) => {
      told.push(r)
      throw new Error("closed")
    })
    return asks(rig).at(-1)
  }
  const edit = ask({ kind: "edit", changes: [{ path: "/w/a", diff: "-a\n+b" }] })
  assert.equal((await answer(rig, edit, { kind: "allow_once" })).ok.settled.outcome, "allowed_once")
  const rights = ask({ kind: "rights", what: "to write in /w/plums" })
  await answer(rig, rights, { kind: "refuse", note: "stay here" })
  const q = ask({ kind: "question", questions: [{ id: "q1", question: "Which?", options: [{ label: "a" }, { label: "b" }] }] })
  await answer(rig, q, { kind: "decline" })
  assert.deepEqual(told, [{ kind: "allow" }, { kind: "refuse", words: "stay here" }, { kind: "refuse" }])
}))
