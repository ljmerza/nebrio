/**
 * A message sent to a conversation that was cleared a moment ago goes into the new one (PROTOCOL §6.3), also while the server still knows the
 * terminal as the old one's or the new one not at all: kept, typed in order once the terminal shows the new one, and given back if it never does.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { CLEAR_WAIT_MS, FOLLOW_CLEARED_MS } from "../src/numbers.ts"
import { resolveForSend, whichSession } from "../src/resolve.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, FakeSessions, flush, refusal, until } from "./helpers/world.ts"

const OLD = "0a1b2c3d-1111-4aaa-8bbb-000000000001"
const NEW = "0a1b2c3d-2222-4aaa-8bbb-000000000002"
const THIRD = "0a1b2c3d-3333-4aaa-8bbb-000000000003"
const T = "t-orchard"

interface World {
  rig: Rig
  typist: FakeTypist
  send(messageId: string, text: string): Promise<Record<string, any>>
  /** The terminal shows this session from now on. */
  shows(id: string): void
}
/** The old session runs in the held terminal, and its clear is recorded. `known`: the new one is heard of already, though not in that terminal. */
async function cleared(known: boolean, run: (w: World) => Promise<void>): Promise<void> {
  const typist = new FakeTypist()
  const rig = await makeRig({ manual: true, typist: (stillShows) => ((typist.stillShows = stillShows), typist) })
  try {
    rig.sessions.add(OLD, { terminalId: T })
    if (known) rig.sessions.add(NEW, { pid: 7 })
    rig.sessions.moves.set(OLD, { to: NEW, how: "cleared", old: "still_there", at: rig.clock.now() })
    rig.server.desk.follow(OLD, NEW)
    await run({
      rig, typist,
      send: (messageId, text) => rig.app.request("message.send", { sessionId: OLD, messageId, text, attachments: [] }),
      shows(id) {
        for (const k of rig.sessions.list()) if (k.terminalId === T) rig.sessions.set(k.id, (x) => void delete x.terminalId)
        if (rig.sessions.get(id)) rig.sessions.set(id, (k, s) => ((k.terminalId = T), void (s.control = "types")))
        else rig.sessions.add(id, { terminalId: T })
      },
    })
  } finally {
    await rig.close()
  }
}
const words = (typist: FakeTypist) => typist.said.map((s) => s.text)

for (const known of [true, false]) {
  const which = known ? "known, but not in the terminal" : "not known yet"
  test(`VS-23: while the new session is ${which}, messages for the old one are kept for the new one and typed in order once the terminal shows it; asked again, nothing is typed twice`, { timeout: 60_000 }, () => cleared(known, async ({ rig, typist, send, shows }) => {
    for (const [id, text] of [["m-1", "what changed in the orchard"], ["m-2", "and the shed"]] as const) {
      const a = await send(id, text)
      assert.deepEqual([a.ok?.delivered, a.ok?.sessionId], ["kept", NEW], JSON.stringify(a))
    }
    assert.deepEqual(rig.storage.kept.list(NEW).map((m) => m.queued.messageId), ["m-1", "m-2"])
    assert.equal(rig.storage.kept.list(OLD).length, 0)
    if (known) assert.deepEqual(rig.sessions.get(NEW)!.summary.queue.map((q) => q.where), ["kept_by_server", "kept_by_server"])
    await rig.time!.advance(CLEAR_WAIT_MS / 2)
    assert.deepEqual(typist.said, [], "nothing typed while the terminal is the old session's")
    shows(NEW)
    await until(() => typist.said.length === 2 && rig.sessions.get(NEW)!.summary.queue.length === 0)
    assert.deepEqual(words(typist), ["what changed in the orchard", "and the shed"])
    assert.equal(rig.sessions.get(NEW)!.summary.queue.length, 0)
    assert.equal(rig.app.events("message_returned").length, 0)
    assert.equal((await send("m-1", "what changed in the orchard")).ok?.sessionId, NEW)
    assert.equal(typist.said.length, 2)
  }))

  test(`VS-23: while the new session is ${which}, a terminal that shows a third one refuses busy at once; nothing is kept or typed`, { timeout: 60_000 }, () => cleared(known, async ({ rig, typist, send, shows }) => {
    shows(THIRD)
    const r = refusal(await send("m-3", "not for the third"))
    assert.deepEqual([r.cause, r.retry], ["busy", "later"])
    assert.equal(rig.storage.kept.list().length, 0)
    await rig.time!.advance(CLEAR_WAIT_MS)
    assert.deepEqual(typist.said, [])
  }))

  test(`VS-26: while the new session is ${which}, and never shows up in time, the message comes back with its words; nothing is typed then or later, nor is it logged`, { timeout: 60_000 }, () => cleared(known, async ({ rig, typist, send, shows }) => {
    assert.equal((await send("m-4", "the plums are ripe")).ok?.delivered, "kept")
    // Somebody else's meanwhile: still nothing.
    if (known) shows(THIRD)
    await rig.time!.advance(CLEAR_WAIT_MS)
    const back = await rig.app.waitFor((f) => f.type === "message_returned")
    assert.deepEqual([back.messageId, back.sessionId, back.text], ["m-4", NEW, "the plums are ripe"])
    assert.ok(back.says.length > 0)
    assert.equal(rig.storage.kept.list().length, 0)
    shows(NEW)
    await flush()
    assert.deepEqual(typist.said, [])
    assert.ok(!rig.log.text().includes("plums"))
  }))
}

