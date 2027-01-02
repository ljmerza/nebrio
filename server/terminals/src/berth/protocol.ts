/**
 * What a berth and those who connect to it (servers, shells, phones' views) say on the berth's Unix socket.
 *
 * A berth outlives the server that started it, and so also that server's version. Therefore the number `protocol` says what is meant, and within
 * one number things are only added: a kind of frame, a message or a field that a reader doesn't know is passed over.
 *
 * - **Frames.** `u32 length` (big-endian, counting what follows), `u8 kind`, then `length - 1` bytes. None is larger than `MAX_FRAME`; a reader that
 *   meets one closes the connection.
 * - **Kinds.** 1: a JSON message, an object whose `type` says what it is, as in every frame of the contract. 2: output, from the berth. 3: keys, to the berth; bytes, cut anywhere.
 * - **The key for `nebrio work`** (DESIGN §10.31) stands as `sessionKey` in the berth's hello to a server that asked for it, and in nothing else. The
 *   client keeps it apart from the rest of the hello, which goes further.
 * - **Order.** `hello` first, from both. Whoever asked for output gets `earlier` (if asked for), `screen`, then every byte after that picture.
 */
import { MAX_FRAME, SIZE_MAX, SIZE_MIN, SIZE_START } from "../numbers.ts"

export const PROTOCOL = 1
export const Kind = { Json: 1, Output: 2, Input: 3 } as const

/** What a shell passes on to the program, by the alphabet. A hang-up isn't one: a closed window leaves the program running. */
export const SHELL_SIGNALS = ["SIGINT", "SIGQUIT", "SIGTERM", "SIGUSR1", "SIGUSR2"] as const
export type ShellSignal = (typeof SHELL_SIGNALS)[number]

/** Who asked for the terminal. */
export type Origin = "app" | "owner_shell"

export type Agent = "claude_code" | "codex"

/** Who is at the other end. Only a `shell` and a `view` are somebody watching. */
export type ClientRole = "server" | "shell" | "view"

export interface FromServerFirst {
  type: "hello"
  protocol: number
  role: ClientRole
  /** Whose size it is when this one gives one: "computer" for a shell, "device:<id>" for a phone. */
  who: string
  /** The screen, and the output after it. One that only asks says false. */
  output: boolean
  /** Output as bytes, cut where the program cut it. Without it only whole characters come. */
  bytes?: boolean
  size?: { cols: number; rows: number }
  /** Takes the size at once (a shell that comes). */
  takeSize?: boolean
  /** A real terminal, which answers the program's questions itself. */
  answers?: boolean
  /** The shell the program waits for. */
  fresh?: boolean
  /** So many earlier lines with the first screen. */
  earlier?: number
  /** From a server: it asks for the berth's key for `nebrio work`. */
  sessionKey?: true
  /** For a sign-in's berth: the key it was started with. */
  key?: string
  /** For a sign-in's berth: this is the server that keeps it. */
  keep?: boolean
}

export interface BerthHello {
  type: "hello"
  protocol: number
  id: string
  agent: Agent
  folder: string
  startedAt: number
  /** The agent's process, once it runs. */
  pid?: number
  berthPid: number
  startedFor?: string
  cols: number
  rows: number
  /** Whose size it is now (a `who`). */
  sizeBy?: string
  /** How many watch, and how many of them are screens on the computer. */
  watching: number
  shells: number
  origin?: Origin
  /** Whether anything that may move a menu's mark was ever typed. Not said of a sign-in. */
  typed?: boolean
  /** When a person at this computer last pressed a key in it. Not said of a sign-in. */
  keysAt?: number
  /** To the shell the program waited for: it has just been started, so no picture comes, only output from its first byte. */
  fresh?: boolean
  ended?: Ended
}

export interface Ended {
  at: number
  exitCode?: number
  signal?: string
  /** `closed_unwatched`: closed by the berth, with nobody watching and nothing happening for too long. */
  why: "closed_unwatched" | "ended_by_request" | "exited"
  /** A sign-in's time was up. */
  timedOut?: true
}

