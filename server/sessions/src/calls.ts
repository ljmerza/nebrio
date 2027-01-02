/**
 * The calls to MCP servers that run now, kept up for every listed session: what the hooks and the conversation say goes into its set
 * (`tool-calls.ts`), and the program that runs them is followed when it shows another conversation, or is gone.
 */
import type { SessionSummary, ToolCallNow } from "../../codec/src/index.ts"
import type { RedirectsStore } from "../../storage/src/index.ts"
import type { Carriers } from "./carriers.ts"
import type { Decided } from "./decide.ts"
import { CALLS_ASKED_EVERY, CALLS_WAITED_FOR, GONE_FOR_GOOD_AFTER, HELPER_CALL_FOR, TURN_STALE_AFTER } from "./limits.ts"
import { errorName, whole, type SaidHelper, type ToolCallsSource } from "./ports.ts"
import { atOf, lastActivityOf, type Dossier } from "./dossier.ts"
import type { AgentNews, ToolCallNews } from "./sessions.ts"
import type { Shared } from "./shared.ts"
import type { Table } from "./table.ts"
import { CallSet, helperKey, type RunningCall } from "./tool-calls.ts"
import type { Processes } from "./watch/processes.ts"

export interface CallsOptions {
  shared: Shared
  table: Table
  processes: Processes
  carriers: Carriers
  redirects: RedirectsStore
  source: ToolCallsSource
  /** After so long Claude Code moves a call to the background, where its settings say another time than usual. */
  moveAfterMs?: number
  helpersOf(r: Dossier): readonly SaidHelper[]
  /** Something of them is another now. */
  changed(r: Dossier): void
  stopped(): boolean
}

/** A call as whoever taps gets it. The server can only type where it holds the terminal or runs the session. */
function shown(r: Dossier, c: RunningCall): ToolCallNow {
  const { taskId, ...call } = c
  return { ...call, canStop: taskId !== undefined && r.known?.summary.canStop === true }
}

/** The conversations one goes on from by a clear in the same program, the nearest first: every one back to where the program began (`began`), however often it was cleared. */
export function clearedBefore(r: Dossier, table: Table, redirects: RedirectsStore, began: number | undefined): Dossier[] {
  const from: Dossier[] = []
  for (let id = r.id; ; ) {
    const red = redirects.store.get().redirects.find((x) => x.move.to === id && x.move.how === "cleared")
    const before = red && table.get(red.from)
    if (!red || !before || before === r || from.includes(before) || (began !== undefined && red.move.at < began)) break
    from.push(before)
    id = before.id
  }
  return from
}

export class Calls {
  readonly #o: CallsOptions

  constructor(o: CallsOptions) {
    this.#o = o
  }

