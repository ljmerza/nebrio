/**
 * How the server hears that a session's containers are up (DESIGN §10.15): each says one line on a socket of the porch's own, `ready.sock`
 * beside the door's: the porch for itself, and once for the agent's container, which shares its network and has no socket (porch.py). The
 * first line of each counts. Whoever waits has a time limit, and the socket is gone before any program of the session runs.
 */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import type { Clock, Timer } from "../ports.ts"
import { isObj } from "../util.ts"

export type Who = "porch" | "agent"
/** A line is a word or two; anything longer isn't ours. */
const LINE_MAX = 1024

export class ReadyLines {
  readonly #server: net.Server
  readonly #path: string
  readonly #said = new Map<Who, boolean>()
  readonly #waits = new Set<() => void>()
  readonly #sockets = new Set<net.Socket>()
  #closed = false

  private constructor(at: string) {
    this.#path = at
    this.#server = net.createServer((s) => this.#hear(s))
  }

  static async open(sockDir: string): Promise<ReadyLines> {
    const r = new ReadyLines(path.join(sockDir, "ready.sock"))
    fs.rmSync(r.#path, { force: true })
    // The folder is the server's alone; the socket's own mode is set as it is made.
    const old = process.umask(0o177)
    try {
      await new Promise<void>((done, no) => {
        r.#server.once("error", no)
        r.#server.listen(r.#path, () => {
          r.#server.off("error", no)
          done()
        })
      })
    } finally {
      process.umask(old)
    }
    r.#server.on("error", () => {})
    return r
  }

  #hear(s: net.Socket): void {
    this.#sockets.add(s)
    let text = ""
    s.setEncoding("utf8")
    s.on("error", () => s.destroy())
    s.on("close", () => this.#sockets.delete(s))
    s.on("data", (d: string) => {
      text += d
      const end = text.indexOf("\n")
      if (end < 0 && text.length <= LINE_MAX) return
      s.destroy()
      if (end >= 0) this.#line(text.slice(0, end))
    })
  }
  #line(line: string): void {
    let v: unknown
    try {
      v = JSON.parse(line)
    } catch {
      return
    }
    if (!isObj(v) || (v.who !== "porch" && v.who !== "agent") || typeof v.said !== "string" || this.#said.has(v.who)) return
    this.#said.set(v.who, v.said === "ok")
    for (const f of [...this.#waits]) f()
  }

  /** Whether this one is ready. False: it said that something failed, or said nothing by `until`. */
  async of(who: Who, until: number, o: { clock: Clock; timer: Timer }): Promise<boolean> {
    if (this.#said.has(who)) return this.#said.get(who)!
    return new Promise((done) => {
      const over = (): void => {
        if (!this.#said.has(who) && !this.#closed && o.clock.now() < until) return
        this.#waits.delete(over)
        cancel()
        done(this.#said.get(who) === true)
      }
      const cancel = o.timer.after(Math.max(0, until - o.clock.now()), () => {
        this.#waits.delete(over)
        done(this.#said.get(who) === true)
      })
      this.#waits.add(over)
      over()
    })
  }

  close(): Promise<void> {
    if (this.#closed) return Promise.resolve()
    this.#closed = true
    for (const f of [...this.#waits]) f()
    for (const s of this.#sockets) s.destroy()
    return new Promise((done) => {
      this.#server.close(() => {
        fs.rmSync(this.#path, { force: true })
        done()
      })
    })
  }
}
