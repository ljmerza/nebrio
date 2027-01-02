/**
 * The code and its limits, in memory (CS-11 to CS-15), and over TLS: two right codes at once, and a restart between the steps of pairing.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Pairing, codeHash, newCode } from "../src/pairing.ts"
import { CODE_LIFE_MS, SOURCES_REMEMBERED_MAX, SPENT_CODE_KEPT_MS } from "../src/values.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { WayInNotice } from "../src/notices.ts"
import { FakeTime, ask, byKey, deviceKeys, join, pairDevice, startWayIn, tempDir, asDevice, openSocket, closedWith, SERVER_TEST, withWayIn } from "./helpers.ts"

/** The key that brings a code, where it doesn't matter which. */
const KEY = "0a".repeat(32)

function fresh() {
  const time = new FakeTime()
  const notes: WayInNotice[] = []
  return { time, notes, p: new Pairing({ now: () => time.now(), tell: (n) => notes.push(n) }) }
}

test("CS-11: the code is 25 base32 characters (125 bits) in groups; lasts twelve minutes; dies when the display closes", () => {
  const c = newCode()
  assert.match(c, /^[A-Z2-7]{5}(-[A-Z2-7]{5}){4}$/)
  assert.notEqual(newCode(), c)
  const { time, p } = fresh()
  const { code, expiresAt } = p.show()
  assert.equal(expiresAt, time.now() + 12 * 60_000)
  assert.equal(p.live(), true)
  time.advance(CODE_LIFE_MS - 1)
  assert.equal(p.live(), true)
  time.advance(1)
  assert.equal(p.live(), false)
  assert.equal(p.attempt("172.20.6.40", code, KEY).kind, "refused")
  const again = p.show()
  p.close()
  const r = p.attempt("172.20.6.40", again.code, KEY)
  assert.ok(r.kind === "refused" && r.refusal.cause === "no_code_showing")
})

test("CS-11: two right codes at the same instant: one pairs, the other is code_spent", SERVER_TEST, async () => {
  const { p } = fresh()
  const { code } = p.show()
  const [a, b] = await Promise.all([Promise.resolve().then(() => p.attempt("172.20.6.40", code, KEY)), Promise.resolve().then(() => p.attempt("172.20.6.41", code, KEY))])
  const kinds = [a, b].map((x) => (x.kind === "refused" ? x.refusal.cause : x.kind)).sort()
  assert.deepEqual(kinds, ["code_spent", "right"])
})

test("CS-14: eight wrong codes from one source and it hears nothing more of this code, with the time the code has left; others pair; the next code begins anew", () => {
  const { time, p } = fresh()
  const { code } = p.show()
  for (let i = 0; i < 8; i++) {
    const r = p.attempt("172.20.6.31", "WRONG-" + i, KEY)
    assert.ok(r.kind === "refused" && r.refusal.cause === "code_wrong")
    time.advance(15_000)
  }
  assert.equal(p.blockedSources(), 1)
  const again = (after: number) => {
    time.advance(after)
    const r = p.attempt("172.20.6.31", code, KEY)
    assert.ok(r.kind === "refused")
    return r.refusal
  }
  const sample = loadSample("http.refusal").value as { retryAfterSeconds: number }
  assert.deepEqual([again(0).cause, again(0).retryAfterSeconds], ["too_many_codes", 600])
  assert.deepEqual(again((600 - sample.retryAfterSeconds) * 1000), sample, "the contract's own")
  assert.equal(p.attempt("172.20.6.88", code, KEY).kind, "right", "the phone on the same network pairs")
  const second = p.show()
  assert.equal(p.blockedSources(), 0)
  assert.equal(p.attempt("172.20.6.31", second.code, KEY).kind, "right", "another code is shown: its own count")
})

test("CS-14: the count goes with a code that lapsed; what is tried while none can be used isn't counted", () => {
  const { time, p } = fresh()
  p.show()
  for (let i = 0; i < 8; i++) p.attempt("172.20.6.31", "WRONG", KEY)
  time.advance(CODE_LIFE_MS)
  assert.equal(p.blockedSources(), 0)
  for (let i = 0; i < 20; i++) {
    const r = p.attempt("172.20.6.31", "WRONG", KEY)
    assert.ok(r.kind === "refused" && r.refusal.cause === "code_wrong")
  }
  assert.equal(p.attempt("172.20.6.31", p.show().code, KEY).kind, "right")
})

test("CS-15: one source's refused attempts make one note a minute, which says how many they were", () => {
  const { time, p, notes } = fresh()
  p.show()
  for (let i = 0; i < 1000; i++) {
    p.attempt("172.20.6.52", "WRONG", KEY)
    time.advance(50)
  }
  const lines = notes.filter((n) => n.kind === "pairing_refused")
  assert.ok(lines.length <= 2, `${lines.length} lines for 1000 refusals`)
  assert.ok(lines.every((n) => n.kind === "pairing_refused" && n.source === "172.20.6.52"))
  time.advance(60_000)
  p.attempt("172.20.6.52", "WRONG", KEY)
  const last = notes[notes.length - 1]!
  assert.ok(last.kind === "pairing_refused" && last.notNotedBefore > 0)
  assert.ok(!JSON.stringify(notes).includes("WRONG"))
})