  #setOf(r: Dossier): CallSet {
    return (r.calls ??= new CallSet(r.own, this.#o.moveAfterMs))
  }

  // ---- What is heard.

  /** What the hooks and Codex's server say of a call. Whether a call of the session's own began with it, or one of a helper's. */
  hear(r: Dossier, news: ToolCallNews): "began" | "helper_began" | undefined {
    const set = this.#setOf(r)
    const { era } = this.#o.shared
    switch (news.kind) {
      case "begins":
        if (!set.begins(news.callId, news.name, news.at, era, { helperId: news.helperId, pid: news.pid })) return undefined
        return news.helperId === undefined ? "began" : "helper_began"
      case "waits":
        set.waits(news.callId, news.at, era)
        break
      case "yes":
        set.yes(news.callId, news.at, era)
        break
      case "ended":
        set.answered(news.callId, news.at, news.text)
        break
      case "task_ended":
        set.taskEnded(news.taskId)
        break
      case "tasks":
        if (Array.isArray(news.tasks)) set.listed(news.tasks, news.at, era)
        break
      case "now":
        set.all(news.calls, news.at, era)
        break
      case "not_known":
        set.known = false
        break
    }
    return undefined
  }

  /** What other news says of them: turns, helpers, and which conversation the agent's program shows now. Asked before the carriers hear it. */
  hearNews(r: Dossier, news: AgentNews): void {
    const { shared, table, carriers } = this.#o
    const { era } = shared
    switch (news.kind) {
      case "began": {
        const before =
          carriers.saidOfPid(news.pid) ??
          table.all().find((x) => x !== r && news.pid !== undefined && x.callsProc?.pid === news.pid)?.id ??
          (news.how === "cleared" && news.pid === undefined ? carriers.saidOfTerminal(news.terminalId) : undefined)
        const from = before !== undefined ? table.get(before) : undefined
        if (from && from !== r) this.#handOver(from, r)
        // It was seen to begin: there is nothing it could have run before.
        if (news.agent === "claude_code" && (news.how === "new" || news.how === "cleared")) this.#setOf(r).known = true
        if (news.how !== "condensed") r.calls?.turnClosed(news.at, era)
        break
      }
      case "turn_began":
        if (news.agent === "claude_code") r.calls?.turnBegan(news.at, era)
        else r.calls?.turnClosed(news.at, era)
        break
      case "turn_ended":
        r.calls?.turnClosed(news.at, era)
        break
      case "helper_ended":
        r.calls?.helperOver(news.helperId, news.at, era)
        break
    }
  }

  #handOver(from: Dossier, to: Dossier): void {
    if (!from.calls || from.agent !== to.agent) return
    from.calls.handOver(this.#setOf(to))
    to.callsProc ??= from.callsProc
    queueMicrotask(() => !this.#o.stopped() && this.#o.changed(from))
  }

  // ---- The program that runs them.

  #process(pid: number): { pid: number; start: string } | undefined {
    const p = this.#o.processes.get(pid)
    return p && { pid, start: p.start }
  }

  /** After each look at the processes: which one runs a session's calls, whether it is gone, and whether it shows another conversation now. */
  follow(): void {
    if (!this.#o.processes.readable) return
    const all = this.#o.table.all()
    for (const r of all) {
      const set = r.calls
      if (!set) continue
      const was = r.callsProc
      const pids = r.carrier.pids
      if (was && this.#process(was.pid)?.start !== was.start) {
        set.gone(was.pid)
        r.callsProc = undefined
      } else if (was && !pids.includes(was.pid) && set.hasBackground) {
        const to = all.find((x) => x !== r && x.agent === r.agent && x.carrier.pids.includes(was.pid))
        if (to) this.#handOver(r, to)
      }
      if (r.callsProc && (pids.includes(r.callsProc.pid) || set.hasBackground)) continue
      r.callsProc = pids.length > 0 ? this.#process(pids[0]) : undefined
    }
  }

  /** When the program that carries it began, as far as the clock can tell. */
  #programBegan(r: Dossier, now: number): number | undefined {
    return this.#o.shared.era > 0 ? undefined : this.#o.processes.beganOf(r.carrier.pids, now)
  }

  // ---- What the card and the list say.

  /** The numbers for the card, and what runs kept for whoever taps; undefined: not known, which is not none. */
  count(r: Dossier, state: Decided, turnOpen: boolean, now: number): SessionSummary["callsOut"] {
    const set = this.#setOf(r)
    r.callsNow = undefined
    if (r.alive === false) {
      r.deadSince ??= now
      // The word that it is gone can come a moment before that it goes on.
      if (r.callsProc === undefined || now - r.deadSince >= GONE_FOR_GOOD_AFTER || now < r.deadSince) {
        set.turnsGone()
        if (r.callsProc === undefined) set.gone()
        this.dropHold(r)
      }
      return set.known || r.agent === "claude_code" ? { running: 0, background: 0 } : undefined
    }
    r.deadSince = undefined
    this.#watch(r)
    if (!set.known || r.callsPending) return undefined
    const t = r.carrier.terminal
    const screen = t && !t.ended ? t.screen : undefined
    const helpers = new Map(this.#o.helpersOf(r).map((h) => [helperKey(h.helperId), h]))
    const is = set.running({
      now,
      era: this.#o.shared.era,
      turnOpen,
      asks: (r.parts.asks ?? []).flatMap((a) => (a.kind === "tool" ? [a.tool] : [])),
      dialog: turnOpen && state.kind === "asks_you" && state.by === "menu" && (!screen || screen.kind === "unreadable" || (screen.kind === "menu" && screen.which === "permission")),
      helperOver: (id, startedAt) => {
        const h = helpers.get(helperKey(id))
        if (h && h.state !== "running" && !(h.endedAt !== undefined && startedAt > h.endedAt)) return true
        return now - startedAt >= HELPER_CALL_FOR
      },
      processStartedAt: this.#programBegan(r, now),
    })
    // Nothing can tell whether its program lives: after a while what it may run isn't known either.
    if (r.alive === undefined && is.now.running > 0 && now - Math.max(r.lastAliveAt ?? -Infinity, lastActivityOf(r)) >= TURN_STALE_AFTER) return undefined
    r.callsNow = is
    if (is.again !== undefined && (r.again === undefined || is.again < r.again)) r.again = is.again
    return is.now
  }

  #watch(r: Dossier): void {
    if (r.unwatchCalls || this.#o.stopped()) return
    const at = atOf(r)
    if (!at) return
    const set = this.#setOf(r)
    let on = true
    r.unwatchCalls = () => {
      on = false
    }
    try {
      const stop = this.#o.source.watchToolCalls(at, (said) => {
        if (!on || r.calls !== set) return
        set.said(said, this.#o.shared.era)
        this.#o.changed(r)
      })
      r.unwatchCalls = () => {
        on = false
        stop()
      }
    } catch (e) {
      this.#o.shared.report({ kind: "conversation_failed", errorName: errorName(e) })
    }
    if (r.agent === "claude_code" && !set.known) this.#beforeClears(r, set)
  }

  /**
   * After a start of the server: a conversation that began with a clear may still have calls in the background, of the one before, whose
   * file names them. Read once, before anything is said.
   */
  #beforeClears(r: Dossier, set: CallSet): void {
    const { shared, table, redirects, source } = this.#o
    const from = clearedBefore(r, table, redirects, this.#programBegan(r, shared.now()))
    if (from.length === 0) return
    r.callsPending = true
    void shared.track(
      (async () => {
        try {
          for (const x of from) {
            const at = atOf(x)
            const said = at && (await source.lookToolCalls(at))
            if (said?.known) set.before(said, x.own, shared.era)
          }
        } catch (e) {
          shared.report({ kind: "conversation_failed", errorName: errorName(e) })
        } finally {
          r.callsPending = false
          this.#o.changed(r)
        }
      })(),
    )
  }

  dropHold(r: Dossier): void {
    r.unwatchCalls?.()
    r.unwatchCalls = undefined
  }

  // ---- For whoever asks.

  /** What runs in a listed session at this moment, longest first; undefined: not known. Looked at anew. */
  #at(sessionId: string): { r: Dossier; calls: RunningCall[] } | undefined {
    const r = this.#o.table.find(sessionId)
    if (!r) return undefined
    this.#o.changed(r)
    return r.listed && r.callsNow ? { r, calls: r.callsNow.calls } : undefined
  }

