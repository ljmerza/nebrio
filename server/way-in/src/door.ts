/**
 * The door: every request, and who may ask what (PROTOCOL §1.3, §2, §3.1). Where it comes from and the TLS handshake were judged before. In order:
 *
 * 1. The visitors' paths, exactly as written, method and all (`visitors.ts`).
 * 2. Everything else needs the certificate this device has now; without it the request is refused unread.
 * 3. Then the path: a WebSocket (live, terminals, speech) or another part's route. A path that is known but asked in a way it doesn't have, or
 *    isn't written plainly, is `invalid`; an unknown one under `/v1/` means that this server is too old for the app, any other is `gone`.
 */
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Duplex } from "node:stream"
import type { TLSSocket } from "node:tls"
import { WebSocketServer, type WebSocket } from "ws"
import { invalid, serverBroke, serverTooOld, type Refusal } from "../../codec/src/index.ts"
import { CLOSE, closeWords } from "./close-codes.ts"
import type { Core } from "./core.ts"
import { judgeCredential, presentedOn, type CredentialOutcome } from "./credentials.ts"
import { readTarget, refuseUpgrade, sendRefusal } from "./http.ts"
import { callRoute, judgedRequest } from "./part-routes.ts"
import { REFUSED } from "./says.ts"
import { SPEECH_PATH } from "./speech-channel.ts"
import { APP_FRAME_MAX_BYTES, GOODBYE_WITHIN_MS, LIVE_PER_DEVICE_MAX } from "./values.ts"
import { createVisitors, isVisitorPath } from "./visitors.ts"

const LIVE_PATH = "/v1/live"

/** Paths the way in keeps for itself; other parts can't add routes there. */
export const reservedPath = (path: string): boolean => path === LIVE_PATH || path === SPEECH_PATH || isVisitorPath(path)

/** `proved` is called once the request is judged a device's. */
export interface Door {
  request(req: IncomingMessage, res: ServerResponse, proved: (deviceId: string) => void): void
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, proved: (deviceId: string) => void): void
}

export function createDoor(core: Core): Door {
  const visitors = createVisitors(core)

  const judge = (req: IncomingMessage): CredentialOutcome =>
    judgeCredential({
      presented: presentedOn(req.socket as TLSSocket),
      list: core.storage.devices.read(),
      now: core.now(),
      serverName: core.serverName(),
    })

  /** What is said to a device whose request no route takes. */
  const nothingThere = (path: string | null): Refusal => {
    const known = path === null || path === LIVE_PATH || isVisitorPath(path) || core.routes.http(path) !== null || core.routes.socket(path) !== null
    return known ? invalid() : path.startsWith("/v1/") ? serverTooOld() : REFUSED.nothingHere()
  }

  async function request(req: IncomingMessage, res: ServerResponse, proved: (deviceId: string) => void): Promise<void> {
    const { path, query } = readTarget(req.url)
    if (path !== null && (await visitors(path, req, res))) return
    const by = judge(req)
    if (by.kind === "refused") return sendRefusal(res, by.refusal, { close: true })
    proved(by.device.deviceId)
    const found = path === null ? null : core.routes.http(path)
    const route = found?.routes.find((r) => r.method === req.method)
    if (!found || !route) return sendRefusal(res, nothingThere(path), { close: true })
    return callRoute(route, judgedRequest(req, { method: route.method, path: route.path, param: found.param, query }, by.device, by.fingerprint, res), req, res)
  }

  /** The package's own servers, one for each largest message: it refuses a longer one before anybody sees it. */
  const webSockets = new Map<number, WebSocketServer>()
  const webSocketsUpTo = (maxPayload: number): WebSocketServer => {
    const there = webSockets.get(maxPayload)
    if (there) return there
    const made = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false, clientTracking: false })
    // A handshake that can't be read is refused as everything else is (§2.2), not in the package's own words.
    made.on("wsClientError", (_e: Error, socket: Duplex) => refuseUpgrade(socket, invalid()))
    webSockets.set(maxPayload, made)
    return made
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, proved: (deviceId: string) => void): void {
    const by = judge(req)
    if (by.kind === "refused") return refuseUpgrade(socket, by.refusal)
    const { device, fingerprint } = by
    proved(device.deviceId)
    const { path, query } = readTarget(req.url)
    if (path === null || req.method !== "GET" || req.headers.upgrade?.toLowerCase() !== "websocket") return refuseUpgrade(socket, invalid())
    const admitted = { deviceId: device.deviceId, fingerprint, countsUntil: device.certificate.notAfter }

    if (path === LIVE_PATH) {
      return webSocketsUpTo(APP_FRAME_MAX_BYTES).handleUpgrade(req, socket, head, (ws: WebSocket) => {
        // Said by a close and not by a refusal, since only that has a code of its own for it (§3.6).
        if (core.connections.connected(device.deviceId) >= LIVE_PER_DEVICE_MAX) {
          ws.close(CLOSE.tooManyConnections, closeWords(CLOSE.tooManyConnections))
          return void core.timer.after(GOODBYE_WITHIN_MS, () => ws.terminate())
        }
        core.connections.add(ws, { ...admitted, kind: "live" }, core.openLive)
        core.devices.came(device.deviceId, core.now())
      })
    }

    const route = core.routes.socket(path)
    if (!route) return refuseUpgrade(socket, nothingThere(path))
    let accepted: ReturnType<typeof route.accept>
    try {
      accepted = route.accept(judgedRequest(req, { method: "GET", path, param: null, query }, device, fingerprint, socket))
    } catch {
      return refuseUpgrade(socket, serverBroke())
    }
    if ("refused" in accepted) return refuseUpgrade(socket, accepted.refused, accepted.status)
    const { open } = accepted
    webSocketsUpTo(route.maxFrame).handleUpgrade(req, socket, head, (ws: WebSocket) => core.connections.add(ws, { ...admitted, kind: "other" }, open))
  }

  return {
    request(req, res, proved) {
      req.on("error", () => req.socket.destroy())
      res.on("error", () => res.destroy())
      request(req, res, proved).catch(() => {
        if (res.headersSent) res.destroy()
        else sendRefusal(res, serverBroke(), { close: true })
      })
    },
    upgrade(req, socket, head, proved) {
      socket.on("error", () => socket.destroy())
      try {
        upgrade(req, socket, head, proved)
      } catch {
        socket.destroy()
      }
    },
  }
}
