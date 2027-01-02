/**
 * The berth's program. Started detached by `launch.ts` with its spec on standard input (never in its arguments, which
 * anyone on the machine can read, and never on disk). Its standard output and error go nowhere.
 */
import { flushCompileCache } from "node:module"
import { runBerth, type BerthSpec } from "./berth.ts"
import { COMPILED_AFTER_MS, MAX_FRAME } from "../numbers.ts"

process.title = "nebrio-berth"
// A berth lives on when the window or the server that started it goes away.
process.on("SIGHUP", () => {})
process.on("SIGINT", () => {})
process.on("uncaughtException", () => {})

const chunks: Buffer[] = []
let size = 0
process.stdin.on("data", (c: Buffer) => {
  size += c.length
  if (size > MAX_FRAME) process.exit(2)
  chunks.push(c)
})
process.stdin.on("end", () => {
  let spec: BerthSpec
  try {
    spec = JSON.parse(Buffer.concat(chunks).toString("utf8")) as BerthSpec
  } catch {
    process.exit(2)
  }
  chunks.length = 0
  runBerth(spec)
  // Written once it is quiet, for those after it: Node would do so at its end, and a berth is often killed before (launch.ts).
  setTimeout(() => flushCompileCache(), COMPILED_AFTER_MS).unref()
})
