/**
 * Web links (PROTOCOL §6.7 `web.open`, §6.9, SAFETY CS-27): a link to one folder or one running development site, served on the second port to the app's
 * own viewer. What holds for all of them stands in `#find`: the link is known and in its time, and the connection shows the certificate of the device it
 * was made for, which is still paired.
 *
 * - A folder's link gives files of that folder, each opened as it was judged: nothing hidden, nothing closed or secret by name, nothing a link leads out to.
 * - A site's link passes on to that port on loopback, and never to one of Nebrio's own. What says who the device is stays here, and the site's cookies too.
 */
import { createHash, randomBytes } from "node:crypto"
import * as http from "node:http"
import * as https from "node:https"
import * as net from "node:net"
import * as path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { TLSSocket } from "node:tls"
import type { DevicesRead } from "../../storage/src/index.ts"
import type { RequestOf, Reply } from "../../codec/src/index.ts"
import { refusalOf, usablePath } from "./files.ts"
import type { Judge } from "./judge.ts"
import { CLOSED_ANYWHERE, containsClosedRun, secretName } from "./names.ts"
import { errorWord, type Clock, type FilesProblem, type Timer } from "./ports.ts"
import { bytesFrom, mimeOf } from "./view.ts"
import { HOUR, LINKS } from "./values.ts"
import { WEB_OFF, badPath, featureOff, fileRefused, forbidden } from "./words.ts"

export interface WebOptions {
  judge: Judge
  clock: Clock
  timer: Timer
  /** The second port (PROTOCOL §6.9; a setting). 0 lets the system pick (tests). */
  port: number
  bindHost?: string
  /** The address put into links: the address the owner stated, else the first the server reports. */
  host(): string
  /** Nebrio's own ports by the settings in force, never linked (PROTOCOL §1.1); this one is added here. */
  ownPorts(): number[]
  /** The server's own TLS key and certificate (`server/storage` identity), or null when there is none. */
  identity(): { keyPem: string; certificateText: string } | null
  /** The paired devices (`server/storage` `devices`). */
  devices: { read(): DevicesRead }
  /** The way in's rule of who may connect (PROTOCOL §1.1). */
  judgeSource(remote: string | undefined): boolean
  report?(p: FilesProblem): void
}

interface Link {
  token: string
  deviceId: string
  target: { kind: "folder"; real: string } | { kind: "site"; port: number }
  expiresAt: number
}
type Started = { kind: "on"; port: number } | { kind: "failed"; why: string }
/** What a request is for: a link, and an address below it. */
interface Asked {
  link: Link
  /** As it was sent, `/` first. */
  below: string
  steps: string[]
  query: string
}
/** Why there is no page: the status, and the sentence shown in its place. */
interface No {
  status: number
  says: string
}

const LOOPBACK = "127.0.0.1"
const HOME_TOO_MUCH = forbidden("Pick the folder your pages lie in. A page served from your home folder could read all you keep there.", "path")
const NOT_SERVED: No = { status: 404, says: "That isn't served through a link." }
const NO_LINK: No = { status: 404, says: "No page has this address. Pages of your computer are opened in the Nebrio app: the session or folder it belongs to has a button for it." }
const RUN_OUT: No = { status: 404, says: `Links to pages last ${LINKS.webMs / HOUR} hours, and this one is past that. In the Nebrio app, open the page once more: it makes a new link.` }
const OTHER_DEVICE: No = { status: 403, says: "Another device asked for this page. Open it from the Nebrio app on the one you are holding." }

