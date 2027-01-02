/**
 * The computer's processes and its boot, handed in so tests can make them up: Linux from `/proc`, macOS from `ps` and `lsof`. Also: which
 * processes are agents' sessions, and which are other uses of the agents.
 *
 * SAFETY: nothing here ever starts an agent. Processes are only read. The macOS reader runs `ps`, `lsof` and `sysctl`
 * and nothing else: the runner refuses any other program, `claude` and `codex` above all.
 */
import { readdir, readFile, readlink, realpath } from "node:fs/promises"
import { execFile } from "node:child_process"
import { join, basename, isAbsolute, resolve } from "node:path"
import { LINUX_TICKS, MAC_PROGRAM_SAYS_MOST, MAC_PROGRAM_WITHIN } from "./limits.ts"
import { CLAUDE_NO_SESSION, CODEX_NO_SESSION, CODEX_PICKS_UP, RUNS_FOR_A_PROGRAM } from "./lists.ts"

export interface ProcessInfo {
  pid: number
  ppid?: number
  /** Opaque: the same pid with another `start` is another process. */
  start: string
  /** When it started (ms), when known. */
  startedAt?: number
  /** Its arguments, the program first. */
  argv: string[]
  /** Its working folder, when it could be read. */
  cwd?: string
  /** The arguments were read as one line and cut at its blanks (macOS): where one ends isn't known. */
  oneLine?: true
}

export interface Computer {
  /** Every process now. Rejects when they can't be read at all. */
  processes(): Promise<ProcessInfo[]>
  /**
   * The programs these run, by their real paths after every link: of one run by a runtime (Node, say) the script it was given. What can't be
   * read is left out.
   */
  programs?(of: readonly ProcessInfo[]): Promise<ReadonlyMap<number, string>>
  /** Changes when the computer restarts. */
  bootId(): Promise<string>
}

