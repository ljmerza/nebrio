/**
 * The values of the isolated sessions, each once, by name and with why it is what it is.
 * Sentences take their numbers from here. What only one file knows how to reckon stands in that file.
 */
import type { SealedFinish } from "../../codec/src/index.ts"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

// ---- How many, and for how long

/** What a command's sessions may be limited to besides "no limit". One takes about a gigabyte of memory: 5 fit 16 GB, 10 fit 32 GB. */
export const PLACES_CHOICES = [1, 3, 5, 10] as const
/** Waiting for a place: with one place and half an hour each, 20 are ten hours, one night. */
export const LINE_MAX = 20
/** One that couldn't start is listed this long: whoever asked in the evening sees it the next day. */
export const COULD_NOT_START_KEPT_MS = DAY
/** A task a person describes in a few lines. */
export const MINUTES_DEFAULT = 30
export const MINUTES_MIN = 1
/** Half a working day. */
export const MINUTES_MAX = 240
/** `sealed.disk` and the sizes, in whole GB (contract/ts/room.ts). */
export const ROOM_GB_MOST = 1000
/** Two long commands of the agent's: enough to commit and to say what is unfinished. */
export const WORD_BEFORE_END_MINUTES = 10
export const WORD_BEFORE_END_MS = WORD_BEFORE_END_MINUTES * MINUTE
/** More time: an errand at once; four of them make an hour. All together never beyond `MINUTES_MAX` more. */
export const MORE_TIME_MINUTES = 15
export const MORE_TIME_MOST_MINUTES = 240
/**
 * As long as Claude Code can be told to wait for the hook of a question, and as long as the way to it is held. A question waits for its person without
 * end; but a timer of Node's holds 2^31 milliseconds, 24.8 days, and one beyond that goes off at once. After it the question still stands in the
 * session's terminal, and is answered by pressing there.
 */
export const HOOK_HELD_DAYS = 24
export const HOOK_HELD_MS = HOOK_HELD_DAYS * DAY
/** After its last word it stays this long: 5 minutes to notice, 2 to 5 to write. */
export const FINISH_MINUTES = 10
/** As it is where nobody chose. */
export const FINISH_AS_EVER: SealedFinish = { kind: "after", minutes: FINISH_MINUTES }
export const FINISH_MINUTES_MIN = 1
export const FINISH_MINUTES_MAX = 60
/** A task: eight pages. */
export const TASK_CHARS_MAX = 20_000
/** An answer typed at the computer: a page. */
export const ANSWER_CHARS_MAX = 4_000

// ---- What it is given

/** The yes names each: eight lines, four of them with their consequence. */
export const READ_FOLDERS_MAX = 8
export const WRITE_FOLDERS_MAX = 4
/** A page of 50 rows is the longest a yes can name; a list for each kind of project. */
export const PRESETS_MAX = 50
export const LISTS_MAX = 30
export const LISTS_IN_START_MAX = 10
export const PLACES_IN_START_MAX = 50
/** The most names one session can come to: its ten lists read to their end would be a thousand; nobody oversees more than half of that. */
export const PLACES_REACHED_MAX = 500
/** A list's or preset's name: one line of a card. */
export const NAME_CHARS_MAX = 36

/** The first Docker that takes every wall these containers need. */
export const DOCKER_OLDEST = 24
/** The first that mounts one file of a volume alone. */
export const BOX_DOCKER_OLDEST = 26

// ---- The network, looked at

/** Docker needs 2 to 5 s for each of two containers on a small computer. */
export const CHECK_MS = 20 * SECOND
/** The slow way's number; Docker tells of changes at once anyway. */
export const NETWORK_LOOK_MS = 10 * SECOND
/** TS-129: ended within 10 seconds of the end of whoever asked for it: found after three at most, and Docker needs some to stop it. */
export const ASKER_LOOK_MS = 3 * SECOND
/** The state of the container program and of the images is asked again at most this often. */
export const STATUS_ASK_MS = 10 * SECOND
/** An image's progress shows seconds. */
export const IMAGE_PROGRESS_MS = SECOND
/** What it reached and what it tried: five screens and two. */
export const REACHED_KEPT = 50
export const TRIED_KEPT = 20
/** Told at most this often: the phone isn't woken for each request. */
export const REACHED_TOLD_MS = MINUTE
/** Asking for things sends kilobytes; 10 MB are a project's sources. */
export const UNUSUAL_SENT_BYTES = 10e6
export const UNUSUAL_REFUSED = 10
/** The home's own address is asked of the one service for it; it answers in well under a second, or not at all. */
export const HOME_ADDRESS_MS = 10 * SECOND
/** Homes get another address when the line drops, mostly at night. */
export const HOME_ADDRESS_AGAIN_MS = 10 * MINUTE

