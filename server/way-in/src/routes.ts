/**
 * Where other parts add their own paths behind the same judging: files, uploads, app logs, terminals. A route says what it takes; it is only
 * ever called with a request whose credential was judged and whose body is held to its limit.
 */
import type { Refusal } from "../../codec/src/index.ts"
import type { LiveEnd, LiveSocket } from "./ports.ts"
import { PATH_PIECE_MAX_CHARS } from "./values.ts"

export type Method = "DELETE" | "GET" | "HEAD" | "POST" | "PUT"

/** What a route takes in. */
export type Takes =
  | { body: "none" }
  /** The whole body, read before the route is called; over `max` → `413 too_large`, unread beyond. */
  | { body: "whole"; max: number }
  /** The body as chunks; the stream throws `BodyTooLarge` past `max` (and a declared length over it is refused first). */
  | { body: "stream"; max: number }

/** The device a judged request came from. */
export interface RequestDevice {
  deviceId: string
  name: string
  /** SHA-256 of the certificate the connection presented. */
  certificateFingerprint: string
}

export interface JudgedRequest {
  method: Method
  /** The route's path as matched. */
  path: string
  /** For a prefix route: the one path segment after the prefix (letters, digits, `._~-` only). */
  param: string | null
  query: URLSearchParams
  /** One header's value; undefined when absent or given more than once. */
  header(name: string): string | undefined
  device: RequestDevice
  /** The source address, as the socket says (never from a header). */
  remote: string
  /** The address and port this connection came in on, as the socket says. */
  local: { address: string; port: number }
  /** For `body: "whole"`. */
  body: Uint8Array | null
  /** For `body: "stream"`. */
  stream: AsyncIterable<Uint8Array> | null
  /** Aborted when the connection goes away before the answer. */
  signal: AbortSignal
}

export interface Reply {
  /** A JSON answer, written by the codec's writer. */
  json(status: number, body: string): void
  /** An `http.refusal`, with the status its cause has (PROTOCOL §2.2) unless `status` is given. */
  refuse(refusal: Refusal, status?: number): void
  /**
   * Anything else (a file, a page). Headers that would allow other origins or set cookies are dropped; `cache-control`
   * and `x-content-type-options` are always the way in's.
   */
  send(status: number, headers: Record<string, string | number>, body?: Uint8Array | string | AsyncIterable<Uint8Array>): Promise<void>
  readonly sent: boolean
}

export interface HttpRoute {
  method: Method
  /** An exact path (`/v1/app-logs`), or a prefix ending in `/` (`/v1/uploads/`) that takes one more segment. */
  path: string
  /** Every route on the way in needs a device's certificate (CS-22); visitors' paths are the way in's own. */
  credential: "device"
  takes: Takes
  handle(req: JudgedRequest, reply: Reply): void | Promise<void>
}

/** A WebSocket route other than `/v1/live` (e.g. `/v1/terminal`). */
export interface SocketRoute {
  path: string
  credential: "device"
  /** The largest frame taken; a bigger one closes the socket and never reaches the route. */
  maxFrame: number
  /**
   * Called after the credential is judged, before the upgrade: refuse (answered as plain HTTP) or say how to open. The
   * socket is then closed with the device's others.
   */
  accept(req: JudgedRequest): { refused: Refusal; status?: number } | { open(socket: LiveSocket): LiveEnd }
}

const SEGMENT = new RegExp(`^[A-Za-z0-9._~-]{1,${PATH_PIECE_MAX_CHARS}}$`)

export class RouteTable {
  readonly #http: HttpRoute[] = []
  readonly #sockets: SocketRoute[] = []

  #taken(path: string): boolean {
    return this.#http.some((r) => r.path === path) || this.#sockets.some((r) => r.path === path)
  }

  addHttp(route: HttpRoute, reserved: (path: string) => boolean): void {
    if (route.credential !== "device") throw new Error("routes on the way in need a device credential")
    if (!/^\/v1\/[a-z0-9._/-]+$/.test(route.path) || route.path.includes("//")) throw new Error("not a route path")
    if (reserved(route.path)) throw new Error("that path is the way in's own")
    if (this.#http.some((r) => r.path === route.path && r.method === route.method) || this.#sockets.some((r) => r.path === route.path)) {
      throw new Error("that route is already there")
    }
    this.#http.push(route)
  }

  addSocket(route: SocketRoute, reserved: (path: string) => boolean): void {
    if (route.credential !== "device") throw new Error("routes on the way in need a device credential")
    if (!/^\/v1\/[a-z0-9._-]+$/.test(route.path)) throw new Error("not a route path")
    if (reserved(route.path) || this.#taken(route.path)) throw new Error("that route is already there")
    if (!(route.maxFrame > 0)) throw new Error("maxFrame")
    this.#sockets.push(route)
  }

  /** The route for a path: an exact match, else a prefix with one clean segment after it. */
  http(path: string): { routes: HttpRoute[]; param: string | null } | null {
    const exact = this.#http.filter((r) => r.path === path && !r.path.endsWith("/"))
    if (exact.length > 0) return { routes: exact, param: null }
    const slash = path.lastIndexOf("/")
    const prefix = path.slice(0, slash + 1)
    const seg = path.slice(slash + 1)
    const byPrefix = this.#http.filter((r) => r.path.endsWith("/") && r.path === prefix)
    if (byPrefix.length > 0 && SEGMENT.test(seg)) return { routes: byPrefix, param: seg }
    return null
  }

  socket(path: string): SocketRoute | null {
    return this.#sockets.find((r) => r.path === path) ?? null
  }
}