/** The script a runtime was given, or the program itself; undefined where that can't be told for sure. */
async function realProgram(p: ProcessInfo, exe: string, cwd: () => Promise<string | undefined>): Promise<string | undefined> {
  if (!RUNTIMES.test(basename(exe))) return exe
  const script = p.argv[scriptAt(p.argv)]
  if (script === undefined) return exe
  try {
    const from = isAbsolute(script) ? undefined : await cwd()
    return isAbsolute(script) || from !== undefined ? await realpath(from === undefined ? script : resolve(from, script)) : undefined
  } catch {
    return exe // no file: the runtime was given something else
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Linux: /proc.

export function linuxComputer(o: { proc?: string } = {}): Computer {
  const proc = o.proc ?? "/proc"
  let btime: number | undefined
  async function bootTime(): Promise<number | undefined> {
    if (btime !== undefined) return btime
    try {
      const m = /^btime\s+(\d+)/m.exec(await readFile(join(proc, "stat"), "utf8"))
      if (m) btime = Number(m[1]) * 1000
    } catch {
      /* not known */
    }
    return btime
  }
  return {
    async bootId() {
      try {
        return (await readFile(join(proc, "sys/kernel/random/boot_id"), "utf8")).trim()
      } catch {
        const b = await bootTime()
        if (b === undefined) throw new Error("no boot id")
        return `btime:${b}`
      }
    },
    async processes() {
      const names = await readdir(proc)
      const boot = await bootTime()
      const out: ProcessInfo[] = []
      for (const name of names) {
        if (!/^\d+$/.test(name)) continue
        const dir = join(proc, name)
        let argv: string[]
        try {
          const raw = await readFile(join(dir, "cmdline"), "utf8")
          argv = raw.split("\0")
          while (argv.length && argv[argv.length - 1] === "") argv.pop()
        } catch {
          continue // gone meanwhile, or not ours to read
        }
        if (argv.length === 0) continue
        // Only agents' processes need their details (and their parents, for ancestry): the rest is skipped cheaply.
        const agent = classifyProcess(argv) !== null
        let ppid: number | undefined
        let start = ""
        let startedAt: number | undefined
        try {
          const stat = await readFile(join(dir, "stat"), "utf8")
          const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
          ppid = Number(rest[1])
          start = rest[19] ?? ""
          if (boot !== undefined && /^\d+$/.test(start)) startedAt = boot + Math.round((Number(start) / LINUX_TICKS) * 1000)
        } catch {
          continue
        }
        let cwd: string | undefined
        if (agent) {
          try {
            cwd = await readlink(join(dir, "cwd"))
          } catch {
            /* not ours to read */
          }
        }
        out.push({ pid: Number(name), ppid, start, startedAt, argv, cwd })
      }
      return out
    },
    async programs(of) {
      const out = new Map<number, string>()
      await Promise.all(of.map(async (p) => {
        const dir = join(proc, String(p.pid))
        const cwd = () => readlink(join(dir, "cwd")).catch(() => undefined)
        try {
          // The kernel says so where an update took the file away under a running program.
          const real = await realProgram(p, (await readlink(join(dir, "exe"))).replace(/ \(deleted\)$/, ""), cwd)
          if (real !== undefined) out.set(p.pid, real)
        } catch {
          /* gone meanwhile, or not ours to read */
        }
      }))
      return out
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// macOS: ps, lsof, sysctl.

export type MacProgram = "lsof" | "ps" | "sysctl"
/** Runs one of the three programs with arguments and gives its standard output. */
export type Runner = (program: MacProgram, args: string[]) => Promise<string>

const MAC_PATHS: Record<MacProgram, string> = { ps: "/bin/ps", lsof: "/usr/sbin/lsof", sysctl: "/usr/sbin/sysctl" }

/** The real runner: only these three programs, by their full paths, with a time limit. */
export const macRunner: Runner = (program, args) => {
  const path = MAC_PATHS[program as MacProgram]
  if (path === undefined) return Promise.reject(new Error("not allowed"))
  return new Promise((resolve, reject) => {
    execFile(path, args, { timeout: MAC_PROGRAM_WITHIN, maxBuffer: MAC_PROGRAM_SAYS_MOST, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" } }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })
}

/** Parses `ps -axww -o pid=,ppid=,lstart=,command=`. `lstart` is five words, e.g. `Mon Dec 14 18:40:55 2026`. */
export function parsePs(text: string): ProcessInfo[] {
  const out: ProcessInfo[] = []
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(.*)$/.exec(line)
    if (!m) continue
    const started = Date.parse(m[3])
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      start: m[3].replace(/\s+/g, " "),
      startedAt: Number.isFinite(started) ? started : undefined,
      argv: m[4].trim().split(/\s+/),
      oneLine: true,
    })
  }
  return out
}

/** Parses `ps -o pid=,comm=`: there the program's own path stands alone, blanks in it and all. */
export function parsePsComm(text: string): Map<number, string> {
  return new Map([...text.matchAll(/^[ \t]*(\d+)[ \t]+(\S.*?)[ \t]*$/gm)].map((m) => [Number(m[1]), m[2]]))
}

/** Parses `lsof -a -d cwd -Fn -p <pids>`: `p<pid>`, then `n<path>`. */
export function parseLsofCwd(text: string): Map<number, string> {
  const out = new Map<number, string>()
  let pid: number | undefined
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid !== undefined) out.set(pid, line.slice(1))
  }
  return out
}

export function macComputer(run: Runner = macRunner): Computer {
  return {
    async bootId() {
      const t = await run("sysctl", ["-n", "kern.boottime"])
      const m = /sec\s*=\s*(\d+)/.exec(t)
      if (!m) throw new Error("no boot time")
      return `mac:${m[1]}`
    },
    async processes() {
      const list = parsePs(await run("ps", ["-axww", "-o", "pid=,ppid=,lstart=,command="]))
      const agents = list.filter((p) => classifyProcess(p.argv) !== null)
      if (agents.length > 0) {
        try {
          const cwds = parseLsofCwd(await run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", agents.map((p) => p.pid).join(",")]))
          for (const p of agents) p.cwd = cwds.get(p.pid)
        } catch {
          /* folders not known */
        }
      }
      return list
    },
    async programs(of) {
      const out = new Map<number, string>()
      if (of.length === 0) return out
      const by = new Map(of.map((p) => [p.pid, p]))
      for (const [pid, path] of parsePsComm(await run("ps", ["-ww", "-o", "pid=,comm=", "-p", of.map((p) => p.pid).join(",")]))) {
        const p = by.get(pid)
        // Without its whole path nobody knows which file it is.
        if (!p || !isAbsolute(path)) continue
        const real = await realProgram(p, await realpath(path).catch(() => path), async () => p.cwd)
        if (real !== undefined) out.set(pid, real)
      }
      return out
    },
  }
}

/** The computer this server runs on. */
export function thisComputer(): Computer {
  return process.platform === "darwin" ? macComputer() : linuxComputer()
}

// ---------------------------------------------------------------------------------------------------------------------
// Which processes are agents, and what kind of use.

export interface AgentProcess {
  agent: "claude_code" | "codex"
  /**
   * `session`: an interactive session a person uses. `print`: a headless run (`claude -p`, `codex exec`): another
   * program's use of the agent. `tool`: a command of the agent's own that isn't a session (`claude agents`, `codex
   * app-server`, `--version`, the `--bg` launcher that exits at once).
   */
  role: "print" | "session" | "tool"
  /** The conversation it was asked to pick up or begin, when the arguments say. */
  sessionId?: string
  /** The words it was started with, where they stand among its arguments. */
  prompt?: string
  /** A copy was asked for (`--fork-session`, `codex fork`): the id above is the old one. */
  fork?: boolean
}

const has = (list: readonly string[], word: string): boolean => list.includes(word)
/** Options of each agent that take a value (so the value isn't read as a word). */
const CLAUDE_VALUED = new Set([
  "--agent", "--agents", "--append-system-prompt", "--effort", "--fallback-model", "--input-format", "--max-turns", "--model", "--name", "--output-format",
  "--permission-mode", "--permission-prompt-tool", "--resume", "--session-id", "--setting-sources", "--settings", "--system-prompt", "-n", "-r",
])
/** Those that take every word up to the next option (`--disallowedTools WebSearch WebFetch`). */
const CLAUDE_LISTS = new Set(["--add-dir", "--allowed-tools", "--allowedTools", "--disallowed-tools", "--disallowedTools", "--mcp-config"])
/** All that take one in 0.164.0, recorded from its source; by the alphabet. */
const CODEX_VALUED = new Set([
  "--add-dir", "--ask-for-approval", "--cd", "--config", "--disable", "--enable", "--local-provider", "--model", "--profile", "--remote",
  "--remote-auth-token-env", "--sandbox", "-a", "-C", "-c", "-m", "-p", "-s",
])
/** One or more files: every word up to the next option (`-i a.png b.png`), and so never the prompt, which then stands behind `--`. */
const CODEX_LISTS = new Set(["--image", "-i"])

/** A UUID as RFC 9562 writes it: both agents' conversations are called by one. */
export const isUuid = (text: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text)

const RUNTIMES = /^(bun|deno|node|nodejs)(\d+(\.\d+)*)?$/

/** Where in its arguments a program's own path stands: behind a runtime and its options, or first. */
function scriptAt(argv: readonly string[]): number {
  if (!RUNTIMES.test(basename(argv[0] ?? ""))) return 0
  let i = 1
  while (i < argv.length && argv[i].startsWith("-")) i++
  return i
}

/** What a program was given, itself and its runtime left out. */
export const argsOf = (argv: readonly string[]): string[] => argv.slice(scriptAt(argv) + 1)

/** Which agent a program path is, if any. */
export function agentOfPath(path: string): "claude_code" | "codex" | null {
  const name = basename(path)
  if (name === "claude" || /\/claude\/versions\/[^/]+$/.test(path) || /claude-code\/(cli|bin)[^/]*$/.test(path) || /@anthropic-ai\/claude-code\//.test(path)) return "claude_code"
  if (/^codex(-(x86_64|aarch64|arm64)[a-z0-9_-]*)?(\.js)?$/.test(name) || /@openai\/codex\//.test(path)) return "codex"
  return null
}

/** Reads a process's arguments: an agent's session, another use of it, or nothing of the agents'. */
export function classifyProcess(argv: string[]): AgentProcess | null {
  if (argv.length === 0) return null
  const agent = agentOfPath(argv[scriptAt(argv)] ?? "")
  if (agent === null) return null
  const args = argsOf(argv)
  return agent === "claude_code" ? readClaudeArgs(args) : readCodexArgs(args)
}

function readClaudeArgs(args: string[]): AgentProcess {
  const out: AgentProcess = { agent: "claude_code", role: "session" }
  let first: string | undefined
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    if (a === "--") {
      if (first === undefined && args[k + 1] !== undefined) out.prompt = args[k + 1]
      break
    }
    if (has(RUNS_FOR_A_PROGRAM.claude_code, a)) out.role = "print"
    else if (has(CLAUDE_NO_SESSION.options, a)) {
      if (out.role === "session") out.role = "tool"
    } else if (a === "--resume" || a === "-r" || a === "--session-id") {
      const v = args[k + 1]
      if (v !== undefined && !v.startsWith("-")) {
        if (a === "--session-id" || out.sessionId === undefined) out.sessionId = v
        k++
      }
    } else if (a.startsWith("--resume=") || a.startsWith("--session-id=")) out.sessionId = a.slice(a.indexOf("=") + 1)
    else if (a === "--fork-session") out.fork = true
    else if (CLAUDE_VALUED.has(a)) k++
    else if (CLAUDE_LISTS.has(a)) while (args[k + 1] !== undefined && !args[k + 1].startsWith("-")) k++
    else if (!a.startsWith("-") && first === undefined) first = a
  }
  if (first !== undefined && has(CLAUDE_NO_SESSION.words, first) && out.role === "session") out.role = "tool"
  if (first !== undefined && out.role !== "tool") out.prompt = first
  return out
}

function readCodexArgs(args: string[]): AgentProcess {
  const out: AgentProcess = { agent: "codex", role: "session" }
  const words: string[] = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    // `-p` names a profile here (recorded): it isn't Claude Code's print run.
    if (has(CODEX_NO_SESSION.options, a)) return { agent: "codex", role: "tool" }
    if (CODEX_VALUED.has(a)) {
      k++
      continue
    }
    if (CODEX_LISTS.has(a)) {
      while (args[k + 1] !== undefined && !args[k + 1].startsWith("-")) k++
      continue
    }
    if (a === "--") {
      // Behind it no word is a command: the first is the prompt, unless a command stood before.
      if (words.length === 0 && args[k + 1] !== undefined) out.prompt = args[k + 1]
      else words.push(...args.slice(k + 1))
      break
    }
    if (!a.startsWith("-")) words.push(a)
  }
  const first = words[0]
  if (first !== undefined) {
    if (has(RUNS_FOR_A_PROGRAM.codex, first)) {
      out.role = "print"
      if (words[1] !== undefined && words[1] !== "resume" && words[1] !== "review") out.prompt = words[1]
    }
    else if (has(CODEX_NO_SESSION.words, first)) out.role = "tool"
    else if (has(CODEX_PICKS_UP, first)) {
      if (first === "fork") out.fork = true
      const id = words[1]
      if (id !== undefined && isUuid(id)) out.sessionId = id
    } else out.prompt = first
  }
  return out
}
