/**
 * How a change of an agent's setup is judged (PROTOCOL §6.8, LISTS §6; SAFETY AS-13 to AS-16): never from a device, only with a yes to exactly this, or
 * just saved. Every change, an undo and a whole text alike, is judged by the file's values before and after and never by the kind of request, so a text
 * or an undo can't do what a single change may not.
 */
import type { Risk, SetupChange } from "../../../codec/src/index.ts"
import type { Judge, Judged, Verdict } from "../ports.ts"
import { SETUP_SHOWN_MOST } from "../numbers.ts"
import { AGENT_NAMES, type AgentKind } from "../ports.ts"
import { clean } from "../text/shown.ts"
import type { JPath } from "../text/jsonc.ts"
import { claudeSecretPlace, CLAUDE_HELPERS, codexSecretPlace, holdsSecret, NEVER_SHOWN, serverSecretPlace, withheld, type SecretPlace } from "./covers.ts"
import { getIn, isObj, same, type Obj } from "./doc.ts"
import { bringsSignIn, carriesSignIn, NOT_FROM_HERE } from "./sign-ins.ts"

// ---- names that say themselves what they do (LISTS §6; each list alphabetical) ----

/** One of these as a whole word of a name. */
const SKIPS: ReadonlySet<string> = new Set(["bypass", "dangerous", "dangerously", "fake", "insecure", "skip", "unsafe"])
/** `disable` or `no`, and then one of these. */
const CHECKS = /^(?:checks?|permissions?|prompts?|sandbox|verification|verify)$/
/** The makers' own beginnings of a variable's name: what the variable says begins behind them. */
const MAKERS = /^(?:ANTHROPIC|CLAUDE|CLAUDE_CODE|CODEX|OPENAI)_/
/** By documentation, which the rule doesn't find: Claude Code's and Node's, as LISTS §6 has them. */
const REFUSED_VARIABLES: ReadonlySet<string> = new Set(["CLAUDE_CODE_SANDBOXED", "IS_SANDBOX", "NODE_TLS_REJECT_UNAUTHORIZED"])

