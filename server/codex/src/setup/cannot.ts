/**
 * What Codex has no way to do, or none from here, said before the person tries (`SetupView.cannot`). Every kind of change is either
 * here or done by `CodexChanges`; the compiler and a test keep the list whole.
 */
import type { SetupChange } from "../../../codec/src/index.ts"

export type ChangeKind = SetupChange["kind"]

const VARIABLES = "Codex's variables can't be changed from here; they are under shell_environment_policy in its config.toml at the computer."
const RULES = "Codex keeps its rules as small programs, which can't be changed from here."

/** A sentence for each kind Codex can't do; null for one it can. It does have a switch for a skill, for every folder at once. */
const SAYS: Record<ChangeKind, string | null> = {
  add_rule: RULES,
  approvals_forget: "Codex keeps no approvals to forget.",
  change_rule: RULES,
  marketplace_add: null,
  marketplace_remove: null,
  marketplace_update: null,
  move_rule: RULES,
  plugin_install: null,
  plugin_option: "The options of Codex's plugins can't be changed from here.",
  plugin_remove: null,
  plugin_switch: "A plugin of Codex's can't be switched off from here; remove it instead.",
  plugin_update: "A plugin of Codex's can't be updated from here; remove it and put it in again.",
  remove_env: VARIABLES,
  remove_rule: RULES,
  remove_setting: null,
  replace_text: "Codex's settings can't be changed as a whole text from here; change them one by one.",
  set_env: VARIABLES,
  set_everyday: null,
  set_setting: null,
  skill_set: null,
  tool_server_add: null,
  tool_server_approve: "Codex doesn't ask to approve a project's MCP servers.",
  tool_server_put: null,
  tool_server_remove: null,
  tool_server_sign_in: null,
  tool_server_sign_out: null,
  tool_server_switch: null,
}

export const CHANGE_KINDS: readonly ChangeKind[] = Object.keys(SAYS) as ChangeKind[]

/** For a kind the Codex that is installed turned out not to have. */
export const LACKING = "The Codex on this computer can't do that from here. Updating Codex may help."

/** `signIn`: whether an MCP server can be signed in from here. `lacking`: kinds this Codex was found not to have. */
export function codexCannot(o: { signIn: boolean; lacking?: Iterable<ChangeKind> }): { change: ChangeKind; says: string }[] {
  const lacking = new Set(o.lacking ?? [])
  const out: { change: ChangeKind; says: string }[] = []
  for (const change of CHANGE_KINDS) {
    const says = SAYS[change] ?? (change === "tool_server_sign_in" && !o.signIn ? "Codex can't sign in to an MCP server from here; run `codex mcp login` with its name at the computer." : lacking.has(change) ? LACKING : null)
    if (says !== null) out.push({ change, says })
  }
  return out
}
