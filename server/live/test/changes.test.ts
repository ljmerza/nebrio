/**
 * Following a target's changes (PROTOCOL.md §10.1): whole views, only to the connection that follows, at most every 2 s, at most four
 * at once, and nothing after the end.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { WriteError, ok, type ChangesTarget, type ChangesView } from "../../codec/src/index.ts"
import { assertSameMeaning } from "../../codec/src/testing/index.ts"
import type { ChangesFollow } from "../src/index.ts"
import { builtServer, causeOf, gate, OWNER, sample, serves, SESSION, without, type FakeApp, type Json } from "./helpers.ts"

const ONE: ChangesTarget = { kind: "session", sessionId: SESSION }
const folder = (n: number): ChangesTarget => ({ kind: "folder", folder: `/p/${n}` })
const changed = (a: FakeApp) => a.of("changes_changed")

/** A stand-in for the files piece: follows through the core, and keeps every follow it was given. `n` makes one view differ from another. */
function files(o: { before?: number; refuse?: boolean } = {}) {
  const follows: ChangesFollow[] = []
  const ended: string[] = []
  const base = sample("changes_changed").view as Json
  const view = (target: ChangesTarget, n = 0, readAt = 1): ChangesView => ({ ...base, target, readAt, places: n % 2 ? [] : base.places }) as never
  const s = builtServer({
    handlers: {
      ...serves("changes.follow", async (req, ctx) => {
        const target = req.target as ChangesTarget
        const f = ctx.followChanges(target, view(target))
        if (!f) return { refused: { cause: "wait_first", says: "Four are followed already.", retry: "later" } }
        if (!follows.includes(f)) {
          follows.push(f)
          f.onEnd(() => ended.push(JSON.stringify(target)))
        }
        if (o.before !== undefined) f.put(view(target, o.before))
        return o.refuse ? { refused: { cause: "gone", says: "x", retry: "no" } } : ok(view(target))
      }),
      ...serves("changes.unfollow", async (req, ctx) => ok({ done: true, already: !ctx.unfollowChanges(req.target as ChangesTarget) })),
    },
  })
  const follow = async (app: FakeApp, target = ONE) => causeOf(await app.ask("changes.follow", { target }))
  return { s, follows, ended, view, follow }
}

describe("who hears it", () => {
  it("changes_changed: the connection that follows and no other, not even another of the same device", async () => {
    const { s, follows, view, follow } = files()
    const [a, b, c] = [s.app().hello(), s.app().hello(), s.app(OWNER).hello()]
    await follow(a)
    await s.time.advance(2_000)
    follows[0].put(view(ONE, 1))
    assert.deepEqual([a, b, c].map((x) => [changed(x).length, x.gap]), [[1, false], [0, false], [0, false]])
    assertSameMeaning(without(changed(a)[0], "seq"), { type: "changes_changed", target: ONE, view: view(ONE, 1) })
    assert.deepEqual([follows[0].connectionId, follows[0].deviceId], [a.socket.connectionId, a.deviceId])
  })

  it("what is put before the answer comes after it; a refused follow ends unused", async () => {
    const { s, follow } = files({ before: 1 })
    const app = s.app().hello()
    await follow(app)
    await s.time.advance(2_000)
    assert.deepEqual(app.socket.sent.map((t) => (JSON.parse(t) as Json).type).slice(-2), ["answer", "changes_changed"])
    const no = files({ before: 1, refuse: true })
    const other = no.s.app().hello()
    assert.equal(await no.follow(other), "gone")
    await no.s.time.advance(5_000)
    assert.deepEqual([changed(other).length, no.follows[0].open, no.ended.length], [0, false, 1])
  })
})

