/**
 * What runs below a session's own process, on Linux and on macOS (DESIGN §10.31): the commands it runs, the agent programs those started,
 * and what a command left running when it ended. Looked at with every reading of the processes; a process that loses its parent keeps the
 * place it was first seen in.
 *
 * SAFETY: processes are only read. Nothing here starts, stops or asks an agent.
 */
import { basename } from "node:path"
import { agentOfPath, argsOf, type AgentProcess, classifyProcess, type Computer, type ProcessInfo } from "./computer.ts"
import { COPILOT_NO_SESSION } from "./lists.ts"
import { errorName, type Report } from "./ports.ts"

export type Program = "claude_code" | "codex" | "copilot"

/** An agent as another program started it: which, and whose conversation it was told to go on with. */
export interface AgentHere {
  program: Program
  role: AgentProcess["role"]
  sessionId?: string
  /** The words it was started with. */
  prompt?: string
}

/** The same process as long as this is the same: a number given out again is another one. */
export const markOf = (p: Pick<ProcessInfo, "pid" | "start">): string => `${p.pid}:${p.start}`

/** Copilot is GitHub's only by its real path (LISTS §5). One installed as a lone file elsewhere isn't known. */
const COPILOT = /\/@github\/copilot\/npm-loader\.js$|\/@github\/copilot-[a-z0-9]+-[a-z0-9_]+\/copilot$|\/Caskroom\/copilot-cli(@prerelease)?\/(.*\/)?copilot$/

/** Which agent a process is. `real`: the path of its program after every link; undefined: it can't be read, and then its arguments tell. */
export function agentHere(p: ProcessInfo, real: string | undefined): AgentHere | undefined {
  if (real === undefined) {
    const a = classifyProcess(p.argv)
    return a ? shownFrom(a) : undefined
  }
  const args = argsOf(p.argv)
  if (COPILOT.test(real)) return { program: "copilot", role: args.some((a, i) => (a.startsWith("-") ? COPILOT_NO_SESSION.options.includes(a) : i === 0 && COPILOT_NO_SESSION.words.includes(a))) ? "tool" : "session" }
  const agent = agentOfPath(real)
  if (agent === null) return undefined
  const a = classifyProcess([agent === "codex" ? "codex" : "claude", ...args])!
  return shownFrom(a)
}

/** Of a copy the id that was named is the old conversation's, not its own. */
function shownFrom(a: AgentProcess): AgentHere {
  const out: AgentHere = { program: a.agent, role: a.role }
  if (a.sessionId !== undefined && !a.fork) out.sessionId = a.sessionId
  if (a.prompt !== undefined) out.prompt = a.prompt
  return out
}

