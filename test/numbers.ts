/**
 * The contract's numbers that the tools stand by, each with where it comes from. None is written anywhere else.
 */
const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 24 * 60 * MINUTE
const KIB = 1024
const MIB = 1024 * KIB

/** The one protocol version there is (PROTOCOL §2.2). */
export const PROTOCOL = 1
/** A code pairs for this long: time to find the phone and install the app (PROTOCOL §2.2). */
export const CODE_LIFE_MS = 12 * MINUTE
/** A code that ran out is still told from a wrong one this long (PROTOCOL §2.2). */
export const SPENT_CODES_KEPT_MS = 180 * MINUTE
/** So many wrong codes a source may send while one code is on display; whatever it sends then is `too_many_codes`, until that code lapses or another is shown (PROTOCOL §2.2). */
export const WRONG_CODES = 8
/** A device's certificate, and from when before its end the app renews it (PROTOCOL §2.2, `http.certificate.answer`). */
export const DEVICE_CERTIFICATE_DAYS = 180
export const DEVICE_CERTIFICATE_RENEW_DAYS = 60
/** The server's own certificate (PROTOCOL §1.1). */
export const SERVER_CERTIFICATE_YEARS = 15
export const CERTIFICATES_PER_HOUR = 6
export const HOUR_MS = 60 * MINUTE
export const DAY_MS = DAY

/** The first frame must come within this (PROTOCOL §3.1). */
export const HELLO_WITHIN_MS = 12 * SECOND
/** Whoever has said nothing for so long says a tick; whoever has heard nothing for the longer time ends it (PROTOCOL §3.1). */
export const TICK_AFTER_MS = 40 * SECOND
export const SILENT_AFTER_MS = 90 * SECOND
/** The app hears something within this of any tick it sends: a tick at once after a silence as long, else whatever goes out anyway, or a tick then (PROTOCOL §3.1). */
export const TICK_HEARD_WITHIN_MS = 1 * SECOND
/** Live connections of one device at once (PROTOCOL §3.1). Those of all devices together have no limit. */
export const LIVE_PER_DEVICE = 4
/** Connections of any kind that haven't yet proved to be a device's: from one source, and in all. The devices' own aren't among them (PROTOCOL §3.1). */
export const UNPROVED_PER_SOURCE = 8
export const UNPROVED_ALL = 32
/** So many of what the server found in its files come in one `server_changed`; the rest right behind it (PROTOCOL §3.3). */
export const NOTICES_PER_EVENT = 10
/** The largest frame an app may send and the largest a server sends (PROTOCOL §1.7). */
export const APP_FRAME_BYTES = 1 * MIB
export const SERVER_FRAME_BYTES = 4 * MIB
/** A yes, a pass, a ticket (PROTOCOL §4.4, §2.4, `speech.pass`). */
export const CONFIRMATION_LIFE_MS = 5 * MINUTE
export const PASS_LIFE_MS = 30 * SECOND
/** A request sent again within this gets the first answer (PROTOCOL §4.2). */
export const ANSWERS_KEPT_MS = 8 * DAY
/** Of what only looks, so much is remembered for a device, in memory (PROTOCOL §4.2: the largest single answer there is). */
export const LOOKS_KEPT_BYTES = 4 * MIB
/** An app waits so long for an answer before it says "not known" (PROTOCOL §4.3); the requests that take longer are named there. */
export const ANSWER_WITHIN_MS = 10 * SECOND

/** The size a terminal starts with: what a 13-inch laptop's window holds beside the list and under the bars (`terminal.screen`). */
export const TERMINAL_START = { cols: 120, rows: 40 } as const

/** Close codes (PROTOCOL §3.6). */
export const CLOSE = {
  restarting: 4110,
  behind: 4120,
  silent: 4130,
  replaced: 4210,
  certificateNeeded: 4220,
  connectionsAtMost: 4230,
  wayInOff: 4310,
  versions: 4320,
  removed: 4330,
  broke: 1011,
  overAFrame: 1009,
  normal: 1000,
} as const

/** The status each cause has over HTTP (PROTOCOL, `http.refusal`). Causes that only answers know aren't in it. */
export const STATUS: Readonly<Record<string, number>> = {
  invalid: 400,
  device_unknown: 401,
  certificate_needed: 401,
  code_wrong: 403,
  forbidden: 403,
  file_refused: 403,
  gone: 404,
  moved: 409,
  no_code_showing: 409,
  not_controllable: 409,
  stale: 409,
  busy: 409,
  code_spent: 410,
  too_large: 413,
  version_mismatch: 426,
  wait_first: 429,
  too_many_codes: 429,
  machine_cannot: 501,
  server_too_old: 501,
  server_broke: 500,
}

/** What the server queues for a live connection before it gives it up (PROTOCOL §3.2). */
export const LIVE_BACKLOG_BYTES = 6 * MIB
/** One attachment, an app's log, a download (PROTOCOL §1.7). */
export const UPLOAD_BYTES = 25 * MIB
export const APP_LOG_BYTES = 5 * MIB
export const DOWNLOAD_BYTES = 2 * 1024 * MIB
export const APP_LOGS_PER_HOUR = 6
/** A JSON body over HTTP is a pairing: a code and a few names. */
export const HTTP_BODY_BYTES = 16 * KIB

/** `nebrio work` (P §11.18): how many pieces of work a session can have running, and begin in an hour; how long their texts get; how often a word about one counts. */
export const WORK_RUNNING = 50
export const WORK_BEGUN_PER_HOUR = 200
export const WORK_NAME_CHARS = 80
export const WORK_WORDS_CHARS = 200
export const WORK_SAID_EVERY_MS = 1 * SECOND