/** The whole screen. The output after it follows it exactly. */
export interface ScreenMessage {
  type: "screen"
  cols: number
  rows: number
  /** Draws it on an empty terminal of this size, with the modes the program has switched on. */
  data: string
  cursor: { row: number; col: number }
  sizeBy?: string
  /** Put in by the client, out of the `earlier` messages before the first screen. */
  earlier?: string[]
}

export type ClientMessage =
  | FromServerFirst
  | { type: "size"; cols: number; rows: number; take: boolean }
  /** A new picture. */
  | { type: "screen" }
  | { type: "end" }
  | { type: "bye" }
  /** Others' keys are kept back until `unlock`, or for `ms`. */
  | { type: "lock"; ms: number }
  | { type: "unlock" }
  | { type: "signal"; name: ShellSignal }

export type BerthMessage =
  | BerthHello
  | ScreenMessage
  | { type: "earlier"; lines: string[] }
  | { type: "ended"; ended: Ended }
  | { type: "locked"; ok: boolean }
  | { type: "size"; cols: number; rows: number; by?: string }
  /** The program that waited for its shell runs. */
  | { type: "started"; pid: number }
  /** Says nothing. Goes to one the berth has stopped reading for a while, to find out whether it is still there. */
  | { type: "there" }
  /** To servers that watch: something went to the program that may move a menu's mark. Said before the program has it, and not what it was. */
  | { type: "typed" }
  /** To servers: a person at this computer is pressing keys in it. At most once in `KEYS_SAID_EVERY_MS`, and never which. */
  | { type: "keys" }
  | { type: "watching"; count: number; shells: number }

// ---- framing

export function frame(kind: number, payload: Uint8Array | string): Buffer {
  const body = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload)
  if (body.length + 1 > MAX_FRAME) throw new RangeError("more than one frame can carry")
  const out = Buffer.allocUnsafe(5 + body.length)
  out.writeUInt32BE(body.length + 1, 0)
  out.writeUInt8(kind, 4)
  body.copy(out, 5)
  return out
}

export function jsonFrame(message: object): Buffer {
  return frame(Kind.Json, JSON.stringify(message))
}

/** Splits a stream of bytes into frames. Unknown kinds are handed on too; the caller passes over them. */
export class FrameReader {
  #buf: Buffer = Buffer.alloc(0)
  #broken = false

  /** The whole frames there are now, or null once the stream can't be one of these (the caller closes). */
  push(chunk: Buffer): { kind: number; body: Buffer }[] | null {
    if (this.#broken) return null
    this.#buf = this.#buf.length === 0 ? chunk : Buffer.concat([this.#buf, chunk])
    const out: { kind: number; body: Buffer }[] = []
    while (this.#buf.length >= 4) {
      const len = this.#buf.readUInt32BE(0)
      if (len < 1 || len > MAX_FRAME) {
        this.#broken = true
        return null
      }
      if (this.#buf.length < 4 + len) break
      out.push({ kind: this.#buf.readUInt8(4), body: this.#buf.subarray(5, 4 + len) })
      this.#buf = this.#buf.subarray(4 + len)
    }
    if (this.#buf.length === 0) this.#buf = Buffer.alloc(0)
    return out
  }
}

/** A JSON message, or null for what isn't one (the caller passes over it). */
export function readMessage(body: Buffer): { type: string; [k: string]: unknown } | null {
  try {
    const v: unknown = JSON.parse(body.toString("utf8"))
    if (v && typeof v === "object" && !Array.isArray(v) && typeof (v as { type?: unknown }).type === "string") return v as { type: string }
  } catch {
    /* not one */
  }
  return null
}

export function num(v: unknown, min: number, max: number): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined
}

export function str(v: unknown, max = 4096): string | undefined {
  return typeof v === "string" && v.length <= max ? v : undefined
}

/** The nearest size a terminal may have; the starting one for what isn't a size. */
export function clampSize(cols: number, rows: number): { cols: number; rows: number } {
  const within = (n: number, side: "cols" | "rows"): number => Math.max(SIZE_MIN[side], Math.min(SIZE_MAX[side], Math.floor(n) || SIZE_START[side]))
  return { cols: within(cols, "cols"), rows: within(rows, "rows") }
}