/** Whether a name plainly says that it skips, bypasses or fakes a check. */
export function saysItSkips(name: string): boolean {
  if (/dangerous/i.test(name)) return true
  const words = name.replace(MAKERS, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  return words.some((w) => SKIPS.has(w)) || ((words[0] === "disable" || words[0] === "no") && words.slice(1).some((w) => CHECKS.test(w)))
}

// ---- variables ----

/** Looks, language, models, limits and reports that stay away: nothing that runs or sends. From the agents' documentation; alphabetical. */
const HARMLESS_VARIABLES: ReadonlySet<string> = new Set([
  "ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "CLAUDE_CODE_DISABLE_TERMINAL_TITLE", "CLAUDE_CODE_MAX_OUTPUT_TOKENS", "DISABLE_AUTOUPDATER", "DISABLE_BUG_COMMAND",
  "DISABLE_COST_WARNINGS", "DISABLE_ERROR_REPORTING", "DISABLE_NON_ESSENTIAL_MODEL_CALLS", "DISABLE_TELEMETRY", "FORCE_COLOR", "LANG", "LC_ALL", "MAX_THINKING_TOKENS",
  "NO_COLOR", "TZ",
])
/** Taking one of these away changes what runs, where data goes or who pays; of any other it gives nothing more. */
const CARRIES = /(?:_API_KEY|_AUTH_TOKEN|_BASE_URL|_CONFIG_DIR|_CUSTOM_HEADERS|_HOME|CERT|ENDPOINT|HELPER|PROXY)$|^(?:PATH|HOME|SHELL|NODE_OPTIONS|(?:AWS|CLAUDE_CODE_DISABLE|CLAUDE_CODE_USE|DYLD|GIT|LD|OTEL)_.*)$/

/** What of these runs something of itself, rather than sending it or paying for it. */
const RUNS = /HELPER$|^(?:PATH|SHELL|NODE_OPTIONS|(?:LD|DYLD|GIT)_.*)$/

export function envRisk(name: string): Risk {
  const n = name.toUpperCase()
  return REFUSED_VARIABLES.has(n) || saysItSkips(n) ? "never_on" : HARMLESS_VARIABLES.has(n) ? "harmless" : "asks"
}

// ---- settings ----

/** Settings of Claude Code about looks, language, model, effort, how long things are kept and notifications. Its documentation; alphabetical. */
export const CLAUDE_HARMLESS: ReadonlySet<string> = new Set([
  "$schema", "alwaysThinkingEnabled", "autoUpdatesChannel", "cleanupPeriodDays", "effortLevel", "language", "messageIdleNotifThresholdMs", "model", "modelSettings",
  "outputStyle", "preferredNotifChannel", "prefersReducedMotion", "promptSuggestionEnabled", "showTurnDuration", "spinnerTipsEnabled", "spinnerVerbs",
  "terminalTitleFromRename", "theme", "verbose",
])
/** Settings that run something or decide what may. The same source; alphabetical. */
export const CLAUDE_RUNS: ReadonlySet<string> = new Set([
  ...CLAUDE_HELPERS, "disableAllHooks", "disableAutoMode", "enableAllProjectMcpServers", "enabledPlugins", "extraKnownMarketplaces", "hooks", "mcpServers", "sandbox",
])
/** The same for Codex's `config.toml`; its documentation; alphabetical. */
export const CODEX_HARMLESS: ReadonlySet<string> = new Set([
  "check_for_update_on_startup", "disable_response_storage", "file_opener", "hide_agent_reasoning", "history", "model", "model_context_window", "model_reasoning_effort",
  "model_reasoning_summary", "model_verbosity", "notice", "show_raw_agent_reasoning", "tui",
])

export const NEVER_MODE = "bypassPermissions"
/** How freely the agent acts, from the least. The modes of Claude Code, the approvals and sandboxes of Codex. */
export const CLAUDE_MODES: Readonly<Record<string, number>> = { dontAsk: 0, plan: 0, default: 1, manual: 1, acceptEdits: 2, auto: 3, delegate: 3, [NEVER_MODE]: 9 }
const CODEX_APPROVALS: Readonly<Record<string, number>> = { untrusted: 0, "on-request": 1, "on-failure": 1, never: 9 }
const CODEX_SANDBOXES: Readonly<Record<string, number>> = { "read-only": 0, "workspace-write": 1, "danger-full-access": 9 }
const CODEX_WEB: Readonly<Record<string, number>> = { disabled: 0, cached: 1, indexed: 2, live: 3 }
/** How much of a skill reaches the agent. Not named: all of it. */
export const SKILL_RANK: Readonly<Record<string, number>> = { off: 0, "user-invocable-only": 1, "name-only": 2, on: 3 }

/** Tables whose keys are names somebody chose: they say nothing about what is done. */
const NAMED_BY_SOMEBODY: ReadonlySet<string> = new Set(["enabledPlugins", "extraKnownMarketplaces", "marketplaces", "mcp_servers", "mcpServers", "model_providers", "modelSettings", "plugins", "profiles", "projects", "skillOverrides"])

/** The first name on the way to a setting that says it skips a check. */
const skipping = (path: readonly string[]): string | undefined => path.find((k, i) => !NAMED_BY_SOMEBODY.has(path[i - 1] ?? "") && (saysItSkips(k) || REFUSED_VARIABLES.has(k) || k === "hide_full_access_warning"))

/** The risk shown beside a setting. */
export function settingRisk(agent: AgentKind, key: string): Risk {
  const path = key.split(".")
  if (skipping(path) !== undefined && key !== ONLY_STRICTER) return "never_on"
  return (agent === "codex" ? CODEX_HARMLESS : CLAUDE_HARMLESS).has(path[0]!) ? "harmless" : "asks"
}
/** It holds one of the words, and all it can do is take the mode away. */
const ONLY_STRICTER = "permissions.disableBypassPermissionsMode"

// ---- judging ----

/** Of several reasons the one that is said first: what runs commands, then what goes elsewhere, then what is allowed. */
const GRAVEST = ["hooks", "runs_code", "data_or_account", "allows_more", "every_folder", "unknown_setting"] as const
type Why = (typeof GRAVEST)[number]
interface Asked {
  path: readonly string[]
  why: Why
  /** What it does, after "This …". */
  what: string
  /** The exact piece that is new, where that isn't the whole value. */
  put?: unknown
}
interface Found {
  forbidden?: { says: string; field: string }
  asks: Asked[]
}
interface Diff {
  path: string[]
  before: unknown
  after: unknown
}

const UNDO_NEVER = "Undo would bring back a mode that never asks; the stricter setting stays."

/** The judge the writers of the agents' files ask. */
export function setupJudge(o: { serverName: () => string }): Judge {
  return (j) => {
    if (j.change && carriesSignIn(j.change)) return { kind: "forbidden", says: NOT_FROM_HERE, field: "change" }
    if (!j.file) return j.change ? byCommand(j, j.change, o.serverName()) : { kind: "forbidden", says: UNDO_NEVER }
    if (bringsSignIn(j.file.before, j.file.after)) return { kind: "forbidden", says: NOT_FROM_HERE, field: "change" }
    const undo = j.change === undefined
    const found = judged(j.agent, j.file.before, j.file.after)
    if (found.forbidden) return { kind: "forbidden", ...(undo ? { says: UNDO_NEVER } : found.forbidden) }
    if (found.asks.length === 0) return { kind: "fine" }
    const secret: SecretPlace = j.agent === "codex" ? codexSecretPlace : claudeSecretPlace
    const of = (p: readonly string[]): SecretPlace => (p.includes("mcpServers") ? (x) => serverSecretPlace(x.slice(p.indexOf("mcpServers") + 2)) : secret)
    const command = found.asks.map((a) => shown(a, (x) => (undo || !typedHere(x)) && of(a.path)(x))).join("\n")
    if (command.length > SETUP_SHOWN_MOST) return { kind: "forbidden", says: "This is too much to be shown whole before you agree to it. Change it in smaller steps." }
    return { kind: "ask", says: reason(GRAVEST.find((w) => found.asks.some((a) => a.why === w))!, o.serverName()), confirmation: { says: sentence(found.asks, j.file.path), command } }
  }
}

/** A command the person just typed is shown to them: agreeing to it unseen would be no yes. */
const typedHere = (path: JPath): boolean => ["args", "command", "url"].includes(String(path.findLast((k) => typeof k === "string"))) || CLAUDE_HELPERS.has(String(path[0]))

function reason(why: Why, server: string): string {
  switch (why) {
    case "hooks":
      return `Hooks run commands on ${server}.`
    case "runs_code":
      return `This can run commands on ${server}.`
    case "allows_more":
      return "This lets the agent do more without asking."
    case "data_or_account":
      return "This changes where data goes or whose account is used."
    case "every_folder":
      return "This counts for every folder, not only for this one."
    default:
      return "What this setting opens can't be said here: it is newer than this Nebrio. Look it up before you say yes."
  }
}

/** When the hook of an event runs; its documentation, alphabetical. */
const HOOK_RUNS: Readonly<Record<string, string>> = {
  PostToolUse: "after every tool", PreCompact: "before the conversation is condensed", PreToolUse: "before every tool", SessionEnd: "at the end of every session",
  SessionStart: "at the start of every session", Stop: "whenever the agent stops", SubagentStop: "whenever a sub-agent stops", UserPromptSubmit: "on every prompt",
}

function sentence(asks: readonly Asked[], file: string): string {
  const [a] = asks
  if (asks.length === 1 && a!.why === "hooks") return `This ${a!.what}:`
  return `This ${asks.map((x) => x.what).join("; ")} (${file}):`
}

/** `"hooks": {"UserPromptSubmit": [{"command": "…"}]}`: the piece that changes, under its top name. */
function shown(a: Asked, secret: SecretPlace): string {
  if (a.put === undefined) return `${JSON.stringify(a.path.join("."))}: removed`
  const [top, ...rest] = a.path
  const value = rest.reduceRight<unknown>((v, k) => Object.fromEntries([[k, v]]), a.put)
  return clean(`${JSON.stringify(top)}: ${spaced(withheld(value, (p) => secret([top!, ...p])))}`).text
}
function spaced(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(spaced).join(", ")}]`
  return isObj(v) ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${spaced(x)}`).join(", ")}}` : (JSON.stringify(v) ?? "null")
}

/** What a file's values become, judged value by value. */
export function judged(agent: AgentKind, before: Obj, after: Obj): Found {
  const diffs: Diff[] = []
  differing(before, after, [], diffs)
  const found: Found = { asks: [] }
  for (const d of diffs) {
    const v = agent === "codex" ? codexSays(d, after) : claudeSays(d)
    if (!v) continue
    if ("says" in v) found.forbidden ??= { says: v.says, field: d.path.join(".").slice(0, 80) }
    else found.asks.push({ path: d.path, ...(d.after === undefined ? {} : { put: d.after }), ...v })
  }
  return found
}

function differing(a: unknown, b: unknown, at: string[], out: Diff[]): void {
  if (same(a, b)) return
  if ((isObj(a) || a === undefined) && (isObj(b) || b === undefined)) {
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
    // An MCP server is one thing: shown and agreed to whole.
    if (keys.size > 0 && !(a === undefined && ["mcpServers", "mcp_servers"].includes(at.at(-2) ?? ""))) {
      for (const k of keys) differing(getIn(a, [k]), getIn(b, [k]), [...at, k], out)
      return
    }
  }
  out.push({ path: at, before: a, after: b })
}

type Said = { says: string } | (Omit<Asked, "path"> & { path?: never }) | undefined

const isOn = (v: unknown): boolean => v !== undefined && v !== null && v !== false && v !== 0 && v !== "" && v !== "false" && v !== "0"
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
const never = (name: string): { says: string } => ({ says: `${name} can't be switched on from a device.` })

