/**
 * PROTOCOL §11.6, TS-24, TS-6, TS-21: `/v1/take` is opened for a pass of whoever makes them, which is told the device and the certificate
 * it comes with, and closed when the device is removed. `Passes` and `Listener` stand in for that piece; the listener speaks the codec's frames.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import type WebSocket from "ws"
import { readSpeechFrame, readSpeechSound, writeSpeech } from "../../codec/src/index.ts"
import { noticeWords } from "../../storage/src/index.ts"
import { wayInWords } from "../src/notices.ts"
import type { LiveEnd, LiveSocket } from "../src/ports.ts"
import type { UseSpeechPass } from "../src/index.ts"
import { PASS_LIFE_MS } from "../src/values.ts"
import {
  adminOnce, ask, asDevice, byKey, closedWith, openSocket, pairDevice, renew, sleep, startWayIn,
  type Harness, type PairedDevice, SERVER_TEST,
} from "./helpers.ts"

/** The listener's stand-in: takes sound, says how much came, and ends the channel after one take. */
class Listener {
  takes: { socket: LiveSocket; bytes: number; frames: number; closed: number | null }[] = []
  open = (socket: LiveSocket): LiveEnd => {
    const t = { socket, bytes: 0, frames: 0, closed: null as number | null }
    this.takes.push(t)
    return {
      frame(d) {
        t.frames++
        if (typeof d !== "string") {
          const s = readSpeechSound(d)
          if (s.kind === "sound") t.bytes += s.sound.byteLength
          return
        }
        const f = readSpeechFrame(d)
        if (f.kind !== "speech") return
        if (f.frame.type === "speech.start") socket.send(writeSpeech({ type: "speech.ready", takeId: f.frame.takeId }))
        else {
          if (f.frame.keep) socket.send(writeSpeech({ type: "speech.done", takeId: f.frame.takeId, text: `${t.bytes} bytes` }))
          socket.close(1000)
        }
      },
      closed(code) {
        t.closed = code
      },
    }
  }
}

/** Makes the passes, as whoever answers `speech.pass` does: for the device and certificate of the connection it is asked for on. */
class Passes {
  readonly asked: string[] = []
  readonly #h: Harness
  readonly #open: (socket: LiveSocket) => LiveEnd
  readonly #kept = new Map<string, { deviceId: string; fingerprint: string; expiresAt: number }>()
  constructor(h: Harness, open: (socket: LiveSocket) => LiveEnd) {
    this.#h = h
    this.#open = open
  }
  pass(from: { deviceId: string; connectionId: string }): { pass: string; expiresAt: number } | null {
    const on = this.#h.wayIn.connections.openOn(from.connectionId)
    if (!on || on.deviceId !== from.deviceId) return null
    const pass = randomBytes(32).toString("base64url")
    const expiresAt = this.#h.time.now() + PASS_LIFE_MS
    this.#kept.set(pass, { ...on, expiresAt })
    return { pass, expiresAt }
  }
  use: UseSpeechPass = (pass, by) => {
    this.asked.push(pass)
    const k = this.#kept.get(pass)
    this.#kept.delete(pass)
    return k && this.#h.time.now() < k.expiresAt && k.deviceId === by.deviceId && k.fingerprint === by.certificateFingerprint ? this.#open : null
  }
}

function speaking(h: Harness, open: (socket: LiveSocket) => LiveEnd): Passes {
  const passes = new Passes(h, open)
  h.wayIn.openSpeech(passes.use)
  return passes
}

const START = JSON.stringify({ type: "speech.start", takeId: "take-1", rate: 16000 })
const STOP = JSON.stringify({ type: "speech.stop", takeId: "take-1", keep: true })
const speechPath = (pass: string): string => `/v1/take?pass=${pass}`

/** Opens the device's live connection and gives its id, as the request's handler gets it in its context. */
async function live(h: Harness, d: PairedDevice): Promise<{ ws: WebSocket; from: { deviceId: string; connectionId: string } }> {
  const before = h.live.sockets.length
  const { ws, refused } = await openSocket(h.port, "/v1/live", asDevice(d))
  assert.equal(refused, undefined)
  const s = h.live.sockets[before]!.socket
  return { ws, from: { deviceId: s.deviceId, connectionId: s.connectionId } }
}

function passFor(c: Passes, from: { deviceId: string; connectionId: string }): string {
  const p = c.pass(from)
  assert.ok(p)
  return p.pass
}

