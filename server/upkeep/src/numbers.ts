/**
 * Every number this part chose, once, with its reason. A number in a sentence a person reads is made from here.
 */
export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const KB = 1_000
export const MB = 1_000_000
export const GB = 1_000_000_000

// ---- The server's own release ----

/** Three looks a day reach everybody within a working day and are 3 of the 60 requests an hour GitHub allows an address without a key. */
export const RELEASE_LOOK = {
  firstMs: 10 * MINUTE,
  everyMs: 8 * HOUR,
  /** Each look comes a random part of this later, so that not every server asks in the same second. */
  spreadMs: HOUR,
} as const
/** A passing fault is over in an hour, a night's in 8 hours; a release that fails four times over a day and a half is broken. */
export const RELEASE_RETRY_MS: readonly number[] = [HOUR, 8 * HOUR, DAY]
/** A start takes under 10 s on a small computer; reading a year of conversations anew under a minute. */
export const RELEASE_PROOF_MS = 2 * MINUTE
/** How often the guard looks whether the new version has shown itself: a fraction of a start, and nothing for the processor. */
export const PROOF_LOOK_MS = 100
/** The server's archive has some 18 MB (its parts packed here, 2026-12-30). A server that is told less than a later release has can never fetch that one; one that is told more only gives a wrong file more of its disk for some minutes. So: far above. */
export const SERVER_ARCHIVE_MOST = 300 * MB
/** The phone app has some 9 MB as it is released (`app/NUMBERS.md`). Far above, for the same reason. */
export const APP_FILE_MOST = 200 * MB
/** Program text packs to a quarter and lies beside its archive while it is unpacked: five times the archive. */
export const ROOM_FOR_RELEASE = 5
/** What GitHub says of a release is some kilobytes; the manifest has at most 60 files. */
export const RELEASE_ANSWER_MOST = 2 * MB
/** A page of 50 releases with 20,000 characters each, and the rest of what GitHub says of them. */
export const NOTES_ANSWER_MOST = 8 * MB
/** An answer of some kilobytes: whoever hasn't given it after this won't. */
export const RELEASE_ANSWER_MS = 30 * SECOND
/** The largest file a release has for a server at 1 Mbit/s, with some to spare. */
export const RELEASE_FILE_MS = 40 * MINUTE
/** From GitHub's page to where its files lie are one or two steps. */
export const REDIRECTS_MOST = 5

/** Phones are to hear of a file the owner placed within 10 seconds: two looks in that time, as a file still being copied is read at the second. */
export const APP_PLACED_EVERY_MS = 5 * SECOND

/** Half a year of versions, eight pages each. */
export const NOTES = { most: 20, chars: 20_000, /** More than is shown, so that somebody on an older version still sees what came since. */ kept: 50 } as const
/** Read again when somebody asks an hour later; releases come days apart. */
export const NOTES_FRESH_MS = HOUR
/** An app waits 10 seconds for an answer; what is kept is said before that. */
export const NOTES_ANSWER_MS = 7 * SECOND

// ---- The agents and Copilot (the same section) ----

/** The same three looks a day as for its own release. */
export const AGENT_LOOK_EVERY_MS = RELEASE_LOOK.everyMs
/** By hand at most once in this time: the makers' places aren't asked for every tap. */
export const AGENT_LOOK_BY_HAND_MS = MINUTE
/** Whoever is still in the conversation writes within 5 minutes. */
export const QUIET_MS = 5 * MINUTE
/** Whether it is quiet is looked at while an update waits: nobody notices half a minute more. */
export const QUIET_LOOK_MS = 30 * SECOND
/** A weekend's work and a day. */
export const WAITING_TOLD_MS = 3 * DAY
/** An update takes 1 to 2 minutes; five times that. */
export const OWN_UPDATER_REST_MS = 10 * MINUTE
/** An update takes 1 to 2 minutes: a start that waits longer goes on without. */
export const START_WAITS_MS = 2 * MINUTE
/** A login shell needs under 2 s. */
export const SHELL_ANSWERS_MS = 10 * SECOND
/** `--version` answers in under 3 s, Copilot's first in a new cache after unpacking 380 MB (recorded). */
export const VERSION_ANSWERS_MS = 20 * SECOND
/** The makers' published places answer in under a second. */
export const NEWEST_ANSWERS_MS = 15 * SECOND
/** An update takes 1 to 2 minutes, on a slow line ten: whoever hasn't ended after this never will. */
export const UPDATER_MOST_MS = 15 * MINUTE
/** The output is read by somebody who waits: once a second is as good as at once. */
export const UPDATER_WATCH_MS = SECOND
/** Lines of an updater's output kept: more than one ever printed. */
export const UPDATER_LINES = 2_000
/** One line of it, in characters. */
export const UPDATER_LINE_CHARS = 500
/** What is read of it at once. */
export const UPDATER_OUTPUT_MOST = 1 * MB
/** An app waits 10 seconds for an answer; what is known is said before that. */
export const ANSWER_WITHIN_MS = 7_500
/** A program file is searched for its two marks in pieces of this size: 260 MB in well under a second. */
export const MARK_PIECE = 4 * MB
/** The first piece of a script says that it is one; Visual Studio Code's launcher has at most 16 MB. */
export const LAUNCHER_MOST = 16 * MB