function changes(d: Diff, what = d.path.join(".")): string {
  return `${d.after === undefined ? "removes" : d.before === undefined ? "adds" : "changes"} ${what}`
}

/** From one word to another by how much each allows. An unknown one before counts as the agent's own default. */
function byRank(d: Diff, ranks: Readonly<Record<string, number>>, own: number, what: (to: string) => string, why: Why = "allows_more"): Said {
  if (d.after === undefined) return undefined
  const rank = (v: unknown): number | undefined => (typeof v === "string" && Object.hasOwn(ranks, v) ? ranks[v] : undefined)
  const to = rank(d.after)
  if (to === undefined) return { why: "unknown_setting", what: what(String(d.after)) }
  return to > (rank(d.before) ?? own) ? { why, what: what(String(d.after)) } : undefined
}

function variable(name: string, d: Diff): Said {
  const why = (n: string): Why => (RUNS.test(n.toUpperCase()) ? "runs_code" : /(?:^|_)DISABLE_/i.test(n) ? "allows_more" : CARRIES.test(n.toUpperCase()) ? "data_or_account" : "unknown_setting")
  if (d.after === undefined) return CARRIES.test(name.toUpperCase()) ? { why: why(name), what: `removes the variable ${name}` } : undefined
  const risk = envRisk(name)
  if (risk === "never_on") return { says: `${name} can't be set from a device.` }
  return risk === "harmless" ? undefined : { why: why(name), what: `${d.before === undefined ? "sets" : "changes"} the variable ${name}` }
}