describe("how often, and what", () => {
  it("one that hasn't changed (its reading time aside) isn't sent; the others at most every 2 s, the latest", async () => {
    const { s, follows, view, follow } = files()
    const app = s.app().hello()
    await follow(app)
    follows[0].put(view(ONE, 0, 9))
    await s.time.advance(10_000)
    assert.equal(changed(app).length, 0)
    follows[0].put(view(ONE, 1))
    assert.equal(changed(app).length, 1, "the first in a while at once")
    for (const [n, at] of [[0, 2], [1, 3], [0, 4]]) follows[0].put(view(ONE, n, at))
    await s.time.advance(1_999)
    assert.equal(changed(app).length, 1)
    await s.time.advance(1)
    assert.deepEqual([changed(app).length, (changed(app)[1].view as Json).readAt], [2, 4])
    follows[0].put(view(ONE, 1))
    follows[0].put(view(ONE, 0)) // back to what the app holds
    await s.time.advance(5_000)
    assert.equal(changed(app).length, 2)
  })

  it("the clock is set back an hour: the next view doesn't wait the hour out", async () => {
    const { s, follows, view, follow } = files()
    const app = s.app().hello()
    await follow(app)
    s.time.setBack(3_600_000)
    follows[0].put(view(ONE, 1))
    await s.time.advance(2_000)
    assert.equal(changed(app).length, 1)
  })

  it("NS-4, NS-5: a view of another target, a closed file with its counts, or a line with a hidden character is refused, and nothing is sent", async () => {
    const { s, follows, view, follow } = files()
    const app = s.app().hello()
    await follow(app)
    await s.time.advance(3_000)
    const broken = (change: (place: Json) => void) => {
      const v = structuredClone(view(ONE)) as unknown as Json
      change((v.places as Json[])[0])
      return v as unknown as ChangesView
    }
    const wrong = [
      view(folder(1)),
      broken((p) => void ((p.whoChanged as Json[]).find((f) => f.closed === true)!.added = 3)),
      broken((p) => void (p.access = "closed")),
      broken((p) => void (((p.commits as Json[])[0].firstLine as Json).text = "approved \u202e")),
      { target: ONE } as never,
    ]
    for (const v of wrong) assert.throws(() => follows[0].put(v), (e) => e instanceof WriteError && !e.message.includes("approved"))
    await s.time.advance(3_000)
    assert.equal(changed(app).length, 0)
  })

  it("at most four targets for a connection: the fifth is wait_first, one already followed isn't counted again, and an unfollow makes room", async () => {
    const { s, follow } = files()
    const app = s.app().hello()
    for (let i = 0; i < 4; i++) assert.equal(await follow(app, folder(i)), "ok")
    assert.equal(await follow(app, folder(4)), "wait_first")
    assert.equal(await follow(app, folder(0)), "ok")
    assert.equal(await follow(s.app().hello(), folder(4)), "ok", "each connection has its own four")
    await app.ask("changes.unfollow", { target: folder(1) })
    assert.equal(await follow(app, folder(4)), "ok")
  })

  it("following again gives the same follow; the view it was answered with counts as what the app holds", async () => {
    const { s, follows, view, follow, ended } = files()
    const app = s.app().hello()
    await follow(app)
    await s.time.advance(3_000)
    follows[0].put(view(ONE, 1))
    follows[0].put(view(ONE, 0)) // waits
    await follow(app)
    assert.deepEqual([follows.length, follows[0].open, ended], [1, true, []])
    follows[0].put(view(ONE, 0))
    await s.time.advance(5_000)
    assert.equal(changed(app).length, 1, "the answer had it already")
    follows[0].put(view(ONE, 1))
    assert.equal(changed(app).length, 2)
  })
})

describe("the end of it", () => {
  it("CS-6: an unfollow, its piece, or the connection's end: whoever feeds it is told once, what waited is dropped, and nothing more is sent", async () => {
    for (const how of ["connection", "piece", "unfollow"]) {
      const { s, follows, view, follow, ended } = files()
      const app = s.app().hello()
      await follow(app)
      await s.time.advance(2_000)
      follows[0].put(view(ONE, 1))
      follows[0].put(view(ONE, 0))
      if (how === "unfollow") assert.deepEqual((await app.ask("changes.unfollow", { target: ONE })).ok, { done: true, already: false })
      else if (how === "piece") follows[0].end()
      else app.socket.drop()
      follows[0].put(view(ONE, 0))
      await s.time.advance(5_000)
      assert.deepEqual([changed(app).length, follows[0].open, ended.length], [1, false, 1], how)
      if (how === "unfollow") assert.deepEqual((await app.ask("changes.unfollow", { target: ONE })).ok, { done: true, already: true })
    }
  })

  it("a follow that comes back after its request's time was up is ended: the app was told that it failed", async () => {
    let late: ChangesFollow | null = null
    const { wait, open } = gate()
    const { view } = files()
    const s = builtServer({ handlers: serves("changes.follow", async (_r, ctx) => (await wait, (late = ctx.followChanges(ONE, view(ONE))), ok(view(ONE)))) })
    const app = s.app().hello()
    app.request("changes.follow", { target: ONE }, "r-1")
    await s.time.advance(9_000)
    open()
    await s.time.advance(1)
    assert.deepEqual([causeOf(app.answerTo("r-1")), (late as ChangesFollow | null)?.open], ["server_broke", false])
  })
})
