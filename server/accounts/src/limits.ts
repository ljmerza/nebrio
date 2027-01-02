/**
 * Every number of this part, by what it is for, each with the reason it is that much. A test that needs another hands in its own.
 */
export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

// ---- Agents' programs

/** The oldest Claude Code whose screens and answers this was written against. */
export const OLDEST_CLAUDE = "2.1.314"
/** The first version whose `/status` was recorded, with and without problems: from it on they can be told. Nobody has yet. */
export const STATUS_RECORDED_FROM: string | undefined = undefined
/** A program that only answers a question (its version, who is signed in): it needs 1 to 2 s on a computer at rest and three times that while agents work; past
 * that it hangs. What the person is told names the number, so it is a round one ("didn't answer within 10 seconds"). */
export const ANSWER_WAIT = 10 * SECOND

// ---- How an account stands

/** Somebody who has just paid presses more than once. */
export const CHECK_AGAIN_AFTER = MINUTE
/**
 * The server's own look. While all is well the sessions' own replies tell of trouble sooner than any look. Whoever has to pay or to sign
 * in does it at once or not today: so it looks often while they may be at it, and then as seldom as ever. The same for a provider whose money ran out.
 */
export const LOOKS_EVERY = HOUR
export const LOOKS_WHILE_MENDED = 5 * MINUTE
export const MENDED_WITHIN = HOUR
/**
 * A provider whose money ran out is asked no longer than this whether some was added. Whoever adds money later than that does it to go on, with the app in
 * hand, and looking or starting something there reads it anew at once; so past a week nearly every question is one for nothing, put to somebody else's service.
 */
export const MONEY_AWAITED = 7 * DAY
/** The makers' short window is 5 hours long and had begun before the limit was met: by then it is over. */
export const LIMIT_WITHOUT_END = 5 * HOUR
/** Services come back in minutes. */
export const SERVICE_WITHOUT_END = 30 * MINUTE
/** A model's week can't be known: one try a day. */
export const MODEL_WITHOUT_END = DAY
/** A sign-in is said to end this much sooner than reported: a weekend to act in. */
export const SIGN_IN_ENDS_SOONER = 3 * DAY
/** From when on the isolated sessions' sign-in is said to end soon: a holiday lies inside it. */
export const SIGN_IN_ENDS_SOON = 14 * DAY

// ---- What is left of the allowance. Reading it opens the agent's own page, which takes about 10 s of a processor.

// When it is read: reading-due.ts.

/** The service counts the last reply first: after a limit was met, a window ended or the work came to rest. */
export const FIGURE_COUNTS_AFTER = 10 * SECOND
/** Nobody may be connected now and somebody in a while, which nothing tells: whether a reading is due is thought over again this often. */
export const FIGURE_THOUGHT_OVER = 5 * MINUTE

// ---- Hidden look-ups

/** To the box: twice what a program may take that only answers a question, and 5 s for the question about the folder, with one arrow lost (`TRUST_TIMINGS`). */
export const LOOK_UP_START = 25 * SECOND
/** From Enter to a page that can be read: one request of its own to its service, which it gives up itself or answers in seconds. */
export const LOOK_UP_READ = 15 * SECOND
/** The same list of models is given again for this long. */
export const MODELS_ANEW = 10 * MINUTE
/** A page that is only opened gets the last report for this long: reading one takes 20 s of a processor, and older problems would pass for today's. */
export const HEALTH_ANEW = 10 * MINUTE
/** Whoever mends something taps and gets a new one; but not sooner than this, three times as long as a reading takes. */
export const HEALTH_NOT_TWICE = MINUTE

/** A hidden program whose server has gone ends by itself: a server that was only restarted is back within seconds. */
export const HIDDEN_UNWATCHED = 2 * MINUTE

// ---- Signing in

/** Another device, a password manager and a second factor take 3 to 5 minutes; with one failure and a look for the phone, 10. */
export const SIGN_IN_LIFE = 15 * MINUTE
/** The page's address comes from the program alone: a slow start. */
export const SIGN_IN_PAGE_WAIT = 30 * SECOND
/** The service answers a code with one request; three times the slow way. */
export const SIGN_IN_CODE_WAIT = 30 * SECOND
/** Time to look up at the other phone. */
export const SIGN_IN_SHOWN = MINUTE
/** An answer waits this long for the first page, so that most people see it at once. */
export const SIGN_IN_FIRST_PAGE = 3 * SECOND
/** A made code and its mark are 40 letters and more; what is shorter than this was cut while copying. */
export const CODE_PART = 8

// ---- Going on

/** The makers' clocks and ours differ by seconds. */
export const GO_ON_AFTER_END = MINUTE
/** One session's first reply shows whether the wall is really gone. */
export const GO_ON_APART = 20 * SECOND
/** A night's sleep: a limit that ends at 11 in the evening is still served by a computer that is opened at 7. */
export const GO_ON_LATE = 8 * HOUR
/** One is the rule, two a coincidence; three times in an hour isn't getting anywhere. */
export const CIRCLE_TIMES = 3
export const CIRCLE_WITHIN = HOUR
/**
 * A start nobody asked for acts on what the person said last. By the same hour tomorrow they have slept over it and may have taken the project another way,
 * by hand or with another session: what ends later than that is asked about first.
 */
