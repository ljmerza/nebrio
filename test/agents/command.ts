/**
 * Commands that a fake agent really runs, in a shell below its own process: so that a server under test finds among the
 * processes what it would find below a real one. What such a command starts may be another fake agent, a script that calls
 * `nebrio work`, or a program that lets go of all of them.
 */
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { closeSync, existsSync, mkdirSync, openSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { Gates } from "./gates.ts"
import type { Play } from "./play.ts"

/** Where the fakes below a command look whether it was stopped. Real agents end what a command of theirs started, even what let go of it. */
const BELOW = "FAKE_BELOW"
/** The first word of a fake that was started anew by itself, to have no parent once that one is gone. */
const ALONE = "--fake-alone"

export interface Command {
  pid: number
  /** Its exit code once the shell has ended; what it left running goes on. 128 and the signal's number after a signal. */
  ended: Promise<number>
  /** Ends it with all that runs below it, the fakes that let go of it among them. */
  stop(): void
}
const running = new Set<Command>()

/** Runs a command; both its streams go to the end of a file. `folder`: the fake agent's own. */
export function startCommand(command: string, o: { cwd: string; output: string; folder: string; env?: Record<string, string> }): Command {
  const below = join(o.folder, "below", randomBytes(6).toString("hex"))
  mkdirSync(below, { recursive: true })
  mkdirSync(dirname(o.output), { recursive: true })
  const out = openSync(o.output, "a", 0o600)
  // A group of its own: ended as a whole, and not with the agent, whose sudden end it outlives.
  const child = spawn("/bin/sh", ["-c", command], { cwd: o.cwd, detached: true, stdio: ["ignore", out, out], env: { ...process.env, ...o.env, [BELOW]: below } })
  closeSync(out)
  let over = false
  const it: Command = {
    pid: child.pid ?? 0,
    ended: new Promise((done) => {
      const end = (code: number) => {
        over = true
        running.delete(it)
        done(code)
      }
      child.on("error", () => end(127))
      child.on("exit", (code, signal) => end(code ?? 128 + ({ SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }[signal as string] ?? 0)))
    }),
    stop: () => {
      if (existsSync(below)) writeFileSync(join(below, "stopped"), "")
      if (over || !child.pid) return // the number may be another's by now
      try {
        process.kill(-child.pid, "SIGTERM")
      } catch {
        // It ended at this very moment.
      }
    },
  }
  running.add(it)
  return it
}
/** An agent that ends takes along what it still runs. */
export function stopCommands(): void {
  for (const c of [...running]) c.stop()
}

/** A fake that a command started ends when that command is stopped, whoever its parent is by then. */
export function endWithCommand(): void {
  const below = process.env[BELOW]
  if (!below) return
  const look = setInterval(() => {
    if (!existsSync(join(below, "stopped"))) return
    clearInterval(look)
    process.kill(process.pid, "SIGTERM")
  }, 50)
  look.unref()
}

/**
 * For a play with `letsGo`: starts the same program once more in a session of its own, waits at the gate if there is one, and
 * is gone. The other has no parent then. Gives the words it was called with to the one that stays.
 */
export async function waitForGates(play: Play, gates: Gates, argv: string[]): Promise<string[]> {
  if (argv[0] === ALONE) return argv.slice(1)
  if (!play.letsGo || argv[0]?.startsWith("--fake-")) return argv
  process.title = "fake-letting-go" // so that among the processes only the other is the agent (`whichAgent`)
  const other = spawn(process.execPath, [process.argv[1], process.argv[2], ALONE, ...argv], { detached: true, stdio: "inherit" })
  const ended = new Promise<number>((done) => other.on("exit", (code) => done(code ?? 1)))
  if (play.letsGo !== true) {
    const early = await Promise.race([ended, gates.pass(play.letsGo).then(() => undefined)])
    if (early !== undefined) process.exit(early)
  }
  process.exit(0)
}

/**
 * Which fake agent a process is, and its words, from its command line as the system tells it; `undefined`: none. By its real path
 * every fake is Node, so whoever recognises agents by that is handed this in a test.
 */
export function programIn(commandLine: readonly string[]): { program: "claude" | "codex"; path: string; args: string[] } | undefined {
  const [, script, settings, ...args] = commandLine
  const program = basename(dirname(script ?? ""))
  if (basename(script ?? "") !== "program.ts" || (program !== "claude" && program !== "codex")) return undefined
  try {
    return { program, path: JSON.parse(settings).path, args: args[0] === ALONE ? args.slice(1) : args }
  } catch {
    return undefined
  }
}
