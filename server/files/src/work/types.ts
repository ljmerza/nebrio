/**
 * What the thread that reads and writes repositories is asked, and what it gives back. Plain data: it
 * crosses to another thread. Paths to be shown are as `changes` shows them; nothing here holds a file's contents.
 */
import type { ChangeHow, CommitItem, DiffSide, Incomplete, RealFolderNow, WorkMark } from "../../../codec/src/index.ts"
import type { BroughtFile } from "../../../../contract/ts/storage.ts"
import type { ClosedWhy } from "../changes/access.ts"
import type { DiffResult, JudgeFacts } from "../changes/jobs.ts"

/** Where a copy is, and what it began from. */
export interface CopyAt {
  /** The copy's first folder: the repository the session works in. */
  copy: string
  /** The real repository's first folder, as `copy` gave it. */
  real: string
  beganAtCommit: string
}

/** The project's list of what must not be changed, as it was when the session began. `all`: it couldn't be read. */
export type Protects = { kind: "none" } | { kind: "patterns"; lines: readonly string[] } | { kind: "all" }

/** One file of the work: a `WorkFile`, and what decides on some of its marks. */
export interface WorkRow {
  path: string
  how: ChangeHow
  from?: string
  added?: number
  removed?: number
  binary: boolean
  /** Never brought, never shown: `closedWhy` says why. */
  closed: boolean
  closedWhy?: ClosedWhy
  committed: boolean
  /** It is a link that leads out of the folder, or could: never brought (mark `link_out`). */
  leadsOut: boolean
  /** The file in the copy has set-user or set-group bits, which are never brought (mark `more_rights`). */
  moreRights: boolean
  /** A repository inside the repository: only a commit's pointer to one is brought, with a branch. */
  repository: boolean
  /** It lies in a folder that git would take for a repository by what is in it (SAFETY TS-112). */
  inRepository: boolean
  marks: WorkMark[]
}

export interface WorkRead {
  r: "read"
  commits: CommitItem[]
  commitsTotal: number
  /** Marked ones first, then by path; at most `WORK.files`. */
  files: WorkRow[]
  filesTotal: number
  /** Of all of them: what may be brought, and the names of the marked and of the closed ones (`WORK.named` at most). */
  bringable: number
  marked: string[]
  closed: string[]
  /** PROTOCOL §11.2. */
  digest: string
  real: RealFolderNow
  incomplete?: Incomplete
}

export type BringWay = { kind: "on_top"; leaveOut: string[] } | { kind: "branch"; name: string }

export interface BroughtWork {
  r: "brought"
  how: "branch" | "on_top"
  branch?: string
  files: number
  commits: number
  /** Those left out, then those that are never brought; at most 100. */
  notBrought: string[]
  notBroughtTotal: number
  /** When it was over. */
  at: number
}

/** Why something wasn't done though nothing had changed. `unsound`: a commit git itself would call broken. */
export type NotDone = "disk_full" | "no_permission" | "stopped" | "time" | "too_large" | "unreadable" | "unsound" | "other"

/** One bringing, as it is noted beside the copy. */
export type BroughtTime = BroughtFile["times"][number]

export type Bringing =
  | BroughtWork
  /** All of it is there, but its thread ended before it could tell: no more is known than its list held. */
  | { r: "brought_untold"; time: BroughtTime }
  /** The copy isn't there. */
  | { r: "gone" }
  | { r: "stale" }
  | { r: "incomplete" }
  /** More files than are compared one by one: nothing can be laid on top. */
  | { r: "too_many"; files: number }
  | { r: "folder_changed"; real: RealFolderNow }
  /** Nothing is left to bring. */
  | { r: "nothing"; notBrought: string[] }
  /** A name in `leaveOut` isn't in the work, or what is left out can't be without what is brought. */
  | { r: "cant_leave_out"; path: string }
  | { r: "name_taken" }
  | { r: "bad_name" }
  | { r: "busy" }
  /** Nothing was brought. `notPutBack`: files somebody else changed in that very moment, left as they are. */
  | { r: "failed"; why: NotDone; notPutBack?: string[] }

export type Undone =
  | { r: "nothing" }
  | { r: "undone"; notPutBack: string[] }
  /** It had come to its end when the server stopped: all of it is there. Told until `settle`. */
  | { r: "brought"; time: BroughtTime }
  /** The real folder isn't there now, or can't be written: asked again at the next start. */
  | { r: "not_yet"; why: NotDone }