// ---- The door

/** The maker's own limit for a request. */
export const REQUEST_BYTES_MAX = 32 * MB
/** Far above what a program sends before a request's body. */
export const HEAD_BYTES_MAX = 64 * KB
/** The largest TLS record, and long enough for a busy computer's first word. */
export const TLS_FIRST_BYTES = 16 * KB
export const TLS_FIRST_MS = 5 * SECOND
/** The maker's sign-in address: a renewal sends about 2 kB, once in some hours. */
export const SIGN_IN_OUT_BYTES = 64 * KB
export const SIGN_IN_CONNECTIONS_HOUR = 20
/** One session at a time is at it: silence ends its turn, a moment after the last byte for the program to write its file, and never longer than this. */
export const SIGN_IN_SILENCE_MS = 15 * SECOND
export const SIGN_IN_AFTER_MS = 3 * SECOND
export const SIGN_IN_TURN_MS = 2 * MINUTE

// ---- The end

/** 10,000 entries a second from a disk. */
export const LOOK_ENTRIES_MAX = 100_000
export const LOOK_MS = 10 * SECOND

// ---- Copies, packages, pictures

/** A week, and what is written of the end with it. */
export const PATCH_BYTES_MAX = 200 * MB
export const PATCH_KEPT_DAYS = 7
/** Fetched folders in an ended copy: a day later nobody goes back into it unasked, and they come from their lock file again. */
export const TOOL_FOLDERS_KEPT_MS = DAY
/** Some hundred projects' packages; twice the largest lock file one meets. */
export const PACKAGES_BYTES_MAX = 10 * GB

/** Old copies are looked at once a day, unpacked packages a day after an end: a minute more or less isn't noticed, and a pass over a hundred copies takes a second. */
export const CHORES_MS = 60 * SECOND

// ---- Helpers that become isolated sessions

/** How long the gate waits for the list of a session's helper types: it lagged by less than a second; well under the gate's own 10 s. */
export const HELPER_TYPES_MS = 3 * SECOND
/** 50 bits: at a thousand tries a second one guess in the 15 minutes hits by one in a thousand million; two groups of five are copied without fault. */
export const TICKET_LETTERS = 10
/** 32 kinds, none that looks like another: no `0`, `1`, `l`, `o`. The record lets no other through in the command it names. */
export const TICKET_KINDS = "abcdefghijkmnpqrstuvwxyz23456789"
/** `run` and `watch` return by themselves: the agent program puts a command into the background after 180 s, less half a minute for a slow line. */
export const FOLLOW_ROUND_MS = 150 * SECOND
/** Nobody follows it: the person sees it on the card and can keep it. Between two rounds usually lie seconds. */
export const UNFOLLOWED_MS = 5 * MINUTE
/** A question from inside keeps the go-between this long: an errand, six rounds. */
export const QUESTION_KEEPS_MS = 15 * MINUTE
/** The session's words in the record, their marks with them: about 700 words; the whole by `nebrio isolated report`, as long as a message may be. */
export const RECORD_WORDS_CHARS = 4_000
export const REPORT_CHARS_MAX = 100_000
/** Why it must work outside: two lines of a dialog. */
export const OUTSIDE_REASON_CHARS = 200

// ---- Counted the same everywhere
export const MINUTE_MS = MINUTE
export const HOUR_MS = HOUR
export const DAY_MS = DAY
/** The longest path Linux takes. */
export const PATH_CHARS = 4096
/** A name on a card or in a list: two lines of a card. */
export const NAME_CHARS = 72
/** A sentence with a folder and a reason in it. */
export const SAYS_CHARS = 500

/**
 * The ports a session's containers use among themselves, on a loopback of their own. The first six are for the hooks, the maker, a proxy, what the
 * kernel turns round, the browser, and the word that all is ready (`image/porch.py`); from 63280 on each place that is only fetched from has one
 * (`door/registries.ts`). It is the product's own row (6327 and on) with one more digit. That lies above what Linux hands to connections by itself (32768 to
 * 60999), so none is taken when it is wanted, and where nobody registers a service, so whatever the agent starts in there keeps its usual port.
 */
export const INNER_PORTS = { first: 63270, last: 63299 } as const
