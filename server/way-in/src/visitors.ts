/**
 * What is answered to whoever isn't let in yet, and nothing else is (PROTOCOL §1.3, §2, SAFETY CS-22): who this server is, the pairing page and the app
 * file; and for whoever shows a key, pairing with a code and the next certificate of a paired device. Each judges for itself what it needs.
 */
import type { IncomingMessage, ServerResponse } from "node:http"
import type { TLSSocket } from "node:tls"
import { invalid, limits as wire, readPairBody, tooLarge, writeHttp } from "../../codec/src/index.ts"
import { sendAppFile } from "./app-file.ts"
import { Certificates, type Issued } from "./certificates.ts"
import type { Core } from "./core.ts"
import { presentedOn } from "./credentials.ts"
import { BASE_HEADERS, lengthAnnounced, readBody, sendJson, sendRefusal } from "./http.ts"
import { JOIN_PATH } from "./link.ts"
import { hostPort, readAddress, sourceKey } from "./net-ranges.ts"
import { pageForPairing } from "./pair-page.ts"
import type { Method } from "./routes.ts"
import { REFUSED } from "./says.ts"
import { VISITOR_BODY_MAX_BYTES, VISITOR_BODY_WITHIN_MS } from "./values.ts"

const APP_FILE_PATH = "/v1/app.apk"

/** Their paths, each with the one way it is asked in. */
const ASKED_BY = {
  [APP_FILE_PATH]: "GET",
  "/v1/certificate": "POST",
  "/v1/hello": "GET",
  [JOIN_PATH]: "GET",
  "/v1/join": "POST",
} as const satisfies Record<string, Method>
type VisitorPath = keyof typeof ASKED_BY

export const isVisitorPath = (path: string): path is VisitorPath => Object.hasOwn(ASKED_BY, path)

/** Answers a visitor. `false`: that is no visitor's request, and nothing was done. */
export type Visitors = (path: string, req: IncomingMessage, res: ServerResponse) => Promise<boolean>

export function createVisitors(core: Core): Visitors {
  const certificates = new Certificates(core)
  const unread = { close: true }

  /** `null` once it is refused or cut. */
  const bodyOf = async (req: IncomingMessage, res: ServerResponse): Promise<Uint8Array | null> => {
    const inTime = core.timer.after(VISITOR_BODY_WITHIN_MS, () => req.socket.destroy())
    const body = await readBody(req, VISITOR_BODY_MAX_BYTES)
    inTime()
    if (body.ok) return body.bytes
    if (body.why === "too_large") sendRefusal(res, tooLarge(VISITOR_BODY_MAX_BYTES, "bytes", body.size), unread)
    else req.socket.destroy()
    return null
  }

  const sendIssued = (res: ServerResponse, issued: Issued): void => ("refused" in issued ? sendRefusal(res, issued.refused) : sendJson(res, 200, issued.answer))

  const answers: Record<VisitorPath, (req: IncomingMessage, res: ServerResponse) => Promise<void> | void> = {
    [APP_FILE_PATH]: (req, res) => sendAppFile(core, req, res),

    async "/v1/certificate"(req, res) {
      const presented = presentedOn(req.socket as TLSSocket)
      if (presented === null) return sendRefusal(res, REFUSED.certificateNeeded(), unread)
      // It has nothing to say: who asks is known from the connection, and what for from the path.
      if (req.headers["transfer-encoding"] !== undefined || (lengthAnnounced(req) ?? 0) > 0) return sendRefusal(res, invalid(), unread)
      sendIssued(res, await certificates.renew(presented.key))
    },

    "/v1/hello"(_req, res) {
      sendJson(res, 200, writeHttp("http.hello.answer", {
        product: "nebrio",
        speaks: [wire.PROTOCOL_VERSION],
        name: core.serverName(),
        serverId: core.identity().serverId,
        machine: core.server.machine,
        version: core.server.version,
        appOffer: core.appFile()?.offer ?? null,
        pairing: core.pairing.live(),
      }))
    },

    [JOIN_PATH](req, res) {
      if (!core.pairing.live()) return sendRefusal(res, REFUSED.noPage())
      // The socket's own word for where the browser got to, never a header's (CS-18). In a container no phone gets there.
      const local = core.ownAddressesReach ? readAddress(req.socket.localAddress) : null
      const offer = core.appFile()?.offer ?? null
      const { html, policy } = pageForPairing({
        serverName: core.serverName(),
        connectedTo: local && hostPort({ host: local.written, port: req.socket.localPort! }),
        appPath: APP_FILE_PATH,
        app: offer,
        androidPackage: (offer?.trial && core.trialPackage) || core.androidPackage,
        releasesPage: core.releasesPage,
      })
      res.writeHead(200, {
        ...BASE_HEADERS, "content-length": Buffer.byteLength(html), "content-security-policy": policy, "content-type": "text/html; charset=utf-8", "x-frame-options": "DENY",
      })
      res.end(html)
    },

    async "/v1/join"(req, res) {
      const bytes = await bodyOf(req, res)
      if (bytes === null) return
      const read = readPairBody(bytes)
      if (!read.ok) {
        const { refusal } = read
        return sendRefusal(res, refusal.cause === "version_mismatch" ? REFUSED.versionsApart(core.serverName(), refusal.update === "server" ? "server" : "app") : refusal)
      }
      const presented = presentedOn(req.socket as TLSSocket)
      if (presented === null) return sendRefusal(res, REFUSED.certificateNeeded())
      if (presented.key === null) return sendRefusal(res, invalid())
      sendIssued(res, await certificates.pair(presented.key, sourceKey(req.socket.remoteAddress), read.body))
    },
  }

  return async (path, req, res) => {
    if (!isVisitorPath(path) || req.method !== ASKED_BY[path]) return false
    await answers[path](req, res)
    return true
  }
}
