/**
 * For every request: a missing required field, a wrong type and an extra field each do what PROTOCOL.md says (§1.6:
 * the server refuses `invalid` with `field`, and ignores fields it doesn't know). Plus unknown words and variants,
 * size limits, and what can't be answered at all.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, requestDigest, REQUEST_TYPES, type Inbound } from "../src/index.ts"
import { requestSpec } from "../src/messages.ts"
import { loadSample } from "../src/testing/index.ts"

type Obj = Record<string, unknown>
const clone = (v: unknown) => JSON.parse(JSON.stringify(v)) as Obj
const read = (v: unknown): Inbound => readAppFrame(JSON.stringify(v))

function expectRefused(r: Inbound, cause: string, field?: string) {
  assert.equal(r.kind, "refused", JSON.stringify(r))
  if (r.kind !== "refused") return
  assert.equal(r.refusal.cause, cause, JSON.stringify(r))
  if (field !== undefined) assert.equal(r.refusal.field, field, JSON.stringify(r))
  return r
}

/** A value of another JSON type than `v`. */
function wrongType(v: unknown): unknown {
  if (typeof v === "string") return 12345
  if (typeof v === "number" || typeof v === "boolean") return "x"
  if (Array.isArray(v)) return { not: "a list" }
  if (v === null) return 5
  return ["not", "an object"]
}

for (const type of REQUEST_TYPES) {
  describe(`request ${type}`, () => {
    const base = loadSample(`${type}.request`).value as Obj
    const spec = requestSpec(type)!
    const required = Object.keys(spec.fields)
    const optional = Object.keys(spec.optional)

    test("its sample reads, and its required fields are all in it", () => {
      const r = read(base)
      assert.equal(r.kind, "request")
      for (const k of required) assert.ok(k in base, `sample lacks ${k}`)
    })

    for (const k of required) {
      test(`missing ${k} → invalid, field ${k}`, () => {
        const v = clone(base)
        delete v[k]
        expectRefused(read(v), "invalid", k)
      })
      test(`${k} of the wrong type → invalid, field ${k}…`, () => {
        const v = clone(base)
        v[k] = wrongType(v[k])
        const r = expectRefused(read(v), "invalid")
        assert.ok(r?.refusal.field === k || r?.refusal.field?.startsWith(`${k}.`), `field ${r?.refusal.field}`)
      })
    }

    for (const k of optional) {
      if (!(k in base)) continue
      test(`without optional ${k} → still reads`, () => {
        const v = clone(base)
        delete v[k]
        assert.equal(read(v).kind, "request")
      })
    }

    test("an extra field → read; the field is ignored and noted", () => {
      const v = { ...clone(base), fromTheFuture: { anything: [1, 2, 3] } }
      const r = read(v)
      assert.equal(r.kind, "request")
      if (r.kind !== "request") return
      assert.deepEqual(r.notes.extras, ["$.fromTheFuture"])
      assert.ok(!("fromTheFuture" in r.request))
    })

    test("missing requestId → dropped (nothing to answer it with)", () => {
      const v = clone(base)
      delete v.requestId
      assert.deepEqual(read(v), { kind: "dropped", why: "no_request_id" })
    })

    test("confirmed of the wrong type → invalid, field confirmed", () => {
      expectRefused(read({ ...clone(base), confirmed: "yes" }), "invalid", "confirmed")
    })
  })
}

describe("words and variants a request may not carry", () => {
  const sample = (name: string) => clone(loadSample(name).value)

  test("an unknown word in a required field → invalid", () => {
    expectRefused(read({ ...sample("settings.change.request"), setting: "warp_drive" }), "invalid", "setting")
    expectRefused(read({ ...sample("ask.answer.request"), via: "telepathy" }), "invalid", "via")
  })

  test("an unknown word in an optional field → that field is ignored (PROTOCOL.md §1.6)", () => {
    const r = read({ ...sample("session.pick_up.request"), caution: "yolo" })
    assert.equal(r.kind, "request")
    if (r.kind !== "request") return
    assert.equal("caution" in r.request, false)
    assert.deepEqual(r.notes.ignored, ["$.caution"])
  })

  test("an unknown word deeper inside an optional field → invalid (a sealed start never becomes unsealed)", () => {
    const v = sample("session.start.request~sealed")
    ;(v.sealed as Obj).network = "the_whole_internet"
    expectRefused(read(v), "invalid", "sealed.network")
  })

  test("an unknown variant → invalid", () => {
    const v = sample("ask.answer.request")
    v.reply = { kind: "allow_forever" }
    expectRefused(read(v), "invalid", "reply.kind")
    const m = sample("message.send.request")
    m.later = { kind: "never" }
    expectRefused(read(m), "invalid", "later.kind")
    const a = sample("message.send.request")
    a.attachments = [{ kind: "telepathy" }]
    expectRefused(read(a), "invalid", "attachments[0].kind")
  })

  test("a variant named like an Object.prototype member → invalid", () => {
    for (const kind of ["__proto__", "constructor", "hasOwnProperty", "toString", "valueOf"]) {
      const v = sample("ask.answer.request")
      v.reply = { kind }
      expectRefused(read(v), "invalid", "reply.kind")
    }
  })

  test("fields named like Object.prototype members are extras like any other, and never fields", () => {
    const v = { ...sample("session.stop.request"), constructor: "x", toString: 1, hasOwnProperty: null }
    const r = read(v)
    assert.equal(r.kind, "request")
    if (r.kind !== "request") return
    assert.deepEqual(r.notes.extras.sort(), ["$.constructor", "$.hasOwnProperty", "$.toString"])
    assert.equal(Object.prototype.hasOwnProperty.call(r.request, "constructor"), false)
  })
})

