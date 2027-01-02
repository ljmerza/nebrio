/**
 * Other parts' routes behind the same judging. A route never sees a request that wasn't judged; its body
 * is limited before it sees it; it can't take a visitor's path or open a path without a credential.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { createHash } from "node:crypto"
import { REFUSED } from "../src/says.ts"
import type { JudgedRequest } from "../src/routes.ts"
import { ANSWER_SLICE_BYTES, CODE_LIFE_MS } from "../src/values.ts"
import { ask, asDevice, byKey, pairDevice, startWayIn, rawTls, untilClosed, tempDir, openSocket, closedWith, SERVER_TEST, withWayIn } from "./helpers.ts"

test("a route is only called for a judged request, with the device, the socket's addresses and a limited body", SERVER_TEST, () => withWayIn({}, async (h) => {
  const seen: JudgedRequest[] = []
  h.wayIn.addRoute({
    method: "POST", path: "/v1/app-logs", credential: "device", takes: { body: "whole", max: 1000 },
    handle: (req, reply) => {
      seen.push(req)
      reply.json(200, JSON.stringify({ savedAt: "/x", size: req.body!.length }))
    },
  })
  let streamed = 0
  h.wayIn.addRoute({
    method: "PUT", path: "/v1/uploads/", credential: "device", takes: { body: "stream", max: 5000 },
    handle: async (req, reply) => {
      seen.push(req)
      for await (const c of req.stream!) streamed += c.length
      reply.json(200, JSON.stringify({ param: req.param }))
    },
  })
  h.wayIn.addRoute({ method: "GET", path: "/v1/throws", credential: "device", takes: { body: "none" }, handle: () => { throw new Error("secret detail /home/x") } })
  h.wayIn.addRoute({ method: "GET", path: "/v1/silent", credential: "device", takes: { body: "none" }, handle: () => undefined })
  h.wayIn.addRoute({
    method: "GET", path: "/v1/headers", credential: "device", takes: { body: "none" },
    handle: (_req, reply) => reply.send(200, { "content-type": "text/plain", "access-control-allow-origin": "*", "set-cookie": "a=b", "cache-control": "public", "x-file": "1" }, "hi"),
  })
  // Longer than what is given to the network at a time, and no whole number of those.
  const long = Buffer.from(Array.from({ length: 2 * ANSWER_SLICE_BYTES + 777 }, (_, i) => i % 251))
  h.wayIn.addRoute({ method: "GET", path: "/v1/long", credential: "device", takes: { body: "none" }, handle: (_req, reply) => reply.send(200, { "content-type": "application/octet-stream" }, new Uint8Array(long)) })
  h.wayIn.addRoute({ method: "GET", path: "/v1/empty", credential: "device", takes: { body: "none" }, handle: (_req, reply) => reply.send(204, {}) })
  const d = await pairDevice(h)
  const got = await ask(h.port, { path: "/v1/long", ...asDevice(d) })
  assert.equal(got.headers["content-length"], String(long.length))
  assert.ok(got.body.equals(long))
  assert.equal((await ask(h.port, { path: "/v1/empty", ...asDevice(d) })).status, 204)

  assert.equal((await ask(h.port, { method: "POST", path: "/v1/app-logs", body: "log" })).status, 401)
  assert.equal((await ask(h.port, { method: "POST", path: "/v1/app-logs", body: "log", ...byKey(d.keys) })).status, 401)
  assert.equal(seen.length, 0, "never called for a refused request")

  const ok = await ask(h.port, { method: "POST", path: "/v1/app-logs", body: "log line", headers: { "x-forwarded-for": "203.0.113.31", "content-type": "text/plain" }, ...asDevice(d) })
  assert.equal(ok.status, 200)
  const r = seen[0]!
  assert.equal(r.device.deviceId, d.deviceId)
  assert.equal(r.device.certificateFingerprint, d.fingerprint)
  assert.equal(r.remote, "127.0.0.1", "from the socket, not the header")
  assert.equal(r.local.port, h.port)
  assert.equal(Buffer.from(r.body!).toString(), "log line")
  assert.equal(r.header("content-type"), "text/plain")

  const big = await ask(h.port, { method: "POST", path: "/v1/app-logs", body: "x".repeat(1001), ...asDevice(d) })
  assert.equal(big.status, 413)
  assert.equal(big.json().limit, 1000)
  assert.equal(seen.length, 1)

  const up = await ask(h.port, { method: "PUT", path: "/v1/uploads/up-0c4f8e", body: "y".repeat(4000), ...asDevice(d) })
  assert.deepEqual(up.json(), { param: "up-0c4f8e" })
  assert.equal(streamed, 4000)
  const upBig = await ask(h.port, { method: "PUT", path: "/v1/uploads/up-1", body: "y".repeat(6000), ...asDevice(d) })
  assert.equal(upBig.status, 413)
  for (const p of ["/v1/uploads/", "/v1/uploads/%2e%2e", "/v1/uploads/..", "/v1/uploads/a/b"]) {
    const t = await ask(h.port, { method: "PUT", path: p, body: "z", ...asDevice(d) })
    assert.ok([400, 501].includes(t.status), p)
  }
  const thrown = await ask(h.port, { path: "/v1/throws", ...asDevice(d) })
  assert.equal(thrown.status, 500)
  assert.ok(!thrown.text.includes("secret detail"), "nothing private said")
  assert.equal((await ask(h.port, { path: "/v1/silent", ...asDevice(d) })).status, 500)
  const hd = await ask(h.port, { path: "/v1/headers", ...asDevice(d) })
  assert.equal(hd.text, "hi")
  assert.equal(hd.headers["access-control-allow-origin"], undefined)
  assert.equal(hd.headers["set-cookie"], undefined)
  assert.equal(hd.headers["cache-control"], "no-store")
  assert.equal(hd.headers["x-file"], "1")
  assert.equal((await ask(h.port, { method: "DELETE", path: "/v1/app-logs", ...asDevice(d) })).status, 400, "a method the route doesn't take")
}))

test("CS-22: routes can't take the way in's own paths, can't be open without a credential, and can't be added twice", SERVER_TEST, () => withWayIn({}, async (h) => {
  const route = { method: "GET" as const, credential: "device" as const, takes: { body: "none" as const }, handle: () => undefined }
  for (const p of ["/admin", "/join", "/v1//x", "/v1/app.apk", "/v1/certificate", "/v1/hello", "/v1/live", "/v1/join", "v3/x"]) {
    assert.throws(() => h.wayIn.addRoute({ ...route, path: p }), p)
  }
  assert.throws(() => h.wayIn.addRoute({ ...route, path: "/v1/open", credential: "none" as never }))
  h.wayIn.addRoute({ ...route, path: "/v1/files/content" })
  assert.throws(() => h.wayIn.addRoute({ ...route, path: "/v1/files/content" }))
  assert.throws(() => h.wayIn.addSocketRoute({ path: "/v1/live", credential: "device", maxFrame: 10, accept: () => ({ refused: { cause: "x", says: "x", retry: "no" } }) }))
}))

test("CS-26: a socket route judges its own pass after the credential; refusals are plain HTTP; frames over its limit close it", SERVER_TEST, () => withWayIn({}, async (h) => {
  const passes = new Map([["p1", ""]])
  const frames: (string | Uint8Array)[] = []
  h.wayIn.addSocketRoute({
    path: "/v1/terminal", credential: "device", maxFrame: 100,
    accept: (req) => {
      const p = req.query.get("pass") ?? ""
      if (!passes.has(p)) return { refused: { cause: "gone", says: "No.", retry: "no" } }
      passes.delete(p)
      return { open: () => ({ frame: (f) => frames.push(f), closed: () => undefined }) }
    },
  })
  const d = await pairDevice(h)
  assert.equal((await openSocket(h.port, "/v1/terminal?pass=p1", {})).refused?.status, 401, "credential first")
  const t = await openSocket(h.port, "/v1/terminal?pass=p1", asDevice(d))
  assert.equal(t.refused, undefined)
  const again = await openSocket(h.port, "/v1/terminal?pass=p1", asDevice(d))
  assert.equal(again.refused?.status, 404)
  t.ws.send("k")
  t.ws.send("x".repeat(101))
  assert.equal(await closedWith(t.ws), 1009)
  assert.deepEqual(frames, ["k"])
}))

test("CS-49, CS-52, PROTOCOL 2.4: the app file: offered and sent as it lies on the host, whole, ranges, If-Range, 416, no file → 404; served without a credential", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    const file = path.join(t.dir, "app.apk")
    const bytes = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251))
    await fsp.writeFile(file, bytes)
    const sha = createHash("sha256").update(bytes).digest("hex")
    const offer = { offer: { version: "1.0", versionCode: 10000, size: 5000, sha256: sha, source: "release" as const }, path: file }
    const h2 = await startWayIn({ dir: t.dir, appFile: offer })
    try {
      const whole = await ask(h2.port, { path: "/v1/app.apk" })
      assert.equal(whole.status, 200)
      assert.equal(whole.headers["content-type"], "application/vnd.android.package-archive")
      assert.equal(whole.headers["etag"], `"${sha}"`)
      assert.equal(whole.headers["accept-ranges"], "bytes")
      assert.equal(whole.headers["content-length"], "5000")
      assert.ok(whole.body.equals(bytes))
      const part = await ask(h2.port, { path: "/v1/app.apk", headers: { range: "bytes=1000-", "if-range": `"${sha}"` } })
      assert.equal(part.status, 206)
      assert.equal(part.headers["content-range"], "bytes 1000-4999/5000")
      assert.ok(part.body.equals(bytes.subarray(1000)))
      const changed = await ask(h2.port, { path: "/v1/app.apk", headers: { range: "bytes=1000-", "if-range": '"old"' } })
      assert.equal(changed.status, 200, "a different file: the whole new one")
      const tail = await ask(h2.port, { path: "/v1/app.apk", headers: { range: "bytes=-10" } })
      assert.ok(tail.body.equals(bytes.subarray(4990)))
      const beyond = await ask(h2.port, { path: "/v1/app.apk", headers: { range: "bytes=9000-" } })
      assert.equal(beyond.status, 416)
      assert.equal(beyond.headers["content-range"], "bytes */5000")
      assert.deepEqual(beyond.json(), REFUSED.pastTheEnd())
      const hello = await ask(h2.port, { path: "/v1/hello" })
      assert.deepEqual(hello.json().appOffer, offer.offer, "unchanged, with where it came from")
    } finally {
      await h2.stop()
    }
    const h3 = await startWayIn({ dir: t.dir })
    try {
      const none = await ask(h3.port, { path: "/v1/app.apk" })
      assert.equal(none.status, 404)
      assert.equal(none.json().cause, "gone")
      assert.equal((await ask(h3.port, { path: "/v1/hello" })).json().appOffer, null)
    } finally {
      await h3.stop()
    }
  } finally {
    await t.cleanup()
  }
})

