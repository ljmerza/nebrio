/**
 * Hostile input: huge, deep, not JSON, not UTF-8, repeated keys, `__proto__` and `constructor` as keys, numbers out of
 * range, lone surrogates. Nothing throws past the reader, and nothing takes long.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, readTerminalFrame, readPairBody, parseUntrusted, type Inbound } from "../src/index.ts"
import { loadSample, workedMs } from "../src/testing/index.ts"

/** Reads with every reader, timing it; none may throw or take long. */
function readAll(input: string | Uint8Array, budgetMs = 300): Inbound {
  const t0 = workedMs()
  let r: Inbound | undefined
  assert.doesNotThrow(() => {
    r = readAppFrame(input)
    readTerminalFrame(input)
    readPairBody(input)
  })
  const ms = workedMs() - t0
  assert.ok(ms < budgetMs, `took ${ms.toFixed(1)} ms`)
  return r!
}

const stop = (extra: string) => `{"type":"session.stop","requestId":"r-1",${extra}}`

describe("huge", () => {
  test("2 MiB of text → dropped as too large before it is read", () => {
    const r = readAll(`{"type":"message.send","requestId":"r","text":"${"a".repeat(2 * 1024 * 1024)}"}`)
    assert.equal(r.kind, "dropped")
    assert.equal(r.kind === "dropped" && r.why, "too_large")
  })
  test("2 MiB of bytes → dropped as too large", () => {
    const r = readAll(new Uint8Array(2 * 1024 * 1024).fill(0x20))
    assert.deepEqual(r, { kind: "dropped", why: "too_large" })
  })
  test("under 1 MiB of characters but over 1 MiB of UTF-8 → too large", () => {
    const r = readAll(`"${"€".repeat(400_000)}"`)
    assert.deepEqual(r, { kind: "dropped", why: "too_large" })
  })
  test("a frame just under the limit, full of keys, reads quickly", () => {
    const keys = Array.from({ length: 40_000 }, (_, i) => `"k${i}":${i}`).join(",")
    const r = readAll(stop(`"sessionId":"s",${keys}`), 1000)
    assert.equal(r.kind, "request")
  })
  test("a 900 KB number → refused, quickly", () => {
    const r = readAll(`{"type":"chat.page","requestId":"r","conversation":{"sessionId":"s"},"limit":5,"before":${"9".repeat(900_000)}}`)
    assert.equal(r.kind, "refused")
    assert.equal(r.kind === "refused" && r.refusal.field, "before")
  })
  test("a list of 100,000 items where 10 are allowed → too_large, quickly", () => {
    const one = `{"kind":"upload","uploadId":"u","name":"a","size":1,"picture":false}`
    const r = readAll(`{"type":"message.send","requestId":"r","sessionId":"s","messageId":"m","text":"t","attachments":[${Array(10_000).fill(one).join(",")}]}`, 1000)
    assert.equal(r.kind === "refused" && r.refusal.cause, "too_large")
  })
})

describe("deep", () => {
  test("100,000 nested lists → dropped as too deep, quickly", () => {
    assert.deepEqual(readAll("[".repeat(100_000) + "]".repeat(100_000)), { kind: "dropped", why: "too_deep" })
  })
  test("100,000 nested objects, unterminated → dropped", () => {
    const r = readAll('{"a":'.repeat(100_000))
    assert.equal(r.kind, "dropped")
  })
  test("deep inside a passed-through value → dropped", () => {
    const deep = "[".repeat(70) + "]".repeat(70)
    const r = readAll(`{"type":"setup.change","requestId":"r","agent":"claude_code","level":"user","basedOn":"b","change":{"kind":"set_setting","key":"k","value":${deep}}}`)
    assert.deepEqual(r, { kind: "dropped", why: "too_deep" })
  })
  test("moderate nesting in a passed-through value reads", () => {
    const deep = "[".repeat(40) + "]".repeat(40)
    const r = readAll(`{"type":"setup.change","requestId":"r","agent":"claude_code","level":"user","basedOn":"b","change":{"kind":"set_setting","key":"k","value":${deep}}}`)
    assert.equal(r.kind, "request")
  })
})

describe("not JSON", () => {
  for (const bad of ["", " ", "{", "}", "nul", "{'a':1}", '{"a":1} x', "NaN", '{"a":01}', '{"a":1,}', "[1,]", '{"a"}', '"\\x41"', '"a\tb"', '{"a":.5}', '{"a":1.}', '{"a":+1}', "\uFEFF{}", "undefined", "[\"\\u12\"]"]) {
    test(`${JSON.stringify(bad)} → dropped`, () => {
      const r = readAll(bad)
      assert.equal(r.kind, "dropped")
    })
  }
  test("valid JSON that isn't an object → dropped", () => {
    for (const v of ["1", '"hello"', "null", "true", "[]"]) assert.deepEqual(readAll(v), { kind: "dropped", why: "not_an_object" })
  })
})

