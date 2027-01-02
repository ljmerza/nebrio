/**
 * What an agent changed: the files a session itself changed, everything not committed in its folders
 * whoever did it, the commits made while it ran, and one file's comparison at a time. The app's side is
 * `nebrio.model.changes`.
 *
 * How it is looked at (DESIGN.md §9.1, SAFETY.md NS-1…NS-4): the server reads the repository's own files itself, read
 * only. It never runs `git` or anything a folder names (hooks, pagers, filters, file-watching helpers, a submodule's own
 * settings), never writes into the repository (not even its index), gives up within its time budget, and says what it
 * left out. A look that stopped early is `incomplete` and is never shown as "nothing changed".
 */
import { obj, str, int, bool, open, arr, each, lit, union, nullable, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type SessionId, type ShortText, fileWhys, type FileWhy } from "./common.ts"

/** Whose changes: a session's (with the folders it worked in), or a project folder's. */
export type ChangesTarget = { kind: "session"; sessionId: SessionId } | { kind: "folder"; folder: string }
export const readChangesTarget: Reader<ChangesTarget | Unrecognised<string>> = union("kind", {
  session: obj({ kind: lit("session"), sessionId: str({ max: 128 }) }),
  folder: obj({ kind: lit("folder"), folder: str({ max: 4096 }) }),
} as never)

/** How a file changed. `made` covers files git doesn't track yet. */
export type ChangeHow = "changed" | "made" | "moved" | "removed"
const howWords = ["changed", "made", "moved", "removed"] as const

/** The repository a folder belongs to, as far as it could be read. */
export interface RepoFacts {
  /** The branch checked out; absent when none is (a detached head: then `head` says where). */
  branch?: string
  /** Short id of the commit checked out. */
  head: string
  /** The branch is the repository's main one (what its remote calls its head, else `main` or `master`). */
  isMain: boolean
  /** The folder is a worktree of another repository's (not its first working copy). */
  worktree: boolean
  /** What the branch follows and how far apart they are, by the commits already on this computer (nothing is fetched). */
  upstream?: { name: string; ahead: number; behind: number }
  /** Lines not committed (staged or not), as far as counted. Absent when the look was cut short before counting. */
  uncommittedLines?: { added: number; removed: number }
}
export const readRepoFacts: Reader<RepoFacts> = obj(
  { head: str({ max: 64 }), isMain: bool(), worktree: bool() },
  {
    branch: str({ max: 255 }),
    upstream: obj({ name: str({ max: 255 }), ahead: int({ min: 0 }), behind: int({ min: 0 }) }),
    uncommittedLines: obj({ added: int({ min: 0 }), removed: int({ min: 0 }) }),
  },
) as Reader<RepoFacts>

/** A file the session itself changed, from its own tool calls. */
export interface SessionFileChange {
  path: string
  how: ChangeHow | Unlisted
  /** For `moved`: where it was. */
  from?: string
  /** Lines added and removed against the file as it was before the session first touched it. Absent: not known (the
   *  server had no copy of the before, e.g. a file changed by a command); never 0 for "not known". */
  added?: number
  removed?: number
  /** A closed file (DESIGN.md §6.5): only that it changed is said, never its contents. */
  closed: boolean
  /** False when it was inferred from a command the agent ran rather than from a file tool (e.g. `rm`, `mv`). */
  certain: boolean
}
export const readSessionFileChange: Reader<SessionFileChange> = obj(
  { path: str({ max: 4096 }), how: open(howWords), closed: bool(), certain: bool() },
  { from: str({ max: 4096 }), added: int({ min: 0 }), removed: int({ min: 0 }) },
) as Reader<SessionFileChange>

