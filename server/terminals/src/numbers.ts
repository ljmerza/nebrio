/**
 * Every number this part keeps to, in one place, each with why it is so. Those the contract
 * doesn't have hold only inside one computer. Sentences that tell a number are made from the constant.
 */
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const KB = 1024
const MB = 1024 * KB

// ---- what a terminal is

/** A 13-inch laptop with the app's window 1280 by 800 units and type of 14 has room for this beside the list of sessions. */
export const SIZE_START = { cols: 120, rows: 40 } as const
/** A phone of 320 by 568 units with its letters at 200 %. Below it an agent's own screen breaks. */
export const SIZE_MIN = { cols: 26, rows: 7 } as const
/** A 4K screen in small type. More only costs memory and traffic. */
export const SIZE_MAX = { cols: 400, rows: 200 } as const
/** Builds and downloads end within a day; after a night and a day without a sound nobody waits for it. */
export const UNWATCHED_DAYS = 1
export const UNWATCHED_MS = UNWATCHED_DAYS * 24 * HOUR
/** About ten phone screens of 50 lines, 40 kB at 80 characters. A berth keeps no more than may be asked for. */
export const EARLIER_LINES = 500
/** After its start: a berth keeps what it compiled for those after it. */
export const COMPILED_AFTER_MS = 1_000
/** Three full screens of 400 by 200 letters, 80 kB each and more with colours. Whoever is further behind is sent the screen as it is now, which is less than what waits. */
export const BACKLOG_BYTES = 256 * KB
/** Caught up again: a quarter of it, so that the next few lines don't put a slow viewer behind once more. */
export const CAUGHT_UP_BYTES = BACKLOG_BYTES / 4
/** It is asked by a hang-up, and puts its files away. */
export const END_GRACE_MS = 10 * SECOND

/** DESIGN §10.31: the characters of a berth's key for `nebrio work`. Each is one of 32, so 160 bits: nobody guesses one. */
export const SESSION_KEY_CHARS = 32

// ---- the shell's line

/** Under a third of a second is felt as at once. */
export const SHELL_ANSWER_MS = 300
/** The server's answer to the shell's half: a word, an id and two paths, each path 4,096 bytes at the most. */
export const SHELL_ANSWER_CHARS = 10_000
/**
 * Node starting and loading an emulator took 155 to 264 ms (`node test/measure-gaps.ts`),
 * and ten times that. Whoever typed the agent's name sees nothing until then, and past it the agent starts as if there were no server. The berth starts no agent later than this after it was asked for, whatever kept it.
 */
export const SHELL_BERTH_MS = 2_600
/** The word of a berth that started the agent in the last moment is still on its way: over ten times the slowest answer of a program measured. */
export const SHELL_LAST_WORD_MS = 200
/** A shell asks at once after it came: over thirty times as long as it waits for the answer. */
export const SHELL_DOOR_IDLE_MS = 10 * SECOND
/** The line about a key that does something else here: read in two seconds, twice that for whoever looked elsewhere. A key takes it away. */
export const NOTICE_MS = 4 * SECOND
/** A size asked for is answered on the same computer in milliseconds; not answered by then, the window is drawn as it is. */
export const SIZE_ANSWER_MS = 1 * SECOND

// ---- sign-ins

/** The maker's page, a password from a drawer and a second factor. */
export const SIGN_IN_LIFE_MINUTES = 15
export const SIGN_IN_LIFE_MS = SIGN_IN_LIFE_MINUTES * MINUTE

// ---- keys, and looks between them. Measured on the made-up agent in the real berth (`node test/measure-gaps.ts`, 2026-12-24, Linux, 8 cores at a load
// of 11 to 12, 100 of each, twice): from a key's going in to the screen that shows it 0 to 15 ms, the middle one 2 to 3; a paste of 1,500 characters 1 to
// 9 ms. What a real agent adds isn't in it, so what is waited for in vain has far more.

/** Between looks while something is waited for: the slowest answer measured; output wakes the wait sooner, so this is only for what changes without any. */
export const LOOK_EVERY_MS = 15
/** Over twice the slowest measured, and each one waits for its effect on the screen anyway. */
export const KEY_GAP_MS = 40
/**
 * Over a hundred times the slowest answer measured, for a real agent that is busy. After
 * it, it is said that it can't be seen.
 */
