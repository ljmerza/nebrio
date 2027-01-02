/**
 * Reading everything an app sends: frames on `/v1/live`, on the terminal channel and on the speech channel, and the JSON body
 * of `POST /v1/join`. Text or bytes in; a typed value or a typed refusal out. Never throws.
 *
 * Order (nothing is trusted before the step that checks it):
 * 1. size, before anything is decoded; 2. UTF-8; 3. JSON syntax and nesting depth; 4. the frame is an object with a
 * plain `type`; 5. for a request, a usable `requestId` (without one nothing can be answered: the frame is dropped);
 * 6. the type is known (else `server_too_old`); 7. soft JSON problems (repeated keys, `__proto__`, lone surrogates,
 * numbers that can't be exact: `invalid`); 8. every field, in `request` mode (PROTOCOL.md §1.6); 9. the rules decided from
 * the request alone (`rules.ts`).
 *
 * A bad frame costs only itself: the caller sends the refusal (or nothing, for a dropped frame) and goes on. Only one over the
 * limit costs the connection too: it was dropped unread, and the caller closes with 1009 (PROTOCOL.md §1.7).
 */
import { createHash } from "node:crypto"
import { newContext, ReadError, type Reader } from "../../../contract/ts/read.ts"
import { readHelloFrame, readTickFrame, terminalFrames, type HelloFrame, type TickFrame } from "../../../contract/ts/frames.ts"
import { speechFrames } from "../../../contract/ts/speech.ts"
import { readPairRequest, type PairRequest } from "../../../contract/ts/connection.ts"
import type { Refusal } from "../../../contract/ts/common.ts"
import { parseUntrusted, type ParseFailure, type SoftProblem } from "./json.ts"
import { APP_FRAME_MAX_BYTES, HTTP_BODY_MAX_BYTES, NESTED_MOST, PROTOCOL_VERSION, SPEECH_SOUND_MAX_BYTES } from "./limits.ts"
import { isRequestType, type AnyRequest, type RequestType } from "./requests.ts"
import { requestSpec, SPEECH_FROM_APP, TERMINAL_FROM_APP, type SpeechAppFrame, type TerminalAppFrame } from "./messages.ts"
import { invalid, serverBroke, serverTooOld, overTheMost, versionMismatch, httpStatusOf } from "./refusals.ts"
import { checkRequestRules } from "./rules.ts"

export interface ReadOptions {
  /** Bytes; default 1 MiB for frames and HTTP bodies (PROTOCOL.md §1.7). */
  maxBytes?: number
  levels?: number
}

/** What the reader noticed and let pass: unknown fields ignored, optional fields with unknown words left out. Paths only. */
export interface AppNotes {
  extras: string[]
  /** Optional fields left out of a request because they held a word this version doesn't know (PROTOCOL.md §1.6). */
  ignored: string[]
  /** A `hello` only: words this version doesn't know, kept as they came (e.g. a newer app's platform). */
  unknownWords: string[]
}

/** Why a frame was dropped without an answer. */
export type DropWhy =
  | ParseFailure["kind"]
  /** Valid JSON, but not an object. */
  | "not_an_object"
  /** No `type`, or one that isn't a plain name. */
  | "no_type"
  /** A request without a usable `requestId`: there is nothing to answer it with. */
  | "no_request_id"
  /** A `hello` or `tick` (or terminal frame) that doesn't read. */
  | "bad_frame"

export type Inbound =
  | { kind: "hello"; frame: HelloFrame; notes: AppNotes }
  /** A `hello` that speaks another number of the protocol than this server: close with 4320 after sending nothing (PROTOCOL.md §3.1). */
  | { kind: "version_mismatch" }
  | { kind: "tick"; frame: TickFrame }
  /**
   * A request that could be read. Its `digest` is a SHA-256 over the fields that say what is wanted, so without
   * `requestId` and `confirmed`. It shows whether the same id came with the same wish (PROTOCOL.md §4.2, STORAGE.md
   * §2.5) and what a yes was for (§4.4).
   */
  | { kind: "request"; request: AnyRequest; digest: string; notes: AppNotes }
  /** A request that must be refused: answer it with this. `at` is the reader's path (for the server's own log). */
  | { kind: "refused"; requestId: string; to: string; refusal: Refusal; at?: string }
  | Dropped

