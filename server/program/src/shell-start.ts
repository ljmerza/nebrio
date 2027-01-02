/**
 * What a session typed in the person's own shell starts with beside what they typed (DESIGN §9.2, §10.5, §10.27): the server's hooks and the person's
 * "never" rules, in the one `--settings` file every start of Nebrio's gets. The account in use comes with the terminals' own answer; only for a
 * conversation the person names is the account asked here, since that one goes on where it lies.
 *
 * What it runs on comes from the one place too (§10.37): the entry new sessions start on, or that of the conversation named. Whoever has said in their own shell
 * where Claude Code goes, by a folder, a key, an address or `--settings`, has chosen themselves, and nothing is put over it.
 *
 * The person's words and environment never go to the server, but for the id of a conversation they name, the folder they are in, and whether they chose.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { isModelVariable, leadsClaude } from "../../terminals/src/elsewhere.ts"
import { SHELL_ANSWER_CHARS, SHELL_ANSWER_MS } from "../../terminals/src/numbers.ts"
import type { AdminRun } from "../../way-in/src/admin.ts"

export type ShellAgent = "claude_code" | "codex"
const FOLDER = { claude_code: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" } as const
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// ---- the server's half ------------------------------------------------------------------------------------------------------------------

export interface StartFile {
  file: string
  /** "Never" rules are in it: a start without it would run without them in an added account. */
  never: boolean
}
/** What a start in the shell goes with, by the one place. */
export interface ShellGiven {
  /** With the key where there is one: it goes to this one process of the owner's, over a socket only they can open, and into no file. */
  env: Record<string, string>
  /** For the one settings file. */
  settings: Record<string, unknown>
  /** What it is called, where it isn't a subscription. */
  on?: string
}
export interface ShellDoorOptions {
  /** The terminals' `holdCommand`: everything else goes there. */
  hold: (c: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>
  may(): boolean
  /** For a start of Claude Code; null: nothing to give. `over`: laid over the rest. */
  settings(over?: Record<string, unknown>): StartFile | null
  /** What it goes with. `says`: why it can't start so. */
  given(at: { conversation?: string; folder?: string }): Promise<ShellGiven | { says: string }>
  /** What new sessions start on is called, where it isn't a subscription. */
  newOn(): string | undefined
  /** Whether another account than the agent's usual one is in use. */
  added(agent: ShellAgent): boolean
  /** The account folder this conversation lies in, `usual`, or undefined: not known. */
  folderOf(agent: ShellAgent, conversation: string): string | "usual" | undefined
}

export function shellDoor(o: ShellDoorOptions): AdminRun {
  return async (c) => {
    if (c.cmd !== "start_with") return o.hold(c)
    if (c.agent !== "claude_code" && c.agent !== "codex") return { ok: false, says: "Name an agent." }
    if (!o.may()) return { ok: false, says: "Not now." }
    const conversation = typeof c.conversation === "string" && ID.test(c.conversation) ? c.conversation.toLowerCase() : undefined
    const lies = conversation !== undefined ? o.folderOf(c.agent, conversation) : undefined
    const claude = c.agent === "claude_code"
    const g = claude && c.chosen !== true ? await o.given({ ...(conversation !== undefined ? { conversation } : {}), ...(typeof c.folder === "string" && path.isAbsolute(c.folder) ? { folder: c.folder } : {}) }) : undefined
    if (g && "says" in g) return { ok: true, added: o.added(c.agent), not: g.says }
    const s = claude ? o.settings(g?.settings) : null
    const on = g ? g.on : claude ? o.newOn() : undefined
    return { ok: true, added: o.added(c.agent), ...(g && Object.keys(g.env).length > 0 ? { env: g.env } : {}), ...(on !== undefined ? { on } : {}), ...(s ? { settings: s.file, never: s.never } : {}), ...(lies !== undefined ? { lies } : {}) }
  }
}

/** Writes the settings of a start, whole and for the owner alone, under a name of its content; what is there already is left. */
export function keepSettings(folder: string, settings: Record<string, unknown> | null): StartFile | null {
  if (settings === null) return null
  const text = JSON.stringify(settings)
  const file = path.join(folder, `claude-settings-${createHash("sha256").update(text).digest("hex").slice(0, 16)}.json`)
  if (!fs.existsSync(file)) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    const tmp = `${file}.shell-${process.pid}`
    fs.writeFileSync(tmp, text, { mode: 0o600 })
    fs.renameSync(tmp, file)
  }
  const deny = (settings.permissions as { deny?: unknown } | undefined)?.deny
  return { file, never: Array.isArray(deny) && deny.length > 0 }
}

// ---- the shell's half -------------------------------------------------------------------------------------------------------------------

