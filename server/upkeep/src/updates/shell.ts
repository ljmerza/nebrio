/**
 * What the person's own terminal gives a program: its search path and the variables the three programs document (DESIGN §11.5). A server that runs as
 * a service has neither, so the login shell is asked, at the server's start and at each look, and not waited for longer than it may take.
 */
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { userInfo } from "node:os"
import { fileURLToPath } from "node:url"
import { agentEnv, withoutSignIn } from "../../../terminals/src/index.ts"
import { SHELL_ANSWERS_MS } from "../numbers.ts"
import type { Timer } from "../ports.ts"

/**
 * The variables asked for, by the alphabet; beside each where it is documented. None holds a key: a sign-in in the shell's environment isn't
 * asked for, and doesn't come along.
 */
export const ASKED_VARIABLES: readonly string[] = [
  "ALL_PROXY", // curl's manual, "Environment": the way out, for an updater behind a proxy
  "BUILD_NUMBER", // `copilot help environment` 1.0.129: a build machine, where Copilot doesn't update itself
  "CI", // the same
  "CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE", // code.claude.com/docs/en/env-vars, read 2026-12-24
  "CLAUDE_CONFIG_DIR", // the same
  "CODEX_HOME", // developers.openai.com/codex/config-reference, read 2026-12-24
  "COPILOT_AUTO_UPDATE", // `copilot help environment` 1.0.129
  "COPILOT_CACHE_HOME", // the same
  "COPILOT_HOME", // the same
  "COPILOT_PKG_CACHE_HOME", // the same
  "DISABLE_AUTOUPDATER", // code.claude.com/docs/en/env-vars, read 2026-12-24
  "DISABLE_UPDATES", // the same
  "HOME", // POSIX
  "HTTP_PROXY", // curl's manual
  "http_proxy", // the same
  "HTTPS_PROXY", // the same
  "https_proxy", // the same
  "NO_PROXY", // the same
  "no_proxy", // the same
  "NODE_EXTRA_CA_CERTS", // Node.js 24 documentation, "Command-line API": a company's own certificate
  "PATH", // POSIX
  "RUN_ID", // `copilot help environment` 1.0.129
  "SYSTEM_COLLECTIONURI", // the same
  "XDG_CACHE_HOME", // XDG Base Directory Specification 0.8
  "XDG_CONFIG_HOME", // the same
  "XDG_DATA_HOME", // the same
]

const SAYS = fileURLToPath(new URL("./shell-says.ts", import.meta.url))
/** All of a shell's variables at their longest (Linux gives a program 2 MB for them and its words together), without what a start file prints forever. */
const MOST = 1024 * 1024

export type FromShell = Record<string, string>

export interface LoginShellOptions {
  timer: Timer
  /** The person's login shell (default: the one the system keeps for them). */
  shell?: string
  /** What the shell itself starts with (default: the server's, without what isn't a child's). */
  env?: Record<string, string>
}

/** Null: there is no shell to ask, or it didn't answer in time. */
export function askLoginShell(o: LoginShellOptions): Promise<FromShell | null> {
  const shell = o.shell ?? shellOfUser()
  if (!shell?.startsWith("/")) return Promise.resolve(null)
  const mark = `<${randomBytes(12).toString("hex")}>`
  const quoted = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`
  const words = [process.execPath, "--disable-warning=ExperimentalWarning", SAYS, mark, ...ASKED_VARIABLES].map(quoted).join(" ")
  return new Promise((resolve) => {
    let said = ""
    let over = false
    const end = (v: FromShell | null): void => {
      if (over) return
      over = true
      cancel()
      try {
        process.kill(-c.pid!, "SIGKILL")
      } catch {
        // it has ended
      }
      resolve(v)
    }
    // As a terminal starts it: a login shell that reads what the person set up for typing. A session of its own, so that it can't take a terminal.
    const c = spawn(shell, ["-l", "-i", "-c", words], { detached: true, stdio: ["ignore", "pipe", "ignore"], env: o.env ?? agentEnv(withoutSignIn({ ...process.env } as Record<string, string>)), cwd: "/" })
    const cancel = o.timer.after(SHELL_ANSWERS_MS, () => end(null))
    c.on("error", () => end(null))
    // As text from the stream itself: it keeps the half of a letter until the other half comes.
    c.stdout.setEncoding("utf8").on("data", (more: string) => {
      said += more
      if (said.length > MOST) return end(null)
      const found = between(said, mark)
      if (found) end(found)
    })
    c.on("close", () => end(between(said, mark)))
  })
}

function between(said: string, mark: string): FromShell | null {
  const from = said.indexOf(mark)
  const to = from < 0 ? -1 : said.indexOf(mark, from + mark.length)
  if (to < 0) return null
  try {
    const v: unknown = JSON.parse(said.slice(from + mark.length, to))
    if (typeof v !== "object" || v === null) return null
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => ASKED_VARIABLES.includes(e[0]) && typeof e[1] === "string"))
  } catch {
    return null
  }
}

function shellOfUser(): string | undefined {
  try {
    return userInfo().shell ?? undefined
  } catch {
    return undefined
  }
}
