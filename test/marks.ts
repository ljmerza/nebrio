/**
 * Marks: every fake program that is run writes one line into a folder the test chose, so that a test can show what was run,
 * with which arguments, and also that something was *not* run.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export interface Mark {
  /** Which fake: `claude`, `codex`, `docker`, `gh`, `berth`. */
  program: string
  args: string[]
  cwd: string
  pid: number
  /** Names of the environment it was given, never values: a test looks whether something was handed on that shouldn't be. */
  env: string[]
}

const file = (folder: string) => join(folder, "marks.jsonl")

export function leaveMark(folder: string, program: string, args: string[] = process.argv.slice(2)): void {
  const mark: Mark = { program, args, cwd: process.cwd(), pid: process.pid, env: Object.keys(process.env).sort() }
  appendFileSync(file(folder), JSON.stringify(mark) + "\n", { mode: 0o600 })
}

/** Every run so far, oldest first; empty when nothing was run. */
export function marksIn(folder: string, program?: string): Mark[] {
  if (!existsSync(file(folder))) return []
  return readFileSync(file(folder), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Mark).filter((m) => !program || m.program === program)
}
