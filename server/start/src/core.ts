/**
 * What every request of this part stands on: where a session runs now, its terminal with one change at a time, and the refusals that are the same
 * wherever they come up.
 */
import path from "node:path"
import { ok, refuse } from "../../codec/src/index.ts"
import type { SessionMove } from "../../codec/src/index.ts"
import type { RequestContext } from "../../live/src/index.ts"
import { movedSays } from "../../conversations/src/index.ts"
import { createTypist, type Typist } from "../../terminals/src/index.ts"
import { cautionOfClaudeMode } from "./caution.ts"
import { processFileIn, type CommandOutcome } from "./claude.ts"
import { Driver, sleep } from "./drive.ts"
import type { AccountStart, Agent, Caution, Codex, Known, Problem, StartsOptions } from "./ports.ts"
import { Records } from "./records.ts"
import { SAYS, type Counted } from "./says.ts"
import { ASK_AGAIN_SECONDS, CLEAR_FOLLOWED_FOR, LOOK_EVERY, TERMINAL_FREE_SECONDS, TIMING, type Timing } from "./values.ts"

export type Ctx = Pick<RequestContext, "ask" | "deviceId" | "requestId">
export type Refusal = ReturnType<typeof refuse>
export type Reply = { ok: unknown } | Refusal
export { ok, refuse }
export const isRefusal = (r: unknown): r is Refusal => typeof r === "object" && r !== null && "refused" in r

/** Where a session runs now, which decides what can be done to it. */
export type Where =
  | { kind: "gone" }
  | { kind: "moved"; move: SessionMove }
  | Here
export type Here =
  | { kind: "terminal"; id: string; agent: Agent; known: Known | undefined; terminalId: string }
  | { kind: "codex"; id: string; agent: "codex"; known: Known | undefined }
  | { kind: "job"; id: string; agent: Agent; known: Known | undefined; jobId: string }
  | { kind: "outside"; id: string; agent: Agent; known: Known | undefined }
  | { kind: "finished"; id: string; agent: Agent; known: Known | undefined }

/** Meant for a terminal whose agent isn't ready yet: no session may show in it. */
export const NEW = "#new"

const lower = (id: string): string => id.toLowerCase()
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === "EPERM"
  }
}

export class Core {
  readonly o: StartsOptions
  readonly t: Timing
  readonly records: Records
  readonly typist: Typist
  readonly d: Driver
  /** The account each terminal of this run was started with. One an earlier run left is found by its process file. */
  readonly terminalAccounts = new Map<string, AccountStart>()
  /** Terminals started for a session that has no id yet: only the agent's process file says whose they are. */
  readonly unnamed = new Set<string>()
  /** The isolated sessions there is a record of: such a one never runs outside its container. */
  readonly isolated = new Set<string>()
  /** Terminals with an isolated session in them, and the one each holds now: no process file of this computer names it. */
  readonly holds = new Map<string, string>()
  readonly stopping = new AbortController()
  /** The session each terminal must show for keys to go in, while a change of this part runs on it (VS-23). */
  readonly #meant = new Map<string, string>()
  readonly #ops = new Set<Promise<unknown>>()
  /** The caution last given to each session, for while the watcher doesn't list it. */
  readonly #cautions = new Map<string, Caution>()

  constructor(o: StartsOptions) {
    this.o = o
    // With what gives a value anew each time kept as such: a test may set one while it runs.
    this.t = Object.defineProperties({ ...TIMING }, Object.getOwnPropertyDescriptors(o.timing ?? {}))
    this.records = new Records(path.join(o.privateDir, "starts"), (p) => this.report(p))
    const mayType = (terminalId: string): boolean => this.#mayType(terminalId)
    // A typist of its own: the same rules as everywhere, but every key answers to this part's `mayType`.
    this.typist = createTypist(o.terminals, { conversation: o.conversation, stillShows: mayType })
    this.d = new Driver(o.terminals, this.typist, mayType)
  }

  report(p: Problem): void {
    try {
      this.o.report?.(p)
    } catch {
      /* the log's own trouble */
    }
  }

