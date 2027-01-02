import { CODEX_HEAD } from "./limits.ts"

/** The agents' own words for "it never ran", read only where the agents write them: at a text's start. */
export const claudeWait = {
  rejected: (text: string): boolean => text.startsWith("The user doesn't want to proceed with this tool use"),
  neverRan: (text: string): boolean =>
    text.startsWith("[Tool call skipped:") || text.startsWith("<tool_use_error>") || text.startsWith("InputValidationError") || /^Permission (?:for this action|to use \S+) (?:was|has been) denied/.test(text),
}

/**
 * How a background task stands, by the agent's word for it (recorded; the words by the alphabet). One nobody knows
 * is never taken for success, and says neither that the task ended nor that it goes on.
 */
export type TaskStands = "done" | "failed" | "goes_on" | "not_known" | "stopped"
const TASK_WORDS = new Map<string, TaskStands>([["completed", "done"], ["failed", "failed"], ["killed", "stopped"], ["pending", "goes_on"], ["running", "goes_on"], ["stopped", "stopped"]])
export const taskStands = (word: string | undefined): TaskStands => TASK_WORDS.get(word?.toLowerCase() ?? "") ?? "not_known"

/** Claude Code's notice after a start, for a task it lost sight of: whatever its status says, nobody saw how it ended. */
export const endNotSeen = (summary: string | undefined): boolean => summary !== undefined && /didn['’]t finish before the previous session ended/i.test(summary)

/** The exit code that the summary of a command's notice names. */
export function exitCodeIn(summary: string | undefined): number | undefined {
  const code = /exit code (-?\d+)/i.exec(summary ?? "")?.[1]
  return code === undefined ? undefined : Number(code)
}

/**
 * What Codex says became of a helper's thread. Only `started` was ever recorded, so these are a guess: words that can mean
 * nothing but an end. Undefined for any other: a word taken wrongly for an end hides a helper at work, one not known leaves it listed till its thread rests.
 */
const CODEX_HELPER_ENDS = new Map<string, "done" | "failed" | "stopped">([
  ["completed", "done"], ["errored", "failed"], ["failed", "failed"], ["finished", "done"], ["interrupted", "stopped"], ["shutdown", "stopped"], ["stopped", "stopped"],
])
export const codexHelperEnd = (kind: string | undefined): "done" | "failed" | "stopped" | undefined => CODEX_HELPER_ENDS.get(kind ?? "")

/**
 * The notice of a helper that waits for its own work: the agent calls it `completed` there, and tells its real end later (recorded).
 * Read at the very end of the summary: before it stand the words the helper was given, which may be any.
 */
export function waitsForOwnWork(summary: string | undefined): boolean {
  return summary !== undefined && /^\s*Agent\b[\s\S]* is waiting on its own background work\W*$/i.test(summary)
}

/**
 * Claude Code's own mark on a call that didn't run: its fields beside the answer, never the words in it, for those
 * may be a command's or an MCP server's. Older versions have no such fields, but write their own form of the answer beside it; of a
 * MCP server's call that form may be the server's, so it isn't believed there. `undefined`: no mark, the answer is an answer.
 */
export function claudeMark(tool: string | undefined, isError: boolean, text: string, line: Record<string, unknown>): "refused" | "skipped" | undefined {
  const kind = line.toolDenialKind
  if (kind === "cancelled") return text.startsWith("[Tool call skipped:") ? "skipped" : undefined
  if (typeof kind === "string") return "refused" // the person, a rule, or whatever a newer version names
  const decision = line.permissionDecision as { decision?: unknown } | null | undefined
  if (typeof decision === "object" && decision?.decision === "reject") return "refused"
  if (!isError || tool === undefined || tool.startsWith("mcp__") || typeof line.toolUseResult !== "string") return undefined
  if (line.toolUseResult === "User rejected tool use") return "refused"
  return line.toolUseResult.startsWith("[Tool call skipped:") ? "skipped" : undefined
}

/** Codex's own words, in the place of an output, for a call it didn't run. Only for a text without Codex's head (`codexHead`). */
export function codexRefused(text: string): boolean {
  if (/^(?:apply_patch|exec_command|shell|shell_command) failed\b/.test(text)) return /Rejected\(/.test(text)
  return /^(?:apply_patch|command|exec_command|patch)(?: was)?(?: rejected| declined)\b/i.test(text)
}

/** The head Codex puts before a command's own output; nothing after `Output:` is Codex's. */
export function codexHead(text: string): { head: string; own: boolean } {
  if (!/^(?:Chunk ID|Exit code|Original token count|Process exited|Process running|Wall time)\b/.test(text)) return { head: "", own: false }
  const i = text.search(/(?:^|\n)Output:(?:\n|$)/)
  return { head: i < 0 ? text.slice(0, CODEX_HEAD) : text.slice(0, i + 1), own: true }
}