/** A file not committed in the folder, whoever changed it. */
export interface UncommittedFile {
  path: string
  how: ChangeHow | Unlisted
  from?: string
  /** Absent when not counted (not text, too large, or the look ran out of time). */
  added?: number
  removed?: number
  /** Not text: compared by size only. */
  binary: boolean
  closed: boolean
}
export const readUncommittedFile: Reader<UncommittedFile> = obj(
  { path: str({ max: 4096 }), how: open(howWords), binary: bool(), closed: bool() },
  { from: str({ max: 4096 }), added: int({ min: 0 }), removed: int({ min: 0 }) },
) as Reader<UncommittedFile>

/** A commit made while the session ran (or, for a folder, the latest ones on the branch). */
export interface CommitItem {
  /** Full id; `changes.diff` names it. */
  id: string
  short: string
  /** The first line of its message: text from the repository, so guarded like any other (masked, cleaned, cut). */
  firstLine: ShortText
  at: At
  files: number
  added: number
  removed: number
  /** Names of the files it changed, at most 100, so that each can be opened with `changes.diff`. Closed ones aren't named. */
  paths?: string[]
}
export const readCommitItem: Reader<CommitItem> = obj({
  id: str({ min: 40, max: 64 }),
  short: str({ max: 16 }),
  firstLine: readShortText,
  at: readAt,
  files: int({ min: 0 }),
  added: int({ min: 0 }),
  removed: int({ min: 0 }),
}, { paths: arr(str({ max: 4096 }), { max: 100 }) }) as Reader<CommitItem>

/** Why a look stopped before the end. Never shown as "nothing changed". */
export type IncompleteWhy = "index_unreadable" | "repository_unsupported" | "time" | "too_large" | "too_many_files"
export interface Incomplete {
  why: IncompleteWhy | Unlisted
  /** The server's sentence, e.g. "Stopped after 2 seconds; 1,204 files not compared." */
  says: string
  /** Files that weren't compared, when counted. */
  leftOut?: number
}
export const readIncomplete: Reader<Incomplete> = obj(
  { why: open(["index_unreadable", "repository_unsupported", "time", "too_large", "too_many_files"] as const), says: str({ max: 500 }) },
  { leftOut: int({ min: 0 }) },
) as Reader<Incomplete>

/** One folder a session worked in (a worktree is its own place), or the folder looked at. */
export interface ChangePlace {
  folder: string
  /** `closed`: the folder may not be opened from a device (nothing else is said); `gone`: it no longer exists. */
  access: "closed" | "gone" | "open" | Unlisted
  /** null: known not to be in a repository. Absent: couldn't be told. */
  repo?: RepoFacts | null
  /** Files the session itself changed here (session target only), newest first. At most 500; `bySessionTotal` counts all. */
  whoChanged?: SessionFileChange[]
  bySessionTotal?: number
  /** Everything not committed here, whoever did it. At most 2,000; `uncommittedTotal` counts all. */
  uncommitted?: UncommittedFile[]
  uncommittedTotal?: number
  /** The session's own commits, the last one leading; for a folder the branch's last 20. No more than 200. */
  commits?: CommitItem[]
  /** Present when the look stopped before the end. */
  incomplete?: Incomplete
}
export const readChangePlace: Reader<ChangePlace> = obj(
  { folder: str({ max: 4096 }), access: open(["closed", "gone", "open"] as const) },
  {
    repo: nullable(readRepoFacts),
    whoChanged: each(readSessionFileChange, { max: 500 }),
    bySessionTotal: int({ min: 0 }),
    uncommitted: each(readUncommittedFile, { max: 2000 }),
    uncommittedTotal: int({ min: 0 }),
    commits: each(readCommitItem, { max: 200 }),
    incomplete: readIncomplete,
  },
) as Reader<ChangePlace>

/** The whole picture of what changed, for one target. Sent whole: in the answer to `changes.follow` and in `changes_changed`. */
export interface ChangesView {
  target: ChangesTarget | Unrecognised<string>
  readAt: At
  /** The session's folders, its first folder first; a folder target has one place. At most 16. */
  places: ChangePlace[]
}
export const readChangesView: Reader<ChangesView> = obj({ target: readChangesTarget, readAt: readAt, places: arr(readChangePlace, { max: 16 }) }) as Reader<ChangesView>