describe("not UTF-8", () => {
  const cases: [string, number[]][] = [
    ["a stray continuation byte", [0x7b, 0x80, 0x7d]],
    ["0xFF", [0x22, 0xff, 0x22]],
    ["an overlong slash", [0x22, 0xc0, 0xaf, 0x22]],
    ["a surrogate encoded in UTF-8", [0x22, 0xed, 0xa0, 0x80, 0x22]],
    ["a cut-off sequence", [0x22, 0xe2, 0x82]],
  ]
  for (const [what, bytes] of cases) {
    test(`${what} → dropped`, () => {
      assert.deepEqual(readAll(new Uint8Array(bytes)), { kind: "dropped", why: "not_utf8" })
    })
  }
  test("a byte-order mark in bytes → dropped (not JSON)", () => {
    const r = readAll(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))
    assert.equal(r.kind, "dropped")
  })
  test("well-formed UTF-8 bytes read", () => {
    const r = readAll(new TextEncoder().encode(stop('"sessionId":"日本語 🌍"')))
    assert.equal(r.kind, "request")
  })
})

describe("repeated keys", () => {
  test("a repeated field → invalid, naming it (two readers could see two different messages)", () => {
    const r = readAll(stop('"sessionId":"a","sessionId":"b"'))
    assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
    assert.equal(r.kind === "refused" && r.refusal.field, "sessionId")
  })
  test("a repeated requestId or type → dropped (which one would be answered?)", () => {
    assert.equal(readAll('{"type":"session.stop","requestId":"a","requestId":"b","sessionId":"s"}').kind, "dropped")
    assert.equal(readAll('{"type":"session.stop","type":"session.end","requestId":"a","sessionId":"s"}').kind, "dropped")
  })
  test("a repeated key deep inside → invalid", () => {
    const r = readAll('{"type":"ask.answer","requestId":"r","sessionId":"s","askId":"a","digest":"' + "d".repeat(64) + '","via":"app","reply":{"kind":"allow_once","kind":"allow_always"}}')
    assert.equal(r.kind === "refused" && r.refusal.field, "reply.kind")
  })
  test("thousands of repeats → refused quickly, problems capped", () => {
    const r = readAll(stop(Array(50_000).fill('"x":1').join(",")))
    assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
    const p = parseUntrusted(stop(Array(50_000).fill('"x":1').join(",")), { maxBytes: 1 << 20 })
    assert.ok(p.ok && p.problems.length <= 20)
  })
})

describe("__proto__ and constructor as keys", () => {
  test("__proto__ at the top → invalid, and nothing is polluted", () => {
    const r = readAll(stop('"sessionId":"s","__proto__":{"polluted":true}'))
    assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
    assert.equal(r.kind === "refused" && r.refusal.field, "__proto__")
    assert.equal(({} as Record<string, unknown>).polluted, undefined)
  })
  test("__proto__ inside a passed-through value → invalid", () => {
    const r = readAll('{"type":"setup.change","requestId":"r","agent":"claude_code","level":"user","basedOn":"b","change":{"kind":"set_setting","key":"k","value":{"__proto__":{"isAdmin":true}}}}')
    assert.equal(r.kind === "refused" && r.refusal.field, "change.value.__proto__")
    assert.equal(({} as Record<string, unknown>).isAdmin, undefined)
  })
  test("constructor as a key → an ignored extra; as a value of a passed-through object → kept as data", () => {
    const r = readAll(stop('"sessionId":"s","constructor":{"prototype":{"x":1}}'))
    assert.equal(r.kind, "request")
    assert.deepEqual(r.kind === "request" && r.notes.extras, ["$.constructor"])
    const s = readAll('{"type":"setup.change","requestId":"r","agent":"claude_code","level":"user","basedOn":"b","change":{"kind":"set_setting","key":"k","value":{"constructor":1}}}')
    assert.equal(s.kind, "request")
    if (s.kind === "request" && s.request.type === "setup.change") {
      const change = s.request.change
      assert.deepEqual(change.kind === "set_setting" && change.value, { constructor: 1 })
    }
  })
  test("types and variants named __proto__, constructor or toString are no requests or variants", () => {
    // A plain lower-case name is answered as unknown; anything else isn't a name at all and gets no answer.
    assert.equal(((r) => r.kind === "refused" && r.refusal.cause)(readAll('{"type":"constructor","requestId":"r"}')), "server_too_old")
    for (const type of ["__proto__", "hasOwnProperty", "toString", "valueOf"]) {
      assert.equal(readAll(`{"type":"${type}","requestId":"r"}`).kind, "dropped", type)
    }
  })
})

