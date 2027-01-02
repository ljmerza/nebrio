/**
 * Agent setup part: an agent's own settings, rules, variables, MCP servers, plugins and skills on one server
 *. The app's side is `nebrio.model.setup`. These are the agent's own files, shared with the terminal.
 *
 * Secrets: values of variables and headers, tool-server sign-in data, plugins' sensitive options and whole helper
 * commands are write-only. Where the server shows text that held one, it shows a cover `⟦hidden:N⟧` (N numbers the
 * covers within one read). A cover sent back unchanged, in the very place it came from, means "leave it as it is"; a
 * cover anywhere else is refused as `invalid`, so a secret can never be moved somewhere it would be seen.
 */
import { obj, str, int, bool, open, arr, lit, nullable, union, json, byFlag, lazy, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readAgent, readShortText, type At, type AgentKind, type ShortText } from "./common.ts"
import { sharedParts, type SharedPart } from "./agent-accounts.ts"

/** When a change counts. */
export type Counts = "new_sessions" | "next_command" | "next_update" | "now" | "restart"
const countsWords = ["new_sessions", "next_command", "next_update", "now", "restart"] as const

/** How a change is judged: harmless saves; `asks` needs an explicit yes; `never_on` can't be switched on from a device. */
export type Risk = "asks" | "harmless" | "never_on"
const dangerWords = ["asks", "harmless", "never_on"] as const

/** A settings file. Claude Code: `user`, `project`, `local` (and `managed`, read only). Codex: `codex_config`. */
export interface SetupFile {
  level: "managed" | "local" | "project" | "user" | "codex_config" | Unlisted
  path: string
  /**
   * Changes whenever what this level keeps changes on disk (from here or anywhere): the file at `path`, and the MCP servers and approvals of
   * this level where they lie in a second file (`.mcp.json`, `.claude.json`). Every change names the revision it was based on.
   */
  revision: string
  state: "broken" | "link" | "missing" | "ok" | "read_only" | Unlisted
}
const levelWords = ["managed", "local", "project", "user", "codex_config"] as const
export const readSetupFile: Reader<SetupFile> = obj({
  path: str(),
  level: open(levelWords),
  revision: str({ max: 64 }),
  state: open(["broken", "link", "missing", "ok", "read_only"] as const),
}) as Reader<SetupFile>

export interface EverydayChoice {
  key: "default_caution" | "default_model" | "effort" | "effort_for_model" | "folder_freedom" | "update_channel" | "web_search" | Unlisted
  /** For `effort_for_model`. */
  model?: string
  /** Absent: not set (the agent's own default rules). */
  value?: string
  choices: string[]
  /** The one of `choices` that means "off", where there is one (`web_search`: `disabled`); every other is a way of being on. Absent: a list with no off. The app never guesses it from a word. */
  off?: string
  level: SetupFile["level"]
  counts: Counts | Unlisted
}
export const readEverydayChoice: Reader<EverydayChoice> = obj(
  {
    key: open(["default_caution", "default_model", "effort", "effort_for_model", "folder_freedom", "update_channel", "web_search"] as const),
    choices: arr(str(), { max: 40 }),
    level: open(levelWords),
    counts: open(countsWords),
  },
  { model: str(), value: str(), off: str() },
) as Reader<EverydayChoice>

export interface SettingItem {
  key: string
  /** Absent when hidden. */
  value?: unknown
  hidden: boolean
  /** The agent's own description, when it publishes one. */
  description?: string
  level: SetupFile["level"]
  counts: Counts | Unlisted
  /** A setting nobody has classified yet is `asks`. */
  risk: Risk | Unlisted
  /** The app has no words for it: it appears under its own name. */
  unknownToApp?: boolean
}
export const readSettingItem: Reader<SettingItem> = obj(
  { key: str(), hidden: bool(), level: open(levelWords), counts: open(countsWords), risk: open(dangerWords) },
  { value: json(), description: str(), unknownToApp: bool() },
) as Reader<SettingItem>

export interface RuleItem {
  id: string
  list: "allow" | "ask" | "deny" | Unlisted
  rule: ShortText
  level: SetupFile["level"]
  /** Claude Code would ignore this rule; it can be kept as typed. */
  wouldBeIgnored: boolean
}
export const readRuleItem: Reader<RuleItem> = obj({ id: str(), list: open(["allow", "ask", "deny"] as const), rule: readShortText, level: open(levelWords), wouldBeIgnored: bool() }) as Reader<RuleItem>

