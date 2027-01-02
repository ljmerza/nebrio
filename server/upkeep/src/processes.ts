/**
 * Whether this computer lets the server see what runs below a session: whose child a process is, when it began, and which file it really is (DESIGN
 * §10.31). For `nebrio doctor`, which works without a server, so this needs nothing but the computer. It is tried on a process of our own.
 */
import { spawn } from "node:child_process"
import { promises as fsp } from "node:fs"
import type { DoctorCheck } from "../../../contract/ts/cli.ts"
import { PROCESS_ANSWERS_MS } from "./numbers.ts"
import { envToHandOn, runProgram } from "./programs.ts"

export interface ProcessLook {
  platform?: NodeJS.Platform
  /** Where Linux shows its processes. */
  proc?: string
  /** The Mac's own program for them. */
  ps?: string
}

/** What `doctor` says of it; which check it stands under is for `doctor`. */
export async function lookAtProcesses(o: ProcessLook = {}): Promise<Omit<DoctorCheck, "id">> {
  // It does nothing and ends when its input does, also if we end first.
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"], env: envToHandOn() })
  const over = new Promise<void>((resolve) => child.once("close", () => resolve()))
  const began = await new Promise<boolean>((resolve) => child.once("spawn", () => resolve(true)).once("error", () => resolve(false)))
  if (!began) return { state: "not_checked", says: "No process could be started to try whether processes can be looked at." }
  let seen = false
  try {
    const real = await fsp.realpath(process.execPath)
    seen = await ((o.platform ?? process.platform) === "darwin" ? seenByPs(o.ps ?? "/bin/ps", child.pid!, real) : seenInProc(o.proc ?? "/proc", child.pid!, real))
  } catch {
    // Not shown to us.
  }
  child.stdin.destroy()
  await over
  if (seen) return { state: "fine", says: "What runs below a session can be seen." }
  return { state: "warning", says: "What runs below a session can't be seen on this computer.", why: "A session may be called done while an agent that one of its commands started is still at work." }
}

async function seenInProc(proc: string, pid: number, real: string): Promise<boolean> {
  if (!(await fsp.readdir(proc)).includes(String(pid))) return false
  const stat = await fsp.readFile(`${proc}/${pid}/stat`, "utf8")
  // After the name, which may hold anything: its state, its parent, and as the twentieth when it began.
  const after = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
  return Number(after[1]) === process.pid && Number(after[19]) > 0 && (await fsp.readlink(`${proc}/${pid}/exe`)) === real
}

async function seenByPs(ps: string, pid: number, real: string): Promise<boolean> {
  const r = await runProgram(ps, ["-ww", "-o", "ppid=,lstart=,comm=", "-p", String(pid)], { timeoutMs: PROCESS_ANSWERS_MS, env: envToHandOn({ LC_ALL: "C" }) })
  // `4711 Thu Dec 24 10:00:00 2026 /usr/local/bin/node`
  const m = /^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(\/.*?)\s*$/.exec(r.output)
  return r.code === 0 && m !== null && Number(m[1]) === process.pid && !Number.isNaN(Date.parse(m[2]!)) && (await fsp.realpath(m[3]!)) === real
}
