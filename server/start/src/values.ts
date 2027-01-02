/**
 * Every number of this part, once, with why it is so.
 */
import { MAX_SCHEDULES } from "../../../contract/ts/schedules.ts"
import { limits } from "../../codec/src/index.ts"

export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

// ---- Schedules

/** Set up by hand, one is a minute's work; three screens of ten. The contract has the number. */
export const SCHEDULES_MOST = MAX_SCHEDULES
/** A computer opened within the morning still does what was set for it; after two hours the person has begun the day without it. */
export const LATE_MOST = 2 * HOUR
/** Daily, that is three days: a passing fault is over, a broken one isn't yet a week old. */
export const FAILURES_MOST = 3
/** One time may be set as far ahead as this: a year, and the day a leap year has more. Beyond it a wrong year was picked, and nobody would notice that for as long. */
export const AHEAD_MOST = 366 * DAY
/** The clock is looked at so often at the least: a computer that slept, or whose clock was set, is noticed within a minute. */
export const LOOK_AT_LEAST_EVERY = MINUTE
/** After the server started, the sessions of before are found within this: the watcher's first round over a year of conversations. */
export const FIND_MOST = 2 * MINUTE
/** The contract's longest sentence about a run or a state. */
export const SENTENCE_MOST = 500
/** While one is due that waits for memory, that is looked at again so often (DESIGN §10.34). */
export const MEMORY_EVERY = 5 * SECOND
/** How often a run that waits for its session is looked after: a person reading along sees it within a breath. */
export const FOLLOW_EVERY = 2 * SECOND

/** A run that waits is looked after less often the longer it waits: the next look comes after one part in so many of its age. */
export const FOLLOW_PARTS = 20
/** Both sides of a change of the clocks, wherever on earth: no zone is further from UTC than 14 hours, and a change moves the clock by less than 12. */
export const AROUND_A_CHANGE = 26 * HOUR
/** A gap this long is a day that a place left out altogether when it changed sides of the date line, not summer time. */
export const DAY_LEFT_OUT = 20 * HOUR
/** The next moment of any form lies within so many days: a chosen weekday, and once more should its day be one that was left out. */
export const FURTHEST_DAY = 15

// ---- Sessions that went on under another id

/** What is meant for a cleared conversation follows it so long, as long as a paragraph begun before the clear takes to write. */
export const CLEAR_FOLLOWED_FOR = 2 * MINUTE

// ---- Words

/** What of a message is compared with a row of `/rewind`, which cuts its rows: long enough to tell two messages apart on a narrow screen. */
export const ROW_COMPARED = 24
/** What of a side question is looked for on its panel's first row, which is cut at the window's edge: the narrowest window shows as much. */
export const QUESTION_COMPARED = 20
/** The contract's longest list of a session's MCP servers. */
export const TOOL_SERVERS_MOST = 200
/** The contract's longest list of what one of them offers (`ToolServerDetails`). */
export const TOOLS_MOST = 500
/** The person's own words quoted in "do it at the computer": one row of a terminal, less the command. */
export const QUOTED_MOST = 60

// ---- Isolated sessions (PROTOCOL §6.3, §11.13)

/** So many starts wait at the same time for the yes to their folders: more than a person has open, and a bound on what is remembered of them. */
export const FOLDERS_SHOWN_MOST = 100
/** The names told to the session by its command line, at most: Linux takes 128 KB for one argument, and the other words need room too. */
export const TOLD_NAMES_CHARS = 60_000

// ---- How long something is waited for

export interface Timing {
  /** The answer to a start, for which the app waits 40 s: 2 s before the codec's own deadline, so that this part's sentence is the one heard. */
  startAnswerMs: number
  /** The answer to a request for which the app waits 10 s: 1 s before the codec's deadline of 9 s. */
  quickAnswerMs: number
  /** Claude Code is there, or it isn't coming: a cold start with ten MCP servers takes under 30 s, and this is twice that. */
  agentThereMs: number
  /** A command typed shows what it did: measured 0.44 s on the tests' stand-in, ten times that for a busy computer. */
  commandMs: number
  /** A terminal ends within this: the berth makes a program end after 10 s, and is heard 2 s later. */
  endMs: number
  /** A side question's answer: a long thought with several looks into files. After that nobody still looks at the panel. */
  sideAnswerMs: number
  /** How the same work could run with less at stake: the look at the folder has as long, and both go into one question (PROTOCOL §4.4). */
  saferMs: number
  /** Which model is standard now, asked before a restart. Past it the session keeps its own: nothing is worth a longer wait. */
  standardMs: number
  /** The same press of a button again gives what the first one gave: as long as a person waits before thinking it didn't work. */
  twiceMs: number
  /** A terminal an earlier run left at a question is looked at so long: a slow computer draws within half a minute. */
  leftMs: number
  /** Claude Code's own command for its jobs: it starts as a program of its own, some seconds on a small computer, and the answer is due after `quickAnswerMs`. */
  jobCommandMs: number
}

export const TIMING: Readonly<Timing> = {
  startAnswerMs: limits.SLOW_HANDLER_DEADLINE_MS - 2 * SECOND,
  quickAnswerMs: limits.HANDLER_DEADLINE_MS - SECOND,
  agentThereMs: 60 * SECOND,
  commandMs: 5 * SECOND,
  endMs: 12 * SECOND,
  sideAnswerMs: 2 * MINUTE,
  saferMs: 2 * SECOND,
  standardMs: 5 * SECOND,
  twiceMs: 30 * SECOND,
  leftMs: 30 * SECOND,
  jobCommandMs: 8 * SECOND,
}

/** "Still starting": asked again after this, by when most have started. */
export const ASK_AGAIN_SECONDS = 3
/** Another change holds the terminal: it is typed within this. */
export const TERMINAL_FREE_SECONDS = 2

// ---- Keys (measured, as each says)

/**
 * Between two keys: three pictures of a screen drawn 60 times a second, so that each key finds the last one drawn. Measured on the tests' stand-in under
 * a real berth: none of six arrows in `/rewind`'s list is lost at any gap, down to none; the rest is room for the real Claude Code.
 */
export const KEY_GAP = 50
/** The berth's typing lock is waited for: longer than anybody else's paste and Enter take together. */
export const LOCK_WAIT = 5 * SECOND
/**
 * How often a screen or a file is looked at while something is waited for. What a program draws wakes the look by itself, so this is for what comes without
 * a sound. Reading a full screen of 160 by 50 took 0.2 ms, one in twenty 0.5 ms (measured 2026-12-29): 0.5 / 0.01 = 50, a hundredth of one core at the worst.
 */
export const LOOK_EVERY = 50
/** A program that has just started may still draw what stood there before: a menu counts once it has run this long. */
export const FIRST_DRAWN = 300
/** A screen without a change for this long is taken as drawn. */
export const STILL = SECOND
/** The cursor of a list has moved, or the answer has been drawn. */
export const ROW_SHOWS = 1_500
