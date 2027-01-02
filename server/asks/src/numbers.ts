/**
 * Every value this part sets, once, with why it is so. Sentences that name one are made from it.
 */
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

// ---- asks

/**
 * A question waits for its person without end; no number here ends one. This is only how long Claude Code can be told to wait for the hook that carries
 * the answer: its timer holds 2^31 milliseconds, 24.8 days, and one set beyond that goes off at once. After it the question stands in the session's terminal
 * as it did from the first moment, and a device answers it by pressing there.
 */
export const HOOK_HELD_DAYS = 24
/**
 * So long after the last key in a session's own terminal somebody is still taken to sit there, and no device sounds for its question. A command of a
 * hundred words is read in half a minute, and choosing takes the rest. Shorter, a phone buzzes for what is being answered; longer, whoever pressed a key
 * and got up hears of the question late.
 */
export const KEYS_STILL_MS = 45 * SECOND
/**
 * The questions of the last run of this server are looked for this long: by then every terminal is read and every Codex joined again. One that didn't
 * come back was settled meanwhile, and is forgotten; if its agent asks after all, it is a new question. No open one is touched by it.
 */
export const FROM_BEFORE_MS = 10 * MINUTE
/** Who settled an ask is remembered this long: a phone that lay in a pocket for a meal still hears that it was answered, and where. */
export const SETTLED_KEPT_MS = 1 * HOUR
/** From this many remembered settlements on the old ones are looked for: several hundred bytes each, so a megabyte at most. */
export const SETTLED_KEPT_MAX = 2_000
/** What the chat remembers at most: who settled a question (a hundred bytes each), and conversations with questions open that nobody looks at. */
export const CHAT_SETTLED_MAX = 5_000
export const CHAT_PLACES_MAX = 1_000
/** How long a refused call that was let through may be made again: the agent is told at once, and may be in the middle of one long step. */
export const LET_THROUGH_MS = 15 * MINUTE
/** Beyond this an action isn't carried whole, and nothing can be allowed: some 2,000 lines, more than anybody reads on a phone. */
export const WHOLE_MAX = 100_000
/** Of a refused call this much is kept to read: fifty of them, the contract's most for a session, stay well within one frame. */
export const REFUSED_ACTION_MAX = 20_000
/** The contract's longest `task` of work outside, and its longest reason and type. */
export const OUTSIDE_TASK_MAX = 20_000
export const OUTSIDE_REASON_MAX = 200
export const OUTSIDE_TYPE_MAX = 120
/** How much of such a task the terminal's dialog shows: with the sentence around it, five lines of a usual window. */
export const TASK_IN_TERMINAL = 300
/** The contract's most folders in `looksAllowedIn`. With so many no further one is offered, and the person is asked each time. */
export const LOOKS_IN_MAX = 50
/** Standing rules offered for one ask: more would not fit beside the command. */
export const RULE_OFFERS_MAX = 5
/** The contract's most questions in one ask, options of one, and longest heading. */
export const QUESTIONS_MAX = 10
export const OPTIONS_MAX = 20
export const HEADER_MAX = 120
/** The contract's most options of a question that can be answered from a notification: as many buttons as one has. */
export const NOTIFICATION_OPTIONS = 3
/** A line of a card on a phone, in characters. What is told in short is told in so many of them. */
const LINE = 36
/** A command, a path or an address: a path of usual length has 120 characters, and a command with two of them stands whole in six lines. */
export const SHORT_ACTION = 6 * LINE
/** A question or a plan, as much as a phone shows of a notification that is drawn open; the whole stands behind it. */
export const SHORT_QUESTION = 8 * LINE
/** What a helper was asked for: three lines of a card. */
export const SHORT_PURPOSE = 3 * LINE
/** Why a call was refused: a sentence or two, as the reason is what is looked for. */
export const SHORT_REASON = 6 * LINE

// the hooks in Claude Code

/** What a permission hook may take in Claude Code, in seconds. Left out it would be ten minutes. */
export const PERMISSION_TIMEOUT_S = (HOOK_HELD_DAYS * 24 * HOUR) / SECOND
/** The gate: may wait 3 s for the list of helper types and write the ticket to disk; twice that and a little, then the call is stopped. */
export const GATE_TIMEOUT_S = 10
/** Every other hook: what a dead server may cost a step, a prompt or a session's start. */
export const HOOK_TIMEOUT_S = 1
/** The most a file tool waits for the file to be kept as it was: with the way there and back it stays within the hook's second. */
export const BEFORE_EDIT_MS = 700
/** The most a look-up waits to hear where it leads: the same. */
export const MAY_LOOK_MS = 700
/** A permission hook closed with no answer: a yes shows within this, by a sign of the tool; else it counts as a no. A tool's own hook follows within 0.1 s. */
export const YES_SHOWS_WITHIN_MS = 750
/** Characters of the key the hooks bring (DESIGN §10.27): 160 bits, which nobody guesses. */
export const HOOK_KEY_CHARS = 32
/** The largest hook call that is read: a whole file written at once, with room. */
export const HOOK_BODY_MAX = 16 * 1024 * 1024
/** Sessions, and calls in one, that are remembered at most. */
export const REMEMBERED_MAX = 1_000
/** The agent note's most words (DESIGN §9.7). */
export const NOTE_WORDS_MAX = 110

