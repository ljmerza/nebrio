/**
 * The fake network: places on this computer that behave as an address on a bad day does, and names that answer as a test
 * says. Nothing here leaves the computer.
 */
import { createServer as createTcp, type AddressInfo, type Server, type Socket } from "node:net"
import { createServer as createHttps } from "node:https"
import { createServer as createHttp, type RequestListener } from "node:http"
import type { LookupFunction } from "node:net"
import { makeCertificate, type Certificate } from "./certificates.ts"
import { DAY_MS } from "../numbers.ts"

export interface Place {
  host: string
  port: number
  /** `host:port`, as an address is written in a link. */
  address: string
  /** How many connections came so far. */
  readonly tries: number
  /** Everything the place was sent before any answer; for the silent one, whether an app spoke at all. */
  readonly bytes: number
  close(): Promise<void>
}

export interface Closable { close(): Promise<void> }

const HOST = "127.0.0.1"

async function listen(server: Server, count: { tries: number; bytes: number }, port = 0): Promise<Place> {
  const open = new Set<Socket>()
  server.on("connection", (s: Socket) => {
    count.tries++
    open.add(s)
    s.on("error", () => {})
    s.on("close", () => open.delete(s))
  })
  await new Promise<void>((done, fail) => server.once("error", fail).listen(port, HOST, done))
  ;({ port } = server.address() as AddressInfo)
  return {
    host: HOST,
    port,
    address: `${HOST}:${port}`,
    get tries() {
      return count.tries
    },
    get bytes() {
      return count.bytes
    },
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done())
        for (const s of open) s.destroy()
      }),
  }
}

/** Nobody listens there: a connection is refused at once. The port was free a moment ago and is given back. */
export async function refusing(): Promise<Place> {
  const place = await listen(createTcp(), { tries: 0, bytes: 0 })
  await place.close()
  return { ...place, tries: 0, bytes: 0, close: async () => {} }
}

/** Takes the connection and never says a word, as a machine behind a dead tunnel does. */
export function silent(): Promise<Place> {
  const count = { tries: 0, bytes: 0 }
  return listen(createTcp((s) => void s.on("data", (d) => (count.bytes += d.length))), count)
}

/** Takes the connection and closes it at once, before anything is said. */
export function hangingUp(): Promise<Place> {
  return listen(createTcp((s) => void s.destroy()), { tries: 0, bytes: 0 })
}

/** Some program that happens to listen there: says these bytes to whoever comes, and again to whatever it is told. */
export function sayingNonsense(words: Buffer | string = "\u0000\u0001{\"type\":\n\n220 hello\r\n", port = 0): Promise<Place> {
  const count = { tries: 0, bytes: 0 }
  return listen(createTcp((s) => (s.write(words), void s.on("data", (d) => ((count.bytes += d.length), s.write(words))))), count, port)
}

async function answering(certificate: Certificate | undefined, listener: RequestListener): Promise<Place> {
  const count = { tries: 0, bytes: 0 }
  const counted: RequestListener = (req, res) => {
    // What an app says to a place it shouldn't have trusted: the test expects none.
    count.bytes += req.rawHeaders.join("").length
    listener(req, res)
  }
  // No session is kept: every try makes the whole handshake, as the contract has it (PROTOCOL §1.1).
  return listen(certificate ? createHttps({ cert: certificate.pem, key: certificate.keyPem, minVersion: "TLSv1.2", requestCert: true, rejectUnauthorized: false }, counted) : createHttp(counted), count)
}

const year = 365 * DAY_MS

/** A server with a certificate that nobody pinned; `bytes` stays 0 unless an app spoke to it all the same. */
export const otherCertificate = (now = Date.now()): Promise<Place> =>
  answering(makeCertificate({ name: "somebody else", from: now - DAY_MS, until: now + year, use: "server" }), (_q, r) => void r.end("{}"))

/** The right key and pin, but the certificate's time is over (or hasn't come). The certificate comes along for the pin. */
export async function wrongTime(which: "not_yet" | "over", now = Date.now()): Promise<Place & { certificate: Certificate }> {
  const certificate = makeCertificate({ name: "out of its time", use: "server", ...(which === "over" ? { from: now - year, until: now - DAY_MS } : { from: now + DAY_MS, until: now + year }) })
  return Object.defineProperties((await answering(certificate, (_q, r) => void r.end("{}"))) as Place & { certificate: Certificate }, { certificate: { value: certificate } })
}

/** Sends everyone elsewhere. An app takes it for "not Nebrio" and doesn't follow. */
export const redirecting = (certificate: Certificate, to: string): Promise<Place> => answering(certificate, (_q, r) => void r.writeHead(302, { location: to }).end())

/** Some other web server: answers everything with a page. */
export const notNebrio = (certificate: Certificate): Promise<Place> => answering(certificate, (_q, r) => void r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>A printer</title>"))

/** Speaks HTTP without TLS. */
export const withoutTls = (): Promise<Place> => answering(undefined, (_q, r) => void r.end("{}"))

/**
 * Names that answer as told. Each question for a name takes the next answer of its list, the last one again and again, so
 * that a name can point elsewhere the second time it is asked.
 */
export class FakeNames {
  readonly #answers = new Map<string, (string[] | "silent" | "unknown")[]>()
  /** Every name that was asked for, in order. */
  readonly asked: string[] = []

  set(name: string, ...answers: (string[] | "silent" | "unknown")[]): this {
    this.#answers.set(name, answers)
    return this
  }

  /** All addresses of a name, or an error like the system's own. */
  async addresses(name: string): Promise<{ address: string; family: 4 | 6 }[]> {
    this.asked.push(name)
    const list = this.#answers.get(name)
    const answer = list && (list.length > 1 ? list.shift()! : list[0])
    if (answer === "silent") return new Promise(() => {})
    if (!answer || answer === "unknown") throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND", syscall: "getaddrinfo", hostname: name })
    return answer.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))
  }

  /** The same as the `lookup` that `node:net`, `node:tls` and `node:https` take. */
  readonly lookup: LookupFunction = (name, options, done) => {
    this.addresses(name).then(
      (found) => (options.all ? done(null, found) : done(null, found[0].address, found[0].family)),
      (e: NodeJS.ErrnoException) => done(e, "", 0),
    )
  }
}
