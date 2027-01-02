/**
 * The hooks' address (SAFETY TS-138, DESIGN §10.27): loopback only, for programs of this person alone that bring this installation's key as
 * `Authorization: Bearer <key>`. A call from a web page (`Origin`), under a foreign `Host`, with a wrong key or with none is answered as any address
 * is that isn't there. The last part of the address is the event's name, so that whoever reads a settings file sees what each hook is for.
 */
import http from "node:http"
import { timingSafeEqual } from "node:crypto"
import type { AddressInfo } from "node:net"
import { HEADERS_TIMEOUT_MS, HOOK_BODY_MAX, ID_MAX, KEEP_ALIVE_MS } from "../numbers.ts"
import { sha256, type Log } from "../util.ts"
import type { ClaudeHooks, HookOut, StartedIn } from "./claude.ts"
import { bearer, GATE_PATH } from "./settings.ts"
import { obj } from "./answers.ts"
import { peerUid } from "./peer.ts"

export const HOOK_PATH = "/v1/agent-event"
/** At a session's start the program's command says in these where it runs: the berth's id (`NEBRIO_BERTH`) and the pid of the Claude Code that ran it. */
export const BERTH_HEADER = "x-nebrio-berth"
export const AGENT_PID_HEADER = "x-nebrio-agent-pid"

const LOOPBACK: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])

export interface HookHttpOptions {
  key: string
  /** Check that the caller is a program of this person (the user of the connecting socket). Default on. */
  checkUid?: boolean
  /** The user to accept (default: this process's). */
  uid?: number
  /** Bodies larger than this are not read; the hook gets no opinion. */
  maxBody?: number
  log: Log
}

function startedIn(h: http.IncomingHttpHeaders): StartedIn {
  const id = h[BERTH_HEADER]
  const pid = h[AGENT_PID_HEADER]
  return {
    ...(typeof id === "string" && id !== "" && id.length <= ID_MAX ? { terminalId: id } : {}),
    ...(typeof pid === "string" && /^[1-9]\d{0,9}$/.test(pid) ? { pid: Number(pid) } : {}),
  }
}

/** One answer to whoever asks for something that isn't here, so that it tells them nothing. */
function notThere(res: http.ServerResponse): void {
  res.writeHead(404, { "content-length": 0 })
  res.end()
}

const same = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)))

/** The host's name is this computer's own, and the port the one that was called. */
function hostIsOurs(req: http.IncomingMessage): boolean {
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(req.headers.host ?? "")
  return m !== null && Number(m[2]) === req.socket.localPort
}

/** Handles one HTTP request on the hooks' path; false when it is another's, so a host can serve others. */
export function hookHttpHandler(hooks: ClaudeHooks, o: HookHttpOptions): (req: http.IncomingMessage, res: http.ServerResponse) => boolean {
  const maxBody = o.maxBody ?? HOOK_BODY_MAX
  const myUid = o.uid ?? process.getuid?.()

  async function whyNot(req: http.IncomingMessage): Promise<string | undefined> {
    if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return "not_loopback"
    if (req.headers.origin !== undefined) return "origin"
    if (!hostIsOurs(req)) return "host"
    if (!same(req.headers.authorization ?? "", bearer(o.key))) return "key"
    if (req.method !== "POST") return "method"
    if (o.checkUid === false || myUid === undefined) return undefined
    const uid = await peerUid(req.socket.localPort ?? 0, req.socket.remotePort ?? 0)
    return uid !== undefined && uid !== myUid ? "other_user" : undefined
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse, event: string, gate: boolean): Promise<void> {
    const why = await whyNot(req)
    if (why !== undefined) {
      o.log({ event: "hook_refused", why })
      return notThere(res)
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      size += (c as Buffer).length
      if (size > maxBody) break
      chunks.push(c as Buffer)
    }
    let answered = false
    let closed = false
    const closers: (() => void)[] = []
    res.on("close", () => {
      if (answered || closed) return
      closed = true
      for (const fn of closers.splice(0)) fn()
    })
    const out: HookOut = {
      answer(json) {
        if (answered || closed || res.writableEnded || res.destroyed) return false
        answered = true
        const text = JSON.stringify(json)
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(text) })
        res.end(text)
        return true
      },
      get closed() {
        return closed || res.destroyed
      },
      onClose(fn) {
        if (closed) fn()
        else closers.push(fn)
      },
    }
    let body: unknown
    if (size > maxBody) o.log({ event: "hook_too_large" })
    else {
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
      } catch {
        o.log({ event: "hook_unreadable" })
      }
    }
    // An event under another's name was sent by no settings of ours: it is like one that can't be read.
    if (body !== undefined && obj(body).hook_event_name !== event) {
      o.log({ event: "hook_misnamed" })
      body = undefined
    }
    if (gate) await hooks.gate(body, out)
    else await hooks.take(body, out, startedIn(req.headers))
  }

  return (req, res) => {
    const url = req.url ?? ""
    if (url !== HOOK_PATH && !url.startsWith(`${HOOK_PATH}/`)) return false
    const rest = url.slice(HOOK_PATH.length + 1)
    const gate = rest === GATE_PATH
    if (!gate && !/^[A-Za-z]{1,64}$/.test(rest)) {
      notThere(res)
      return true
    }
    handle(req, res, gate ? "PreToolUse" : rest, gate).catch(() => {
      // Not `{}`: at the gate that would let the call go on. A failed hook is passed over by itself everywhere else.
      if (!res.headersSent) res.writeHead(500, { "content-length": 0 })
      res.end()
    })
    return true
  }
}

/** A loopback listener for the hooks alone (the port is a setting; 0 lets the system choose). */
export async function startHookListener(
  handle: (req: http.IncomingMessage, res: http.ServerResponse) => boolean,
  o: { host?: "127.0.0.1" | "::1"; port: number },
): Promise<{ port: number; url: string; close(): Promise<void> }> {
  const server = http.createServer((req, res) => {
    if (!handle(req, res)) notThere(res)
  })
  // A permission hook is held for minutes.
  server.requestTimeout = 0
  server.headersTimeout = HEADERS_TIMEOUT_MS
  server.keepAliveTimeout = KEEP_ALIVE_MS
  const host = o.host ?? "127.0.0.1"
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(o.port, host, () => resolve())
  })
  const port = (server.address() as AddressInfo).port
  return {
    port,
    url: `http://${host.includes(":") ? `[${host}]` : host}:${port}${HOOK_PATH}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
