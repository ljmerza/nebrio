/**
 * Opening a connection, keeping it alive and ending it (PROTOCOL.md §3.1, §3.6): who has to act says the code.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok } from "../../codec/src/index.ts"
import { assertSamePicture, FakeTime, fieldsOf, OWNER, PHONE, sample, session, settle, testServer, THIEF } from "./helpers.ts"

const MIB = 1024 * 1024
const closing = (s: ReturnType<typeof testServer>) => s.problems.filter((p) => p.kind === "connection_closed").map((p) => [p.code, p.why])

describe("hello", () => {
  it("anything else as the first frame closes 1011: it is neither done nor answered, and a hello after it comes too late", async () => {
    let ran = 0
    const first: [unknown, string][] = [
      [{ type: "session.stop", requestId: "r-1", sessionId: "secret" }, "request_before_hello"],
      [{ type: "session.stop", requestId: "r-1", sessionId: 5 }, "refused_before_hello"],
      [{ type: "tick", at: 1 }, "tick_before_hello"],
      ["{ secret", ""],
      [{ type: "hello", app: "secret" }, ""],
      [new Uint8Array([0xff, 0xfe]), ""],
    ]
    for (const [frame, why] of first) {
      const s = testServer({ handlers: { "session.stop": async () => (ran++, ok({ done: true, already: false })) } })
      const app = s.app()
      app.end.frame(typeof frame === "string" || frame instanceof Uint8Array ? frame : JSON.stringify(frame))
      app.hello()
      await settle()
      assert.deepEqual([app.socket.closedWith, app.socket.sent.length, ran, s.core.connections(), s.time.pending], [1011, 0, 0, 0, 0], JSON.stringify(frame))
      const [dropped, closed] = s.problems
      assert.ok(dropped.kind === "frame_dropped" && dropped.beforeHello && (why === "" || dropped.why === why), JSON.stringify(dropped))
      assert.deepEqual([closed, s.problems.length], [{ kind: "connection_closed", code: 1011, why: "not_hello", seq: 0 }, 2])
      assert.ok(!JSON.stringify(s.problems).includes("secret"))
    }
  })

  it("one over 1 MiB closes 1009 before hello too: it isn't read at all", () => {
    const s = testServer()
    const app = s.app()
    app.send(`{"type":"hello","x":"${"a".repeat(MIB)}"}`)
    assert.equal(app.socket.closedWith, 1009)
  })

  it("CS-24: none within 12 seconds closes 4130", async () => {
    const s = testServer()
    const app = s.app()
    await s.time.advance(11_999)
    assert.equal(app.open, true)
    await s.time.advance(1)
    assert.deepEqual([app.socket.closedWith, app.socket.sent.length, closing(s)], [4130, 0, [[4130, "no_hello"]]])
    assert.equal(s.time.pending, 0)
  })

  it("another protocol number closes 4320, and nothing is sent", () => {
    for (const protocol of [0, 2, 3]) {
      const s = testServer()
      const app = s.app().hello(protocol)
      assert.deepEqual([app.socket.closedWith, app.socket.sent.length, s.core.connections()], [4320, 0, 0], String(protocol))
    }
  })

  it("a second one on a live connection is passed over: no second snapshot, still open", () => {
    const s = testServer()
    const app = s.app().hello().hello()
    app.hello(2)
    assert.deepEqual([app.events.length, app.open], [1, true])
  })
})

describe("ticks", () => {
  const say = (s: ReturnType<typeof testServer>, on: boolean) => s.core.picture.setSettings({ ...s.core.picture.view().settings, allowedFolders: on ? [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] : [] })

  it("one goes with the server's clock after 40 s in which nothing else did, and none while events flow", async () => {
    const s = testServer()
    const app = s.app().hello()
    const beat = async (ms: number) => {
      await s.time.advance(ms)
      app.send("{") // heard, and asks nothing
    }
    await beat(39_999)
    assert.equal(app.ticks.length, 0)
    await beat(1)
    assert.deepEqual(app.ticks, [{ type: "tick", at: s.time.now() }])
    for (let i = 0; i < 5; i++) {
      await beat(30_000)
      say(s, i % 2 === 0)
    }
    assert.equal(app.ticks.length, 1)
    await beat(40_000)
    assert.equal(app.ticks.length, 2)
  })

  it("an app that asks after a silence hears at once", async () => {
    const s = testServer()
    const app = s.app().hello()
    await s.time.advance(1_000)
    app.send({ type: "tick", at: 1 })
    assert.equal(app.ticks.length, 1)
  })

  it("one that asks while the server speaks hears within a second, by an event or else by a tick, and never more than one a second", async () => {
    const s = testServer()
    const app = s.app().hello()
    await s.time.advance(400)
    app.send({ type: "tick", at: 1 })
    assert.equal(app.ticks.length, 0, "it was spoken to a moment ago")
    await s.time.advance(599)
    assert.equal(app.ticks.length, 0)
    await s.time.advance(1)
    assert.equal(app.ticks.length, 1, "a second after the last thing sent")
    await s.time.advance(300)
    app.send({ type: "tick", at: 1 })
    say(s, true)
    await s.time.advance(5_000)
    assert.equal(app.ticks.length, 1, "the event was the answer")
    for (let i = 0; i < 100; i++) {
      app.send({ type: "tick", at: 1 })
      await s.time.advance(100)
    }
    assert.ok(app.ticks.length <= 12, `${app.ticks.length} ticks in ten seconds`)
  })

  it("CS-24: 90 s without a word from the app close 4130; anything heard keeps it open", async () => {
    const s = testServer()
    const app = s.app().hello()
    await s.time.advance(80_000)
    app.send("{ not a frame")
    await s.time.advance(89_999)
    assert.equal(app.open, true)
    await s.time.advance(1)
    assert.deepEqual([app.socket.closedWith, closing(s), s.core.connections(), s.time.pending], [4130, [[4130, "silent"]], 0, 0])
  })

  it("the clock is set back an hour: the ticks go on, and a silent app is still noticed", async () => {
    const s = testServer()
    const app = s.app().hello()
    await s.time.advance(10_000)
    s.time.setBack(3_600_000)
    await s.time.advance(80_000)
    assert.ok(app.ticks.length >= 1, "it hears something within 80 s")
    assert.equal(app.open, true)
    await s.time.advance(90_000)
    assert.equal(app.socket.closedWith, 4130)
  })

  it("an app that beats as it should stays connected for an hour, on some 90 frames each way", async () => {
    const s = testServer()
    const app = s.app().hello().alive(s.time)
    await s.time.advance(3_600_000)
    assert.equal(app.open, true)
    assert.ok(app.ticks.length >= 89 && app.ticks.length <= 181, `${app.ticks.length}`)
  })
})

describe("a slow connection", () => {
  it("more than 6 MiB waiting closes 4120; nobody waits for it", async () => {
    const s = testServer()
    const slow = s.app().hello()
    const fine = s.app(OWNER).hello()
    slow.socket.queued = 6 * MIB
    s.core.picture.setSession(session("s-1"))
    assert.equal(slow.open, true, "6 MiB is still allowed")
    slow.socket.queued++
    s.core.picture.setSession(session("s-2"))
    assert.deepEqual([slow.socket.closedWith, fine.open, closing(s)], [4120, true, [[4120, "too_far_behind"]]])
    s.core.picture.setSession(session("s-3"))
    assertSamePicture(s, fine)
  })

  it("one that falls behind while there is nothing to send is noticed at the next beat", async () => {
    const s = testServer()
    const app = s.app().hello()
    app.socket.queued = 6 * MIB + 1
    await s.time.advance(40_000)
    assert.equal(app.socket.closedWith, 4120)
  })
})

describe("ending", () => {
  it("a stopping server closes every connection 4110, those waiting for hello too, and later ones at once", async () => {
    const s = testServer()
    const [live, waiting] = [s.app().hello(), s.app()]
    s.core.stop()
    const late = s.app().hello()
    assert.deepEqual([live, waiting, late].map((a) => a.socket.closedWith), [4110, 4110, 4110])
    assert.equal(late.socket.sent.length, 0)
    await settle()
    assert.equal(s.time.pending, 0, "nothing goes on running")
  })

  it("a frame from the app over 1 MiB closes 1009; one of just 1 MiB is read", () => {
    const s = testServer()
    const app = s.app().hello()
    const frame = (bytes: number) => {
      const bare = JSON.stringify({ type: "tick", at: 1, x: "" })
      return JSON.stringify({ type: "tick", at: 1, x: "a".repeat(bytes - bare.length) })
    }
    app.send(frame(MIB))
    assert.equal(app.open, true)
    app.send(frame(MIB + 1))
    assert.deepEqual([app.socket.closedWith, closing(s)], [1009, [[1009, "too_large"]]])
  })

  it("an answer over 4 MiB is neither cut nor sent: 1011, and the owner's log says why; asked again, it is tried again", async () => {
    let ran = 0
    const entry = (i: number) => ({ kind: "reply", id: `e${i}`, order: i, markdown: "a".repeat(90_000), writing: false })
    const page = { ...(sample("chat.page.answer").ok as object), entries: Array.from({ length: 50 }, (_, i) => entry(i)) }
    const s = testServer({ handlers: { "chat.page": async () => (ran++, { ok: page }) as never } })
    const app = s.app().hello()
    app.request("chat.page", fieldsOf("chat.page.request"), "r-1")
    await s.core.idle()
    assert.deepEqual([app.socket.closedWith, closing(s), app.socket.sent.length], [1011, [[1011, "too_large"]], 1])
    const again = s.app().hello()
    again.request("chat.page", fieldsOf("chat.page.request"), "r-1")
    await s.core.idle()
    assert.equal(ran, 2)
  })

  it("a snapshot over 4 MiB closes 1011 in the same way, and never goes out half", () => {
    const s = testServer()
    for (let i = 0; i < 1_900; i++) s.core.picture.setSession(session(`s-${i}`, { project: { folder: `/${"a".repeat(1_500)}`, name: "a", folderAccess: "open" } }))
    const app = s.app().hello()
    assert.deepEqual([app.socket.closedWith, app.socket.sent.length, closing(s)], [1011, 0, [[1011, "too_large"]]])
  })

  it("CS-58: when something breaks in the core it closes 1011, and the log has no word of it", () => {
    const s = testServer({
      hooks: {
        snapshotStep: () => {
          throw new Error("secret words")
        },
      },
    })
    const app = s.app().hello()
    assert.equal(app.socket.closedWith, 1011)
    assert.ok(!JSON.stringify(s.problems).includes("secret"))
  })

  it("CS-6: closed from outside (4210, 4220, 4230, 4310, 4330, or the network): the core lets go, and frames after it are passed over", async () => {
    for (const code of [4210, 4220, 4230, 4310, 4330, 1006]) {
      const s = testServer()
      const app = s.app().hello()
      app.socket.drop(code)
      app.send({ type: "tick", at: 1 })
      app.end.closed(code) // told twice by mistake: harmless
      assert.deepEqual([s.core.connections(), closing(s), s.time.pending], [0, [[code, "by_way_in"]], 0])
    }
  })

  it("frames that can't be read are dropped without closing; the log has only why", async () => {
    const s = testServer()
    const app = s.app().hello()
    app.send("{ secret")
    app.end.frame(new Uint8Array([0xff, 0xfe]))
    app.send({ type: "session.stop", sessionId: "secret" }) // no requestId to answer to
    await settle()
    assert.deepEqual([app.open, s.problems.length, JSON.stringify(s.problems).includes("secret")], [true, 3, false])
  })
})

describe("the clock's time zone", () => {
  it("goes out as server_changed within a minute of a change; one that can't be told is left out, and said once in the log", async () => {
    const time = new FakeTime()
    let zone: string | undefined = "Europe/London"
    const s = testServer({ clock: { now: time.now, timeZone: () => zone }, time })
    const app = s.app().hello().alive(time)
    const shown = () => (app.view().server as { timeZone?: string }).timeZone
    assert.equal(shown(), "Europe/London")
    zone = "Asia/Kolkata"
    await time.advance(60_000)
    assert.equal(shown(), "Asia/Kolkata")
    zone = "somewhere secret"
    await time.advance(180_000)
    const told = s.problems.filter((p) => p.kind === "time_zone_unknown")
    assert.deepEqual([told.length, JSON.stringify(s.problems).includes("secret")], [1, false])
    assertSamePicture(s, app)
  })
})

describe("many connections", () => {
  it("each of a hundred gets every change in order, with no gap, and ends with the server's picture", async () => {
    const s = testServer()
    const apps = Array.from({ length: 100 }, (_, i) => s.app([PHONE, OWNER, THIEF][i % 3]).hello())
    for (let i = 0; i < 30; i++) {
      s.core.picture.setSession(session(`s-${i % 7}`, { refusedCalls: i }))
      if (i % 10 === 0) s.core.picture.removeSession(`s-${(i + 3) % 7}`, { why: "ended" })
      if (i % 5 === 0) s.core.tell({ type: "ask_settled", sessionId: "x", askId: `a${i}`, settled: { outcome: "refused", by: "computer", at: i } })
    }
    await s.time.advance(2_000)
    for (const app of apps) {
      assert.deepEqual([app.gap, app.lastSeq], [false, apps[0].lastSeq])
      assertSamePicture(s, app)
    }
  })
})
