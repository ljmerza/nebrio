/**
 * What the core needs from outside, all in one place: the way in's side of a connection, the clock, the disk for remembered answers and
 * the owner's log. Whoever joins the server hands them in; the tests hand in fakes.
 */
import type { ServerNotice } from "../../../contract/ts/connection.ts"
import type { DispatchProblem, NewSecretId, RememberedEntry, RememberedStore, Timer, Clock as PlainClock } from "../../codec/src/index.ts"

export type { NewSecretId, RememberedEntry, Timer }

// ---- from the way in ---------------------------------------------------------------------------------------------------

/** One let-in `/v1/live` connection, as the way in hands it over: certificate and credential already judged. */
export interface LiveSocket {
  readonly connectionId: string
  readonly deviceId: string
  /** Sends one text frame. Never throws; does nothing once closed. */
  send(text: string): void
  /** Bytes given to `send` and not yet taken by the network. */
  unsentBytes(): number
  /** Closes with a code of PROTOCOL.md §3.6. Later calls do nothing. */
  close(code: number): void
}

/** What the core gives back for it. The way in calls these in order, never two at once, and never after `closed`. */
export interface LiveEnd {
  /** One whole message, as it came: text as a string, a binary frame as bytes. */
  frame(data: string | Uint8Array): void
  /** The connection is gone, whoever closed it. Called exactly once. */
  closed(code: number): void
}

/** The core's one entry for the way in. */
export type OpenLive = (socket: LiveSocket) => LiveEnd

// ---- time --------------------------------------------------------------------------------------------------------------

export interface Clock extends PlainClock {
  /**
   * The computer's time zone, an IANA name ("Europe/London"), or undefined when it can't be told. A clock without it
   * leaves `ServerFacts.timeZone` as it was put.
   */
  timeZone?(): string | undefined
}

/** The computer's clock. */
export const systemClock: Clock = {
  now: () => Date.now(),
  timeZone: () => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      return undefined
    }
  },
}

/** Whether `zone` is a time zone name this Node knows, so that times can be kept in it. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length === 0 || zone.length > 64 || !/^[A-Za-z0-9_+\-]+(\/[A-Za-z0-9_+\-]+)*$/.test(zone)) return false
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** How long ago `at` was. When the clock was set back since then nobody can tell: long enough for whatever waits, so that nothing waits for the old time to come round again. */
export const timeSince = (clock: PlainClock, at: number): number => (clock.now() < at ? Number.POSITIVE_INFINITY : clock.now() - at)

/** The computer's timer. It doesn't keep the program running. */
export const systemTimer: Timer = {
  after(ms, fn) {
    const t = setTimeout(fn, ms)
    t.unref?.()
    return () => clearTimeout(t)
  },
}

// ---- from the storage --------------------------------------------------------------------------------------------------

/** Remembered answers on disk (STORAGE.md §2.5). `answersOnDisk` (remembered.ts) makes one of the storage's `remembered`. */
export interface AnswerMemory extends RememberedStore {
  /** What was there when the server began. */
  known(): readonly RememberedEntry[]
}

/**
 * What the server found in its own files and every device is told once (STORAGE.md §1), the oldest first: the storage's `notices`. Asked at each telling, so what
 * holds no more isn't told to whoever hasn't heard it.
 */
export type Notices = () => readonly ServerNotice[]

// ---- the owner's log ---------------------------------------------------------------------------------------------------

/** Why a connection ended: the code says it to the app, this to the log. */
export type CloseWhy =
  | "versions"
  | "no_hello"
  /** The first frame was another. */
  | "not_hello"
  | "silent"
  | "too_far_behind"
  | "too_large"
  | "broke"
  | "stopping"
  /** Closed from outside: the way in, a removal, the network. */
  | "by_way_in"

