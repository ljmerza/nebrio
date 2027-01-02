/**
 * Every number of this part, each with its reason. Those the contract doesn't have are this part's own,
 * and nobody but it depends on them.
 */
const SECOND = 1000
const MINUTE = 60 * SECOND
const KIB = 1024
const MIB = 1024 * KIB

// ---- The chat

/** Entries of a page: the latest at a follow, and the most `chat.page` gives. */
export const CHAT_PAGE = 60

/** The end of a command's output is kept, for how it went stands there: three screens of a phone of 50 lines of 40, a failed test's whole report ("Server, conversations"). */
export const OUTPUT_TAIL = 6_000

export const CHAT_LIMITS = {
  /** At most ten updates a second (PROTOCOL §3.4). */
  joinMs: 100,
  /** What the app's reader takes of a follow's answer (`chat.follow`: entries, and as many ids removed). */
  maxFollowEntries: 1_000,
  /** What the app's reader takes in each list of one `chat_update`. */
  maxPerUpdate: 500,
  /** How many changes are kept for a phone that comes back. They cover ninety seconds at ten a second; for a longer absence sending the latest page anew costs less. */
  keptRevisions: 1_000,
  /** Characters of entries in one message. A character takes 3 bytes at the most, or 6 when escaped: a quarter of the 4 MiB frame leaves room. */
  maxChars: MIB,
}

/** A chat nobody follows is held a minute longer: whoever looks at another one and comes back finds it as it was, without a new reading. */
export const CHAT_LINGER_MS = MINUTE
/** How often a followed chat's file is looked for while its agent hasn't written it yet. */
export const CHAT_AWAITED_MS = 500

/** Lengths of what is shown away from the whole, in characters. */
export const SHORT = {
  // A line of a phone holds 40 characters, a card's 36 beside its mark: each length is so many of them.
  /** An account's name behind a row's: one line of a card. */
  account: 36,
  /** A question or a plan in one glance: seven lines, half of what a phone shows above its keyboard; the whole stands behind it. */
  ask: 280,
  /** What kind of sub-agent: one line beside its mark. */
  helperType: 36,
  /** How a step failed: as much again as what it did, as the reason is what is looked for. */
  failure: 320,
  /** The last words of a conversation in a row, and what a helper did last: four lines, as a step's. */
  lastWords: 160,
  /** A session's name: two lines of a card. */
  name: 72,
  /** What a helper was asked for: three lines of a card. The contract names no length; Claude Code asks its model for 3 to 5 words. */
  purpose: 108,
  /** The start of a helper's report: as a question's, to tell whether it is worth opening. */
  report: 280,
  /** The first words of a message a hand-over can begin with: two lines, to know it again by. */
  start: 80,
  /** What a step did: four lines, so that a command with a path stands whole. */
  summary: 160,
} as const

/** A workflow's longest name: two lines of a card, as a session's. */
export const WORKFLOW_NAME = 72
/** So many of what is still to come on the to-do list are named (`SessionActivity.todo.next`): a phone's page of lines; the others are counted. */
export const TODO_NAMED = 10
/** The longest name of a workflow's stage the app's reader takes (`SessionActivity.workflows`). */
export const WORKFLOW_STAGE = 120

/** What the app's reader takes of a change (`FileChange`): 2,000 lines over all, 500 places. */
export const CHANGE_LIMITS = { lines: 2_000, hunks: 500 }
/** What the app's reader takes of an event's words (`event.says`). */
export const EVENT_SAYS = 2_000
/** Files named in one message (as many as can be attached). */
export const MENTIONS = 12
/** The longest name of an attached file the app's reader takes. */
export const MENTION_NAME = 255
/** The longest path Linux takes (PATH_MAX), and the app's reader. */
export const PATH_CHARS = 4_096

// ---- Watching sessions

/** News of a conversation is joined to four a second: more isn't seen in a list, and half a second old reads as now. */
export const WATCH_JOIN_MS = 250