/** A `type` the server would echo back as `to`: a plain dotted name. Anything else isn't answered. */
const TYPE_NAME = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/
/** The longest type of the contract has under 40; the id is as long as the contract lets it be. */
const TYPE_MAX = 64
const REQUEST_ID_MAX = 64

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * Fields with a size limit of their own (PROTOCOL.md §1.7): beyond it, `too_large` with the limit; other fields beyond
 * their reader's limit are `invalid` (e.g. a provider's name, §6.8).
 */
const SIZED: Record<string, "characters" | "files"> = {
  "message.send $.text": "characters",
  "message.send $.attachments": "files",
  "session.start $.firstMessage.text": "characters",
  "session.start $.firstMessage.attachments": "files",
  "queue.change $.text": "characters",
  "session.side_question $.text": "characters",
  "session.rename $.name": "characters",
  "schedule.put $.what.text": "characters",
  "schedule.put $.what.attachments": "files",
  "schedule.put $.what.firstMessage.text": "characters",
  "schedule.put $.what.firstMessage.attachments": "files",
}

/** Nothing can be answered. `at`: where, when known. */
export type Dropped = { kind: "dropped"; why: DropWhy; at?: string }

/** A frame as far as it reads before anybody knows what it is (steps 1 to 4). */
interface Opened {
  fields: Record<string, unknown>
  /** As it came: any value, or none. */
  type: unknown
  problems: SoftProblem[]
}

function open(raw: string | Uint8Array, options: ReadOptions): Opened | Dropped {
  const parsed = parseUntrusted(raw, { maxBytes: options.maxBytes ?? APP_FRAME_MAX_BYTES, levels: options.levels ?? NESTED_MOST })
  if (!parsed.ok) return { kind: "dropped", why: parsed.failure.kind }
  if (!isObject(parsed.value)) return { kind: "dropped", why: "not_an_object" }
  return { fields: parsed.value, type: has(parsed.value, "type") ? parsed.value.type : undefined, problems: parsed.problems }
}

/** Reads a frame that is no request: right in every part, or dropped, since there is no answer to it. */
function framed<T>({ fields, problems }: Opened, reader: Reader<T>, ctx = newContext("request")): { frame: T } | Dropped {
  if (problems.length > 0) return { kind: "dropped", why: "bad_frame", at: problems[0].path }
  try {
    return { frame: reader(fields, "$", ctx) }
  } catch (e) {
    return { kind: "dropped", why: "bad_frame", at: e instanceof ReadError ? e.path : undefined }
  }
}

/** Reads one frame from `/v1/live`. */
export function readAppFrame(raw: string | Uint8Array, options: ReadOptions = {}): Inbound {
  const opened = open(raw, options)
  if ("kind" in opened) return opened
  const { fields, type, problems } = opened
  const twice = (path: string) => problems.some((p) => p.path === path)
  if (typeof type !== "string" || type.length > TYPE_MAX || !TYPE_NAME.test(type) || twice("$.type")) return { kind: "dropped", why: "no_type" }
  if (type === "hello") return readHello(opened, twice("$.protocol"))
  if (type === "tick") {
    const read = framed(opened, readTickFrame)
    return "frame" in read ? { kind: "tick", frame: read.frame } : read
  }

  const requestId = has(fields, "requestId") ? fields.requestId : undefined
  if (typeof requestId !== "string" || requestId.length > REQUEST_ID_MAX || twice("$.requestId")) return { kind: "dropped", why: "no_request_id" }
  const refused = (refusal: Refusal, at?: string): Inbound => ({ kind: "refused", requestId, to: type, refusal, ...(at !== undefined && { at }) })
  const spec = isRequestType(type) ? requestSpec(type) : undefined
  if (!isRequestType(type) || !spec) return refused(serverTooOld())
  if (problems.length > 0) return refused(invalid(problems[0].path), problems[0].path)
  const ctx = newContext("request")
  try {
    const request = spec.request(fields, "$", ctx) as AnyRequest
    const broken = checkRequestRules(request)
    if (broken) return refused(broken.refusal, broken.at)
    return { kind: "request", request, digest: requestDigest(request), notes: { extras: ctx.extras, ignored: ctx.ignored, unknownWords: [] } }
  } catch (e) {
    return e instanceof ReadError ? refused(refusalFor(type, e), e.path) : refused(serverBroke("no"))
  }
}

