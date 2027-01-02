/**
 * What Claude Code is started with so that it tells this server what happens and asks through it: the JSON for `--settings`
 * (DESIGN §10.27, §10.30). It holds this installation's key, so it belongs into a file of the owner's and never on a command line. The key goes in
 * a header, never in an address: Claude Code writes the address of every hook that succeeded into the conversation.
 */
import { GATE_TIMEOUT_S, HOOK_TIMEOUT_S, PERMISSION_TIMEOUT_S } from "../numbers.ts"

/** The gate hears the same event as another hook, so it has an address of its own beneath the event's. */
export const GATE_PATH = "PreToolUse/gate"

/** The first version that knows `Interrupt`; older ones stop at start on a warning if it is named (recorded). */
const INTERRUPT_FROM = "2.1.335"
/** The first version that holds a call back when its hook can't answer (`onFailure`, measured). */
export const GATE_FROM = "2.1.295"

/** The calls that start work of a helper's or give it more. */
const GATE_TOOLS = ["Agent", "SendMessage", "Workflow"] as const
export type GateTool = (typeof GATE_TOOLS)[number]
export const isGateTool = (tool: unknown): tool is GateTool => (GATE_TOOLS as readonly unknown[]).includes(tool)

/** The events told by `http` hooks, by the alphabet. */
const EVENTS = [
  "PermissionDenied", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "PreToolUse", "SessionEnd", "Stop", "StopFailure", "SubagentStart",
  "SubagentStop", "UserPromptSubmit",
] as const

/** `a` ≥ `b` for dotted versions; false when `a` can't be read. */
export function versionAtLeast(a: string | undefined, b: string): boolean {
  const [pa, pb] = [a, b].map((v) => /^(\d+)\.(\d+)\.(\d+)/.exec(v?.trim() ?? ""))
  if (!pa || !pb) return false
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i])
    if (d !== 0) return d > 0
  }
  return true
}

/** Where the hooks go, up to the event's name, and the key they bring. */
export interface HooksAt {
  url: string
  key: string
}
/** What a hook of Nebrio's proves itself with (`Authorization`). */
export const bearer = (key: string): string => `Bearer ${key}`

export interface SettingsParts {
  at: HooksAt
  version: string | undefined
  /** The program's command for a session's start, where Claude Code calls no `http` hook; null: none, and nothing is asked then. */
  startCommand: string | null
  /** "Always" is on for what starts now. */
  gate: boolean
  workflowsOff: boolean
}

export function claudeSettings(o: SettingsParts): Record<string, unknown> {
  const headers = { Authorization: bearer(o.at.key) }
  const http = (event: string, timeout: number, more: object = {}) => ({ type: "http", url: `${o.at.url}/${event}`, headers, timeout, ...more })
  const every = (hook: object) => ({ matcher: "*", hooks: [hook] })
  const hooks: Record<string, unknown[]> = {}
  for (const e of EVENTS) hooks[e] = [every(http(e, e === "PermissionRequest" ? PERMISSION_TIMEOUT_S : HOOK_TIMEOUT_S))]
  if (versionAtLeast(o.version, INTERRUPT_FROM)) hooks.Interrupt = [every(http("Interrupt", HOOK_TIMEOUT_S))]
  if (o.startCommand !== null) hooks.SessionStart = [every({ type: "command", command: o.startCommand, timeout: HOOK_TIMEOUT_S })]
  const gate = o.gate && versionAtLeast(o.version, GATE_FROM)
  // The one hook without whose answer the call is stopped: on every other a dead server would stop the whole session.
  if (gate) hooks.PreToolUse!.push({ matcher: GATE_TOOLS.join("|"), hooks: [http(GATE_PATH, GATE_TIMEOUT_S, { onFailure: "block" })] })
  // Whatever the person's own settings say: a form nobody answers would go on by itself with what was chosen so far.
  return { hooks, askUserQuestionTimeout: "never", ...(gate && o.workflowsOff ? { disableWorkflows: true } : {}) }
}
