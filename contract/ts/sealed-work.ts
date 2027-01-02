/**
 * Isolated ("sealed") sessions, more of them: how many a command may have running, the line of those
 * that wait for a place, the work one leaves when it ends, reading what one that worked on a copy did, and bringing that
 * into the real folder. The app's side is `nebrio.model.sealed` (`SealedWork.kt`).
 */
import { obj, str, int, bool, open, arr, each, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type SessionId, type ShortText } from "./common.ts"
import { readCommitItem, readIncomplete, type ChangeHow, type CommitItem, type Incomplete } from "./changes.ts"
import { readStartedBy, type StartedBy } from "./sealed.ts"
import { readSealedLess, type SealedLess } from "./reach.ts"
import { readPullRequest, type PullRequest } from "./isolated.ts"

// ---------------------------------------------------------------------------------------------------------------------
// How many at once, and the line (§1.1, §1.2).

/** The places the slider stops at, in order; after the last comes "no limit". A server takes no other number. */
export const SEALED_PLACES = [1, 3, 5, 10] as const

/** How many sessions started by a command may run at once. `no_limit` is a choice, never "not known". */
export type SealedLimit = { kind: "up_to"; count: number } | { kind: "no_limit" }
export const readSealedLimit: Reader<SealedLimit | Unrecognised<string>> = union("kind", {
  up_to: obj({ kind: lit("up_to"), count: int({ min: 1, max: 1000 }) }),
  no_limit: obj({ kind: lit("no_limit") }),
} as never)

/** One start that waits for a place. */
export interface SealedWaiting {
  /** Made by the server when it joined the line. The session it becomes has its own id (`starting`). */
  waitId: string
  /** 1 is next. Entries that couldn't start have no place, nor those that wait for the internet to be turned on: they hold up nobody. */
  place?: number
  /** The first words of its task: whoever wrote them, not the program. */
  name: ShortText
  folder: string
  /** The most it may run. Absent: it has no end by time, which only a person can ask for (PROTOCOL §11.13). */
  minutes?: number
  onCopy: boolean
  /** What it will reach less than an ordinary one. Absent: nothing was taken away. */
  less?: SealedLess
  startedBy: StartedBy | Unrecognised<string>
  joinedAt: At
  state:
    /**
     * `for`: what it waits for. Absent: a place. `memory`: the computer's isn't enough for one more now; `room`: too little is free on the disk;
     * `internet`: it needs the internet, and that is off for isolated sessions here (`isolated_internet`). It stays until that is on, or it is taken out.
     */
    | { kind: "waiting"; for?: "internet" | "memory" | "place" | "room" | Unlisted }
    /** Its place came free; the session is being made. */
    | { kind: "starting"; since: At; sessionId?: SessionId }
    /**
     * Its turn came and it couldn't begin; the next one took the place. Listed for a day, or until taken out. `internet_off`: an
     * agent asked for it with the internet, and the person has said since that none has it. `not_shut`: as the refusal.
     * `choice_gone`: a preset, list or place it was to have isn't there for it any more. `answer_in_app`: the agent has a question of its
     * own for isolated sessions, or of this folder, that a person has to answer in the app first.
     */
    | { kind: "could_not_start"; why: "answer_in_app" | "asker_gone" | "choice_gone" | "folder_gone" | "internet_off" | "not_ready" | "not_shut" | "turned_off" | "other" | Unlisted; says: string; at: At }
    | Unrecognised<string>
}
export const readSealedWaiting: Reader<SealedWaiting> = obj(
  {
    waitId: str({ min: 1, max: 64 }),
    name: readShortText,
    folder: str({ max: 4096 }),
    onCopy: bool(),
    startedBy: readStartedBy,
    joinedAt: readAt,
    state: union("kind", {
      waiting: obj({ kind: lit("waiting") }, { for: open(["internet", "memory", "place", "room"] as const) }),
      starting: obj({ kind: lit("starting"), since: readAt }, { sessionId: str({ max: 128 }) }),
      could_not_start: obj({ kind: lit("could_not_start"), why: open(["answer_in_app", "asker_gone", "choice_gone", "folder_gone", "internet_off", "not_ready", "not_shut", "turned_off", "other"] as const), says: str({ max: 500 }), at: readAt }),
    } as never),
  },
  { minutes: int({ min: 1, max: 240 }), place: int({ min: 1 }), less: readSealedLess },
) as Reader<SealedWaiting>

/** The whole line, sent whole. */
export interface SealedLineState {
  /** Sessions started by a command that hold a place now. May be more than the limit: lowering it ends nothing. */
  running: number
  /** In the order they will begin, then those that couldn't start. */
  waiting: SealedWaiting[]
}
/** At most this many wait; a start past that is refused `too_large`, `limitUnit: "waiting"`. */
export const MAX_SEALED_WAITING = 20
export const readSealedLineState: Reader<SealedLineState> = obj({ running: int({ min: 0 }), waiting: each(readSealedWaiting, { max: 100 }) }) as Reader<SealedLineState>

// ---------------------------------------------------------------------------------------------------------------------
// The copy a session works on, and the work it leaves (§1.3).