// ---- helpers that become isolated sessions

/** The asked few words behind `isolated: `, as long as one line of the terminal's list of helpers (DESIGN §10.30). */
export const DESCRIPTION_MAX = 60
/** What a go-between's command may take: longer than the 150 s it takes by itself, shorter than the 180 s after which Claude Code puts it into the background. */
export const GO_BETWEEN_TIMEOUT_MS = 170 * SECOND
/** Sent back this often without a step between: once for a slip, once more to be sure. */
export const SENT_BACK_IN_A_ROW = 2
/** And in all: the longest session has 96 rounds of 150 s in its 240 minutes. */
export const SENT_BACK_IN_ALL = 100

// ---- what is read of others, at most

/** The contract's longest id of a session, a berth or a helper. */
export const ID_MAX = 128
/** The contract's longest name of a tool. */
export const TOOL_NAME_MAX = 200
/** The contract's longest standing rule. */
export const RULE_MAX = 2_000
/** The contract's most rules in one answer. */
export const RULES_SHOWN_MAX = 2_000
/** The contract's most settings files named as not read in one answer. */
export const NOT_READ_MAX = 20
/** How much of a rule is looked at: twice what is shown, since covering its secrets makes it shorter. The time the masker needs grows much faster than the length. */
export const RULE_LOOKED_AT = 2 * RULE_MAX
/** The largest settings file that is looked into for its rules: as many as an answer holds, each some hundred characters. */
export const SETTINGS_FILE_MAX = 256 * 1024
/** The end of a conversation file in which a plan is looked for: the plan was written a moment ago. */
export const PLAN_TAIL_BYTES = 4 * 1024 * 1024
/** The longest plan that is shown. */
export const PLAN_MAX = 1024 * 1024
/** The beginning of a helper's conversation, in which its task stands: longer than any task an agent writes. */
export const FIRST_WORDS_BYTES = 1024 * 1024
/** Of what a call to an MCP server gave back: the agent's sentence stands at the very beginning and is short. */
export const ANSWER_TEXT_MAX = 2_000
/** A name in the message for the agent: longer than any MCP server gives its tools, short enough that the sentence stays one line or two. */
export const TYPED_NAME_MAX = 64

// ---- the hooks' own connections

/** How long a caller may take for the head of its request: it is on this very computer, so this ends only what hangs. */
export const HEADERS_TIMEOUT_MS = 30 * SECOND
/** An idle connection is kept this long for the next hook of the same step. */
export const KEEP_ALIVE_MS = 5 * SECOND

// ---- what a terminal shows

/** A dialog must stay away this long before its going counts: the screen is drawn anew in between. */
export const DIALOG_GONE_MS = 1 * SECOND
/** A dialog no hook told of becomes an ask after this: a hook may still be on its way. */
export const SCREEN_ASK_AFTER_MS = 1_500

// ---- messages

/** Messages for a conversation that was cleared follow it this long: as long as one takes to write a paragraph. */
export const FOLLOW_CLEARED_MS = 2 * MINUTE
/** Kept messages of a session that ended go back after this: a meal, after which somebody would have picked it up. */
export const RETURN_AFTER_MS = 1 * HOUR
/** How long a message that followed a clear waits for the terminal to show the new session: what a clear takes, with room to spare. */
export const CLEAR_WAIT_MS = 10 * SECOND
/** Claude Code writes its last words about 0.1 s after its `Stop` hook, and they are read at most four times a second. A Reply waits for that. */
export const READ_SETTLE_MS = 1 * SECOND

/** A message waited for a starting terminal whose box was told meanwhile: tried again after this. */
export const JUST_STARTED_MS = 0.3 * SECOND
/** The contract's longest message. */
export const MESSAGE_MAX = 100_000
/** How often ended sessions and messages set for a time are looked at: a message set for a minute goes within that minute's first seconds. */
export const SWEEP_MS = 2 * SECOND
/** What is waited for after a key, a stop, a dialog, words leaving the agent's queue, is looked at this often: seven looks in the shortest such wait, a second. */
export const STOP_LOOK_MS = 150
/** The gate's question stands on the terminal within this: a dialog is drawn at once and read when it stands still; the app waits 10 s for its answer. */
export const DIALOG_DRAWN_MS = 3 * SECOND
/** How long a stop waits for the working box to come back after a dialog was refused. */
export const STOP_SETTLE_MS = 3 * SECOND
/** After a stop a message is in neither the agent's queue nor the conversation for this long before it counts as lost: the agent writes the two one after the other. */
export const STOP_LOST_MS = 1 * SECOND
/** How long a message that was on its way when a server ended is looked for before nobody can tell: twice what an agent may take to write it down. */
export const ARRIVED_LOOK_MS = 10 * SECOND
/** And this long while its terminal's box can't be seen: an agent just started draws it within 30 s. */
export const BOX_DRAWN_MS = 30 * SECOND
/** An orderly end waits this long for a message in mid-typing: of the 8 s the whole end has, three stay for everything after it. */
export const STOP_WAITS_MS = 5 * SECOND
/** A message still in the agent's own queue this long after a stop wasn't emptied from it: the agent has it. */
export const STOP_HELD_MS = 10 * SECOND
