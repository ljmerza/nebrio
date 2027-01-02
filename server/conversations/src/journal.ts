/**
 * What a line of a workflow's journal establishes (`facts/claude-code.md` §10.2): that a helper was begun, or how it ended. Whoever reads a
 * journal reads it here. A step's `key` isn't taken: what a second helper with the same one means wasn't recorded, so nothing is said of it,
 * and each helper is counted for itself.
 */
export type JournalLine =
  | { helperId: string; how: "begun"; label?: string; phase?: string }
  | { helperId: string; how: "failed" | "succeeded" }

const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const words = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined)

/** Null: it is of no helper, or of a kind that isn't known (never taken for an end). */
export function journalLine(o: unknown): JournalLine | null {
  if (typeof o !== "object" || o === null) return null
  const { type, agentId, label, phase } = o as Record<string, unknown>
  if (typeof agentId !== "string" || !AGENT_ID.test(agentId)) return null
  if (type === "result") return { helperId: agentId, how: "succeeded" }
  if (type === "failed") return { helperId: agentId, how: "failed" }
  if (type !== "started") return null
  const [l, p] = [words(label), words(phase)]
  return { helperId: agentId, how: "begun", ...(l ? { label: l } : {}), ...(p ? { phase: p } : {}) }
}