  /** For `session.tool_calls`: whether the session's program is gone, and its calls, waited for a moment when they aren't known yet. */
  async list(sessionId: string): Promise<{ over: boolean; calls?: ToolCallNow[] }> {
    const { shared } = this.#o
    const until = shared.now() + CALLS_WAITED_FOR
    for (;;) {
      const r = this.#o.table.find(sessionId)
      if (!r?.listed || r.alive === false) return { over: true }
      const at = this.#at(sessionId)
      if (at) return { over: false, calls: at.calls.map((c) => shown(at.r, c)) }
      const now = shared.now()
      // Only Claude Code's come from a file that may still be on its way.
      if (r.agent !== "claude_code" || now >= until || until - now > CALLS_WAITED_FOR || this.#o.stopped()) return { over: false }
      await new Promise<void>((resolve) => shared.timer.after(CALLS_ASKED_EVERY, resolve))
    }
  }

  get(sessionId: string, callId: string): (ToolCallNow & { taskId?: string }) | undefined {
    const at = this.#at(sessionId)
    const c = at?.calls.find((x) => x.callId === callId)
    return at && c && { ...shown(at.r, c), ...(c.taskId !== undefined ? { taskId: c.taskId } : {}) }
  }

  stopAsked(sessionId: string, callId: string, at: number): boolean {
    const r = this.#o.table.find(sessionId)
    const did = r?.calls?.stopAsked(callId, whole(at)) ?? false
    if (did) this.#o.changed(r!)
    return did
  }
}