/**
 * Ends a silent helper whose agent has gone. A helper runs inside its agent's program: with that gone nobody is left to write, and what was
 * written is in the file. A minute is for the one thing that looks the same and isn't: a session begun again elsewhere, whose new program
 * is seen within seconds.
 */
export const HELPER_SILENT_MS = MINUTE
/** How often a silent helper is looked at while its agent still runs: one file's time each, so that the minute is late by a sixth at the most. */
export const HELPER_SILENT_LOOK_MS = 10 * SECOND

/** Looking for the files of a session's helpers. */
export const TREE_LIMITS = {
  /** Files looked at for one session: more than twice the 200 helpers `session_activity` can name. */
  files: 500,
  /** What comes in one go is joined, as `WATCH_JOIN_MS`. */
  lookMs: 250,
  /**
   * A helper's files can come after the line that names it; how much later isn't recorded. Looked for again each second:
   * sooner opens folders for nothing, later leaves a helper's first steps out of sight. After twenty it isn't coming: a disk that slow holds up the agent too.
   */
  retryMs: SECOND,
  retries: 20,
}
export const HELPERS_MAX = TREE_LIMITS.files

/** What a session did, told to the piece that shows changes. */
export const WORK_TIMINGS = {
  /** As `WATCH_JOIN_MS`. */
  joinMs: 250,
  /** As `TREE_LIMITS`: a helper's file is looked for each second, and is given up after twenty. */
  helperLookMs: SECOND,
  helperTries: 20,
}
export const WORK_LIMITS = {
  /** A page and a half: whoever judges what a command changed needs its words, not a script's whole text. */
  commandChars: 4_000,
  /** As many files as the changes view shows (`CHANGE_LIMITS` in kind; "Reading a copy's work": whoever changes 2,000 files isn't read file by file). */
  filesPerCall: 2_000,
  /** Four times the 16 places the changes view looks into (SAFETY NS-3), so that dropping doubles still leaves enough. */
  folders: 64,
  pathChars: PATH_CHARS,
}

export const TOOL_CALL_LIMITS = {
  /** Calls without an end that are held, the newest: twenty times what `session.tool_calls` lists, so that the total is right. */
  open: 1_000,
  /** The latest ends told: whoever takes them hears of each within a quarter of a second. */
  ended: 200,
  /** Far longer than any name of a server or a tool; cut again, and guarded, where it is shown. */
  nameChars: 200,
  /** Claude Code moves a call to the background after two minutes, where nobody set another time. */
  moveAfterMs: 2 * MINUTE,
  /** Three seconds: a shorter call is never seen (DESIGN §10.23). */
  countsAfterMs: 3 * SECOND,
}

/** Everything that runs beside a session's turn (`background-tasks.ts`), as for the calls. */
export const TASK_LIMITS = {
  /** Without an end, the newest: five times what `session.awaited` lists, so that the total is right. */
  open: 1_000,
  /** The latest ends told: as many as `session.awaited` lists in all. */
  ended: 200,
}

/** A clock in a file may be a little off: a call is believed moved from nine tenths of the time on, and up to a minute late on a busy computer. */
export const MOVE_SOONER = 0.9
export const MOVE_LATER_MS = MINUTE

// ---- What is fetched about a session

/** Commands listed (`session.background_commands`): what the app's reader takes. */
export const BACKGROUND_COMMANDS = 100
/** A session's use is read afresh at most every 30 seconds (PROTOCOL §6.5). */
export const USE_FRESH_MS = 30 * SECOND
/** The window of a Claude model whose family isn't known: the smallest any of them has had, so that memory never looks emptier than it is. */
export const WINDOW_OF_UNKNOWN = 200_000

/** Several helpers' files are read for one answer: at most this many, as the board has rows. */
export const BOARD_HELPERS = 200

// ---- Finding