/**
 * An app of another number of the protocol hears 4320, and not that its `hello` doesn't read: so that is looked at before anything else in it.
 * The words of a newer app are kept as they came (a new platform).
 */
function readHello(opened: Opened, numberTwice: boolean): Inbound {
  const { fields } = opened
  if (has(fields, "protocol") && fields.protocol !== PROTOCOL_VERSION && !numberTwice) return { kind: "version_mismatch" }
  const ctx = newContext("tolerant")
  const read = framed(opened, readHelloFrame, ctx)
  return "frame" in read ? { kind: "hello", frame: read.frame, notes: { extras: ctx.extras, ignored: [], unknownWords: ctx.unknownWords } } : read
}

/** The refusal for a field that didn't read. */
function refusalFor(type: RequestType, e: ReadError): Refusal {
  if ((e.problem === "too_long" || e.problem === "too_many") && e.limit !== undefined) {
    const unit = SIZED[`${type} ${e.path}`]
    if (unit) return overTheMost(e.limit, unit, e.size)
  }
  // One name among places that isn't one: the field is the places, as §6.3 and the samples have it.
  return invalid(e.path.replace(/\.places(?:\.names)?\[\d+\]$/, ".places"))
}

/**
 * One hash (SHA-256, hex) for what a request wants: its fields without `requestId` and `confirmed`, the keys in order
 * at every level. Equal hash, equal wish (PROTOCOL.md §4.2, §4.4).
 */
export function requestDigest(request: { requestId: string; confirmed?: string[] } & Record<string, unknown>): string {
  const { requestId: _id, confirmed: _confirmed, ...fields } = request
  return createHash("sha256").update(canonicalJson(fields)).digest("hex")
}

/** JSON with object keys sorted at every level; `undefined` fields left out. For digests only. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const o = value as Record<string, unknown>
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`
}

// ---------------------------------------------------------------------------------------------------------------------
// The two channels beside `/v1/live`: the terminal's (PROTOCOL.md §8) and the one for speech (§11.6). Nothing in them is answered. Sound and
// words are only handed on: nothing of them is kept, noted or put into what is said of a bad one (SAFETY.md TS-21).

export type TerminalInbound = { kind: "terminal"; frame: TerminalAppFrame } | Dropped
export type SpeechInbound = { kind: "speech"; frame: SpeechAppFrame } | Dropped

function onChannel<F>(raw: string | Uint8Array, options: ReadOptions, readers: Record<string, Reader<unknown>>, fromApp: readonly string[]): { frame: F } | Dropped {
  const opened = open(raw, options)
  if ("kind" in opened) return opened
  if (typeof opened.type !== "string" || !fromApp.includes(opened.type)) return { kind: "dropped", why: "no_type" }
  return framed(opened, readers[opened.type] as Reader<F>)
}

/** Reads one frame an app sent on `/v1/terminal` (`terminal.input` or `terminal.resize`). */
export function readTerminalFrame(raw: string | Uint8Array, options: ReadOptions = {}): TerminalInbound {
  const read = onChannel<TerminalAppFrame>(raw, options, terminalFrames, TERMINAL_FROM_APP)
  return "frame" in read ? { kind: "terminal", frame: read.frame } : read
}