/** The real paths of programs, each asked for once in its life. */
export class RealPaths {
  readonly #computer: Computer
  readonly #report: Report
  #known = new Map<string, string | undefined>()
  constructor(computer: Computer, report: Report) {
    this.#computer = computer
    this.#report = report
  }
  of(p: ProcessInfo): string | undefined {
    return this.#known.get(markOf(p))
  }
  /** Reads those not known yet, and forgets those of processes that are gone. */
  async read(wanted: readonly ProcessInfo[], all: ProcessTree): Promise<void> {
    for (const mark of this.#known.keys()) if (!all.has(mark)) this.#known.delete(mark)
    const fresh = wanted.filter((p) => !this.#known.has(markOf(p)))
    if (fresh.length === 0) return
    let found: ReadonlyMap<number, string> = new Map()
    try {
      found = (await this.#computer.programs?.(fresh)) ?? found
    } catch (e) {
      this.#report({ kind: "scan_failed", what: "programs", errorName: errorName(e) })
    }
    for (const p of fresh) this.#known.set(markOf(p), found.get(p.pid))
  }
}

/** The processes of one reading, by their parents. */
export class ProcessTree {
  readonly #by = new Map<number, ProcessInfo>()
  readonly #children = new Map<number, ProcessInfo[]>()
  constructor(all: Iterable<ProcessInfo>) {
    for (const p of all) {
      this.#by.set(p.pid, p)
      if (p.ppid === undefined) continue
      const of = this.#children.get(p.ppid)
      if (of) of.push(p)
      else this.#children.set(p.ppid, [p])
    }
  }
  get(pid: number): ProcessInfo | undefined {
    return this.#by.get(pid)
  }
  has(mark: string): boolean {
    const p = this.#by.get(Number.parseInt(mark, 10))
    return p !== undefined && markOf(p) === mark
  }
  children(pid: number): readonly ProcessInfo[] {
    return this.#children.get(pid) ?? []
  }
  all(): Iterable<ProcessInfo> {
    return this.#by.values()
  }
}

/** One process below a session, with the place it was first seen in. */
export interface Placed {
  mark: string
  p: ProcessInfo
  /** What it was found under, the nearest first, up to the session's own child. */
  above: readonly string[]
  /** The shell the session ran a command in, when it came from one: itself for that shell. */
  shell?: string
}

const SHELLS = /^-?(?:a|ba|da|fi|k|mk|z)?sh$/
/** Whether a process is a shell given a command: how both agents run theirs. An MCP server or a hook of its own isn't one, mostly. */
export const isCommandShell = (p: Pick<ProcessInfo, "argv">): boolean => SHELLS.test(basename(p.argv[0] ?? "")) && p.argv.slice(1, 6).some((a) => /^-[a-z]*c[a-z]*$/.test(a))

/** Everything seen below one session's program, for as long as it lives. */
export class BelowSession {
  #seen = new Map<string, Placed>()
  /** Shells of commands that are gone while something of them runs, and since when. */
  #shellGone = new Map<string, number>()

  /** After a reading. `roots`: the session's own processes. `stops`: another listed session's own: what is below that is its. */
  look(tree: ProcessTree, roots: readonly number[], stops: (pid: number) => boolean, now: number): void {
    const found = new Map<string, Placed>()
    const own = new Set(roots)
    const put = (p: ProcessInfo, above: readonly string[], shell: string | undefined): void => {
      const mark = markOf(p)
      if (found.has(mark) || own.has(p.pid)) return
      const was = this.#seen.get(mark)
      const at: Placed = was ? { ...was, p } : { mark, p, above, ...(shell !== undefined ? { shell } : {}) }
      found.set(mark, at)
      if (!stops(p.pid)) for (const c of tree.children(p.pid)) put(c, [mark, ...at.above], at.shell)
    }
    for (const root of roots) for (const c of tree.children(root)) put(c, [], isCommandShell(c) ? markOf(c) : undefined)
    // Those that lost their parent, and what they start.
    const another = (mark: string) => stops(Number.parseInt(mark, 10))
    for (const x of this.#seen.values()) if (tree.has(x.mark) && !x.above.some(another)) put(tree.get(x.p.pid)!, x.above, x.shell)
    this.#seen = found
    const shells = new Set([...found.values()].flatMap((x) => (x.shell !== undefined && !tree.has(x.shell) ? [x.shell] : [])))
    for (const s of shells) if (!this.#shellGone.has(s)) this.#shellGone.set(s, now)
    for (const s of this.#shellGone.keys()) if (!shells.has(s)) this.#shellGone.delete(s)
  }

  /** One known from before: an agent program whose place was written down, when the server starts anew. */
  put(p: ProcessInfo): void {
    const mark = markOf(p)
    if (!this.#seen.has(mark)) this.#seen.set(mark, { mark, p, above: [] })
  }

  all(): Iterable<Placed> {
    return this.#seen.values()
  }
  get(mark: string): Placed | undefined {
    return this.#seen.get(mark)
  }

  /** The commands' shells that run. */
  shells(): Placed[] {
    return [...this.#seen.values()].filter((x) => x.shell === x.mark)
  }

  /** What a command left running: of each only the topmost that still runs, and since when its shell is gone. */
  left(): { at: Placed; since: number }[] {
    return [...this.#seen.values()].flatMap((at) => {
      const since = at.shell === undefined ? undefined : this.#shellGone.get(at.shell)
      return since === undefined || at.above.some((m) => this.#seen.has(m)) ? [] : [{ at, since }]
    })
  }
}