/** `left`: some of it is still there. */
export type Removed = { r: "removed" } | { r: "left"; why: NotDone }

export type CopyMade =
  | {
      r: "made"
      /** The repository's first folder, real; and where in it the session's folder is ("" the same). */
      real: string
      inside: string
      beganAtCommit: string
      beganOnBranch?: string
      files: number
      bytes: number
      /** Submodules (their folders are empty in the copy) and pointers to large files kept elsewhere (they stay pointers). */
      submodules: number
      pointers: number
      /** Files in it that devices may not see, at most 100. */
      closed: string[]
    }
  | { r: "no_repository" }
  | { r: "no_commit" }
  | { r: "too_large"; size?: number; limit: number }
  | { r: "failed"; why: NotDone }

export type PatchMade =
  | { r: "patch"; files: number; bytes: number; sha256: string; leftOut: string[] }
  /** Nothing uncommitted, but for what is named in `leftOut` (closed files, links that lead out, repositories). */
  | { r: "nothing"; leftOut: string[] }
  /** `left`: how much there was, in bytes. */
  | { r: "too_large"; left: number; limit: number }
  | { r: "gone" }
  | { r: "failed"; why: NotDone }

// ---- for pushing, for throwing copies away, for the packages kept ----

/** Whether a copy's work is in the project, by the contents of its files alone (DESIGN §10.18). */
export type WorkBack =
  | { r: "nothing_changed" }
  | { r: "back"; how: "committed" | "in_files" }
  /** `files`: those that aren't there, in the way that lacks the fewest. `commits`: those the project's repository hasn't got. */
  | { r: "not_back"; files: number; commits: number }
  | { r: "cannot_tell"; why: "busy" | "folder_gone" | "time" | "too_many_files" | "unreadable"; says: string }
  /** The copy isn't there. */
  | { r: "gone" }

/** Why the session's commits can't be sent as they are. `not_shown`: they hold something the person couldn't be shown whole. */
export type NotAsTheyAre = { why: "closed" | "no_commits" | "not_shown" | "too_many"; path?: string }

export type Leaving =
  | {
      r: "leaving"
      /** Oldest first, whole, not yet guarded: they are the session's words. At most `WORK.messages`. */
      messages: { id: string; message: string }[]
      commitsTotal: number
      /** Whose names stand on the commits, each once: `Name <address>`. At most 100. */
      authors: string[]
      /** Every file any of the commits touched, also one that a later commit put back: with `as_they_are` all of it leaves. */
      inCommits: string[]
      inCommitsTotal: number
      /** Closed files in the work or in any of its commits. */
      closed: string[]
      closedTotal: number
      /** Not committed: stays here with `as_they_are`. */
      uncommitted: string[]
      uncommittedTotal: number
      asTheyAre: { can: true } | ({ can: false } & NotAsTheyAre)
      /** The project had workflows of the place's when the copy began: they may run what the work changed. */
      runsThere: boolean
    }
  | { r: "gone" }
  | { r: "stale" }
  | { r: "incomplete" }

/** What is put in the repository for a push. */
export type OutgoingHow =
  /** One commit with exactly this title and text. Without `author`, "Nebrio" stands on it. */
  | { kind: "one"; leaveOut: string[]; title: string; text: string; author?: { name: string; email: string } }
  | { kind: "as_they_are" }

export type OutgoingMade =
  | {
      r: "made"
      /** The one thing to be named to `git`. */
      commit: string
      files: number
      commits: number
      /** Those left out, those never sent and, with `as_they_are`, those not committed; at most 100. */
      notSent: string[]
      notSentTotal: number
    }
  | { r: "gone" }
  | { r: "stale" }
  | { r: "incomplete" }
  | { r: "nothing"; notSent: string[] }
  | { r: "cant_leave_out"; path: string }
  | ({ r: "not_as_they_are" } & NotAsTheyAre)
  /** A title of several lines or none, or something no commit can hold. */
  | { r: "bad_words" }
  | { r: "failed"; why: NotDone }

