/** The same request sent twice is done once (PROTOCOL.md §4.2, STORAGE.md §2.5). The clock and the disk are the test's own. */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { createOnce, limits, LOOKS, MESSAGE_TAKEN, ok, refuse, requestDigest, REQUEST_TYPES, type CheckedReply } from "../src/index.ts"
import { fakeStore, request, sample, settle } from "./helpers.ts"

type Obj = Record<string, any>
const DAY = 24 * 60 * 60 * 1000
const done = ok({ done: true, already: false }) as CheckedReply

function setup(known?: Parameters<typeof createOnce>[0]["known"]) {
  const { store, state } = fakeStore()
  const clock = { at: 1_797_238_800_000, now: () => clock.at }
  const notKept: string[] = []
  const once = createOnce({ clock, store, known, onNotKept: (id) => notKept.push(id) })
  let ran = 0
  const send = (v: Obj, reply: CheckedReply | (() => Promise<CheckedReply>) = done, device = "d1") => {
    const r = request(v)
    return once.answer(device, r, requestDigest(r), async () => { ran++; return typeof reply === "function" ? reply() : reply })
  }
  return { once, state, clock, notKept, send, ran: () => ran }
}
const stop = (requestId = "r1", more: Obj = {}) => ({ ...sample("session.stop.request"), requestId, ...more })

describe("a repeat", () => {
  test("gets the first answer, said to be a repeat, and nothing runs", async () => {
    const s = setup()
    assert.deepEqual(await s.send(stop()), { reply: done, repeat: false })
    assert.deepEqual(await s.send(stop(), refuse("gone", "x") as CheckedReply), { reply: done, repeat: true })
    assert.equal(s.ran(), 1)
  })
  test("a refusal is an answer too", async () => {
    const s = setup()
    const gone = refuse("gone", "It has ended.") as CheckedReply
    await s.send(stop(), gone)
    assert.deepEqual(await s.send(stop()), { reply: gone, repeat: true })
  })
  test("server_broke and busy are no outcome: it is tried again", async () => {
    for (const cause of ["server_broke", "busy"] as const) {
      const s = setup()
      await s.send(stop(), refuse(cause, "x", "now") as CheckedReply)
      assert.equal(s.state.entries.length, 0)
      assert.deepEqual(await s.send(stop()), { reply: done, repeat: false }, cause)
    }
  })
  test("the same id with other fields is invalid, and nothing runs", async () => {
    const s = setup()
    await s.send(stop())
    for (const v of [stop("r1", { sessionId: "another" }), { ...sample("session.clear.request"), requestId: "r1" }]) {
      const { reply, repeat } = await s.send(v)
      assert.deepEqual([reply.refused?.cause, repeat], ["invalid", false])
    }
    assert.equal(s.ran(), 1)
  })
  test("another device's same id is another request", async () => {
    const s = setup()
    await s.send(stop())
    assert.equal((await s.send(stop(), done, "d2")).repeat, false)
    assert.equal(s.ran(), 2)
  })
  test("while the first still runs: waits for it and hears the same; if that broke, one of them tries again", async () => {
    const s = setup()
    let finish: (r: CheckedReply) => void = () => {}
    const first = s.send(stop(), () => new Promise((r) => (finish = r)))
    await settle()
    const second = s.send(stop())
    await settle()
    assert.equal(s.ran(), 1)
    finish(done)
    assert.deepEqual([(await first).repeat, (await second).repeat, s.ran()], [false, true, 1])

    const t = setup()
    const broke = t.send(stop(), () => new Promise((r) => (finish = r)))
    await settle()
    const others = [t.send(stop()), t.send(stop())]
    await settle()
    finish(refuse("server_broke", "x", "now") as CheckedReply)
    await broke
    assert.deepEqual((await Promise.all(others)).map((o) => o.repeat).sort(), [false, true])
    assert.equal(t.ran(), 2)
  })
})

describe("a message is known by its own id", () => {
  const message = (requestId: string, more: Obj = {}) => ({ ...sample("message.send.request"), requestId, messageId: "m1", ...more })
  test("one that was taken isn't sent twice, whatever the request's id", async () => {
    const s = setup()
    await s.send(message("r1"))
    assert.equal((await s.send(message("r2"))).repeat, true)
    assert.equal(s.ran(), 1)
    assert.deepEqual(s.state.entries.map((e) => [e.type, e.requestId]), [["message.send", "r1"], [MESSAGE_TAKEN, "m1"]])
  })
  test("one that was refused may be sent anew", async () => {
    const s = setup()
    await s.send(message("r1"), refuse("terminal_has_words", "x") as CheckedReply)
    assert.deepEqual([(await s.send(message("r2"))).repeat, s.ran()], [false, 2])
  })
})

