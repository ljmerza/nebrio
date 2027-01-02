/**
 * Every message by name, as the samples in `contract/fixtures/` are named: who sends it, and how to read it. Also the
 * TypeScript types of the frames the contract only declares as readers (the terminal channel) and of the HTTP bodies.
 */
import { newContext, ReadError, type Reader, type ReadMode, type ReadProblem } from "../../../contract/ts/read.ts"
import { readEvents, readHelloFrame, readTickFrame, terminalFrames, httpBodies, requestList, cliRecords, type R } from "../../../contract/ts/frames.ts"
import { answerReader, type Refusal, type SessionId } from "../../../contract/ts/common.ts"
import type {
  AppOfferChangedEvent, AgentChangedEvent, AskSettledEvent, ChatUpdateEvent, DevicesChangedEvent, MessageReturnedEvent, ProvidersChangedEvent,
  ServerChangedEvent, ServerLogChangedEvent, ServerUpdateChangedEvent, SessionActivityEvent, SessionChangedEvent, SessionGoneEvent,
  SettingsChangedEvent, SetupFilesChangedEvent, SideAnswerEvent, SignInChangedEvent, SnapshotEvent,
  ChangesChangedEvent, SchedulesChangedEvent, SealedStatusChangedEvent, ToolServerSignInChangedEvent, CompanionsChangedEvent,
} from "../../../contract/ts/frames.ts"
import type { IsolatedAnswersChangedEvent, IsolatedChoicesChangedEvent, SealedLineChangedEvent, AccountsChangedEvent, RunsOnChangedEvent, SpeechChangedEvent } from "../../../contract/ts/frames.ts"
import { speechFrames } from "../../../contract/ts/speech.ts"
import type { AccountsReport, ChoicesReport, DoctorReport, InstallFound, LeftReport, OlderFound, RefusedLine, ReleaseManifest, RoomReport, SealedLine, SealedQueued, SealedStarted } from "../../../contract/ts/cli.ts"
import type { TurnedRecord } from "../../../contract/ts/turned.ts"
import type { WorkBegun } from "../../../contract/ts/awaited.ts"
import type { AppLogAnswer, CertificateAnswer, HelloAnswer, PairAnswer, PairRequest, UploadAnswer } from "../../../contract/ts/connection.ts"
import { parseUntrusted } from "./json.ts"
import { SERVER_FRAME_MAX_BYTES } from "./limits.ts"

export type { HelloFrame, TickFrame } from "../../../contract/ts/frames.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Events (server → app on /v1/live).

export type ServerEvent =
  | SnapshotEvent | ServerChangedEvent | SettingsChangedEvent | DevicesChangedEvent | AppOfferChangedEvent | ServerUpdateChangedEvent
  | ServerLogChangedEvent | SessionChangedEvent | SessionGoneEvent | SessionActivityEvent | AskSettledEvent | MessageReturnedEvent
  | AgentChangedEvent | ProvidersChangedEvent | SignInChangedEvent | SideAnswerEvent | ChatUpdateEvent | SetupFilesChangedEvent
  | ChangesChangedEvent | SchedulesChangedEvent | SealedStatusChangedEvent | ToolServerSignInChangedEvent
  | SealedLineChangedEvent | AccountsChangedEvent | SpeechChangedEvent | IsolatedChoicesChangedEvent | IsolatedAnswersChangedEvent | CompanionsChangedEvent
  | RunsOnChangedEvent
export type EventType = ServerEvent["type"]

export const EVENT_TYPES = [
  "accounts_changed", "agent_changed", "app_offer_changed", "ask_settled", "changes_changed", "chat_update", "companions_changed", "devices_changed",
  "isolated_answers_changed", "isolated_choices_changed", "message_returned", "providers_changed", "runs_on_changed", "schedules_changed", "sealed_line_changed",
  "sealed_status_changed", "server_changed", "server_log_changed", "server_update_changed", "session_activity", "session_changed", "session_gone",
  "settings_changed", "setup_files_changed", "side_answer", "signin_changed", "snapshot", "speech_changed", "toolserver_signin_changed",
] as const satisfies readonly EventType[]
type EventsMissing = Exclude<EventType, (typeof EVENT_TYPES)[number]>
const _everyEventListed: [EventsMissing] extends [never] ? true : EventsMissing = true
void _everyEventListed

// ---------------------------------------------------------------------------------------------------------------------
// The terminal channel (PROTOCOL.md §8). The contract declares these only as readers.

