/** The tools for other parts' tests: samples by name and by message, and comparing JSON by meaning. */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { listSamples, loadSample, describeSample, fixturesDir, sameMeaning, meaningDifference, assertSameMeaning } from "../src/testing/index.ts"

describe("samples", () => {
  test("load one by name, with or without .json", () => {
    const s = loadSample("session.stop.request")
    assert.equal(s.message, "session.stop")
    assert.equal(s.part, "request")
    assert.equal(s.variant, null)
    assert.equal(s.sender, "app")
    assert.deepEqual(s.value, JSON.parse(s.text))
    assert.equal(loadSample("session.stop.request.json").text, s.text)
  })
  test("a variant", () => {
    const s = loadSample("session.start.answer~needs-trust")
    assert.equal(s.base, "session.start.answer")
    assert.equal(s.message, "session.start")
    assert.equal(s.part, "answer")
    assert.equal(s.variant, "needs-trust")
    assert.equal(s.sender, "server")
  })
  test("events, HTTP bodies, the terminal channel", () => {
    assert.deepEqual(
      [describeSample("snapshot~unknown-extras"), describeSample("http.refusal~version"), describeSample("terminal.input"), describeSample("tick")].map((d) => [d.message, d.part, d.sender]),
      [["snapshot", null, "server"], ["http.refusal", null, "server"], ["terminal.input", null, "app"], ["tick", null, "both"]],
    )
    assert.equal(describeSample("http.pair.request").sender, "app")
    assert.equal(describeSample("no.such.thing").sender, null)
  })
  test("list by message: a request with all its answers", () => {
    const names = listSamples("session.start").map((s) => s.name)
    assert.ok(names.includes("session.start.request"))
    assert.ok(names.includes("session.start.request~sealed"))
    assert.ok(names.includes("session.start.answer~needs-trust"))
    assert.ok(names.every((n) => n.startsWith("session.start.")))
    assert.ok(!names.some((n) => n.startsWith("session.start_")))
  })
  test("list by exact name: only the answers", () => {
    const answers = listSamples("session.start.answer")
    assert.ok(answers.length >= 4 && answers.every((s) => s.part === "answer"))
  })
  test("list everything, sorted; a missing sample throws", () => {
    const all = listSamples()
    assert.ok(all.length > 300)
    assert.deepEqual(all.map((s) => s.name), [...all.map((s) => s.name)].sort())
    assert.throws(() => loadSample("no.such.sample"))
  })
  test("the folder can be given", () => {
    const dir = fixturesDir()
    assert.equal(loadSample("tick", { dir }).message, "tick")
    assert.equal(listSamples("tick", { dir }).length, 1)
  })
})

describe("JSON by meaning", () => {
  test("key order doesn't matter; list order does", () => {
    assert.ok(sameMeaning({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 }))
    assert.ok(!sameMeaning([1, 2], [2, 1]))
    assert.equal(meaningDifference({ a: [1, 2] }, { a: [2, 1] }), "$.a[0]")
  })
  test("undefined is absent; null isn't", () => {
    assert.ok(sameMeaning({ a: 1, b: undefined }, { a: 1 }))
    assert.equal(meaningDifference({ a: 1, b: null }, { a: 1 }), "$.b")
  })
  test("numbers by value; types matter", () => {
    assert.ok(sameMeaning("{\"n\": 1.0}", { n: 1 }))
    assert.ok(sameMeaning({ n: -0 }, { n: 0 }))
    assert.ok(!sameMeaning({ n: 1 }, { n: "1" }))
    assert.ok(!sameMeaning({ n: [] }, { n: {} }))
    assert.equal(meaningDifference([1], [1, 2]), "$.length")
  })
  test("strings are JSON text; whitespace and key order in it don't matter", () => {
    assert.ok(sameMeaning('{ "b": 2, "a": 1 }', '{"a":1,"b":2}'))
  })
  test("assertSameMeaning names the place", () => {
    assert.throws(() => assertSameMeaning({ a: { b: 1 } }, { a: { b: 2 } }, "sample x"), /sample x: JSON differs in meaning at \$\.a\.b/)
    assertSameMeaning(loadSample("snapshot").text, loadSample("snapshot").value)
  })
})
