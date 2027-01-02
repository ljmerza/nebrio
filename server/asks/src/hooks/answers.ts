/** The forms in which Claude Code takes a hook's answer (recorded). */

export type Json = Record<string, unknown>

export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {})

/** No opinion: Claude Code goes on as without the hook. */
export const NOTHING: Json = Object.freeze({})

function beforeTool(permissionDecision: "allow" | "ask" | "deny", more: Json): Json {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, ...more } }
}
export const allow = (why: string): Json => beforeTool("allow", { permissionDecisionReason: why })
/** Allowed with other words: the input given takes the place of the whole one asked for. */
export const allowAs = (updatedInput: Json): Json => beforeTool("allow", { updatedInput })
/** Claude Code's own dialog, in every permission mode. `aloud`: said beside it too, for a dialog that doesn't show the reason. */
export const askAtTerminal = (says: string, aloud: boolean): Json => ({ ...beforeTool("ask", { permissionDecisionReason: says }), ...(aloud ? { systemMessage: says } : {}) })
export const deny = (why: string): Json => beforeTool("deny", { permissionDecisionReason: why })

export const tellAgent = (event: string, additionalContext: string): Json => ({ hookSpecificOutput: { hookEventName: event, additionalContext } })
/** A helper that wanted to end goes on, with these words. */
export const sendBack = (reason: string): Json => ({ decision: "block", reason })

/** Two answers to one hook, each with its own fields. */
export function both(a: Json, b: Json): Json {
  const h = { ...obj(a.hookSpecificOutput), ...obj(b.hookSpecificOutput) }
  return { ...a, ...b, ...(Object.keys(h).length > 0 ? { hookSpecificOutput: h } : {}) }
}