/** Present when the session works on a copy the server made of a repository, not on the real folder. */
export interface SealedCopy {
  /** The real folder, resolved. Work is brought there and nowhere else. */
  real: string
  /** The commit the copy began at (full id), and the branch the real folder was on then. */
  beganAtCommit: string
  beganOnBranch?: string
  /** The copy is thrown away then. Absent while the session still runs, and with `isolated_kept`: it is kept until somebody throws it away. */
  keptUntil?: At
  /** The work was brought into the real folder (the last time, when more than once). */
  brought?: { at: At; how: "branch" | "on_top" | Unlisted; branch?: string }
  /** Its work was pushed to the place the code is kept at (the last time, when more than once). */
  pushed?: { at: At; host: string; branch: string; commit: string; pull?: PullRequest }
}
export const readSealedCopy: Reader<SealedCopy> = obj(
  { real: str({ max: 4096 }), beganAtCommit: str({ min: 40, max: 64 }) },
  {
    beganOnBranch: str({ max: 255 }),
    keptUntil: readAt,
    brought: obj({ at: readAt, how: open(["branch", "on_top"] as const) }, { branch: str({ max: 255 }) }),
    pushed: obj({ at: readAt, host: str({ max: 260 }), branch: str({ max: 255 }), commit: str({ min: 40, max: 64 }) }, { pull: readPullRequest }),
  },
) as Reader<SealedCopy>

/** What became of work not committed when the session ended. Absent: not ended, or not looked at yet. */
export type LeftWork =
  /** Everything was committed, or nothing was changed. */
  | { kind: "nothing_left" }
  /** Kept as a patch: `sealed.patch.open` fetches it until `keptUntil`. */
  /** `leftOut`: closed files that aren't in it, by name; they stay in the copy. */
  | { kind: "kept"; files: number; bytes: number; at: At; keptUntil: At; leftOut?: string[] }
  /** It worked in the real folder: what it didn't commit is lying there, and nothing is thrown away. */
  | { kind: "in_folder"; files: number }
  /** There was some and it couldn't be kept. Never shown as nothing left. */
  | { kind: "not_kept"; why: "disk_full" | "too_large" | "unreadable" | Unlisted; says: string }
export const readLeftWork: Reader<LeftWork | Unrecognised<string>> = union("kind", {
  nothing_left: obj({ kind: lit("nothing_left") }),
  kept: obj({ kind: lit("kept"), files: int({ min: 1 }), bytes: int({ min: 1 }), at: readAt, keptUntil: readAt }, { leftOut: arr(str({ max: 4096 }), { max: 50 }) }),
  in_folder: obj({ kind: lit("in_folder"), files: int({ min: 1 }) }),
  not_kept: obj({ kind: lit("not_kept"), why: open(["disk_full", "too_large", "unreadable"] as const), says: str({ max: 500 }) }),
} as never)

/** A question of the agent program's own that nobody chose an answer to: the program's safe choice was taken (§1.5). */
export interface AnsweredAlone {
  /** The program's words, guarded. */
  question: ShortText
  choice: ShortText
  at: At
  /** `beforehand`: known, answered by the setting that changes nothing; `after_waiting`: told to the person, two minutes passed. */
  how: "after_waiting" | "beforehand" | Unlisted
}
export const readAnsweredAlone: Reader<AnsweredAlone> = obj({
  question: readShortText,
  choice: readShortText,
  at: readAt,
  how: open(["after_waiting", "beforehand"] as const),
}) as Reader<AnsweredAlone>

// ---------------------------------------------------------------------------------------------------------------------
// Reading what it did (§1.4).

/** Why a file comes first and is marked. Fixed words from the server; `rule` is the project's own line. */
export interface WorkMark {
  /**
   * `protected`: the project's list names it. `runs_at_the_place`: where the code is kept runs it by itself once it is pushed.
   * `picture_taken`: from the session's own browser. The rest as `Finding.kind`: it would make the person's own tools run something.
   */
  kind: "agents_read" | "link_out" | "more_rights" | "picture_taken" | "protected" | "runs_at_the_place" | "runs_by_itself" | Unlisted
  says: string
  rule?: string
}
export const readWorkMark: Reader<WorkMark> = obj(
  { kind: open(["agents_read", "link_out", "more_rights", "picture_taken", "protected", "runs_at_the_place", "runs_by_itself"] as const), says: str({ max: 300 }) },
  { rule: str({ max: 500 }) },
) as Reader<WorkMark>

export interface WorkFile {
  path: string
  how: ChangeHow | Unlisted
  from?: string
  /** Absent when not counted; never 0 for "not known". */
  added?: number
  removed?: number
  binary: boolean
  /** A closed file: only that it changed is said, and it is never brought. */
  closed: boolean
  /** All of its change is in the commits; false: some of it isn't committed. */
  committed: boolean
  /** Empty: nothing special about it. */
  marks: WorkMark[]
}
export const readWorkFile: Reader<WorkFile> = obj(
  { path: str({ max: 4096 }), how: open(["changed", "made", "moved", "removed"] as const), binary: bool(), closed: bool(), committed: bool(), marks: arr(readWorkMark, { max: 8 }) },
  { from: str({ max: 4096 }), added: int({ min: 0 }), removed: int({ min: 0 }) },
) as Reader<WorkFile>

