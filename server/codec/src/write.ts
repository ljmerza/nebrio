/**
 * Writing everything the server sends: typed values in, JSON text out.
 *
 * - "Not known" is left out: a field whose value is `undefined` isn't written (PROTOCOL.md §1.5).
 * - "None" is `null`, written as such where the type allows it.
 * - Anything that would break the contract is caught here and never sent: a missing field, a wrong type, a field the
 *   contract doesn't have (e.g. a provider's key left on an object by mistake), a word or variant it doesn't list, a
 *   value JSON can't carry (a function, `NaN`, a date object, a cycle, a lone surrogate), an integer that can't be exact,
 *   a frame over 4 MiB, an answer refused with a cause PROTOCOL.md doesn't list for that request.
 *   The caller gets a `WriteError` naming the place (`$.session.asks[0].digest`) and what was wrong, never the value.
 *
 * Every writer checks with the contract's reader in `write` mode and writes what that reader returned, so only fields
 * the contract knows can leave, in the contract's order. Then it holds the result to what SAFETY.md keeps where things
 * leave the server (`guards.ts`). The text itself is the contract's writer's (`contract/write.ts`).
 */
import { newContext, ReadError } from "../../../contract/ts/read.ts"
import { readEvents, httpBodies, cliRecords, terminalFrames } from "../../../contract/ts/frames.ts"
import { speechFrames } from "../../../contract/ts/speech.ts"
import { answerReader, type Refusal } from "../../../contract/ts/common.ts"
import { writeMessage, type Side } from "../../../contract/ts/write.ts"
import { utf8Length } from "./json.ts"
import { NESTED_MOST, SERVER_FRAME_MAX_BYTES } from "./limits.ts"
import { causeAllowed, isRequestType, type RequestType, type Reply } from "./requests.ts"
import { SPEECH_FROM_APP, TERMINAL_FROM_APP, type CliName, type CliOut, type HttpOut, type ServerEvent, type SpeechServerFrame, type TerminalServerFrame } from "./messages.ts"
import { guardCli, guardConfirmation, guardOutgoing, guardScreen, guardSnapshot, guardSpeech, WriteError } from "./guards.ts"

export { WriteError }

/** What is said of text with half a character in it (halves.ts). */
export const HALF = "text with a lone surrogate (not valid Unicode)"

export interface WriteOptions {
  /** Bytes; default 4 MiB (PROTOCOL.md §1.7). */
  maxBytes?: number
}

/**
 * The deepest thing passed on is a value from an agent's own settings: what an app could have put there nests as deep as a frame of its may, and
 * ours puts its ten or so around it. Twice as deep nothing is meant any more.
 */
const MAX_WRITE_DEPTH = 2 * NESTED_MOST

/**
 * Copies a value as plain JSON data, leaving out `undefined` fields, and refusing anything JSON can't carry exactly.
 */
function plain(v: unknown, path: string, depth: number, stack: Set<object>): unknown {
  switch (typeof v) {
    case "string":
      if (!v.isWellFormed()) throw new WriteError(path, HALF)
      return v
    case "number":
      if (!Number.isFinite(v)) throw new WriteError(path, "a number JSON can't carry (NaN or infinite)")
      return Object.is(v, -0) ? 0 : v
    case "boolean":
      return v
    case "undefined":
      throw new WriteError(path, "undefined where a value is needed (leave the field out, or use null for none)")
    case "bigint":
      throw new WriteError(path, "a bigint (JSON has no such number)")
    case "function":
    case "symbol":
      throw new WriteError(path, `a ${typeof v} (not data)`)
  }
  if (v === null) return null
  const o = v as object
  if (depth > MAX_WRITE_DEPTH) throw new WriteError(path, "nested too deeply")
  if (stack.has(o)) throw new WriteError(path, "refers to itself")
  stack.add(o)
  try {
    if (Array.isArray(o)) {
      const out: unknown[] = []
      for (let i = 0; i < o.length; i++) {
        if (!(i in o)) throw new WriteError(`${path}[${i}]`, "a hole in a list")
        out.push(plain(o[i], `${path}[${i}]`, depth + 1, stack))
      }
      return out
    }
    const proto = Object.getPrototypeOf(o)
    if (proto !== Object.prototype && proto !== null) throw new WriteError(path, "not plain data (a class instance, date, map or the like)")
    if (Object.getOwnPropertySymbols(o).length > 0) throw new WriteError(path, "a symbol key")
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(o)) {
      const x = (o as Record<string, unknown>)[k]
      if (x === undefined) continue
      const at = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? `${path}.${k}` : `${path}[?]`
      if (!k.isWellFormed()) throw new WriteError(at, "a key with a lone surrogate")
      Object.defineProperty(out, k, { value: plain(x, at, depth + 1, stack), enumerable: true, writable: true, configurable: true })
    }
    return out
  } finally {
    stack.delete(o)
  }
}

/** One step of the check, with its complaint as ours: the place from the message's root, and what was wrong. */
function complaint(e: unknown, name: string): WriteError {
  if (!(e instanceof ReadError)) return new WriteError("$", "could not be checked")
  return new WriteError(e.path.startsWith(name) ? `$${e.path.slice(name.length)}` : e.path, e.message.slice(e.path.length + 2))
}

/**
 * The text of the message `name`, written by the contract's writer, once it carries nothing but data, keeps what SAFETY.md
 * asks of everything that leaves (`guards`), and fits a frame.
 */
function write(name: string, value: unknown, options: WriteOptions, guards: ((checked: Record<string, unknown>) => void)[], side?: Side): string {
  const data = plain(value, "$", 0, new Set())
  let text: string
  try {
    text = writeMessage(name, data, side)
  } catch (e) {
    throw complaint(e, name)
  }
  if (guards.length > 0) {
    const checked = JSON.parse(text) as Record<string, unknown>
    for (const guard of guards) guard(checked)
  }
  return fitting(text, options)
}

