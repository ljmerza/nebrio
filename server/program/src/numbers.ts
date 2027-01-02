/** The numbers of this program, each with its reason. */

import { NEXT_CERTIFICATE_YEARS_BEFORE } from "../../storage/src/limits.ts"

const SECOND = 1_000
const MINUTE = 60 * SECOND

/** A task's minutes (PROTOCOL §10.7): at most four hours, half an hour when nothing is said. */
export const TASK_MINUTES = { least: 1, most: 240, usual: 30 } as const
/** What `sealed more` adds when no number is said: an errand. */
export const MORE_MINUTES = 15
/** An isolated session that is done ends after this many minutes, or never. */
export const FINISH_MINUTES = { least: 1, most: 60 } as const
/** A task in words, and the folders it may read. */
export const TASK_CHARS = 20_000
export const READ_FOLDERS = 8
/** `isolated run` and `watch` return by themselves: 180 s, where the agent's program puts a command into the background, less half a minute. */
export const WATCH_MS = 150 * SECOND
/** How often a command that waits for others looks whether whoever started it is still there: well within the 10 s after which nobody counts as waiting. */
export const PARENT_LOOK_MS = SECOND
/** Of what a session in place of a helper last did: three lines a small model still hands on whole. */
export const WATCH_LINES = 3
export const WATCH_LINE_CHARS = 200
/** The whole record, uncut. */
export const REPORT_CHARS = 100_000
/** Whoever waits for `nebrio work` is a build script: it never stands still longer than this for Nebrio. */
export const WORK_WAIT_MS = 2 * SECOND
/** A name is one line of a list; what a script says of it stands under it (PROTOCOL §11.18). */
export const WORK_NAME_CHARS = 72
export const WORK_WORDS_CHARS = 200
/** A script that says each file it builds would else send every device a summary for each. */
export const WORK_SAY_EVERY_MS = SECOND
/** A start copies a repository and makes sure that the network is shut before it answers: minutes for a large one. */
export const SEALED_START_MS = 10 * MINUTE
/** A server that restarts for an update is back within this; what is followed runs on meanwhile. */
export const BACK_MS = 30 * SECOND
/** From this version on Claude Code asks a gate that refuses when it isn't answered. */
export const GATE_FROM_VERSION = "2.1.295"

/** The slow way's number: whoever takes longer has been given up at the other end too. */
export const SLOW_MS = 10 * SECOND
/** The owner's own socket is on this computer: a server that lives answers at once, one that is starting within this. */
export const OWNER_ANSWER_MS = 5 * SECOND
/** Any other command: the longest thing behind one (a look for the newest release, a sign-in's page) gets 30 s, and the one before may still be at it. */
export const COMMAND_ANSWER_MS = 2 * 30 * SECOND
/** `nebrio accounts`: signing in and out have up to three such things one after another. */
export const KEY_CHARS = 4_096 // The longest key the server takes (`accounts/src/limits.ts`).
export const ACCOUNTS_ANSWER_MS = 3 * 30 * SECOND
/** How long a program that was asked to end gets before it is made to. */
export const END_MS = 8 * SECOND
/** A question to a program on this computer (Docker, the older program). */
export const ASK_PROGRAM_MS = 5 * SECOND
/** `setup` starts the server and then waits this long for it. At its start the server asks the agents, side by side, who is signed in (up to 10 s) and reads its files. On a small computer both take twice as long, and loading the program a little more. */
export const START_WAIT_MS = 25 * SECOND
/** The first start of a newer program may bring what it keeps up to date: after this the one before is put back (PROTOCOL §10.7). */
export const UPDATE_WAIT_MS = 2 * MINUTE
/** Rows of three ports to choose from (PROTOCOL §11.10): one for each user of a computer. */
export const PORT_ROWS = 10
/** A port somebody else has is tried again this often: nobody waits at a screen for it, and trying costs nothing. */
export const PORT_AGAIN_MS = 30 * SECOND
/** Sentences keep to one unit. */
export const inMinutes = (ms: number): number => Math.round(ms / MINUTE)

/** A server that can't start is tried again this often: seldom enough that its log can be read. */
export const RESTART_AFTER_S = 2

/** 1 GB: a release with its copy beside it and a day of logs. */
export const LOW_DISK_BYTES = 1_000_000_000
/** Certificates are read as not yet valid from about this much. */
export const CLOCK_OFF_MS = 30 * SECOND

/** The unix sockets' paths: 104 bytes on a Mac, 108 on Linux, less a few for a berth's name. */
export const SOCKET_PATH_BYTES = 100

/** Which conversations count for the folder new projects go in (LISTS 12). */
export const RECENT_CONVERSATIONS_MS = 30 * 24 * 60 * MINUTE
/** `nebrio logs` without a word on how much: a few screens. */
export const LOG_LINES = 200

/** Something that is waited for on this computer is looked at again after this: at once to a person, and next to nothing for the processor. */
export const BETWEEN_LOOKS_MS = 200
/** A wrong word is said back only so far that it is known again. */
export const SAID_BACK_CHARS = 60
/** The longest name of a computer, with its port. */
export const HOST_NAME_CHARS = 260
/** What `ServerFacts.name` holds. */
export const SERVER_NAME_CHARS = 200
/** A program's version as it is shown: a number, and perhaps a word. */
export const VERSION_CHARS = 40
/** The two last lines of a program that failed, in a sentence. */
export const ERROR_CHARS = 300
/** A command that is still copied in one piece; a longer one is said for the whole folder instead. */
export const COMMAND_CHARS = 400
/** A notice is a sentence or two; a path in one may be long. */
export const NOTICE_CHARS = 2_000
/** Log lines kept until the log is there: a start writes some dozens. */
export const LOG_WAITING = 500
/** Of what a program on this computer prints, and of the system's files that say what kind of computer it is (a few lines each). */
export const OUTPUT_BYTES = 1024 * 1024
export const MACHINE_FILE_CHARS = 4_096
/** A session's start waits no longer than this for the agent note: it is worth less than the wait. */
export const NOTE_WAIT_MS = SECOND
/** So many days before its end the server's certificate has its successor, whichever of the years has a day more. */
export const SUCCESSOR_DAYS = NEXT_CERTIFICATE_YEARS_BEFORE * 365

/** Exit codes (PROTOCOL §10.7, §11.10). */
export const EXIT = {
  ok: 0,
  failed: 1,
  found: 2,
  incomplete: 3,
  outOfTime: 4,
  stopped: 5,
  usage: 64,
  off: 69,
  noServer: 70,
  notShut: 71,
  busy: 75,
  notYours: 77,
} as const

/** The longest a timer can wait: for lines that come when they come, until the server or the person ends it. */
export const NO_END = 2 ** 31 - 1
