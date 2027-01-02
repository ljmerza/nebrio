/** Stands in for the worker: it never says a word. */
import { parentPort } from "node:worker_threads"

parentPort!.on("message", () => {})