/** Opens a channel with a pass; a pass that is no good is refused as `gone`, in plain HTTP, with the same words each time. */
async function refusedGone(h: Harness, d: PairedDevice, target: string): Promise<void> {
  const r = await openSocket(h.port, target, asDevice(d))
  assert.equal(r.refused?.status, 404)
  assert.deepEqual(JSON.parse(r.refused!.body), { cause: "gone", says: "This pass for speaking was used already or ran out. Ask for another.", retry: "no" })
}

test("PROTOCOL 11.6: a pass opens /v1/take for one take: sound reaches the listener, its frames come back, and it closes", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const d = await pairDevice(h)
    const { from } = await live(h, d)
    const p = channel.pass(from)
    assert.ok(p)
    const { ws, refused } = await openSocket(h.port, speechPath(p.pass), asDevice(d))
    assert.equal(refused, undefined)
    const got: string[] = []
    ws.on("message", (m: Buffer) => got.push(m.toString()))
    const closed = closedWith(ws)
    ws.send(START)
    for (let i = 0; i < 5; i++) ws.send(Buffer.alloc(3200, i))
    ws.send(Buffer.alloc(32_000, 1)) // the largest there is: one second
    ws.send(STOP)
    assert.equal(await closed, 1000)
    assert.deepEqual(got.map((x) => JSON.parse(x)), [{ type: "speech.ready", takeId: "take-1" }, { type: "speech.done", takeId: "take-1", text: "48000 bytes" }])
    assert.equal(l.takes[0]!.socket.deviceId, d.deviceId)
    assert.equal(h.wayIn.connections.connected(d.deviceId), 1, "a speech channel is no live connection")
  } finally {
    await h.stop()
  }
})

test("TS-24: a pass used twice, at the same instant, after 30 s, or made up is refused, and says nothing of which", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const d = await pairDevice(h)
    const { from } = await live(h, d)
    const once = passFor(channel, from)
    assert.equal((await openSocket(h.port, speechPath(once), asDevice(d))).refused, undefined)
    await refusedGone(h, d, speechPath(once))

    const same = passFor(channel, from)
    const four = await Promise.all([1, 2, 3, 4].map(() => openSocket(h.port, speechPath(same), asDevice(d))))
    assert.equal(four.filter((x) => x.refused === undefined).length, 1)
    assert.equal(l.takes.length, 2)

    const late = passFor(channel, from)
    const inTime = passFor(channel, from)
    h.time.advance(29_999)
    assert.equal((await openSocket(h.port, speechPath(inTime), asDevice(d))).refused, undefined)
    h.time.advance(1)
    await refusedGone(h, d, speechPath(late))

    const good = passFor(channel, from)
    for (const t of ["/v1/take", "/v1/take?pass=", speechPath("A".repeat(43)), speechPath(good.slice(0, -1)), speechPath("x".repeat(4000)), `/v1/take?x=${good}`, `${speechPath(good)}&pass=${good}`]) await refusedGone(h, d, t)
    assert.equal(l.takes.length, 3)
  } finally {
    await h.stop()
  }
})

test("TS-24: a pass is good only for its own device and certificate; the first attempt uses it up, whoever makes it", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const a = await pairDevice(h, { appMark: "app-a" })
    const b = await pairDevice(h, { appMark: "app-b" })
    const { from } = await live(h, a)

    // Without a good credential the pass isn't even looked at (PROTOCOL §1.3 first).
    const p = passFor(channel, from)
    assert.equal((await openSocket(h.port, speechPath(p), {})).refused?.status, 401)
    assert.equal((await openSocket(h.port, speechPath(p), byKey(a.keys))).refused?.status, 401)
    assert.equal((await ask(h.port, { path: speechPath(p), ...asDevice(a) })).status, 400, "not a WebSocket")
    assert.deepEqual(channel.asked, [], "nobody was asked about it")
    assert.equal((await openSocket(h.port, speechPath(p), asDevice(a))).refused, undefined, "still good after those")

    const stolen = passFor(channel, from)
    await refusedGone(h, b, speechPath(stolen))
    await refusedGone(h, a, speechPath(stolen))

    // A fresh certificate for the same device: the pass was made for the old one.
    const old = passFor(channel, from)
    const renewed = await renew(h, a)
    await refusedGone(h, renewed, speechPath(old))
    // The connection made with the replaced certificate is closing: it is nobody's any more.
    assert.equal(channel.pass(from), null)
    const again = await live(h, renewed)
    assert.equal((await openSocket(h.port, speechPath(passFor(channel, again.from)), asDevice(renewed))).refused, undefined)
    // A connection that isn't there, or is another device's, gets none.
    assert.equal(channel.pass({ deviceId: a.deviceId, connectionId: "c-none" }), null)
    assert.equal(channel.pass({ deviceId: b.deviceId, connectionId: again.from.connectionId }), null)
  } finally {
    await h.stop()
  }
})