describe("on disk", () => {
  test("before the answer is given; after a restart it is still known", async () => {
    const { store, state } = fakeStore()
    let safe: () => void = () => {}
    const slow = { ...store, add: async (...a: Parameters<typeof store.add>) => { await new Promise<void>((r) => (safe = r)); await store.add(...a) } }
    const clock = { now: () => 1_797_238_800_000 }
    const r = request(stop())
    let given = false
    const answer = createOnce({ clock, store: slow }).answer("d1", r, requestDigest(r), async () => done).then((a) => { given = true; return a })
    await settle()
    assert.equal(given, false)
    safe()
    await answer
    assert.deepEqual(state.dropBefore, [clock.now() - 8 * DAY])
    const again = await createOnce({ clock, store, known: state.entries }).answer("d1", r, requestDigest(r), async () => assert.fail("ran twice"))
    assert.deepEqual(again, { reply: done, repeat: true })
  })
  test("a full disk doesn't make a true answer false: it is given, known in memory, and the owner's log hears the id alone", async () => {
    const s = setup()
    s.state.refuse = true
    assert.deepEqual(await s.send(stop()), { reply: done, repeat: false })
    assert.equal((await s.send(stop())).repeat, true)
    assert.deepEqual(s.notKept, ["r1"])
  })
  test("never what opens something, names an account or was only looked at; each is known in memory", async () => {
    const memoryOnly: [Obj, CheckedReply][] = [
      ...["speech.pass", "sealed.patch.open", "web.open"].map((t): [Obj, CheckedReply] => [sample(`${t}.request`), done]),
      ...LOOKS.map((t): [Obj, CheckedReply] => [sample(`${t}.request`), done]),
      ...["accounts.use", "accounts.remove"].map((t): [Obj, CheckedReply] => [sample(`${t}.request`), { refused: sample(`${t}.answer~needs-confirmation`).refused }]),
    ]
    for (const [v, reply] of memoryOnly) {
      const s = setup()
      await s.send(v, reply)
      assert.deepEqual([s.state.entries.length, (await s.send(v)).repeat], [0, true], v.type)
    }
  })
  test("following is done again each time: the connection that follows is another one", async () => {
    for (const t of ["changes.follow", "changes.unfollow", "chat.follow", "chat.unfollow"]) {
      const s = setup()
      await s.send(sample(`${t}.request`))
      assert.deepEqual([(await s.send(sample(`${t}.request`))).repeat, s.ran(), s.state.entries.length], [false, 2, 0], t)
    }
  })
  test("what only looks is a request of ours, and nothing that asks for a yes", () => {
    for (const t of LOOKS) {
      assert.ok(REQUEST_TYPES.includes(t), t)
      assert.doesNotMatch(t, /\.(start|stop|put|change|push|bring|discard|remove|save|answer|send)$/, t)
    }
  })
})

describe("not kept without end", () => {
  test("eight days, and not longer", async () => {
    const s = setup()
    await s.send(stop())
    s.clock.at += 8 * DAY - 1
    assert.equal((await s.send(stop())).repeat, true)
    s.clock.at += 1
    assert.equal((await s.send(stop())).repeat, false)
  })
  test("so many for a device, the oldest going first", async () => {
    const s = setup()
    const r = request(stop())
    const digest = requestDigest(r)
    const n = limits.REMEMBERED_PER_DEVICE_MAX
    for (let i = 0; i <= n; i++) await s.once.answer("d1", { ...r, requestId: `r${i}` }, digest, async () => done)
    const ask = async (i: number) => (await s.once.answer("d1", { ...r, requestId: `r${i}` }, digest, async () => done)).repeat
    assert.deepEqual([await ask(1), await ask(n), await ask(0)], [true, true, false])
  })
  test("of what was only looked at no more than a frame of ours holds, the oldest going first", async () => {
    const s = setup()
    const page = { ok: { text: "x".repeat(limits.REMEMBERED_LOOKS_MAX_CHARS / 2 - 1000) } } as CheckedReply
    const look = (requestId: string) => s.send({ ...sample("files.open.request"), requestId }, page)
    for (const id of ["a", "b", "c"]) await look(id)
    assert.deepEqual([(await look("c")).repeat, (await look("b")).repeat, (await look("a")).repeat], [true, true, false])
  })
  test("nothing of a removed device, also of what was still running when it was removed", async () => {
    const s = setup()
    await s.send(stop("r1"))
    await s.send(stop("r1"), done, "d2")
    let finish: (r: CheckedReply) => void = () => {}
    const running = s.send(stop("r2"), () => new Promise((r) => (finish = r)))
    await settle()
    await s.once.forget("d1")
    finish(done)
    assert.deepEqual((await running).reply, done)
    assert.deepEqual(s.state.entries.map((e) => e.deviceId), ["d2"])
    assert.equal((await s.send(stop("r1"))).repeat, false)
  })
})
