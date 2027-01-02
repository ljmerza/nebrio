/**
 * Whether a command was typed by a person at a prompt of their own (SAFETY TS-155): asked only for what gives, `nebrio sealed internet on` for one, where
 * "no agent is known above it" (`from-agent.ts`) isn't enough. A script an agent left for the person's shell has no agent above it.
 *
 * The server looks itself, at the process that says it is the command: whoever is at the socket can say anything of their parents. It has to be
 * this very program with these very words, in the foreground of a terminal, started by a shell that reads what is typed: one without a script or a
 * command in its arguments. And no other terminal may be around that one: a program that opens a terminal of its own, starts a shell in it and types there
 * looks the same from inside, but it runs in the person's terminal itself. Whatever can't be read is a no.
 *
 * What this can't tell is in NOTES.md ("The person's own shell").
 */
import fs from "node:fs"
import path from "node:path"
import { classifyProcess } from "../../sessions/src/computer.ts"
import { isMarked } from "./from-agent.ts"

interface Proc {
  pid: number
  ppid: number
  /** Its process group, and the one that has its terminal's keyboard. */
  group: number
  tty: number
  front: number
  argv: string[]
  /** An agent, or something started inside a session. */
  agents: boolean
}
/** Parents gone through at the most (as in `from-agent.ts`): beyond it nothing is known of who typed, so it wasn't a person. */
const MOST = 64
const SHELLS = new Set(["ash", "bash", "csh", "dash", "elvish", "fish", "ksh", "mksh", "nu", "pwsh", "sh", "tcsh", "xonsh", "zsh"])

/** A shell that reads its commands from its terminal: no file to run, no `-c`, no `-s`. */
export function readsWhatIsTyped(argv: readonly string[]): boolean {
  const [program, ...rest] = argv
  if (program === undefined || !SHELLS.has(path.basename(program.replace(/^-/, "")))) return false
  for (let i = 0; i < rest.length; i++) {
    // An editor's terminal gives its shell a file for its start, as `.bashrc` is one.
    if (["--rcfile", "--init-file"].includes(rest[i]!)) i++
    else if (!/^-[il]+$/.test(rest[i]!) && !["--interactive", "--login", "--noprofile", "--norc", "-NoLogo"].includes(rest[i]!)) return false
  }
  return true
}

function read(proc: string, pid: number): Proc | null {
  const dir = path.join(proc, String(pid))
  try {
    const stat = fs.readFileSync(path.join(dir, "stat"), "utf8")
    // After the name, which may hold anything: state, parent, group, session, terminal, the group in front.
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ").map(Number)
    const argv = fs.readFileSync(path.join(dir, "cmdline"), "utf8").split("\0").filter((a, i, all) => a !== "" || i < all.length - 1)
    const [ppid, group, tty, front] = [f[1]!, f[2]!, f[4]!, f[5]!]
    if (![ppid, group, tty, front].every(Number.isInteger)) return null
    return { pid, ppid, group, tty, front, argv, agents: classifyProcess(argv) !== null || isMarked(proc, pid) }
  } catch {
    return null
  }
}

export interface Typed {
  /** The process that says it is the command. */
  pid: unknown
  /** What it must have been typed with: `["sealed", "internet", "on"]`. */
  words: readonly string[]
  /** This program's own file, and the Node it runs on. */
  main: string
  node: string
  proc?: string
  platform?: NodeJS.Platform
  /** What counts as the first process of all. */
  top?: number
}

export function typedByHand(o: Typed): boolean {
  if ((o.platform ?? process.platform) !== "linux" || typeof o.pid !== "number" || !Number.isInteger(o.pid) || o.pid <= 1) return false
  const proc = o.proc ?? "/proc"
  const own = read(proc, o.pid)
  if (own === null || own.agents || own.tty <= 0 || own.front !== own.group) return false
  const at = own.argv.findIndex((a) => real(a) === real(o.main))
  if (at < 1 || JSON.stringify(own.argv.slice(at + 1).filter((a) => !a.startsWith("-"))) !== JSON.stringify(o.words)) return false
  try {
    if (real(fs.readlinkSync(path.join(proc, String(own.pid), "exe"))) !== real(o.node)) return false
  } catch {
    return false
  }
  const shell = read(proc, own.ppid)
  if (shell === null || shell.tty !== own.tty || !readsWhatIsTyped(shell.argv)) return false
  // Up to the first process of all: one that can't be read could be anything.
  let p = shell
  for (let n = 0; n < MOST; n++) {
    if (p.agents || (p.tty > 0 && p.tty !== own.tty)) return false
    if (p.ppid <= 1 || p.ppid === o.top) return true
    const next = read(proc, p.ppid)
    if (next === null) return false
    p = next
  }
  return false
}

function real(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}