/** The report on an agent's health is read again when its page is opened after this: a reading takes 20 s of a processor, and what it says changes slowly. */
export const HEALTH_FRESH_MS = 10 * MINUTE
/** By hand it is read whatever its age, since whoever mends something looks at once, but not again within this: three times as long as a reading takes. */
export const HEALTH_BY_HAND_MS = MINUTE

/** Asked about one process, `ps` answers in some 10 ms; `pmset`, asked for the battery alone, has as little to look up. */
export const PROCESS_ANSWERS_MS = 5 * SECOND

// ---- Logs ----

/** The contract's (STORAGE §2.6): at 2 MB on a busy day the four full files hold some three weeks, and all five 50 MB at the most. */
export const SERVER_LOG = { bytes: 10 * MB, files: 5 } as const
/** A fault that shows now and then shows within a day of ordinary use. */
export const DEBUG_LOG_FOR_MS = DAY
/** A day's debug log at 50 lines a minute and 70 bytes. */
export const APP_LOG_BYTES = 5 * MB
/** The log's size is looked at while it is on: once a minute is as often as anybody reads it. */
export const DEBUG_SIZE_EVERY_MS = MINUTE

// ---- The agents' setup (this part's own) ----

/** What is agreed to is shown whole: about five screens of a phone. Nobody reads more before a yes. */
export const SETUP_SHOWN_MOST = 4_000
/** The files change by hand or by the agent: on the page within a few seconds. */
export const SETUP_LOOK_MS = 3 * SECOND
/** A folder's files are looked at for an hour after its page was read. */
export const SETUP_FOLDER_FOR_MS = HOUR
/** Far more than any settings file; the writers of these files read no larger one either. */
export const SETTINGS_FILE_MOST = 4 * MB
/** Claude Code keeps every project's history in this one file, and it grows for years. */
export const STATE_FILE_MOST = 50 * MB
/** All plugins' options together: what comes later is on the next page. */
export const PLUGIN_OPTIONS_MS = 4 * SECOND
/** One plugin's options, asked of Claude Code's own command. */
export const PLUGIN_COMMAND_MS = 15 * SECOND
/** Codex's own server answers from memory; the page doesn't wait longer for it. */
export const CODEX_LIST_MS = 3 * SECOND
/** A reading that came too late for who asked is kept this long for the next look. */
export const LATE_KEPT_MS = MINUTE
/** What a session said of an MCP server is news this long; then only the files count. */
export const TOOL_STATE_FOR_MS = 5 * MINUTE

// ---- The battery ----

/** The middle one passes over a short burst of work. Nobody plans by the minute. */
export const BATTERY = { everyMs: MINUTE, overMs: 10 * MINUTE, saidAfterMs: 5 * MINUTE, stepMinutes: 10 } as const

// ---- Speaking (length; rate of a take are the contract's) ----

/** Two people with two devices each. */
export const SPEECH_TAKES_MOST = 4
/** Five a second are felt as flowing. */
export const QUICK_READING_MS = 200
/** Recognisers read stretches of up to 30 s best from 15 s on. */
export const CAREFUL_FROM_MS = 15 * SECOND
/** What was spoken while the channel opened, and a second. */
export const SOUND_AHEAD_MS = 4 * SECOND
/** Without a sound for this long nobody is speaking. */
export const NO_SOUND_MS = 30 * SECOND
/** A model of a gigabyte is read in 2 s; after this the app hands over, and the server says why. */
export const READY_WITHIN_MS = 3 * SECOND
/** 5 s are the longest final reading on a small computer. */
export const FINISHED_WITHIN_MS = 5 * SECOND
/** Between two messages of one sitting lie minutes. */
export const LISTENER_RESTS_AFTER_MS = 10 * MINUTE
/** While it is fetched, how far it has come is told once a second (PROTOCOL §11.6). */
export const FETCH_TOLD_EVERY_MS = SECOND
/** A recogniser that starts after this server, or goes away, is noticed within this. */
export const FOUND_LOOK_EVERY_MS = 5 * MINUTE

// ---- The setup pages ----

/** An agent's own command (`claude plugin install …`) fetches from the network. */
export const AGENT_COMMAND_MS = MINUTE
/** What it prints is cut here: more than anybody reads. */
export const PROGRAM_OUTPUT_MOST = MB

/** `3 days`, `5 minutes`, `1 hour`: a time in a sentence, made from its number. */
export function spell(ms: number): string {
  const [n, unit] = ms % DAY === 0 ? [ms / DAY, "day"] : ms % HOUR === 0 ? [ms / HOUR, "hour"] : ms % MINUTE === 0 ? [ms / MINUTE, "minute"] : [ms / SECOND, "second"]
  return `${n} ${unit}${n === 1 ? "" : "s"}`
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen"]
/** A small number as a word. */
export const inWords = (n: number): string => WORDS[n] ?? String(n)
export const capital = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1)

/** `240 MB`, `2.6 GB`: a size in a sentence. */
export function spellBytes(n: number, round: (x: number) => number = Math.round): string {
  if (n >= GB) return `${round((n / GB) * 10) / 10} GB`
  return `${Math.max(1, round(n / MB))} MB`
}
