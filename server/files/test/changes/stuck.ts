/** Stands in for the worker: stuck, too large, broken or slow, as the job's `real` says. */
import { parentPort } from "node:worker_threads"

parentPort!.on("message", ({ id, job }: { id: number; job: { kind: string; real?: string } }) => {
  const tell = (m: object): void => parentPort!.postMessage({ id, ...m })
  tell({ kind: "began" })
  const what = job.real ?? "stuck"
  if (what === "stuck") {
    tell({ kind: "part", places: [{ folder: "/x", access: "open" }] })
    for (;;) Math.sqrt(2)
  }
  if (what === "fat") {
    const all: number[][] = []
    for (;;) all.push(new Array(100_000).fill(1.5))
  }
  if (what === "dies") setImmediate(() => process.exit(3))
  else if (what === "env") tell({ kind: "done", result: JSON.stringify([process.env, process.argv.slice(2), process.execArgv]) })
  else if (what.startsWith("wait")) setTimeout(() => tell({ kind: "done", result: what }), 60)
  else tell({ kind: "done", result: what })
})
