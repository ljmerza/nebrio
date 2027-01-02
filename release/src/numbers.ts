/** Every number the release chose, once, with its reason. */

/** The program's exit codes (PROTOCOL §10.7); 64 is EX_USAGE of sysexits.h. */
export const EXIT = { well: 0, wrong: 1, usage: 64 } as const

/** The second and third part of a version stay below it, or two versions would share one Android code (DESIGN §11.2). */
export const PART_BELOW = 1_000
/** What a server shows of one release's notes (`notes[].markdown`): the rest would be cut off. */
export const NOTES_MOST = 20_000
/** What a server takes at most of its archive and of the phone app (`server/upkeep/src/numbers.ts`; a test compares them): larger ones would be published and never fetched. */
export const SERVER_ARCHIVE_MOST = 300_000_000
export const APP_FILE_MOST = 200_000_000

/** The code host answers a question within a second; whoever hasn't after this won't. */
export const ANSWER_MS = 30_000
/** The largest file, 200 MB, from the build service at 5 Mbit/s; it usually has a hundred times that. */
export const UPLOAD_MS = 6 * 60_000
/** Of what the code host says to a refusal: its sentence and the link beside it, two or three lines of a log. */
export const SAID_MOST = 300
/** The most the code host gives on one page of a list. */
export const PAGE = 100
/** A service restarts within seconds; the guard of an update has nothing else to wait for in a try. */
export const TRY_PROOF_MS = 10_000
