/** The thread that reads and writes repositories for sessions on a copy: one job at a time. */
import type { TextGuard } from "../ports.ts"
import { serveJobs } from "../thread.ts"
import { workBack } from "./back.ts"
import { bring, settle, undo } from "./bring.ts"
import { makeCopy } from "./copy.ts"
import { readLocks } from "./lock.ts"
import { leaving, makeOutgoing } from "./outgoing.ts"
import { makePatch } from "./patch.ts"
import { findPlace } from "./place.ts"
import { diffWork, readWork, WorkKit } from "./reader.ts"
import { remove } from "./remove.ts"
import type { WorkJob, WorkResult } from "./types.ts"

export function runWork<J extends WorkJob>(job: J, kit: WorkKit): WorkResult<J["kind"]>
export function runWork(job: WorkJob, kit: WorkKit): WorkResult<WorkJob["kind"]> {
  switch (job.kind) {
    case "copy":
      return makeCopy(job, kit)
    case "read":
      return readWork(job, kit)
    case "work_diff":
      return diffWork(job, kit)
    case "patch":
      return makePatch(job, kit)
    case "bring":
      return bring(job, kit)
    case "undo":
      return undo(job.keep)
    case "settle":
      return settle(job.keep)
    case "remove":
      return remove(job.folder)
    case "back":
      return workBack(job, kit)
    case "leaving":
      return leaving(job, kit)
    case "outgoing":
      return makeOutgoing(job, kit)
    case "place":
      return findPlace(job, kit)
    case "packages":
      return readLocks(job, kit)
  }
}

/** `guard` is the program's one cleaner. Nothing read for one session's copy is kept for the next. */
export function workThread(guard: TextGuard): void {
  serveJobs<WorkJob>(guard, (job) => runWork(job, new WorkKit()))
}
