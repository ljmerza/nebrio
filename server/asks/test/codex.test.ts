/** What Codex's server hands in: shown, answered once, waiting without end, never a yes by itself. */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { AgentReply } from "../src/ports.ts"
import { makeRig } from "./helpers/rig.ts"
import { DEVICES, CodexStandIn, refusal, until } from "./helpers/world.ts"

const SID = "c91d4b77-ferry"

test("a Codex command ask: shown, allowed from the phone, Codex is told allow once; a second answer is already_settled", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 5 })
    const told: AgentReply[] = []
    rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "call-1", at: rig.clock.now(), kind: "run", command: "cargo test", folder: "/w/ferry" }, (r) => told.push(r))
    const changed = await rig.app.waitFor((f) => f.type === "session_changed" && f.session.id === SID && f.session.asks.length === 1)
    const ask = changed.session.asks[0]
    assert.deepEqual(ask.silence, { then: "waits" })
    assert.deepEqual(ask.answers, ["allow_always", "allow_once", "refuse"])
    const a = await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.equal(a.ok.settled.outcome, "allowed_once")
    assert.deepEqual(told, [{ kind: "allow" }])
    const laptop = rig.appOn(DEVICES.laptop)
    const b = refusal(await laptop.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" }))
    assert.equal(b.cause, "already_settled")
    assert.equal(b.settled!.by, "other_device")
    assert.equal(b.settled!.deviceName, "Priya's phone")
    assert.equal(b.says, "Priya's phone was quicker: this one has its answer.")
    assert.equal(told.length, 1, "answered at most once")
  } finally {
    await rig.close()
  }
})

test("VS-1: Codex unanswered for thirty days: it is told nothing, nothing is refused, no turn ends; answered then, it goes on", { timeout: 60_000 }, async () => {
  const rig = await makeRig({ manual: true })
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 5 })
    const told: AgentReply[] = []
    const announced: string[] = []
    rig.server.onAnnounce((a) => void announced.push(a.id))
    rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "call-2", at: rig.clock.now(), kind: "run", command: "rm -rf out/pages" }, (r) => told.push(r))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = structuredClone(rig.sessions.get(SID)!.summary.asks[0]) as any
    for (let day = 0; day < 30; day++) await rig.time!.leap(86_400_000)
    assert.deepEqual(told, [])
    assert.deepEqual(announced, [ask.id], "one sound, when it began to wait")
    assert.deepEqual(rig.sessions.get(SID)!.summary.asks, [ask])
    assert.ok(!rig.sessions.heard.some((n) => n.kind === "turn_ended"))
    assert.equal(rig.sessions.get(SID)!.summary.refusedCalls, 0)
    const app = rig.appOn(DEVICES.pixel)
    const r = await app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.equal(r.ok.settled.outcome, "allowed_once")
    assert.deepEqual(told, [{ kind: "allow" }])
  } finally {
    await rig.close()
  }
})

test("VS-1: after a restart of the server Codex asks the same again: it is the same question, open since the same moment, and sounds no second time", { timeout: 60_000 }, async () => {
  const codex = new CodexStandIn()
  const rig = await makeRig({ manual: true, codex })
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 5 })
    codex.driven.add(SID)
    const call = (callId: string, command: string) => ({ agent: "codex" as const, sessionId: SID, callId, at: rig.clock.now(), kind: "run" as const, command })
    rig.server.desk.agentAsked(call("call-3", "make jam"), () => {})
    rig.server.desk.agentAsked(call("call-4", "make cider"), () => {})
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 2)
    const [jam] = structuredClone(rig.sessions.get(SID)!.summary.asks) as any[]
    await rig.time!.leap(9 * 86_400_000)
    await rig.restart()
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 0, "not before Codex has said that it still waits")
    const announced: string[] = []
    rig.server.onAnnounce((a) => void announced.push(a.id))
    const told: AgentReply[] = []
    rig.server.desk.agentAsked(call("call-3", "make jam"), (r) => told.push(r))
    // The same number, and something else is asked with it: another question.
    rig.server.desk.agentAsked(call("call-4", "make perry"), () => {})
    const [again, other] = rig.sessions.get(SID)!.summary.asks as any[]
    assert.deepEqual(again, jam)
    assert.notEqual(other.openedAt, jam.openedAt)
    await rig.time!.leap(3_600_000)
    assert.deepEqual(announced, [other.id])
    await rig.storage.idle()
    assert.equal(rig.storage.waiting.asks().length, 2, "the one that never came back is forgotten")
    const r = await rig.appOn(DEVICES.pixel).request("ask.answer", { sessionId: SID, askId: jam.id, digest: jam.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.ok(r.ok)
    assert.deepEqual(told, [{ kind: "allow" }])
    await rig.storage.idle()
    assert.equal(rig.storage.waiting.asks().length, 1)
  } finally {
    await rig.close()
  }
})

test("Codex's own window answered it (gone by the agent): settled by the computer; the phone is told already_settled", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 5 })
    const told: AgentReply[] = []
    const h = rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "c", at: rig.clock.now(), kind: "edit", changes: [{ path: "/w/a.rs", diff: "-a\n+b" }] }, (r) => told.push(r))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = rig.sessions.get(SID)!.summary.asks[0] as any
    assert.deepEqual(ask.action, { kind: "edit", path: "/w/a.rs", diff: "-a\n+b" })
    h.gone("agent")
    const ev = await rig.app.waitFor((f) => f.type === "ask_settled")
    assert.deepEqual([ev.settled.outcome, ev.settled.by], ["gone", "computer"])
    const r = refusal(await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" }))
    assert.equal(r.cause, "gone")
    assert.equal(told.length, 0)
    // The turn ended without it.
    const h2 = rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "c2", at: rig.clock.now(), kind: "rights", what: "write outside the folder" }, (r) => told.push(r))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    h2.gone("turn_ended")
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 0)
  } finally {
    await rig.close()
  }
})

test("Codex questions answered by id lists; tool-server asks; a refusal carries the person's words", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 5 })
    const told: AgentReply[] = []
    rig.server.desk.agentAsked(
      { agent: "codex", sessionId: SID, callId: "q", at: rig.clock.now(), kind: "question", questions: [{ id: "colour", question: "Which colour?", options: [{ label: "Green" }, { label: "Red" }] }, { id: "why", question: "Why?", freeWords: true }] },
      (r) => told.push(r),
    )
    rig.server.desk.agentAsked({ agent: "codex", sessionId: SID, callId: "t", at: rig.clock.now(), kind: "tool_server", server: "db", message: "Sign in to the database?" }, (r) => told.push(r))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 2)
    const [q, t] = rig.sessions.get(SID)!.summary.asks as any[]
    await rig.app.request("ask.answer", { sessionId: SID, askId: q.id, digest: q.digest, reply: { kind: "answer", answers: [{ questionId: "colour", chosen: [1] }, { questionId: "why", chosen: [], freeWords: "it rusts less" }] }, via: "app" })
    await rig.app.request("ask.answer", { sessionId: SID, askId: t.id, digest: t.digest, reply: { kind: "refuse", note: "not now" }, via: "app" })
    assert.deepEqual(told, [{ kind: "answers", answers: { colour: ["Red"], why: ["it rusts less"] } }, { kind: "refuse", words: "not now" }])
  } finally {
    await rig.close()
  }
})
