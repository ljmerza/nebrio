/**
 * Which new session ids an isolated session's hook socket takes. A hook alone never
 * makes a session: the id the server prepared is taken, and a new one only when the container's own Claude Code moved
 * to it: `/clear` (its SessionEnd with reason "clear", then the next one's SessionStart from "clear" within a minute)
 * or a copy of the conversation (Claude Code writes the new file, its lines `forkedFrom` an admitted id).
 */
export interface AdmitState {
  clearedFrom: { id: string; at: number } | null
}

/** The next SessionStart follows the clear at once; on a busy computer in seconds. */
export const CLEAR_WINDOW_MS = 60_000
/** Where a copy says whose it is: its first lines. */
export const CHILD_HEAD_MAX = 256 * 1024

/** Notes an event of an admitted id that a successor may follow: its SessionEnd from /clear. */
export function noteEvent(st: AdmitState, id: string, ev: Record<string, unknown>, ids: ReadonlySet<string>, now: number): void {
  if (ev.hook_event_name !== "SessionEnd") return
  if (ev.reason === "clear" && ids.has(id)) st.clearedFrom = { id, at: now }
  else if (st.clearedFrom?.id === id) st.clearedFrom = null
}

export interface AdmitFacts {
  ids: ReadonlySet<string>
  /** The start of the run's own conversation file for `id` (read through the guard), or null. */
  readChild(id: string): Buffer | null
  now: number
}

/** Whether the new id `id`, named by `ev`, is one the run's own Claude Code moved to. */
export function admits(st: AdmitState, id: string, ev: Record<string, unknown>, f: AdmitFacts): boolean {
  const c = st.clearedFrom
  if (c && ev.hook_event_name === "SessionStart" && ev.source === "clear" && f.now - c.at <= CLEAR_WINDOW_MS && f.ids.has(c.id)) {
    st.clearedFrom = null
    return true
  }
  const head = f.readChild(id)
  if (!head) return false
  for (const line of head.subarray(0, CHILD_HEAD_MAX).toString("utf8").split("\n")) {
    if (!line.includes('"forkedFrom"')) continue
    try {
      const o = JSON.parse(line) as { sessionId?: unknown; forkedFrom?: { sessionId?: unknown } }
      if (o?.sessionId === id && typeof o.forkedFrom?.sessionId === "string" && f.ids.has(o.forkedFrom.sessionId)) return true
    } catch {
      /* a line that isn't JSON says nothing */
    }
  }
  return false
}
