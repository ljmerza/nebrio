/**
 * The whole of pairing, connecting, renewing, replacing and removing, over real TLS on loopback with made-up devices.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto"
import { connect } from "node:tls"
import { readByName, loadSample, assertSameMeaning } from "../../codec/src/testing/index.ts"
import {
  ask, asDevice, byKey, closedWith, deviceKeys, join, openSocket, pairBody, pairDevice, renew, selfMade, sleep, until, SERVER_TEST, withWayIn,
} from "./helpers.ts"
import { DAY, NEVER_CAME_AFTER_MS, SWEEP_MS } from "../src/values.ts"

test("CS-1, CS-2, CS-7: hello (which needs nothing and holds nothing secret), one question with the code, then the live connection; the certificate is the server's, for this key, 180 days", SERVER_TEST, () => withWayIn({}, async (h) => {
  const hello = await ask(h.port, { path: "/v1/hello" })
  assert.equal(hello.status, 200)
  assert.deepEqual(Object.keys(hello.json()).sort(), ["appOffer", "machine", "name", "pairing", "product", "serverId", "speaks", "version"])
  const helloBody = readByName("http.hello.answer", hello.text)
  assert.ok(helloBody.ok)
  assert.equal(hello.json().pairing, false)
  assert.deepEqual(hello.json().speaks, [1])
  assert.equal(hello.serverFingerprint, h.wayIn.facts().identity!.fingerprint, "the pinned certificate is the one the server reports")

  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  assert.equal((await ask(h.port, { path: "/v1/hello" })).json().pairing, true)
  const keys = deviceKeys()
  const p = await join(h, shown.shown.code, keys)
  assert.equal(p.status, 200, p.text)
  assert.ok(readByName("http.pair.answer", p.text).ok)
  const ca = p.json()
  assert.deepEqual(Object.keys(ca).sort(), Object.keys(loadSample("http.pair.answer").value as object).sort())
  assert.equal(ca.name, "attic-box")
  const der = Buffer.from(ca.certificate, "base64")
  const x = new X509Certificate(der)
  const server = new X509Certificate(h.storage.identity.current().kind === "ok" ? (h.storage.identity.current() as { certificateText: string }).certificateText : "")
  assert.ok(x.verify(server.publicKey), "issued by the server's own key")
  assert.ok(x.checkIssued(server))
  assert.equal(x.publicKey.export({ type: "spki", format: "der" }).toString("hex"), Buffer.from(keys.spki).toString("hex"))
  assert.equal(ca.renewFrom, ca.notAfter - 60 * 86_400_000)
  assert.ok(Math.abs(ca.notAfter - (h.time.now() + 180 * 86_400_000)) < 2000)

  const devices = h.storage.devices.list()
  assert.equal(devices.length, 1)
  assert.equal(devices[0]!.deviceId, ca.deviceId)
  assert.equal(devices[0]!.name, "Pantry phone")
  assert.equal(devices[0]!.keySha256, createHash("sha256").update(keys.spki).digest("hex"))
  assert.ok(!JSON.stringify(devices).includes(ca.certificate), "CS-7: what is kept lets nobody in")
  assert.equal(h.notices.filter((n) => n.kind === "device_paired").length, 1)

  const { ws } = await openSocket(h.port, "/v1/live", { key: keys.keyPem, cert: x.toString() })
  ws.send("echo")
  const echoed = await new Promise<string>((r) => ws.once("message", (m) => r(String(m))))
  assert.equal(echoed, "echo:" + ca.deviceId)
  assert.equal(h.wayIn.connections.connected(ca.deviceId), 1)
  ws.close()
  await closedWith(ws)
}))

test("CS-6: the same installation with another key takes the place of its lost one, whose connections close 4210; another installation is a second device", SERVER_TEST, () => withWayIn({}, async (h) => {
  const first = await pairDevice(h, { appMark: "app-a" })
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(first))
  const closing = closedWith(ws)
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const pa = (await join(h, shown.shown.code, deviceKeys(), { appMark: "app-a" })).json()
  assert.equal(pa.replaced, first.deviceId)
  assert.notEqual(pa.deviceId, first.deviceId)
  assertSameMeaning(Object.keys(pa).sort(), Object.keys(loadSample("http.pair.answer~replaced").value as object).sort())
  assert.equal(await closing, 4210)
  assert.deepEqual(h.storage.devices.list().map((d) => d.deviceId), [pa.deviceId])
  const old = await ask(h.port, { path: "/v1/anything", ...asDevice(first) })
  assert.equal(old.status, 401)
  assert.equal(old.json().cause, "device_unknown")

  await pairDevice(h, { appMark: "app-b" })
  assert.equal(h.storage.devices.list().length, 2, "a reinstalled app is a new device")
}))

test("PROTOCOL 2.2: the same key pairing again is the same device: its id stays, its name is the new one, and its connections made before close 4210", SERVER_TEST, () => withWayIn({}, async (h) => {
  const first = await pairDevice(h, { appMark: "app-a", name: "Pantry phone" })
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(first))
  const closing = closedWith(ws)
  h.time.advance(DAY)
  const again = await pairDevice(h, { appMark: "app-once-it-was-bare", name: "Hall phone", keys: first.keys })
  assert.equal(await closing, 4210)
  assert.equal(again.deviceId, first.deviceId)
  assert.notEqual(again.fingerprint, first.fingerprint)
  const [d, ...more] = h.storage.devices.list()
  assert.deepEqual([d!.name, d!.pairedAt, d!.appMark, more], ["Hall phone", h.time.now(), "app-once-it-was-bare", []])
  assert.equal(typeof d!.lastConnectedAt, "number", "it has been here before")
}))

test("PROTOCOL 2.2, broken off halfway: the yes that didn't arrive is given again to the key that used the code, as long as the code would have lasted, and to nobody else", SERVER_TEST, () => withWayIn({}, async (h) => {
  await pairDevice(h, { appMark: "app-a" })
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const { code } = shown.shown
  const keys = deviceKeys()
  // Two at once, as when the app has given up waiting for the first and asks again.
  const both = await Promise.all([join(h, code, keys, { appMark: "app-a" }), join(h, code, keys, { appMark: "app-a" })])
  assert.deepEqual(both.map((x) => x.status), [200, 200])
  h.wayIn.closePairing()
  const third = await join(h, code, keys, { appMark: "app-a" })
  const said = [...both, third].map((x) => x.json())
  assert.equal(new Set(said.map((x) => `${x.deviceId} ${x.replaced}`)).size, 1, "the same yes")
  assert.equal(new Set(said.map((x) => x.certificate)).size, 3, "with a new certificate")
  assert.equal(h.storage.devices.list().length, 1)
  assert.equal(h.notices.filter((n) => n.kind === "device_paired").length, 2)
  const live = await openSocket(h.port, "/v1/live", { key: keys.keyPem, cert: new X509Certificate(Buffer.from(said[2].certificate, "base64")).toString() })
  assert.equal(live.refused, undefined)
  live.ws.close()

  assert.equal((await join(h, code, deviceKeys())).json().cause, "no_code_showing", "another key")
  h.wayIn.showPairing()
  assert.equal((await join(h, code, deviceKeys())).json().cause, "code_spent")
  // Taken off by the owner since: a code that was used lets nobody back in.
  await h.wayIn.devices.remove(said[0].deviceId, "owner")
  assert.equal((await join(h, code, keys)).json().cause, "code_spent")

  const last = h.wayIn.showPairing()
  assert.ok(last.ok)
  assert.equal((await join(h, last.shown.code, keys)).status, 200)
  h.time.advance(12 * 60_000)
  assert.equal((await join(h, last.shown.code, keys)).json().cause, "code_spent", "its time is over")
}))

test("PROTOCOL 2.2: a device that never connected goes after a day, and the owner is told; one that did stays, also where that couldn't be written down at first", SERVER_TEST, () => withWayIn({}, async (h) => {
  const never = await pairDevice(h, { appMark: "app-never" })
  const came = await pairDevice(h, { appMark: "app-came" })
  const unwritten = await pairDevice(h, { appMark: "app-unwritten" })
  const real = h.storage.devices.connected.bind(h.storage.devices)
  for (const d of [came, unwritten]) {
    if (d === unwritten) h.storage.devices.connected = async () => Promise.reject(new Error("ENOSPC"))
    const { ws } = await openSocket(h.port, "/v1/live", asDevice(d))
    ws.close()
    await closedWith(ws)
  }
  h.time.advance(NEVER_CAME_AFTER_MS - 1)
  await sleep(20)
  assert.equal(h.storage.devices.list().length, 3)
  h.time.advance(SWEEP_MS)
  await until(() => h.storage.devices.list().length === 2, "the removal")
  assert.deepEqual(h.storage.devices.list().map((d) => d.deviceId), [came.deviceId, unwritten.deviceId])
  assert.ok(h.notices.some((n) => n.kind === "device_removed" && n.deviceId === never.deviceId && n.by === "never_came"))
  h.storage.devices.connected = real
  h.time.advance(SWEEP_MS)
  await until(() => h.storage.devices.get(unwritten.deviceId)!.lastConnectedAt !== undefined, "written after all")
}))

test("CS-6: renewing gives a new certificate; connections made with the old one close 4210; the old one gets certificate_needed", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(d))
  const closing = closedWith(ws)
  const renewed = await renew(h, d)
  assert.equal(await closing, 4210)
  assert.notEqual(renewed.fingerprint, d.fingerprint)
  assert.equal(h.storage.devices.get(d.deviceId)!.certificate.fingerprint, renewed.fingerprint)
  const old = await openSocket(h.port, "/v1/live", asDevice(d))
  assert.equal(old.refused?.status, 401)
  assert.equal(JSON.parse(old.refused!.body).cause, "certificate_needed")
  const now = await openSocket(h.port, "/v1/live", asDevice(renewed))
  assert.equal(now.refused, undefined)
  now.ws.close()
  await closedWith(now.ws)
}))

test("a device back after its certificate ran out is still known: it hears certificate_needed, and gets the next one with the old, with one it made itself, and with nothing it hasn't the key for", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  h.time.jump(181 * 86_400_000)
  const r = await ask(h.port, { path: "/v1/files/content", ...asDevice(d) })
  assert.equal(r.status, 401)
  assert.equal(r.json().cause, "certificate_needed")
  const stranger = deviceKeys()
  assert.equal((await ask(h.port, { method: "POST", path: "/v1/certificate", ...byKey(stranger) })).json().cause, "device_unknown")
  // A copy of the device's certificate, without its key: TLS doesn't get that far.
  await assert.rejects(async () => ask(h.port, { method: "POST", path: "/v1/certificate", key: stranger.keyPem, cert: d.certificateText }))
  const byOwn = await renew(h, d, byKey(d.keys))
  const renewed = await renew(h, d)
  assert.notEqual(renewed.fingerprint, byOwn.fingerprint)
  const ok = await openSocket(h.port, "/v1/live", asDevice(renewed))
  assert.equal(ok.refused, undefined)
  ok.ws.close()
  await closedWith(ok.ws)
}))

test("VS-31: removing a device on the server closes its live connections and its terminal with 4330 at once", SERVER_TEST, () => withWayIn({}, async (h) => {
  const opened: string[] = []
  h.wayIn.addSocketRoute({
    path: "/v1/terminal",
    credential: "device",
    maxFrame: 64 * 1024,
    accept: (req) => (req.query.get("session") === "s1" ? { open: (s) => (opened.push(s.deviceId), { frame: () => undefined, closed: () => undefined }) } : { refused: { cause: "invalid", says: "There is no such session.", retry: "no" } }),
  })
  const d = await pairDevice(h)
  const other = await pairDevice(h, { appMark: "app-other" })
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  const term = await openSocket(h.port, "/v1/terminal?session=s1", asDevice(d))
  const otherLive = await openSocket(h.port, "/v1/live", asDevice(other))
  assert.deepEqual(opened, [d.deviceId])
  const changes: string[] = []
  h.wayIn.devices.onChange((c) => changes.push(c.kind))
  const a = closedWith(live.ws)
  const b = closedWith(term.ws)
  assert.equal(await h.wayIn.devices.remove(d.deviceId, "owner"), "removed")
  assert.deepEqual(await Promise.all([a, b]), [4330, 4330])
  assert.equal(otherLive.ws.readyState, otherLive.ws.OPEN, "the other device is untouched")
  assert.ok(changes.includes("removed"))
  const after = await ask(h.port, { path: "/v1/x", ...asDevice(d) })
  assert.equal(after.json().cause, "device_unknown")
  await sleep(20)
  assert.equal(h.live.sockets.find((s) => s.socket.deviceId === d.deviceId)!.closed, 4330, "the live core hears closed(4330)")
  otherLive.ws.close()
  await closedWith(otherLive.ws)
}))

test("server.forget_me: the live core removes the device after its answer; its connections close 4330", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(d))
  const closing = closedWith(ws)
  assert.equal(await h.wayIn.devices.remove(d.deviceId, "itself"), "removed")
  assert.equal(await closing, 4330)
  assert.equal(h.notices.some((n) => n.kind === "device_removed" && n.by === "itself"), true)
}))

test("CS-10 (server side), devices_changed material: listing for a viewer marks thisDevice and connectedNow, and reads as DeviceListing", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "i1", name: "Pantry‮ phone\n2" })
  h.time.advance(1000)
  const b = await pairDevice(h, { appMark: "i2" })
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(a))
  await sleep(20)
  const read = h.wayIn.devices.listFor(a.deviceId)
  assert.ok(read.kind === "ok")
  const list = read.devices
  assert.equal(list.length, 2)
  assert.equal(list[0]!.deviceId, b.deviceId, "newest first")
  const mine = list.find((x) => x.deviceId === a.deviceId)!
  assert.equal(mine.thisDevice, true)
  assert.equal(mine.connectedNow, true)
  assert.equal(mine.name, "Pantry phone 2", "CS-10-like cleaning: one line, no direction marks")
  const ev = { type: "devices_changed", seq: 2, devices: list, paired: list[0] }
  assert.ok(readByName("devices_changed", JSON.stringify(ev)).ok)
  ws.close()
  await closedWith(ws)
}))

test("rename by the owner: cleaned, kept, others told", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const told: string[] = []
  h.wayIn.devices.onChange((c) => told.push(c.kind))
  assert.equal(await h.wayIn.devices.rename(d.deviceId, "  Old\tphone​  "), "renamed")
  assert.equal(h.storage.devices.get(d.deviceId)!.name, "Old phone")
  assert.equal(await h.wayIn.devices.rename("dev-none", "x"), "gone")
  assert.deepEqual(told, ["renamed"])
}))

test("PROTOCOL 2.2: a code is only looked at when the connection shows a P-256 key: without one it is certificate_needed or invalid, and the code still lives", SERVER_TEST, () => withWayIn({}, async (h) => {
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const body = pairBody(shown.shown.code)
  const post = async (by: { key?: string; cert?: string }) => {
    const r = await ask(h.port, { method: "POST", path: "/v1/join", body, ...by })
    return `${r.status} ${r.json().cause} ${r.json().field}`
  }
  assert.equal(await post({}), "401 certificate_needed undefined")
  assert.equal(await post(byKey(deviceKeys("secp384r1"))), "400 invalid undefined")
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const ofRsa = selfMade(deviceKeys(), { spki: new Uint8Array(rsa.publicKey.export({ type: "spki", format: "der" })) })
  assert.equal(await post({ key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), cert: ofRsa.toString() }), "400 invalid undefined")
  assert.equal(h.wayIn.pairingLive(), true)
  assert.equal(h.storage.devices.list().length, 0)
  // What the certificate says is nobody's business: who signed it, for when, and in what name.
  const keys = deviceKeys()
  const odd = selfMade(keys, { signer: deviceKeys().privateKey, from: 0, until: 1000 })
  const r = await ask(h.port, { method: "POST", path: "/v1/join", body, key: keys.keyPem, cert: odd.toString() })
  assert.equal(r.status, 200)
  const pub = new X509Certificate(Buffer.from(r.json().certificate, "base64")).publicKey
  assert.equal(pub.asymmetricKeyDetails?.namedCurve, "prime256v1")
}))

test("PROTOCOL 1.1: no session is taken up again, so every connection has signed its own handshake", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  for (const maxVersion of ["TLSv1.2", "TLSv1.3"] as const) {
    const once = (session?: Buffer): Promise<{ reused: boolean; session?: Buffer }> => new Promise((resolve, reject) => {
      let given = session
      const s = connect({ host: "127.0.0.1", port: h.port, rejectUnauthorized: false, maxVersion, ...asDevice(d), ...(session ? { session } : {}) }, () => s.write("GET /v1/hello HTTP/1.1\r\nhost: x\r\n\r\n"))
      s.on("session", (x) => (given = x))
      s.on("error", reject)
      s.once("data", () => {
        resolve({ reused: s.isSessionReused(), ...(given ? { session: given } : {}) })
        s.destroy()
      })
    })
    const first = await once()
    assert.equal((await once(first.session)).reused, false, maxVersion)
  }
}))