  codex(): Codex | null {
    return this.o.codex()
  }

  // ---- terminals

  /** The session a Claude Code in a terminal runs now, by its process file in the folder it was given. */
  fileSession(terminalId: string): string | undefined {
    const pid = this.o.terminals.tracker(terminalId)?.client.info.pid ?? this.o.terminals.get(terminalId)?.pid
    const own = this.terminalAccounts.get(terminalId)?.folder
    return processFileIn(own ? [own] : this.o.accounts.folders("claude_code").map((f) => f.folder), pid)
  }

  /** Which session a held terminal shows: by its process file, else the watcher's word, else what it was started for. */
  showing(terminalId: string): string | undefined {
    const tr = this.o.terminals.tracker(terminalId)
    if (!tr) return undefined
    return this.fileSession(terminalId) ?? this.holds.get(terminalId) ?? this.o.sessions.list().find((x) => x.terminalId === terminalId)?.id ?? tr.client.info.startedFor?.toLowerCase()
  }

  #mayType(terminalId: string): boolean {
    const want = this.#meant.get(terminalId)
    if (want === undefined) return false
    // Until the agent's own file names a session, the watcher may take the terminal for one that ended in the same folder.
    if (want === NEW) return this.fileSession(terminalId) === undefined
    const now = this.showing(terminalId)
    return now === undefined || now === want
  }

  /** Runs `job` alone on the terminal, with keys only while it shows `sessionId`. */
  onTerminal<T>(terminalId: string, sessionId: string, job: () => Promise<T>): Promise<T> {
    return this.track(this.d.lane(terminalId, async () => {
      this.#meant.set(terminalId, sessionId === NEW ? NEW : lower(sessionId))
      try {
        return await job()
      } finally {
        this.#meant.delete(terminalId)
      }
    }))
  }

  /** Ends a terminal and waits until it has ended. */
  async endTerminal(terminalId: string, ms = this.t.endMs): Promise<boolean> {
    const over = (): boolean => {
      const tr = this.o.terminals.tracker(terminalId)
      return !tr || !!tr.ended || tr.client.closed
    }
    if (over()) return true
    this.o.terminals.end(terminalId)
    for (const until = Date.now() + ms; Date.now() < until; await sleep(LOOK_EVERY)) if (over()) return true
    return over()
  }

  alive(terminalId: string): boolean {
    const tr = this.o.terminals.tracker(terminalId)
    return !!tr && !tr.ended
  }

  // ---- work going on

  track<T>(p: Promise<T>): Promise<T> {
    const q = p.then(() => {}, () => {})
    this.#ops.add(q)
    void q.then(() => this.#ops.delete(q))
    return p
  }
  /** Goes on by itself; whoever began it has said what there was to say of its failing. */
  background(p: Promise<unknown>): void {
    void this.track(p).catch(() => {})
  }
  async idle(): Promise<void> {
    while (this.#ops.size > 0) await Promise.all([...this.#ops])
  }

  // ---- where a session is

  where(sessionId: string): Where {
    const { sessions } = this.o
    const id = sessions.nameNow(lower(sessionId))
    const move = sessions.movedTo(id)
    const known = sessions.get(id)
    if (move && !(known && this.#stays(move))) return { kind: "moved", move }
    const det = sessions.detail(id)
    if (this.codex()?.drives(id)) return { kind: "codex", id, agent: "codex", known }
    if (!known && !det) {
      // An isolated one's conversation isn't among the agent's own, so nobody else may know of it yet.
      const r = this.isolated.has(id) ? this.records.get(id) : undefined
      return r ? { kind: "finished", id, agent: "claude_code", known: undefined } : { kind: "gone" }
    }
    const agent = (known?.summary.agent ?? det!.agent) as Agent
    const terminalId = this.#terminalOf(id, agent, known)
    if (terminalId !== undefined) return { kind: "terminal", id, agent, known, terminalId }
    const jobId = known?.jobId ?? det?.jobId
    // A stopped one stays listed as a job, with nothing that runs: it has finished, and can be picked up (PROTOCOL `session.end`).
    if (jobId && (det?.jobRunning || (known?.summary.place === "background_job" && det?.alive !== false))) return { kind: "job", id, agent, known, jobId }
    // The watcher looks every couple of seconds; a process that no longer runs has ended.
    const pid = known?.pid
    if (det?.alive === true && !(pid !== undefined && !pidAlive(pid))) return { kind: "outside", id, agent, known }
    return { kind: "finished", id, agent, known }
  }

  /**
   * Whether the one a move left behind is itself meant while it is on the list (PROTOCOL §3.5): one a copy was made of always, a cleared one once what
   * is meant for its conversation no longer follows it.
   */
  #stays(move: SessionMove): boolean {
    if (move.old !== "still_there") return false
    return move.how === "copied" || (move.how === "cleared" && this.o.clock.now() - move.at >= CLEAR_FOLLOWED_FOR)
  }

  #terminalOf(id: string, agent: Agent, known: Known | undefined): string | undefined {
    if (agent !== "claude_code") return undefined
    const { terminals } = this.o
    const named = known?.terminalId
    const held = named === undefined ? undefined : terminals.get(named)
    // One that waits at a question before its session has a name is nobody's yet, though the watcher may take it for one that ended in that folder.
    if (held && !held.ended && !(this.unnamed.has(named!) && this.fileSession(named!) === undefined)) return named
    // For a moment after a start the watcher hasn't linked the terminal: the agent's own process file says it runs there.
    return terminals.list().find((h) => !h.ended && h.agent === "claude_code" && (this.fileSession(h.terminalId) ?? this.holds.get(h.terminalId)) === id)?.terminalId
  }

  /**
   * The same, for picking up and restarting. One that ended before the watcher found its conversation is off its list for a moment: it is asked to
   * look once more. So it is for a job: one that was ended just now stands on its list as running until it looks.
   */
  async whereSettled(sessionId: string): Promise<Where> {
    const w = this.where(sessionId)
    const found = w.kind === "moved" ? !this.#stays(w.move) : w.kind !== "gone" && w.kind !== "job" && (w.kind !== "finished" || w.known)
    if (found) return w
    await this.o.sessions.refresh().catch(() => {})
    return this.where(sessionId)
  }

  folderOf(w: Here): string | undefined {
    // The record first: it was written where the session was started, and no program has written over it.
    return this.records.get(w.id)?.folder ?? w.known?.summary.project.folder ?? this.o.sessions.detail(w.id)?.folder
  }

  /** Whether its own turn runs, or it waits for the person now: for a held terminal by its screen, since the card can lag behind. */
  async now(w: Here): Promise<{ working: boolean; asks: boolean }> {
    const k = w.known
    if (w.kind === "terminal") {
      const r = await this.d.settled(w.terminalId)
      if (r) return { working: r.says.kind === "box" && r.says.working, asks: (k?.summary.asks.length ?? 0) > 0 || r.says.kind !== "box" }
    }
    return { working: ownTurn(k), asks: asksOpen(k) }
  }

  // ---- how freely

  giveCaution(sessionId: string, caution: Caution): void {
    this.#cautions.set(lower(sessionId), caution)
    this.o.sessions.part(sessionId, "caution", caution)
  }
  hadCaution(id: string, known?: Known): string | undefined {
    return known?.summary.caution ?? this.#cautions.get(id)
  }
  /** The mode line of its screen changed, whoever pressed. */
  sawMode(sessionId: string, mode: string): void {
    const c = cautionOfClaudeMode(mode)
    if (c && this.o.sessions.get(sessionId)) this.giveCaution(sessionId, c)
  }

  // ---- refusals that are the same everywhere

  /** Undefined: which agent it went to isn't known. */
  #toCodex(move: SessionMove): boolean | undefined {
    if (this.codex()?.drives(move.to)) return true
    const agent = this.o.sessions.get(move.to)?.summary.agent
    return agent === undefined ? undefined : agent === "codex"
  }
  notThere(w: Extract<Where, { kind: "gone" | "moved" }>): Refusal {
    return w.kind === "gone" ? refuse("gone", SAYS.sessionGone) : refuse("moved", movedSays(w.move.how, this.#toCodex(w.move)), "no", { moved: w.move })
  }
  /** Something was done and what came of it couldn't be seen: never tried again by itself. */
  notSeen(request: string, why: string): Refusal {
    this.report({ kind: "not_known", request, why })
    return refuse("busy", SAYS.notSeen)
  }
  stillStarting(): Refusal {
    return refuse("busy", SAYS.stillStarting, "now", { retryAfterSeconds: ASK_AGAIN_SECONDS })
  }
  /** Why a command wasn't typed. */
  notTyped(request: string, why: Extract<CommandOutcome, { ok: false }>["why"]): Refusal {
    switch (why) {
      case "gone": return refuse("gone", SAYS.terminalGone)
      case "words": return refuse("busy", SAYS.wordsInBox)
      case "menu": return refuse("busy", SAYS.answerFirst)
      case "not_this_session": return refuse("busy", SAYS.otherSessionThere)
      case "busy": return refuse("busy", SAYS.anotherChangeGoing, "now", { retryAfterSeconds: TERMINAL_FREE_SECONDS })
      case "unreadable": return refuse("busy", SAYS.unreadable)
      case "not_known": return this.notSeen(request, "typed")
    }
  }
  notHeld(w: Here, howAtTerminal?: string): Refusal {
    return w.kind === "finished" ? refuse("not_controllable", SAYS.notRunning) : refuse("not_controllable", SAYS.watched, "no", howAtTerminal ? { howAtTerminal } : {})
  }
}

export const stateOf = (k: Known | undefined): string | undefined => (k?.summary.state as { kind?: string } | undefined)?.kind
/** What a session is still under way with once its own turn is over: something it set going (PROTOCOL §11.18). */
const SET_GOING: ReadonlySet<unknown> = new Set(["helpers", "isolated", "set_going", "watching"])
/** Its own turn runs, or something it set going does. A restart would stop either. */
export const hasTurnGoing = (k: Known | undefined): boolean => stateOf(k) === "under_way"
/** Its own turn alone, which is what typing, clearing and moving wait for. Under way for a reason this version doesn't know counts as that. */
export const ownTurn = (k: Known | undefined): boolean => hasTurnGoing(k) && !SET_GOING.has((k!.summary.state as { because?: unknown }).because)
export const asksOpen = (k: Known | undefined): boolean => !!k && (k.summary.asks.length > 0 || k.summary.menu !== undefined || stateOf(k) === "asks_you")
export const helpersAtWork = (k: Known | undefined): number => k?.activity?.helpers.filter((h) => h.state === "running").length ?? 0
/** Whether nothing the session began runs any more and nothing waits to be said to it. What isn't known counts as something. */
export const nothingGoing = (k: Known | undefined): boolean =>
  !!k && !hasTurnGoing(k) && !asksOpen(k) && k.summary.queue.length === 0 && k.summary.awaited !== undefined && stopsWith(k).length === 0
/** What stops when its program is started again, also what it doesn't wait for: a server left running in the background. */
export function stopsWith(k: Known | undefined): Counted {
  const all = new Map<Counted[number]["kind"], number>()
  for (const { kind, count } of [...waitsFor(k), ...(k?.summary.awaited?.alsoRuns ?? [])]) all.set(kind, (all.get(kind) ?? 0) + count)
  return [...all].map(([kind, count]) => ({ kind, count }))
}
/** All it waits for, kind by kind. While that isn't known: the helpers seen at work. */
export function waitsFor(k: Known | undefined): Counted {
  const { awaited } = k?.summary ?? {}
  const helpers = awaited ? 0 : helpersAtWork(k)
  return awaited?.counted ?? (helpers > 0 ? [{ kind: "helper", count: helpers }] : [])
}

/** `p`, or `late` when it takes longer. */
export async function within<T, L>(p: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([p, new Promise<L>((r) => (timer = setTimeout(() => r(late), ms)))])
  } finally {
    clearTimeout(timer)
  }
}