/** Where the project's code is kept, as the real folder's own settings say (DESIGN §10.17). */
export type PlaceFound =
  | {
      r: "place"
      /** To be given to `git`, after `--`: put together anew from its checked parts. */
      address: string
      over: "https" | "ssh"
      /** In small letters, with its port when that isn't the usual one. */
      host: string
      path: string
      /** What the settings call it. */
      remote: string
      /** The main branch there, as last known here. */
      base?: string
      /** Names of branches there, as last known here; at most `WORK.branchesKnown`. */
      branches: string[]
      /** Another for any change of the address or `base`. */
      mark: string
      /** The name and address the folder's own settings give its commits. */
      user: { name?: string; email?: string }
      /** Things in the settings that git would have followed and this doesn't. */
      notFollowed: ("include" | "insteadOf")[]
    }
  | { r: "cannot"; why: "address_not_allowed" | "cannot_tell" | "no_place"; says: string }

export type LockKind = "Cargo.lock" | "package-lock.json" | "pnpm-lock.yaml" | "poetry.lock" | "requirements.txt" | "uv.lock" | "yarn.lock"

export interface LockedPackage {
  registry: "crates" | "npm" | "pypi"
  /** Held to what the registry takes as one: no `/` but after a scope, no `..`, nothing that means something in an address. */
  name: string
  version: string
  /** Any one of these files is what was asked for (for pypi one for each kind of computer). `sum` in hex. */
  files: { algorithm: "sha256" | "sha512"; sum: string; file?: string }[]
  /**
   * Crates only: every crate this one builds on, at the exact version the same lock file has, by name. One that is
   * kept elsewhere or has no sum is named too, though it isn't among the packages. Absent: not known, never "nothing".
   */
  buildsOn?: { name: string; version: string }[]
}

export type LocksRead =
  | {
      r: "read"
      commit: string
      /** The lock files there are, by path, and how each was read. `no_sums`: it has none that count. */
      locks: { path: string; kind: LockKind; how: "no_sums" | "read" | "too_large" | "unreadable" }[]
      packages: LockedPackage[]
      /** Entries that aren't in `packages`: a weak sum or none, kept somewhere else than at the registry, not to be understood, past the 5,000. */
      leftOut: { weak: number; elsewhere: number; odd: number; beyond: number }
    }
  | { r: "no_repository" }
  | { r: "no_commit" }
  | { r: "failed"; why: NotDone }

/** A flag another thread sets: a device was removed, or the server stops. */
export type StopFlag = SharedArrayBuffer

export interface Based extends CopyAt {
  judge: JudgeFacts
  ms: number
  stop?: StopFlag
}

export type WorkJob =
  | ({ kind: "read"; within: number; protects: Protects } & Based)
  | ({ kind: "work_diff"; within: number; digest: string; path: string; side: Extract<DiffSide, { kind: "commit" }> | { kind: "began" } } & Based)
  | ({ kind: "bring"; within: number; keep: string; digest: string; mark: string; how: BringWay } & Based)
  | ({ kind: "patch"; within: number; to: string; max: number } & Based)
  | { kind: "copy"; judge: JudgeFacts; ms: number; within: number; stop?: StopFlag; folder: string; to: string; max: number }
  | { kind: "settle" | "undo"; ms: number; keep: string }
  | { kind: "remove"; ms: number; folder: string }
  | ({ kind: "back"; within: number } & Based)
  | ({ kind: "leaving"; within: number; digest: string } & Based)
  | ({ kind: "outgoing"; within: number; digest: string; how: OutgoingHow; to: string } & Based)
  | { kind: "place"; judge: JudgeFacts; ms: number; within: number; stop?: StopFlag; folder: string }
  | { kind: "packages"; judge: JudgeFacts; ms: number; within: number; stop?: StopFlag; folder: string; commit?: string }

export type WorkDiff = DiffResult | { r: "stale" } | { r: "no_copy" }

export type WorkResult<K extends WorkJob["kind"]> = K extends "read" ? WorkRead | { r: "gone" }
  : K extends "work_diff" ? WorkDiff : K extends "bring" ? Bringing : K extends "patch" ? PatchMade : K extends "copy" ? CopyMade
  : K extends "back" ? WorkBack : K extends "leaving" ? Leaving : K extends "outgoing" ? OutgoingMade : K extends "place" ? PlaceFound : K extends "packages" ? LocksRead : K extends "remove" ? Removed : Undone
