/**
 * In place of `worker.ts`: does what the last part of a path says, so that orders can be forced. Making a copy and putting back go
 * their ordinary way, since every test begins with the one and may end with the other.
 */
import { parentPort } from "node:worker_threads"
import * as fs from "node:fs"
import { useGuard } from "../../src/guard.ts"
import * as guard from "../helpers/guard.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { WorkJob } from "../../src/work/types.ts"
import { runWork } from "../../src/work/worker.ts"

useGuard(guard)
const never = new Int32Array(new SharedArrayBuffer(4))
const pause = (ms: number): void => void Atomics.wait(never, 0, 0, ms)

/** Stands still, or ends the thread, before the work is begun. */
function before(at: string, job: WorkJob): void {
  if (at.endsWith("dies")) process.exit(1)
  // Stuck for good: not even being told to stop reaches it.
  while (at.endsWith("stuck")) pause(1000)
  // Says that it is there, and waits for the file `go` beside it or until it is told to stop.
  if (at.endsWith("waits")) {
    fs.writeFileSync(`${at}-there`, "")
    const stop = new Int32Array((job as { stop: SharedArrayBuffer }).stop)
    while (!fs.existsSync(`${at}-go`) && Atomics.load(stop, 0) === 0) pause(5)
  }
}

parentPort!.on("message", ({ id, job }: { id: number; job: WorkJob }) => {
  parentPort!.postMessage({ id, kind: "began" })
  const at = job.kind === "copy" || job.kind === "undo" ? "" : "copy" in job ? job.copy : "folder" in job ? job.folder : ""
  before(at, job)
  const result = runWork(job, new WorkKit())
  // Brought, and then the thread is gone before it can say so.
  if ((at.endsWith("ends") || fs.existsSync(`${at}-ends`)) && (result as { r: string }).r === "brought") process.exit(1)
  parentPort!.postMessage({ id, kind: "done", result })
})
