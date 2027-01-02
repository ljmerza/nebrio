/**
 * HTTP as the way in speaks it: the headers every answer carries (PROTOCOL §1.1: no CORS, `nosniff`, `no-store`), refusals as `http.refusal`,
 * bodies read within a limit, request targets read strictly, and ranges.
 */
import { STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http"
import type { Duplex } from "node:stream"
import { httpStatusOf, serverBroke, writeHttp, type Refusal } from "../../codec/src/index.ts"
import { GOODBYE_WITHIN_MS } from "./values.ts"

export const BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
})

/** Headers a route may not set: they would let other origins read answers, keep something in a browser, or are the way in's own. */
export const forbiddenHeader = (name: string): boolean =>
  /^(?:access-control-.*|connection|set-cookie2?|transfer-encoding)$/i.test(name) || Object.hasOwn(BASE_HEADERS, name.toLowerCase())

/** Writes a JSON answer (already written by the codec's writer). */
export function sendJson(res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  if (res.headersSent || res.destroyed) return
  const bytes = Buffer.from(body, "utf8")
  res.writeHead(status, { ...extra, ...BASE_HEADERS, "content-type": "application/json", "content-length": String(bytes.length) })
  res.end(bytes)
}

/** The body of a refusal, written strictly; a refusal the writer won't take becomes a plain `server_broke`. */
function refusalBody(refusal: Refusal): string {
  try {
    return writeHttp("http.refusal", refusal)
  } catch {
    return writeHttp("http.refusal", serverBroke())
  }
}

/** When it may be tried again, for whoever reads headers only. */
const retryAfter = ({ retryAfterSeconds }: Refusal): Record<string, string> => (retryAfterSeconds === undefined ? {} : { "retry-after": String(retryAfterSeconds) })

export interface RefuseOptions {
  /** Close the connection after answering (the body wasn't read). */
  close?: boolean
  headers?: Record<string, string>
  /** One other than the cause's own (PROTOCOL §2.2). */
  status?: number
}

export function sendRefusal(res: ServerResponse, refusal: Refusal, o: RefuseOptions = {}): void {
  sendJson(res, o.status ?? httpStatusOf(refusal), refusalBody(refusal), { ...o.headers, ...retryAfter(refusal), ...(o.close ? { connection: "close" } : {}) })
}

/** A refusal written straight onto a socket: an upgrade that is refused (PROTOCOL §3.1: plain HTTP), or a head that can't be read. Then closed. */
export function refuseUpgrade(socket: Duplex, refusal: Refusal, status = httpStatusOf(refusal)): void {
  const body = refusalBody(refusal)
  const headers = { ...BASE_HEADERS, "content-type": "application/json", "content-length": Buffer.byteLength(body), ...retryAfter(refusal), connection: "close" }
  const head = [`HTTP/1.1 ${status} ${STATUS_CODES[status]}`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)]
  if (socket.writable) socket.end(`${head.join("\r\n")}\r\n\r\n${body}`)
  setTimeout(() => socket.destroy(), GOODBYE_WITHIN_MS).unref()
}

// ---------------------------------------------------------------------------------------------------------------------
// The request target.

export interface Target {
  /** The path, if it is written plainly; null for anything odd: escapes, dots for a folder, doubled slashes, a whole address. */
  path: string | null
  query: URLSearchParams
}

/** Every piece between two slashes has a letter that isn't a dot; only the last may be empty. */
const PLAIN_PATH = /^(?:\/(?=\.*[A-Za-z0-9_~-])[A-Za-z0-9._~-]+)*\/?$/

export function readTarget(url = ""): Target {
  const [, path, query] = /^([^?#]*)(?:\?([^#]*))?$/.exec(url) ?? []
  return { path: path && PLAIN_PATH.test(path) ? path : null, query: new URLSearchParams(query) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Bodies.

type BodyRead = { ok: true; bytes: Uint8Array } | { ok: false; why: "too_large"; size?: number } | { ok: false; why: "aborted" }

/** The length a request says its body has. Node has refused two that differ, and one beside chunks. */
export function lengthAnnounced(req: IncomingMessage): number | null {
  const said = req.headers["content-length"]
  return said === undefined ? null : Number(said)
}

/** Reads a whole body of up to `max` bytes; what is more isn't waited for, nor read when it is declared. */
export function readBody(req: IncomingMessage, max: number): Promise<BodyRead> {
  const size = lengthAnnounced(req)
  if (size !== null && size > max) return Promise.resolve({ ok: false, why: "too_large", size })
  return new Promise((resolve) => {
    const pieces: Buffer[] = []
    let bytes = 0
    const cut = (): void => done({ ok: false, why: "aborted" })
    const heard = {
      close: cut,
      data: (piece: Buffer): void => {
        bytes += piece.length
        pieces.push(piece)
        if (bytes > max) done({ ok: false, why: "too_large" })
      },
      end: (): void => done({ ok: true, bytes: new Uint8Array(Buffer.concat(pieces)) }),
      error: cut,
    }
    const done = (read: BodyRead): void => {
      for (const [event, fn] of Object.entries(heard)) req.off(event, fn)
      if (!read.ok) req.pause()
      resolve(read)
    }
    for (const [event, fn] of Object.entries(heard)) req.on(event, fn)
  })
}

/** The body as a stream of chunks that ends with an error once it goes over `max`. */
export async function* limitedBody(req: IncomingMessage, max: number): AsyncGenerator<Uint8Array> {
  let n = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    n += chunk.length
    if (n > max) throw new BodyTooLarge(max)
    yield new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length)
  }
}

export class BodyTooLarge extends Error {
  readonly limit: number
  constructor(limit: number) {
    super("body over its limit")
    this.limit = limit
    this.name = "BodyTooLarge"
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Ranges (RFC 9110 §14), one range only: a header that asks for more, or can't be read, is as good as none.

export type RangeAsk = { kind: "whole" } | { kind: "part"; start: number; end: number } | { kind: "unsatisfiable" }

export function readRange(header: string | undefined, size: number): RangeAsk {
  const [, from, to] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header ?? "") ?? []
  if (from === undefined || to === undefined || from + to === "") return { kind: "whole" }
  // Without a beginning it is the last so many; without an end, all from there.
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from)
  const last = from === "" || to === "" ? size - 1 : Number(to)
  if (from !== "" && last < start && to !== "") return { kind: "whole" }
  return start < size ? { kind: "part", start, end: Math.min(last, size - 1) } : { kind: "unsatisfiable" }
}
