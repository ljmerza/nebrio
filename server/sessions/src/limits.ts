/**
 * Every number of this part, once, with why it is so. 
 * Two are the storage's, which keeps to them on disk, as it does to how many cut off by a restart it keeps at the most and
 * how long a conversation counts as open (`OPEN_FOR`: 3 hours).
 */

export {
  /** Cut off by a restart of the computer (14 days): longer than the usual holiday away from it. */
  COMPUTER_WENT_DOWN_FOR,

  /** Refused calls listed: five screens of ten. */
  REFUSED_MOST,
} from "../../storage/src/limits.ts"

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const KB = 1_024
const MB = 1_024 * KB

// ---- What a session is doing

/** What shows no sign (a command, a watch, a call in the background) counts so long after it began, a program or a script so long after its last sign: a working day. What still runs in the evening was meant to run on, or was forgotten. */
export const COUNTS_WITHOUT_SIGN = 8 * HOUR
/** A program and an announced piece count so long in all (1 day): a script that says a word every minute can't hold a session at work for ever. */
export const COUNTS_MOST = 1 * DAY
/** After the last one ended a session stays at work so long: the agent begins its next turn within some 2 seconds of the notice; five times that for a loaded computer. */
export const AWAITED_CALM = 10 * SECOND
/** What the programs below a session did last is read again so often. The processes themselves are gone through at each reading, more often than that. */
export const AWAITED_LOOK_EVERY = 10 * SECOND
/** A process is gone and nobody said how it ended: the word of it is waited for so long (DESIGN §10.31). */
export const END_SAID_WITHIN = 10 * SECOND
/** An announced piece whose process is gone may still be ended by a word so long (DESIGN §10.31): a script inside a container goes on when the one outside is gone. */
export const ANNOUNCED_SILENT_FOR = 10 * MINUTE
/** What a command left running is said only once it has run on so long: what ends with its command takes a moment to. */
export const LEFT_RUNS_FROM = 10 * SECOND
/** What was known of what a session waits for stands so long while its file is read anew. */
export const AWAITED_HELD_FOR = 30 * SECOND
/** What has ended stands in the list so long at the most (PROTOCOL §11.18). */
export const AWAITED_ENDED_FOR = 1 * DAY
/** A silent helper whose agent's program is gone is still taken to run so long: it ran inside that, so this only waits for a session that is just being begun again. As `HELPER_SILENT_MS`. */
export const HELPER_SILENT_FOR = 1 * MINUTE
/** A screen gone quiet counts as the end of the turn after this: between two steps the box is quiet for less than a second, and a card that says "done" two seconds late is no loss. */
export const SCREEN_SETTLES = 2 * SECOND
/** The dialog of an ask that was just answered still stands on the screen for a moment: that long it is no menu of its own. */
export const DIALOG_SETTLES = 2 * SECOND
/** After a start of the server every terminal is read within seconds. A session that asks nothing a minute later went on while the server was away. */
export const SINCE_LOOKED_FOR = 1 * MINUTE
/** A turn seen to have stopped waits this long for the word how: the agents write it within a second or two, a busy disk takes some more. */
export const HOW_ENDED_WITHIN = 15 * SECOND
/** A turn of which nobody can tell whether its program lives is over after so long without a sign: three times the longest command (10 minutes). */
export const TURN_STALE_AFTER = 30 * MINUTE

// ---- The list

/** At rest with nothing that carries it, a session stays listed so long after its last activity: what ended in the evening is there the next day until night; then the history has it. */
export const RESTING_LISTED_FOR = 2 * DAY
/** Messages for a cleared conversation follow it: a paragraph that was begun before the clear. */
export const CLEAR_FOLLOWED_FOR = 2 * MINUTE

// ---- How often things are looked at