test("CS-14, CS-15: 256 sources are remembered; one more puts out the one with the least against it, so a crowd lets nobody in again who is kept out", () => {
  const { p } = fresh()
  p.show()
  const cause = (source: string): string => {
    const r = p.attempt(source, "WRONG", KEY)
    return r.kind === "refused" ? r.refusal.cause : r.kind
  }
  for (const source of ["fd4c::a", "fd4c::b"]) for (let i = 0; i < 8; i++) assert.equal(cause(source), "code_wrong")
  assert.equal(p.blockedSources(), 2)
  assert.equal(SOURCES_REMEMBERED_MAX, 256)
  for (let i = 0; i < 2 * SOURCES_REMEMBERED_MAX; i++) assert.equal(cause(`fd4c::1:${i.toString(16)}`), "code_wrong")
  assert.equal(p.blockedSources(), 2)
  for (const source of ["fd4c::a", "fd4c::b"]) assert.equal(cause(source), "too_many_codes")
  // Where everybody is kept out, the longest silent of them is let go.
  for (let i = 0; i < SOURCES_REMEMBERED_MAX; i++) for (let k = 0; k < 8; k++) cause(`fd4c::2:${i.toString(16)}`)
  assert.equal(p.blockedSources(), SOURCES_REMEMBERED_MAX)
  assert.equal(cause("fd4c::a"), "code_wrong", "forgotten")
})

test("spent codes are remembered for three hours, then they are only wrong", () => {
  const { time, p } = fresh()
  const first = p.show()
  p.show()
  let r = p.attempt("172.20.6.40", first.code, KEY)
  assert.ok(r.kind === "refused" && r.refusal.cause === "code_spent")
  time.advance(SPENT_CODE_KEPT_MS)
  p.show()
  r = p.attempt("172.20.6.40", first.code, KEY)
  assert.ok(r.kind === "refused" && r.refusal.cause === "code_wrong")
  assert.equal(codeHash("abcde-fghij").toString("hex"), codeHash("ABCDE FGHIJ").toString("hex"))
})

test("a code that was found right and then couldn't be written down is good again, unless it ran out, was stopped or taken over meanwhile; its display hears that then, and only then", () => {
  const taken = () => {
    const { time, p } = fresh()
    const heard: string[] = []
    p.onDisplay((e) => heard.push(e.kind === "over" ? e.because : e.kind))
    const { code } = p.show()
    p.attempt("172.20.6.31", "WRONG", KEY)
    const a = p.attempt("172.20.6.40", code, KEY)
    assert.ok(a.kind === "right")
    const other = p.attempt("172.20.6.41", code, "0b".repeat(32))
    assert.ok(other.kind === "refused" && other.refusal.cause === "code_spent")
    return { time, p, heard, code, a, again: () => p.attempt("172.20.6.40", code, KEY).kind }
  }
  const good = taken()
  good.a.takeBack()
  assert.deepEqual([good.p.live(), good.again(), good.heard], [true, "right", []])

  const late = taken()
  late.time.advance(CODE_LIFE_MS)
  late.p.sweep()
  assert.deepEqual(late.heard, [])
  late.a.takeBack()
  assert.deepEqual([late.p.live(), late.again(), late.heard], [false, "refused", ["ran_out"]])

  const stopped = taken()
  stopped.p.close()
  assert.deepEqual(stopped.heard, [])
  stopped.a.takeBack()
  assert.deepEqual([stopped.again(), stopped.heard], ["refused", ["stopped"]])

  const over = taken()
  over.p.show()
  over.a.takeBack()
  assert.deepEqual([over.p.live(), over.again(), over.heard], [true, "refused", ["another_display"]])

  const done = taken()
  done.p.show()
  done.a.done("dev-1")
  assert.deepEqual([done.again(), done.heard], ["again", ["paired"]])
})

test("over TLS: two right codes at the same instant from two devices: one pairs, the other is code_spent", SERVER_TEST, () => withWayIn({}, async (h) => {
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const answers = await Promise.all([1, 2, 3, 4].map((i) => join(h, shown.shown.code, deviceKeys(), { appMark: "app-" + i })))
  const statuses = answers.map((a) => a.status).sort()
  assert.deepEqual(statuses, [200, 410, 410, 410])
}))

test("STORAGE 2.2: a restart between the steps of pairing leaves no half-paired device: before the code was used it is gone, after it the device is whole", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    let h = await startWayIn({ dir: t.dir })
    const shown = h.wayIn.showPairing()
    assert.ok(shown.ok)
    h = await h.restart()
    assert.equal((await ask(h.port, { path: "/v1/hello" })).json().pairing, false)
    assert.equal((await join(h, shown.shown.code, deviceKeys())).json().cause, "no_code_showing")

    const d = await pairDevice(h)
    h = await h.restart()
    assert.equal(h.storage.devices.list().length, 1)
    const live = await openSocket(h.port, "/v1/live", asDevice(d))
    assert.equal(live.refused, undefined)
    live.ws.close()
    await closedWith(live.ws)

    // Its answer was lost, and then the server started anew: the code is forgotten, but the key is in the list.
    const next = h.wayIn.showPairing()
    assert.ok(next.ok)
    const keys = deviceKeys()
    await join(h, next.shown.code, keys, { appMark: "app-late" })
    h = await h.restart()
    assert.equal((await join(h, next.shown.code, keys, { appMark: "app-late" })).json().cause, "no_code_showing")
    assert.equal((await ask(h.port, { method: "POST", path: "/v1/certificate", ...byKey(keys) })).status, 200)
    await h.stop()
  } finally {
    await t.cleanup()
  }
})