/** The project's list of what must not be changed, as it was when the session began. */
export type ProtectedList =
  | { kind: "read"; rules: number }
  /** There was no such file then. */
  | { kind: "none" }
  /** There was one and it couldn't be read: every file is then marked `protected`. Never shown as none. */
  | { kind: "unreadable"; says: string }
export const readProtectedList: Reader<ProtectedList | Unrecognised<string>> = union("kind", {
  read: obj({ kind: lit("read"), rules: int({ min: 0 }) }),
  none: obj({ kind: lit("none") }),
  unreadable: obj({ kind: lit("unreadable"), says: str({ max: 300 }) }),
} as never)

/** The real folder against where the copy began. */
export interface RealFolderNow {
  folder: string
  state:
    /** At the commit the copy began at, with nothing uncommitted in the files the work touches. */
    | "as_it_was"
    /** It has commits the copy doesn't know, none in the same files. */
    | "moved_on"
    /** It has changes, committed or not, in files the work changes too. */
    | "gone"
    | "same_files"
    /** Couldn't be told: treated as `same_files`, never as `as_it_was`. */
    | "cannot_tell"
    | Unlisted
  branch?: string
  /** Commits there since the copy began, when counted. */
  commitsSince?: number
  /** The files both changed, at most 100; `sameFilesTotal` counts all. */
  sameFiles: string[]
  sameFilesTotal: number
  /** Changes whenever anything above does: a request that brings work names the one the person saw. */
  mark: string
}
export const readRealFolderNow: Reader<RealFolderNow> = obj(
  {
    folder: str({ max: 4096 }),
    state: open(["as_it_was", "cannot_tell", "gone", "moved_on", "same_files"] as const),
    sameFiles: arr(str({ max: 4096 }), { max: 100 }),
    sameFilesTotal: int({ min: 0 }),
    mark: str({ min: 1, max: 128 }),
  },
  { branch: str({ max: 255 }), commitsSince: int({ min: 0 }) },
) as Reader<RealFolderNow>

/** `sealed.work.read`: all it changed since it began. */
export interface SealedWork {
  sessionId: SessionId
  readAt: At
  copy: SealedCopy
  /** Oldest first, at most 200. */
  commits: CommitItem[]
  commitsTotal: number
  /** Marked ones first, then by path. At most 2,000; `filesTotal` counts all. */
  files: WorkFile[]
  filesTotal: number
  protectedList: ProtectedList | Unrecognised<string>
  real: RealFolderNow
  /** Binds bringing to what was seen (PROTOCOL.md §11.2): one SHA-256 (hex) over everything that would come. */
  digest: string
  /** Present when the look stopped before the end: nothing can then be brought. */
  incomplete?: Incomplete
}
export const readSealedWork: Reader<SealedWork> = obj(
  {
    sessionId: str({ max: 128 }),
    readAt: readAt,
    copy: readSealedCopy,
    commits: arr(readCommitItem, { max: 200 }),
    commitsTotal: int({ min: 0 }),
    files: arr(readWorkFile, { max: 2000 }),
    filesTotal: int({ min: 0 }),
    protectedList: readProtectedList,
    real: readRealFolderNow,
    digest: str({ min: 64, max: 64 }),
  },
  { incomplete: readIncomplete },
) as Reader<SealedWork>

// ---------------------------------------------------------------------------------------------------------------------
// Bringing it into the real folder (§1.4).

export type BringHow =
  /** Laid on top of the real folder as changes nobody has committed, without the files in `leaveOut`. */
  | { kind: "on_top"; leaveOut: string[] }
  /** A new branch at the commit the copy began at, with its commits and one more for what wasn't committed. Nothing is checked out. */
  | { kind: "branch"; name: string }
export const readBringHow: Reader<BringHow | Unrecognised<string>> = union("kind", {
  on_top: obj({ kind: lit("on_top"), leaveOut: arr(str({ max: 4096 }), { max: 2000 }) }),
  branch: obj({ kind: lit("branch"), name: str({ min: 1, max: 200 }) }),
} as never)

export interface Brought {
  how: "branch" | "on_top" | Unlisted
  branch?: string
  files: number
  commits: number
  /** Closed files and those left out: not brought, by name (at most 100). */
  notBrought: string[]
  at: At
}
export const readBrought: Reader<Brought> = obj(
  { how: open(["branch", "on_top"] as const), files: int({ min: 0 }), commits: int({ min: 0 }), notBrought: arr(str({ max: 4096 }), { max: 100 }), at: readAt },
  { branch: str({ max: 255 }) },
) as Reader<Brought>

// ---------------------------------------------------------------------------------------------------------------------
// What new sessions are told (§1.6).

/** `always`: work for a sub-agent is done in an isolated session instead, with the owner's standing yes. */
export type IsolatedNote = "always" | "may_offer" | "not_told"
export const isolatedNotes = ["always", "may_offer", "not_told"] as const

export type { At }