test("CS-18, PROTOCOL 2.3: the pairing page exists only while a code is live; it holds no code and builds the hand-over in its script", SERVER_TEST, () => withWayIn({ serverName: "attic<script>alert(1)</script>" }, async (h) => {
  assert.equal((await ask(h.port, { path: "/join" })).status, 404)
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const page = await ask(h.port, { path: "/join" })
  assert.equal(page.status, 200)
  assert.match(String(page.headers["content-type"]), /^text\/html/)
  assert.ok(!page.text.includes(shown.shown.code), "the code never reaches the page")
  assert.ok(!page.text.includes("<script>alert"), "the name is escaped")
  assert.ok(page.text.includes("intent://join#"))
  assert.ok(page.text.includes("location.hash"))
  assert.ok(page.text.includes("the releases page of the Nebrio project"), "no app file: where the released one is")
  const s = await rawTls(h.port)
  s.write("GET /join HTTP/1.1\r\nhost: 203.0.113.9:443\r\nconnection: close\r\n\r\n")
  const got = await untilClosed(s, 3000)
  assert.ok(got.data.toString().includes(`127.0.0.1:${h.port}`))
  assert.ok(!got.data.toString().includes("203.0.113.9"))
  h.time.advance(CODE_LIFE_MS)
  assert.equal((await ask(h.port, { path: "/join" })).status, 404)
}))
