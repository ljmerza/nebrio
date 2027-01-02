/**
 * The helpers of a session as the watcher sees them: those its conversation names, those only the journal of a workflow names, and which of
 * them only carry an isolated session's report.
 */
import type { SealedWaiting } from "../../codec/src/index.ts"
import { FOLDERS_EVERY, HELPER_SILENT_FOR } from "./limits.ts"
import type { GoBetweens, Said, SaidHelper } from "./ports.ts"
import { atOf, lastActivityOf, type Dossier } from "./dossier.ts"
import { helperHeardAt, helpersOf, type HelperSeen } from "./summary.ts"
import { WorkflowHelpers } from "./workflow-helpers.ts"

/** What the conversation says, with the helpers of its workflows that only their journals name. */
export function withFlows(r: Dossier): { said: Said | undefined; runOf(helperId: string): string | undefined } {
  const flows = r.flows
  if (!flows || !r.said || flows.at.path !== atOf(r)?.path) return { said: r.said, runOf: () => undefined }
  return { said: { ...r.said, helpers: [...r.said.helpers, ...flows.besides(r.said.helpers)] }, runOf: (id) => flows.runOf(id) }
}

export const helpersSaid = (r: Dossier): readonly SaidHelper[] => withFlows(r).said?.helpers ?? []

/** All of them, and when to look again because one may have gone silent for good. */
export function seenHelpers(r: Dossier, now: number): { seen: HelperSeen[]; again?: number } {
  const news = { ...(r.news ?? {}), heard: r.news?.heard ?? new Map<string, number>() }
  const { said, runOf } = withFlows(r)
  const stirredAt = lastActivityOf(r)
  const seen = helpersOf({ id: r.id, said, alive: r.alive, now, stirredAt }, news)
  const by = new Map(said?.helpers.map((h) => [h.helperId, h]))
  let again: number | undefined
  for (const h of seen) {
    const runId = runOf(h.shown.helperId)
    if (runId !== undefined) h.shown.runId = runId
    const s = by.get(h.shown.helperId)
    if (h.shown.state !== "running" || !s) continue
    const at = helperHeardAt(s, stirredAt, news) + HELPER_SILENT_FOR
    if (at > now && (again === undefined || at < again)) again = at
  }
  return again === undefined ? { seen } : { seen, again }
}

/**
 * Reads on in a session's workflows when the conversation says something new of them, and now and then while one of their helpers works.
 * Undefined: nothing to read now.
 */
export function lookAtFlows(r: Dossier, now: number): Promise<boolean> | undefined {
  const at = atOf(r)
  const runs = (r.said?.workflows ?? []).map((w) => w.runId)
  if (!at || r.agent !== "claude_code" || (runs.length === 0 && !r.flows)) return undefined
  if (r.flows?.at.path !== at.path) r.flows = new WorkflowHelpers(at)
  const flows = r.flows
  const key = JSON.stringify([at.path, r.said?.workflows])
  const due = r.flowsAt === undefined || now < r.flowsAt || now - r.flowsAt >= FOLDERS_EVERY
  if (r.flowsBusy || (key === r.flowsKey && !(due && flows.running))) return undefined
  r.flowsKey = key
  r.flowsAt = now
  r.flowsBusy = true
  return flows.look(runs, now).finally(() => {
    r.flowsBusy = false
  })
}

/** Where a helper that only carries a report leads: a session that is there, or an entry that stands in the line. */
export interface Behind {
  sessionId?: string
}

/**
 * Which of a session's helpers only carry an isolated session's report, and have it beside them already (PROTOCOL §11.3). By the ticket and
 * never by the name. One whose session isn't there yet, nor its entry in the line, is a helper like any other: for that moment it is the
 * one row.
 */
export function goBetweensThere(
  sessionId: string,
  helpers: readonly SaidHelper[],
  o: { goBetweens: GoBetweens; line: readonly SealedWaiting[]; there(sessionId: string): boolean },
): Map<string, Behind> {
  const out = new Map<string, Behind>()
  for (const h of helpers) {
    const t = o.goBetweens.of(sessionId, h.callId === undefined ? { helperId: h.helperId } : { helperId: h.helperId, callId: h.callId })
    if (t?.sessionId !== undefined && o.there(t.sessionId)) out.set(h.helperId, { sessionId: t.sessionId })
    else if (t?.waitId !== undefined && o.line.some((e) => e.waitId === t.waitId)) out.set(h.helperId, {})
  }
  return out
}