export interface EnvItem {
  /** The name, or a cover when the name itself looks like a secret. */
  name: string
  level: SetupFile["level"]
  /** This level's value is the one in force. */
  wins: boolean
  /** Values are write-only: only whether there is one, and for on/off variables the position. */
  value:
    | { kind: "hidden" }
    /** `written`: what stands in the file for on and for off, so a change writes what the agent reads. Absent: "1" and "0". */
    | { kind: "switch"; on: boolean; written?: { on: string; off: string } }
    | { kind: "empty" }
  risk: Risk | Unlisted
}
export const readEnvItem: Reader<EnvItem> = obj({
  name: str(),
  level: open(levelWords),
  wins: bool(),
  value: union("kind", {
    hidden: obj({ kind: lit("hidden") }),
    switch: obj({ kind: lit("switch"), on: bool() }, { written: obj({ on: str({ min: 1, max: 40 }), off: str({ max: 40 }) }) }),
    empty: obj({ kind: lit("empty") }),
  } as never),
  risk: open(dangerWords),
}) as Reader<EnvItem>

export interface ToolServerItem {
  name: string
  /** Where it is defined (the nearest folder wins). */
  definedAt: string
  state: "connected" | "failed" | "needs_sign_in" | "not_approved" | "off" | "pending" | Unlisted
  tools: { name: string; takes?: string }[]
  /** A server a project brings needs approving; approving doesn't trust the folder. */
  approval?: "approved" | "declined" | "waiting" | Unlisted
  /** Its definition with secrets covered, for editing. */
  definition: unknown
  /** One step back is offered for an MCP server. */
  canUndo: boolean
  /** Signed in to it (for servers that sign in). Absent: not known or not one that signs in. */
  signedIn?: boolean
}
export const readToolServerItem: Reader<ToolServerItem> = obj(
  {
    name: str(),
    definedAt: str(),
    state: open(["connected", "failed", "needs_sign_in", "not_approved", "off", "pending"] as const),
    tools: arr(obj({ name: str() }, { takes: str() }), { max: 500 }),
    definition: json(),
    canUndo: bool(),
  },
  { approval: open(["approved", "declined", "waiting"] as const), signedIn: bool() },
) as Reader<ToolServerItem>

export interface PluginItem {
  id: string
  name: string
  marketplace: string
  version?: string
  on: boolean
  /** From the `builtin` marketplace: can't be changed. */
  builtin: boolean
  brings: { commands: number; skills: number; helpers: number; toolServers: number }
  /** What it costs in context, in tokens, when known. */
  contextTokens?: number
  updateAvailable: boolean
  options: { key: string; value?: unknown; sensitive: boolean }[]
}
export const readPluginItem: Reader<PluginItem> = obj(
  {
    id: str(),
    name: str(),
    marketplace: str(),
    on: bool(),
    builtin: bool(),
    brings: obj({ commands: int({ min: 0 }), skills: int({ min: 0 }), helpers: int({ min: 0 }), toolServers: int({ min: 0 }) }),
    updateAvailable: bool(),
    options: arr(obj({ key: str(), sensitive: bool() }, { value: json() }), { max: 100 }),
  },
  { version: str(), contextTokens: int({ min: 0 }) },
) as Reader<PluginItem>

export interface SkillItem {
  name: string
  state: "name_only" | "off" | "on" | "user_only" | Unlisted
  /** Who decides, when the person can't. */
  fixedBy?: "author" | "organisation" | "plugin" | Unlisted
  /** What it costs of a session's memory, in tokens, as it stands (name only costs its description). Absent: not known. */
  contextTokens?: number
}
export const readSkillItem: Reader<SkillItem> = obj(
  { name: str(), state: open(["name_only", "off", "on", "user_only"] as const) },
  { fixedBy: open(["author", "organisation", "plugin"] as const), contextTokens: int({ min: 0 }) },
) as Reader<SkillItem>