test("TS-24: a connection that is being closed is nobody's to make a pass for, however long the phone takes to notice", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    speaking(h, new Listener().open)
    const d = await pairDevice(h)
    const { ws, from } = await live(h, d)
    ws.pause()
    h.wayIn.connections.closeDevice(d.deviceId, 4330)
    assert.equal(h.wayIn.connections.count(), 1, "still there: the phone hasn't said goodbye")
    assert.equal(h.wayIn.connections.openOn(from.connectionId), null)
    ws.resume()
    assert.equal(await closedWith(ws), 4330)
  } finally {
    await h.stop()
  }
})

test("TS-24, TS-6: a removed device's open take closes with 4330 at once, no more of its sound is heard, and its pass opens nothing", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const d = await pairDevice(h, { appMark: "app-a" })
    const other = await pairDevice(h, { appMark: "app-b" })
    const mine = await live(h, d)
    const theirs = await live(h, other)
    const take = await openSocket(h.port, speechPath(passFor(channel, mine.from)), asDevice(d))
    const kept = await openSocket(h.port, speechPath(passFor(channel, theirs.from)), asDevice(other))
    take.ws.send(START)
    take.ws.send(Buffer.alloc(3200))
    while (l.takes[0]!.frames < 2) await sleep(5)
    const unused = passFor(channel, mine.from)
    const closed = closedWith(take.ws)
    // The phone goes on sending as if nothing had happened: it is no longer heard from the moment of removal.
    take.ws.pause()
    const heard = l.takes[0]!.frames
    const removing = h.wayIn.devices.remove(d.deviceId, "owner")
    assert.equal(await removing, "removed")
    for (let i = 0; i < 20; i++) take.ws.send(Buffer.alloc(3200, 9))
    await sleep(100)
    assert.equal(l.takes[0]!.frames, heard, "nothing after the removal")
    take.ws.resume()
    assert.equal(await closed, 4330)
    while (l.takes[0]!.closed === null) await sleep(5)
    assert.equal(l.takes[0]!.closed, 4330)
    assert.equal(channel.pass(mine.from), null, "a request that finishes late finds nobody")
    assert.equal((await openSocket(h.port, speechPath(unused), asDevice(d))).refused?.status, 401, "the device itself is unknown now")
    await refusedGone(h, other, speechPath(unused))
    assert.equal(kept.ws.readyState, kept.ws.OPEN, "another device's take goes on")
  } finally {
    await h.stop()
  }
})

test("TS-24, TS-6: pairing anew, a fresh certificate, a reset and turning the way in off end takes too, each with its code", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const openTake = async (d: PairedDevice): Promise<Promise<number>[]> => {
      const c = await live(h, d)
      const t = await openSocket(h.port, speechPath(passFor(channel, c.from)), asDevice(d))
      assert.equal(t.refused, undefined)
      return [closedWith(t.ws)]
    }
    const first = await pairDevice(h)
    let [closing] = await openTake(first)
    const second = await pairDevice(h)
    assert.equal(await closing, 4210, "replaced by the same installation")

    ;[closing] = await openTake(second)
    const renewed = await renew(h, second)
    assert.equal(await closing, 4210)

    ;[closing] = await openTake(renewed)
    await h.wayIn.shutOff()
    assert.equal(await closing, 4310)
    const on = await h.wayIn.openUp()
    assert.ok(on.kind === "on")

    const c = h.live.sockets.length
    const again = await openSocket(on.port, "/v1/live", asDevice(renewed))
    const from = { deviceId: renewed.deviceId, connectionId: h.live.sockets[c]!.socket.connectionId }
    const last = await openSocket(on.port, speechPath(passFor(channel, from)), asDevice(renewed))
    const closed = Promise.all([closedWith(last.ws), closedWith(again.ws)])
    assert.equal((await adminOnce(h.adminPath, { cmd: "reset_pairing", confirm: true })).ok, true)
    assert.deepEqual(await closed, [4330, 4330])
  } finally {
    await h.stop()
  }
})