export interface TerminalScreenFrame {
  type: "terminal.screen"
  cols: number
  rows: number
  lines: string[]
  cursor: { row: number; col: number }
  sizeFrom: "computer" | "other_device" | "this_device"
  /** What the program in it has switched on. Absent: not known. */
  modes?: { bracketedPaste: boolean; mouse: "all" | "drag" | "off" | "press"; mouseSgr: boolean; cursorKeysApp: boolean; otherScreen: boolean; cursorShown: boolean }
  /** Earlier lines, oldest first, as asked for with `earlier`; none while the other screen is up. */
  before?: string[]
}
export interface TerminalOutputFrame { type: "terminal.output"; data: string }
/** From here on it is another session's: the agent in it went on under a new id. */
export interface TerminalSessionFrame { type: "terminal.session"; sessionId: SessionId }
export interface TerminalEndedFrame { type: "terminal.ended"; why: "closed_unwatched" | "device_removed" | "server_stopping" | "session_ended" }
/** What the server sends on the terminal channel. */
export type TerminalServerFrame = TerminalScreenFrame | TerminalOutputFrame | TerminalSessionFrame | TerminalEndedFrame
export interface TerminalInputFrame { type: "terminal.input"; data: string }
export interface TerminalResizeFrame { type: "terminal.resize"; cols: number; rows: number }
/** What an app sends on the terminal channel. */
export type TerminalAppFrame = TerminalInputFrame | TerminalResizeFrame
/** Of the channel's frames the app's; every other is the server's. */
export const TERMINAL_FROM_APP: readonly string[] = ["terminal.input", "terminal.resize"] satisfies TerminalAppFrame["type"][]

// ---------------------------------------------------------------------------------------------------------------------
// The speech channel (PROTOCOL.md §11.6). The contract declares these only as readers.

export interface SpeechStartFrame { type: "speech.start"; takeId: string; rate: 16000; /** The phone's language, as a hint. */ language?: string }
export interface SpeechStopFrame { type: "speech.stop"; takeId: string; /** `false`: the person dropped the take, nothing more is wanted. */ keep: boolean }
/** What an app sends on the speech channel, beside the sound itself (binary messages). */
export type SpeechAppFrame = SpeechStartFrame | SpeechStopFrame
/** Of the channel's frames the app's; every other is the server's. */
export const SPEECH_FROM_APP: readonly string[] = ["speech.start", "speech.stop"] satisfies SpeechAppFrame["type"][]
export interface SpeechReadyFrame { type: "speech.ready"; takeId: string }
export interface SpeechWordsFrame { type: "speech.words"; takeId: string; n: number; heard: string; guess: string }
export interface SpeechDoneFrame { type: "speech.done"; takeId: string; text: string }
export interface SpeechFailedFrame {
  type: "speech.failed"
  takeId: string
  why: "cannot_listen" | "listener_stopped" | "too_fast" | "too_long" | "too_many" | "too_slow"
  says: string
}
/** What the server sends on the speech channel. */
export type SpeechServerFrame = SpeechReadyFrame | SpeechWordsFrame | SpeechDoneFrame | SpeechFailedFrame

// ---------------------------------------------------------------------------------------------------------------------
// HTTP bodies (PROTOCOL.md §2).

/** Bodies the server sends. */
export interface HttpOut {
  "http.hello.answer": HelloAnswer
  "http.pair.answer": PairAnswer
  "http.certificate.answer": CertificateAnswer
  "http.upload.answer": UploadAnswer
  "http.app_log.answer": AppLogAnswer
  "http.refusal": Refusal
}
/** Bodies an app sends. */
export interface HttpIn {
  "http.pair.request": PairRequest
}

// ---------------------------------------------------------------------------------------------------------------------
// What the server's own command prints with `--json` (PROTOCOL.md §10.7, §11.10, §11.18), and the file beside a release. Not on the wire.

export interface CliOut {
  "cli.doctor": DoctorReport
  "cli.sealed.started": SealedStarted
  "cli.sealed.line": SealedLine
  "cli.sealed.queued": SealedQueued
  "cli.isolated.record": TurnedRecord
  "cli.refused": RefusedLine
  "cli.work.begun": WorkBegun
  "cli.sealed.choices": ChoicesReport
  "cli.sealed.room": RoomReport
  "cli.sealed.left": LeftReport
  "cli.accounts": AccountsReport
  "cli.setup.older": OlderFound
  "cli.install.found": InstallFound
  "release.manifest": ReleaseManifest
}
export type CliName = keyof CliOut

// ---------------------------------------------------------------------------------------------------------------------
// Names.