/** Processes, the agents' process files and jobs: a card may be two seconds behind what happens outside a held terminal. */
export const PROCESSES_EVERY = 2 * SECOND
/** The same while a call to an MCP server is known of: its number stands on a card and shows seconds. */
export const PROCESSES_EVERY_WITH_CALLS = 1 * SECOND
/** The conversations' folders: a listing costs more than a look at processes, and a new session is seen by its process first. */
export const FOLDERS_EVERY = 5 * SECOND
/** The file in which Claude Code keeps how pull requests stand: it writes that itself about once a minute. */
export const PULL_REQUESTS_EVERY = 30 * SECOND
/** An open session's last use is written down again so often: against `OPEN_FOR` that is exact enough, and spares the disk. */
export const OPEN_NOTED_EVERY = 10 * MINUTE
/** Who is on the list and who left it is gone through so often, for what is kept a week after it left. */
export const LEFT_LIST_EVERY = 1 * HOUR
/** A card on which only the agent's time grew goes out so often: the card shows minutes. */
export const AGENT_TIME_EVERY = 1 * MINUTE
/** What an isolated session has reached, while it works (at most once a minute). */
export const REACHED_EVERY = 1 * MINUTE

// ---- A session's repository

/** At most every so often (three slow ways, nobody waits for it). */
export const REPO_EVERY = 30 * SECOND
/** Where nothing happened in a session: for what the person does there themselves; noticing takes as long. */
export const REPO_QUIET_EVERY = 5 * MINUTE
/** A look that may block is left. */
export const REPO_GIVES_UP_AFTER = 10 * SECOND
/** The rest after a look, in times of what it took: slow repositories get a fifth of the time at the most. */
export const REPO_REST_TIMES = 4
export const REPO_REST_MOST = 1 * MINUTE

// ---- What can and can't be told of a process

/** Two clocks (a file's, a process's, a hook's) may be so far apart and still tell of the same moment. */
export const CLOCKS_APART = 1 * MINUTE
/** News of a session the server runs itself stands for its life so long, where no process can be read: a thought finished. */
export const NEWS_IS_LIFE_FOR = 2 * MINUTE
/** Commands of which nobody can tell whether they still run stay listed a day: it has every hour in which the person looks. */
export const CANT_TELL_LISTED_FOR = 1 * DAY
/** How far up a process's parents are gone through to see whether an agent started it: a shell in a shell in a script is three or four. */
export const PARENTS_LOOKED_AT = 12
/** How long the three programs that tell of processes on a Mac may take, and how much they may say. */
export const MAC_PROGRAM_WITHIN = 5 * SECOND
export const MAC_PROGRAM_SAYS_MOST = 16 * MB
/** Clock ticks a second in `/proc/<pid>/stat`: 100 on every Linux the server runs on. */
export const LINUX_TICKS = 100

// ---- Reading files

/**
 * A file's first lines say whose conversation it is, and the first that says so may be a prompt with pasted pictures, on one line of up to several
 * megabytes (`facts/claude-code.md` 1.2; no upper end is recorded). Read short of its end it says nothing, and a program's conversation would pass for
 * a person's. So the limit is as high as reading bears. Measured with one such line in each file (Node 24.24, 2026-12-31): at 16 MB a file takes 28 ms, and
 * `READ_AT_ONCE` of them half a second and 0.8 GB of memory; at 32 MB they take 1.3 GB, too much for a small computer. Only files that begin so
 * cost this: reading stops at the line that has said it, and goes in pieces as Node's own file streams do.
 */
export const HEAD_BYTES_MOST = 16 * MB
/** Some ten notes stand before the first message; four times that, and it is no conversation. */
export const HEAD_LINES_MOST = 40
export const HEAD_BYTES_AT_ONCE = 64 * KB
/** After so many files of a first listing other work gets its turn. */
export const LISTING_YIELDS_EVERY = 200
/** So many conversations are read at once at the start. */
export const READ_AT_ONCE = 16
/** So many records of isolated sessions, and so many rows from the history. */
export const RECORDS_AT_ONCE = 8
/** A record is a few kilobytes, with everything in it some hundred. */
export const RECORD_BYTES_MOST = 8 * MB
/** As many links in a row as Linux itself follows. */
export const LINKS_MOST = 40
/** A command file longer than this is read to here: its description stands at the beginning. */
export const COMMAND_FILE_MOST = 256 * KB
/** How deep folders of commands are gone into. */
export const COMMAND_FOLDERS_DEEP = 4
/** So many commands are said at the most: the longest list a phone still scrolls. */
export const COMMANDS_MOST = 1_000