test("TS-24: one message is at most a second of sound: a longer one closes the channel and never reaches the listener", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const d = await pairDevice(h)
    const { from } = await live(h, d)
    const t = await openSocket(h.port, speechPath(passFor(channel, from)), asDevice(d))
    assert.equal(t.refused, undefined)
    t.ws.send(START)
    t.ws.send(Buffer.alloc(32_002))
    assert.equal(await closedWith(t.ws), 1009)
    assert.equal(l.takes[0]!.frames, 1)
    assert.equal(l.takes[0]!.bytes, 0, "never reaches the listener")
  } finally {
    await h.stop()
  }
})

test("PROTOCOL 1.3: until something listens /v1/take is unknown; the path is the way in's own; a listener that throws harms nothing else", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const d = await pairDevice(h)
    const before = await openSocket(h.port, "/v1/take?pass=x", asDevice(d))
    assert.equal(before.refused?.status, 501)
    assert.equal(JSON.parse(before.refused!.body).cause, "server_too_old")
    assert.throws(() => h.wayIn.addSocketRoute({ path: "/v1/take", credential: "device", maxFrame: 10, accept: () => ({ open: () => ({ frame: () => undefined, closed: () => undefined }) }) }))
    assert.throws(() => h.wayIn.addRoute({ method: "GET", path: "/v1/take", credential: "device", takes: { body: "none" }, handle: () => undefined }))
    const channel = speaking(h, () => {
      throw new Error("private detail")
    })
    assert.throws(() => h.wayIn.openSpeech(() => null), "one listener")
    const { ws, from } = await live(h, d)
    const t = await openSocket(h.port, speechPath(passFor(channel, from)), asDevice(d))
    assert.equal(await closedWith(t.ws), 1011)
    ws.send("echo")
    await new Promise((r) => ws.once("message", r))
  } finally {
    await h.stop()
  }
})

test("TS-24: whoever makes the passes breaking over one is 500 server_broke, not a pass that is no good, and nothing of why is said", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    h.wayIn.openSpeech(() => {
      throw new Error("private detail")
    })
    const d = await pairDevice(h)
    const { refused } = await openSocket(h.port, speechPath("x"), asDevice(d))
    assert.equal(refused?.status, 500)
    assert.equal(JSON.parse(refused!.body).cause, "server_broke")
    assert.ok(!refused!.body.includes("private"))
  } finally {
    await h.stop()
  }
})

test("TS-24: while the device list can't be trusted the channel is 503 like everything else, and the pass isn't used up", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const channel = speaking(h, new Listener().open)
    const d = await pairDevice(h)
    const { from } = await live(h, d)
    const p = passFor(channel, from)
    await h.storage.idle()
    const file = path.join(h.root, "devices.json")
    const good = await fsp.readFile(file)
    const prev = await fsp.readFile(file + ".prev").catch(() => null)
    await fsp.writeFile(file, "{")
    if (prev) await fsp.writeFile(file + ".prev", "{")
    await h.storage.devices.reload()
    assert.equal((await openSocket(h.port, speechPath(p), asDevice(d))).refused?.status, 503)
    await fsp.writeFile(file, good)
    await h.storage.devices.reload()
    assert.equal((await openSocket(h.port, speechPath(p), asDevice(d))).refused, undefined)
  } finally {
    await h.stop()
  }
})

test("TS-21, CS-55: passes, sound and words are in no notice, no owner's answer, no refusal and no file", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    const l = new Listener()
    const channel = speaking(h, l.open)
    const d = await pairDevice(h)
    const { from } = await live(h, d)
    const used = passFor(channel, from)
    const open = passFor(channel, from)
    const rare = "zugunruhe-" + "q".repeat(20)
    const t = await openSocket(h.port, speechPath(used), asDevice(d))
    t.ws.send(START)
    t.ws.send(Buffer.from(rare.padEnd(3200, "\0")))
    while (l.takes[0]!.frames < 2) await sleep(5)
    const again = await openSocket(h.port, speechPath(used), asDevice(d))
    const status = JSON.stringify(await adminOnce(h.adminPath, { cmd: "status" }))
    await h.wayIn.devices.remove(d.deviceId, "owner")
    await h.storage.idle()
    const out = [again.refused!.body, status, ...h.notices.map((n) => JSON.stringify(n) + wayInWords(n)), ...h.ownerNotices.map((n) => JSON.stringify(n) + noticeWords(n))]
    for (const e of await fsp.readdir(h.dir, { recursive: true, withFileTypes: true })) if (e.isFile()) out.push(await fsp.readFile(path.join(e.parentPath, e.name), "latin1"))
    for (const x of out) for (const secret of [used, open, rare]) assert.ok(!x.includes(secret))
  } finally {
    await h.stop()
  }
})