export const KEY_SHOWS_MS = 2 * SECOND
/**
 * As a key, and as much again for a first paste into a busy program. How
 * long a real one takes wasn't recorded.
 */
export const WORDS_SHOW_MS = 4 * SECOND
/** The box empties once the words went: as long as they may take to come. */
export const BOX_EMPTIES_MS = WORDS_SHOW_MS
/** The agent writes its conversation down after it took the words: as long again, with the disk busy. */
export const CONVERSATION_MS = 5 * SECOND
/** A turn that was stopped first ends the command it runs. */
export const STOP_SHOWS_MS = 5 * SECOND
/** Eight times the slowest answer measured, for a drawing to be whole. */
export const QUIET_MS = 120
/** A screen that never rests (a spinner beside a dialog) is read all the same after this. */
export const READ_AT_LATEST_MS = 400
/** Two looks this far apart must agree before what they saw is believed: a redraw in two halves lies between them. */
export const AGREE_MS = 150
/** How long the screen may take to come to rest before a key. */
export const SETTLE_MS = 2 * SECOND
/** An agent draws its box within this after its start, or what it shows can't be read: a slow disk and servers of tools it waits for. */
export const START_SHOWS_MS = 30 * SECOND
/** Somebody else is typing: the longest one goes on at a time is `LOCK_MS`; whoever comes then waits no longer than a person at the phone does. */
export const TURN_WAIT_MS = 10 * SECOND
/** The berth keeps others' keys back for no longer than this at a time, so that a server that hangs can't lock the person out. */
export const LOCK_MS = 15 * SECOND
/** The longest words typed at once: as long as a message may be (PROTOCOL §9). */
export const WORDS_MAX_CHARS = 100_000
/**
 * From here on a paste on one line is taken for one the box may fold. Folded was seen at 1,586 characters, the limit itself wasn't. A fold
 * is there so that a paste doesn't fill the screen, and what fits one row of the widest window fills none: a quarter of what was seen.
 */
export const FOLDS_FROM_CHARS = SIZE_MAX.cols
/** Seen whole; five were folded, three and four weren't looked at and count as folded. */
export const LINES_SEEN_WHOLE = 2

// ---- the berth's own

/** After its program ended a berth stays, so that a server that is just starting again (1 to 3 s) can learn how it ended. */
export const LINGER_MS = 1 * MINUTE
/** A sign-in's berth stays only until its last words are out. */
export const SIGN_IN_LINGER_MS = 1 * SECOND
/** Whoever connects says who they are at once. */
export const HELLO_MS = 5 * SECOND
/** A sign-in's berth that hasn't ended its program by then is ended itself: it has asked, waited `END_GRACE_MS`, and still nothing. */
export const HUNG_MS = 2 * END_GRACE_MS
/** The server that starts a sign-in is there right after its berth. */
export const KEEPER_MS = 10 * SECOND
/** Earlier lines go to an app in one frame, and none is larger (PROTOCOL §9); to a server in parts, so that none of them blocks its socket. */
export const EARLIER_MAX_BYTES = 4 * MB
export const EARLIER_PART_BYTES = 128 * KB
/** Keys of others kept back while one types: hours of typing, or one large paste. */
export const KEPT_BACK_BYTES = 256 * KB
/** Typed and not taken by the program: with more, whoever types waits, so that it lies with them and not here. A paste of the longest words fits ten times. */
export const UNTAKEN_BYTES = 1 * MB
/** What keeping one write costs beside its bytes. */
export const WRITE_COST_BYTES = 128
/** Two pictures and all earlier lines: whoever leaves more unread has stopped reading and is let go. */
export const UNREAD_BYTES = 16 * MB
/** Typed by a phone and not taken by the berth: as the berth's own, four times over, for one that is only slow. */
export const PHONE_UNTAKEN_BYTES = 4 * MB
/** How often the server is told that somebody at the computer presses keys: a second more or less is nothing to what hangs on it, and a held key repeats thirty times in one. */
export const KEYS_SAID_EVERY_MS = 1 * SECOND
/** How often a stopped program is looked for while somebody types. */
export const STOPPED_LOOK_MS = 1 * SECOND