test("an app that stands on the new session already writes to it by its own id before anybody here knows it: kept, and typed once it is there", { timeout: 60_000 }, () => cleared(false, async ({ rig, typist, shows }) => {
  const a = await rig.app.request("message.send", { sessionId: NEW, messageId: "m-6", text: "first of the new", attachments: [] })
  assert.deepEqual([a.ok?.delivered, a.ok?.sessionId], ["kept", NEW], JSON.stringify(a))
  shows(NEW)
  await until(() => typist.said.length === 1)
  assert.deepEqual(words(typist), ["first of the new"])
}))

test("the same message by the new session's id and again by the old one's, before the first is through: typed once, answered twice", { timeout: 60_000 }, () => cleared(true, async ({ rig, typist, shows }) => {
  shows(NEW)
  let go = (): void => {}
  const typing = new Promise<void>((begun) => (typist.during = () => (begun(), new Promise<void>((r) => (go = r)))))
  // Straight to the desk: the server's core would give the second the answer of the first before it got here.
  const send = async (sessionId: string) => rig.server.handlers["message.send"]!({ type: "message.send", requestId: `r-${sessionId}`, sessionId, messageId: "m-7", text: "pick the medlars", attachments: [] }, { deviceId: DEVICES.pixel } as never)
  const first = send(NEW)
  await typing
  typist.during = undefined
  const second = send(OLD)
  await flush()
  go()
  assert.deepEqual(await first, { ok: { delivered: "typed", sessionId: NEW, missing: [] } })
  assert.deepEqual(await second, await first)
  assert.deepEqual(words(typist), ["pick the medlars"])
}))

test("a message kept for a new session nobody knows yet can be taken back by the old session's id", { timeout: 60_000 }, () => cleared(false, async ({ rig, typist, send, shows }) => {
  assert.equal((await send("m-5", "the gate is open")).ok?.delivered, "kept")
  const r = await rig.app.request("queue.remove", { sessionId: OLD, messageId: "m-5" })
  assert.equal(r.ok?.text, "the gate is open", JSON.stringify(r))
  assert.equal(rig.storage.kept.list().length, 0)
  shows(NEW)
  await flush()
  assert.deepEqual(typist.said, [])
}))

test("which session a request means: a clear is followed by what follows clears, for two minutes, also while the old one is listed; a copy leaves the old one to write to", () => {
  assert.equal(FOLLOW_CLEARED_MS, 2 * 60_000)
  const s = new FakeSessions()
  const at = 1_000_000
  const now = (t: number) => ({ now: () => t })
  const id = (r: { kind: string; id?: string }) => [r.kind, r.id]
  s.add(OLD)
  s.moves.set(OLD, { to: NEW, how: "cleared", old: "still_there", at })
  assert.deepEqual(id(resolveForSend(s, now(at + 1), OLD)), ["follows", NEW], "nobody knows the new one yet")
  assert.deepEqual(id(resolveForSend(s, now(at + 1), NEW)), ["follows", NEW], "nor by its own id")
  assert.deepEqual(id(resolveForSend(s, now(at + FOLLOW_CLEARED_MS), NEW)), ["gone", undefined])
  assert.deepEqual(id(resolveForSend(s, now(at + FOLLOW_CLEARED_MS), OLD)), ["here", OLD])
  s.add(NEW)
  for (const resolved of [resolveForSend(s, now(at + 1), OLD), whichSession(s, now(at + FOLLOW_CLEARED_MS - 1), OLD, { followCleared: true })]) assert.deepEqual(id(resolved), ["here", NEW])
  assert.deepEqual(id(whichSession(s, now(at + 1), OLD, { followCleared: false })), ["here", OLD], "a request that doesn't follow clears")
  assert.deepEqual(id(whichSession(s, now(at + FOLLOW_CLEARED_MS), OLD, { followCleared: true })), ["here", OLD])
  s.add(THIRD)
  s.moves.set(THIRD, { to: NEW, how: "copied", old: "still_there", at })
  assert.deepEqual(id(resolveForSend(s, now(at + 1), THIRD)), ["here", THIRD])
  s.remove(NEW)
  assert.deepEqual(id(resolveForSend(s, now(at + 1), THIRD)), ["here", THIRD])
})
