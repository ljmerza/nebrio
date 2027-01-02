/**
 * Hostile visitors: heads and bodies too large or never whole, path tricks, odd methods, a relayed request with invented headers, a source
 * outside the private ranges. Nothing crashes and nothing private is said. Who is silent, slow or one too many: `listener.test.ts`.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { connect as netConnect } from "node:net"
import { MOVEMENT_LOOK_MS, REQUEST_HEAD_MAX_BYTES, VISITOR_BODY_WITHIN_MS } from "../src/values.ts"
import { ask, asDevice, closedWith, openSocket, pairDevice, rawTls, SERVER_TEST, sleep, until, untilClosed, withWayIn } from "./helpers.ts"

test("CS-24: a head over its limit is 413 too_large and one that can't be read 400 invalid, in the server's own form; the server keeps answering", SERVER_TEST, () => withWayIn({}, async (h) => {
  const say = async (head: string) => {
    const s = await rawTls(h.port)
    s.write(head)
    const got = await untilClosed(s, 4000)
    assert.equal(got.closed, true)
    const [top, body] = got.data.toString("latin1").split("\r\n\r\n")
    for (const header of ["cache-control: no-store", "x-content-type-options: nosniff"]) assert.ok(top!.split("\r\n").includes(header), header)
    return { status: Number(top!.slice(9, 12)), body: JSON.parse(body!) }
  }
  const big = await say("GET /v1/hello HTTP/1.1\r\nhost: x\r\nx-big: " + "a".repeat(REQUEST_HEAD_MAX_BYTES) + "\r\n\r\n")
  assert.deepEqual([big.status, big.body.cause, big.body.limit], [413, "too_large", REQUEST_HEAD_MAX_BYTES])
  const odd = await say("this is no request\r\n\r\n")
  assert.deepEqual([odd.status, odd.body.cause], [400, "invalid"])
  assert.equal((await ask(h.port, { path: "/v1/hello", headers: { "x-long": "a".repeat(7000) } })).status, 200)
}))

test("huge bodies: a declared one is refused at once (413), a streamed one is cut at the limit", SERVER_TEST, () => withWayIn({}, async (h) => {
  h.wayIn.showPairing()
  const s = await rawTls(h.port)
  s.write("POST /v1/join HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 104857600\r\n\r\n")
  const got = await untilClosed(s, 3000)
  assert.match(got.data.toString(), /^HTTP\/1\.1 413/)
  assert.match(got.data.toString(), /"too_large"/)

  const d = await pairDevice(h)
  const mine = { key: d.keys.keyPem, cert: d.certificateText }
  const k = await rawTls(h.port, mine)
  k.write("POST /v1/join HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n")
  const chunk = "4000\r\n" + "a".repeat(0x4000) + "\r\n"
  k.write(chunk)
  k.write(chunk)
  const got3 = await untilClosed(k, 3000)
  assert.match(got3.data.toString(), /^HTTP\/1\.1 413/)

  // A request for a certificate has no body: what comes with one is refused before it is read.
  const c = await rawTls(h.port, mine)
  c.write("POST /v1/certificate HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n")
  assert.match((await untilClosed(c, 3000)).data.toString(), /^HTTP\/1\.1 400/)
}))

test("odd methods and request lines: answered 400 or closed, never a crash", SERVER_TEST, () => withWayIn({}, async (h) => {
  for (const line of ["BREW /v1/hello HTTP/1.1", "CONNECT 127.0.0.1:22 HTTP/1.1", "GET * HTTP/1.1", "GET /v1/hello HTTP/9.9", "GET https://magpie.example/v1/hello HTTP/1.1", "GET\u0001/ HTTP/1.1", "PROPFIND /v1/hello HTTP/1.1", "TRACE / HTTP/1.1"]) {
    const s = await rawTls(h.port)
    s.write(line + "\r\nhost: x\r\n\r\n")
    const got = await untilClosed(s, 3000)
    const head = got.data.toString("latin1")
    assert.ok(got.closed || /^HTTP\/1\.1 (400|401|404|505)/.test(head), line)
    assert.ok(!/^HTTP\/1\.1 200/.test(head), line)
  }
  assert.equal((await ask(h.port, { path: "/v1/hello" })).status, 200)
}))

test("CS-18, CS-23: a relayed request with invented headers gains nothing; the pairing page tells the socket's own address", SERVER_TEST, () => withWayIn({}, async (h) => {
  const invented = { host: "admin.localhost", "x-forwarded-for": "10.61.0.1", forwarded: "for=10.61.0.1;host=evil", "x-real-ip": "10.61.0.1", "x-forwarded-host": "magpie.example", origin: "https://magpie.example" }
  assert.equal((await ask(h.port, { path: "/join", headers: invented })).status, 404, "no page without a code")
  h.wayIn.showPairing()
  const page = await ask(h.port, { path: "/join", headers: invented })
  assert.equal(page.status, 200)
  assert.ok(page.text.includes(`"127.0.0.1:${h.port}"`), "the address from the socket")
  assert.ok(!page.text.includes("evil") && !page.text.includes("10.61.0.1"))
  assert.match(String(page.headers["content-security-policy"]), /default-src 'none'/)
  assert.equal(page.headers["access-control-allow-origin"], undefined)
  for (const p of ["/admin", "/v1/admin", "/v1/devices/remove", "/v1/pairing/show"]) {
    const r = await ask(h.port, { path: p, headers: invented })
    assert.equal(r.status, 401, p)
  }
  const d = await pairDevice(h)
  const r = await ask(h.port, { path: "/v1/admin", headers: invented, ...asDevice(d) })
  assert.equal(r.status, 501, "nothing administrative on the port, even for a device")
}))

test("CS-25, CS-4: every answer has nosniff and no-store, and no CORS header, refusals included", SERVER_TEST, () => withWayIn({}, async (h) => {
  for (const a of [{ path: "/v1/hello" }, { path: "/v1/x" }, { path: "/join" }, { method: "OPTIONS", path: "/v1/hello", headers: { origin: "https://magpie.example", "access-control-request-method": "GET" } }]) {
    const r = await ask(h.port, a)
    assert.equal(r.headers["x-content-type-options"], "nosniff")
    assert.equal(r.headers["cache-control"], "no-store")
    assert.ok(!Object.keys(r.headers).some((k) => k.startsWith("access-control-")))
  }
}))

test("CS-19: a source outside the private ranges is reset before TLS starts", SERVER_TEST, () => withWayIn({ judgeSource: () => false }, async (h) => {
  const s = netConnect({ host: "127.0.0.1", port: h.port })
  const got = await untilClosed(s, 3000)
  assert.equal(got.closed, true)
  assert.equal(got.data.length, 0, "not one byte of TLS")
  await assert.rejects(rawTls(h.port))
}))

test("an upgrade that isn't a WebSocket, or a WebSocket on a plain route, is refused 400 after the credential", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const s = await rawTls(h.port, { key: d.keys.keyPem, cert: d.certificateText })
  s.write(`GET /v1/live HTTP/1.1\r\nhost: x\r\nconnection: upgrade\r\nupgrade: h2c\r\n\r\n`)
  const got = await untilClosed(s, 3000)
  assert.match(got.data.toString(), /^HTTP\/1\.1 400/)
  const plain = await ask(h.port, { path: "/v1/live", ...asDevice(d) })
  assert.equal(plain.status, 400)
  const s2 = await rawTls(h.port)
  s2.write(`GET /v1/live HTTP/1.1\r\nhost: x\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n`)
  assert.match((await untilClosed(s2, 3000)).data.toString(), /^HTTP\/1\.1 401/)
  const ws = await openSocket(h.port, "/v1/nothing", asDevice(d))
  assert.equal(ws.refused?.status, 501)
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  live.ws.close()
  await closedWith(live.ws)
}))

test("CS-24: a visitor's body must be whole in time, however it keeps dripping", SERVER_TEST, () => withWayIn({}, async (h) => {
  h.wayIn.showPairing()
  const s = await rawTls(h.port)
  const got = untilClosed(s, 5000)
  s.write("POST /v1/join HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n{")
  // Its time counts from when the server has the head: from then on it looks whether the body moves.
  await until(() => h.time.waiting(MOVEMENT_LOOK_MS) === 1)
  for (let i = 1; i < 10; i++) {
    h.time.advance(VISITOR_BODY_WITHIN_MS / 10)
    s.write(" ")
    await sleep(5)
  }
  assert.equal(s.closed, false, "moving, and in time")
  h.time.advance(VISITOR_BODY_WITHIN_MS / 10)
  const { closed, data } = await got
  assert.deepEqual([closed, data.length], [true, 0])
  assert.equal((await ask(h.port, { path: "/v1/hello" })).status, 200)
}))
