/**
 * The numbers this part holds messages to, each in one place and with what it rests on. Where the contract's
 * readers have a constant, it is that one. The lengths of single fields are in the contract's readers themselves.
 */
export { MAX_ACCOUNTS as ACCOUNTS_MAX } from "../../../contract/ts/agent-accounts.ts"
export { MAX_SEALED_WAITING as SEALED_WAITING_MAX, SEALED_PLACES } from "../../../contract/ts/sealed-work.ts"
export { SPEECH_MAX_CHUNK_BYTES as SPEECH_SOUND_MAX_BYTES } from "../../../contract/ts/speech.ts"
export { PROTOCOL as PROTOCOL_VERSION } from "../../../contract/ts/connection.ts"

const MIB = 1024 * 1024
const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const DAY_MS = 24 * 60 * MINUTE_MS

/** A frame from an app: a message of 100,000 letters is at most 400 kB, and a settings file replaced as text still fits. */
export const APP_FRAME_MAX_BYTES = MIB
/** A frame from the server: a snapshot of many sessions with their asks whole. */
export const SERVER_FRAME_MAX_BYTES = 4 * MIB
/** The JSON body of a request before there is a frame (pairing, certificate): as a frame from an app. */
export const HTTP_BODY_MAX_BYTES = APP_FRAME_MAX_BYTES
/**
 * How deep arrays and objects may nest in what an app sends. The contract's own messages nest about ten deep; a setting's
 * value or an MCP server's definition, passed through to the agent, has the rest.
 */
export const NESTED_MOST = 64
/** So many problems are noted for one frame: one is enough to refuse it, a few help whoever looks for the mistake. */
export const MAX_NOTED_PROBLEMS = 20

/** An account's name: one line of a card (PROTOCOL.md §1.7). */
export const ACCOUNT_NAME_MAX_CHARS = 36
/** Choices a question answered from a notification may have: what a notification has room for as buttons. */
export const NOTIFICATION_CHOICES_MAX = 3

/**
 * How long a handler may take before the request is answered `server_broke`: a little less than the app waits (10 s, 40 s for
 * what starts or asks an agent, 110 s for a push; PROTOCOL.md §4.3), so that it hears an answer before it gives up.
 */
export const HANDLER_DEADLINE_MS = 9 * SECOND_MS
export const SLOW_HANDLER_DEADLINE_MS = 38 * SECOND_MS
/** A push has 60 s and its pull request 30 s; "try again" would be untrue while the branch is on its way (SAFETY.md TS-77). */
export const PUSH_HANDLER_DEADLINE_MS = 100 * SECOND_MS
/** What the app waits 40 s for. */
export const SLOW_REQUESTS: readonly string[] = [
  "accounts.add", "accounts.remove", "accounts.signin", "accounts.use", "activity.report", "allowance.refresh",
  "health.read", "models.list", "provider.check", "provider.save", "runs_on.use", "session.clear", "session.go_back",
  "session.move_to", "session.pick_up", "session.restart", "session.start", "signin.code",
]

/** A request sent again is known for so long: a week without signal, and a day more than the app repeats. */
export const REMEMBERED_MS = 8 * DAY_MS
/**
 * Answers remembered for one device, the oldest going first: over a thousand things done on each of the eight days, more than
 * anybody does by hand, and few enough that a device gone wrong can't fill the memory.
 */
export const REMEMBERED_PER_DEVICE_MAX = 10_000
/** What was only looked at and is remembered for one device: as much as one frame of ours, so the largest answer fits. */
export const REMEMBERED_LOOKS_MAX_CHARS = SERVER_FRAME_MAX_BYTES
/** An offered yes is good for so long: to read the longest text asked about, and to decide. */
export const YES_LIFE_MS = 5 * MINUTE_MS
/** Yeses open for one device: what grows with use but not without end; the newest are kept. */
export const YESES_PER_DEVICE_MAX = 100
