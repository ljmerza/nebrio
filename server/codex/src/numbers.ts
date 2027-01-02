/**
 * Every value this part sets, once, with why it is so. Sentences that name one are made from it.
 */
/** One second, also for the sentences that name some. */
export const SECOND = 1_000
const MINUTE = 60 * SECOND
const KIB = 1024
const MIB = 1024 * KIB

// ---- asks

/** Joined again, Codex sends the open asks anew at once; one that hasn't come by now was settled elsewhere. Long enough for a busy computer. */
export const RESEND_GRACE_MS = 5 * SECOND
/** A form with more fields than this is no question for a phone; it is left for the computer. */
export const FORM_FIELDS_MAX = 20

// ---- waiting for Codex
//
// Codex's documentation names no time limit for any request (recorded), so each wait is this part's own. Two things bound them: the
// app, which waits 10 s for an answer and 40 s for a start, and what the work itself takes on a slow computer. Past a wait the person is told that it
// isn't known, never that it failed.

/** A command that only prints: the program is read from a cold disk, some 100 MB at 10 MB a second. */
export const COMMAND_MS = 12 * SECOND
/** The shared server, until it runs: what the app waits for a start, and a little, so that the next press finds it. */
export const SHARED_START_MS = 45 * SECOND
/** How often it is asked whether it is up: a person waits for it, and each look starts a program. */
export const SHARED_LOOK_MS = 1 * SECOND
/** The system itself connects two programs on one computer, at once; past this the other one has stopped taking anybody, and a new try is due. */
export const CONNECT_MS = 3 * SECOND
/** The first words with a server just started: it reads its settings, its state and its list of threads first. The app waits 40 s for a start; what is
 *  left of that when `COMMAND_MS` and `CONNECT_MS` have gone before. */
export const HANDSHAKE_MS = 25 * SECOND
/** A look, or one thing changed: twice the app's wait, so that a late answer still puts the card right. */
export const SMALL_REQUEST_MS = 20 * SECOND
/** The list of a session's MCP servers comes in pages: more than anybody has, and an end if Codex never names a last one. */
export const TOOL_SERVER_PAGES = 20
/** A conversation read, or a turn begun: a year's conversation of 300 MB, read at 5 MB a second, and answered. */
export const REQUEST_MS = 75 * SECOND
/** A conversation started, picked up or copied: the same, with every MCP server connected on the way. */
export const START_MS = 2 * MINUTE
/** Letting go of a thread: nothing rests on its answer. */
export const LET_GO_MS = 10 * SECOND
/** Whose sign-in a running server has: asked before new work, within the 10 s of the app. */
export const WHOSE_MS = 8 * SECOND
/** After a stop, until Codex says that the turn ended: longer than its own clean-up after a command, and then it is said that it isn't known. */
export const STOP_MS = 10 * SECOND
/** A lost connection is made anew after this, then each time after twice as long, up to the last: a restart takes a second, an update longer. */
export const RETRY_FIRST_MS = 500
export const RETRY_LAST_MS = 10 * SECOND
/** A connection of ours that doesn't close by itself is cut, and a server of ours that doesn't end is ended. */
export const CLOSE_MS = 1 * SECOND
export const END_MS = 2 * SECOND

// ---- what is read of Codex, at most

/**
 * The largest frame. A whole history comes in one, and no limit of Codex's is recorded, so the memory of the smallest computer
 * this server is meant for decides: of 1 GB, a quarter may go to one answer. A frame is held as bytes, as text and as what it means, some five times
 * its size in all. A larger one ends the connection, which is then made anew.
 */
export const FRAME_MAX = 48 * MIB
/** What a short command prints. The longest known answer is a page. */
export const OUTPUT_MAX = 4 * MIB
/** The first characters of what a program prints, in which its version stands. */
export const VERSION_TEXT_MAX = 4 * KIB
/** How many last turns are asked for: the one that runs and those that ended while nobody listened. */
export const TURNS_ASKED = 5
/** Of a session: ended turns, so that none comes back to life; and items, in which an ask finds what it is about. */
export const TURNS_REMEMBERED = 64
export const ITEMS_REMEMBERED = 256
/** Calls, helpers and turns that have ended, so that a late word brings none back: more than any session has at once. */
export const CALLS_REMEMBERED = 1_000
/** A method's name in the owner's log: longer than any of Codex's, and too short to carry words. */
export const METHOD_MAX = 64
/** What a step is, before the sessions' piece cuts it to its line: enough for the longest path. */
export const STEP_MAX = 400