describe("numbers out of range", () => {
  const page = (before: string) => `{"type":"chat.page","requestId":"r","conversation":{"sessionId":"s"},"limit":5,"before":${before}}`
  for (const [what, n] of [["1e400 (infinite)", "1e400"], ["-1e400", "-1e400"], ["2^53 + 1", "9007199254740993"], ["1e300 (not exact)", "1e300"], ["below the minimum", "-1"], ["a fraction", "1.5"]] as const) {
    test(`${what} → invalid, naming the field`, () => {
      const r = readAll(page(n))
      assert.equal(r.kind === "refused" && r.refusal.cause, "invalid", JSON.stringify(r))
      assert.equal(r.kind === "refused" && r.refusal.field, "before")
    })
  }
  test("a limit above its maximum → invalid", () => {
    const r = readAll(`{"type":"chat.page","requestId":"r","conversation":{"sessionId":"s"},"limit":201,"before":5}`)
    assert.equal(r.kind === "refused" && r.refusal.field, "limit")
  })
  test("tiny and negative zero are numbers", () => {
    assert.equal(readAll(page("1e-400")).kind, "request")
    assert.equal(readAll(page("-0")).kind, "request")
  })
})

describe("lone surrogates", () => {
  test("escaped in a field → invalid, naming it", () => {
    const r = readAll(stop('"sessionId":"a\\ud800b"'))
    assert.equal(r.kind === "refused" && r.refusal.field, "sessionId")
  })
  test("a low surrogate first → invalid", () => {
    const r = readAll(stop('"sessionId":"\\udc00\\ud800"'))
    assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
  })
  test("raw in a JavaScript string → invalid", () => {
    const r = readAll(stop(`"sessionId":"a\ud800"`))
    assert.equal(r.kind === "refused" && r.refusal.field, "sessionId")
  })
  test("in a key → invalid", () => {
    const r = readAll(stop('"sessionId":"s","\\ud800":1'))
    assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
  })
  test("in the requestId → dropped", () => {
    assert.equal(readAll('{"type":"session.stop","requestId":"\\ud800","sessionId":"s"}').kind, "dropped")
  })
  test("a proper pair, escaped or raw, reads", () => {
    assert.equal(readAll(stop('"sessionId":"\\ud83c\\udf0d"')).kind, "request")
    assert.equal(readAll(stop('"sessionId":"🌍"')).kind, "request")
  })
})

describe("nothing private in a refusal", () => {
  test("a refusal never echoes a value the app sent", () => {
    const secret = "sk-ant-SECRET-0123456789"
    const inputs = [
      stop(`"sessionId":{"key":"${secret}"}`),
      `{"type":"ask.answer","requestId":"r","sessionId":"s","askId":"a","digest":"${secret}","via":"app","reply":{"kind":"allow_once"}}`,
      `{"type":"session.pick_up","requestId":"r","sessionId":"s","caution":"${secret}"}`,
      `{"type":"settings.change","requestId":"r","setting":"${secret}","on":true}`,
    ]
    for (const input of inputs) {
      const r = readAll(input)
      assert.ok(!JSON.stringify(r).includes(secret) || r.kind === "request", JSON.stringify(r))
    }
  })
})

describe("the terminal channel and HTTP bodies", () => {
  test("terminal input over 10,000 characters → dropped; a bad resize → dropped", () => {
    assert.equal(readTerminalFrame(JSON.stringify({ type: "terminal.input", data: "k".repeat(10_001) })).kind, "dropped")
    assert.equal(readTerminalFrame(JSON.stringify({ type: "terminal.resize", cols: 5, rows: 10 })).kind, "dropped")
    assert.equal(readTerminalFrame(JSON.stringify({ type: "terminal.screen" })).kind, "dropped")
  })
  test("a pairing request that can't be one: too large is 413, no JSON 400, and before either comes the protocol's number", () => {
    const body = loadSample("http.pair.request").value as Record<string, unknown>
    const newer = readPairBody(JSON.stringify({ ...body, protocol: 2, code: 5 }))
    assert.ok(!newer.ok && newer.status === 426 && newer.refusal.cause === "version_mismatch" && newer.refusal.update === "server")
    const older = readPairBody(JSON.stringify({ ...body, protocol: 0 }))
    assert.ok(!older.ok && older.refusal.update === "app")
    const big = readPairBody("x".repeat(2 << 20))
    assert.ok(!big.ok && big.status === 413 && big.refusal.cause === "too_large" && big.refusal.limitUnit === "bytes")
    const junk = readPairBody("{")
    assert.ok(!junk.ok && junk.status === 400 && junk.refusal.cause === "invalid")
    const short = readPairBody(JSON.stringify({ ...body, code: "short" }))
    assert.ok(!short.ok && short.status === 400 && short.refusal.field === "code")
    assert.ok(!JSON.stringify(short).includes("short"))
  })
})
