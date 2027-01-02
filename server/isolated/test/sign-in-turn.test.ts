/**
 * Nobody keeps the way to the maker's sign-in for good (SAFETY TS-108, DESIGN §10.22). Two minutes at most, silence
 * loses it, and one that was refused comes before the one that had it.
 */
import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import tls from "node:tls"
import type net from "node:net"
import { SignInTurn, TURN_FIRST_MS } from "../../box/src/door/turn.ts"
import { SIGN_IN_AFTER_MS, SIGN_IN_SILENCE_MS, SIGN_IN_TURN_MS } from "../../box/src/values.ts"
import type { DoorOptions } from "../../box/src/door/door.ts"
import type { Kind } from "../../box/src/door/maker.ts"
import { SAYS } from "../../box/src/words.ts"
import { handClock } from "../../box/test/helpers/clock.ts"
import { line, makeLab, rest, type Lab } from "../../box/test/helpers/lab.ts"
import { until } from "./helpers/world.ts"

const PLATFORM = "platform.claude.com"
/** The door let go of it: this side sees its end. */
const anyClosed = (...all: net.Socket[]) => all.some((s) => s.destroyed || s.readableEnded)
const go = (sock: string) => line(sock, { t: "connect", to: PLATFORM, port: 443 })

test("TS-108: one that talks on without end is cut when its two minutes are over and another asks, and that one has it 3 s later", () => {
  assert.equal(SIGN_IN_TURN_MS, 120_000)
  const h = handClock()
  const turn = new SignInTurn(() => h.clock.now())
  const [a, b] = [{}, {}]
  let cut = 0
  const one = turn.take(a)!
  one.cut = () => void cut++
  for (let i = 0; i < 11; i++) {
    h.move(10_000)
    assert.equal(one.said(), true)
    assert.equal(turn.take(b), null)
  }
  h.move(9_999)
  assert.equal(one.said(), true)
  h.move(1)
  assert.equal(turn.take(b), null, "what it was given last is on its way to the file")
  assert.equal(cut, 1)
  assert.equal(one.said(), false)
  assert.equal(turn.take(a), null, "it comes again at once: others wait")
  h.move(SIGN_IN_AFTER_MS)
  assert.equal(turn.take(a), null)
  assert.ok(turn.take(b))
})

test("TS-108: a new connection doesn't begin the two minutes anew, however often it comes again", () => {
  const h = handClock()
  const turn = new SignInTurn(() => h.clock.now())
  const [a, b] = [{}, {}]
  const cuts: number[] = []
  let last = turn.take(a)!
  for (let i = 0; i < 30; i++) {
    h.move(4_000)
    const next = turn.take(a)!
    assert.ok(next, `${i}`)
    next.cut = () => void cuts.push(i)
    last.over(true)
    last = next
  }
  // Nobody else was there: it had the way for as long as it liked. The first other one that asks finds its time over.
  assert.equal(turn.take(b), null)
  assert.deepEqual(cuts, [29])
  h.move(SIGN_IN_AFTER_MS)
  assert.ok(turn.take(b))
})

test("TS-108: whoever was refused comes before the one that had it last, and keeps that place only for a while", () => {
  const h = handClock()
  const turn = new SignInTurn(() => h.clock.now())
  const [a, b, c] = [{}, {}, {}]
  const one = turn.take(a)!
  assert.equal(turn.take(b), null)
  assert.equal(turn.take(a), null, "no further connection either, once somebody waits")
  one.over(true)
  h.move(SIGN_IN_AFTER_MS)
  assert.equal(turn.take(a), null)
  // One that never had it isn't held up by the one that waits.
  const three = turn.take(c)!
  assert.ok(three)
  three.over(true)
  h.move(SIGN_IN_AFTER_MS)
  const two = turn.take(b)!
  assert.ok(two)
  // a was refused as well meanwhile, so now b is behind it.
  two.over(true)
  h.move(SIGN_IN_AFTER_MS)
  assert.equal(turn.take(b), null)
  assert.ok(turn.take(a))

  // One that waits and never comes back holds the other up for so long, and one that ended not at all.
  for (const gone of [false, true]) {
    const t2 = new SignInTurn(() => h.clock.now())
    const [x, y] = [{}, {}]
    const w = t2.take(x)!
    assert.equal(t2.take(y), null)
    w.over(true)
    if (gone) t2.dropHold(y)
    h.move(SIGN_IN_AFTER_MS + (gone ? 0 : TURN_FIRST_MS - 1))
    assert.equal(t2.take(x) !== null, gone)
    h.move(1)
    assert.ok(t2.take(x))
  }
})

test("TS-108: one that lost its turn by silence may still hear an answer, but says nothing more there", () => {
  const h = handClock()
  const turn = new SignInTurn(() => h.clock.now())
  const [a, b] = [{}, {}]
  const one = turn.take(a)!
  h.move(SIGN_IN_SILENCE_MS)
  assert.equal(one.said(true), true, "nobody else came: it still has it")
  h.move(SIGN_IN_SILENCE_MS)
  const two = turn.take(b)!
  assert.ok(two)
  assert.equal(one.said(false), true)
  assert.equal(one.said(true), false)
  two.over(true)
  h.move(SIGN_IN_AFTER_MS)
  assert.ok(turn.take({}), "the late answer didn't give it the turn back")
})

