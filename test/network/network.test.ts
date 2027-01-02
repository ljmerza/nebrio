import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { X509Certificate } from "node:crypto"
import { request } from "node:https"
import { connect as connectTcp } from "node:net"
import { connect, createServer, type TLSSocket } from "node:tls"
import type { AddressInfo } from "node:net"
import { test } from "node:test"
import { certificateFrom, fingerprintOf, keyOf, makeCertificate, newKeys, selfMade } from "./certificates.ts"
import { FakeNames, hangingUp, notNebrio, otherCertificate, redirecting, refusing, sayingNonsense, silent, withoutTls, wrongTime, type Place } from "./network.ts"

const T = { timeout: 60_000 }
const day = 86_400_000

test("a certificate made here is one that others can read: names, dates, use, who signed it", () => {
  const now = Date.UTC(2026, 11, 14)
  const ca = makeCertificate({ name: "made-up authority", from: now, until: now + 30 * day, authority: true })
  const leaf = makeCertificate({ name: "maker", from: now, until: now + 30 * 365 * day, by: ca, hosts: ["maker.example", "127.0.0.1", "fd00::17"], use: "server" })
  const x = new X509Certificate(leaf.der)
  assert.equal(x.subject, "CN=maker")
  assert.equal(x.issuer, "CN=made-up authority")
  assert.ok(x.verify(ca.keys.publicKey) && x.checkIssued(new X509Certificate(ca.der)))
  assert.equal(x.checkHost("maker.example"), "maker.example")
  assert.equal(x.checkIP("127.0.0.1"), "127.0.0.1")
  assert.ok(x.checkIP("fd00::17"))
  assert.equal(new Date(x.validTo).getUTCFullYear(), 2056)
  assert.equal(x.fingerprint256.replaceAll(":", "").toLowerCase(), leaf.fingerprint)
  assert.equal(new X509Certificate(ca.der).ca, true)
  assert.equal(x.ca, false)
  assert.equal(certificateFrom(leaf.pem, leaf.keyPem).fingerprint, leaf.fingerprint)
})

test("what a device writes for its key itself is signed by that key and names nobody; a certificate from elsewhere for the same key has the same `keyOf`", () => {
  const keys = newKeys()
  const own = new X509Certificate(selfMade(keys).der)
  assert.ok(own.verify(keys.publicKey))
  assert.equal(keyOf(own.publicKey), keyOf(keys.publicKey))
  assert.notEqual(keyOf(newKeys().publicKey), keyOf(keys.publicKey))
  const given = makeCertificate({ name: "dev-1", from: 0, until: day, by: makeCertificate({ name: "a server", from: 0, until: day }), publicKey: keys.publicKey })
  assert.equal(keyOf(new X509Certificate(given.der).publicKey), keyOf(keys.publicKey))
})

test("openssl reads one the same way", { ...T, skip: !hasOpenssl() }, () => {
  const c = makeCertificate({ name: "x", from: Date.now(), until: Date.now() + day, hosts: ["a.example"] })
  assert.match(execFileSync("openssl", ["x509", "-noout", "-subject", "-ext", "subjectAltName"], { input: c.pem, encoding: "utf8" }), /CN ?= ?x[\s\S]*DNS:a\.example/)
})
function hasOpenssl(): boolean {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

test("a device's certificate is shown to the server in the handshake", T, async (t) => {
  const now = Date.now()
  const own = makeCertificate({ name: "server", from: now - day, until: now + day, use: "server" })
  const device = makeCertificate({ name: "device", from: now - day, until: now + day, by: own, use: "client" })
  const seen: string[] = []
  const server = createServer({ cert: own.pem, key: own.keyPem, requestCert: true, rejectUnauthorized: false }, (s: TLSSocket) => {
    seen.push(fingerprintOf(s.getPeerCertificate(true).raw))
    s.end()
  })
  await new Promise<void>((d) => server.listen(0, "127.0.0.1", d))
  t.after(() => server.close())
  const s = connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", cert: device.pem, key: device.keyPem, rejectUnauthorized: false })
  await new Promise((d) => s.resume().on("close", d))
  assert.deepEqual(seen, [device.fingerprint])
})

const ask = (p: Place, ms = 300): Promise<string> =>
  new Promise((done) => {
    const q = request({ host: p.host, port: p.port, path: "/v1/hello", rejectUnauthorized: false, agent: false, timeout: ms }, (r) => {
      r.resume().on("end", () => done(`${r.statusCode} ${r.headers["location"] ?? r.headers["content-type"] ?? ""}`.trim()))
    })
    q.on("timeout", () => q.destroy(Object.assign(new Error(), { code: "TIMEOUT" })))
    q.on("error", (e: NodeJS.ErrnoException) => done(e.code ?? e.message))
    q.end()
  })

test("each place behaves as its name says", T, async (t) => {
  const certificate = makeCertificate({ name: "s", from: 0, until: Date.now() + day })
  const places = { refusing: await refusing(), silent: await silent(), hangingUp: await hangingUp(), other: await otherCertificate(), over: await wrongTime("over"), early: await wrongTime("not_yet"), away: await redirecting(certificate, "https://elsewhere.example/"), printer: await notNebrio(certificate), plain: await withoutTls() }
  t.after(() => Promise.all(Object.values(places).map((p) => p.close())))
  assert.equal(await ask(places.refusing), "ECONNREFUSED")
  assert.equal(await ask(places.silent), "TIMEOUT")
  assert.ok(places.silent.tries === 1 && places.silent.bytes > 0)
  assert.equal(await ask(places.hangingUp), "ECONNRESET")
  assert.equal(await ask(places.other), "200")
  assert.ok(places.other.bytes > 0, "a place notes that it was spoken to")
  assert.equal(await ask(places.away), "302 https://elsewhere.example/")
  assert.equal(await ask(places.printer), "200 text/html")
  assert.match(await ask(places.plain), /EPROTO|WRONG_VERSION/)
  assert.ok(Date.parse(new X509Certificate(places.over.certificate.der).validTo) < Date.now())
  assert.ok(Date.parse(new X509Certificate(places.early.certificate.der).validFrom) > Date.now())
})

test("a name can point elsewhere the second time, be unknown, or never answer", T, async (t) => {
  const place = await silent()
  t.after(() => place.close())
  const names = new FakeNames().set("box.example", ["192.168.0.17"], ["127.0.0.1", "fd00::1"]).set("nobody.example", "unknown").set("mute.example", "silent")
  assert.deepEqual(await names.addresses("box.example"), [{ address: "192.168.0.17", family: 4 }])
  const s = connectTcp({ host: "box.example", port: place.port, lookup: names.lookup })
  await new Promise((d) => s.once("connect", d))
  s.destroy()
  await assert.rejects(names.addresses("nobody.example"), { code: "ENOTFOUND" })
  await assert.rejects(names.addresses("never.told"), { code: "ENOTFOUND" })
  assert.equal(await Promise.race([names.addresses("mute.example"), new Promise((d) => setTimeout(d, 20, "nothing"))]), "nothing")
  assert.deepEqual(names.asked, ["box.example", "box.example", "nobody.example", "never.told", "mute.example"])
})

test("a listener that isn't what was looked for says its nonsense and hears what it was told", { timeout: 60_000 }, async (t) => {
  const place = await sayingNonsense("???")
  t.after(() => place.close())
  const s = connectTcp(place.port, place.host)
  let got = ""
  s.on("data", (d: Buffer) => (got += d) === "???" && s.write("describe"))
  while (got !== "??????") await new Promise((d) => s.once("data", d))
  s.destroy()
  assert.deepEqual([place.tries, place.bytes], [1, 8])
})
