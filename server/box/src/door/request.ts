/**
 * One request of an agent to its maker, read from a copy (DESIGN §10.22): its bytes are taken in as they come and never
 * touched, and what two readers could read in two ways isn't read at all. Whatever this doesn't understand never goes on.
 */
import { HEAD_BYTES_MAX, REQUEST_BYTES_MAX } from "../values.ts"

export interface Head {
  method: string
  target: string
  /** By their names in small letters. No name stands here twice: such a head isn't read. */
  headers: ReadonlyMap<string, string>
  /** How long the body is, by its own word. Nothing said is nothing sent: whatever comes behind such a head isn't read. */
  length: number
  /** How many bytes the head took, with the empty line behind it. */
  size: number
}

const END = Buffer.from("\r\n\r\n")
const NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
const FIRST = /^([A-Z]{1,20}) ([\x21-\x7e]{1,4096}) HTTP\/1\.1$/
const LENGTH = /^(0|[1-9][0-9]{0,9})$/

/** Reads a head, given whole with its end; a word for what was wrong with it when it can't be read in one way only. */
export function readHead(b: Buffer): Head | string {
  const lines = b.subarray(0, b.length - END.length).toString("latin1").split("\r\n")
  const first = FIRST.exec(lines[0]!)
  if (!first) return "its first line"
  const headers = new Map<string, string>()
  for (const l of lines.slice(1)) {
    const colon = l.indexOf(":")
    const name = l.slice(0, Math.max(0, colon))
    // A line that goes on from the one before begins with a space, and so has no name.
    if (!NAME.test(name)) return "a line of its head"
    const value = l.slice(colon + 1).replace(/^[ \t]+|[ \t]+$/g, "")
    if (!/^[\t\x20-\x7e]*$/.test(value)) return "a line of its head"
    const key = name.toLowerCase()
    if (headers.has(key)) return "a line said twice"
    headers.set(key, value)
  }
  if (headers.has("transfer-encoding")) return "a length said otherwise"
  const said = headers.get("content-length")
  if (said !== undefined && !LENGTH.test(said)) return "its length"
  return { method: first[1]!, target: first[2]!, headers, length: Number(said ?? 0), size: b.length }
}

/** The bytes of one request as they come. */
export class Incoming {
  #all = Buffer.allocUnsafe(8 * 1024)
  #n = 0
  #looked = 0
  head: Head | null = null

  /** Adds what came. `more`: not whole yet. `whole`: exactly one request and nothing behind it. Else why it can't be one. */
  add(b: Buffer): "more" | "head" | "whole" | { no: string } | "too_large" {
    if (this.#n + b.length > REQUEST_BYTES_MAX) return "too_large"
    if (this.#n + b.length > this.#all.length) {
      const most = this.head ? this.head.size + this.head.length : 0
      const next = Buffer.allocUnsafe(Math.min(REQUEST_BYTES_MAX, Math.max(this.#n + b.length, most, this.#all.length * 2)))
      this.#all.copy(next, 0, 0, this.#n)
      this.#all = next
    }
    b.copy(this.#all, this.#n)
    this.#n += b.length
    let now: "more" | "head" = "more"
    if (!this.head) {
      const at = this.bytes.indexOf(END, Math.max(0, this.#looked - END.length))
      this.#looked = this.#n
      if ((at < 0 ? this.#n : at + END.length) > HEAD_BYTES_MAX) return { no: "a head without end" }
      if (at < 0) return "more"
      const h = readHead(this.#all.subarray(0, at + END.length))
      if (typeof h === "string") return { no: h }
      if (h.size + h.length > REQUEST_BYTES_MAX) return "too_large"
      this.head = h
      now = "head"
    }
    const most = this.head.size + this.head.length
    if (this.#n > most) return { no: "something behind it" }
    return this.#n === most ? "whole" : now
  }
  get begun(): boolean {
    return this.#n > 0
  }
  get size(): number {
    return this.#n
  }
  /** The very bytes, all of them. */
  get bytes(): Buffer {
    return this.#all.subarray(0, this.#n)
  }
  get body(): Buffer {
    return this.bytes.subarray(this.head!.size)
  }
}
