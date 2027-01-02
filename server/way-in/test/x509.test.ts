/**
 * Certificates made here, checked against Node's X509Certificate and against openssl (tests only); and which keys are taken.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { X509Certificate, createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto"
import { oid, seq, tlv } from "../src/der.ts"
import { issueDeviceCertificate, isP256, makeServerCertificate, readCertificate, OID } from "../src/x509.ts"
import { deviceKeys, tempDir, SERVER_TEST } from "./helpers.ts"

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)

test("the server's certificate: P-256, self-issued, fifteen years, a CA for its devices; read back the same by Node and by us", () => {
  const s = makeServerCertificate("srv-7f3a91", NOW)
  const x = new X509Certificate(s.facts.whole)
  assert.equal(x.subject, "CN=server srv-7f3a91 and its devices")
  assert.equal(x.issuer, x.subject)
  assert.ok(x.verify(x.publicKey))
  assert.equal(x.ca, true)
  assert.equal(x.publicKey.asymmetricKeyDetails?.namedCurve, "prime256v1")
  assert.ok(x.checkPrivateKey(createPrivateKey(s.keyPem)))
  const r = readCertificate(s.facts.whole)!
  assert.equal(r.countsUntil, new Date(x.validTo).getTime())
  assert.equal(r.countsFrom, new Date(x.validFrom).getTime())
  assert.equal(r.fingerprint, x.fingerprint256.replace(/:/g, "").toLowerCase())
  assert.equal(r.serial, x.serialNumber.toLowerCase())
  assert.equal(r.countsUntil, Date.UTC(2041, 11, 14, 12, 0, 0))
  assert.deepEqual(readCertificate(s.certificateText), r)
  // After 2049 the dates are GeneralizedTime, and still read the same.
  const late = makeServerCertificate("srv-late", Date.UTC(2045, 0, 1))
  assert.equal(readCertificate(late.facts.whole)!.countsUntil, new Date(new X509Certificate(late.facts.whole).validTo).getTime())
})

test("a device's certificate: for its key, 180 days, client authentication, checked by openssl", SERVER_TEST, async () => {
  const s = makeServerCertificate("srv-1", NOW)
  const k = deviceKeys()
  const c = issueDeviceCertificate(s, "dev-91c4e2", k.spki, NOW)
  const x = new X509Certificate(c.whole)
  assert.equal(x.subject, "CN=dev-91c4e2")
  assert.equal(x.ca, false)
  assert.ok(x.checkIssued(new X509Certificate(s.facts.whole)))
  assert.ok(x.verify(new X509Certificate(s.facts.whole).publicKey))
  assert.ok(x.checkPrivateKey(k.privateKey))
  assert.deepEqual(x.keyUsage, [OID.clientAuth])
  assert.equal(x.issuer, "CN=server srv-1 and its devices")
  assert.equal(c.countsUntil, NOW + 180 * 86_400_000)
  assert.ok(!x.verify(k.publicKey))
  const t = await tempDir()
  try {
    await fsp.writeFile(path.join(t.dir, "ca.pem"), s.certificateText)
    await fsp.writeFile(path.join(t.dir, "dev.pem"), x.toString())
    const out = execFileSync("openssl", ["verify", "-attime", String(NOW / 1000 + 60), "-purpose", "sslclient", "-CAfile", path.join(t.dir, "ca.pem"), path.join(t.dir, "dev.pem")], { encoding: "utf8" })
    assert.match(out, /OK/)
    const text = execFileSync("openssl", ["x509", "-in", path.join(t.dir, "dev.pem"), "-noout", "-text"], { encoding: "utf8" })
    assert.match(text, /TLS Web Client Authentication/)
    assert.match(text, /CA:FALSE/)
    const sv = execFileSync("openssl", ["verify", "-attime", String(NOW / 1000 + 60), "-purpose", "sslserver", "-CAfile", path.join(t.dir, "ca.pem"), path.join(t.dir, "ca.pem")], { encoding: "utf8" })
    assert.match(sv, /OK/)
  } finally {
    await t.cleanup()
  }
})

test("a certificate cut at every byte is none, and nothing throws", () => {
  const { whole } = makeServerCertificate("srv", NOW).facts
  for (let n = 0; n < whole.length; n++) assert.equal(readCertificate(whole.subarray(0, n)), null, `cut at ${n}`)
})

test("one kind of key is taken, in its one form: P-256 with its point written out", () => {
  const k = deviceKeys()
  const point = k.spki.subarray(-65)
  const spkiWith = (curve: string, pt: Uint8Array, unused = 0): Uint8Array => seq(seq(oid(OID.ecPublicKey), oid(curve)), tlv(0x03, new Uint8Array([unused, ...pt])))
  assert.deepEqual([...spkiWith(OID.prime256v1, point)], [...k.spki], "made by hand as Node makes it")
  const compressed = spkiWith(OID.prime256v1, new Uint8Array([0x02 | (point[64]! & 1), ...point.subarray(1, 33)]))
  assert.ok(createPublicKey({ key: Buffer.from(compressed), format: "der", type: "spki" }), "a good key, the same one, written another way")
  const others: [string, Uint8Array][] = [
    ["compressed", compressed], ["bits left over", spkiWith(OID.prime256v1, point, 3)], ["another curve of the same size", spkiWith("1.3.132.0.10", point)],
    ["P-384", deviceKeys("secp384r1").spki], ["RSA", new Uint8Array(generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "der" }))],
    ["cut", k.spki.subarray(0, -1)], ["longer", new Uint8Array([...k.spki, 0])], ["nothing", new Uint8Array(0)],
  ]
  assert.equal(isP256(k.spki), true)
  for (const [what, spki] of others) assert.equal(isP256(spki), false, what)
})
