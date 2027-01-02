/**
 * Certificates for tests, written by hand: Node can read X.509 but not make it, and no outside program is run for it.
 * Everything is EC P-256 with SHA-256, as the contract has it.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto"
import { isIPv4, isIPv6 } from "node:net"

export interface Keys { privateKey: KeyObject; publicKey: KeyObject }
export interface Certificate {
  der: Buffer
  pem: string
  keys: Keys
  /** The private key as PEM, as `node:tls` takes it. */
  keyPem: string
  /** What a pairing link has as `proof` and an app holds on to: the DER's SHA-256 in hex. */
  fingerprint: string
}

/** What a server knows a device by: the SHA-256 of its public key. */
export const keyOf = (publicKey: KeyObject): string => createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex")

export const newKeys = (): Keys => generateKeyPairSync("ec", { namedCurve: "P-256" })

// --- DER (ITU-T X.690) ---------------------------------------------------------------------------------------------

/** A piece to be written: a type, and either its content or the pieces it holds. */
interface Piece { type: number; holds: Buffer | (Buffer | Piece)[] }
const TYPE = { yesNo: 0x01, number: 0x02, bits: 0x03, bytes: 0x04, name: 0x06, text: 0x0c, shortTime: 0x17, longTime: 0x18, list: 0x30, group: 0x31 }

/** `n` in groups of `width` bits, the highest first. */
function split(n: number, width: number): number[] {
  const low = n % 2 ** width
  return n < 2 ** width ? [low] : [...split((n - low) / 2 ** width, width), low]
}

/** The bytes of a piece and of all it holds. Its length is one byte below 128; else a byte that counts, with its top bit set, and then the length. */
function write(p: Buffer | Piece): Buffer {
  if (Buffer.isBuffer(p)) return p
  const content = Buffer.isBuffer(p.holds) ? p.holds : Buffer.concat(p.holds.map(write))
  const length = split(content.length, 8)
  return Buffer.from([p.type, ...(content.length < 128 ? [] : [128 + length.length]), ...length, ...content])
}

const list = (...holds: (Buffer | Piece)[]): Piece => ({ type: TYPE.list, holds })
const yes: Piece = { type: TYPE.yesNo, holds: Buffer.of(255) }
/** From bytes; a first bit that is set would make it negative, so a 0 goes before it. */
const number = (bytes: Buffer): Piece => ({ type: TYPE.number, holds: Buffer.from(bytes[0]! > 127 ? [0, ...bytes] : bytes) })
/** `spare`: how many bits of the last byte mean nothing. */
const bitString = (bytes: Buffer, spare = 0): Piece => ({ type: TYPE.bits, holds: Buffer.from([spare, ...bytes]) })
/** A registered name, as `2.5.4.3`: the first two numbers in one, then each in groups of seven bits, with the top bit on all but its last. */
function registered(dotted: string): Piece {
  const [first, second, ...rest] = dotted.split(".").map(Number)
  const bytes = [first! * 40 + second!, ...rest].flatMap((n) => split(n, 7).map((group, i, all) => (i + 1 < all.length ? group + 128 : group)))
  return { type: TYPE.name, holds: Buffer.from(bytes) }
}
const COMMON_NAME = registered("2.5.4.3")
const called = (cn: string): Piece => list({ type: TYPE.group, holds: [list(COMMON_NAME, { type: TYPE.text, holds: Buffer.from(cn, "utf8") })] })
/** Up to 2049 a certificate writes the year with two digits, from 2050 on with four (RFC 5280, 4.1.2.5). */
function moment(at: number): Piece {
  const [day, clock] = new Date(at).toISOString().split("T") as [string, string]
  const long = `${day.replaceAll("-", "")}${clock.slice(0, 8).replaceAll(":", "")}Z`
  return Number(long.slice(0, 4)) < 2050 ? { type: TYPE.shortTime, holds: Buffer.from(long.slice(2)) } : { type: TYPE.longTime, holds: Buffer.from(long) }
}
const extension = (id: string, critical: boolean, value: Piece): Piece => list(registered(id), ...(critical ? [yes] : []), { type: TYPE.bytes, holds: write(value) })
const ECDSA_SHA256 = registered("1.2.840.10045.4.3.2")

