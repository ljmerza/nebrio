/**
 * Stand-ins for berths, for the tests: one written by hand that speaks the same wire with words added that nobody knows, one that accepts and
 * never answers (hung), and a socket nobody listens on (a berth that died).
 */
import fs from "node:fs"
import net from "node:net"
import { FrameReader, Kind, PROTOCOL, frame, jsonFrame, readMessage } from "../src/berth/protocol.ts"
import { SIZE_START } from "../src/numbers.ts"

export interface OtherBerth {
  inputs: string[]
  messages: Record<string, unknown>[]
  /** Sends output to every client. */
  output(data: string): void
  close(): void
}

/**
 * A berth that draws `screen` (escape sequences) for every client that asks for output, and mixes in kinds of frames, messages and fields nobody
 * knows. With `slowFirst`, that many hellos go unanswered first. `protocol`: the number it speaks, this one's by default.
 */
export function otherBerth(sock: string, o: { id: string; protocol?: number; screen: string; agent?: string; cols?: number; rows?: number; slowFirst?: number }): OtherBerth {
  const clients = new Set<net.Socket>()
  /** `slowFirst`: the first this many hellos go unanswered, as a berth (or a server) too busy for a moment looks from outside. */
  let unanswered = o.slowFirst ?? 0
  const h: OtherBerth = {
    inputs: [],
    messages: [],
    output(data) {
      for (const c of clients) c.write(frame(Kind.Output, data))
    },
    close() {
      for (const c of clients) c.destroy()
      server.close()
      fs.rmSync(sock, { force: true })
    },
  }
  const server = net.createServer((c) => {
    const reader = new FrameReader()
    c.on("error", () => {})
    c.on("close", () => clients.delete(c))
    c.on("data", (chunk: Buffer) => {
      for (const f of reader.push(chunk) ?? []) {
        if (f.kind === Kind.Input) {
          h.inputs.push(f.body.toString("utf8"))
          continue
        }
        const m = readMessage(f.body)
        if (!m) continue
        h.messages.push(m)
        if (m.type === "hello" && unanswered > 0) {
          unanswered--
          continue
        }
        if (m.type === "hello") {
          const cols = o.cols ?? 100
          const rows = o.rows ?? SIZE_START.rows
          c.write(frame(42, "from the future"))
          c.write(jsonFrame({
            type: "hello", protocol: o.protocol ?? PROTOCOL, id: o.id, agent: o.agent ?? "claude_code",
            folder: "/w/orchard", startedAt: Date.now() - 1_000, pid: 999_999, berthPid: process.pid, cols, rows, watching: 0, shells: 0,
            colourProfile: "p3", plugins: ["x"],
          }))
          c.write(jsonFrame({ type: "weather", sunny: true }))
          if (m.output === true) {
            clients.add(c)
            c.write(jsonFrame({ type: "screen", cols, rows, data: o.screen, cursor: { row: 0, col: 0 }, extra: 1 }))
          }
        }
      }
    })
  })
  fs.rmSync(sock, { force: true })
  server.listen(sock)
  return h
}

/** A socket that accepts and then never says anything. */
export function hungBerth(sock: string): { close(): void } {
  const held: net.Socket[] = []
  const server = net.createServer((c) => {
    held.push(c)
    c.on("error", () => {})
  })
  fs.rmSync(sock, { force: true })
  server.listen(sock)
  return {
    close() {
      for (const c of held) c.destroy()
      server.close()
      fs.rmSync(sock, { force: true })
    },
  }
}

/** A socket file left by a berth that died: nobody listens on it. */
export async function staleSocket(sock: string): Promise<void> {
  const server = net.createServer()
  await new Promise<void>((r) => server.listen(sock, () => r()))
  // Closing a listening server removes its file; take the file away first and put it back to keep a dead one.
  const keep = sock + ".keep"
  fs.renameSync(sock, keep)
  await new Promise<void>((r) => server.close(() => r()))
  fs.renameSync(keep, sock)
}