describe("size limits (PROTOCOL.md §1.7)", () => {
  const sample = (name: string) => clone(loadSample(name).value)

  test("a message over 100,000 characters → too_large with limit and size", () => {
    const r = expectRefused(read({ ...sample("message.send.request"), text: "a".repeat(100_001) }), "too_large")
    assert.equal(r?.refusal.limit, 100_000)
    assert.equal(r?.refusal.limitUnit, "characters")
    assert.equal(r?.refusal.size, 100_001)
  })

  test("a message of exactly 100,000 characters reads", () => {
    assert.equal(read({ ...sample("message.send.request"), text: "é".repeat(100_000) }).kind, "request")
  })

  test("thirteen attachments → too_large in files", () => {
    const v = sample("message.send.request")
    const one = { kind: "upload", uploadId: "u", name: "a.png", size: 1, picture: true }
    v.attachments = Array.from({ length: 13 }, () => one)
    const r = expectRefused(read(v), "too_large")
    assert.equal(r?.refusal.limit, 12)
    assert.equal(r?.refusal.limitUnit, "files")
    assert.equal(r?.refusal.size, 13)
  })

  test("a first message over the limit → too_large", () => {
    const v = sample("session.start.request")
    v.firstMessage = { messageId: "m", text: "x".repeat(100_001), attachments: [] }
    expectRefused(read(v), "too_large")
  })

  test("a side question over 4,000, a name over 72, a changed message over 100,000 → too_large", () => {
    expectRefused(read({ ...sample("session.side_question.request"), text: "q".repeat(4001) }), "too_large")
    expectRefused(read({ ...sample("session.rename.request"), name: "n".repeat(73) }), "too_large")
    expectRefused(read({ ...sample("queue.change.request"), text: "t".repeat(100_001) }), "too_large")
  })

  test("a provider's name over 36 → invalid with field name (PROTOCOL.md §6.8)", () => {
    expectRefused(read({ ...sample("provider.save.request"), name: "p".repeat(37) }), "invalid", "name")
  })

  test("an empty name, a short query, a bad digest → invalid", () => {
    expectRefused(read({ ...sample("session.rename.request"), name: "" }), "invalid", "name")
    expectRefused(read({ ...sample("search.history.request"), query: "ab" }), "invalid", "query")
    expectRefused(read({ ...sample("ask.answer.request"), digest: "abc" }), "invalid", "digest")
  })
})

describe("frames that can't be answered, and types this server doesn't know", () => {
  test("an unknown type with a requestId → server_too_old, update server, to the app's own type", () => {
    const r = read({ type: "session.teleport", requestId: "r-1", sessionId: "s" })
    const refused = expectRefused(r, "server_too_old")
    assert.equal(refused?.refusal.update, "server")
    assert.equal(r.kind === "refused" && r.to, "session.teleport")
  })

  test("an event's name sent as a request → server_too_old", () => {
    expectRefused(read({ type: "snapshot", requestId: "r-1" }), "server_too_old")
  })

  test("no type, a type that isn't a plain name, a requestId over 64 → dropped", () => {
    assert.deepEqual(read({ requestId: "r" }), { kind: "dropped", why: "no_type" })
    assert.deepEqual(read({ type: 7, requestId: "r" }), { kind: "dropped", why: "no_type" })
    assert.deepEqual(read({ type: "Session Stop\n", requestId: "r" }), { kind: "dropped", why: "no_type" })
    assert.deepEqual(read({ type: "session.stop", requestId: "r".repeat(65), sessionId: "s" }), { kind: "dropped", why: "no_request_id" })
    assert.deepEqual(read({ type: "session.stop", requestId: 5, sessionId: "s" }), { kind: "dropped", why: "no_request_id" })
    assert.deepEqual(read([1, 2]), { kind: "dropped", why: "not_an_object" })
  })

  test("hello: protocol other than 1 → version_mismatch; a newer platform is kept", () => {
    const hello = clone(loadSample("hello").value)
    assert.deepEqual(read({ ...hello, protocol: 2 }), { kind: "version_mismatch" })
    assert.deepEqual(read({ ...hello, protocol: "1" }), { kind: "version_mismatch" })
    const r = read({ ...hello, app: { version: "9", versionCode: 9, platform: "watch" } })
    assert.equal(r.kind, "hello")
    assert.deepEqual(r.kind === "hello" && r.notes.unknownWords, ["$.app.platform=watch"])
    assert.equal(read({ type: "hello", protocol: 1 }).kind, "dropped")
  })

  test("tick from an app reads; a bad tick is dropped", () => {
    assert.equal(read({ type: "tick", at: 5 }).kind, "tick")
    assert.equal(read({ type: "tick", at: -5 }).kind, "dropped")
  })
})

describe("the digest of a request's fields", () => {
  test("the same fields under a new requestId and with confirmed → the same digest", () => {
    const a = readAppFrame(JSON.stringify({ type: "session.rename", requestId: "r1", sessionId: "s", name: "n" }))
    const b = readAppFrame(JSON.stringify({ name: "n", sessionId: "s", requestId: "r2", type: "session.rename", confirmed: ["c1"], extra: 1 }))
    assert.ok(a.kind === "request" && b.kind === "request")
    if (a.kind !== "request" || b.kind !== "request") return
    assert.equal(a.digest, b.digest)
    assert.equal(a.digest, requestDigest(a.request))
  })
  test("a different field → a different digest", () => {
    const a = readAppFrame(JSON.stringify({ type: "session.rename", requestId: "r1", sessionId: "s", name: "n" }))
    const b = readAppFrame(JSON.stringify({ type: "session.rename", requestId: "r1", sessionId: "s", name: "m" }))
    assert.ok(a.kind === "request" && b.kind === "request" && a.digest !== b.digest)
  })
})