async function lab(t: TestContext): Promise<Lab> {
  const l = await makeLab(PLATFORM)
  t.after(() => l.close())
  return l
}
const box = async (l: Lab, turn: SignInTurn, kind: Kind = "maker_only", o: Partial<DoorOptions> = {}) => {
  const d = await l.door(kind, { way: "box", turn, signIn: () => null, openingMs: 5000, ...o })
  d.door.open()
  return d
}
async function speaks(sock: string): Promise<{ s: net.Socket; inner: tls.TLSSocket }> {
  const { a, s } = await go(sock)
  assert.equal(a?.ok, true, JSON.stringify(a))
  s.on("error", () => {})
  const inner = tls.connect({ socket: s, servername: PLATFORM, rejectUnauthorized: false })
  inner.on("error", () => {})
  inner.resume()
  await new Promise((r) => inner.once("secureConnect", r))
  return { s, inner }
}

test("TS-108: the door cuts both ends of one that talks on, and lets the one that was refused in before it", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  let there = 0
  let open = 0
  await l.bytes(PLATFORM, "160.79.104.20", (s) => {
    open++
    s.on("data", () => void there++)
    s.on("error", () => {})
    s.on("end", () => s.destroy())
    s.on("close", () => void open--)
  })
  const h = handClock()
  const turn = new SignInTurn(() => h.clock.now())
  const [a, b] = [await box(l, turn), await box(l, turn, "internet_only")]
  const one = await speaks(a.path)
  for (let i = 1; i <= 12; i++) {
    assert.equal((await go(b.path)).a?.why, "not_now")
    h.move(10_000)
    if (i === 12) break
    const n = there
    one.inner.write("on and on")
    await until(() => there > n)
  }
  assert.equal(open, 1)
  assert.deepEqual([(await go(b.path)).a?.why, SAYS.door.notNow.length > 0], ["not_now", true])
  await until(() => open === 0 && anyClosed(one.s, one.inner))
  h.move(SIGN_IN_AFTER_MS)
  assert.equal((await go(a.path)).a?.why, "not_now", "at once again")
  const two = await speaks(b.path)
  two.s.destroy()
})

test("TS-108: no connection there lasts longer than the most, also when nobody else asks, in every reach", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  let open = 0
  await l.bytes(PLATFORM, "160.79.104.20", (s) => {
    open++
    s.on("error", () => {})
    s.resume()
    s.on("end", () => s.destroy())
    s.on("close", () => void open--)
  })
  for (const kind of ["maker_only", "internet_only"] as const) {
    const d = await box(l, new SignInTurn(), kind, { signInMostMs: 300 })
    const { s, inner } = await speaks(d.path)
    const talks = setInterval(() => inner.write("."), 20)
    await until(() => anyClosed(s, inner) && open === 0).finally(() => clearInterval(talks))
    // One that never says its name is over then too.
    const quiet = await go(d.path)
    assert.equal(quiet.a?.ok, true)
    quiet.s.resume()
    await until(() => anyClosed(quiet.s))
  }
})

test("TS-90 TS-108: four due at once: each asks until it is let in, and never are two there", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  let now = 0
  let open = 0
  let most = 0
  const site = await l.site(PLATFORM, "160.79.104.20", (_q, r) => {
    most = Math.max(most, ++open)
    setTimeout(() => (open--, r.end("renewed")), 20)
  })
  const turn = new SignInTurn(() => now)
  const doors = await Promise.all([0, 1, 2, 3].map(() => box(l, turn)))
  const order: number[] = []
  /** Let in, and not over yet: no time passes, however long this computer takes. */
  let there = 0
  await Promise.all(doors.map(async (d, i) => {
    for (;;) {
      const { a, s } = await go(d.path)
      if (a?.ok !== true) {
        s.destroy()
        await new Promise((r) => setTimeout(r, 10))
        if (there === 0) now += 200
        continue
      }
      there++
      const c = tls.connect({ socket: s, servername: PLATFORM, ca: l.net.ca as string })
      c.write(`GET / HTTP/1.1\r\nHost: ${PLATFORM}\r\nConnection: close\r\n\r\n`)
      await rest(c)
      s.destroy()
      there--
      order.push(i)
      return
    }
  }))
  assert.deepEqual([[...order].sort(), most, site.asked.length], [[0, 1, 2, 3], 1, 4])
})

test("a little is enough for a sign-in, in every reach with the shared one: 64 KB out of a connection, twenty in an hour", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  await l.site(PLATFORM, "160.79.104.20")
  for (const kind of ["maker_only", "places", "internet_only", "home_network"] as Kind[]) {
    const { path: p, counter } = await box(l, new SignInTurn(), kind)
    const { s, inner } = await speaks(p)
    inner.write(Buffer.alloc(80 * 1024, 0x61))
    await until(() => anyClosed(s, inner))
    const row = counter.reached(0).places.find((r) => r.name.text === PLATFORM)!
    assert.ok(row.kind === "maker" && row.sentBytes <= 64 * 1024, `${kind} ${row.kind} ${row.sentBytes}`)
    let ok = 0
    for (let i = 0; i < 25; i++) {
      const c = await go(p)
      if (c.a?.ok === true) ok++
      c.s.destroy()
    }
    assert.equal(ok, 19, kind)
  }
  // With a key of the person's own and the whole internet that name is a place like any other.
  const key = await l.door("internet_only", { way: "key_outside" })
  key.door.open()
  for (let i = 0; i < 25; i++) {
    const c = await go(key.path)
    assert.equal(c.a?.ok, true)
    c.s.destroy()
  }
})