/** Headers that are for one connection and not for what lies behind it (RFC 9110 §7.6.1), beside those that `Connection` names. */
const ONE_CONNECTION = ["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]
/**
 * What a site never hears: the device's sign-ins and cookies (CS-27), where the request came from (RFC 7239 and the names used before it), and the address of the
 * page, in which the link's token stands. `host` and `origin` are written anew.
 */
const NOT_TO_SITE = /^(?:authorization|cookie|forwarded|host|origin|proxy-.*|referer|x-forwarded-.*|x-real-ip)$/
/** What a device never hears from a site: its cookies, and what would bind this whole port or send the browser past it (RFC 6797, RFC 7838). */
const NOT_TO_DEVICE = /^(?:alt-svc|proxy-.*|set-cookie|strict-transport-security)$/

/**
 * What the phone's own viewer refuses, told to a browser too, as a computer shows these pages in the person's (PROTOCOL §6.9): content over plain http
 * from anywhere but the page's own origin, files, and where the device is. Everything else a development site does stays free. Windows that open without
 * a click are refused by every browser unasked; no header says it.
 */
const REFUSED_BY_VIEWER = {
  "content-security-policy": "default-src 'self' https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'self' https:",
  "permissions-policy": "geolocation=()",
} as const
/** Kept nowhere; and the address, with the token in it, is told to nobody else. */
const OURS_ALONE = { "cache-control": "no-store", "referrer-policy": "same-origin" } as const

/** Whether what these steps name may be served: no closed place, no secret by its name, and nothing hidden. */
export function servable(steps: readonly string[], kind: "folder" | "site"): boolean {
  const name = steps.at(-1) ?? ""
  if (steps.some((s) => s === "" || s === "." || s === ".." || /[/\\\0]/.test(s)) || containsClosedRun(steps, CLOSED_ANYWHERE) || secretName(name)) return false
  if (kind === "folder") return !steps.some((s) => s.startsWith("."))
  // A site's own tools fetch from hidden folders (`node_modules/.vite`), but nobody a hidden file, git's or one of an environment.
  return !name.startsWith(".") && !steps.some((s) => /^\.(?:git$|env)/i.test(s))
}

/** The steps of an address, each decoded once; null when one can't be, or would be more than one step then. */
export function decodeSteps(address: string): string[] | null {
  try {
    const steps = address.split("/").filter((s) => s !== "").map(decodeURIComponent)
    return steps.some((s) => /[/\\\0]/.test(s)) ? null : steps
  } catch {
    return null
  }
}

/** Where a site sends the browser: an address of its own stays inside the link. */
export function keptInLink(location: string, port: number, token: string): string {
  if (!/^(?:\/(?!\/)|http:)/i.test(location)) return location
  const to = URL.parse(location, `http://localhost:${port}`)
  return to && ["127.0.0.1", "[::1]", "localhost"].includes(to.hostname) && Number(to.port || 80) === port ? `/w/${token}${to.pathname}${to.search}${to.hash}` : location
}

/** The headers of a message that go on to the other side. */
function passedOn(headers: http.IncomingHttpHeaders, kept: RegExp): Record<string, string | string[]> {
  const here = new Set([...ONE_CONNECTION, ...(headers.connection ?? "").toLowerCase().split(",").map((n) => n.trim())])
  return Object.fromEntries(Object.entries(headers).filter((h): h is [string, string | string[]] => h[1] !== undefined && !here.has(h[0]) && !kept.test(h[0])))
}

/** A request's headers as the site gets them: it is asked under its own name, as from a browser on this computer. */
const toSite = (req: http.IncomingMessage, port: number): Record<string, string | string[]> => ({
  ...passedOn(req.headers, NOT_TO_SITE), host: `localhost:${port}`, ...(req.headers.origin !== undefined ? { origin: `http://localhost:${port}` } : {}),
})

function say(res: http.ServerResponse, { status, says }: No): void {
  if (res.headersSent) return void res.destroy()
  const headers = { "content-type": "text/plain; charset=utf-8", "content-length": Buffer.byteLength(says), "x-content-type-options": "nosniff" }
  res.writeHead(status, { ...headers, ...REFUSED_BY_VIEWER, ...OURS_ALONE }).end(says)
}

export class WebLinks {
  readonly #o: WebOptions
  /** By token, the oldest first. */
  readonly #links = new Map<string, Link>()
  /** Every connection, with the address it came from. */
  readonly #sockets = new Map<net.Socket, string>()
  #on: { server: https.Server; port: number } | null = null

  constructor(o: WebOptions) {
    this.#o = o
  }

  /** The port links are served on, or null while off. */
  get port(): number | null {
    return this.#on?.port ?? null
  }

  // ---- web.open -----------------------------------------------------------------------------------------------------

  async open(req: RequestOf<"web.open">, ctx: { deviceId: string }): Promise<Reply<"web.open">> {
    if (!this.#on) return { refused: featureOff(WEB_OFF) }
    const target = req.target.kind === "site" ? this.#site(req.target.port) : await this.#pages(req.target.path)
    if ("refused" in target) return target
    const now = this.#o.clock.now()
    for (const l of this.#links.values()) if (l.expiresAt <= now) this.#links.delete(l.token)
    const its = [...this.#links.values()].filter((l) => l.deviceId === ctx.deviceId)
    for (const l of its.slice(0, Math.max(0, its.length + 1 - LINKS.webPerDevice))) this.#links.delete(l.token)
    const link: Link = { token: `wl_${randomBytes(24).toString("base64url")}`, deviceId: ctx.deviceId, target, expiresAt: now + LINKS.webMs }
    this.#links.set(link.token, link)
    const host = this.#o.host()
    return { ok: { url: `https://${net.isIPv6(host) ? `[${host}]` : host}:${this.#on.port}/w/${link.token}/`, expiresAt: link.expiresAt } }
  }

  #site(port: number): Link["target"] | { refused: ReturnType<typeof forbidden> } {
    if (this.#isOwn(port)) return { refused: forbidden("That is one of Nebrio's own ports, so it can't be opened as a site.", "port") }
    return { kind: "site", port }
  }

  /** A folder of pages: never home, nor a folder home lies in, by its own name or by where it leads. */
  async #pages(asked: string): Promise<Link["target"] | Extract<Reply<"web.open">, { refused: unknown }>> {
    if (!path.isAbsolute(asked) || !usablePath(asked)) return { refused: badPath() }
    const { judge } = this.#o
    const holdsHome = (p: string): boolean => !path.relative(p, judge.home).startsWith("..")
    const folder = path.resolve(asked)
    if (holdsHome(folder)) return { refused: HOME_TOO_MUCH }
    const v = await judge.verdict(folder, "web")
    if (!v.open) return { refused: refusalOf(v, judge, folder, { of: "folder" }) }
    if (holdsHome(v.real)) return { refused: HOME_TOO_MUCH }
    const led = await judge.resolve(v.real, true)
    if (led.kind !== "ok" || !led.stat.isDirectory()) return { refused: fileRefused("not_folder") }
    return { kind: "folder", real: v.real }
  }

  #isOwn(port: number): boolean {
    return port === this.port || this.#o.ownPorts().includes(port)
  }

  // ---- the second port ----------------------------------------------------------------------------------------------

  /** `again`: once more, after the port was somebody else's; that it still is isn't told. */
  async start(again = false): Promise<Started> {
    if (this.#on) return { kind: "on", port: this.#on.port }
    const id = this.#o.identity()
    if (!id) return { kind: "failed", why: "no_identity" }
    // A certificate is asked for and none refused: whose it is, is looked at for each request, and who has none is told so in words.
    const server = https.createServer({
      key: id.keyPem, cert: id.certificateText, requestCert: true, rejectUnauthorized: false, minVersion: "TLSv1.2",
      handshakeTimeout: LINKS.webHeadMs, headersTimeout: LINKS.webHeadMs, requestTimeout: LINKS.webRequestMs, keepAliveTimeout: LINKS.webKeepAliveMs,
    })
    server.timeout = LINKS.webIdleMs
    server.on("connection", (s: net.Socket) => this.#accept(s))
    server.on("tlsClientError", (_e, s) => s.destroy())
    server.on("request", (req, res) => void this.#request(req, res).catch(() => say(res, { status: 500, says: "A fault in the server stopped this." })))
    server.on("upgrade", (req, socket, head) => this.#upgrade(req, socket as TLSSocket, head))
    try {
      await new Promise<void>((listens, fails) => server.once("error", fails).listen({ port: this.#o.port, host: this.#o.bindHost ?? "::" }, listens))
    } catch (e) {
      const why = errorWord(e)
      if (!again) this.#o.report?.({ kind: "web_listen_failed", why })
      return { kind: "failed", why }
    }
    const { port } = server.address() as net.AddressInfo
    this.#on = { server, port }
    return { kind: "on", port }
  }

  async stop(): Promise<void> {
    const on = this.#on
    this.#on = null
    this.#links.clear()
    if (!on) return
    for (const s of this.#sockets.keys()) s.destroy()
    await new Promise<void>((closed) => on.server.close(() => closed()))
  }

  #accept(s: net.Socket): void {
    const from = s.remoteAddress ?? ""
    const alike = [...this.#sockets.values()].filter((a) => a === from).length
    if (!this.#o.judgeSource(s.remoteAddress) || alike >= LINKS.webPerSource || this.#sockets.size >= LINKS.webConnections) return void s.destroy()
    this.#sockets.set(s, from)
    s.once("close", () => this.#sockets.delete(s))
  }

  /** What a request asks for, or why it gets nothing. */
  #find(req: http.IncomingMessage): Asked | No {
    const [, address = "/", query = ""] = /^([^?]*)(.*)$/s.exec(req.url ?? "") ?? []
    const inLink = /^\/w\/(wl_[\w-]{32})(\/.*|$)/s
    const direct = inLink.exec(address)
    let [token, below]: [string | undefined, string] = [direct?.[1], direct?.[2] ?? ""]
    if (token === undefined) {
      // A page asks for `/assets/x.js` as if it stood at the top: it is of the link that the page itself came by.
      const page = URL.parse(req.headers.referer ?? "")
      token = page?.protocol === "https:" && Number(page.port) === this.port ? inLink.exec(page.pathname)?.[1] : undefined
      below = address
      if (token === undefined) return NO_LINK
    }
    const link = this.#links.get(token)
    if (!link || link.expiresAt <= this.#o.clock.now()) return RUN_OUT
    if (!this.#shows(req.socket as TLSSocket, link.deviceId)) return OTHER_DEVICE
    const steps = decodeSteps(below)
    if (steps === null) return { status: 400, says: "That address can't be read." }
    // The first page of all has no name.
    if (steps.length > 0 && !servable(steps, link.target.kind)) return NOT_SERVED
    return { link, below: below || "/", steps, query }
  }

  /** Whether the connection shows the certificate of this device, and the device is still paired. */
  #shows(socket: TLSSocket, deviceId: string): boolean {
    const raw = socket.getPeerX509Certificate()?.raw
    const list = this.#o.devices.read()
    const its = list.kind === "ok" ? list.devices.find((d) => d.deviceId === deviceId)?.certificate : undefined
    return raw !== undefined && its !== undefined && its.fingerprint.toLowerCase() === createHash("sha256").update(raw).digest("hex") && its.notAfter > this.#o.clock.now()
  }

  async #request(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const asked = this.#find(req)
    if ("status" in asked) return say(res, asked)
    const { target } = asked.link
    if (target.kind === "folder") return this.#file(req, res, target.real, asked)
    if (this.#isOwn(target.port)) return say(res, { status: 403, says: "That is one of Nebrio's own ports." })
    return this.#pass(req, res, target.port, asked)
  }

  // ---- a folder -------------------------------------------------------------------------------------------------------

  async #file(req: http.IncomingMessage, res: http.ServerResponse, root: string, { steps, below }: Asked): Promise<void> {
    if (req.method !== "GET" && req.method !== "HEAD") return say(res, { status: 405, says: "Only pages can be fetched here." })
    const { judge } = this.#o
    let at = path.join(root, ...steps)
    const led = await judge.resolve(at, false)
    if (led.kind === "ok" && led.stat.isDirectory()) {
      // Without it the page's own relative addresses would lead beside the folder.
      if (!below.endsWith("/")) return say(res, { status: 404, says: "Add a / to the end of the address to open this folder." })
      at = path.join(at, "index.html")
    }
    const opened = await judge.openJudged(at, "web", "file")
    if (!opened.ok) return say(res, NOT_SERVED)
    try {
      // Judged once more by where it really is: a link in the folder may lead out of it, or to a name that isn't served.
      if (!servable(path.relative(root, opened.real).split("/"), "folder")) return say(res, NOT_SERVED)
      const type = mimeOf(opened.real) ?? "application/octet-stream"
      const words = /^text\/|[/+](?:json|xml)$/.test(type)
      const size = Number(opened.stat.size)
      res.writeHead(200, { "content-type": words ? `${type}; charset=utf-8` : type, "content-length": size, "x-content-type-options": "nosniff", ...REFUSED_BY_VIEWER, ...OURS_ALONE })
      if (req.method === "HEAD") return void res.end()
      // One that grew meanwhile ends where it was said to; one that shrank breaks off, since fewer bytes come than were promised.
      await pipeline(Readable.from(bytesFrom(opened.handle, 0, size)), res).catch(() => res.destroy())
    } finally {
      await opened.handle.close().catch(() => {})
    }
  }

  // ---- a site ---------------------------------------------------------------------------------------------------------

  async #pass(req: http.IncomingMessage, res: http.ServerResponse, port: number, { link, below, query }: Asked): Promise<void> {
    const up = http.request({ host: LOOPBACK, port, method: req.method, path: below + query, headers: toSite(req, port) })
    // Whoever left the page isn't waited for, however long the site would go on.
    res.once("close", () => up.destroy())
    try {
      req.pipe(up)
      const its = await new Promise<http.IncomingMessage>((answers, fails) => up.once("response", answers).on("error", fails))
      const headers: http.OutgoingHttpHeaders = { ...passedOn(its.headers, NOT_TO_DEVICE), ...OURS_ALONE }
      if (its.headers.location !== undefined) headers.location = keptInLink(its.headers.location, port, link.token)
      // Beside the site's own: of two lists of sources a browser obeys both, and of one name said twice in the other the last.
      for (const [name, ours] of Object.entries(REFUSED_BY_VIEWER)) headers[name] = headers[name] === undefined ? ours : `${String(headers[name])}, ${ours}`
      res.writeHead(its.statusCode ?? 502, headers)
      await pipeline(its, res)
    } catch (e) {
      // Nobody to tell where the page was left; and what broke off in the middle can only be broken off here too.
      if (res.destroyed || res.headersSent) return void res.destroy()
      this.#o.report?.({ kind: "web_proxy_failed", why: errorWord(e) })
      say(res, { status: 502, says: "The site isn't answering. Is it still running on the computer?" })
    }
  }

  /** A WebSocket of a site's (RFC 6455): asked for with the same care, then bytes in both directions until either side ends it, or the link does. */
  #upgrade(req: http.IncomingMessage, socket: TLSSocket, head: Buffer): void {
    socket.on("error", () => socket.destroy())
    const asked = this.#find(req)
    if ("status" in asked || asked.link.target.kind !== "site" || this.#isOwn(asked.link.target.port)) return void socket.destroy()
    const { link, below, query } = asked
    const { port } = asked.link.target
    // It may be silent for hours. That the other side is still there the system asks (RFC 1122 §4.2.3.6); whether it still may be, is looked at here.
    socket.setTimeout(0)
    socket.setKeepAlive(true, LINKS.webIdleMs)
    let cancel = (): void => {}
    const look = (): void => {
      cancel = this.#o.timer.after(LINKS.webLookMs, () => (this.#links.get(link.token) === link && link.expiresAt > this.#o.clock.now() && this.#shows(socket, link.deviceId) ? look() : void socket.destroy()))
    }
    look()
    const up = net.connect({ host: LOOPBACK, port }, () => {
      const headers = { ...toSite(req, port), connection: "Upgrade", upgrade: req.headers.upgrade ?? "websocket" }
      const lines = Object.entries(headers).flatMap(([name, v]) => [v].flat().map((one) => `${name}: ${one}`))
      up.write([`GET ${below}${query} HTTP/1.1`, ...lines, "", ""].join("\r\n"))
      up.write(head)
      up.pipe(socket).pipe(up)
    })
    up.on("error", () => socket.destroy())
    up.on("close", () => socket.destroy())
    socket.on("close", () => (cancel(), up.destroy()))
  }
}
