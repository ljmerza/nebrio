/**
 * The speech channel, both ways (PROTOCOL.md §11.6; SAFETY.md TS-21, TS-23, TS-24).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, readByName, readSpeechFrame, readSpeechSound, WriteError, writeSpeech, type SpeechServerFrame } from "../src/index.ts"
import { assertSameMeaning, listSamples, loadSample, workedMs } from "../src/testing/index.ts"
import { type Obj, sample, unsent } from "./helpers.ts"

const sp = (v: Obj) => () => writeSpeech(v as SpeechServerFrame)

describe("the speech channel: what an app sends", () => {
  test("its samples read, and mean the same; a field not known is left out", () => {
    for (const s of listSamples().filter((x) => x.sender === "app_speech")) {
      const r = readSpeechFrame(loadSample(s.name).text)
      assert.equal(r.kind, "speech", s.name)
      if (r.kind !== "speech") continue
      if (s.variant?.startsWith("unknown")) assert.ok(!("mood" in r.frame))
      else assertSameMeaning(JSON.stringify(r.frame), loadSample(s.name).value, s.name)
    }
  })
  test("anything else is dropped, never thrown, and says nothing of what came", () => {
    const start = sample("speech.start")
    const bad: [unknown, string][] = [
      ["{", "not_json"], [new Uint8Array([0xff, 0xfe]), "not_utf8"], ["[]", "not_an_object"], ["{}", "no_type"],
      [JSON.stringify({ ...start, type: "speech.words" }), "no_type"], [JSON.stringify({ ...start, type: "constructor" }), "no_type"],
      [JSON.stringify({ ...start, rate: 48_000 }), "bad_frame"], [JSON.stringify({ ...start, takeId: "" }), "bad_frame"],
      [JSON.stringify({ ...start, takeId: "x".repeat(65) }), "bad_frame"], [JSON.stringify({ ...start, language: 7 }), "bad_frame"],
      [JSON.stringify({ type: "speech.stop", takeId: "t" }), "bad_frame"],
      ['{"type":"speech.stop","takeId":"t","keep":true,"keep":false}', "bad_frame"],
      [" ".repeat(1024 * 1024 + 1), "too_large"],
    ]
    for (const [raw, why] of bad) {
      const r = readSpeechFrame(raw as string)
      assert.equal(r.kind, "dropped", String(raw).slice(0, 80))
      assert.equal(r.kind === "dropped" && r.why, why, String(raw).slice(0, 80))
    }
    const secret = readSpeechFrame(JSON.stringify({ ...start, takeId: { said: "my rare word" } }))
    assert.ok(!JSON.stringify(secret).includes("rare"))
  })
  test("hostile frames cost only themselves, and nothing takes long", () => {
    const began = workedMs()
    for (const raw of [
      "[".repeat(500_000), '{"type":"speech.start","takeId":"t","rate":16000,"x":' + '{"a":'.repeat(100) + "1" + "}".repeat(101),
      '{"type":"speech.stop","takeId":"t","keep":true,"__proto__":{"keep":false}}', '{"type":"speech.stop","takeId":"\\ud800","keep":true}',
      '{"type":"speech.start","takeId":"t","rate":1e999}', '{"type":"__proto__"}', '{"type":"toString","takeId":"t"}', "", "null",
    ]) assert.equal(readSpeechFrame(raw).kind, "dropped", raw.slice(0, 60))
    assert.ok(workedMs() - began < 1_000)
  })
  test("TS-24: sound is at most one second a message, in whole samples", () => {
    const r = readSpeechSound(new Uint8Array(3_200))
    assert.deepEqual(r.kind === "sound" && [r.samples, r.sound.length], [1_600, 3_200])
    assert.equal(readSpeechSound(new Uint8Array(32_000)).kind, "sound")
    assert.deepEqual(readSpeechSound(new Uint8Array(32_002)), { kind: "dropped", why: "too_large" })
    assert.deepEqual(readSpeechSound(new Uint8Array(3)), { kind: "dropped", why: "half_sample" })
    assert.deepEqual(readSpeechSound(new Uint8Array(0)), { kind: "dropped", why: "empty" })
  })
  test("a speech frame on the live channel is no request, and nothing is answered", () => {
    assert.equal(readAppFrame(loadSample("speech.start").text).kind, "dropped")
    assert.equal(readAppFrame(loadSample("speech.stop").text).kind, "dropped")
  })
})

describe("the speech channel: what the server sends", () => {
  for (const s of listSamples().filter((x) => x.sender === "server_speech")) {
    test(`sample ${s.name}`, () => {
      const value = loadSample(s.name).value as Obj
      assert.ok(readByName(s.base, loadSample(s.name).text).ok)
      if (s.variant?.startsWith("unknown")) assert.throws(sp(value), WriteError)
      else assertSameMeaning(sp(value)(), value, s.name)
    })
  }
  test("TS-23: a false recogniser's words, not cleaned or not cut → error, and never in it", () => {
    const words = sample("speech.words")
    for (const k of ["heard", "guess"]) unsent(sp({ ...words, [k]: "\u202Erm -rf" }), `$.${k}`, "rm -rf")
    const done = sample("speech.done")
    for (const text of ["\u202Erm -rf", "a\u001B[2Jrm -rf", "rm -rf\u0000"]) unsent(sp({ ...done, text }), "$.text", "rm -rf")
    unsent(sp({ ...done, text: "x".repeat(40_001) }), "$.text")
    assert.ok(sp({ ...done, text: "Two\nlines, ünd 日本." })())
  })
  test("TS-21: no field that could say more; an app's frame is none of the server's", () => {
    unsent(sp({ ...sample("speech.done"), sound: "AAAA" }), "$.sound")
    unsent(sp(sample("speech.start")), "$.type")
    unsent(sp({ type: "constructor" }), "$.type")
    unsent(sp(null as never), "$.type")
  })
})
