/**
 * The certificates (RFC 5280): the server's own, which it signs itself, and the devices'. Signing and reading back is Node's; what Node has nothing for
 * is here: putting a certificate together.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto"
import { bits, bool, explicit, octets, oid, seq, set, smallInt, time, tlv, uint, utf8 } from "./der.ts"
import { CERTIFICATE_BEGINS_EARLIER_MS, DEVICE_CERTIFICATE_LASTS_MS, SERVER_CERTIFICATE_LASTS_YEARS } from "./values.ts"

/** Names out of the registry: the key and the signature (RFC 5480, RFC 5758), the parts of a name and the extensions (RFC 5280). */
export const OID = {
  authorityKeyId: "2.5.29.35",
  basicConstraints: "2.5.29.19",
  clientAuth: "1.3.6.1.5.5.7.3.2",
  commonName: "2.5.4.3",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
  ecPublicKey: "1.2.840.10045.2.1",
  extKeyUsage: "2.5.29.37",
  keyUsage: "2.5.29.15",
  prime256v1: "1.2.840.10045.3.1.7",
  serverAuth: "1.3.6.1.5.5.7.3.1",
  subjectKeyId: "2.5.29.14",
} as const

export function fingerprintOf(b: Uint8Array | string): string {
  return createHash("sha256").update(b).digest("hex")
}

/** The same day and hour so many years on (or back); 29 February becomes 1 March where there is none. */
export function yearsFrom(ms: number, years: number): number {
  const d = new Date(ms)
  d.setUTCFullYear(d.getUTCFullYear() + years)
  return d.getTime()
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading one back.

export interface CertificateFacts {
  /** SHA-256 of the whole, hex: what apps pin and the list of devices keeps. */
  fingerprint: string
  /** Hex, small letters. */
  serial: string
  countsFrom: number
  countsUntil: number
  /** The whole of it, DER. */
  whole: Uint8Array
}

/** Reads a certificate, DER or PEM. `null`: it is none. */
export function readCertificate(certificate: string | Uint8Array): CertificateFacts | null {
  try {
    const read = new X509Certificate(certificate)
    return {
      fingerprint: fingerprintOf(read.raw),
      serial: read.serialNumber.toLowerCase(),
      countsFrom: Date.parse(read.validFrom),
      countsUntil: Date.parse(read.validTo),
      whole: new Uint8Array(read.raw),
    }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Keys.

/** A point of P-256 written out: 4, and two coordinates of 32 bytes each. */
const POINT_BYTES = 1 + 2 * 32
/** What stands before the point in every such key's SubjectPublicKeyInfo (RFC 5480): the kind of key, and that bits follow which fill whole bytes. */
const BEFORE_THE_POINT = Buffer.from(seq(seq(oid(OID.ecPublicKey), oid(OID.prime256v1)), bits(new Uint8Array(POINT_BYTES)))).subarray(0, -POINT_BYTES)

/** Whether a key, DER, is of the one kind we take: EC P-256 with its point written out. A key has only one such form, so its hash is one too. */
export const isP256 = (spki: Uint8Array): boolean =>
  spki.length === BEFORE_THE_POINT.length + POINT_BYTES && BEFORE_THE_POINT.equals(spki.subarray(0, BEFORE_THE_POINT.length)) && spki[BEFORE_THE_POINT.length] === 4

// ---------------------------------------------------------------------------------------------------------------------
// Making them.

/** Whose a certificate is: a name with one part. */
const named = (commonName: string): Uint8Array => seq(set(seq(oid(OID.commonName), utf8(commonName))))
const SIGNED_WITH = seq(oid(OID.ecdsaWithSha256))

/** What tells a key from others in a certificate: the first 20 bytes of its point's SHA-256 (RFC 7093 §2, the first way). */
function keyId(spki: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(spki.subarray(-POINT_BYTES)).digest().subarray(0, 20))
}

/**
 * The number that tells one certificate of an issuer from all its others. Drawn by lot, so that no counter need be kept over restarts:
 * 16 bytes never come up twice. RFC 5280 wants it above zero: the topmost bit, the sign, is off, and the lowest of that byte on, so that no
 * leading zero is lost and every serial has the same length.
 */
function newSerial(): Uint8Array {
  const drawn = new Uint8Array(randomBytes(16))
  drawn[0] = (drawn[0]! & 0x7f) | 0x01
  return drawn
}

interface ToMake {
  madeBy: string
  madeFor: string
  /** The key it speaks for, DER (SubjectPublicKeyInfo). */
  spki: Uint8Array
  from: number
  until: number
  extensions: { id: string; critical?: true; value: Uint8Array }[]
}

/** Puts one together in the order of RFC 5280 §4.1 and signs it. A date in it has whole seconds; what is less falls away. */
function makeCertificate(c: ToMake, signer: KeyObject): CertificateFacts {
  // DER leaves their order open; by the number of their id it is the same in every certificate, whoever adds one.
  const inOrder = c.extensions.toSorted((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }))
  const extensions = inOrder.map(({ id, critical, value }) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value)))
  const body = seq(
    explicit(0, smallInt(2)), // version 3
    uint(newSerial()),
    SIGNED_WITH,
    named(c.madeBy),
    seq(time(c.from), time(c.until)),
    named(c.madeFor),
    c.spki,
    explicit(3, seq(...extensions)),
  )
  return readCertificate(seq(body, SIGNED_WITH, bits(sign("sha256", body, signer))))!
}