/** One agent's setup on one server, as seen from one folder. */
export interface SetupView {
  agent: AgentKind | Unlisted
  version?: string
  /** Whose account in plain words (never the e-mail or organisation), and the allowance is on AgentOnServer. */
  account: string
  folder?: string
  files: SetupFile[]
  everyday: EverydayChoice[]
  settings: SettingItem[]
  rules: RuleItem[]
  env: EnvItem[]
  toolServers: ToolServerItem[]
  plugins: PluginItem[]
  skills: SkillItem[]
  /** Entries left out (e.g. unreadable); a list never passes for complete. */
  leftOut: number
  /** The last change can be undone while the file is still as it left it. */
  undo: { possible: true; says: string } | { possible: false }
  /**
   * Kinds of change (`SetupChange.kind`) this agent doesn't have here, each with the server's sentence, so the app
   * says so before the person tries (Codex keeps no approvals to forget, for example).
   */
  cannot?: { change: string; says: string }[]
  /** The account whose setup this is (`accounts`), by the name the person gave it. Absent: there is only the usual one. */
  accountName?: string
  /** Parts that come from the usual folder and follow it: shown so, and changed there. */
  follows?: (SharedPart | Unlisted)[]
  /** Places plugins come from, those without a plugin installed too. Absent: none could be read. */
  marketplaces?: { name: string; source?: ShortText; updatedAt?: At }[]
}
export const readSetupView: Reader<SetupView> = obj(
  {
    agent: readAgent,
    account: str(),
    files: arr(readSetupFile, { max: 10 }),
    everyday: arr(readEverydayChoice, { max: 50 }),
    settings: arr(readSettingItem, { max: 2000 }),
    rules: arr(readRuleItem, { max: 2000 }),
    env: arr(readEnvItem, { max: 500 }),
    toolServers: arr(readToolServerItem, { max: 200 }),
    plugins: arr(readPluginItem, { max: 500 }),
    skills: arr(readSkillItem, { max: 1000 }),
    leftOut: int({ min: 0 }),
    undo: byFlag("possible", obj({ possible: lit(true), says: str() }), obj({ possible: lit(false) })),
  },
  { version: str(), folder: str(), cannot: arr(obj({ change: str({ max: 40 }), says: str({ max: 500 }) }), { max: 50 }),
    accountName: str({ min: 1, max: 36 }),
    follows: arr(open(sharedParts), { max: 10 }),
    marketplaces: arr(obj({ name: str({ min: 1, max: 200 }) }, { source: readShortText, updatedAt: readAt }), { max: 100 }),
  },
) as Reader<SetupView>

/** One change to an agent's setup. Applied by the server, which keeps every other value, the order and comments. */
export type SetupChange =
  | { kind: "set_setting"; key: string; value: unknown }
  | { kind: "remove_setting"; key: string }
  | { kind: "set_everyday"; key: string; value: string | null; model?: string }
  | { kind: "add_rule"; list: "allow" | "ask" | "deny"; rule: string; keepAsTyped: boolean }
  | { kind: "change_rule"; id: string; rule: string; keepAsTyped: boolean }
  | { kind: "move_rule"; id: string; toList: "allow" | "ask" | "deny" }
  | { kind: "remove_rule"; id: string }
  /** `keep: true` with no value means leave the stored value as it is. */
  | { kind: "set_env"; name: string; value?: string; keep: boolean }
  | { kind: "remove_env"; name: string }
  | { kind: "tool_server_put"; name: string; definition: unknown }
  /** `scope`: for the person (`user`), the project, or the person in this project (`local`); absent = where it is defined. */
  | { kind: "tool_server_switch"; name: string; on: boolean; scope?: "local" | "project" | "user" }
  | { kind: "tool_server_remove"; name: string }
  | { kind: "tool_server_approve"; name: string; approve: boolean }
  | { kind: "tool_server_sign_in"; name: string }
  | { kind: "tool_server_sign_out"; name: string }
  /** `scope`: for the person (absent) or for the project of `folder`. */
  | { kind: "plugin_install"; id: string; marketplace: string; scope?: "project" | "user" }
  | { kind: "plugin_update"; id: string }
  | { kind: "plugin_switch"; id: string; on: boolean }
  | { kind: "plugin_remove"; id: string }
  | { kind: "plugin_option"; id: string; key: string; value: unknown }
  | { kind: "marketplace_add"; source: string }
  | { kind: "marketplace_remove"; name: string }
  | { kind: "skill_set"; name: string; state: "name_only" | "off" | "on" | "user_only" }
  /** The whole file as text (Claude Code), covers kept where they were. */
  | { kind: "replace_text"; text: string }
  /** Brings one marketplace up to date, or all when `name` is absent. */
  | { kind: "marketplace_update"; name?: string }
  /** Adds an MCP server from a form: by address or by command, its variables and headers, for whom. */
  | { kind: "tool_server_add"; name: string; scope: "local" | "project" | "user"; form: ToolServerForm }
  /** Forgets this folder's approvals of the MCP servers its project brings (they will be asked about again). */
  | { kind: "approvals_forget" }

