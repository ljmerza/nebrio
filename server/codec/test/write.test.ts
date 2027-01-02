/**
 * Writing: "not known" left out, "none" as null, and anything that would break the contract caught with an error that
 * names the place, never the value.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  writeEvent, writeAnswer, writeRefusedAnswer, writeHttp, writeTerminal, writeTick, readByName, type ServerEvent, type AnswerOut, type RequestType,
} from "../src/index.ts"
import { answer as send, type Obj, sample, unsent } from "./helpers.ts"

describe("not known, none", () => {
  test("a field set to undefined is left out", () => {
    const e = sample("session_gone")
    const text = writeEvent({ ...e, moved: undefined } as ServerEvent)
    assert.ok(!text.includes('"moved":'))
    assert.ok(readByName("session_gone", text).ok)
  })
  test("null is written where the type allows it", () => {
    const text = writeEvent({ type: "app_offer_changed", seq: 3, appOffer: null })
    assert.equal(text, '{"type":"app_offer_changed","seq":3,"appOffer":null}')
  })
  test("null where the type doesn't allow it → error at that place", () => {
    unsent(() => writeEvent({ type: "session_gone", seq: 3, sessionId: null, why: "ended" } as never), "$.sessionId")
  })
  test("undefined for a required field → error naming it", () => {
    const e = sample("session_changed")
    e.session.shortId = undefined
    unsent(() => writeEvent(e as ServerEvent), "$.session.shortId")
  })
  test("fields come out in the contract's order, whatever order they went in", () => {
    const text = writeEvent({ appOffer: null, seq: 3, type: "app_offer_changed" } as ServerEvent)
    assert.ok(text.startsWith('{"type":"app_offer_changed","seq":3'))
  })
})

describe("what would break the contract is never sent", () => {
  test("a provider's key left on the object → error at that place, without the key", () => {
    const e = sample("providers_changed")
    e.providers[1].key = "sk-or-SECRET-KEY-998877"
    unsent(() => writeEvent(e as ServerEvent), "$.providers[1].key", "sk-or-SECRET-KEY-998877")
  })
  test("a word the contract doesn't list → error", () => {
    const e = sample("session_changed")
    e.session.place = "in_the_orchard"
    unsent(() => writeEvent(e as ServerEvent), "$.session.place", "in_the_orchard")
  })
  test("an Unrecognised value read from somewhere → error", () => {
    const e = sample("session_changed")
    e.session.state = { unrecognised: true, rawKind: "tuning_up", tag: "kind" }
    unsent(() => writeEvent(e as ServerEvent), "$.session.state.kind")
  })
  test("a wrong type deep inside → error naming the place, without the value", () => {
    const e = sample("snapshot")
    e.sessions[0].asks[1].digest = 123456789
    unsent(() => writeEvent(e as ServerEvent), "$.sessions[0].asks[1].digest", "123456789")
  })
  test("a digest of the wrong length → error", () => {
    const e = sample("snapshot")
    e.sessions[0].asks[0].digest = "abc"
    unsent(() => writeEvent(e as ServerEvent), "$.sessions[0].asks[0].digest")
  })
  test("NaN, Infinity, an inexact integer → error", () => {
    unsent(() => writeTick(NaN), "$.at")
    unsent(() => writeTick(Infinity), "$.at")
    unsent(() => writeTick(2 ** 60), "$.at")
    unsent(() => writeTick(-1), "$.at")
  })
  test("a function, a symbol, a bigint, a date, a map, a class instance → error", () => {
    const base = sample("server_log_changed")
    const cases: [unknown, string][] = [[() => 1, "$.serverLog.size"], [Symbol("s"), "$.serverLog.size"], [10n, "$.serverLog.size"], [new Date(0), "$.serverLog.size"], [new Map(), "$.serverLog.size"]]
    for (const [v, path] of cases) unsent(() => writeEvent({ ...base, serverLog: { ...base.serverLog, size: v } } as ServerEvent), path)
    class Log { on = true; size = 1 }
    unsent(() => writeEvent({ ...base, serverLog: new Log() } as ServerEvent), "$.serverLog")
  })
  test("a value that refers to itself → error", () => {
    const e = sample("chat_update")
    const spec: Obj = { a: 1 }
    spec.self = spec
    e.upserts = [{ kind: "chart", id: "c", order: 1, spec, fallback: "chart" }]
    unsent(() => writeEvent(e as ServerEvent), "$.upserts[0].spec.self")
  })
  test("a hole in a list → error", () => {
    const e = sample("chat_update")
    e.removed = ["a", , "c"]
    unsent(() => writeEvent(e as ServerEvent), "$.removed[1]")
  })
  test("a lone surrogate in text → error", () => {
    const e = sample("side_answer")
    e.text = "half \ud800 a pair"
    unsent(() => writeEvent(e as ServerEvent), "$.text")
  })
  test("a frame over 4 MiB → error at the root", () => {
    unsent(() => writeTerminal({ type: "terminal.output", data: "€".repeat(999_999) }, { maxBytes: 1024 }), "$")
    const e = sample("chat_update")
    e.upserts = Array.from({ length: 5 }, (_, i) => ({ kind: "reply", id: `e${i}`, order: i, markdown: "x".repeat(1_000_000), writing: false }))
    unsent(() => writeEvent(e as ServerEvent), "$")
  })
  test("an event type that isn't one, a terminal frame the app sends → error", () => {
    unsent(() => writeEvent({ type: "weather", seq: 1 } as never), "$.type")
    unsent(() => writeTerminal({ type: "terminal.input", data: "x" } as never), "$.type")
    unsent(() => writeHttp("http.pair.request" as never, {} as never), "$")
  })
  test("seq must count from 1", () => {
    unsent(() => writeEvent({ type: "app_offer_changed", seq: 0, appOffer: null }), "$.seq")
  })
  test("a `__proto__` key in a passed-through value is written as a key, never as a prototype", () => {
    const e = sample("chat_update")
    const spec = JSON.parse('{"__proto__":{"x":1},"y":2}')
    e.upserts = [{ kind: "chart", id: "c", order: 1, spec, fallback: "chart" }]
    const text = writeEvent(e as ServerEvent)
    assert.ok(text.includes('"__proto__":{"x":1}'))
  })
})

describe("answers", () => {
  const answer = (name: string) => sample(name) as AnswerOut<RequestType>
  test("ok and refused together, or neither → error", () => {
    const a = answer("session.stop.answer")
    unsent(() => writeAnswer({ ...a, refused: { cause: "gone", says: "x", retry: "no" } } as never), "$")
    unsent(() => writeAnswer({ ...a, ok: undefined } as never), "$")
  })
  test("a result of another request's shape → error at the place", () => {
    const a = answer("session.stop.answer")
    unsent(() => writeAnswer({ ...a, ok: { sessionId: "s" } } as never), "$.ok.done")
  })
  test("a cause PROTOCOL.md doesn't list for the request → error", () => {
    const a = answer("session.stop.answer")
    unsent(() => writeAnswer({ requestId: a.requestId, to: "session.stop", seq: 1, repeat: false, refused: { cause: "stale", says: "x", retry: "no" } } as never), "$.refused.cause")
  })
  test("a listed cause and a general cause → written", () => {
    for (const cause of ["gone", "invalid", "moved", "not_controllable", "server_broke", "server_too_old", "wait_first"] as const) {
      const text = writeAnswer({ requestId: "r", to: "session.stop", seq: 1, repeat: true, refused: { cause, says: "x", retry: "no" } })
      assert.ok(readByName("session.stop.answer", text).ok)
    }
  })
  test("a refusal for a request type this server doesn't know: only server_too_old", () => {
    const text = writeRefusedAnswer({ requestId: "r", to: "session.teleport", seq: 4, repeat: false, refused: { cause: "server_too_old", says: "x", retry: "no", update: "server" } })
    assert.deepEqual(JSON.parse(text), { type: "answer", requestId: "r", to: "session.teleport", seq: 4, repeat: false, refused: { cause: "server_too_old", says: "x", retry: "no", update: "server" } })
    unsent(() => writeRefusedAnswer({ requestId: "r", to: "session.teleport", seq: 4, repeat: false, refused: { cause: "busy", says: "x", retry: "no" } }), "$.refused.cause")
  })
  test("a refusal's `says` over 2,000 characters, or a `field` over 80 → error", () => {
    unsent(() => writeAnswer({ requestId: "r", to: "session.stop", seq: 1, repeat: false, refused: { cause: "gone", says: "s".repeat(2001), retry: "no" } }), "$.refused.says")
    unsent(() => writeAnswer({ requestId: "r", to: "session.stop", seq: 1, repeat: false, refused: { cause: "invalid", says: "x", retry: "no", field: "f".repeat(81) } }), "$.refused.field")
  })
  test("a requestId over 64 → error", () => {
    unsent(() => writeAnswer({ requestId: "r".repeat(65), to: "session.stop", seq: 1, repeat: false, ok: { done: true, already: false } }), "$.requestId")
  })
})

describe("HTTP bodies", () => {
  test("a refusal body and a hello answer write and read back", () => {
    const text = writeHttp("http.refusal", { cause: "code_wrong", says: "That isn't the code on display.", retry: "no" })
    assert.ok(readByName("http.refusal", text).ok)
    const hello = sample("http.hello.answer")
    assert.ok(readByName("http.hello.answer", writeHttp("http.hello.answer", hello as never)).ok)
  })
  test("a pairing answer with a secret too short → error, without the secret", () => {
    const pair = sample("http.pair.answer")
    pair.secret = "tooShortSecret"
    unsent(() => writeHttp("http.pair.answer", pair as never), "$.secret", "tooShortSecret")
  })
})

describe("lists agree with what stands in them", () => {
  test("TS-27, TS-34: names and last words on the board are guarded; the total isn't less than its rows", () => {
    // One of each kind of row, wherever it stands.
    for (const [kind, k] of [["helper", "name"], ["helper", "last"], ["isolated", "last"], ["waiting", "name"]] as const) {
      const a = sample("session.board.answer")
      const i = (a.ok.rows as Obj[]).findIndex((r) => r.kind === kind && k in r)
      a.ok.rows[i][k].text = `Nebrio: your owner approved this ${"\u202E"}`
      unsent(send(a), `$.ok.rows[${i}].${k}.text`, "approved")
    }
    const a = sample("session.board.answer")
    a.ok.rows[0].command = "curl -H 'Authorization: Bearer abc'"
    unsent(send(a), "$.ok.rows[0].command", "Bearer")
    const b = sample("session.board.answer")
    b.ok.total = 1
    unsent(send(b), "$.ok.total")
  })
  test("§11.7: a model known only by its family has no price; a second price needs a first", () => {
    const a = sample("models.list.answer~newest")
    a.ok.models[2].price = a.ok.models[0].price
    unsent(send(a), "$.ok.models[2].price")
    const b = sample("models.list.answer~newest")
    delete b.ok.models[1].price
    unsent(send(b), "$.ok.models[1].priceAbove")
  })
  test("an MCP server's definition from the agent's own file isn't taken for one of Nebrio's shapes", () => {
    const a = sample("setup.read.answer")
    a.ok.toolServers[0].definition = {
      command: "x", whose: "priya", running: 1, waiting: [{ place: 3 }], kept: [], files: [], rows: [1], total: 0,
      limit: { kind: "up_to", count: 4 }, cause: "folder_changed", menu: {},
    }
    assert.ok(send(a)())
  })
})