// ---- sessions

/** Somebody else's thread is let go after so long a quiet; it is joined again at its next change. Longer than a pause at the computer. */
export const QUIET_MS = 30 * MINUTE
/** How often that is looked at, and whether helpers still run whose end nobody told; and where the quiet is set shorter, this many times within it, but not without a pause. */
export const QUIET_LOOK_MS = 1 * MINUTE
export const QUIET_LOOKS = 4
export const QUIET_LOOK_LEAST_MS = 50
/** A socket's name can't be longer than this on every system: macOS has room for 104 bytes with the one that ends it (`sun_path`), Linux for 108. */
export const SOCKET_NAME_MAX = 103
/** With a longer one the shared server is still asked for, but waited for only this long. */
export const LONG_NAME_WAIT_MS = 5 * SECOND
/** A word before the end that may never have reached Codex holds back a second one this long while its turn runs on. */
export const WORD_PATIENCE_MS = 1 * MINUTE
/** And is sent so often at most: once, once for a slip, once to be sure. */
export const WORD_SENDS_MAX = 3
/**
 * Whether Codex's calls to MCP servers are told to the sessions' piece. Off until it was seen on a real Codex how it tells their beginning and end:
 * till then a session of Codex's shows no number, and nothing is said of it.
 */
export const TELLS_TOOL_CALLS = false

// ---- the isolated sessions' sign-in

/** Codex is asked in there whose sign-in it is: its container starts for it. */
export const BOX_ANSWER_MS = 10 * SECOND
/** Signing out speaks to the maker over the network. */
export const BOX_SIGN_OUT_MS = 30 * SECOND
/** The person has a quarter of an hour (P §9); what is left of the container goes a minute later. */
export const BOX_SIGN_IN_MS = 16 * MINUTE

// ---- signing in to an MCP server

/** The whole attempt (P §9): finding the page's password, a second factor, a page that wants to be read. */
export const TOOL_SIGN_IN_MS = 15 * MINUTE
/** Its end is shown this long (P §9). */
export const TOOL_SIGN_IN_SHOWN_MS = 1 * MINUTE
/** Until the agent has printed the page: it asks the MCP server for it first. */
export const TOOL_PAGE_MS = 1 * MINUTE
/** From the address given back to the agent's end: one exchange with the MCP server. */
export const TOOL_CHECK_MS = 1 * MINUTE
/** The contract's longest address of a page; and a terminal passes on no more than 4095 bytes of one typed line. */
export const ADDRESS_MAX = 4_000
/** The contract's longest `catchPrefix`. */
export const CATCH_PREFIX_MAX = 200
/** What is kept of the command's words while the page is looked for: sixteen of the longest addresses. */
export const HEARD_MAX = 64 * KIB
/** The terminal nobody sees: wide enough that few addresses are folded. */
export const HIDDEN_SIZE = { cols: 200, rows: 50 } as const
/** Its program is ended a little after the attempt, should nobody have done it. */
export const HIDDEN_LIFE_MS = TOOL_SIGN_IN_MS + 1 * MINUTE

/** The key of that terminal: nobody finds 256 bits by trying. */
export const HIDDEN_KEY_BYTES = 32

// ---- the agents' settings files

/** Far more than any settings file; a larger one isn't read. */
export const SETTINGS_MAX = 4 * MIB
/** `.claude.json` is written anew by every command of the agent's. So often a write to it is begun again when that came between. */
export const BUSY_FILE_TRIES = 5
/** An agent's own command that changes its setup: installing a plugin fetches it first. */
export const SETUP_COMMAND_MS = 2 * MINUTE
/** The longest name of an MCP server, plugin, marketplace or skill (the contract's). */
export const NAME_MAX = 200
/** The longest name of a setting, with its dots: more than any of either agent's, with a folder's path in it. */
export const KEY_MAX = 300
/** Deeper than any setting of either agent; a value nested further would only be there to do harm. */
export const DEPTH_MAX = 40
/** The longest name of a plan: twice any of the maker's. What is longer is no name and isn't shown. */
export const PLAN_MAX = 40
/** The longest mail address there can be (RFC 5321). Longer: it isn't one, and nothing of it is shown. */
export const ADDRESS_MAIL_MAX = 254
