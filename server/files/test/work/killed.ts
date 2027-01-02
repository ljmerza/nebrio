/** Run by `killed` of `kit.ts` as a process of its own: brings, or puts back, and is killed at the step it is told. */
import { bring, undo, type Hook } from "../../src/work/bring.ts"
import { useGuard } from "../../src/guard.ts"
import { WorkKit } from "../../src/work/reader.ts"
import * as guard from "../helpers/guard.ts"

useGuard(guard)
const a = JSON.parse(process.argv[2]!)
const hook: Hook = {
  at: (s, n) => {
    if (s === a.step && n === a.n) process.kill(process.pid, "SIGKILL")
  },
}
if (a.way === "undo") undo(a.keep, hook)
else bring({ kind: "bring", judge: a.judge, ms: 20_000, within: 20_000, ...a.at, keep: a.keep, digest: a.digest, mark: a.mark, how: { kind: "on_top", leaveOut: [] } }, new WorkKit(), hook)
process.stdout.write("came to its end")
