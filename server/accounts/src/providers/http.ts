/**
 * The one way a key leaves the server: a single question to the address stored with it. A redirect is an answer like any other and is never followed,
 * so the key goes nowhere else (AS-2). `ask` is for a service that knows no list of its models: an empty request, which costs nothing as nobody can answer it. Nothing is logged. Whatever goes wrong on the way, and an answer that takes too long, is cut short or is
 * longer than such answers are, is no answer.
 */
import { once } from "node:events"
import http, { type IncomingMessage } from "node:http"
import https from "node:https"
import { PROVIDER_ANSWER } from "../limits.ts"

export interface HttpAnswer {
  kind: "answer"
  body: string
  status: number
  /** Their names in small letters. */
  headers: Record<string, string | undefined>
}

export type HttpResult = HttpAnswer | { kind: "no_answer" }

export interface HttpPort {
  get(url: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResult>
  /** The same as a POST of `{}`. */
  ask(url: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResult>
}

/** All of it, or undefined when it is too long: leaving the loop hangs up. */
async function wholeBody(res: IncomingMessage): Promise<string | undefined> {
  const pieces: Buffer[] = []
  let bytes = 0
  for await (const piece of res as AsyncIterable<Buffer>) {
    bytes += piece.length
    if (bytes > PROVIDER_ANSWER) return undefined
    pieces.push(piece)
  }
  return Buffer.concat(pieces).toString("utf8")
}

async function question(url: string, headers: Record<string, string>, timeoutMs: number, body?: string): Promise<HttpResult> {
  try {
    const over = new URL(url).protocol === "https:" ? https : http
    // A connection of its own: none is kept open to a provider between two questions.
    const req = over.request(url, {
      method: body === undefined ? "GET" : "POST", agent: false, signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json", "user-agent": "nebrio-host", ...(body === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }), ...headers },
    })
    // `once` hears what goes wrong before the answer; what goes wrong later ends the reading of the body, and the request says it once more.
    req.on("error", () => {})
    req.end(body)
    const [res] = (await once(req, "response")) as [IncomingMessage]
    const said = await wholeBody(res)
    if (said === undefined) return { kind: "no_answer" }
    return { kind: "answer", status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([name, value]) => [name, String(value)])), body: said }
  } catch {
    return { kind: "no_answer" }
  }
}

export const realHttp: HttpPort = {
  get: (url, headers, timeoutMs) => question(url, headers, timeoutMs),
  ask: (url, headers, timeoutMs) => question(url, headers, timeoutMs, "{}"),
}