/** The pieces that lie one behind the other in `b`, each with its head and without it. */
function* piecesOf(b: Buffer): Generator<{ whole: Buffer; content: Buffer }> {
  while (b.length > 0) {
    const said = b[1] ?? 0
    const extra = said < 128 ? 0 : said - 128
    const head = 2 + extra
    const size = extra === 0 ? said : b.length >= head && extra <= 4 ? b.readUIntBE(2, extra) : NaN
    if (said === 128 || !(head + size <= b.length)) throw new Error("not a whole piece of DER")
    yield { whole: b.subarray(0, head + size), content: b.subarray(head, head + size) }
    b = b.subarray(head + size)
  }
}

const pem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`
export const fingerprintOf = (der: Buffer): string => createHash("sha256").update(der).digest("hex")

function ipBytes(ip: string): Buffer {
  if (isIPv4(ip)) return Buffer.from(ip.split(".").map(Number))
  const [head, tail] = ip.split("::")
  const part = (s: string | undefined) => (s ? s.split(":").map((x) => parseInt(x, 16)) : [])
  const a = part(head)
  const b = part(tail)
  const words = [...a, ...Array<number>(8 - a.length - b.length).fill(0), ...b]
  return Buffer.from(words.flatMap((w) => [w >> 8, w & 255]))
}

export interface CertificateWishes {
  name: string
  from: number
  until: number
  keys?: Keys
  /** Who signs it; itself when left out. */
  by?: Certificate & { name?: string }
  /** Host names and addresses it is good for. */
  hosts?: string[]
  /** It may sign others. */
  authority?: boolean
  /** What it may be used for; servers' certificates serve, devices' certificates ask. */
  use?: "client" | "server"
  /** The public key to certify when only that is known (from a handshake); `keys` is then nobody's. */
  publicKey?: KeyObject
}

export function makeCertificate(w: CertificateWishes): Certificate {
  const keys = w.keys ?? newKeys()
  const publicKey = w.publicKey ?? keys.publicKey
  const signer = w.by?.keys.privateKey ?? keys.privateKey
  const issuer = w.by ? subjectOf(w.by.der) : called(w.name)
  const extensions = [extension("2.5.29.19", true, w.authority ? list(yes) : list())]
  if (w.authority) extensions.push(extension("2.5.29.15", true, bitString(Buffer.of(0x86), 1))) // signs certificates, lists and handshakes
  if (w.use) extensions.push(extension("2.5.29.37", false, list(registered(w.use === "server" ? "1.3.6.1.5.5.7.3.1" : "1.3.6.1.5.5.7.3.2"))))
  // [7] an address, [2] a host's name
  if (w.hosts?.length) extensions.push(extension("2.5.29.17", false, list(...w.hosts.map((h): Piece => (isIPv4(h) || isIPv6(h) ? { type: 0x87, holds: ipBytes(h) } : { type: 0x82, holds: Buffer.from(h) })))))
  const inner = write(list(
    { type: 0xa0, holds: [number(Buffer.of(2))] }, // [0] version 3
    number(Buffer.of(1, ...randomBytes(15))),
    list(ECDSA_SHA256),
    issuer,
    list(moment(w.from), moment(w.until)),
    called(w.name),
    publicKey.export({ type: "spki", format: "der" }),
    { type: 0xa3, holds: [list(...extensions)] }, // [3]
  ))
  const out = write(list(inner, list(ECDSA_SHA256), bitString(sign("sha256", inner, signer))))
  return { der: out, pem: pem(out), keys, keyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }) as string, fingerprint: fingerprintOf(out) }
}

/** The subject of a certificate as its bytes have it, to be written as the issuer of the next: the sixth thing in the first part of it. */
function subjectOf(certificate: Buffer): Buffer {
  const [all] = piecesOf(certificate)
  const [signed] = piecesOf(all!.content)
  return [...piecesOf(signed!.content)][5]!.whole
}

/** A certificate read back from its text, for a tool in another process. */
export function certificateFrom(certificateText: string, keyPem: string): Certificate {
  const der = Buffer.from(new X509Certificate(certificateText).raw)
  const privateKey = createPrivateKey(keyPem)
  return { der, pem: certificateText, keyPem, keys: { privateKey, publicKey: createPublicKey(privateKey) }, fingerprint: fingerprintOf(der) }
}

/** What a device writes for its key itself, before a server has given it one: it vouches for nothing (PROTOCOL §2.2). */
export const selfMade = (keys: Keys): Certificate => makeCertificate({ name: "a device", from: Date.UTC(2020, 0), until: Date.UTC(2049, 0), keys })
