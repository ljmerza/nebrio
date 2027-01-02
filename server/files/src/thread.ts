/** What every thread of this part does: one job at a time, told as it begins, as far as it has come, and how it ended. */
import { parentPort } from "node:worker_threads"
import { useGuard } from "./guard.ts"
import type { TextGuard } from "./ports.ts"

export type Told =
  | { id: number; kind: "began" }
  /** So that ending a look in the middle loses little. */
  | { id: number; kind: "part"; places: unknown }
  | { id: number; kind: "done"; result: unknown }
  | { id: number; kind: "failed"; why: string }

/** `guard` is the program's one cleaner; `run` does a job. */
export function serveJobs<J>(guard: TextGuard, run: (job: J, part: (places: unknown) => void) => unknown): void {
  const port = parentPort
  if (!port) throw new Error("this begins a thread, and is called in none")
  useGuard(guard)
  port.on("message", ({ id, job }: { id: number; job: J }) => {
    const tell = (m: Told, moved: ArrayBuffer[] = []): void => port.postMessage(m, moved)
    tell({ id, kind: "began" })
    try {
      const result = run(job, (places) => tell({ id, kind: "part", places }))
      tell({ id, kind: "done", result }, picturesOf(result))
    } catch (e) {
      // The error's kind only: its words could hold a path.
      tell({ id, kind: "failed", why: e instanceof Error ? e.name : "error" })
    }
  })
}

/** The two sides of a compared picture are handed over and not copied once more: up to 32 MB each. Their bytes may lie in the middle of others, which stay here. */
function picturesOf(result: unknown): ArrayBuffer[] {
  const d = result as { r?: string; before?: { bytes: Uint8Array }; after?: { bytes: Uint8Array } } | null
  if (d?.r !== "picture") return []
  return [d.before, d.after].flatMap((side) => (side ? [(side.bytes = new Uint8Array(side.bytes)).buffer as ArrayBuffer] : []))
}
