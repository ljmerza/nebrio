/**
 * Whoever is silent or slow is cut at each step, and there is a limit to how many may be here (SAFETY CS-24, PROTOCOL §1.1). The listener alone, on
 * loopback, with a clock that moves when told and a stand-in for the door: nothing here waits for real time.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { IncomingMessage, ServerResponse } from "node:http"
import { connect as netConnect, type Socket } from "node:net"
import { connect as tlsConnect } from "node:tls"
import { Listener } from "../src/listener.ts"
import {
  ANSWER_SLICE_BYTES, ANSWER_STANDS_STILL_MS, BODY_STANDS_STILL_MS, REQUEST_HEAD_WITHIN_MS, SECOND, STRANGERS_MAX, STRANGERS_PER_SOURCE_MAX, TLS_HANDSHAKE_WITHIN_MS,
} from "../src/values.ts"
import { makeServerCertificate } from "../src/x509.ts"
import { FakeTime, rawTls, SERVER_TEST, until, untilClosed } from "./helpers.ts"

interface Here {
  time: FakeTime
  listener: Listener
  port: number
  /** Every request that got as far as the door, and the bytes of its body. */
  came: { req: IncomingMessage; res: ServerResponse; body: number; proved: (deviceId: string) => void }[]
}

async function withListener(fn: (h: Here) => Promise<void>): Promise<void> {
  const time = new FakeTime()
  const { keyPem, certificateText } = makeServerCertificate("srv-1", time.now())
  const came: Here["came"] = []
  const listener = new Listener({
    host: "127.0.0.1", key: keyPem, cert: certificateText, clock: time, timer: time,
    door: {
      request(req, res, proved) {
        const one = { req, res, body: 0, proved }
        came.push(one)
        req.on("data", (c: Buffer) => (one.body += c.length))
        req.on("error", () => undefined)
        res.on("error", () => undefined)
      },
      upgrade: (_req, socket) => socket.destroy(),
    },
  })
  const on = await listener.listen(0)
  assert.ok(on.ok)
  try {
    await fn({ time, listener, port: on.port, came })
  } finally {
    listener.close()
  }
}

/** Raw TLS whose handshake the server has seen finished too. */
async function shaken(h: Here) {
  const s = await rawTls(h.port)
  s.on("error", () => undefined)
  await until(() => h.listener.counts().open === 1 && h.listener.counts().shaking === 0)
  return s
}
const gone = (h: Here) => until(() => h.listener.counts().open === 0, "the cut")

test("CS-24: a connection that doesn't speak TLS is cut when the time for the handshake is up, and not before", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const s = netConnect({ host: "127.0.0.1", port: h.port })
    const got = untilClosed(s, 5000)
    await until(() => h.listener.counts().shaking === 1)
    h.time.advance(TLS_HANDSHAKE_WITHIN_MS - 1)
    assert.equal(s.closed, false)
    assert.equal(h.listener.counts().open, 1)
    h.time.advance(1)
    assert.deepEqual({ closed: (await got).closed, bytes: (await got).data.length }, { closed: true, bytes: 0 })
    await gone(h)
    assert.equal(h.listener.counts().shaking, 0)
  })
})

test("CS-24: after the handshake silence, and a request's head that comes drop by drop, are cut when the head's time is up", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const silent = await shaken(h)
    const first = untilClosed(silent, 5000)
    h.time.advance(REQUEST_HEAD_WITHIN_MS)
    assert.equal((await first).closed, true)
    await gone(h)

    const drops = await shaken(h)
    const second = untilClosed(drops, 5000)
    drops.write("GET /v1/hello HTTP/1.1\r\n")
    for (let i = 0; i < 9; i++) {
      h.time.advance(SECOND)
      drops.write(`x-${i}: y\r\n`)
    }
    assert.equal(h.listener.counts().open, 1, "still in time")
    h.time.advance(REQUEST_HEAD_WITHIN_MS - 9 * SECOND)
    assert.equal((await second).closed, true, "each drop wins no time")
    assert.equal(h.came.length, 0)
  })
})

test("CS-24: a body may be slow but not stand still, and between two requests the head's time counts anew", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const s = await shaken(h)
    const got = untilClosed(s, 5000)
    s.write("POST /v1/join HTTP/1.1\r\nhost: x\r\ncontent-length: 5\r\n\r\n")
    await until(() => h.came.length === 1)
    for (let i = 1; i <= 5; i++) {
      h.time.advance(BODY_STANDS_STILL_MS - SECOND)
      s.write("x")
      await until(() => h.came[0]!.body === i)
      h.time.advance(SECOND)
    }
    assert.equal(h.listener.counts().open, 1, "it moved all along")
    h.came[0]!.res.end("ok")
    await until(() => h.came[0]!.res.closed)
    h.time.advance(REQUEST_HEAD_WITHIN_MS - 1)
    assert.equal(h.listener.counts().open, 1)
    s.write("POST /v1/join HTTP/1.1\r\nhost: x\r\ncontent-length: 5\r\n\r\nx")
    await until(() => h.came[1]?.body === 1)
    h.time.advance(BODY_STANDS_STILL_MS + SECOND)
    assert.equal((await got).closed, true, "this one stands still")
  })
})

