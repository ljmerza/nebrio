/**
 * What goes over the wire, written down at the server's own sockets as it passes: every frame of every WebSocket, every body over HTTPS, and what the
 * owner's commands print for scripts. The server isn't changed by it and doesn't know of it.
 *
 * Each message is also read here by the contract's own reader, in the mode that lets nothing pass that the contract doesn't have. What doesn't read is
 * written down too, under `fault`; the test bed fails for it.
 *
 * One line for each kind of message and direction, the first time it passes, and one for each fault: a file for each server process, in `folder`.
 */
import { appendFileSync, mkdirSync } from "node:fs"
import { EventEmitter } from "node:events"
import https from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createRequire } from "node:module"
import { join } from "node:path"
import { cliRecords, newContext, registry } from "../../../test/contract.ts"

type Way = "to_server" | "to_app" | "printed" | "fetched"
export interface Wire {
  /** So often each message has passed, as `way name`. */
  counts: Record<string, number>
  faults: string[]
  /** What an owner's command printed with `--json`. */
  printed(text: string): void
  /** Any other text of the contract's that went somewhere. */
  passed(way: Way, name: string, text: string): void
}

export function listen(folder: string): Wire {
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${process.pid}-${Date.now()}.jsonl`)
  const w: Wire = { counts: {}, faults: [], printed, passed }
  const say = (o: object): void => appendFileSync(file, `${JSON.stringify(o)}\n`)
  const fault = (name: string, says: string, text: string): void => {
    w.faults.push(`${name}: ${says}`)
    say({ fault: name, says, text: text.slice(0, 2_000) })
  }
  function note(way: Way, name: string): void {
    const key = `${way} ${name}`
    w.counts[key] = (w.counts[key] ?? 0) + 1
    if (w.counts[key] === 1) say({ way, name })
  }
  function read(name: string, value: unknown, text: string, side?: "request" | "answer"): void {
    const e = Object.hasOwn(registry, name) ? registry[name] : undefined
    const reader = e && (e.kind === "request" ? (side === "answer" ? e.answer : e.request) : e.read)
    if (!reader) return fault(name, "the contract has no such message", text)
    const ctx = newContext("write")
    try {
      reader(value, name, ctx)
    } catch (err) {
      fault(name + (side ? `.${side}` : ""), String((err as Error).message), text)
    }
  }
  function passed(way: Way, name: string, text: string): void {
    note(way, name)
    read(name, JSON.parse(text), text)
  }
  function printed(text: string): void {
    for (const line of text.split("\n").filter(Boolean)) {
      let v: unknown
      try {
        v = JSON.parse(line)
      } catch {
        continue
      }
      const name = Object.keys(cliRecords).filter((n) => n !== "release.manifest").find((n) => {
        try {
          cliRecords[n]!(v, n, newContext("write"))
          return true
        } catch {
          return false
        }
      })
      if (name) note("printed", name)
      // What `status`, `line`, `limit` and the like print for scripts has no record in the contract: it stands under `ok`.
      else if ((v as { ok?: unknown }).ok !== true) fault("printed", "no record of the contract's fits it", line)
    }
  }
  function frame(way: Way, text: string): void {
    let v: any
    try {
      v = JSON.parse(text)
    } catch {
      return fault("frame", "no JSON", text)
    }
    if (v.type === "answer") {
      note(way, `${v.to}.answer`)
      if (v.refused) note(way, `refused ${v.refused.cause}`)
      return read(v.to, v, text, "answer")
    }
    const request = registry[v.type]?.kind === "request"
    note(way, request ? `${v.type}.request` : String(v.type))
    read(v.type, v, text, request ? "request" : undefined)
  }

  // ---- the WebSockets: /v1/live, /v1/terminal, /v1/take
  const { WebSocket } = createRequire(new URL("../../../package.json", import.meta.url))("ws") as { WebSocket: { prototype: any } }
  const send = WebSocket.prototype.send
  WebSocket.prototype.send = function (this: any, data: unknown, ...more: unknown[]) {
    // Codex's own server is spoken to over the same library, from the other end: that is no wire of ours.
    if (!this._isServer) return send.call(this, data, ...more)
    if (typeof data === "string") frame("to_app", data)
    else note("to_app", "bytes")
    return send.call(this, data, ...more)
  }
  WebSocket.prototype.emit = function (this: any, event: string, ...args: any[]) {
    if (event === "message" && (this as any)._isServer) {
      const [data, binary] = args
      if (binary) note("to_server", "bytes")
      else frame("to_server", String(data))
    }
    return EventEmitter.prototype.emit.call(this, event, ...args)
  }

  // ---- HTTPS
  const named = (method: string, path: string): string | null =>
    ({ "GET /v1/hello": "http.hello", "POST /v1/join": "http.pair", "POST /v1/certificate": "http.certificate", "POST /v1/app-logs": "http.app_log" })[`${method} ${path}`] ?? (path.startsWith("/v1/uploads/") && method === "PUT" ? "http.upload" : null)
  const emit = https.Server.prototype.emit
  https.Server.prototype.emit = function (this: https.Server, event: string, ...args: any[]) {
    if (event === "request") {
      const [req, res] = args as [IncomingMessage, ServerResponse]
      const path = (req.url ?? "").split("?")[0]!
      const name = named(req.method ?? "", path)
      note("to_server", `${req.method} ${path.replace(/^(\/v1\/(uploads|view))\/.*/, "$1/…")}`)
      if (name && registry[`${name}.request`]) {
        const got: Buffer[] = []
        const on = req.emit
        req.emit = function (e: string, ...a: any[]) {
          if (e === "data") got.push(Buffer.from(a[0]))
          if (e === "end") {
            const text = Buffer.concat(got).toString("utf8")
            try {
              passed("to_server", `${name}.request`, text)
            } catch {
              fault(`${name}.request`, "no JSON", text)
            }
          }
          return on.call(this, e, ...a)
        } as typeof req.emit
      }
      const out: Buffer[] = []
      let type = ""
      const json = (): boolean => (type || String(res.getHeader("content-type") ?? "")).startsWith("application/json")
      const [write, end, head] = [res.write, res.end, res.writeHead]
      res.writeHead = function (this: ServerResponse, status: number, ...a: any[]) {
        type = String(a.find((x) => typeof x === "object" && x !== null)?.["content-type"] ?? "")
        return (head as any).call(this, status, ...a)
      } as typeof res.writeHead
      res.write = function (this: ServerResponse, d: any, ...a: any[]) {
        if (d && json()) out.push(Buffer.from(d))
        return (write as any).call(this, d, ...a)
      } as typeof res.write
      res.end = function (this: ServerResponse, d: any, ...a: any[]) {
        if (d && typeof d !== "function" && json()) out.push(Buffer.from(d))
        const text = Buffer.concat(out).toString("utf8")
        if (text) {
          const what = res.statusCode >= 300 ? "http.refusal" : name ? `${name}.answer` : null
          if (res.statusCode !== 202 && what) passed("to_app", what, text)
        }
        return (end as any).call(this, d, ...a)
      } as typeof res.end
    }
    return emit.call(this, event, ...args)
  } as typeof emit
  return w
}