/**
 * Who sends a message. `tick` is sent by both. `command`: printed by the server's own command line (`cli.*`) or made
 * with a release, never sent to a device. `app_speech`, `server_speech`: the app or the server on the speech channel, which has a
 * reader and a writer of its own (`readSpeechFrame`, `writeSpeech`).
 */
export type Sender = "app" | "app_speech" | "both" | "command" | "server" | "server_speech"

export interface MessageInfo {
  /** The sample name without `~variant`: `session.stop.request`, `snapshot`, `http.refusal`. */
  name: string
  /** The message as PROTOCOL.md names it: `session.stop`, `snapshot`, `http.refusal`. */
  message: string
  sender: Sender
  reader: Reader<unknown>
}

const requestSpecs = new Map<string, R<unknown>>(requestList)
/** The contract's request specs by type (field readers, required and optional). */
export function requestSpec(type: string): R<unknown> | undefined {
  return requestSpecs.get(type)
}

const infos = new Map<string, MessageInfo>()
const add = (name: string, message: string, sender: Sender, reader: Reader<unknown>) => infos.set(name, { name, message, sender, reader })
for (const [n, r] of Object.entries(httpBodies)) add(n, n, n.endsWith(".request") ? "app" : "server", r)
for (const [n, r] of Object.entries(readEvents)) add(n, n, "server", r)
add("hello", "hello", "app", readHelloFrame)
add("tick", "tick", "both", readTickFrame)
for (const [n, r] of Object.entries(terminalFrames)) add(n, n, TERMINAL_FROM_APP.includes(n) ? "app" : "server", r)
for (const [n, spec] of requestList) {
  add(`${n}.request`, n, "app", spec.request)
  add(`${n}.answer`, n, "server", answerReader(n, spec.result))
}
for (const [n, r] of Object.entries(cliRecords)) add(n, n, "command", r)
for (const [n, r] of Object.entries(speechFrames)) add(n, n, SPEECH_FROM_APP.includes(n) ? "app_speech" : "server_speech", r)

/** What a sample name (with or without `~variant`, with or without `.json`) is. */
export function messageInfo(sampleName: string): MessageInfo | undefined {
  const base = sampleName.replace(/\.json$/, "").replace(/~.*$/, "")
  return infos.get(base)
}

/** Every message name (as samples are named, without variants). */
export function messageNames(): string[] {
  return [...infos.keys()]
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading anything by name, tolerantly or strictly. For tests and fakes (a fake app reads what a server sent); the
// server's own reading of apps is `readAppFrame` and friends.

export interface ReadNotes {
  /** Fields the reader doesn't know: ignored. */
  extras: string[]
  /** Words not in an open set: kept as they came. */
  unknownWords: string[]
  /** Variants not known: read as `Unrecognised`. */
  unknownKinds: string[]
  /** `request` mode: optional fields left out because their word isn't known. */
  ignored: string[]
  /** Items left out of a list whose items stand for themselves, because they couldn't be read (PROTOCOL.md §1.6). */
  dropped: string[]
}

export type ReadByName =
  | { ok: true; value: unknown; notes: ReadNotes }
  | { ok: false; path: string; problem: ReadProblem | "not_json" | "unknown_message" }

/**
 * Reads a message of the given name (`snapshot`, `session.stop.answer`, …) from JSON text or an already parsed value.
 * `tolerant` is how an app reads (PROTOCOL.md §1.6); `request` is how the server reads an app; `write` is the
 * check the server's writer makes. Never throws.
 */
export function readByName(name: string, input: string | Uint8Array | { parsed: unknown }, mode: ReadMode = "tolerant"): ReadByName {
  const info = messageInfo(name)
  if (!info) return { ok: false, path: "$", problem: "unknown_message" }
  let value: unknown
  if (typeof input === "object" && !(input instanceof Uint8Array)) value = input.parsed
  else {
    const parsed = parseUntrusted(input, { maxBytes: SERVER_FRAME_MAX_BYTES })
    if (!parsed.ok) return { ok: false, path: "$", problem: "not_json" }
    if (parsed.problems.length > 0) return { ok: false, path: parsed.problems[0].path, problem: "wrong_type" }
    value = parsed.value
  }
  const ctx = newContext(mode)
  try {
    const out = info.reader(value, "$", ctx)
    return { ok: true, value: out, notes: { extras: ctx.extras, unknownWords: ctx.unknownWords, unknownKinds: ctx.unknownKinds, ignored: ctx.ignored, dropped: ctx.dropped } }
  } catch (e) {
    if (e instanceof ReadError) return { ok: false, path: e.path, problem: e.problem }
    return { ok: false, path: "$", problem: "wrong_type" }
  }
}