test("CS-24: an answer nobody takes is cut; one that is slowly taken isn't, however long it needs", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const s = await shaken(h)
    let taken = 0
    s.on("data", (c: Buffer) => {
      taken += c.length
      if (taken > wanted) s.pause()
    })
    let wanted = 0
    s.write("GET /v1/app.apk HTTP/1.1\r\nhost: x\r\n\r\n")
    await until(() => h.came.length === 1)
    // Far more than the network between the two holds by itself.
    const { res } = h.came[0]!
    const piece = Buffer.alloc(ANSWER_SLICE_BYTES)
    const more = (): void => {
      while (!res.destroyed && res.write(piece));
    }
    res.on("drain", more)
    more()
    for (let i = 1; i <= 4; i++) {
      await until(() => taken > wanted)
      h.time.advance(ANSWER_STANDS_STILL_MS - SECOND)
      assert.equal(h.listener.counts().open, 1, `slow, but taken (${i})`)
      wanted += 32 * 1024 * 1024
      s.resume()
    }
    await until(() => taken > wanted)
    await new Promise((r) => setTimeout(r, 50))
    h.time.advance(ANSWER_STANDS_STILL_MS + 2 * SECOND)
    await gone(h)
    s.destroy()
  })
})

test("CS-24: eight strangers from one address and thirty-two in all; one more takes the place of one that asks for nothing", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const open: Socket[] = []
    const from = async (localAddress: string): Promise<Socket> => {
      const s = netConnect({ host: "127.0.0.1", port: h.port, localAddress })
      s.on("error", () => undefined)
      await new Promise((r) => s.once("connect", r))
      open.push(s)
      return s
    }
    const stand = () => [h.listener.counts().open, h.listener.counts().refused]
    assert.deepEqual([STRANGERS_PER_SOURCE_MAX, STRANGERS_MAX], [8, 32])
    for (let i = 0; i < 8; i++) await from("127.0.0.1")
    await until(() => h.listener.counts().open === 8)
    const cut = untilClosed(open[0]!, 3000)
    await from("127.0.0.1")
    assert.deepEqual([(await cut).closed, (await cut).data.length], [true, 0], "the one here longest, without a word")
    await until(() => stand().join() === "8,1")
    open[1]!.destroy()
    await until(() => h.listener.counts().open === 7)
    await from("127.0.0.1")
    await until(() => h.listener.counts().open === 8)
    for (const source of ["127.6.0.11", "127.6.0.12", "127.6.0.13"]) for (let i = 0; i < 8; i++) await from(source)
    await until(() => stand().join() === "32,1")
    const home = await from("127.0.0.5")
    await until(() => stand().join() === "32,2")
    assert.equal(home.destroyed, false, "the thirty-third, from an address with none, is let in")
    for (const s of open) s.destroy()
  })
})

test("CS-24: a stranger whose request is under way keeps its place; one proved to be a device's isn't among them", SERVER_TEST, async () => {
  await withListener(async (h) => {
    const asking = async () => {
      const s = await rawTls(h.port)
      s.on("error", () => undefined)
      const before = h.came.length
      s.write("GET /x HTTP/1.1\r\nhost: x\r\n\r\n")
      await until(() => h.came.length === before + 1)
      return s
    }
    const loading = await asking()
    const device = await asking()
    h.came[1]!.proved("dv-pear")
    const quiet: Socket[] = []
    for (let i = 0; i < 20; i++) {
      const s = netConnect({ host: "127.0.0.1", port: h.port })
      s.on("error", () => undefined)
      await new Promise((r) => s.once("connect", r))
      quiet.push(s)
    }
    await until(() => h.listener.counts().refused === 13)
    await until(() => h.listener.counts().open === 9, "eight strangers and the device")
    assert.deepEqual([loading.destroyed, device.destroyed], [false, false])
    for (const s of [loading, device, ...quiet]) s.destroy()
    await gone(h)
  })
})

test("CS-8: nobody's TLS session is taken up again, so the certificates and their dates are looked at each time", SERVER_TEST, async () => {
  await withListener(async (h) => {
    for (const maxVersion of ["TLSv1.2", "TLSv1.3"] as const) {
      const connect = (session?: Buffer) => new Promise<{ reused: boolean; session: Buffer | undefined }>((resolve, reject) => {
        const s = tlsConnect({ host: "127.0.0.1", port: h.port, rejectUnauthorized: false, maxVersion, ...(session ? { session } : {}) })
        let ticket: Buffer | undefined
        s.on("session", (x: Buffer) => (ticket = x))
        s.on("error", reject)
        s.on("secureConnect", () => s.write("GET / HTTP/1.1\r\nhost: x\r\n\r\n"))
        s.on("data", () => {
          resolve({ reused: s.isSessionReused(), session: ticket ?? s.getSession() })
          s.destroy()
        })
      })
      const answer = until(() => h.came.length > 0).then(() => h.came.shift()!.res.end("ok"))
      const first = await connect()
      await answer
      const again = until(() => h.came.length > 0).then(() => h.came.shift()!.res.end("ok"))
      assert.equal((await connect(first.session)).reused, false, maxVersion)
      await again
    }
  })
})
