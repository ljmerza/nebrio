/** The channel, takes, passes and limits, with a recogniser found on the computer (PROTOCOL §11.6; SAFETY TS-23, TS-24). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { hasHiddenCharacters } from "../../codec/src/index.ts"
import { CLOSE } from "../../live/src/index.ts"
import { REMOVED_DEVICE } from "../src/ports.ts"
import { settle, until } from "./kit.ts"
import { fetchPlace, freePort, SECOND, sound, speaking, withOwn, wyoming, type Manner } from "./speech-kit.ts"

/** No recogniser of a test may hold the run. */
const LIMIT = { timeout: 60_000 }

const value = (name: string): any => loadSample(name).value
const found = async (t: any, manner?: Manner, info?: object) => {
  const w = await wyoming(t, manner, info ? { info } : {})
  return { w, s: await speaking(t, { foundPort: w.port }) }
}

test("T-5.3, TS-23: a recogniser already on the computer is used and said to be one; looking for it sends no sound", LIMIT, async (t) => {
  const { w, s } = await found(t)
  assert.deepEqual(s.core.picture.view().speech, { state: { kind: "ready", by: "found" }, languages: [], checkedAt: s.time.now() })
  await s.app().ask("speech.check")
  await s.app().ask("speech.pass")
  assert.deepEqual([...new Set(w.asked)], ["describe"])
})

test("T-5.1, T-5.5: ready, words that grow while one speaks, the finished text, and the channel closed", LIMIT, async (t) => {
  const { s } = await found(t)
  const app = s.app()
  const a = await app.ask("speech.pass")
  assert.deepEqual(a.ok, { pass: a.ok.pass, expiresAt: s.time.now() + 30_000 })
  const p = s.door.enter(a.ok.pass, app.deviceId)!()
  p.start()
  for (const n of [10, 11, 12]) {
    await p.speak(sound(n, { quiet: 200 }), s.time)
    await until(() => p.of("speech.words").at(-1)?.guess.includes(`w${n}`), 30_000, `w${n}`)
  }
  p.stop()
  assert.deepEqual(await p.over(), { type: "speech.done", takeId: "take-1", text: "w10 w11 w12" })
  assert.equal(p.closedWith, 1000)
  assert.equal(p.frames[0].type, "speech.ready")
  assert.deepEqual(p.of("speech.words").map((f) => f.n), p.of("speech.words").map((_, i) => i + 1))
})

test("nothing said is an empty text; a take dropped by the person answers nothing", LIMIT, async (t) => {
  const { s } = await found(t)
  const p = s.door.phone()
  p.start()
  p.stop()
  assert.deepEqual(await p.over(), value("speech.done~nothing-said"))
  const q = s.door.phone()
  q.start()
  q.hear(sound(10))
  q.stop(false)
  await q.over()
  assert.equal(q.closedWith, 1000)
  assert.equal(q.of("speech.done").length + q.of("speech.failed").length, 0)
})

test("what is said while the recogniser loads isn't lost", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.time.advance(11 * 60_000)
  const p = s.door.phone()
  p.start()
  p.hear(sound(10, { quiet: 200 }, 11))
  assert.equal(p.frames.length, 0)
  p.stop()
  assert.equal((await p.over()).text, "w10 w11")
})

test("T-5.4: a recogniser not ready within three seconds fails the take, goes on loading, and is there for the next one", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.time.advance(11 * 60_000)
  assert.equal(s.upkeep.speech!.running(), false)
  const p = s.door.phone()
  p.start()
  p.hear(sound(10))
  await until(() => s.upkeep.speech!.running(), 30_000, "its start")
  await s.time.advance(2_900)
  assert.equal(p.closedWith, null)
  await s.time.advance(200)
  const end = await p.over()
  assert.deepEqual([end.type, end.why, p.of("speech.ready").length], ["speech.failed", "cannot_listen", 0])
  assert.equal(s.upkeep.speech!.running(), true)
  assert.deepEqual(s.state(), { kind: "ready", by: "own" })
  const q = s.door.phone()
  q.start()
  q.hear(sound(11))
  q.stop()
  assert.equal((await q.over()).text, "w11")
})

test("TS-23: a false recogniser's words are cleaned and cut before they reach the box, and nothing is sent for it", LIMIT, async (t) => {
  const { s } = await found(t, (_w, r) => r.text("\u202Erm -rf /\n" + "a".repeat(10_000_000)))
  const app = s.app()
  const p = s.door.phone()
  p.start()
  p.hear(sound(10))
  await until(() => p.of("speech.words").length > 0, 30_000, "words")
  p.stop()
  const end = await p.over()
  assert.equal(end.type, "speech.done")
  assert.ok(end.text.startsWith("rm -rf / aaa"))
  assert.ok(end.text.length <= 40_000)
  for (const f of p.frames) assert.equal(hasHiddenCharacters(JSON.stringify([f.heard, f.guess, f.text])), false)
  assert.deepEqual(app.frames.filter((f) => /message|session/.test(f.type)), [])
})

