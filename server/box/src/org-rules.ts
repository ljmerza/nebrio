/**
 * What an organisation wrote for the agent on this computer (DESIGN §10.20, last row): its administrator's settings file
 * and those of the folder beside it. They hold in an isolated session as they do outside: the very files are mounted, read-only, in
 * their own places. This program writes none of that kind, not even beside them (SAFETY TS-106). A rule that can't hold
 * inside isn't dropped and isn't bent: the start is refused, and the file is named.
 *
 * What they say is looked at for one thing only, whether it can hold inside. What the maker's own site has for an organisation isn't
 * here: the agent asks for that itself, and nobody answers in its maker's place.
 */
import fs from "node:fs"
import path from "node:path"
import { isObj, readSmall, type Json } from "./util.ts"
import { SAYS } from "./words.ts"
import { MANAGED_IN } from "./managed.ts"

/** Where the folder is inside. */
export const MANAGED_MORE_IN = "/etc/claude-code/managed-settings.d"
/** An organisation's settings are some kB; one that is larger isn't read. */
const FILE_MAX = 4 * 1024 * 1024

export type CannotHold = "program" | "address" | "asks" | "no_hooks" | "sandbox" | "variable" | "tool_servers"
export interface OrgFile {
  /** Its own name, and where it lies here. */
  name: string
  file: string
  /** The file itself, whatever links lead to it. */
  real: string
  v: Json
}
/** `says` names the file, and never repeats what stands in it. */
export class RulesRefused extends Error {
  readonly says: string
  constructor(says: string) {
    super("rules")
    this.says = says
  }
}

/** Settings whose value is a program to run, whatever they are called: the maker names them all alike. */
const RUNS = /(?:Helper|Command|Refresh|Export)$/
/** Settings with a program in an object. */
const LINES = ["statusLine", "subagentStatusLine", "fileSuggestion"]
/** Variables that send the agent somewhere else, sign it in otherwise, or name a file or folder of this computer's. */
const SENDS = /^(?:(?:https?|all|no)_proxy|.*_(?:base_url|api_key|auth_token|oauth_token|token|secret|password)|claude_code_(?:use|skip)_.*|claude_config_dir|(?:aws|google|cloud_ml|vertex|azure)_.*|home|path|shell|ld_.*|node_options)$/i

function cannotHold(v: Json): CannotHold | null {
  for (const [k, x] of Object.entries(v)) if (RUNS.test(k) && x !== null && x !== "" && x !== false) return "program"
  if (LINES.some((k) => v[k] !== undefined && v[k] !== null)) return "program"
  // This server hears of a session by the hooks it is started with, which count only where an organisation lets others' count.
  if (v.disableAllHooks === true || v.allowManagedHooksOnly === true) return "no_hooks"
  if (v.hooks !== undefined) {
    const kinds = Object.values(isObj(v.hooks) ? v.hooks : { x: null }).flatMap((g) => (Array.isArray(g) ? g : [null])).flatMap((g) => (isObj(g) && Array.isArray(g.hooks) ? g.hooks : [null])).map((h) => (isObj(h) ? h.type : null))
    if (kinds.includes("http")) return "address"
    // A question put to the model is asked inside as it is outside; anything else runs something, or isn't known here.
    if (kinds.some((k) => k !== "prompt" && k !== "agent")) return "program"
  }
  const p = isObj(v.permissions) ? v.permissions : {}
  // Nobody is asked in there, and the agent refuses to start without asking where that is forbidden.
  if ((Array.isArray(p.ask) && p.ask.length > 0) || p.disableBypassPermissionsMode === "disable") return "asks"
  if (isObj(v.sandbox) && v.sandbox.enabled === true) return "sandbox"
  if (v.env !== undefined) {
    if (!isObj(v.env)) return "variable"
    for (const [k, x] of Object.entries(v.env)) if (SENDS.test(k) || (typeof x === "string" && /^(?:\/|~|\$HOME)/.test(x))) return "variable"
  }
  return null
}

/** A file by this name, through a link too, as the agent reads it. Null: there is none. */
function readOne(file: string): { real: string; v: Json } | null {
  try {
    fs.lstatSync(file)
  } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes((e as { code?: string }).code ?? "")) return null
    throw new RulesRefused(SAYS.rules.unreadable(file))
  }
  try {
    const real = fs.realpathSync.native(file)
    const bytes = readSmall(real, FILE_MAX)
    const v: unknown = bytes ? JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) : null
    if (bytes && isObj(v)) return { real, v }
  } catch {
    /* said below */
  }
  throw new RulesRefused(SAYS.rules.unreadable(file))
}

/** All of them, in the order the agent takes them. `base`: the administrator's settings file. Throws `RulesRefused`. */
export function orgRules(base: string): OrgFile[] {
  const dir = path.join(path.dirname(base), "managed-settings.d")
  const out: OrgFile[] = []
  const add = (file: string): void => {
    const r = readOne(file)
    if (!r) return
    const why = cannotHold(r.v)
    if (why) throw new RulesRefused(SAYS.rules.cannotHold(file, why))
    out.push({ name: path.basename(file), file, ...r })
  }
  add(base)
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw new RulesRefused(SAYS.rules.unreadable(dir))
  }
  // The agent reads these and no others there.
  for (const n of names.filter((x) => x.endsWith(".json") && !x.startsWith(".")).sort()) add(path.join(dir, n))
  // An organisation's own list of MCP servers shuts out every other one, and names programs outside.
  const servers = path.join(path.dirname(base), "managed-mcp.json")
  if (readAny(servers)) throw new RulesRefused(SAYS.rules.cannotHold(servers, "tool_servers"))
  return out
}
function readAny(file: string): boolean {
  try {
    fs.lstatSync(file)
    return true
  } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes((e as { code?: string }).code ?? "")) return false
    throw new RulesRefused(SAYS.rules.unreadable(file))
  }
}

/** Where each of them is mounted, as it stands. */
export const orgMounts = (files: readonly OrgFile[], base: string): [from: string, to: string][] => files.map((f) => [f.real, f.file === base ? MANAGED_IN : `${MANAGED_MORE_IN}/${f.name}`])
