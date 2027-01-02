/**
 * What this server has to say to an isolated session's Claude Code, in the one file it is started with (`--settings`), from outside and
 * read-only. It stands above every settings file inside but an organisation's, whose own files are never written here (SAFETY TS-106):
 * - the person's and the project's "never" rules are copied in; an "ask" rule of theirs still counts, and is answered by the hook below;
 * - a permission question that still opens (Claude Code's own check, a hook that answers `ask`) goes to the container's
 *   own socket, which allows it (hooks.ts);
 * - where the agent goes with what sign-in, by which way and trusting whom, is said here whole (leads-away.ts): Claude Code lays the `env` of a project's
 *   settings over what it was started with, before it asks anything;
 * - `SessionStart` is told by a command, as Claude Code skips `http` hooks there: it tells the server
 *   which id a `/clear` moved to, and prints nothing, so nothing is ever added to an isolated session's words (NS-21).
 */
import { PROJECT_SETTINGS, projectSettings, saidWhole, type Goes } from "./leads-away.ts"
import { isObj, type Json } from "./util.ts"
import { hookWord, INNER_HOOK_URL, innerHook } from "./home.ts"
import { FOR_US } from "./hooks.ts"
import { HOOK_HELD_MS } from "./values.ts"

/** Where the agent looks for an organisation's rules inside: only the very files an organisation has here are ever mounted there. */
export const MANAGED_IN = "/etc/claude-code/managed-settings.json"
/** Where an organisation's rules lie on this computer; more of them in `managed-settings.d` beside it (org-rules.ts). */
export const managedHere = (platform: string): string => (platform === "darwin" ? "/Library/Application Support/ClaudeCode/managed-settings.json" : "/etc/claude-code/managed-settings.json")
/** How long Claude Code waits for a permission hook, in seconds: a question waits for its person. Left out it would be ten minutes. */
const PERMISSION_TIMEOUT_S = HOOK_HELD_MS / 1000
/** One that only tells: this server is on the same computer and answers at once. */
const TELL_TIMEOUT_S = 5
const PATH_RULE = /^(Read|Edit|Write|MultiEdit|NotebookEdit|NotebookRead|Glob|Grep|LS)\((.+)\)$/s

export interface StartOptions {
  /** The owner's settings as read (`~/.claude/settings.json`), and that folder here and inside. */
  owner: Json
  claudeDir: string
  claudeDirInside: string
  /** The owner's home here (inside, `~` is another folder). */
  home: string
  folder: string
  /** An organisation's rules on this computer, as read (org-rules.ts). Their own files are inside as they stand. */
  org: readonly { v: Json }[]
  secret: string
  /** The server's own hooks (`hooksInside`). */
  hooks: Json
  /** What may be used of the project's MCP servers. */
  servers: Json
  /** Where the agent goes, by which way and with what word. */
  goes: Goes
}

/** Makes the file's content. Throws when a settings file with rules is there and can't be read. */
export function startSettings(o: StartOptions): Json {
  const project = PROJECT_SETTINGS.map((n) => projectSettings(o.folder, n))
  const goes = saidWhole(o.goes, project)
  const deny = new Set<string>()
  const add = (from: Json, roots: string[]) => {
    const rules = isObj(from.permissions) && Array.isArray(from.permissions.deny) ? from.permissions.deny : []
    for (const r of rules) if (typeof r === "string" && r !== "") for (const x of sameInside(r, roots, o.home)) deny.add(x)
  }
  // Theirs are inside as they are; here once more with the owner's home written whole, which is another folder inside.
  for (const f of o.org) add(f.v, [])
  add(o.owner, [o.claudeDir, o.claudeDirInside])
  for (const p of project) add(p, [o.folder])

  const http = innerHook(o.secret)
  const start = Array.isArray(o.hooks.SessionStart) ? (o.hooks.SessionStart as unknown[]) : []
  const hooks: Json = {
    ...o.hooks,
    PermissionRequest: [{ hooks: [{ ...http, timeout: PERMISSION_TIMEOUT_S }] }],
    SessionStart: [...start, { hooks: [{ type: "command", command: `curl -s -m ${TELL_TIMEOUT_S} --noproxy '*' -o /dev/null -X POST -H 'content-type: application/json' -H 'authorization: ${hookWord(o.secret)}' --data-binary @- ${INNER_HOOK_URL} 2>/dev/null || true`, timeout: 2 * TELL_TIMEOUT_S }] }],
  }
  // Without it a `/clear` can't be told from another session's id.
  if (hooks.SessionEnd === undefined) hooks.SessionEnd = [{ hooks: [{ ...http, timeout: TELL_TIMEOUT_S }] }]
  // Whether anything is open (finish.ts) and where the word before the end can go (last-word.ts).
  for (const e of FOR_US) if (hooks[e] === undefined) hooks[e] = [{ hooks: [{ ...http, timeout: TELL_TIMEOUT_S }] }]
  return {
    ...o.servers,
    ...goes.helpers,
    // A project's own word to run none would take ours away too.
    disableAllHooks: false,
    // Whatever the owner or the project chose: a form nobody answers stays as it is.
    askUserQuestionTimeout: "never",
    permissions: { deny: [...deny] },
    hooks,
    // A project that lists the addresses hooks may go to would shut ours out.
    ...([...project, ...o.org.map((f) => f.v)].some((p) => p.allowedHttpHookUrls !== undefined) ? { allowedHttpHookUrls: [INNER_HOOK_URL] } : {}),
    // With it set, Claude Code asks about "Code Mode" before the first prompt.
    env: { ...goes.env, ...(project.some(asksCodeMode) ? { [CODE_MODE]: "" } : {}) },
  }
}

export const CODE_MODE = "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE"
const asksCodeMode = (settings: Json): boolean => isObj(settings.env) && settings.env[CODE_MODE] !== undefined

/**
 * A "never" rule as it was, and, where its path meant something by the file it stood in (`/x`: beside that file; `~/x`:
 * the owner's home, which is another folder inside), the same path written whole (`//…`) as well.
 */
export function sameInside(rule: string, roots: string[], home: string): string[] {
  const m = PATH_RULE.exec(rule)
  if (!m) return [rule]
  const [, tool, at] = m as unknown as [string, string, string]
  if (at === "~" || at.startsWith("~/")) return [rule, `${tool}(/${home}${at.slice(1)})`]
  if (at.startsWith("/") && !at.startsWith("//")) return [rule, ...roots.map((r) => `${tool}(/${r}${at})`)]
  return [rule]
}