/** An MCP server described by a form. Values are write-only: they are never sent back, only covered. */
export type ToolServerForm =
  | { kind: "address"; url: string; transport: "http" | "sse" | Unlisted; headers: { name: string; value: string }[] }
  | { kind: "command"; command: string; args: string[]; env: { name: string; value: string }[] }
const pair = obj({ name: str({ min: 1, max: 200 }), value: str({ max: 10000 }) })
export const readToolServerForm: Reader<ToolServerForm | Unrecognised<string>> = union("kind", {
  address: obj({ kind: lit("address"), url: str({ min: 1, max: 2000 }), transport: open(["http", "sse"] as const), headers: arr(pair, { max: 50 }) }),
  command: obj({ kind: lit("command"), command: str({ min: 1, max: 1000 }), args: arr(str({ max: 2000 }), { max: 100 }), env: arr(pair, { max: 100 }) }),
} as never)
const lists = ["allow", "ask", "deny"] as const
export const readSetupChange: Reader<SetupChange | Unrecognised<string>> = union("kind", {
  set_setting: obj({ kind: lit("set_setting"), key: str(), value: json() }),
  remove_setting: obj({ kind: lit("remove_setting"), key: str() }),
  set_everyday: obj({ kind: lit("set_everyday"), key: str(), value: nullable(str()) }, { model: str() }),
  add_rule: obj({ kind: lit("add_rule"), list: open(lists), rule: str({ max: 2000 }), keepAsTyped: bool() }),
  change_rule: obj({ kind: lit("change_rule"), id: str(), rule: str({ max: 2000 }), keepAsTyped: bool() }),
  move_rule: obj({ kind: lit("move_rule"), id: str(), toList: open(lists) }),
  remove_rule: obj({ kind: lit("remove_rule"), id: str() }),
  set_env: obj({ kind: lit("set_env"), name: str({ max: 200 }), keep: bool() }, { value: str({ max: 10000 }) }),
  remove_env: obj({ kind: lit("remove_env"), name: str({ max: 200 }) }),
  tool_server_put: obj({ kind: lit("tool_server_put"), name: str(), definition: json() }),
  tool_server_switch: obj({ kind: lit("tool_server_switch"), name: str(), on: bool() }, { scope: open(["local", "project", "user"] as const) }),
  tool_server_remove: obj({ kind: lit("tool_server_remove"), name: str() }),
  tool_server_approve: obj({ kind: lit("tool_server_approve"), name: str(), approve: bool() }),
  tool_server_sign_in: obj({ kind: lit("tool_server_sign_in"), name: str() }),
  tool_server_sign_out: obj({ kind: lit("tool_server_sign_out"), name: str() }),
  plugin_install: obj({ kind: lit("plugin_install"), id: str(), marketplace: str() }, { scope: open(["project", "user"] as const) }),
  plugin_update: obj({ kind: lit("plugin_update"), id: str() }),
  plugin_switch: obj({ kind: lit("plugin_switch"), id: str(), on: bool() }),
  plugin_remove: obj({ kind: lit("plugin_remove"), id: str() }),
  plugin_option: obj({ kind: lit("plugin_option"), id: str(), key: str(), value: json() }),
  marketplace_add: obj({ kind: lit("marketplace_add"), source: str() }),
  marketplace_remove: obj({ kind: lit("marketplace_remove"), name: str() }),
  skill_set: obj({ kind: lit("skill_set"), name: str(), state: open(["name_only", "off", "on", "user_only"] as const) }),
  replace_text: obj({ kind: lit("replace_text"), text: str({ max: 1_000_000 }) }),
  marketplace_update: obj({ kind: lit("marketplace_update") }, { name: str() }),
  tool_server_add: obj({ kind: lit("tool_server_add"), name: str({ min: 1, max: 200 }), scope: open(["local", "project", "user"] as const), form: lazy(() => readToolServerForm) }),
  approvals_forget: obj({ kind: lit("approvals_forget") }),
} as never)

