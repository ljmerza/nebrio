/**
 * How long and how many of each file the server keeps, with the reason. What another piece counts by itself stands there
 * (`files/src/values.ts`, `box/src/values.ts`); those marked "for" are read here by the piece that fills the file.
 */
import { DAY, HOUR, MINUTE, SECOND } from "./clock.ts"

// Sending once
/** An answer, and a message's id. A week without signal, and a day more than the app repeats blindly. */
export const REMEMBERED_FOR = 8 * DAY

// Sessions
/** Where a conversation went. Three times the 30 days conversations stay in the app, so every link it could hold leads on. */
export const REDIRECT_FOR = 90 * DAY
/** A conversation counts as open when the computer restarts. A sitting: whoever wrote there within it was still at that work. */
export const OPEN_FOR = 3 * HOUR
/** A session cut off by a restart stays listed. Longer than the usual holiday away from the computer. */
export const COMPUTER_WENT_DOWN_FOR = 14 * DAY
/** Sessions cut off by a restart. Three screens of ten cards; the rest is in the history. */
export const COMPUTER_WENT_DOWN_MOST = 30
/** An outcome already told. Whoever looks once a week isn't told old news as new. */
export const REPORTED_FOR = 7 * DAY
/** Who started a session, after it left the list: what has ended stands under it for the whole of the last month, which is a heading of its own there. Fifty a day are 200 kB. */
export const STARTED_BY_FOR = 31 * DAY
/** Refused calls. Whoever looks once a week still sees them. */
export const REFUSED_FOR = 7 * DAY
/** Refused calls of one session. Five screens of ten; an agent refused more often does the same thing again. */
export const REFUSED_MOST = 50
/** Messages an app sent that the chat knows again. */
export const SENT_MESSAGES_MOST = 500
/** Messages for later that went. Whoever looks once a week still finds what became of them. */
export const LATER_SENT_FOR = 7 * DAY
/** What a session used, after it was last seen. A week, as whoever looks once a week expects. */
export const SESSION_USE_FOR = 7 * DAY

// What a session set going and waits for
/** Announced work of one session that runs. Four times the dozen builders that a large build starts. */
export const ANNOUNCED_MOST = 50
/** For: begun in an hour in one session. Each of those that run replaced four times, a quarter of an hour apiece. */
export const ANNOUNCED_AN_HOUR = 200
/** Announced work of one session that has ended. As many as may run, so that a whole build can be read when it is over. */
export const ANNOUNCED_ENDED_MOST = 50
/** The same, after its end. The list shows what ended for a day at the most. */
export const ANNOUNCED_ENDED_FOR = DAY
/** Between two writes for a script's words alone. As often as processes are looked at: a stop loses no more than one look would. */
export const SAID_WRITTEN_EVERY = 10 * SECOND
/** What the person said does or doesn't count. Four new commands a week make 200 in a year. */
export const COUNT_WORDS_MOST = 200

// Going on after a limit
/** For: an arrangement to go on. A limit that ends within the day is what it waits for. */
export const ARRANGEMENT_FOR = DAY
/** For: the offer to go on. A weekend: stopped on Friday evening, sent on on Sunday. */
export const OFFER_FOR = 2 * DAY
/** Which sessions went on after a sign-in. As long as the arrangements it settles. */
export const SIGN_IN_ROUND_FOR = DAY
/** Going on again and again within this time is going round in circles, so a time it went on is known as long as that. */
export const CIRCLE_WITHIN = HOUR
/** For: how many times within it. One is the rule, two a coincidence. */
export const CIRCLE_TIMES = 3

// Changes and updates
/** Changes to an agent's setup that can be undone: two screens of ten. */
export const SETUP_CHANGES_MOST = 20
/** What was updated, for each program: two months of updates every third day. */
export const UPDATES_MOST = 20

// Schedules
/** An ended schedule stays listed. Longer than the usual holiday. */
export const ENDED_SCHEDULE_FOR = 14 * DAY

// Files in and out
/** For: logs an app sent. A fault is looked into within days. */
export const APP_LOG_FOR = 14 * DAY
/** For: of one device; at 5 MB each that is 50 MB. */
export const APP_LOGS_MOST = 10
/** For: how many a device may send in an hour. A failed one, a better one, and some to spare. */
export const APP_LOGS_AN_HOUR = 6

// Isolated sessions
/** A start that couldn't begin. A day has every hour in which the person looks. */
export const COULD_NOT_START_FOR = DAY
/** A ticket nobody used. An errand: the longest a person takes to come back to a question the go-between waits behind. */
export const TICKET_UNUSED_FOR = 15 * MINUTE
/** A turned call and its record, after its session ended. As the copy, whose work the record speaks of. */
export const TURNED_FOR = 7 * DAY
/** Turned calls in all: seventy helpers a day for a week. */
export const TURNED_MOST = 500
/** Sessions a command started, ended ones. Five screens of ten. */
export const COMMANDS_ENDED_MOST = 50
/** Finishing by itself, where nothing was kept of what was said: five minutes to notice and two to five to write. */
export const FINISH_AFTER_MINUTES = 10
/** The most minutes an agent may start one with, as the program begins: half a working day. */
export const AGENTS_MINUTES_AT_FIRST = 240
/** The same when nobody's word for more holds: a task a person would describe in a few lines. */
export const AGENTS_MINUTES_NARROW = 30

// Every file
/** Damaged ones kept beside: the one that matters, and two from trying to mend it. */
export const DAMAGED_KEPT = 3
/** A connection is written down at most this often: which day a device was there is all anybody asks. */
export const LAST_CONNECTED_EVERY = DAY

// The server's certificate
/** For: how long it lasts. Longer than a computer is kept, so nobody pairs again while it lives. */
export const SERVER_CERTIFICATE_YEARS = 15
/** For: the next one is made and announced this long before the end: a device seen once in two years learns of it. */
export const NEXT_CERTIFICATE_YEARS_BEFORE = 2
/** For: the next one is used this long before the end: time to notice that a switch went wrong while the old one still counts. */
export const NEXT_CERTIFICATE_USED_BEFORE = 30 * DAY

/** For: the sign-in's page, remembered while the sign-in may stand. An errand with another device. */
export const SIGN_IN_PAGE_FOR = 15 * MINUTE
