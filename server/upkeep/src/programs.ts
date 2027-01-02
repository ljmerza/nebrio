/**
 * Running a program for one short command (`--version`, `claude plugin install …`, `codex doctor --json`). Its path is handed in, always whole: nothing
 * here looks one up. It runs with the server's own rights, never more (SAFETY AS-24), and without a terminal. A secret goes to its standard input,
 * never among its arguments.
 */
import { spawn } from "node:child_process"
import { agentEnv, withoutSignIn } from "../../terminals/src/index.ts"
import { AGENT_COMMAND_MS, PROGRAM_OUTPUT_MOST } from "./numbers.ts"
import type { AgentKind } from "./ports.ts"

export interface RunResult {
  /** Null when it was stopped (timed out) or couldn't start. */
  code: number | null
  output: string
  startFailed?: boolean
}

export interface AgentCommands {
  /** Whether a program is known for this agent. */
  has(agent: AgentKind): boolean
  /** `env`: what names an added account's folder, beside the person's own. */
  run(agent: AgentKind, args: string[], o?: { cwd?: string; timeoutMs?: number; input?: string; env?: Record<string, string> }): Promise<RunResult>
}

/** A subscription's sign-in as Claude Code documents it for an environment (code.claude.com/docs/en/env-vars, read 2026-12-24): no agent is started with it. */
export const TOKEN_VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN"

/** The server's own environment as a child may have it (LISTS §14, DESIGN §10.5), by the terminals' one list. */
export function envToHandOn(extra: Record<string, string> = {}): Record<string, string> {
  return agentEnv(withoutSignIn({ ...process.env } as Record<string, string>), extra)
}

export function runProgram(program: string, args: string[], o: { cwd?: string; timeoutMs?: number; env?: Record<string, string>; input?: string } = {}): Promise<RunResult> {
  if (!program.startsWith("/")) return Promise.resolve({ code: null, output: "", startFailed: true })
  return new Promise((resolve) => {
    let output = ""
    let done = false
    const finish = (r: RunResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(program, args, { cwd: o.cwd, env: o.env ?? envToHandOn(), stdio: [o.input === undefined ? "ignore" : "pipe", "pipe", "pipe"], shell: false, detached: true })
    } catch {
      resolve({ code: null, output: "", startFailed: true })
      return
    }
    // As text from the stream itself: it keeps the half of a letter until the other half comes.
    for (const from of [child.stdout, child.stderr]) {
      from?.setEncoding("utf8").on("data", (said: string) => {
        if (output.length < PROGRAM_OUTPUT_MOST) output += said
      })
    }
    if (o.input !== undefined && child.stdin) {
      // It may end without reading: that is its exit code's to tell.
      child.stdin.on("error", () => {})
      child.stdin.end(o.input)
    }
    child.on("error", () => finish({ code: null, output, startFailed: true }))
    child.on("close", (code) => finish({ code, output }))
    const timer = setTimeout(() => {
      if (child.pid !== undefined) endGroup(child.pid)
      finish({ code: null, output })
    }, o.timeoutMs ?? AGENT_COMMAND_MS)
    timer.unref()
  })
}

/** Ends a program and whatever it started, all of them in the group it leads. */
export function endGroup(pid: number): void {
  for (const to of [-pid, pid]) {
    try {
      return void process.kill(to, "SIGKILL")
    } catch {
      // gone, or it leads none
    }
  }
}

/** The agents' own commands, at the paths found (and judged) for them. */
export function agentCommands(path: (agent: AgentKind) => string | undefined, env: () => Record<string, string>): AgentCommands {
  return {
    has: (agent) => path(agent) !== undefined,
    run: async (agent, args, o = {}) => {
      const p = path(agent)
      if (p === undefined) return { code: null, output: "", startFailed: true }
      const { env: more, ...rest } = o
      return runProgram(p, args, { ...rest, env: { ...env(), ...more } })
    },
  }
}
