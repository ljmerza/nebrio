/**
 * Every refusal of PROTOCOL §1.3 and §2.2, in order; two things wrong at once give the earlier one.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { ask, asDevice, byKey, deviceKeys, openSocket, pairBody, pairDevice, renew, startWayIn, tempDir, closedWith, rawTls, untilClosed, SERVER_TEST, withWayIn } from "./helpers.ts"
import { REFUSED } from "../src/says.ts"
import { HOUR, VISITOR_BODY_MAX_BYTES } from "../src/values.ts"

async function twoDevices() {
  const h = await startWayIn()
  const a = await pairDevice(h, { appMark: "app-a" })
  const b = await pairDevice(h, { appMark: "app-b" })
  return { h, a, b }
}

test("CS-22: any path but the visitors' without a credential is 401 certificate_needed, unread", SERVER_TEST, async () => {
  const h = await startWayIn()
  try {
    for (const p of ["/", "/admin", "/v1/%68ello", "/v1/./hello", "/v1//hello", "/v1/devices", "/v1/files/content", "/V1/HELLO", "/v1/hello/", "/v1/live", "/v1/uploads/x"]) {
      const r = await ask(h.port, { path: p })
      assert.equal(r.status, 401, p)
      assert.equal(r.json().cause, "certificate_needed", p)
      assert.equal(r.headers["connection"], "close")
    }
    // Visitors' paths with another method aren't visitors' paths.
    for (const [m, p] of [["POST", "/v1/hello"], ["GET", "/v1/join"], ["DELETE", "/join"], ["PUT", "/v1/app.apk"], ["OPTIONS", "/v1/hello"]] as const) {
      const r = await ask(h.port, { method: m, path: p })
      assert.equal(r.status, 401, `${m} ${p}`)
    }
    // Unread: a declared 50 MB body that never comes is answered at once.
    const s = await rawTls(h.port)
    s.write("POST /v1/uploads/u1 HTTP/1.1\r\nhost: x\r\ncontent-length: 52428800\r\n\r\n")
    const got = await untilClosed(s, 3000)
    assert.match(got.data.toString(), /^HTTP\/1\.1 401/)
    assert.equal(got.closed, true)
  } finally {
    await h.stop()
  }
})

test("PROTOCOL 1.3 in order: certificate_needed, device_unknown, certificate_needed for one that isn't the last or ran out, then the request is read (CS-5)", SERVER_TEST, async () => {
  const { h, a, b } = await twoDevices()
  try {
    const p = "/v1/files/content"
    const cause = async (by: { key?: string; cert?: string; headers?: Record<string, string> }) => {
      const r = await ask(h.port, { path: p, ...by })
      const up = await openSocket(h.port, "/v1/live", by)
      up.ws.on("error", () => undefined)
      if (up.refused) assert.deepEqual([up.refused.status, JSON.parse(up.refused.body)], [r.status, r.json()], "the same on the live upgrade, answered as plain HTTP")
      else up.ws.close()
      return `${r.status} ${r.json().cause}`
    }
    assert.equal(await cause({}), "401 certificate_needed")
    assert.equal(await cause({ headers: { authorization: "Bearer " + "x".repeat(43) } }), "401 certificate_needed", "nothing in a request says who asks")
    assert.equal(await cause(byKey(deviceKeys())), "401 device_unknown")
    assert.equal(await cause(byKey(a.keys)), "401 certificate_needed", "the right key with a certificate of its own")
    assert.equal(await cause(asDevice(a)), "501 server_too_old", "read: there is no such route here")
    const a2 = await renew(h, a)
    assert.equal(await cause(asDevice(a)), "401 certificate_needed", "replaced")
    assert.equal(await cause(asDevice(a2)), "501 server_too_old")
    // Unknown and out of date at once: the earlier of the two.
    await h.wayIn.devices.remove(b.deviceId, "owner")
    h.time.jump(a2.notAfter - h.time.now() - 1)
    assert.equal(await cause(asDevice(b)), "401 device_unknown")
    assert.equal(await cause(asDevice(a2)), "501 server_too_old", "its last millisecond")
    h.time.jump(1)
    assert.equal(await cause(asDevice(b)), "401 device_unknown")
    assert.equal(await cause(asDevice(a2)), "401 certificate_needed", "at its end")
    // The words are fixed.
    assert.deepEqual((await ask(h.port, { path: p, ...asDevice(b) })).json(), loadSample("http.refusal~device-unknown").value)
    assert.deepEqual((await ask(h.port, { path: p })).json(), loadSample("http.refusal~certificate").value)
  } finally {
    await h.stop()
  }
})

test("STORAGE 2.3: a device list that can't be read refuses every key 503 server_broke later, never device_unknown", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    await fsp.mkdir(path.join(t.dir, "state"), { recursive: true, mode: 0o700 })
    await fsp.writeFile(path.join(t.dir, "state", "devices.json"), "{damaged", { mode: 0o600 })
    const h = await startWayIn({ dir: t.dir })
    try {
      assert.equal(h.storage.devices.status.kind, "broken")
      const keys = deviceKeys()
      const r = await ask(h.port, { path: "/v1/files/content", ...byKey(keys) })
      assert.equal(r.status, 503)
      assert.equal(r.json().cause, "server_broke")
      assert.equal(r.json().retry, "later")
      // No certificate at all is still certificate_needed (nothing to judge).
      assert.equal((await ask(h.port, { path: "/v1/files/content" })).json().cause, "certificate_needed")
      // The certificate exchange, too.
      const c = await ask(h.port, { method: "POST", path: "/v1/certificate", ...byKey(keys) })
      assert.equal(c.status, 503)
      // Pairing: the right code is refused 503 and not spent.
      const shown = h.wayIn.showPairing()
      assert.ok(shown.ok)
      const p = await ask(h.port, { method: "POST", path: "/v1/join", body: pairBody(shown.shown.code), ...byKey(keys) })
      assert.equal(p.status, 503)
      assert.equal(h.wayIn.pairingLive(), true)
    } finally {
      await h.stop()
    }
  } finally {
    await t.cleanup()
  }
})

test("CS-13, CS-14, PROTOCOL 2.2: pairing's refusals in order: version_mismatch, too_many_codes, no_code_showing, code_spent, code_wrong", SERVER_TEST, () => withWayIn({}, async (h) => {
  const post = async (body: string, keys = deviceKeys()) => {
    const r = await ask(h.port, { method: "POST", path: "/v1/join", body, ...byKey(keys) })
    return { status: r.status, body: r.json(), headers: r.headers }
  }
  // No code on display, another protocol and no certificate: the version comes first (the code isn't looked at).
  const NONE = "AAAAA-BBBBB-CCCCC-DDDDD-EEEEE"
  let r = await post(pairBody(NONE, { protocol: 0 }))
  assert.deepEqual([r.status, r.body.cause, r.body.update], [426, "version_mismatch", "app"])
  assert.equal((await ask(h.port, { method: "POST", path: "/v1/join", body: pairBody(NONE, { protocol: 0 }) })).status, 426)
  r = await post(pairBody(NONE, { protocol: 2 }))
  assert.equal(r.status, 426)
  assert.deepEqual(r.body, loadSample("http.refusal~version").value)
  r = await post(pairBody(NONE))
  assert.equal(r.status, 409)
  assert.deepEqual(r.body, loadSample("http.refusal~no-code").value)
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  r = await post(pairBody(NONE))
  assert.equal(r.status, 403)
  assert.deepEqual(r.body, loadSample("http.refusal~code-wrong").value)
  // A replaced code is spent.
  const second = h.wayIn.showPairing()
  assert.ok(second.ok)
  r = await post(pairBody(shown.shown.code))
  assert.deepEqual([r.status, r.body.cause], [410, "code_spent"])
  // Lower case and without dashes is the same code.
  r = await post(pairBody(second.shown.code.toLowerCase().replace(/-/g, "")))
  assert.equal(r.status, 200)
  r = await post(pairBody(second.shown.code))
  assert.equal(r.status, 410)
  assert.deepEqual(r.body, loadSample("http.refusal~code-spent").value)
  // Eight wrong ones for one code are each answered; the ninth try isn't looked at, even with the right code. The version still comes first.
  const third = h.wayIn.showPairing()
  assert.ok(third.ok)
  for (let i = 0; i < 8; i++) assert.equal((await post(pairBody("ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZ" + i))).body.cause, "code_wrong")
  r = await post(pairBody(third.shown.code))
  assert.deepEqual([r.status, r.body.cause], [429, "too_many_codes"])
  assert.equal(r.headers["retry-after"], String(r.body.retryAfterSeconds))
  r = await post(pairBody(third.shown.code, { protocol: 0 }))
  assert.equal(r.status, 426)
  // When the display closes, no_code_showing comes before spent.
  h.wayIn.closePairing()
  r = await post(pairBody(third.shown.code))
  assert.deepEqual([r.status, r.body.cause], [409, "no_code_showing"])
}))

test("CS-11: a code shown twelve minutes ago is spent, and trying it doesn't count as a wrong one", SERVER_TEST, () => withWayIn({}, async (h) => {
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  h.time.advance(12 * 60_000)
  for (let i = 0; i < 8; i++) {
    const r = await ask(h.port, { method: "POST", path: "/v1/join", body: pairBody(shown.shown.code), ...byKey(deviceKeys()) })
    assert.equal(r.json().cause, "code_spent")
  }
  assert.equal((await ask(h.port, { path: "/v1/hello" })).json().pairing, false)
}))

test("pair bodies are looked at before the certificate: not JSON 400, too big 413, missing fields 400 invalid with field", SERVER_TEST, () => withWayIn({}, async (h) => {
  h.wayIn.showPairing()
  let r = await ask(h.port, { method: "POST", path: "/v1/join", body: "not json" })
  assert.deepEqual([r.status, r.json().cause], [400, "invalid"])
  r = await ask(h.port, { method: "POST", path: "/v1/join", body: "x".repeat(20_000) })
  assert.deepEqual([r.status, r.json().cause, r.json().limit], [413, "too_large", VISITOR_BODY_MAX_BYTES])
  r = await ask(h.port, { method: "POST", path: "/v1/join", body: JSON.stringify({ protocol: 1, code: "AAAAA-BBBBB-CCCCC-DDDDD-EEEEE" }) })
  assert.equal(r.status, 400)
  assert.ok(typeof r.json().field === "string")
}))

test("certificate refusals: certificate_needed, invalid for a request that says anything, device_unknown, wait_first (six an hour, the one it was paired with among them)", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const post = async (by: { key?: string; cert?: string }, body?: string) => {
    const r = await ask(h.port, { method: "POST", path: "/v1/certificate", ...by, ...(body === undefined ? {} : { body }) })
    return `${r.status} ${r.json().cause}`
  }
  assert.equal(await post({}, "garbage"), "401 certificate_needed", "the earlier of two")
  assert.equal(await post(asDevice(d), "{}"), "400 invalid")
  assert.equal(await post(byKey(deviceKeys())), "401 device_unknown")
  assert.equal(await post(byKey(deviceKeys("secp384r1"))), "401 device_unknown")
  for (let i = 0; i < 5; i++) await renew(h, d)
  const r = await ask(h.port, { method: "POST", path: "/v1/certificate", ...asDevice(d) })
  assert.equal(r.status, 429)
  assert.deepEqual(r.json(), { ...(loadSample("http.refusal~certificate-wait-first").value as object), says: REFUSED.certificatesWaitFirst(HOUR).says, retryAfterSeconds: 3600 })
  h.time.advance(HOUR)
  await renew(h, d)
}))

test("CS-24: a device holds at most four live connections; a fifth is closed 4230", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const open = []
  for (let i = 0; i < 4; i++) open.push((await openSocket(h.port, "/v1/live", asDevice(d))).ws)
  const fifth = await openSocket(h.port, "/v1/live", asDevice(d))
  assert.equal(await closedWith(fifth.ws), 4230)
  assert.equal(h.wayIn.connections.connected(d.deviceId), 4)
  for (const ws of open) ws.close()
  await Promise.all(open.map(closedWith))
}))

test("PROTOCOL 1.7, 3.6: a frame over 1 MiB, the first one too, closes the live connection with 1009 and never reaches the live core", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(d))
  ws.send("small")
  ws.send("x".repeat(1024 * 1024 + 1))
  assert.equal(await closedWith(ws), 1009)
  const rec = h.live.sockets[0]!
  assert.deepEqual(rec.frames, ["small"])
  const first = await openSocket(h.port, "/v1/live", asDevice(d))
  first.ws.send("x".repeat(1024 * 1024 + 1))
  assert.equal(await closedWith(first.ws), 1009)
  assert.deepEqual(h.live.sockets[1]!.frames, [])
  // Binary frames come as bytes.
  const two = await openSocket(h.port, "/v1/live", asDevice(d))
  two.ws.send(Buffer.from([1, 2, 3]))
  two.ws.send("echo")
  await new Promise((r) => two.ws.once("message", r))
  const rec2 = h.live.sockets[2]!
  assert.ok(rec2.frames[0] instanceof Uint8Array)
  assert.deepEqual([...(rec2.frames[0] as Uint8Array)], [1, 2, 3])
  two.ws.close()
  await closedWith(two.ws)
}))
