/**
 * A program that was stopped (Ctrl+Z reached it by some way, or somebody stopped it by hand) sleeps in the state `T`, and no shell stands above it that
 * could wake it (recorded). The berth wakes it when somebody wants something of it: a key, or a look. Until then it sleeps on:
 * whoever stopped it may have meant to.
 */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { OWN_TOOL_MS } from "../numbers.ts"

export function isStopped(pid: number): boolean {
  try {
    const state = process.platform === "linux"
      // The name in brackets may hold anything, a bracket too: the state follows the last one.
      ? /^\) (\S)/.exec(((s) => s.slice(s.lastIndexOf(")")))(fs.readFileSync(`/proc/${pid}/stat`, "latin1")))?.[1]
      : execFileSync("/bin/ps", ["-o", "state=", "-p", String(pid)], { encoding: "latin1", timeout: OWN_TOOL_MS, stdio: ["ignore", "pipe", "ignore"] }).trim()[0]
    return state === "T"
  } catch {
    return false
  }
}

/** Lets it go on, with all it started: it leads its own process group. */
export function wake(pid: number): void {
  for (const target of [-pid, pid]) {
    try {
      return void process.kill(target, "SIGCONT")
    } catch {
      /* no such group, or gone */
    }
  }
}
