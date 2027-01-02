/**
 * What runs on this computer: its processes, which of them are agents' sessions a person uses, and what Claude Code writes of its own
 * (`sessions/<pid>.json`). Nothing here knows of the list of sessions.
 */
import { ProcessTree, RealPaths } from "../below.ts"
import { argsOf, classifyProcess, type AgentProcess, type Computer, type ProcessInfo } from "../computer.ts"
import { processFiles, type ProcessFile } from "../agent-files.ts"
import { CLOCKS_APART, PARENTS_LOOKED_AT } from "../limits.ts"
import { errorName, type Report } from "../ports.ts"

export class Processes {
  readonly #computer: Computer
  readonly #report: Report
  readonly #reader = processFiles()
  #all = new Map<number, ProcessInfo>()
  /** The same by their parents, and which programs those below a session are. */
  tree = new ProcessTree([])
  readonly paths: RealPaths
  /** They could be read the last time: without that nobody can say that one is gone. */
  readable = false
  /** When the last good reading began: it can't know what came later. */
  readAt = -Infinity
  /** The sessions a person uses, by process: launchers and sessions started inside another left out. */
  sessions: ReadonlyMap<number, AgentProcess> = new Map()
  /** Agents' processes that are no person's sessions: runs for a program, sessions started inside another. */
  otherUses: ReadonlySet<number> = new Set()
  /** Codex's shared server runs: it may carry conversations no process shows. */
  codexServer = false
  /** Claude Code's word on its processes, as last read. */
  files: readonly ProcessFile[] = []

  constructor(computer: Computer, report: Report) {
    this.#computer = computer
    this.#report = report
    this.paths = new RealPaths(computer, report)
  }

  async bootId(): Promise<string | undefined> {
    try {
      return await this.#computer.bootId()
    } catch (e) {
      this.#report({ kind: "scan_failed", what: "boot", errorName: errorName(e) })
      return undefined
    }
  }

  /** Reads everything again; what can't be read now stays as it was, and `readable` says so. */
  async read(claudeHomes: string[], now = 0): Promise<void> {
    try {
      this.#all = new Map((await this.#computer.processes()).map((p) => [p.pid, p]))
      this.tree = new ProcessTree(this.#all.values())
      this.readable = true
      this.readAt = now
    } catch (e) {
      this.readable = false
      this.#report({ kind: "scan_failed", what: "processes", errorName: errorName(e) })
    }
    this.#classify()
    try {
      this.files = await this.#reader.read(claudeHomes)
    } catch (e) {
      this.#report({ kind: "scan_failed", what: "process_files", errorName: errorName(e) })
    }
  }

  get(pid: number): ProcessInfo | undefined {
    return this.#all.get(pid)
  }

  /** Whether that very process still runs: the same number with another beginning is another. Undefined: it can't be told. */
  alive(pid: number, start?: string, startedAt?: number): boolean | undefined {
    if (!this.readable) return undefined
    const p = this.#all.get(pid)
    if (!p) return false
    if (start !== undefined && /^\d+$/.test(start) && /^\d+$/.test(p.start) && start !== p.start) return false
    if (start === undefined && startedAt !== undefined && p.startedAt !== undefined && p.startedAt > startedAt + CLOCKS_APART) return false
    return true
  }

  /** When the first of these began, where all of them can be told and none is ahead of the clock. */
  beganOf(pids: readonly number[], now: number): number | undefined {
    if (!this.readable) return undefined
    const starts = pids.map((pid) => this.get(pid)?.startedAt)
    if (starts.length === 0 || starts.some((x) => x === undefined || x > now)) return undefined
    return Math.min(...(starts as number[]))
  }

  /** What Claude Code wrote of a process that still runs, or may. */
  fileOf(pid: number): ProcessFile | undefined {
    return this.files.find((f) => f.pid === pid && this.alive(f.pid, f.procStart, f.startedAt) !== false)
  }

  #classify(): void {
    const all = new Map<number, AgentProcess>()
    this.codexServer = false
    for (const p of this.#all.values()) {
      const a = classifyProcess(p.argv)
      if (!a) continue
      if (a.agent === "codex" && a.role === "tool" && p.argv.includes("app-server")) this.codexServer = true
      all.set(p.pid, a)
    }
    const sessions = new Map<number, AgentProcess>()
    const others = new Set<number>()
    for (const [pid, a] of all) {
      if (a.role === "print") others.add(pid)
      if (a.role !== "session" || this.#isLauncher(pid, all)) continue
      if (this.#inside(pid, a, all)) others.add(pid)
      else sessions.set(pid, a)
    }
    this.sessions = sessions
    this.otherUses = others
  }

  /** A launcher whose child has the same arguments (npm's script starting the real program) isn't a session itself. */
  #isLauncher(pid: number, all: ReadonlyMap<number, AgentProcess>): boolean {
    const p = this.#all.get(pid)!
    return [...all].some(([other, a]) => {
      const c = this.#all.get(other)!
      return c.ppid === pid && a.agent === all.get(pid)!.agent && sameArgs(c.argv, p.argv)
    })
  }

  /** Started from inside another agent's session, by a tool say: not a person's. */
  #inside(pid: number, a: AgentProcess, all: ReadonlyMap<number, AgentProcess>): boolean {
    const p = this.#all.get(pid)!
    let up = p.ppid
    for (let k = 0; k < PARENTS_LOOKED_AT && up !== undefined && up > 1; k++) {
      const parent = this.#all.get(up)
      if (!parent) return false
      const pa = all.get(up)
      // Only the very parent can be its launcher: with a shell between them, the same call is one session started in another.
      if (pa?.role === "session" && !(k === 0 && pa.agent === a.agent && sameArgs(parent.argv, p.argv))) return true
      up = parent.ppid
    }
    return false
  }
}

/** The same call, whether a runtime was given the script or the program was started by itself. */
export function sameArgs(a: readonly string[], b: readonly string[]): boolean {
  const [x, y] = [argsOf(a), argsOf(b)]
  return x.length === y.length && x.every((word, i) => word === y[i])
}
