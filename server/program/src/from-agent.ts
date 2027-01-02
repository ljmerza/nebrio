/**
 * Whether a command was typed by the owner or by an agent (SAFETY TS-16, and TS-3 for the line): told by the processes it was started from, not by
 * its environment alone, which whoever types can empty.
 *
 * The command looks at its own parents (their arguments, and on Linux whether their environment carries one of the marks) and hands the server their
 * process ids; the server knows which of them is a session's agent or the program in a held terminal. A program that cuts itself loose from its
 * parents and empties its environment can't be told from the owner's own: it could write the agent's sign-in file itself just as well, and every
 * change still reaches every device.
 */
import fs from "node:fs"
import path from "node:path"
import { classifyProcess, macRunner, parsePs } from "../../sessions/src/computer.ts"
import { SESSION_KEY_VARIABLE } from "../../terminals/src/names.ts"
import type { StartedBy } from "../../codec/src/index.ts"
import type { Watcher } from "../../sessions/src/index.ts"
import type { TerminalsServer } from "../../terminals/src/index.ts"

export interface Ancestor {
  pid: number
  /** Its arguments, the program first. */
  argv: string[]
  /** Its environment carries a mark that only what runs inside a session has. */
  marked: boolean
}

/** The variables that Nebrio's berth and the agents give to what they start. */
const MARKS = ["CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "NEBRIO_BERTH", SESSION_KEY_VARIABLE]
/** Parents gone through at the most: a shell in a script in an agent in an editor is not ten; whatever is deeper goes round in a circle. */
const MOST = 64

/** The processes this one was started from, the nearest first. What can't be read ends the list. */
export async function ancestors(o: { platform: NodeJS.Platform; from?: number; proc?: string }): Promise<Ancestor[]> {
  const from = o.from ?? process.ppid
  if (o.platform === "linux") return linuxAncestors(o.proc ?? "/proc", from)
  if (o.platform !== "darwin") return []
  const all = new Map(parsePs(await macRunner("ps", ["-axww", "-o", "pid=,ppid=,lstart=,command="])).map((p) => [p.pid, p]))
  const out: Ancestor[] = []
  for (let p = all.get(from); p && p.pid > 1 && out.length < MOST; p = p.ppid === undefined ? undefined : all.get(p.ppid)) out.push({ pid: p.pid, argv: p.argv, marked: false })
  return out
}

/** Whether a process was started inside a session. Only whether a name is there: no value is looked at or kept. */
export function isMarked(proc: string, pid: number): boolean {
  try {
    const env = `\0${fs.readFileSync(path.join(proc, String(pid), "environ"), "latin1")}`
    return MARKS.some((m) => env.includes(`\0${m}=`))
  } catch {
    // Another user's: its environment isn't ours to read.
    return false
  }
}

function linuxAncestors(proc: string, from: number): Ancestor[] {
  const out: Ancestor[] = []
  for (let pid = from; pid > 1 && out.length < MOST; ) {
    const dir = path.join(proc, String(pid))
    let stat: string
    let argv: string[] = []
    try {
      stat = fs.readFileSync(path.join(dir, "stat"), "utf8")
      argv = fs.readFileSync(path.join(dir, "cmdline"), "utf8").split("\0").filter((a, i, all) => a !== "" || i < all.length - 1)
    } catch {
      break
    }
    out.push({ pid, argv, marked: isMarked(proc, pid) })
    const next = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1])
    if (!Number.isInteger(next) || next === pid) break
    pid = next
  }
  return out
}

/** What a command tells the server of where it was typed. */
export interface TypedIn {
  /** The marks of its own environment. */
  berth?: string
  session?: string
  /** The processes it came from. */
  parents: number[]
  /** One of them is an agent by its arguments, or its environment is marked: its process id (0: only this command's own marks say so). */
  agent?: number
}

export function typedIn(env: NodeJS.ProcessEnv, parents: Ancestor[]): TypedIn {
  const agent = parents.find((p) => classifyProcess(p.argv) !== null) ?? parents.find((p) => p.marked)
  const marked = MARKS.some((m) => env[m])
  return {
    ...(env.NEBRIO_BERTH ? { berth: env.NEBRIO_BERTH } : {}),
    ...(env.CLAUDE_CODE_SESSION_ID ? { session: env.CLAUDE_CODE_SESSION_ID } : {}),
    parents: parents.map((p) => p.pid),
    ...(agent ? { agent: agent.pid } : marked ? { agent: 0 } : {}),
  }
}

/** What the server knows of processes: its watcher's sessions, and the programs in its held terminals. */
export interface KnownProcesses {
  sessions(): { id: string; pid?: number; terminalId?: string }[]
  terminals(): { terminalId: string; pid?: number }[]
}

export function knownProcesses(server: { watcher: Pick<Watcher, "list">; terminals: Pick<TerminalsServer, "list"> }): KnownProcesses {
  return {
    sessions: () => server.watcher.list().map((k) => ({ id: k.id, ...(k.pid !== undefined ? { pid: k.pid } : {}), ...(k.terminalId !== undefined ? { terminalId: k.terminalId } : {}) })),
    terminals: () => server.terminals.list().filter((t) => !t.ended).map((t) => ({ terminalId: t.terminalId, ...(t.pid !== undefined ? { pid: t.pid } : {}) })),
  }
}

export type Asker = { kind: "computer" } | { kind: "session"; sessionId: string } | { kind: "agent"; pid: number }

/** Whose shell a command was typed in: first by its parents, which can't be made up without losing them, then by its marks. */
export function askerOf(known: KnownProcesses, said: Record<string, unknown>): Asker {
  const parents = Array.isArray(said.parents) ? said.parents.filter((p): p is number => typeof p === "number" && Number.isInteger(p) && p > 1).slice(0, MOST) : []
  const sessions = known.sessions()
  const terminals = known.terminals()
  for (const pid of parents) {
    const s = sessions.find((x) => x.pid === pid)
    if (s) return { kind: "session", sessionId: s.id }
    const t = terminals.find((x) => x.pid === pid)
    if (t) {
      const in_ = sessions.find((x) => x.terminalId === t.terminalId)
      return in_ ? { kind: "session", sessionId: in_.id } : { kind: "agent", pid }
    }
  }
  /** A session named by a mark: not believed when its agent is known and isn't among the parents that were told. */
  const believed = (s: { id: string; pid?: number } | undefined): boolean => s !== undefined && (parents.length === 0 || s.pid === undefined)
  const agent = typeof said.agent === "number" && Number.isInteger(said.agent) && said.agent >= 0 ? said.agent : undefined
  const named = sessions.find((x) => x.id === said.session)
  if (believed(named)) return { kind: "session", sessionId: named!.id }
  const held = typeof said.berth === "string" && said.berth !== "" ? sessions.find((x) => x.terminalId === said.berth) : undefined
  if (believed(held)) return { kind: "session", sessionId: held!.id }
  if (agent !== undefined || said.session || said.berth) return { kind: "agent", pid: agent ?? 0 }
  return { kind: "computer" }
}

/**
 * The contract's word for it. An agent no session is known of still counts as a session, under a name of its own: that is
 * never taken for the owner's shell, and it can take back only what it put in the line itself.
 */
export function startedByAsker(a: Asker): StartedBy {
  return a.kind === "agent" ? { kind: "session", sessionId: `agent-${a.pid}` } : a
}
/** The process behind such a name. */
export function strangersPid(sessionId: string): number | undefined {
  const pid = /^agent-([1-9]\d*)$/.exec(sessionId)?.[1]
  return pid === undefined ? undefined : Number(pid)
}
