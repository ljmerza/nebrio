/** Files, web links, changes and a sealed session's work: what others use of this part. How they are joined stands in `NOTES.md`. */
export { createFilesAndWeb, type ChangesNoted, type FilesAndWeb, type FilesAndWebOptions, type FolderStake } from "./piece.ts"
export type * from "./ports.ts"
/** What a thread does, called by the module it begins in. */
export { changesThread } from "./changes/worker.ts"
export { workThread } from "./work/worker.ts"
export { realFs, systemClock, systemTimer } from "./ports.ts"
export { systemRunner } from "./run.ts"
export type { BeforeEdit } from "./changes/store.ts"
export { wordFor, type Found } from "./words.ts"
export { Judge, type JudgeOptions, type Judged, type NotOpen, type Opened, type PathUse } from "./judge.ts"
export { looksInto, type LookedInto } from "./look-into.ts"
export type { FolderPlace } from "./folders.ts"
export type { UploadStore } from "./uploads.ts"
export type { ProtectedAtStart } from "./sealed/list.ts"
export type { WorkDiffed, WorkJobs } from "./work/work.ts"
export type {
  BringWay, Bringing, BroughtWork, CopyAt, CopyMade, Leaving, LockKind, LockedPackage, LocksRead, NotAsTheyAre, NotDone, OutgoingHow, OutgoingMade, PatchMade, PlaceFound, Protects, Removed, Undone, WorkBack,
  WorkRead, WorkRow,
} from "./work/types.ts"
