/**
 * The two ways to Codex's app-server (recorded): a WebSocket at `/rpc` over the shared server's Unix socket, one message in each frame;
 * or a private server's standard input and output, one message on each line. Both carry text and know nothing of what it says.
 */
import net from "node:net"
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import WebSocket from "ws"
import { CLOSE_MS, CONNECT_MS, END_MS, FRAME_MAX } from "../numbers.ts"
import { realTimer } from "../small.ts"

/** WebSocket's own word for a connection ended on purpose (RFC 6455 §7.4.1). */
const NOTHING_WRONG = 1000

export interface Transport {
  /** False: it didn't go out. */
  send(text: string): boolean
  close(): void
  onMessage(told: (text: string) => void): void
  /** Told once, whoever ended it. */
  onClose(told: () => void): void
  readonly isOpen: boolean
  readonly kind: "socket" | "stdio"
}

export class TransportFailed extends Error {
  readonly why: "handshake" | "no_socket" | "refused" | "timed_out"
  constructor(why: TransportFailed["why"]) {
    super(why)
    this.why = why
  }
}

/** Who listens to a connection, for as long as it is open. */
class Listeners {
  readonly #messages: ((text: string) => void)[] = []
  readonly #ends: (() => void)[] = []
  open = true

  readonly onMessage = (told: (text: string) => void): void => void this.#messages.push(told)
  readonly onClose = (told: () => void): void => void this.#ends.push(told)

  message(text: string): void {
    for (const told of this.#messages) told(text)
  }
  end(): void {
    if (!this.open) return
    this.open = false
    for (const told of this.#ends) told()
  }
}

/** Joins the shared server. Rejects with `TransportFailed`. */
export async function openSocketTransport(socketPath: string, o: { timeoutMs?: number } = {}): Promise<Transport> {
  const ws = new WebSocket("ws://localhost/rpc", {
    createConnection: () => net.createConnection({ path: socketPath }),
    maxPayload: FRAME_MAX,
    // Nothing leaves the computer, so there is nothing to save by packing it.
    perMessageDeflate: false,
  } as WebSocket.ClientOptions)
  const heard = new Listeners()
  ws.on("message", (data, isBinary) => {
    if (!isBinary) heard.message(String(data))
  })
  ws.on("close", () => heard.end())
  await new Promise<void>((joined, failed) => {
    const fail = (why: TransportFailed["why"]): void => {
      stopWaiting()
      failed(new TransportFailed(why))
      ws.terminate()
    }
    const stopWaiting = realTimer.after(o.timeoutMs ?? CONNECT_MS, () => fail("timed_out"))
    // Stays for as long as the socket does. After the opening there is nothing to say: its end follows, and is told as such.
    ws.on("error", (e: NodeJS.ErrnoException) => {
      if (ws.readyState !== WebSocket.OPEN) fail(e.code === "ENOENT" ? "no_socket" : e.code === "ECONNREFUSED" ? "refused" : "handshake")
    })
    ws.once("open", () => {
      stopWaiting()
      joined()
    })
  })
  const isOpen = (): boolean => heard.open && ws.readyState === WebSocket.OPEN
  return {
    kind: "socket",
    get isOpen() {
      return isOpen()
    },
    send(text) {
      if (!isOpen()) return false
      ws.send(text)
      return true
    },
    close() {
      if (!heard.open) return
      ws.close(NOTHING_WRONG)
      realTimer.after(CLOSE_MS, () => ws.terminate())
    },
    onMessage: heard.onMessage,
    onClose: heard.onClose,
  }
}

/** Talks with a private server. What it says on its error output is taken from it, so that it never waits, and goes nowhere. */
export function stdioTransport(child: ChildProcessWithoutNullStreams): Transport {
  const heard = new Listeners()
  // A line that has begun, in the pieces it came in: a long one comes in thousands, and is put together once.
  let begun: string[] = []
  let length = 0
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (piece: string) => {
    const lines = piece.split("\n")
    const rest = lines.pop()!
    for (const end of lines) {
      const line = begun.join("") + end
      begun = []
      length = 0
      if (line.trim()) heard.message(line)
    }
    begun.push(rest)
    length += rest.length
    if (length <= FRAME_MAX) return
    begun = []
    length = 0
    child.kill("SIGKILL")
  })
  child.stderr.resume()
  child.on("exit", () => heard.end())
  child.on("error", () => heard.end())
  // Writing to one that is just ending: its end is told by itself.
  child.stdin.on("error", () => {})
  return {
    kind: "stdio",
    get isOpen() {
      return heard.open
    },
    send(text) {
      // JSON leaves no line break as it is, so one message is one line.
      if (heard.open) child.stdin.write(`${text}\n`)
      return heard.open
    },
    close() {
      if (!heard.open) return
      child.stdin.end()
      child.kill("SIGTERM")
      realTimer.after(END_MS, () => child.kill("SIGKILL"))
    },
    onMessage: heard.onMessage,
    onClose: heard.onClose,
  }
}
