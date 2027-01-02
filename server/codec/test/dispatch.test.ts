/**
 * Handing out: unknown types, bad fields, a handler that throws and a handler that never answers all end as
 * PROTOCOL.md says; nothing private in any refusal; every request type in PROTOCOL.md has a place in the table.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import {
  createDispatcher, defineHandlers, emptyHandlers, writeReply, readByName, ok, refuse, REQUEST_TYPES, REQUEST_CAUSES, messageInfo, messageNames,
  type DispatchProblem, type HandlerTable, type Handled,
} from "../src/index.ts"
import { requestList } from "../../../contract/ts/frames.ts"
import { loadSample } from "../src/testing/index.ts"
import { fakeTimer, settle } from "./helpers.ts"

interface Ctx { deviceId: string }
const ctx: Ctx = { deviceId: "dv-pear" }
const stopFrame = loadSample("session.stop.request").text

function setup(table: Partial<HandlerTable<Ctx>>) {
  const clock = fakeTimer()
  const problems: DispatchProblem[] = []
  const d = createDispatcher<Ctx>({ ...emptyHandlers<Ctx>(), ...table }, { timer: clock.timer, onProblem: (p) => problems.push(p) })
  return { d, clock, problems }
}

function answerOf(h: Handled) {
  assert.equal(h.kind, "answer", JSON.stringify(h))
  if (h.kind !== "answer") throw new Error("not an answer")
  return h
}

describe("every request type in PROTOCOL.md has a place in the table", () => {
  test("REQUEST_TYPES equals the requests PROTOCOL.md describes", () => {
    const protocol = contractDocument("PROTOCOL.md")
    // Every message has a heading of its own; what isn't a request is an event, a record of the command, or a frame of a channel.
    const others = new Set(messageNames().filter((n) => messageInfo(n)?.sender !== "app" || !n.endsWith(".request") || n.startsWith("http.")))
    const described = [...protocol.matchAll(/^#### `([a-z_.]+)`$/gm)].map((m) => m[1]).filter((n) => !others.has(n))
    assert.deepEqual(described.filter((n, i) => described.indexOf(n) !== i), [], "none is described twice")
    assert.deepEqual([...REQUEST_TYPES].sort(), described.sort())
  })
  test("…and the contract's readers", () => {
    assert.deepEqual([...REQUEST_TYPES].sort(), requestList.map(([n]) => n).sort())
    assert.deepEqual(Object.keys(REQUEST_CAUSES).sort(), [...REQUEST_TYPES].sort())
  })
  test("an empty table has a place for every type, and answers each server_too_old", async () => {
    const t = emptyHandlers<Ctx>()
    assert.deepEqual(Object.keys(t).sort(), [...REQUEST_TYPES].sort())
    const { d } = setup({})
    for (const type of REQUEST_TYPES) {
      const h = answerOf(await d.handle(loadSample(`${type}.request`).text, ctx))
      assert.equal(h.reply.refused?.cause, "server_too_old", type)
      assert.equal(h.reply.refused?.update, "server")
    }
  })
})

describe("handing out", () => {
  test("a handler gets its own request, typed, and the context; its answer is written", async () => {
    let seen: unknown
    const { d } = setup({
      "session.stop": (req, c) => {
        seen = { sessionId: req.sessionId, device: c.deviceId }
        return ok({ done: true, already: false })
      },
    })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.deepEqual(seen, { sessionId: "6b1f0e2a-choirbook", device: "dv-pear" })
    assert.deepEqual(h.reply, { ok: { done: true, already: false } })
    assert.equal(h.to, "session.stop")
    assert.match(h.digest ?? "", /^[0-9a-f]{64}$/)
    const text = writeReply(h, 41, false)
    assert.deepEqual(JSON.parse(text), { type: "answer", requestId: "r-tg-7c1e", to: "session.stop", seq: 41, repeat: false, ok: { done: true, already: false } })
    assert.ok(readByName("session.stop.answer", text).ok)
  })

  test("an async handler's refusal with a listed cause is answered as given", async () => {
    const { d } = setup({
      "session.stop": async () => refuse("not_controllable", "This session is only watched.", "no", { howAtTerminal: "Press Esc in its terminal." }),
    })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "not_controllable")
    assert.equal(h.reply.refused?.howAtTerminal, "Press Esc in its terminal.")
    assert.ok(readByName("session.stop.answer", writeReply(h, 1, true)).ok)
  })

  test("an unknown type → server_too_old; the handler table isn't consulted", async () => {
    const { d } = setup({})
    const h = answerOf(await d.handle('{"type":"session.teleport","requestId":"r-9","sessionId":"s"}', ctx))
    assert.equal(h.to, "session.teleport")
    assert.equal(h.reply.refused?.cause, "server_too_old")
    const text = writeReply(h, 7, false)
    assert.equal(JSON.parse(text).to, "session.teleport")
  })

  test("bad fields → invalid with field, and the handler never runs", async () => {
    let calls = 0
    const { d } = setup({ "session.stop": () => { calls++; return ok({ done: true, already: false }) } })
    const h = answerOf(await d.handle('{"type":"session.stop","requestId":"r-1","sessionId":42}', ctx))
    assert.equal(h.reply.refused?.cause, "invalid")
    assert.equal(h.reply.refused?.field, "sessionId")
    assert.equal(calls, 0)
    assert.ok(readByName("session.stop.answer", writeReply(h, 1, false)).ok)
  })

  test("hello, tick, version mismatch and dropped frames come back to the caller", async () => {
    const { d } = setup({})
    assert.equal((await d.handle(loadSample("hello").text, ctx)).kind, "hello")
    assert.equal((await d.handle('{"type":"hello","protocol":2,"app":{}}', ctx)).kind, "version_mismatch")
    assert.equal((await d.handle('{"type":"tick","at":1}', ctx)).kind, "tick")
    assert.deepEqual(await d.handle("not json", ctx), { kind: "dropped", why: "not_json" })
  })
})

describe("handlers that go wrong", () => {
  const secret = "/home/owner/.ssh/id_ed25519 could not be read: EACCES token=abc123"

  test("a handler that throws → server_broke, retry now; the error goes to onProblem, never to the app", async () => {
    const { d, problems } = setup({ "session.stop": () => { throw new Error(secret) } })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.equal(h.reply.refused?.retry, "now")
    assert.ok(!writeReply(h, 1, false).includes("EACCES"))
    assert.equal(problems[0].kind, "threw")
    assert.ok(problems[0].kind === "threw" && (problems[0].error as Error).message === secret)
  })

  test("a handler that rejects → server_broke", async () => {
    const { d } = setup({ "session.stop": async () => { throw new Error(secret) } })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.ok(!JSON.stringify(h).includes("EACCES"))
  })

  test("a handler that never answers → server_broke at its deadline; a late answer is thrown away", async () => {
    let answerLate: (v: unknown) => void = () => {}
    const { d, clock, problems } = setup({ "session.stop": () => new Promise((r) => { answerLate = r as never }) })
    const pending = d.handle(stopFrame, ctx)
    await settle()
    assert.equal(clock.timers.length, 1)
    assert.equal(clock.timers[0].ms, 9_000)
    clock.fireAll()
    const h = answerOf(await pending)
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.equal(h.reply.refused?.retry, "now")
    assert.deepEqual(problems, [{ kind: "no_answer", type: "session.stop", afterMs: 9_000 }])
    answerLate(ok({ done: true, already: false }))
    await settle()
    assert.deepEqual(problems[1], { kind: "late_answer", type: "session.stop" })
  })

  test("a handler that answers in time cancels its deadline", async () => {
    const { d, clock } = setup({ "session.stop": async () => ok({ done: true, already: false }) })
    answerOf(await d.handle(stopFrame, ctx))
    assert.equal(clock.timers[0].cancelled, true)
  })

  test("the slow requests get 38 s (the app waits 40 s for them)", async () => {
    const { d, clock } = setup({ "health.read": () => new Promise(() => {}) })
    const pending = d.handle(loadSample("health.read.request").text, ctx)
    await settle()
    assert.equal(clock.timers[0].ms, 38_000)
    clock.fireAll()
    await pending
  })

  test("a refusal with a cause not listed for the request → server_broke, reported", async () => {
    const { d, problems } = setup({ "session.stop": (() => refuse("stale", "secret words")) as never })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.deepEqual(problems, [{ kind: "cause_not_listed", type: "session.stop", cause: "stale" }])
  })

  test("a result of the wrong shape → server_broke, reported with the place", async () => {
    const { d, problems } = setup({ "session.stop": (() => ok({ done: "yes", already: false })) as never })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.deepEqual(problems, [{ kind: "bad_reply", type: "session.stop", path: "$.ok.done", reason: "expected true" }])
  })

  test("a result carrying a private field → server_broke, the field never sent", async () => {
    const { d, problems } = setup({
      "provider.credit": (() => ok({ readAt: 1, key: "sk-or-v1-SECRET" })) as never,
    })
    const h = answerOf(await d.handle(loadSample("provider.credit.request").text, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
    assert.ok(!JSON.stringify(h).includes("SECRET"))
    assert.equal(problems[0].kind === "bad_reply" && problems[0].path, "$.ok.key")
  })

  test("not a reply at all, or both halves → server_broke", async () => {
    for (const bad of [undefined, null, 5, {}, { ok: { done: true, already: false }, refused: { cause: "gone", says: "x", retry: "no" } }]) {
      const { d } = setup({ "session.stop": (() => bad) as never })
      const h = answerOf(await d.handle(stopFrame, ctx))
      assert.equal(h.reply.refused?.cause, "server_broke", JSON.stringify(bad))
    }
  })

  test("a broken onProblem or timer doesn't break answering", async () => {
    const d = createDispatcher<Ctx>(defineHandlers<Ctx>({ ...emptyHandlers<Ctx>(), "session.stop": () => { throw new Error("x") } }), {
      timer: { after: () => { throw new Error("no timers today") } },
      onProblem: () => { throw new Error("log is full") },
    })
    const h = answerOf(await d.handle(stopFrame, ctx))
    assert.equal(h.reply.refused?.cause, "server_broke")
  })

  test("run() on its own: a request already read", async () => {
    const { d } = setup({ "session.rename": (req) => ok({ taken: req.name.length > 3 ? "later" : "now" }) })
    const r = d.read(loadSample("session.rename.request").text)
    assert.equal(r.kind, "request")
    if (r.kind === "request") assert.deepEqual(await d.run(r.request, ctx), { ok: { taken: "later" } })
  })
})