// ---- the server's watch over the berths

/** The folder tells of a change by itself; this look is for what it missed. */
export const RESCAN_MS = 5 * SECOND
/** A berth on the same computer answers in milliseconds; one that doesn't by then hangs, or the computer is very busy. */
export const BERTH_ANSWERS_MS = 3 * SECOND
/** An ended terminal stays listed, so that a phone that comes back can read how it ended. */
export const ENDED_LISTED_MS = 10 * MINUTE
/** A terminal's changes are told at most ten times a second: more nobody can follow. */
export const TELL_EVERY_MS = 100
/** A socket nobody listens on is taken away only after this: a berth may just be starting behind it. */
export const DEAD_SOCKET_MS = 10 * SECOND
/** So until then it is asked again after this, sooner than a silent one: a berth listens within a second of its start. */
export const NEW_SOCKET_MS = 1 * SECOND
/** A berth that doesn't answer is asked again after this, then after twice as long each time, up to `ASK_AGAIN_MAX_MS`. */
export const ASK_AGAIN_MS = 5 * SECOND
export const ASK_AGAIN_MAX_MS = 5 * MINUTE
/** A berth started here is watched before it is given back, however busy the computer. */
export const WATCH_STARTED_MS = 20 * SECOND
/** From starting a berth to its first answer, at most. */
export const BERTH_STARTS_MS = 8 * SECOND

// ---- small waits

/** Between two tries at something another process on this computer is just making ready: a start takes ten times as long, so nothing is felt of it. */
export const TRY_AGAIN_MS = 50
/** One try to reach a berth that is just starting: it answers in milliseconds or isn't there yet. As long for a socket's last words to be out. */
export const ONE_TRY_MS = 1 * SECOND
/** A little after a moment, so that what was written at it is out, and a clock that is a millisecond early is past it. */
export const JUST_AFTER_MS = 50
/** `stty` and `ps` answer in milliseconds; one that hangs must not hold up a terminal for longer. */
export const OWN_TOOL_MS = 2 * SECOND
/** How often it is looked whether a program took what waits for it: twenty times a second, for a paste that seems to go through at once. */
export const TAKEN_LOOK_MS = 50
/** After so many of those looks, twice a second, something is sent to whoever waits: only then is it seen that they have gone. */
export const THERE_EVERY_LOOKS = 10
/** How often it is looked whether a terminal's day is over: a minute more or less is nothing to a day. */
export const UNWATCHED_LOOK_MS = 1 * MINUTE
/** Changes of a view that doesn't fit its window are drawn together: 40 pictures a second look continuous. */
export const DRAW_JOINED_MS = 25

// ---- what is read of others

/** PROTOCOL §9 and the contract's forms (`ts/sessions.ts`, `ts/common.ts`): the most of each a frame may have. */
export const MAX_OUTPUT = 1_000_000
export const SHORT_TEXT_CHARS = 300
export const MAX_OPTIONS = 30
export const STEPS_IN_A_MENU = 10
export const MAX_STEP_TITLE = 80
/** The longest `what` the contract takes. One that is longer isn't there whole, so nothing in it may be allowed. */
export const WHAT_MAX = 20_000
/** A frame between a berth and whoever is connected: a whole screen of 400 by 200 in colours fits. */
export const MAX_FRAME = 4 * MB
/** A berth's message with more than this isn't one: 25 times the largest screen, more watchers than sockets, the largest number of a process. */
export const SIZE_READ_MAX = 10_000
export const WATCHERS_READ_MAX = 100_000
export const PID_MAX = 2 ** 31
/** Who somebody is: a word and a device's id of 64 at most, three times over. */
export const WHO_MAX_CHARS = 200
/** A title or the like is kept only so far: what matters is that its rest isn't taken for text. */
export const STRING_KEPT = 4_096
/** A socket's name with its folder, in bytes: Linux takes 107, a Mac 103. */
export const SOCKET_NAME_MAX = 103