function fitting(text: string, options: WriteOptions): string {
  const max = options.maxBytes ?? SERVER_FRAME_MAX_BYTES
  if (utf8Length(text) > max) throw new WriteError("$", `larger than ${max} bytes`)
  return text
}

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** Writes an event for `/v1/live` (`snapshot`, `session_changed`, …). */
export function writeEvent(event: ServerEvent, options: WriteOptions = {}): string {
  const type = (event as { type?: unknown } | null)?.type
  if (typeof type !== "string" || !has(readEvents, type)) throw new WriteError("$.type", "not an event of this protocol")
  return write(type, event, options, type === "snapshot" ? [guardOutgoing, guardSnapshot] : [guardOutgoing])
}

/** An answer to write: the request it answers, the `seq` of the last event sent before it, and the handler's reply. */
export type AnswerOut<K extends RequestType> = { requestId: string; to: K; seq: number; repeat: boolean } & Reply<K>

/**
 * Writes `{type: "answer", requestId, to, seq, repeat, ok | refused}`. A refusal must have a cause PROTOCOL.md lists for
 * that request (or a general one).
 */
export function writeAnswer<K extends RequestType>(answer: AnswerOut<K>, options: WriteOptions = {}): string {
  const to = (answer as { to?: unknown } | null)?.to
  if (typeof to !== "string" || !isRequestType(to)) throw new WriteError("$.to", "not a request of this protocol")
  const refused = (answer as { refused?: { cause?: unknown } }).refused
  if (refused && typeof refused === "object" && typeof refused.cause === "string" && !causeAllowed(to, refused.cause)) {
    throw new WriteError("$.refused.cause", "a cause PROTOCOL.md doesn't list for this request")
  }
  return write(to, { type: "answer", ...answer }, options, [guardOutgoing, (checked) => guardConfirmation(to, checked.refused)], "answer")
}

/**
 * Writes a refusal as the answer to any request frame, including one whose `type` this server doesn't know (then only
 * `server_too_old` may be answered). For what `readAppFrame` returned as `refused`.
 */
export function writeRefusedAnswer(answer: { requestId: string; to: string; seq: number; repeat: boolean; refused: Refusal }, options: WriteOptions = {}): string {
  const to = answer.to
  if (typeof to !== "string") throw new WriteError("$.to", "not a request name")
  const cause = (answer.refused as { cause?: unknown } | null)?.cause
  if (typeof cause !== "string") throw new WriteError("$.refused.cause", "missing")
  if (isRequestType(to) ? !causeAllowed(to, cause) : cause !== "server_too_old") {
    throw new WriteError("$.refused.cause", "a cause PROTOCOL.md doesn't list for this request")
  }
  if (isRequestType(to)) return write(to, { type: "answer", ...answer }, options, [guardOutgoing, (checked) => guardConfirmation(to, checked.refused)], "answer")
  // The contract's writer has no message of this name, so the answer around the refusal is checked by itself.
  const data = plain({ type: "answer", ...answer }, "$", 0, new Set())
  let checked: unknown
  try {
    checked = answerReader(to, () => undefined)(data, "$", newContext("write"))
  } catch (e) {
    throw complaint(e, "$")
  }
  guardOutgoing(checked)
  return fitting(JSON.stringify(checked), options)
}

/** Writes an HTTP body (`http.hello.answer`, `http.refusal`, …). */
export function writeHttp<N extends keyof HttpOut>(name: N, body: HttpOut[N], options: WriteOptions = {}): string {
  if (!has(httpBodies, name) || name.endsWith(".request")) throw new WriteError("$", "not a body the server sends")
  return write(name, body, options, [guardOutgoing])
}

/** The type of a frame the server may send on a channel of its own: one of the channel's, and none of the app's. */
function typeOnChannel(frame: unknown, frames: object, fromApp: readonly string[], channel: string): string {
  const type = (frame as { type?: unknown } | null)?.type
  if (typeof type !== "string" || !has(frames, type) || fromApp.includes(type)) throw new WriteError("$.type", `not a ${channel} frame the server sends`)
  return type
}

/** Writes a frame for the terminal channel. What a terminal shows is its own bytes (escape sequences and all): no text guard applies. */
export function writeTerminal(frame: TerminalServerFrame, options: WriteOptions = {}): string {
  const type = typeOnChannel(frame, terminalFrames, TERMINAL_FROM_APP, "terminal")
  return write(type, frame, options, type === "terminal.screen" ? [guardScreen] : [])
}

/** Writes a frame for the speech channel. */
export function writeSpeech(frame: SpeechServerFrame, options: WriteOptions = {}): string {
  return write(typeOnChannel(frame, speechFrames, SPEECH_FROM_APP, "speech"), frame, options, [guardOutgoing, guardSpeech])
}

/** Writes the server's `tick` with its clock. */
export function writeTick(at: number): string {
  return write("tick", { type: "tick", at }, {}, [])
}

/**
 * Writes one record the server's own command prints with `--json` (PROTOCOL.md §10.7, §11.10, §11.18): one line of JSON. Not for
 * devices. Held to the contract and to what `guards.ts` asks of such a record.
 */
export function writeCli<N extends CliName>(name: N, record: CliOut[N], options: WriteOptions = {}): string {
  if (typeof name !== "string" || !has(cliRecords, name)) throw new WriteError("$", "not a record the command prints")
  return write(name, record, options, [guardOutgoing, (checked) => guardCli(name, checked)])
}