// ---- The helpers of a workflow

/**
 * A line of the journal holds a helper's whole answer, of which nothing is wanted but that it came. The longest a model gives in one go is some
 * 128,000 tokens of four letters, each letter two at the worst once it is written as JSON. What is longer is no answer, and its helper ends by being silent.
 */
export const JOURNAL_LINE_MOST = 128_000 * 4 * 2
/** Taken from the disk in one go. Between two looks a helper or two end, with a page or two each: that is one go; only a journal met for the first time takes several. */
export const JOURNAL_BYTES_AT_ONCE = 32 * KB
/** So many helpers of one workflow are kept: five times what is shown. */
export const WORKFLOW_HELPERS_MOST = 1_000

// ---- What is shown, and how long it may be

/** The most helpers in an activity (what a large project has), the most workflows. */
export const HELPERS_SHOWN = 200
export const WORKFLOWS_SHOWN = 20
/** The board's rows; `total` counts all. */
export const BOARD_ROWS = 200
/** What a session waits for, as one sees it by tapping; `total` counts all. */
export const AWAITED_LISTED = 200
/** The calls to MCP servers one sees by tapping; `total` counts all. */
export const CALLS_LISTED = 50
/** The asks and the waiting messages of one card: ten screens. */
export const ASKS_MOST = 100
export const QUEUE_MOST = 100
/** Choices of a menu, and the steps it names. */
export const MENU_CHOICES_MOST = 30
export const MENU_STEPS_MOST = 10
/** The agent program's own questions answered alone, the newest. */
export const ANSWERED_ALONE_MOST = 10

/** The longest id of a model the contract takes. A longer one isn't said: cut, it would be another model's. */
export const MODEL_ID_MOST = 200
/** Lengths of what is shown, in characters. */
export const LENGTHS = {
  // A card's line holds 36 characters: what stands on a card is so many of them long.
  /** A session's name: two lines. */
  name: 72,
  /** A workflow's: it stands in the same place. */
  workflow: 72,
  /** What a session waits for (PROTOCOL §11.18: a script's name), and the last word of it. */
  awaited: 72,
  awaitedLast: 180,
  /** What a word of the person's would hold for: a command to be known again. */
  alike: 200,
  /** The stage a workflow is at, and a helper's purpose: three lines. */
  stage: 108,
  purpose: 108,
  /** What it does now, a to-do item, a choice of a menu: the same three lines. */
  doing: 108,
  todo: 108,
  choice: 108,
  /** The last words: four lines, as in the history. A question: seven, half of what a phone shows above its keyboard; the whole stands behind it. */
  lastWords: 144,
  question: 252,
  /** Why something failed: five lines, for the reason stands at the end of many. */
  failure: 180,
  /** Why the work of an isolated session was not kept: the contract's most, some 80 words. */
  leftSays: 500,
  /** What was found of an isolated session's work, and what to do about it (the contract's most): cut, it would end before saying what to do. */
  findingSays: 300,
  /** The name of an MCP server and of a tool: as a session's. */
  toolName: 72,
  /** The playful working word (PROTOCOL §3). */
  workingWord: 60,
  /** A folder that takes much of an isolated session's room, a program of its that was ended, a setting of the project's by its name. */
  where: 200,
  program: 72,
  heldOff: 200,
  /** A command's name, what it does, what it takes. */
  commandName: 120,
  commandDescription: 500,
  commandTakes: 200,
  /** An account's and a provider's name: one line of a card. */
  account: 36,
  provider: 36,
  preset: 36,
  /** A model's name (the contract's most, `readModelRef`), and an effort's as the agent writes it. */
  model: 120,
  effort: 20,
  device: 72,
  project: 200,
  /** A kind of helper, by the agent's name for it. */
  helperType: 120,
  /** A path (the most Linux takes) and a branch's name (what file systems hold). */
  path: 4_096,
  branch: 255,
  commit: 64,
  /** An id of a session, a helper, a workflow. */
  id: 128,
  commandId: 200,
  /** An id the server itself gives (a device, a schedule, a waiting start), as the contract's codec takes it. */
  ownId: 64,
} as const