/** Which changes of a file to compare. */
export type DiffSide =
  /** What the session itself did to it, from its own edits. */
  | { kind: "session" }
  /** The committed file against the folder now (staged and not). */
  | { kind: "uncommitted" }
  /** One commit against its first parent. */
  | { kind: "commit"; commit: string }
export const readDiffSide: Reader<DiffSide | Unrecognised<string>> = union("kind", {
  session: obj({ kind: lit("session") }),
  uncommitted: obj({ kind: lit("uncommitted") }),
  commit: obj({ kind: lit("commit"), commit: str({ min: 40, max: 64 }) }),
} as never)

/** One stretch of a comparison. Lines start with " ", "+" or "-" (as a unified diff); numbers count from `oldStart`/`newStart`. */
export interface DiffHunk {
  oldStart: number
  newStart: number
  lines: string[]
}
export const readDiffHunk: Reader<DiffHunk> = obj({ oldStart: int({ min: 0 }), newStart: int({ min: 0 }), lines: arr(str(), { max: 5000 }) }) as Reader<DiffHunk>

/** A picture on one side of a comparison: fetched by `GET /v1/view/<ticket>` (once, this device, good for 30 seconds). */
export interface PictureSide {
  ticket: string
  mime: string
  size: number
}
const readPictureSide: Reader<PictureSide> = obj({ ticket: str({ min: 32, max: 128 }), mime: str({ max: 100 }), size: int({ min: 0 }) }) as Reader<PictureSide>

/** One file's comparison, decided before anything large is sent. */
export type DiffView =
  /** Text, coloured by the app, with line numbers. Cut at 5,000 lines or 100,000 characters: `cut` says so and `totalLines` how many. */
  | { kind: "text"; how: ChangeHow | Unlisted; path: string; from?: string; cut: boolean; totalLines?: number; hunks: DiffHunk[]; added: number; removed: number }
  /** A picture: before and after, where each exists. */
  | { kind: "picture"; path: string; how: ChangeHow | Unlisted; before?: PictureSide; after?: PictureSide }
  /** Not text and not a picture: what it is and how large. */
  | { kind: "binary"; path: string; how: ChangeHow | Unlisted; mime?: string; sizeBefore?: number; sizeAfter?: number }
  /** A closed file: only that it changed. */
  | { kind: "closed"; path: string; how: ChangeHow | Unlisted; why: FileWhy | Unlisted }
  /** Too large to compare (a side over the limit for viewing). */
  | { kind: "too_big"; path: string; how: ChangeHow | Unlisted; sizeBefore?: number; sizeAfter?: number; limit: number }
  /** It no longer differs, or isn't there any more. */
  | { kind: "unchanged"; path: string }
const how = open(howWords)
export const readDiffView: Reader<DiffView | Unrecognised<string>> = union("kind", {
  text: obj(
    { kind: lit("text"), how, path: str({ max: 4096 }), cut: bool(), hunks: arr(readDiffHunk, { max: 1000 }), added: int({ min: 0 }), removed: int({ min: 0 }) },
    { from: str({ max: 4096 }), totalLines: int({ min: 0 }) },
  ),
  picture: obj({ kind: lit("picture"), path: str({ max: 4096 }), how }, { before: readPictureSide, after: readPictureSide }),
  binary: obj({ kind: lit("binary"), path: str({ max: 4096 }), how }, { mime: str({ max: 100 }), sizeBefore: int({ min: 0 }), sizeAfter: int({ min: 0 }) }),
  closed: obj({ kind: lit("closed"), path: str({ max: 4096 }), how, why: open(fileWhys) }),
  too_big: obj({ kind: lit("too_big"), path: str({ max: 4096 }), how, limit: int({ min: 0 }) }, { sizeBefore: int({ min: 0 }), sizeAfter: int({ min: 0 }) }),
  unchanged: obj({ kind: lit("unchanged"), path: str({ max: 4096 }) }),
} as never)

export type { At }