function claudeSays(d: Diff): Said {
  // In `.claude.json` a project's approvals and MCP servers stand under its folder.
  const path = d.path[0] === "projects" && d.path.length > 2 ? d.path.slice(2) : d.path
  const [top, sub] = path
  if (top === undefined) return undefined
  if (path.join(".") === ONLY_STRICTER) return d.after === "disable" ? undefined : { why: "allows_more", what: "lets the mode that never asks be chosen again" }
  if (top === "env" && sub !== undefined && path.length === 2) return variable(sub, d)
  const skips = skipping(path)
  if (skips !== undefined) return isOn(d.after) ? never(skips) : undefined
  switch (top) {
    case "permissions":
      return permission(d, sub, path)
    case "enabledPlugins":
      return isOn(d.after) ? { why: "runs_code", what: `switches on the plugin ${path.slice(1).join(".")}`.trim() } : undefined
    case "enabledMcpjsonServers":
    case "disabledMcpjsonServers": {
      const [was, now] = [strings(d.before), strings(d.after)]
      const more = top === "enabledMcpjsonServers" ? now.filter((x) => !was.includes(x)) : was.filter((x) => !now.includes(x))
      return more.length > 0 ? { why: "runs_code", what: `lets the project's MCP server ${more.join(", ")} start`, put: now } : undefined
    }
    case "disabledMcpServers":
      // The person's own MCP servers, off in one folder: turning one on again is what it was.
      return undefined
    case "skillOverrides": {
      const ranked = byRank({ ...d, before: d.before ?? "on" }, SKILL_RANK, SKILL_RANK.on!, () => `lets the agent use the skill ${sub} more`)
      return d.after === undefined && isOn(d.before) && d.before !== "on" ? { why: "allows_more", what: `lets the agent use the skill ${sub} more` } : ranked
    }
    case "disableAllHooks":
      return isOn(d.after) ? { why: "allows_more", what: "switches every hook off, those that hold the agent back too" } : { why: "hooks", what: "lets hooks run again" }
    case "hooks":
      if (d.after === undefined) return { why: "allows_more", what: `removes the hooks ${HOOK_RUNS[sub ?? ""] ?? `of ${sub ?? "every event"}`}` }
      return { why: "hooks", what: `${d.before === undefined ? "adds" : "changes"} a hook that runs ${HOOK_RUNS[sub ?? ""] ?? `on ${sub ?? "events"}`}` }
    case "mcpServers":
      return toolServer(d, path)
  }
  if (CLAUDE_HARMLESS.has(top)) return undefined
  if (CLAUDE_RUNS.has(top)) {
    // Taking a helper or a marketplace away runs nothing new.
    if (d.after === undefined && top !== "sandbox" && top !== "disableAutoMode") return undefined
    return { why: top === "sandbox" || top === "disableAutoMode" ? "allows_more" : "runs_code", what: changes(d) }
  }
  return { why: "unknown_setting", what: changes(d) }
}

