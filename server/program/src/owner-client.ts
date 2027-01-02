/**
 * The commands' side of the server's two sockets. What is said goes out as one line of JSON; what comes back is one such line, or many, where the
 * server goes on telling (`pair`, a session that is followed) and closes after its last. No server is an answer here too, not an error.
 */
import net from "node:net"
import { COMMAND_ANSWER_MS } from "./numbers.ts"

export type Answer = Record<string, unknown> & { ok?: boolean }

/** Nobody listens there: there is no socket, or the server that made it is gone. */
export interface NotRunning {
  kind: "not_running"
}
export type Reach = { kind: "answer"; answer: Answer } | NotRunning | { kind: "broken"; says: string }

export interface Conversation {
  /** The next line, waited for so long at the most. Null: none came, or the server closed. One is asked for at a time. */
  next(ms: number): Promise<Answer | null>
  send(o: Record<string, unknown>): void
  close(): void
}

/** The socket once somebody has taken the call. Null: nobody did. */
function connected(path: string): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const c = net.createConnection({ path }, () => resolve(c))
    // Later errors need no word of their own: the socket closes after each, and that is what a conversation goes by.
    c.on("error", () => resolve(null))
  })
}

/** Whether a server listens there. Nothing is asked of it. */
export async function isListening(path: string): Promise<boolean> {
  const c = await connected(path)
  c?.destroy()
  return c !== null
}

function answerIn(line: string): Answer {
  try {
    return JSON.parse(line) as Answer
  } catch {
    return { ok: false, notJson: true, says: "The server answered something that isn't JSON." }
  }
}

export async function open(path: string): Promise<Conversation | NotRunning> {
  const c = await connected(path)
  if (!c) return { kind: "not_running" }
  const come: Answer[] = []
  let closed = false
  let wake = (): void => {}
  // Cut at "\n" alone, not by `readline`, which also cuts at U+2028: JSON leaves that one as it is inside a text.
  let rest = ""
  c.setEncoding("utf8").on("data", (piece: string) => {
    const lines = (rest + piece).split("\n")
    rest = lines.pop()!
    come.push(...lines.map(answerIn))
    if (lines.length > 0) wake()
  })
  c.on("close", () => {
    closed = true
    wake()
  })
  return {
    async next(ms) {
      if (come.length === 0 && !closed) {
        await new Promise<void>((over) => {
          const late = setTimeout(over, ms)
          wake = () => {
            clearTimeout(late)
            over()
          }
        })
      }
      return come.shift() ?? null
    },
    send: (o) => void c.write(`${JSON.stringify(o)}\n`),
    close: () => void c.destroy(),
  }
}

/** One command, one answer. */
export async function command(path: string, cmd: Record<string, unknown>, ms = COMMAND_ANSWER_MS): Promise<Reach> {
  const conv = await open(path)
  if ("kind" in conv) return conv
  conv.send(cmd)
  const answer = await conv.next(ms)
  conv.close()
  if (!answer) return { kind: "broken", says: "The server didn't answer." }
  return answer.notJson === true ? { kind: "broken", says: String(answer.says) } : { kind: "answer", answer }
}
