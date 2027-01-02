/** The agents' programs as the host found them. Nothing here looks for one, and none is ever run by its bare name. */
import fs from "node:fs"
import path from "node:path"

export interface ProgramRef {
  /** Absolute. */
  command: string
  /** Arguments before the agent's own; none for a real installation. */
  argsBefore?: string[]
}

/** The program as a real file, to be laid into a container; null where there is none, or where another program runs it. */
export function programFile(p: ProgramRef | null): string | null {
  if (!p || p.argsBefore?.length) return null
  try {
    return fs.realpathSync(p.command)
  } catch {
    return null
  }
}

/** The agent's own settings folder is told to it only where it isn't the usual one (DESIGN §10.5). */
export function claudeEnv(o: { env: NodeJS.ProcessEnv; home: string; claudeConfigDir: string }): Record<string, string> {
  return {
    ...(path.resolve(o.claudeConfigDir) !== path.join(o.home, ".claude") ? { CLAUDE_CONFIG_DIR: o.claudeConfigDir } : {}),
    // A server that was handed another home gives it on, so that nothing it starts looks into the real one.
    ...(o.env.HOME && o.env.HOME !== process.env.HOME ? { HOME: o.env.HOME } : {}),
  }
}

/** The file handed to a session with `--settings`, by its command line. */
export function settingsFileIn(argv: readonly string[] | undefined): string | undefined {
  const i = argv?.indexOf("--settings") ?? -1
  const file = i >= 0 ? argv![i + 1] : undefined
  return file && path.isAbsolute(file) ? file : undefined
}

/** What tells an agent from outside which sign-in to use; it counts before any choice made here. */
const OUTSIDE = ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const
export const OUTSIDE_TOKEN = OUTSIDE[0]
/** Their names, never a value. `usual`: set, but to the folder the agent uses anyway, so that no session goes elsewhere. */
export function setOutside(env: NodeJS.ProcessEnv, home: string): { elsewhere: string[]; usual: string[] } {
  const set = OUTSIDE.filter((v) => (env[v] ?? "") !== "")
  const usual = set.filter((v) => v !== OUTSIDE_TOKEN && path.resolve(env[v]!) === path.join(home, v === "CODEX_HOME" ? ".codex" : ".claude"))
  return { elsewhere: set.filter((v) => !usual.includes(v)), usual }
}