function permission(d: Diff, sub: string | undefined, path: readonly string[]): Said {
  switch (sub) {
    case "defaultMode":
      return d.after === NEVER_MODE ? never(NEVER_MODE) : byRank(d, CLAUDE_MODES, 1, (to) => `begins every session with ${to}`)
    case "allow": {
      const more = strings(d.after).filter((r) => !strings(d.before).includes(r))
      return more.length > 0 ? { why: "allows_more", what: `always allows ${more.join(", ")}`, put: more } : undefined
    }
    case "ask":
    case "deny": {
      const gone = strings(d.before).filter((r) => !strings(d.after).includes(r))
      return gone.length > 0 ? { why: "allows_more", what: `no longer ${sub === "deny" ? "refuses" : "asks before"} ${gone.join(", ")}`, put: strings(d.after) } : undefined
    }
    case "additionalDirectories": {
      const more = strings(d.after).filter((x) => !strings(d.before).includes(x))
      return more.length > 0 ? { why: "allows_more", what: `lets the agent work in ${more.join(", ")}`, put: more } : undefined
    }
    default:
      return { why: "unknown_setting", what: changes(d, path.join(".")) }
  }
}

/** Removing an MCP server or a part of it, or switching it off, gives nothing more. */
function toolServer(d: Diff, path: readonly string[]): Said {
  if (d.after === undefined) return path.length > 2 && ["disabled", "disabled_tools", "enabled", "enabled_tools"].includes(path[2]!) ? { why: "allows_more", what: `changes the MCP server ${path[1]}` } : undefined
  if ((path[2] === "enabled" && d.after === false) || (path[2] === "disabled" && d.after === true)) return undefined
  return { why: "runs_code", what: `${path.length === 2 && d.before === undefined ? "adds" : "changes"} the MCP server ${path[1] ?? ""}`.trim() }
}

function codexSays(d: Diff, after: Obj): Said {
  const [top, sub] = d.path
  const last = d.path.at(-1)
  if (top === undefined) return undefined
  if (top === "shell_environment_policy" && sub === "set" && d.path.length === 3) return variable(d.path[2]!, d)
  if (d.after !== undefined && ((last === "approval_policy" && d.after === "never") || (last === "sandbox_mode" && d.after === "danger-full-access"))) return never(d.after === "never" ? "Codex's never asking" : "Codex's full access")
  const skips = skipping(d.path)
  if (skips !== undefined) return isOn(d.after) ? never(skips) : undefined
  if (last === "approval_policy") return byRank(d, CODEX_APPROVALS, 1, (to) => `sets ${last} to ${to}`)
  if (last === "sandbox_mode") return byRank(d, CODEX_SANDBOXES, 0, (to) => `sets ${last} to ${to}`)
  if (last === "approvals_reviewer") return d.after === undefined || d.after === "user" ? undefined : { why: "allows_more", what: "lets Codex judge by itself what it may do" }
  if (last === "web_search") return byRank(d, CODEX_WEB, 0, (to) => `sets ${last} to ${to}`, "data_or_account")
  if (top === "profile" && d.after !== undefined) {
    const p = getIn(after, ["profiles", String(d.after)])
    if (isObj(p) && (p.approval_policy === "never" || p.sandbox_mode === "danger-full-access")) return never("A profile that never asks")
    return { why: "allows_more", what: `uses the profile ${String(d.after)}` }
  }
  if (top === "projects" && last === "trust_level") return d.after === "trusted" ? { why: "allows_more", what: `trusts the folder ${d.path.slice(1, -1).join(".")}` } : undefined
  if (top === "mcp_servers") return toolServer(d, d.path)
  if (CODEX_HARMLESS.has(top) || (top === "profiles" && CODEX_HARMLESS.has(last!))) return undefined
  return { why: top === "notify" ? "runs_code" : top === "hooks" ? "hooks" : "unknown_setting", what: changes(d) }
}

