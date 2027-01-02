/**
 * Calling another part's route (`routes.ts`) for a request that was judged: what the part gets to see of it, its body held to its limit, and an
 * answer that carries the way in's own headers whatever the part says.
 */
import type { IncomingMessage, ServerResponse } from "node:http"
import { serverBroke, tooLarge, type Refusal } from "../../codec/src/index.ts"
import type { Device } from "../../storage/src/index.ts"
import { BASE_HEADERS, BodyTooLarge, lengthAnnounced, forbiddenHeader, limitedBody, readBody, sendJson, sendRefusal } from "./http.ts"
import { sourceKey } from "./net-ranges.ts"
import type { HttpRoute, JudgedRequest, Method, Reply } from "./routes.ts"
import { ANSWER_SLICE_BYTES } from "./values.ts"

/** Where a request goes: the path of its route, what stands after a prefix, and the query. */
export interface Aim {
  method: Method
  path: string
  param: string | null
  query: URLSearchParams
}

/** A request as a part gets it, its body still to come. `gone` tells when its connection is. */
export function judgedRequest(req: IncomingMessage, aim: Aim, device: Device, certificateFingerprint: string, gone: { once(event: "close", fn: () => void): unknown }): JudgedRequest {
  const cut = new AbortController()
  gone.once("close", () => cut.abort())
  return {
    ...aim,
    header(name) {
      const [value, ...more] = req.headersDistinct[name.toLowerCase()] ?? []
      return more.length === 0 ? value : undefined
    },
    device: { deviceId: device.deviceId, name: device.name, certificateFingerprint },
    remote: sourceKey(req.socket.remoteAddress),
    local: { address: sourceKey(req.socket.localAddress), port: req.socket.localPort ?? 0 },
    body: null,
    stream: null,
    signal: cut.signal,
  }
}

/** A whole answer in pieces: given to the network at once, one that is slowly taken would look as if it stood still (`ANSWER_STANDS_STILL_MS`). */
function* slices(whole: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at < whole.length; at += ANSWER_SLICE_BYTES) yield whole.subarray(at, at + ANSWER_SLICE_BYTES)
}

/** The first answer counts; any later one is dropped. */
function replyTo(res: ServerResponse): Reply {
  let sent = false
  const first = (): boolean => !sent && (sent = true)
  return {
    get sent() {
      return sent
    },
    json(status, body) {
      if (first()) sendJson(res, status, body)
    },
    refuse(refusal, status) {
      if (first()) sendRefusal(res, refusal, status === undefined ? {} : { status })
    },
    async send(status, headers, body) {
      if (!first()) return
      const own = Object.entries(headers).filter(([name]) => !forbiddenHeader(name)).map(([name, value]) => [name.toLowerCase(), String(value)])
      const all: Record<string, string> = { ...Object.fromEntries(own), ...BASE_HEADERS }
      if (body === undefined) return void res.writeHead(status, all).end()
      const whole = typeof body === "string" ? Buffer.from(body, "utf8") : body instanceof Uint8Array ? body : null
      if (whole) all["content-length"] ??= String(whole.length)
      try {
        res.writeHead(status, all)
        const closed = new Promise<void>((resolve) => res.once("close", resolve))
        for await (const piece of whole ? slices(whole) : (body as AsyncIterable<Uint8Array>)) {
          if (res.destroyed) return
          if (!res.write(piece)) await Promise.race([closed, new Promise<void>((resolve) => res.once("drain", resolve))])
        }
        res.end()
      } catch {
        res.destroy() // half an answer can't be taken back: the other side sees that it is cut
      }
    },
  }
}

/** Reads the body as the route takes it and calls it. */
export async function callRoute(route: HttpRoute, judged: JudgedRequest, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { takes } = route
  const unread = { close: true }
  const declared = lengthAnnounced(req)
  if (takes.body === "none") {
    // Whatever comes along isn't read, so nothing after it can be.
    if (declared || req.headers["transfer-encoding"] !== undefined) res.setHeader("connection", "close")
  } else if (declared !== null && declared > takes.max) return sendRefusal(res, tooLarge(takes.max, "bytes", declared), unread)
  else if (takes.body === "stream") judged.stream = limitedBody(req, takes.max)
  else {
    const read = await readBody(req, takes.max)
    if (read.ok) judged.body = read.bytes
    else if (read.why === "too_large") return sendRefusal(res, tooLarge(takes.max, "bytes"), unread)
    else return void req.socket.destroy()
  }
  const reply = replyTo(res)
  let refusal: Refusal = serverBroke()
  try {
    await route.handle(judged, reply)
  } catch (e) {
    if (reply.sent) return void res.destroy()
    if (e instanceof BodyTooLarge) refusal = tooLarge(e.limit, "bytes")
  }
  if (!reply.sent) sendRefusal(res, refusal, unread)
}