/** The server's answer, or null when none came in time or nobody is there. */
function ask(door: string, what: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let got = ""
    const sock = net.createConnection(door)
    const timer = setTimeout(() => done(null), SHELL_ANSWER_MS)
    function done(v: Record<string, unknown> | null): void {
      clearTimeout(timer)
      sock.destroy()
      resolve(v)
    }
    sock.on("error", () => done(null))
    sock.on("close", () => done(null))
    sock.on("connect", () => sock.write(`${JSON.stringify(what)}\n`))
    sock.setEncoding("utf8")
    sock.on("data", (d: string) => {
      got += d
      const end = got.indexOf("\n")
      if (end < 0) return got.length > SHELL_ANSWER_CHARS ? done(null) : undefined
      try {
        const a: unknown = JSON.parse(got.slice(0, end))
        done(typeof a === "object" && a !== null ? (a as Record<string, unknown>) : null)
      } catch {
        done(null)
      }
    })
  })
}

/** The conversation the person names, where they name one by its id. */
function named(agent: ShellAgent, args: readonly string[]): string | undefined {
  const at = args.findIndex((a) => (agent === "codex" ? a === "resume" : a === "--resume" || a === "-r"))
  const id = at >= 0 ? args[at + 1] : agent === "codex" ? undefined : args.find((a) => a.startsWith("--resume="))?.slice("--resume=".length)
  return id !== undefined && ID.test(id) ? id : undefined
}

/** Names and paths come from others: nothing in them moves the cursor. The cleaner of the other commands would take longer to load than the agent waits. */
const shown = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]/gu, "?")

export interface ShellWords {
  /** As `process.argv`: node, this program, `<door> <claude|codex> <program> -- [arguments…]`. */
  argv: string[]
  env: Record<string, string | undefined>
}
/** Where the person's own arguments begin. */
const ARGS_AT = 6

/** The same start with what the server gives. Null: the agent is to start as without the line, not held. */
export async function startWith(argv: string[], env: ShellWords["env"], tell: (says: string) => void, folder = process.cwd()): Promise<ShellWords | null> {
  const as = { argv, env }
  const [door, name] = argv.slice(2)
  if (!door || (name !== "claude" && name !== "codex") || argv[ARGS_AT - 1] !== "--") return as
  const agent: ShellAgent = name === "codex" ? "codex" : "claude_code"
  const args = argv.slice(ARGS_AT)
  const conversation = named(agent, args)
  const variable = FOLDER[agent]
  /** The person has said themselves which account, if only with an empty word. */
  const chosen = env[variable] !== undefined
  const ownSettings = args.some((w) => w === "--settings" || w.startsWith("--settings="))
  const ownWay = chosen || Object.keys(env).some((k) => leadsClaude(k) && (env[k] ?? "") !== "")
  const a = await ask(door, { cmd: "start_with", agent, folder, ...(ownWay || ownSettings ? { chosen: true } : {}), ...(conversation ? { conversation } : {}) })
  if (a?.ok !== true) return null
  if (typeof a.not === "string") {
    tell(`nebrio: this one starts as without Nebrio: ${shown(a.not.replace(/^Not started: /, ""))}\n`)
    return null
  }
  const on = typeof a.on === "string" ? shown(a.on) : undefined
  // Held, it would start with the account in use, where this conversation isn't; the usual folder is meant by naming none.
  if (!chosen && a.lies === "usual" && a.added === true) {
    if (on !== undefined && a.env !== undefined) tell(`nebrio: this one starts with your default account, not on "${on}": its conversation lies there. Restart it on "${on}" from the app.\n`)
    return null
  }
  const given = typeof a.env === "object" && a.env !== null ? Object.fromEntries(Object.entries(a.env).filter((x): x is [string, string] => typeof x[1] === "string" && (x[0] === variable || leadsClaude(x[0]) || isModelVariable(x[0])))) : {}
  if (on !== undefined && a.env !== undefined) tell(`nebrio: runs on "${on}".\n`)
  else if (on !== undefined && ownSettings && !ownWay) tell(`nebrio: this one doesn't run on "${on}": beside your own --settings there is no room for what it needs.\n`)
  const next = { ...env, ...given, ...(!chosen && typeof a.lies === "string" && path.isAbsolute(a.lies) ? { [variable]: a.lies } : {}) }
  if (typeof a.settings !== "string" || !path.isAbsolute(a.settings)) return { argv, env: next }
  if (ownSettings) {
    // In the usual folder the agent reads the rules itself; in another it would run without them.
    if (chosen || a.never !== true || (a.added !== true && typeof a.lies !== "string")) return { argv, env: next }
    tell('nebrio: this one starts with your default account: beside your own --settings there is no room for your "never" rules in the one in use.\n')
    return null
  }
  return { argv: [...argv.slice(0, ARGS_AT), "--settings", a.settings, ...args], env: next }
}