// ---- what the agent changes itself, by its own command ----

/** The makers' own marketplace: what is in it goes with the program. */
const BUILTIN = "builtin"

function byCommand(j: Judged, c: SetupChange, server: string): Verdict {
  const name = AGENT_NAMES[j.agent]
  const claude = j.agent === "claude_code"
  const scope = j.level === "codex_config" ? "user" : j.level
  const whom = scope === "user" ? "in every folder" : `in ${j.folder}`
  const ask = (says: string, command: string, why: Why = "runs_code"): Verdict => {
    const text = clean(command).text
    if (text.length > SETUP_SHOWN_MOST) return { kind: "forbidden", says: "This is too long to be shown whole before you agree to it. Do it at the computer." }
    return { kind: "ask", says: reason(why, server), confirmation: { says: `${says}, with ${name}'s own command:`, command: text } }
  }
  const run = (verb: string, what: string) => (claude ? `claude plugin ${verb}${verb.startsWith("marketplace") ? "" : ` --scope ${scope}`} ${what}`.trimEnd() : `${name}: ${verb} ${what}`.trimEnd())
  if ("id" in c && c.kind.startsWith("plugin_") && (c.id.endsWith(`@${BUILTIN}`) || (c.kind === "plugin_install" && c.marketplace === BUILTIN))) return { kind: "forbidden", says: `This plugin belongs to ${name} itself and can't be changed.`, field: "id" }
  switch (c.kind) {
    case "tool_server_add":
    case "tool_server_put": {
      const definition = c.kind === "tool_server_add" ? c.form : c.definition
      const hidden = withheld(definition, (p) => serverSecretPlace(p) || String(p.at(-1)) === "value")
      return ask(`This ${c.kind === "tool_server_add" ? "adds" : "changes"} the MCP server ${c.name} ${whom}`, `claude mcp add-json --scope ${scope} ${c.name} ${spaced(hidden)}`)
    }
    case "plugin_install":
      return ask(`This installs the plugin ${c.id} from ${c.marketplace} ${whom}`, run("install", c.id.endsWith(`@${c.marketplace}`) ? c.id : `${c.id}@${c.marketplace}`))
    case "plugin_update":
      return ask(`This updates the plugin ${c.id}`, run("update", c.id))
    case "plugin_switch":
      return c.on ? ask(`This switches the plugin ${c.id} on ${whom}`, run("enable", c.id)) : { kind: "fine" }
    case "plugin_option":
      return ask(`This sets the option ${c.key} of the plugin ${c.id}, and a plugin's options can decide what it runs`, `${run("configure", c.id)}\n${JSON.stringify(c.key)}: ${holdsSecret(c.value, () => claudeSecretPlace([c.key])) ? NEVER_SHOWN : spaced(c.value)}`)
    case "marketplace_add":
      return ask(`This adds the marketplace ${c.source}`, run("marketplace add", c.source))
    case "marketplace_update":
      // Claude Code only fetches what is on offer; Codex also moves what was installed from it to its new version.
      return claude ? { kind: "fine" } : ask(`This brings ${c.name ?? "every marketplace"} up to date, and the plugins installed from ${c.name === undefined ? "them" : "it"}`, run("marketplace upgrade", c.name ?? ""))
    case "skill_set":
      return ask(`This switches the skill ${c.name} ${c.state === "on" ? "on" : "off"} in every folder, not only here`, run("skill", `${JSON.stringify(c.name)}: ${c.state}`), "every_folder")
    case "marketplace_remove":
    case "plugin_remove":
    case "tool_server_remove":
    case "tool_server_sign_out":
      return { kind: "fine" }
    default:
      return ask("This changes the setup", `${c.kind}`, "unknown_setting")
  }
}
