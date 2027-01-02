/**
 * The first message of an encrypted connection (DESIGN §10.15 "Judging a connection", step 3): which name it
 * says it wants, read whole before a byte of it goes on. It may come in single bytes and over several records. Nothing in
 * it is guessed: what isn't exactly one plain name is `hidden`.
 */
import { TLS_FIRST_BYTES } from "../values.ts"

export type Opening =
  /** More of it has to come. */
  | { r: "more" }
  /** It names this one, in the clear. */
  | { r: "name"; name: string }
  /** No name, two of them, an encrypted one, or something that can't be read. */
  | { r: "hidden" }
  /** Not an encrypted connection at all. */
  | { r: "not_tls" }

const SERVER_NAME = 0
/** Encrypted openings: ECH, its outer list, and what came before it (ESNI). */
const ENCRYPTED = new Set([0xfe0d, 0xfd00, 0xffce])

export function readOpening(b: Buffer): Opening {
  if (b.length === 0) return { r: "more" }
  if (b[0] !== 0x16) return { r: "not_tls" }
  // The records' insides put together until the whole first message is there.
  let at = 0
  let msg = Buffer.alloc(0)
  for (;;) {
    if (msg.length >= 4) {
      if (msg[0] !== 1) return { r: "hidden" }
      const need = 4 + msg.readUIntBE(1, 3)
      if (need > TLS_FIRST_BYTES) return { r: "hidden" }
      if (msg.length >= need) {
        // More than the one message before the other side has answered: nothing honest sends that.
        if (msg.length > need) return { r: "hidden" }
        return nameIn(msg.subarray(4, need))
      }
    }
    if (b.length > TLS_FIRST_BYTES) return { r: "hidden" }
    if (b.length - at < 5) return b.length - at > 0 && b[at] !== 0x16 ? { r: "hidden" } : { r: "more" }
    if (b[at] !== 0x16 || b[at + 1] !== 3) return { r: "hidden" }
    const len = b.readUInt16BE(at + 3)
    if (len === 0 || len > TLS_FIRST_BYTES) return { r: "hidden" }
    if (b.length - at - 5 < len) return { r: "more" }
    msg = Buffer.concat([msg, b.subarray(at + 5, at + 5 + len)])
    at += 5 + len
  }
}

class Short extends Error {}
class Cursor {
  at = 0
  readonly b: Buffer
  constructor(b: Buffer) {
    this.b = b
  }
  take(n: number): Buffer {
    if (this.at + n > this.b.length) throw new Short()
    this.at += n
    return this.b.subarray(this.at - n, this.at)
  }
  /** What a length of `size` bytes says follows. */
  part(size: number): Buffer {
    return this.take(this.take(size).readUIntBE(0, size))
  }
  get done(): boolean {
    return this.at === this.b.length
  }
}

function nameIn(hello: Buffer): Opening {
  try {
    const c = new Cursor(hello)
    c.take(2 + 32)
    c.part(1)
    c.part(2)
    c.part(1)
    if (c.done) return { r: "hidden" }
    const ext = new Cursor(c.part(2))
    if (!c.done) return { r: "hidden" }
    const seen = new Set<number>()
    let name: string | null = null
    while (!ext.done) {
      const type = ext.take(2).readUInt16BE(0)
      const body = ext.part(2)
      if (seen.has(type) || ENCRYPTED.has(type)) return { r: "hidden" }
      seen.add(type)
      if (type !== SERVER_NAME) continue
      const list = new Cursor(new Cursor(body).part(2))
      if (list.b.length + 2 !== body.length || list.take(1)[0] !== 0) return { r: "hidden" }
      const n = list.part(2)
      if (!list.done || n.length === 0 || n.length > 253 || !n.every((x) => x > 0x20 && x < 0x7f)) return { r: "hidden" }
      name = n.toString("latin1").toLowerCase()
    }
    return name === null ? { r: "hidden" } : { r: "name", name }
  } catch {
    return { r: "hidden" }
  }
}
