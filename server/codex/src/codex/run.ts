/**
 * Running the `codex` program: short commands (`--version`, `app-server daemon …`) and the private server. Never through a
 * shell, never anything named `claude` (SPEC's safety rule), with a time limit, and nothing it prints is logged.
 */
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { liesOnDriveOfWindows, thisIsUnderWindows } from "../../../codec/src/index.ts"
import { isInherited } from "../../../terminals/src/names.ts"
import { COMMAND_MS, OUTPUT_MAX } from "../numbers.ts"

/** The program, and words always put before the subcommand (a test runs a script through `node`). */
export interface CodexProgram {
  command: string
  args?: string[]
  /** Variables added to the environment it gets (e.g. `CODEX_HOME`). */
  env?: Record<string, string>
}

/**
 * How a short command came out, which is all that is ever asked of one: `done`: it ended and called it well; `failed`: it ended otherwise;
 * `not_there`: nothing could be started; `too_long`: it was ended here. `said`: what it printed as its answer. Its complaints aren't kept.
 */
export interface Ran {
  end: "done" | "failed" | "not_there" | "too_long"
  said: string
}

export interface Runner {
  run(p: CodexProgram, args: string[], o?: { timeoutMs?: number }): Promise<Ran>
  spawn(p: CodexProgram, args: string[]): ChildProcessWithoutNullStreams
}

export class NotAllowed extends Error {
  constructor() {
    super("not_allowed")
  }
}

/** The one check every start goes through: the program is never one called claude (SPEC: never run it, for anything). */
export function allowedProgram(p: CodexProgram): void {
  for (const part of [p.command, ...(p.args ?? []).slice(0, 1)]) {
    if (/claude/i.test(path.basename(part))) throw new NotAllowed()
  }
}

function envFor(p: CodexProgram): NodeJS.ProcessEnv {
  // LISTS 14: nothing that tells a child whose child it is. With a berth's key a script of Codex's could announce work under that berth's session (TS-139).
  const env: NodeJS.ProcessEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => isInherited(k))), ...(p.env ?? {}) }
  // A service has no terminal; keep the program from trying to be interactive or colourful.
  delete env.TERM_PROGRAM
  // DESIGN §10.5: a long-lived sign-in of the other agent isn't handed on. Dropped by name; what it holds isn't looked at.
  delete env.CLAUDE_CODE_OAUTH_TOKEN
  env.NO_COLOR = "1"
  return env
}

const endOf = (err: (Error & { code?: unknown; killed?: boolean }) | null): Ran["end"] =>
  err === null ? "done" : err.code === "ENOENT" || err.code === "EACCES" ? "not_there" : err.killed ? "too_long" : "failed"

export const realRunner: Runner = {
  run(p, args, o = {}) {
    try {
      allowedProgram(p)
    } catch (e) {
      return Promise.reject(e)
    }
    const timeoutMs = o.timeoutMs ?? COMMAND_MS
    return new Promise((resolve) => {
      const child = execFile(
        p.command,
        [...(p.args ?? []), ...args],
        { env: envFor(p), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: OUTPUT_MAX, windowsHide: true, shell: false },
        (err, said) => resolve({ end: endOf(err), said: String(said ?? "") }),
      )
      child.stdin?.end()
    })
  },
  spawn(p, args) {
    allowedProgram(p)
    return spawn(p.command, [...(p.args ?? []), ...args], { env: envFor(p), stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: false })
  },
}

/**
 * Where a `codex` may be installed, for a service that doesn't have the person's PATH. Only paths
 * named exactly `codex` are returned, existing and executable; one on a drive of Windows' (Linux under Windows) is left out.
 */
export function codexCandidates(o: { home?: string; pathVar?: string; underWindows?: boolean } = {}): string[] {
  const underWindows = o.underWindows ?? thisIsUnderWindows()
  const home = o.home ?? os.homedir()
  const dirs: string[] = []
  for (const d of (o.pathVar ?? process.env.PATH ?? "").split(path.delimiter)) if (d) dirs.push(d)
  dirs.push("/usr/local/bin", path.join(home, ".npm-global/bin"), path.join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/bin")
  try {
    const nvm = path.join(home, ".nvm/versions/node")
    for (const v of fs.readdirSync(nvm)) dirs.push(path.join(nvm, v, "bin"))
  } catch {
    /* no nvm */
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const d of dirs) {
    if (underWindows && liesOnDriveOfWindows(d)) continue
    const f = path.join(d, "codex")
    let real: string
    try {
      fs.accessSync(f, fs.constants.X_OK)
      real = fs.realpathSync(f)
    } catch {
      continue
    }
    if (seen.has(real) || /claude/i.test(path.basename(real))) continue
    seen.add(real)
    out.push(f)
  }
  return out
}

/** What a command said, when that is one JSON object and nothing else, as `daemon version` prints it. Undefined for anything else. */
export function onlyJsonObject(said: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(said)
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
