/**
 * DER (ITU-T X.690), as far as certificates need it: every piece is a type, a length and a content, and a content can hold further pieces.
 * There is a function to write each type that a certificate of ours is made of. Nothing here reads: what comes from strangers Node reads.
 */
const TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  SEQUENCE: 0x30,
  SET: 0x31,
} as const

const LATIN = new TextEncoder()

/** A whole number's digits to a base, the highest first; 0 has one. */
function digits(n: number, base: number): number[] {
  const out = [n % base]
  for (let left = Math.floor(n / base); left > 0; left = Math.floor(left / base)) out.unshift(left % base)
  return out
}

export function tlv(tag: number, content: Uint8Array): Uint8Array {
  // Under 128 the length is one byte; from there on a byte says how many follow.
  const length = digits(content.length, 256)
  return Uint8Array.from([tag, ...(content.length < 0x80 ? length : [0x80 | length.length, ...length]), ...content])
}

const joined = (items: readonly Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(items))

export const seq = (...items: Uint8Array[]): Uint8Array => tlv(TAG.SEQUENCE, joined(items))
export const set = (...items: Uint8Array[]): Uint8Array => tlv(TAG.SET, joined(items))
export const bool = (v: boolean): Uint8Array => tlv(TAG.BOOLEAN, Uint8Array.of(v ? 0xff : 0))
export const octets = (b: Uint8Array): Uint8Array => tlv(TAG.OCTET_STRING, b)
export const utf8 = (s: string): Uint8Array => tlv(TAG.UTF8_STRING, LATIN.encode(s))
/** What X.509 writes as `[n] EXPLICIT`: a numbered wrapper round a piece that keeps its own type. */
export const explicit = (n: number, inner: Uint8Array): Uint8Array => tlv(0xa0 | n, inner)

/** Bits, of which the last byte leaves `unused` over. */
export const bits = (b: Uint8Array, unused = 0): Uint8Array => tlv(TAG.BIT_STRING, Uint8Array.of(unused, ...b))

/** A number from its bytes, highest first. The topmost bit is the sign, so one that would look negative gets a 0 before it; other leading zeros go. */
export function uint(b: Uint8Array): Uint8Array {
  const first = b.findIndex((x) => x !== 0)
  const body = first < 0 ? Uint8Array.of(0) : b.subarray(first)
  return tlv(TAG.INTEGER, body[0]! & 0x80 ? Uint8Array.of(0, ...body) : body)
}

export const smallInt = (n: number): Uint8Array => uint(Uint8Array.from(digits(n, 256)))

/** A name out of the registry of names (`1.2.840…`): the first two numbers share a byte; each is written in sevens of bits, all but its last byte marked. */
export function oid(dotted: string): Uint8Array {
  const [top, second, ...rest] = dotted.split(".").map(Number) as [number, number, ...number[]]
  return tlv(TAG.OID, Uint8Array.from([top * 40 + second, ...rest].flatMap((n) => digits(n, 128).map((d, at, all) => (at < all.length - 1 ? d | 0x80 : d)))))
}

/** A date the way RFC 5280 §4.1.2.5 asks: with two digits for the year up to 2049, with four from 2050 on; whole seconds, always UTC. */
export function time(ms: number): Uint8Array {
  const text = new Date(ms).toISOString().slice(0, 19).replace(/[-:T]/g, "") + "Z"
  return text < "2050" ? tlv(TAG.UTC_TIME, LATIN.encode(text.slice(2))) : tlv(TAG.GENERALIZED_TIME, LATIN.encode(text))
}
