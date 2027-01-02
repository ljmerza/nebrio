/** The thread that looks at changes. What it worked out for one look it keeps for the next. */
import type { ChangePlace } from "../../../codec/src/index.ts"
import type { TextGuard } from "../ports.ts"
import { serveJobs } from "../thread.ts"
import type { Job } from "./jobs.ts"
import { Kit, runJob } from "./look.ts"

export function changesThread(guard: TextGuard): void {
  const kit = new Kit()
  serveJobs<Job>(guard, (job, part: (places: ChangePlace[]) => void) => runJob(job, kit, part))
}