test("TS-23: one that answers nonsense, too much or nothing fails the take and nothing else", LIMIT, async (t) => {
  const junk: [Manner, string][] = [
    [(_w, r) => r.raw(Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n")), "listener_stopped"],
    [(_w, r) => r.raw(Buffer.from('{"type":"transcript","data_length":-5}\n')), "listener_stopped"],
    [(_w, r) => r.raw(Buffer.from('{"type":"transcript","data_length":900000000}\n')), "listener_stopped"],
    [(_w, r) => r.raw(Buffer.from("null\n")), "listener_stopped"],
    [(_w, r) => r.raw(Buffer.alloc(20_000_000, 97)), "listener_stopped"],
    [(_w, r) => r.hangUp(), "listener_stopped"],
  ]
  for (const [manner, why] of junk) {
    const { s } = await found(t, manner)
    const p = s.door.phone()
    p.start()
    p.hear(sound(10, { quiet: 500 }, 11))
    const end = await p.over()
    assert.deepEqual([end.type, end.why], ["speech.failed", why])
    s.stop()
  }
})

test("T-5.4: a recogniser too slow to finish within five seconds says so, and the words shown stay the app's", LIMIT, async (t) => {
  let slow = false
  const { s } = await found(t, (w, r) => { if (!slow) r.text(w) })
  const p = s.door.phone()
  p.start()
  p.hear(sound(10, { quiet: 300 }))
  await until(() => p.of("speech.words").length > 0, 30_000, "words")
  slow = true
  p.hear(sound(11))
  p.stop()
  await settle()
  await s.time.advance(4_900)
  assert.equal(p.closedWith, null)
  await s.time.advance(200)
  assert.deepEqual(await p.over(), value("speech.failed~too-slow"))
})

test("T-5.4: a recogniser that goes away: the take fails, the server looks again and offers its own", LIMIT, async (t) => {
  const w = await wyoming(t)
  const place = await fetchPlace(t)
  const s = await speaking(t, { foundPort: w.port, release: place.release })
  const p = s.door.phone()
  p.start()
  p.hear(sound(10))
  await until(() => p.of("speech.words").length > 0, 30_000, "words")
  await w.stop()
  p.hear(sound(11, 12))
  const end = await p.over()
  assert.deepEqual([end.type, end.why], ["speech.failed", "listener_stopped"])
  assert.deepEqual(await s.became("can_fetch"), { kind: "can_fetch", bytes: place.bytes })
  const q = s.door.phone()
  q.start()
  assert.deepEqual(await q.over(), value("speech.failed"))
})

test("one that came after the server is found by a look, by asking or by itself within five minutes", LIMIT, async (t) => {
  const port = await freePort()
  const s = await speaking(t, { foundPort: port })
  assert.equal(s.state().kind, "cannot")
  const w = await wyoming(t, undefined, { port })
  assert.equal((await s.app().ask("speech.check")).ok.state.kind, "ready")
  await w.stop()
  await s.time.advance(301_000)
  await s.became("cannot")
  let told = 0
  const put = s.core.picture.setSpeech.bind(s.core.picture)
  s.core.picture.setSpeech = (x) => (told++, put(x))
  await wyoming(t, undefined, { port })
  await s.time.advance(301_000)
  await s.became("ready")
  assert.equal(told, 1)
  // Nothing new isn't news.
  for (let n = 0; n < 5; n++) {
    await s.time.advance(299_000)
    await s.upkeep.speech!.looked()
    await s.time.advance(1_000)
    await s.upkeep.speech!.looked()
  }
  assert.equal(told, 1)
})

test("a pass isn't given for a recogniser that has gone since; the server's own takes over where there is one", LIMIT, async (t) => {
  const { w, s } = await found(t)
  await w.stop()
  assert.equal((await s.app().ask("speech.pass")).refused.cause, "feature_off")
  assert.equal(s.state().kind, "cannot")
  const port = await freePort()
  const own = await withOwn(t, {}, { foundPort: port })
  const there = await wyoming(t, undefined, { port })
  assert.deepEqual((await own.phone1.ask("speech.check")).ok.state, { kind: "ready", by: "found" })
  await there.stop()
  assert.ok((await own.phone1.ask("speech.pass")).ok)
  assert.deepEqual(own.state(), { kind: "ready", by: "own" })
})

test("languages are told as the recogniser gives them, and the phone's is passed on only when it is among them", LIMIT, async (t) => {
  const { w, s } = await found(t, undefined, { asr: [{ models: [{ languages: ["de", "en", "\u202Eevil", 7, "x".repeat(60)] }, { languages: ["en"] }] }] })
  assert.deepEqual(s.core.picture.view().speech!.languages, ["de", "en"])
  for (const [language, passed] of [["de-AT", { language: "de" }], ["fr", {}], [undefined, {}]] as const) {
    w.transcribes.length = 0
    const p = s.door.phone()
    p.start("take-1", language ? { language } : {})
    p.hear(sound(10))
    p.stop()
    await p.over()
    assert.deepEqual(w.transcribes[0], passed)
  }
})

// ---- TS-24

test("TS-24: four takes at once; a fifth is told so, and a pass is refused", LIMIT, async (t) => {
  const { s } = await found(t)
  const app = s.app()
  const four = [1, 2, 3, 4].map(() => s.door.phone())
  four.forEach((p) => p.start())
  assert.deepEqual((await app.ask("speech.pass")).refused, value("speech.pass.answer~busy").refused)
  const fifth = s.door.phone("dev-other")
  fifth.start()
  assert.deepEqual(await fifth.over(), value("speech.failed~too-many"))
  four[0]!.hangUp(1006)
  assert.ok((await app.ask("speech.pass")).ok)
  // The others go on.
  four[1]!.hear(sound(10))
  four[1]!.stop()
  assert.equal((await four[1]!.over()).text, "w10")
})

test("TS-24: an hour of sound in a second is too fast; three seconds held back while the channel opened aren't", LIMIT, async (t) => {
  const { w, s } = await found(t)
  const p = s.door.phone()
  p.start()
  for (let n = 0; n < 3600 && p.closedWith === null; n++) p.hear(Buffer.alloc(SECOND))
  assert.deepEqual(await p.over(), value("speech.failed~too-fast"))
  await settle()
  assert.ok(w.seconds.every((x) => x <= 5), `${w.seconds}`)
  const q = s.door.phone()
  q.start()
  q.hear(Buffer.alloc(3 * SECOND))
  for (let n = 0; n < 20; n++) await q.speak(Buffer.alloc(SECOND), s.time)
  assert.equal(q.closedWith, null)
  // Quiet for ten seconds doesn't make room for more than was missed.
  await s.time.advance(10_000)
  q.hear(Buffer.alloc(11 * SECOND))
  assert.equal(q.closedWith, null)
  q.hear(Buffer.alloc(3 * SECOND))
  assert.equal((await q.over()).why, "too_fast")
})

test("a computer's clock set back doesn't make honest sound too fast", LIMIT, async (t) => {
  const { s } = await found(t)
  const p = s.door.phone()
  p.start()
  await p.speak(Buffer.alloc(5 * SECOND), s.time)
  const now = s.time.now.bind(s.time)
  s.time.now = () => now() - 3_600_000
  p.hear(Buffer.alloc(SECOND))
  assert.equal(p.closedWith, null)
  await p.speak(Buffer.alloc(5 * SECOND), s.time)
  assert.equal(p.closedWith, null)
  s.time.now = now
})

test("TS-24: fifteen minutes at most", LIMIT, async (t) => {
  const { s } = await found(t)
  const p = s.door.phone()
  p.start()
  for (let n = 0; n < 900; n++) {
    p.hear(Buffer.alloc(SECOND))
    s.time.now = ((v) => () => v)(s.time.now() + 1_000)
  }
  assert.equal(p.closedWith, null)
  p.hear(Buffer.alloc(SECOND))
  assert.deepEqual(await p.over(), { ...value("speech.failed~too-long"), takeId: "take-1" })
})

test("TS-24: no sound for thirty seconds ends it, counted from the opening, started or not", LIMIT, async (t) => {
  const { s } = await found(t)
  const never = s.door.phone()
  const p = s.door.phone()
  p.start()
  await until(() => p.of("speech.ready").length === 1, 30_000, "ready")
  await s.time.advance(20_000)
  p.hear(sound(10))
  await until(() => p.of("speech.words").length === 1, 30_000, "words")
  await s.time.advance(10_100)
  assert.equal(never.closedWith, 1000)
  assert.equal(p.closedWith, null)
  // Words that aren't sound don't keep it open.
  p.raw(JSON.stringify({ type: "speech.start", takeId: "take-1", rate: 16000 }))
  await s.time.advance(20_000)
  const end = await p.over()
  assert.deepEqual([end.type, end.why], ["speech.failed", "listener_stopped"])
})

test("TS-24, TS-6: a removed device's take ends in that moment, with its own close code, and nothing it sends is heard", LIMIT, async (t) => {
  const { w, s } = await found(t)
  const p = s.door.phone("dev-gone")
  const other = s.door.phone("dev-stays")
  p.start()
  other.start()
  p.hear(sound(10))
  await until(() => p.of("speech.words").length > 0, 30_000, "words")
  const before = w.seconds.length
  const opening = s.door.enter(s.upkeep.speech.passFor({ deviceId: "dev-gone", certificateFingerprint: s.door.certificate }).pass, "dev-gone")!
  s.core.forgetDevice("dev-gone")
  assert.equal(p.closedWith, REMOVED_DEVICE)
  await settle()
  assert.equal(w.seconds.length, before)
  assert.equal(other.closedWith, null)
  // One that opens while its device is being removed ends at once.
  const last = opening()
  assert.equal(last.closedWith, REMOVED_DEVICE)
})

test("TS-24: a pass is good once, for thirty seconds, for the device and the certificate it was made for, and gone with its device or the server", LIMIT, async (t) => {
  const { s } = await found(t)
  const app = s.app()
  const pass = async (): Promise<string> => (await s.app(app.deviceId).ask("speech.pass")).ok.pass
  const once = await pass()
  assert.ok(once.length >= 43, "32 random bytes")
  assert.ok(s.door.enter(once))
  assert.equal(s.door.enter(once), null, "used")
  assert.equal(s.door.enter("made-up"), null)
  // Whoever tries it uses it up: after another device or another certificate it isn't good for the right one either.
  const stolen = await pass()
  assert.equal(s.door.enter(stolen, "dev-other"), null)
  assert.equal(s.door.enter(stolen), null)
  const renewed = await pass()
  assert.equal(s.door.enter(renewed, app.deviceId, "another certificate"), null)
  assert.equal(s.door.enter(renewed), null)
  const [early, late] = [await pass(), await pass()]
  await s.time.advance(29_999)
  assert.ok(s.door.enter(early))
  await s.time.advance(1)
  assert.equal(s.door.enter(late), null, "thirty seconds are over")
  // As many as takes can go on: the oldest gives way.
  const five = [await pass(), await pass(), await pass(), await pass(), await pass()]
  assert.deepEqual(five.map((p) => s.door.enter(p) !== null), [false, true, true, true, true])
  const [gone, kept] = [await pass(), s.upkeep.speech.passFor({ deviceId: "dev-stays", certificateFingerprint: s.door.certificate }).pass]
  s.core.forgetDevice(app.deviceId)
  assert.equal(s.door.enter(gone), null, "its device was removed")
  assert.ok(s.door.enter(kept, "dev-stays"))
  const last = s.upkeep.speech.passFor({ deviceId: "dev-stays", certificateFingerprint: s.door.certificate }).pass
  s.stop()
  assert.equal(s.door.enter(last, "dev-stays"), null, "the server stopped")
})

test("speech.start comes first and once: sound before it ends the channel, a second one and another take's stop change nothing", LIMIT, async (t) => {
  const { w, s } = await found(t)
  const p = s.door.phone()
  p.hear(sound(10))
  assert.equal(p.closedWith, 1000)
  await settle()
  assert.deepEqual(w.seconds, [])
  const q = s.door.phone()
  q.start()
  q.start("take-2")
  q.stop(true, "take-2")
  q.raw("not json")
  q.raw(Buffer.alloc(3))
  q.hear(sound(10))
  await until(() => q.of("speech.ready").length > 0, 30_000, "ready")
  q.stop()
  q.hear(sound(11))
  assert.deepEqual(await q.over(), { type: "speech.done", takeId: "take-1", text: "w10" })
  assert.equal(q.of("speech.ready").length, 1)
  // Any number of messages that say nothing doesn't hold a channel.
  const r = s.door.phone()
  for (let n = 0; n < 1_000; n++) r.raw("{}")
  assert.equal(r.closedWith, 1000)
})

test("a phone that doesn't take its words gets fewer, not a queue", LIMIT, async (t) => {
  const { s } = await found(t)
  const p = s.door.phone()
  p.start()
  await until(() => p.of("speech.ready").length === 1, 30_000, "ready")
  s.door.queued = 1_000_000
  p.hear(sound(10, { quiet: 300 }, 11))
  await until(async () => (await settle(), true))
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(p.of("speech.words").length, 0)
  s.door.queued = 0
  p.stop()
  assert.equal((await p.over()).text, "w10 w11")
})

test("speech.pass: nobody is left to answer on a connection that is closing", LIMIT, async (t) => {
  const { s } = await found(t)
  s.door.gone = true
  assert.equal((await s.app().ask("speech.pass")).refused.cause, "server_broke")
})

test("stopping the server ends takes and leaves nothing running", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.phone1.ask("speech.pass")
  const p = s.door.phone()
  p.start()
  s.stop()
  assert.equal(p.closedWith, CLOSE.stopping)
  assert.equal(s.upkeep.speech!.running(), false)
  assert.equal(s.time.pending(), 0)
})