/** A certificate's names hold ids of ours; whatever isn't one doesn't get in. */
const idOnly = (text: string): string => text.replace(/[^A-Za-z0-9._-]/g, "")

const spkiOf = (key: KeyObject): Uint8Array => new Uint8Array(createPublicKey(key).export({ type: "spki", format: "der" }))

export interface KeyAndCert {
  keyPem: string
  certificateText: string
  facts: CertificateFacts
}

/**
 * A new key and a certificate the server signs for itself: `CN=server <serverId> and its devices`, which is all it speaks for. It serves TLS and signs the devices' certificates;
 * who trusts it does so by its fingerprint alone (SAFETY CS-1).
 */
export function makeServerCertificate(serverId: string, now: number): KeyAndCert {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  const spki = spkiOf(privateKey)
  const name = `server ${idOnly(serverId)} and its devices`
  const facts = makeCertificate({
    madeBy: name,
    madeFor: name,
    spki,
    from: now - CERTIFICATE_BEGINS_EARLIER_MS,
    until: yearsFrom(now, SERVER_CERTIFICATE_LASTS_YEARS),
    extensions: [
      { id: OID.subjectKeyId, value: octets(keyId(spki)) },
      { id: OID.keyUsage, critical: true, value: bits(Uint8Array.of(0b1000_0100), 2) }, // bit 0 digitalSignature, bit 5 keyCertSign
      { id: OID.basicConstraints, critical: true, value: seq(bool(true), smallInt(0)) }, // signs others, and those sign none
      { id: OID.extKeyUsage, value: seq(oid(OID.serverAuth), oid(OID.clientAuth)) }, // clientAuth too: it issues client certificates
    ],
  }, privateKey)
  return { keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), certificateText: new X509Certificate(facts.whole).toString(), facts }
}

/** A device's certificate for the key it showed, signed by the server: `CN=<deviceId>`, only good for saying who one is to a server. */
export function issueDeviceCertificate(server: { keyPem: string; certificateText: string }, deviceId: string, spki: Uint8Array, now: number): CertificateFacts {
  const key = createPrivateKey(server.keyPem)
  return makeCertificate({
    madeBy: new X509Certificate(server.certificateText).subject.replace(/^CN=/, ""),
    madeFor: idOnly(deviceId),
    spki,
    from: now - CERTIFICATE_BEGINS_EARLIER_MS,
    until: now + DEVICE_CERTIFICATE_LASTS_MS,
    extensions: [
      { id: OID.subjectKeyId, value: octets(keyId(spki)) },
      { id: OID.keyUsage, critical: true, value: bits(Uint8Array.of(0b1000_0000), 7) }, // bit 0 digitalSignature
      { id: OID.basicConstraints, critical: true, value: seq() },
      { id: OID.authorityKeyId, value: seq(tlv(0x80, keyId(spkiOf(key)))) },
      { id: OID.extKeyUsage, value: seq(oid(OID.clientAuth)) },
    ],
  }, key)
}