/** What went wrong. Names of the contract, numbers and places of fields; never a value, an error's words or a path (SAFETY.md CS-55, CS-58). */
export type LiveProblem =
  | { kind: "frame_dropped"; why: string; beforeHello: boolean }
  | { kind: "handler_threw"; type: string; errorName: string }
  | { kind: "handler_no_answer"; type: string; afterMs: number }
  | { kind: "handler_late"; type: string }
  | { kind: "handler_bad_reply"; type: string; path: string; reason: string }
  | { kind: "handler_cause_not_listed"; type: string; cause: string }
  /** An answer isn't on disk: it was sent all the same and is known until the server stops. */
  | { kind: "remember_failed"; type: string; why: string }
  /** A removed device's remembered answers are still on disk. */
  | { kind: "forget_failed"; why: string }
  /** The same requestId came again with other fields: refused `invalid`. */
  | { kind: "request_id_reused"; type: string }
  /** A request kept the next one about its session waiting longer than allowed; that one went ahead. */
  | { kind: "order_held_too_long"; type: string; afterMs: number }
  | { kind: "answer_unwritable"; type: string; path: string; reason: string }
  | { kind: "snapshot_unwritable"; path: string; reason: string }
  /** A notice of the server's files the contract wouldn't carry: no device is told it. */
  | { kind: "notice_unwritable"; path: string; reason: string }
  | { kind: "core_broke"; where: string; errorName: string }
  | { kind: "connection_closed"; code: number; why: CloseWhy; seq: number }
  /** The clock's time zone isn't an IANA name: not sent. */
  | { kind: "time_zone_unknown" }
  /** A handler did what always needs the person's yes without there being one: a mistake of the piece that serves `type`. */
  | { kind: "done_without_yes"; type: string }
  /** A handler asked for a yes this request can't ask for: a mistake of that piece; `server_broke` was answered. */
  | { kind: "yes_not_its_own"; type: string }
  /** A handler asked for its yeses in parts: a mistake of that piece (the person would be asked for ever); `server_broke` was answered. */
  | { kind: "yes_asked_in_parts"; type: string }
  /** A removed device had begun a sign-in, and `type`, which was to end it, didn't say that it is over: it may still run. */
  | { kind: "sign_in_not_ended"; type: string }

export type Report = (problem: LiveProblem) => void

/** An error's class name, never its words. */
export function errorName(e: unknown): string {
  if (e instanceof Error) return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.name) ? e.name : "Error"
  return typeof e
}

/** The storage's word for why it couldn't, else a fixed one. */
export function storageWhy(e: unknown): string {
  const why = (e as { why?: unknown } | null)?.why
  return typeof why === "string" && /^[a-z_]{1,20}$/.test(why) ? why : "unknown"
}

/** A word of ours stays; anything else is only counted. */
export const plainWord = (s: string): string => (/^[a-z][a-z0-9_.]{0,63}$/.test(s) ? s : `len=${s.length}`)

/** Fields under which the names are somebody's own: a session's id, an MCP server's variables and headers. */
const NAMED_BY_OTHERS: readonly string[] = [".activity", ".definition"]

/** Where in a message a mistake is, in the contract's own names: a dictionary's keys and an unknown field's name are somebody's words. */
export function plainPlace(at: { path: string; reason: string }): string {
  let parts = at.path.split(/(?=[.[])/)
  const others = parts.findIndex((p) => NAMED_BY_OTHERS.includes(p))
  if (others >= 0) parts = parts.slice(0, others + 1)
  else if (at.reason === "a field the contract doesn't have") parts.pop()
  const plain = parts.every((p) => p === "$" || /^\.[a-z][A-Za-z]{0,30}$/.test(p) || /^\[(?:\d{1,6}|\?)\]$/.test(p))
  return plain ? parts.join("") : `$…(len=${at.path.length})`
}

/** The dispatcher's problems in the log's words. */
export function fromDispatch(p: DispatchProblem): LiveProblem {
  switch (p.kind) {
    case "threw": return { kind: "handler_threw", type: p.type, errorName: errorName(p.error) }
    case "no_answer": return { kind: "handler_no_answer", type: p.type, afterMs: p.afterMs }
    case "late_answer": return { kind: "handler_late", type: p.type }
    case "bad_reply": return { kind: "handler_bad_reply", type: p.type, path: plainPlace(p), reason: p.reason }
    case "cause_not_listed": return { kind: "handler_cause_not_listed", type: p.type, cause: plainWord(p.cause) }
  }
}
