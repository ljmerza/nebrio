/** Runs a program to its end while everything else here goes on: the made-up release host answers in this very process what a container asks it meanwhile. */
import { spawn } from "node:child_process"

/** Of what a program says, so much is kept: a compiler's whole report is far less. */
const SAID_MOST = 64 * 1024 * 1024

export interface Ran { code: number | null; all: string }

/** `code` is null where it couldn't be started, or was ended because it took longer than `longest` ms; then `all` says so. */
export function run(program: string, words: readonly string[], o: { input?: string; longest: number }): Promise<Ran> {
  return new Promise((done) => {
    const child = spawn(program, words, { stdio: ["pipe", "pipe", "pipe"] })
    const said: Buffer[] = []
    let bytes = 0
    let late = false
    const end = setTimeout(() => {
      late = true
      child.kill("SIGKILL")
    }, o.longest)
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (part: Buffer) => {
        if ((bytes += part.length) <= SAID_MOST) said.push(part)
      })
    }
    const over = (code: number | null, more = ""): void => {
      clearTimeout(end)
      done({ code, all: Buffer.concat(said).toString("utf8") + more })
    }
    child.once("error", (e) => over(null, e.message))
    child.once("close", (code) => (late ? over(null, `${program} took longer than ${o.longest / 60_000} minutes, and was ended.`) : over(code)))
    // One that ends before it has read all of it isn't at fault.
    child.stdin.on("error", () => {})
    child.stdin.end(o.input ?? "")
  })
}