export const FAR_OFF = DAY
/** A weekend: stopped on Friday evening, sent on on Sunday. */
export const OFFER_FOR = 2 * DAY
/** The agent's file says within seconds that it took what was typed; a slow computer gets three times the slow way. */
export const TAKEN_WAIT = 30 * SECOND
/** The agent promised to go on itself: its own clock, and its first request after hours of waiting. */
export const AGENT_LATE = 3 * MINUTE
/**
 * A sign-in that was good renews itself for weeks. One that never was shows with the first request a session makes with it: ten that stood still go on one
 * after the other, and the last of them hears its no after the agent's own tries, 10 * 20 s + 3 min = 6 min 20 s. One that is lost sooner leads round.
 */
export const LOST_AGAIN = 10 * GO_ON_APART + AGENT_LATE
/** An Esc is answered by the agent's notice in its file at once; a loaded computer. */
export const ESC_ANSWERED = 5 * SECOND
/** A stopped session is looked at again: whoever sent it on at the computer finds that on the phone by the time they have sat down with it. */
export const LOOK_AT_STOPPED = 45 * SECOND
/** What was arranged is kept this long past its moment, so that a server that was off for a night still knows it. */
export const ARRANGED_FOR = DAY

// ---- Providers

/** The check is one small request; the slow way. */
export const KEY_WAIT = 10 * SECOND
/** Keys are 50 to 200; a signed token of a gateway can reach 2,000. The same number as other odd texts. */
export const KEY_LONGEST = 4_096
/** One line of a card, as an account's name. */
export const NAME_LONGEST = 36
/** A pause shorter than this is over before one has noticed and decided. A service that doesn't answer is let be as long. */
export const PAUSE_NOT_TOLD = 5 * MINUTE
/** What is left of a provider's money moves with each reply, and a reply seldom takes less: a younger figure is given as it is (PROTOCOL §6.10). */
export const CREDIT_ANEW = 30 * SECOND
/** In millionths of a dollar. An agent sends some 20,000 tokens with its first word: at a dollar for a million, a small model's price, this much. Less buys no reply. */
export const NO_CREDIT = 20_000
/** A provider's answer about its key or its models: a catalogue of 500 models with their prices has 2 MB. */
export const PROVIDER_ANSWER = 8 * 1024 * 1024
/**
 * In points of a hundred. A window's figure that falls by less within the same window isn't shown to fall. Believed too readily, it wavers and the person
 * trusts none of it; too late, a window the maker emptied early shows as used until its end, a week perhaps, and they wait for nothing. Less than a tenth
 * changes nobody's plan, and shown too full by that much it only has them stop a little early.
 */
export const FALL_BELIEVED = 10
/** What a search gives of a provider's catalogue: three screens. Whoever hasn't found theirs by then types one letter more. */
export const MODELS_SHOWN = 30

// ---- Several accounts

/** One screen of ten rows. */
export const ACCOUNTS_MOST = 10
/** One line of a card. */
export const ACCOUNT_NAME_LONGEST = 36

/** Asking starts a program: at most this often while a page is open, else hourly; a sign-in lasts weeks. */
export const ACCOUNTS_ASKED_ANEW = 10 * SECOND
export const ACCOUNTS_ASKED_EVERY = HOUR
/** A yes of the isolated sessions' sign-in holds for the starts of this long: several at once ask only once, and asking starts a container. */
export const ISOLATED_GOOD_FOR = 10 * MINUTE
/** A sign-out asks the maker's service to forget the sign-in. */
export const SIGN_OUT_WAIT = 30 * SECOND

// ---- The activity report

/**
 * Between two lines of a turn the file says nothing, and the report has to guess: was that work, or did the computer sleep? Up to these it counts, and
 * what is beyond them doesn't. Set too low, real work is missing from the figure; set too high, a night with the lid closed becomes the longest day.
 * After words of the person or a result the maker's model is at it, and `answer` allows for one that thinks long. A `step` is a program on this
 * computer, which may be a build of the whole project; one that runs longer than an hour is rarer than a lid closed for longer than an hour, and of a night
 * of eight hours no more than one hour can then be taken for work.
 */
export const SILENCE = { answer: 5 * MINUTE, step: HOUR }
/** The whole weeks before a fortnight from which the app finds the usual one : a quarter of a year. */
export const WEEKS_BEFORE = 12
/** The projects one list still shows. */
export const PROJECTS_SHOWN = 20
// Unasked, the conversations are counted for two reasons only: an agent deletes its records after weeks (Claude Code after 30 days, Codex
// never), and how long the agents waited is known to this server alone until it is counted, so it would go with a restart.

/** After the last agent came to rest: then nothing is half told, and a computer is restarted when nothing works on it. A pause ends sooner. */
export const COUNTED_AT_REST = 15 * MINUTE
/** Where they never all rest. Far less than the weeks a record lives, so that no day is lost even over a computer that sleeps a week. */
export const COUNTED_AT_LEAST = DAY
/** How far below its folder an agent puts a conversation: year, month, day, and helpers' files one deeper than usual. */
export const CONVERSATION_DEPTH = 4

/** How long until something is looked at again that somebody may be mending since that moment; `undefined`: nothing is to be mended. */
export const nextLook = (since: number | undefined, now: number): number => (since !== undefined && now - since < MENDED_WITHIN ? LOOKS_WHILE_MENDED : LOOKS_EVERY)
