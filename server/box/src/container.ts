/**
 * What every container, volume and image of the isolated sessions is called and bears (DESIGN §10.1): `nebrio-box…` for names, three
 * labels, by which this server's own are told from another server's in the same Docker. And the agent's arguments that mean the same inside.
 */
import { createHash } from "node:crypto"

export interface Folder {
  path: string
  writable: boolean
}

export const CLAUDE_IN = "/opt/claude/claude"
/** Where the porch finds the server's sockets. */
export const SOCK_IN = "/run/nebrio-box"
/** The scripts and programs of ours in the image. */
export const OURS_IN = "/usr/local/lib/nebrio-box"
/** The session's user inside, and its home. */
export const USER_IN = "sealed"
export const HOME_IN = "/home/sealed"

export const LABEL = "nebrio.box"
export const LABEL_SERVER = "nebrio.server"
export const LABEL_SESSION = "nebrio.session"

/**
 * The mark of a server that has no id of its own (its identity can't be read): by its state folder. Any other bears its `serverId`; what bears another
 * mark is never touched.
 */
export const serverTag = (stateDir: string): string => createHash("sha256").update(stateDir).digest("hex").slice(0, 10)
export const containerName = (sessionId: string): string => `nebrio-box-${sessionId}`
/** One command of the agent's with no session: signing in, being asked. `ref`: see `REF`. */
export const onceName = (ref: string): string => `nebrio-box-once-${ref}`

export function labelArgs(tag: string, sessionId?: string): string[] {
  return ["--label", `${LABEL}=1`, "--label", `${LABEL_SERVER}=${tag}`, ...(sessionId !== undefined ? ["--label", `${LABEL_SESSION}=${sessionId}`] : [])]
}
export const ownFilter = (tag: string): string[] => ["--filter", `label=${LABEL}=1`, "--filter", `label=${LABEL_SERVER}=${tag}`]

/** Docker's `--mount` value; a comma or a control character would split it, so it's refused. */
export function mountArg(src: string, dst: string, readonly: boolean): string {
  for (const p of [src, dst]) if (/[,\u0000-\u001f\u007f]/.test(p)) throw new Error("a mount path has a comma or a control character")
  return `type=bind,src=${src},dst=${dst}${readonly ? ",readonly" : ""}`
}

/** What a start may hand on: the model, the conversation, the words it is told, the tools it doesn't get, whose settings count. */
const KEEP_VALUE: ReadonlySet<string> = new Set([
  "--agent", "--append-system-prompt", "--effort", "--fallback-model", "--model", "--name", "--resume", "--session-id", "--setting-sources",
])
/** Those whose value is a sentence and may have more than one line. */
const WORDS: ReadonlySet<string> = new Set(["--append-system-prompt"])

/**
 * The arguments Claude Code gets inside: of those the start gives only the ones that mean the same there, and what every isolated session is
 * started with. Everything else is left out: a flag that nobody here knows could open something.
 */
export function sealedClaudeArgs(given: readonly string[], o: { sessionId: string; readFolders: string[]; topSettings: string }): { args: string[]; resumes: string | null; forks: boolean } {
  const out: string[] = []
  let resumes: string | null = null
  let forks = false
  let sessionGiven = false
  for (let i = 0; i < given.length; i++) {
    const a = given[i]!
    if (a === "--") break
    const eq = a.indexOf("=")
    const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a
    const inline = a.startsWith("--") && eq > 0 ? a.slice(eq + 1) : undefined
    if (KEEP_VALUE.has(flag)) {
      const v = inline ?? given[i + 1]
      if (inline === undefined) i++
      if (typeof v !== "string" || (inline === undefined && v.startsWith("-"))) continue
      if ((WORDS.has(flag) ? /[\u0000-\u0008\u000b-\u001f]/ : /[\u0000-\u001f]/).test(v)) continue
      if (flag === "--resume") resumes = v
      if (flag === "--session-id") {
        if (v !== o.sessionId) continue
        sessionGiven = true
      }
      out.push(flag, v)
    } else if (flag === "--disallowedTools") {
      // As many names as follow.
      const names = inline !== undefined ? [inline] : []
      while (inline === undefined && i + 1 < given.length && !given[i + 1]!.startsWith("-")) names.push(given[++i]!)
      const good = names.filter((n) => /^[A-Za-z0-9_,*()-]{1,200}$/.test(n))
      if (good.length > 0) out.push(flag, ...good)
    } else if (a === "--fork-session") {
      forks = true
      out.push(a)
    }
  }
  // A new conversation gets the id the server gave it, so its hooks and its file are known from the first moment.
  if ((!resumes || forks) && !sessionGiven) out.push("--session-id", o.sessionId)
  out.push("--dangerously-skip-permissions", "--settings", o.topSettings)
  for (const f of o.readFolders) out.push("--add-dir", f)
  return { args: out, resumes, forks }
}