/** A search begins with this many characters. */
export const SEARCH_FROM = 3
/** A search answers with what it has after four seconds. */
export const SEARCH_BUDGET_MS = 4 * SECOND
/** Conversations a search answers with. */
export const SEARCH_HITS = 40
/** Characters around a match, the signs for "cut" among them. */
export const SEARCH_EXTRACT = 160
/** Places marked in an extract: what the app's reader takes. */
export const SEARCH_MARKS = 20

export const HISTORY_LIMITS = {
  /** Conversations of one day, the newest ("How much one page of the history holds"): nobody reads more of one; `more` counts the others. */
  itemsPerDay: 500,
  /** One answer as it is sent (the same row): a quarter of a frame, 2 s at 5 Mbit/s. The days that don't fit come with the next page. */
  maxBytes: MIB,
  /** A conversation up to this size is read whole for its row; of a larger one only its beginning and its end. Three times what those two come to: below that, leaving out the middle saves nothing worth a second reading. */
  wholeBytes: 6 * MIB,
  /** So much of the beginning and of the end: name and first words stand in the one, the last words and the outcome in the other. */
  endBytes: MIB,
  /** Rows kept read, by file, size and time: four pages of 500. At half a kB each it is 1 MB. */
  kept: 2_000,
  /** Files looked at beside each other: a disk answers a few at once faster than one after the other; more only waits in line. */
  atOnce: 8,
}

/** What goes to the other agent: 30,000 tokens, 15 % of the smallest window. */
export const HANDOVER = 120_000

/** An entry's place is its line's number times this and its own place within the line: no line of an agent's holds a thousand blocks. */
export const ORDER_PER_LINE = 1_000
/** So much more than is kept of an output's end is masked with it: longer than any known key, so one across the cut is seen whole. */
export const MASK_MARGIN = 512
/** Where nobody follows, the newest entries are kept for lines still to come (a reply goes on, a step is answered), and looked over at twice as many. */
export const LIGHT_KEPT = 32
/** Codex tells one condensing in two or three lines of different kinds, close together; two condensings are at least a turn apart, which is more lines. */
export const CONDENSED_LINES = 12
/** Codex's own head before a command's output is five short lines; without the word that ends it, no more than this is taken for it. */
export const CODEX_HEAD = 2_000

// ---- Reading files

export const TAIL_DEFAULTS = {
  /** The longest line read. A line holds a picture or a tool's whole answer; the agents take pictures of a few MB. Longer ones cost only themselves. */
  maxLineBytes: 64 * MIB,
  /** Read in one go: at 200 MB a second five thousandths of a second, so nothing else waits long. */
  chunkBytes: MIB,
  /** Where a folder can't be watched it is looked at once a second: as soon as a person looks again. */
  pollMs: SECOND,
  /** The parts of one line's writing come within a few ms; so many are read together. */
  debounceMs: 15,
}
/** The first line of a file is read in pieces of this size: most are shorter than one. */
export const FIRST_LINE_CHUNK = 64 * KIB
/** For what is read once and only for its words and counts (search, use, hand-over): a line of 16 MB of words doesn't exist, only pictures are that long. */
export const WORDS_LINE_BYTES = 16 * MIB
/** The start of a Codex rollout that is looked at to tell a helper's thread from a session: it holds the agent's instructions, 20 to 100 kB. */
export const FIRST_LINE_BYTES = MIB
/** A helper's note (`.meta.json`) has a handful of short fields. */
export const HELPER_NOTE_BYTES = 64 * KIB
/** Conversations whose list of helper types is kept up: as many as sessions run at once on a large computer, and more. */
export const TYPES_KEPT = 50

/** In a session's own place, which it can fill as it likes (SAFETY TS-115). */
export const INSIDE_LIMITS = {
  /** Entries taken of one folder: thirty years of a conversation a day. */
  entries: 10_000,
  /** Folders walked in one search: a year of Codex's days with their months, twice over. */
  folders: 1_000,
  /** Read of one file: a year-long conversation has some hundred MB. */
  bytes: KIB * MIB,
}
/** Links followed on one way: as many as Linux does. */
export const MOST_LINKS = 40