export interface SetupChanged {
  /** The file's revision after the change. */
  revision: string
  counts: Counts | Unlisted
  undoPossible: boolean
}
export const readSetupChanged: Reader<SetupChanged> = obj({ revision: str(), counts: open(countsWords), undoPossible: bool() }) as Reader<SetupChanged>

/** A settings file as text, secrets covered. Never sent for a broken file (its secrets can't be recognised in it). */
export interface SetupText {
  level: SetupFile["level"]
  path: string
  revision: string
  text: string
}
export const readSetupText: Reader<SetupText> = obj({ level: open(levelWords), path: str(), revision: str(), text: str() }) as Reader<SetupText>

// ---------------------------------------------------------------------------------------------------------------------
// An MCP server's details, from what a running session already knows. Looking never starts one.

export interface ToolInfo {
  name: string
  /** What the tool says about itself: text from the MCP server, guarded (masked, cleaned, cut) and shown as its words. */
  description?: ShortText
  /** What it takes, as the agent summarises its input. */
  takes?: string
  /** It says it only reads. A claim of the MCP server's, never a permission. Absent: it doesn't say. */
  readOnly?: boolean
  /** It says it may destroy. Absent: it doesn't say. */
  destructive?: boolean
}
export const readToolInfo: Reader<ToolInfo> = obj(
  { name: str({ max: 200 }) },
  { description: readShortText, takes: str({ max: 500 }), readOnly: bool(), destructive: bool() },
) as Reader<ToolInfo>

export type ToolServerDetails =
  | {
      known: true
      name: string
      state: ToolServerItem["state"]
      /** The running session it was read from, and when. */
      learntIn: string
      readAt: At
      tools: ToolInfo[]
      prompts: { name: string; description?: ShortText }[]
      resources: { name: string; uri?: string; description?: ShortText }[]
      /** Its instructions to the agent, guarded. */
      instructions?: ShortText
    }
  /** Nothing running knows it; nothing is started to find out. */
  | { known: false; name: string; why: "failed" | "no_running_session" | "not_approved" | "off" | Unlisted }
export const readToolServerDetails: Reader<ToolServerDetails> = byFlag(
  "known",
  obj(
    {
      known: lit(true),
      name: str(),
      state: open(["connected", "failed", "needs_sign_in", "not_approved", "off", "pending"] as const),
      learntIn: str({ max: 128 }),
      readAt: readAt,
      tools: arr(readToolInfo, { max: 500 }),
      prompts: arr(obj({ name: str({ max: 200 }) }, { description: readShortText }), { max: 200 }),
      resources: arr(obj({ name: str({ max: 200 }) }, { uri: str({ max: 2000 }), description: readShortText }), { max: 500 }),
    },
    { instructions: readShortText },
  ),
  obj({ known: lit(false), name: str(), why: open(["failed", "no_running_session", "not_approved", "off"] as const) }),
) as Reader<ToolServerDetails>

/**
 * Signing in to an MCP server, to the end from a phone. The page opens on the phone; the address it ends on is
 * pasted back, or the app's own viewer sees it begin with `catchPrefix` and sends it back by itself. One at a time per server.
 */
export interface ToolServerSignIn {
  attemptId: string
  agent: AgentKind | Unlisted
  name: string
  startedAt: At
  /** It ends by itself then (15 minutes). */
  endsAt: At
  step:
    | { kind: "starting" }
    | { kind: "open_page"; url: string; catchPrefix?: string }
    | { kind: "checking" }
    | { kind: "done"; at: At }
    | { kind: "failed"; why: "cancelled" | "refused" | "timed_out" | "wrong_address" | "other" | Unlisted; says?: string }
    | Unrecognised<string>
}
export const readToolServerSignIn: Reader<ToolServerSignIn> = obj({
  attemptId: str({ max: 64 }),
  agent: readAgent,
  name: str({ max: 200 }),
  startedAt: readAt,
  endsAt: readAt,
  step: union("kind", {
    starting: obj({ kind: lit("starting") }),
    open_page: obj({ kind: lit("open_page"), url: str({ max: 4000 }) }, { catchPrefix: str({ max: 200 }) }),
    checking: obj({ kind: lit("checking") }),
    done: obj({ kind: lit("done"), at: readAt }),
    failed: obj({ kind: lit("failed"), why: open(["cancelled", "refused", "timed_out", "wrong_address", "other"] as const) }, { says: str({ max: 500 }) }),
  } as never),
}) as Reader<ToolServerSignIn>

export type { At }