/** A short id has so many characters at least and at most: four tell twenty sessions apart, and it stands beside a name. */
export const SHORT_ID = { least: 4, most: 12, accountLeast: 4, accountMost: 8 } as const

// ---- What a session waits for

/** So much of a command is kept to be compared, and a sum of the rest. */
export const LIKE_KEPT = 1_000
/** So many programs' last steps are read at once. */
export const STEPS_AT_ONCE = 4

// ---- Calls to MCP servers

/** A call counts from so long after it began (DESIGN §10.23): shorter ones only make the number flicker. */
export const CALL_COUNTS_AFTER = 3 * SECOND
/** While a session has calls, what counts is looked at again at least so often (PROTOCOL §9): three slow ways. */
export const CALLS_LOOKED_AT_EVERY = 30 * SECOND
/** At rest so long, what the turn waited for is forgotten, not only left out: a late hook comes within that. */
export const CALLS_REST_FOR = 5 * SECOND
/** The list a hook gives at a stop says nothing of a call moved so shortly before: hooks can overtake each other. */
export const CALLS_LIST_SLACK = 5 * SECOND
/** When Claude Code moves a call to the background, where `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` says nothing else (recorded). */
export const CALLS_MOVE_AFTER = 2 * MINUTE
/** A helper that waits for one call is silent and isn't gone; after so long the call is let go. As long as a turn takes to go stale. */
export const HELPER_CALL_FOR = 30 * MINUTE
/** The most calls held and ends remembered, the newest: twenty times what is listed. */
export const CALLS_KEPT = 1_000
export const CALL_NAME_KEPT = 200
export const CALL_ID_MOST = 300
/** A program's beginning is reckoned from the computer's own start, which can be a little off. */
export const PROGRAM_START_SLACK = 2 * SECOND
/** Nothing carries a session so long: its calls are over, whatever comes. */
export const GONE_FOR_GOOD_AFTER = 10 * SECOND
/** Whoever taps waits so long for the first reading, and it is asked after so often: the first packet of a near computer takes 4 seconds at the most. */
export const CALLS_WAITED_FOR = 3 * SECOND
export const CALLS_ASKED_EVERY = 100

// ---- How much each row of a board used

/** The board is asked for every 3 seconds: a first reading may take one such round, an older number is good enough at once. */
export const USE_FIRST_WITHIN = 3 * SECOND
export const USE_AGAIN_WITHIN = 500
export const USE_GIVES_UP_AFTER = 10 * SECOND
/** Of one at work the number is read again so often. */
export const USE_LIVE_EVERY = 10 * SECOND
/** No more than two at once, though ten boards be open, so that everything else keeps moving. */
export const USE_AT_ONCE = 2
/** Numbers kept so that a board opened again has them: some hundred bytes each, so half a megabyte at the most. */
export const USE_KEPT = 5_000
/** An isolated session that ended so shortly before its time was up was ended by its time. */
export const TIME_UP_SLACK = 10 * SECOND

// ---- Isolated sessions

/** Where no record says it: the minutes after its last word in which it ends (as server/storage reads a record without them). */
export const FINISH_AFTER_MINUTES = 10
/** Names it reached and tried that are said (five screens and two). */
export const REACHED_PLACES = 50
export const TRIED_PLACES = 20
/** The contract's most of each (`ts/isolated.ts`, `ts/sessions.ts`). */
export const MAY_REACH_MOST = 500
export const REACHED_NAME = 260
export const SET_ASIDE_MOST = 200
export const WRITE_FOLDERS_MOST = 4
export const LEFT_OUT_MOST = 50
export const FINDINGS_MOST = 500
/** A blocked prompt goes whole or not at all. */
export const BLOCKED_WHAT_MOST = 20_000

// ---- A new name

/** A name that waits is tried again so often while the agent can't take it: the same round as the processes. */
export const NAME_TRIED_EVERY = 2 * SECOND
/** The folders that take the most, and the settings of a project an isolated session runs without (PROTOCOL §11.20, §11.19). */
export const ROOM_MOST = 5
export const HELD_OFF_MOST = 50