/** Reads one text message an app sent on `/v1/take` (`speech.start` or `speech.stop`). */
export function readSpeechFrame(raw: string | Uint8Array, options: ReadOptions = {}): SpeechInbound {
  const read = onChannel<SpeechAppFrame>(raw, options, speechFrames, SPEECH_FROM_APP)
  return "frame" in read ? { kind: "speech", frame: read.frame } : read
}

export type SpeechSound =
  /** `sound` is what came, not copied: 16-bit little-endian samples, one channel, 16,000 a second. */
  | { kind: "sound"; sound: Uint8Array; samples: number }
  /** More than a second in one message; not whole samples; nothing at all. */
  | { kind: "dropped"; why: "empty" | "half_sample" | "too_large" }

/** Checks one binary message of the speech channel (TS-24). How fast they come is for whoever has the clock. */
export function readSpeechSound(sound: Uint8Array): SpeechSound {
  if (sound.byteLength > SPEECH_SOUND_MAX_BYTES) return { kind: "dropped", why: "too_large" }
  if (sound.byteLength === 0) return { kind: "dropped", why: "empty" }
  if (sound.byteLength % 2 !== 0) return { kind: "dropped", why: "half_sample" }
  return { kind: "sound", sound, samples: sound.byteLength / 2 }
}

// ---------------------------------------------------------------------------------------------------------------------
// HTTP bodies.

export type HttpInbound<T> =
  | { ok: true; body: T; notes: AppNotes }
  /** Answer with this status and the refusal as the body (`writeHttp("http.refusal", refusal)`). */
  | { ok: false; status: number; refusal: Refusal; at?: string }

/** `first` is asked before anything else in the body is looked at. */
function readHttpBody<T>(raw: string | Uint8Array, options: ReadOptions, reader: Reader<T>, first?: (fields: Record<string, unknown>) => Refusal | undefined): HttpInbound<T> {
  const fail = (refusal: Refusal, at?: string): HttpInbound<T> => ({ ok: false, status: httpStatusOf(refusal), refusal, ...(at !== undefined && { at }) })
  const parsed = parseUntrusted(raw, { maxBytes: options.maxBytes ?? HTTP_BODY_MAX_BYTES, levels: options.levels ?? NESTED_MOST })
  if (!parsed.ok) return fail(parsed.failure.kind === "too_large" ? overTheMost(parsed.failure.limit, "bytes", parsed.failure.size) : invalid())
  const { value, problems } = parsed
  if (!isObject(value)) return fail(invalid())
  const early = first?.(value)
  if (early) return fail(early)
  if (problems.length > 0) return fail(invalid(problems[0].path), problems[0].path)
  const ctx = newContext("request")
  try {
    return { ok: true, body: reader(value, "$", ctx), notes: { extras: ctx.extras, ignored: ctx.ignored, unknownWords: [] } }
  } catch (e) {
    return e instanceof ReadError ? fail(invalid(e.path), e.path) : fail(serverBroke("no"))
  }
}

/**
 * Reads the body of `POST /v1/join`. The protocol is checked first, before anything else in the body (PROTOCOL.md §2.2:
 * `version_mismatch` comes before the code is looked at, so the code isn't spent).
 */
export function readPairBody(raw: string | Uint8Array, options: ReadOptions = {}): HttpInbound<PairRequest> {
  return readHttpBody(raw, options, readPairRequest, (fields) => {
    // Left out, it is a field that is missing, which the reader says.
    if (!has(fields, "protocol") || fields.protocol === PROTOCOL_VERSION) return undefined
    const { protocol } = fields
    return versionMismatch(typeof protocol === "number" && protocol > PROTOCOL_VERSION ? "server" : "app")
  })
}
