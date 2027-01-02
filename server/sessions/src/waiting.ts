/**
 * What each session set going and waits for, gathered from everybody who knows some of it: the conversation's tasks, its helpers, the list at
 * a stop, the calls in the background, the processes below the session, the work scripts announced, and the isolated sessions with their
 * line. `awaited.ts` says what it means; here each becomes one thing of the set, known in two ways or in one.
 *
 * What the agent alone knows of hangs on its conversation, and goes along when that is cleared; what runs hangs on the process.
 * A list or a file that says nothing is never taken for one that says "none" (TS-143).
 */
import { createHash } from "node:crypto"
import type { AwaitedKind, AwaitedList, ShortText } from "../../codec/src/index.ts"
import type { ProcessMark } from "../../../contract/ts/server-model.ts"
import type { AwaitedStore, RedirectsStore } from "../../storage/src/index.ts"
import { likeCommand, likeKept, likeName } from "./alike.ts"
import { canSay, isOpen, listOf, plain, waitsFor, type EndedState, type Thing, type Waits, type Words } from "./awaited.ts"
import { agentHere, BelowSession, markOf, type AgentHere, type Placed } from "./below.ts"
import { isolatedRow, waitingRows } from "./board.ts"
import { clearedBefore } from "./calls.ts"
import { classifyProcess, type ProcessInfo } from "./computer.ts"
import type { Decided } from "./decide.ts"
import { guard } from "./guard.ts"
import {
  ANNOUNCED_SILENT_FOR, AWAITED_HELD_FOR, AWAITED_LOOK_EVERY, CALLS_ASKED_EVERY, CALLS_LIST_SLACK, CALLS_WAITED_FOR, END_SAID_WITHIN, LEFT_RUNS_FROM, LENGTHS, PROGRAM_START_SLACK, STEPS_AT_ONCE,
} from "./limits.ts"
import { errorName, whole, type BackgroundTask, type ConversationAt, type LastStep, type LineSource, type StepsSource, type TasksSaid, type TasksSource } from "./ports.ts"
import { atOf, type Dossier } from "./dossier.ts"
import { NAMELESS } from "./says.ts"
import { withFlows, type Behind } from "./seen-helpers.ts"
import type { ListedTask, TasksNews } from "./sessions.ts"
import type { Shared } from "./shared.ts"
import { guardShort, nameOf, type HelperSeen } from "./summary.ts"
import type { Table } from "./table.ts"
import type { UnderSession } from "./watcher.ts"
import { sameArgs, type Processes } from "./watch/processes.ts"

type Task = Pick<BackgroundTask, "command" | "description" | "ended" | "helperId" | "kind" | "runId" | "server" | "startedAt" | "taskId" | "tool" | "waits"> & { callId?: string; heardAt?: number; from?: ConversationAt }

/** An agent program seen below a session. */
interface SeenProgram {
  at: Placed
  is: AgentHere
  sessionId?: string
  step?: LastStep
  /** When its process was seen to be gone; whether its conversation was read since. */
  goneAt?: number
  readAfter?: boolean
  under?: string
}

/** What is held of one session. */
export interface Held {
  /** What its files say; absent: never read. */
  said?: TasksSaid
  unwatch?: () => void
  /** The conversations before a clear are being read. */
  pending?: boolean
  /** Tasks of a conversation before a clear, and those only a hook named. */
  besides: Map<string, Task>
  /** Which command runs in which process. */
  shells: Map<string, string>
  /** When each running command was first heard of here. */
  heard: Map<string, number>
  /** Tasks that are no more in a list, or whose process is gone, since when: how they ended may still be told. */
  gone: Map<string, number>
  /** What has ended stays as it ended, unless somebody who knows better tells how. */
  ended: Map<string, { state: EndedState; at?: number }>
  /** When the end of each was first seen. */
  seenEnded: Map<string, number>
  /** The background calls that ran at the last look. */
  calls: Map<string, Thing>
  below?: BelowSession
  programs: Map<string, SeenProgram>
  left: Map<string, Thing>
  helperSteps: Map<string, LastStep>
  workGone: Map<string, number>
  /** What the person said of this one alone. In memory: the storage has a place only for words that hold for all alike. */
  words: Map<string, boolean>
  met: Set<string>
  personWroteAt?: number
  /** The program was gone at the last look, since when. */
  overSince?: number
  steppedAt?: number
  stepping?: boolean
  /** Since when it isn't known any more, though it was. */
  unknownSince?: number
  now?: Waits
  things?: Thing[]
}

export interface WaitingOptions {
  shared: Shared
  table: Table
  processes: Processes
  awaited: AwaitedStore
  redirects: RedirectsStore
  tasks: TasksSource
  steps: StepsSource
  line: LineSource
  stopped(): boolean
  /** Something of it is another now. */
  changed(r: Dossier): void
  /** The sessions one started, and where a session goes on now. */
  startedOf(id: string): readonly string[]
  newest(id: string): string
  under(id: string): UnderSession | undefined
  /** Whether a session this one started is at work, what it started counted; never round in a circle. */
  works(r: Dossier, parent: Dossier): boolean
  /** Whether `id` is said to have started `other`, itself or through others. */
  startedUnder(id: string, other: string): boolean
}

/** What the watcher knows of a session at this moment. */
export interface AroundWaits {
  own: Decided
  turnBeganAt?: number
  helpers: readonly HelperSeen[]
  behind: ReadonlyMap<string, Behind>
  now: number
}

/** What became of the person's word: the session is over, or the thing; it always counts; nothing is like it. */
export type Said = "ended" | "over" | { ended: ShortText } | { always: AwaitedKind } | "no_like" | { already: boolean }

export interface WaitsNow {
  /** With everything counted, and with the isolated sessions left out. Neither: nothing is known, and its own state stands. */
  all?: Waits
  alone?: Waits
  known: boolean
  again?: number
}

const KIND_OF_LISTED: Record<string, AwaitedKind> = {
  local_agent: "helper", local_bash: "command", local_workflow: "workflow", "MCP task": "tool_call", monitor: "watch", shell: "command",
  subagent: "helper", workflow: "workflow",
}
/** The words for a task that is over (recorded), by the alphabet. A word nobody knows is no end. */
const ENDED_WORDS: ReadonlySet<string> = new Set(["completed", "failed", "killed", "stopped"])
const HOW_ENDED: Record<string, EndedState> = { done: "succeeded", ended_unknown: "ended_unknown", failed: "failed", stopped: "stopped", timed_out: "stopped" }
const taskKey = (id: string) => `t:${id}`
const programKey = (mark: string) => `p:${mark}`
const named = (...words: (string | undefined)[]): string => words.find((w) => w !== undefined && w.trim() !== "") ?? ""
const likeOf = (like: string): Thing["like"] => ({ kept: likeKept(like), shown: guard(like, LENGTHS.alike) })
/** The command as it stands in its shell's arguments, whatever quotes and blanks were put round it. */
const bare = (text: string) => text.replace(/['"\\\s]+/g, "")

/** The id the messages call a thing by: the same after a restart of the server and after a clear, and the agent's own can't be told from it. */
export const thingIdOf = (key: string): string => `th-${createHash("sha256").update(key).digest("hex").slice(0, 20)}`

export class Waiting {
  readonly #o: WaitingOptions
  /** By the session's own process: what runs below it stays with that, whichever conversation it shows. */
  readonly #below = new Map<string, BelowSession>()
  #lookedText = ""
  /** Which session each process carried at the last look. */
  readonly #carried = new Map<string, string>()
  constructor(o: WaitingOptions) {
    this.#o = o
  }

  #of(r: Dossier): Held {
    return (r.waiting ??= {
      besides: new Map(), shells: new Map(), heard: new Map(), gone: new Map(), ended: new Map(), seenEnded: new Map(), calls: new Map(), programs: new Map(), left: new Map(), helperSteps: new Map(), workGone: new Map(),
      words: new Map(), met: new Set(),
    })
  }

  // ---- The conversation's tasks.

  /** Reads what a session's files say of its tasks before anything is said of it, after a start of the server. */
  async first(r: Dossier): Promise<void> {
    if (r.agent !== "claude_code") return
    const h = this.#of(r)
    const { shared, tasks } = this.#o
    try {
      const at = atOf(r)
      const said = at && (await tasks.lookTasks(at))
      if (said?.known) h.said ??= said
      await this.#before(r, h)
    } catch (e) {
      shared.report({ kind: "conversation_failed", errorName: errorName(e) })
    }
  }

  async #before(r: Dossier, h: Held): Promise<void> {
    const { table, redirects, shared, tasks } = this.#o
    for (const x of clearedBefore(r, table, redirects, this.#began(r, shared.now()))) {
      const at = atOf(x)
      const said = at && (await tasks.lookTasks(at))
      if (said?.known) for (const t of said.tasks) if (!t.ended && !h.besides.has(t.taskId)) h.besides.set(t.taskId, { ...t, from: at! })
    }
  }

  #began(r: Dossier, now: number): number | undefined {
    return this.#o.shared.era > 0 ? undefined : this.#o.processes.beganOf(r.carrier.pids, now)
  }

  #watch(r: Dossier, h: Held): void {
    if (h.unwatch || this.#o.stopped() || r.agent !== "claude_code") return
    const at = atOf(r)
    if (!at) return
    let on = true
    h.unwatch = () => {
      on = false
    }
    try {
      const stop = this.#o.tasks.watchTasks(at, (said) => {
        if (!on || r.waiting !== h) return
        h.said = said
        this.#o.changed(r)
      })
      h.unwatch = () => {
        on = false
        stop()
      }
    } catch (e) {
      this.#o.shared.report({ kind: "conversation_failed", errorName: errorName(e) })
    }
  }

  dropHold(r: Dossier): void {
    r.waiting?.unwatch?.()
    if (r.waiting) r.waiting.unwatch = undefined
  }

  // ---- What the hooks say.

  /** The whole list at a stop. What it leaves out has ended; what has ended it never brings back. */
  hearTasks(r: Dossier, news: TasksNews): void {
    if (!Array.isArray(news.tasks)) return
    const h = this.#of(r)
    const there = new Set<string>()
    for (const t of news.tasks as readonly ListedTask[]) {
      const kind = typeof t?.type === "string" && typeof t.taskId === "string" ? KIND_OF_LISTED[t.type] : undefined
      if (kind === undefined || ENDED_WORDS.has(t.status as string)) continue
      there.add(t.taskId)
      if (kind === "helper") {
        // Listed at a stop it is said to have made: it waits for work of its own.
        const stopped = r.news?.ended.get(t.taskId)
        if (stopped !== undefined && news.at >= stopped) r.news!.ended.delete(t.taskId)
        continue
      }
      if (kind === "isolated" || kind === "agent_program" || kind === "announced" || kind === "tool_call") continue
      if (h.besides.has(t.taskId) || h.ended.has(taskKey(t.taskId)) || h.gone.has(t.taskId) || this.#file(h, t.taskId)) continue
      const task: Task = { taskId: t.taskId, kind, heardAt: news.at }
      if (news.helperId !== undefined) task.helperId = news.helperId
      if (typeof t.description === "string") task.description = t.description
      if (typeof t.command === "string") task.command = t.command
      h.besides.set(t.taskId, task)
    }
    for (const t of this.#tasks(h).values()) {
      if (t.ended || t.kind === "helper" || t.kind === "tool_call" || there.has(t.taskId) || h.gone.has(t.taskId) || t.helperId !== news.helperId) continue
      // One that began later isn't in an older list, and hooks can overtake each other.
      const began = t.startedAt ?? t.heardAt
      if (began !== undefined && news.at - began > CALLS_LIST_SLACK) h.gone.set(t.taskId, news.at)
    }
  }

  #file(h: Held, taskId: string): BackgroundTask | undefined {
    return h.said?.tasks.find((t) => t.taskId === taskId)
  }

  /** All tasks known of a session, each once: what its files say goes before what a hook or an older conversation said. */
  #tasks(h: Held): Map<string, Task> {
    const all = new Map<string, Task>(h.besides)
    // One of the agent's own lists may call a watch a shell: the call that began it decides.
    for (const t of h.said?.tasks ?? []) all.set(t.taskId, t)
    for (const e of h.said?.endedElsewhere ?? []) {
      const t = all.get(e.taskId)
      if (t && !t.ended) all.set(e.taskId, { ...t, ended: { how: e.how, ...(e.at !== undefined ? { at: e.at } : {}) } })
    }
    return all
  }

  // ---- A clear.

  /** After every change of who carries what: a program that shows another conversation now took along what it runs. */
  follow(): void {
    const { table, processes } = this.#o
    for (const r of table.all()) {
      for (const pid of r.carrier.pids) {
        const p = processes.tree.get(pid)
        if (!p) continue
        const mark = markOf(p)
        const was = this.#carried.get(mark)
        const before = was === undefined || was === r.id ? undefined : table.get(was)
        if (before && !before.carrier.pids.includes(pid)) this.handOver(before, r)
        if (!before?.carrier.pids.includes(pid)) this.#carried.set(mark, r.id)
      }
    }
    for (const mark of this.#carried.keys()) if (!processes.tree.has(mark)) this.#carried.delete(mark)
  }

  /** The program shows another conversation: what goes on goes along; what has ended stays where it ended. */
  handOver(from: Dossier, to: Dossier): void {
    const a = from.waiting
    if (!a || from.agent !== to.agent || from === to) return
    const b = this.#of(to)
    const at = atOf(from)
    for (const [id, t] of this.#tasks(a)) {
      if (t.ended || a.ended.has(taskKey(id))) continue
      // A helper whose turn is over ended, whether or not its notice came.
      if (t.kind === "helper" && !a.things?.some((x) => x.key === `h:${id}` && isOpen(x))) continue
      if (!b.besides.has(id)) b.besides.set(id, at ? { from: at, ...t } : t)
      b.ended.delete(taskKey(id))
      a.ended.set(taskKey(id), { state: "stopped" })
      const gone = a.gone.get(id)
      if (gone !== undefined) b.gone.set(id, gone)
      const shell = a.shells.get(id)
      if (shell !== undefined) b.shells.set(id, shell)
    }
    for (const [k, v] of a.words) if (!b.words.has(k)) b.words.set(k, v)
    for (const [k, v] of a.programs) if (v.goneAt === undefined) b.programs.set(k, v)
    for (const [k, v] of a.calls) b.calls.set(k, v)
    for (const k of a.met) b.met.add(k)
    b.below ??= a.below
    a.programs.clear()
    a.calls.clear()
    a.left.clear()
    a.below = undefined
    if (a.said?.known && !b.said) b.said = { known: true, tasks: [], endedElsewhere: [], helpersNotRead: 0 }
    // Announced work goes with the agent's process.
    void this.#kept(this.#o.awaited.moved(from.id, to.id))
  }

  async #kept(p: Promise<unknown>): Promise<boolean> {
    let ok = true
    await this.#o.shared.track(p.then(() => {}, (e: unknown) => {
      ok = false
      this.#o.shared.report({ kind: "storage_failed", what: "awaited", why: typeof (e as { why?: unknown })?.why === "string" ? (e as { why: string }).why : "unknown" })
    }))
    return ok
  }

  // ---- The processes.

  /** After each reading of the processes: what runs below every session, whose place is kept. */
  async look(): Promise<void> {
    const { processes, table, shared, awaited } = this.#o
    if (!processes.readable) return
    const { tree } = processes
    const now = shared.now()
    const owner = new Map<number, Dossier>()
    for (const r of table.all()) for (const pid of r.carrier.pids) owner.set(pid, r)
    const roots = new Set<string>()
    for (const [pid, r] of owner) {
      const p = tree.get(pid)
      if (!p) continue
      const mark = markOf(p)
      roots.add(mark)
      let below = this.#below.get(mark)
      if (!below) this.#below.set(mark, (below = new BelowSession()))
      this.#of(r).below = below
    }
    // Programs whose place was written down before the server started anew.
    for (const x of awaited.programs()) {
      const r = table.find(this.#o.newest(x.sessionId))
      const p = tree.get(x.process.pid)
      if (r?.waiting?.below && p && p.start === x.process.began && owner.get(p.pid) !== r) r.waiting.below.put(p)
    }
    this.follow()
    const looked = new Set<BelowSession>()
    for (const r of table.all()) {
      const below = r.waiting?.below
      if (!below || looked.has(below)) continue
      looked.add(below)
      const mine = r.carrier.pids
      below.look(tree, mine, (pid) => {
        const other = owner.get(pid)
        return other !== undefined && other !== r && other.listed
      }, now)
    }
    for (const mark of this.#below.keys()) if (!roots.has(mark) && !looked.has(this.#below.get(mark)!)) this.#below.delete(mark)
    await processes.paths.read([...looked].flatMap((b) => [...b.all()].map((x) => x.p)), tree)
    this.#findPrograms()
    await this.#note()
  }

  /** The agent programs among them, each by its place. */
  #findPrograms(): void {
    const { processes, table, shared, awaited } = this.#o
    const { tree } = processes
    const now = shared.now()
    for (const r of table.all()) {
      const h = r.waiting
      if (!h) continue
      for (const x of h.programs.values()) if (x.goneAt === undefined && !tree.has(x.at.mark)) x.goneAt = now
      if (!h.below) continue
      for (const at of h.below.all()) {
        if (h.programs.has(at.mark)) {
          h.programs.get(at.mark)!.at = at
          continue
        }
        const is = agentHere(at.p, processes.paths.of(at.p))
        if (!is || is.role === "tool") continue
        // Its own helper processes hang on it directly, not on a command. One written down as a program was seen below a command.
        if (awaited.program({ pid: at.p.pid, began: at.p.start }) === undefined && at.above.length === 0 && at.shell === undefined && is.role !== "print" && is.program === r.agent) continue
        // A launcher and the program it started with the same words are one: the program is it.
        if (tree.children(at.p.pid).some((c) => agentHere(c, processes.paths.of(c))?.program === is.program && sameArgs(c.argv, at.p.argv))) continue
        const sessionId = is.sessionId ?? processes.fileOf(at.p.pid)?.sessionId
        h.programs.set(at.mark, { at, is, ...(sessionId !== undefined ? { sessionId } : {}) })
      }
      for (const x of h.programs.values()) if (x.sessionId === undefined && x.goneAt === undefined) x.sessionId = processes.fileOf(x.at.p.pid)?.sessionId
    }
  }

  /** Writes down where programs were first seen, when that is another than before; a script's last word that waits goes along. */
  async #note(): Promise<void> {
    const { awaited, table, processes, shared } = this.#o
    const seen = table.all().flatMap((r) => [...(r.waiting?.programs.values() ?? [])].flatMap((x) => (x.goneAt === undefined ? [{ sessionId: r.id, process: { pid: x.at.p.pid, began: x.at.p.start } }] : [])))
    const known = awaited.programs().map((x) => x.process)
    const living = known.filter((k) => processes.get(k.pid)?.start === k.began)
    const text = JSON.stringify([seen, living.length === known.length])
    if (text !== this.#lookedText || living.length !== known.length) {
      this.#lookedText = text
      if (seen.length > 0 || known.length > 0) void this.#kept(awaited.looked(seen, living))
    }
    void shared.track(awaited.flush())
  }

  /**
   * Whose a process is: the session whose own program it descends from, the nearest one; else the one below which a process above it was
   * seen earlier. Undefined also where several could be meant. For whoever takes what a script announces.
   */
  whoseProcess(pid: number): string | undefined {
    const { processes, table } = this.#o
    const { tree } = processes
    const all = table.all()
    const up: ProcessInfo[] = []
    for (let p = tree.get(pid); p && !up.includes(p); p = p.ppid === undefined ? undefined : tree.get(p.ppid)) up.push(p)
    for (const p of up) {
      const r = all.find((x) => x.listed && x.carrier.pids.includes(p.pid))
      if (r) return r.id
      // Codex's sessions share this one, and none carries it: only where a single one can be meant.
      const is = classifyProcess(p.argv)
      if (is?.agent !== "codex" || is.role !== "tool" || !p.argv.includes("app-server")) continue
      const there = all.filter((x) => x.listed && x.agent === "codex" && x.alive !== false)
      return there.length === 1 ? there[0].id : undefined
    }
    for (const p of up) {
      const r = all.find((x) => x.alive !== false && x.waiting?.below?.get(markOf(p)) !== undefined)
      if (r) return r.id
    }
    return undefined
  }

  // ---- What they did last.

  /** Reads what the programs and helpers did last, now and then, and at once of a program that is gone. */
  steps(r: Dossier): void {
    const h = r.waiting
    if (!h || h.stepping || this.#o.stopped()) return
    const now = this.#o.shared.now()
    const due = h.steppedAt === undefined || now - h.steppedAt >= AWAITED_LOOK_EVERY || now < h.steppedAt
    const programs = [...h.programs.values()].filter((x) => x.sessionId !== undefined && x.is.program !== "copilot" && (x.goneAt === undefined ? due : x.readAfter !== true))
    const at = atOf(r)
    const helpers = due && at && r.alive !== false ? (r.said?.helpers ?? []).filter((x) => x.state === "running" && !r.news?.did.has(x.helperId)).map((x) => ({ id: x.helperId, at })) : []
    if (due) for (const t of h.besides.values()) if (t.kind === "helper" && t.from && !h.ended.has(taskKey(t.taskId))) helpers.push({ id: t.taskId, at: t.from })
    if (due) h.steppedAt = now
    if (programs.length + helpers.length === 0) return
    h.stepping = true
    const reads: (() => Promise<unknown>)[] = [
      ...programs.map((x) => async () => {
        const after = x.goneAt !== undefined
        x.step = (await this.#o.steps.ofProgram(x.is.program as "claude_code" | "codex", x.sessionId!)) ?? x.step
        if (after) x.readAfter = true
      }),
      ...helpers.map(({ id, at: from }) => async () => {
        const step = await this.#o.steps.ofHelper(from, id)
        if (step) h.helperSteps.set(id, step)
      }),
    ]
    void this.#o.shared.track(
      this.#o.shared.each(reads, STEPS_AT_ONCE, async (read) => {
        try {
          await read()
        } catch (e) {
          this.#o.shared.report({ kind: "conversation_failed", errorName: errorName(e) })
        }
      }).finally(() => {
        h.stepping = false
        for (const x of programs) if (x.goneAt !== undefined) x.readAfter = true
        if (!this.#o.stopped()) this.#o.changed(r)
      }),
    )
  }

  // ---- The set.

  /** What it waits for now. Asked at every look at a session that may be on the list. */
  now(r: Dossier, a: AroundWaits): WaitsNow {
    const h = this.#of(r)
    if (r.listed || r.alive === true) this.#watch(r, h)
    const over = r.alive === false
    if (!over) h.overSince = undefined
    else h.overSince ??= a.now
    const turn = r.said?.turn
    if (turn?.kind === "open" && turn.by === "person") h.personWroteAt = Math.max(h.personWroteAt ?? -Infinity, turn.startedAt ?? a.now)
    const known = r.agent === "codex" || over || h.said?.known === true || atOf(r) === null
    if (!known) return h.now ? this.#held(h, h.now, a) : this.#byProcesses(r, h, a)
    h.unknownSince = undefined
    const again: number[] = []
    const things = this.#gather(r, h, a, over, (at) => at > a.now && again.push(at))
    for (const t of things) {
      if (isOpen(t)) h.seenEnded.delete(t.key)
      else if (!h.seenEnded.has(t.key)) h.seenEnded.set(t.key, a.now)
    }
    const input = {
      words: this.#words(r, h), now: a.now, over,
      seenEndedAt: (key: string) => h.seenEnded.get(key),
      ...(a.turnBeganAt !== undefined ? { turnBeganAt: a.turnBeganAt } : {}),
      ...(h.personWroteAt !== undefined ? { personWroteAt: h.personWroteAt } : {}),
    }
    const all = waitsFor({ ...input, things })
    const isolated = things.some((t) => t.kind === "isolated")
    const alone = isolated ? waitsFor({ ...input, things: things.filter((t) => t.kind !== "isolated") }) : all
    h.now = all
    h.things = things
    this.#meet(r, h, things)
    for (const x of [all.again, alone.again]) if (x !== undefined) again.push(x)
    return { all, alone, known: true, ...(again.length > 0 ? { again: Math.min(...again) } : {}) }
  }

  /** It was known and is being read anew: what it was at work for stands a while, and no number is said. */
  #held(h: Held, was: Waits, a: AroundWaits, alone = was): WaitsNow {
    h.unknownSince ??= a.now
    const until = h.unknownSince + AWAITED_HELD_FOR
    return a.now < until && a.now >= h.unknownSince ? { all: was, alone, known: false, again: until } : { known: false }
  }

  /**
   * Never read yet, as after a start of the server: what runs below it, what was announced and what it started say whether it may be at
   * rest. A "done" now that the next moment takes back would be told as a finish. The storage has no place for what it was before.
   */
  #byProcesses(r: Dossier, h: Held, a: AroundWaits): WaitsNow {
    const things = this.#gather(r, h, a, false, () => {})
    for (const { mark, p } of h.below?.shells() ?? []) things.push({ key: `s:${mark}`, kind: "command", name: guard(NAMELESS.command, LENGTHS.awaited), state: "running", ...(p.startedAt !== undefined ? { startedAt: whole(p.startedAt) } : {}) })
    const of = (some: Thing[]) => waitsFor({ words: this.#words(r, h), now: a.now, over: false, seenEndedAt: () => undefined, things: some })
    const all = of(things)
    return all.because === undefined ? { known: false } : this.#held(h, all, a, of(things.filter((t) => t.kind !== "isolated")))
  }

  #words(r: Dossier, h: Held): Words {
    const { awaited } = this.#o
    return {
      ofOne: (key) => h.words.get(key),
      ofLike: (t) => (t.like && r.folder !== undefined ? awaited.counts(r.folder, t.kind, t.like.kept) : undefined),
    }
  }

  /** The one that hasn't been met for longest goes first: so each word is met when something like it first runs. */
  #meet(r: Dossier, h: Held, things: readonly Thing[]): void {
    for (const t of things) {
      if (!t.like || !isOpen(t) || r.folder === undefined || h.met.has(t.key)) continue
      h.met.add(t.key)
      if (this.#o.awaited.counts(r.folder, t.kind, t.like.kept) !== undefined) void this.#kept(this.#o.awaited.met(r.folder, t.kind, t.like.kept))
    }
  }

  #gather(r: Dossier, h: Held, a: AroundWaits, over: boolean, again: (at: number) => void): Thing[] {
    const out = new Map<string, Thing>()
    const put = (t: Thing) => void out.set(t.key, t)
    const tasks = this.#tasks(h)
    const began = this.#began(r, a.now)
    /** From before its program began: that one can't be running it. */
    const older = (at: number | undefined) => began !== undefined && at !== undefined && at < began - PROGRAM_START_SLACK
    this.#helpers(r, h, a, over, older, put)
    this.#helpersFromBefore(r, h, a, tasks, over, older, out, again)
    this.#workflows(r, h, a, tasks, over, older, out)
    this.#commands(r, h, a, tasks, over, older, put, again)
    this.#callsOut(r, h, a, tasks, over, put, again)
    this.#processes(r, h, a, tasks, over, out, again)
    this.#isolated(r, put)
    return [...out.values()]
  }

  /** An end stays as it was told first; only where nobody knew how it ended a later word is better. */
  #end(h: Held, key: string, state: EndedState, at: number | undefined): { state: EndedState; at?: number } {
    const was = h.ended.get(key)
    if (was && (was.state !== "ended_unknown" || state === "ended_unknown")) return was
    const end = { state, ...(at !== undefined ? { at: whole(at) } : {}) }
    h.ended.set(key, end)
    return end
  }

  #helpers(r: Dossier, h: Held, a: AroundWaits, over: boolean, older: (at: number | undefined) => boolean, put: (t: Thing) => void): void {
    const said = new Map(withFlows(r).said?.helpers.map((x) => [x.helperId, x]))
    const flows = new Set((r.said?.workflows ?? []).filter((w) => w.running > 0).map((w) => w.runId))
    const own = new Set(r.said?.helpers.map((x) => x.helperId))
    for (const x of a.helpers) {
      const { helperId, runId, parent } = x.shown
      // Of a workflow its own numbers say whether it runs, not a helper that only the journal names.
      if (runId !== undefined && x.shown.state === "running" && !own.has(helperId) && !flows.has(runId)) continue
      if (a.behind.has(helperId)) continue // it only carries a report: the isolated session is the row
      const key = `h:${helperId}`
      const t: Thing = { key, kind: "helper", name: guard(x.shown.purpose.text, LENGTHS.awaited), state: x.shown.state as EndedState | "running", helperId }
      if (x.shown.purpose.cut) t.name.cut = true
      if (x.shown.startedAt !== undefined) t.startedAt = x.shown.startedAt
      if (parent !== undefined) t.under = `h:${parent}`
      else if (runId !== undefined) t.under = `w:${runId}`
      const step = h.helperSteps.get(helperId)
      if (x.last) Object.assign(t, { last: x.last }, x.lastAt !== undefined ? { lastAt: x.lastAt } : {})
      else if (step?.last) Object.assign(t, { last: step.last }, step.lastAt !== undefined ? { lastAt: whole(step.lastAt) } : {})
      const heard = said.get(helperId)
      if (t.state === "running" && (over || older(heard && Math.max(heard.startedAt ?? -Infinity, heard.signOfLifeAt ?? -Infinity, r.news?.heard.get(helperId) ?? -Infinity)))) {
        t.state = "stopped"
        if (over) t.endedAt = whole(h.overSince!)
      } else if (t.state === "running") h.seenEnded.delete(key)
      else {
        // One nobody saw run, and of which no end is said, is long over.
        const at = x.endedAt ?? h.seenEnded.get(key) ?? r.news?.ended.get(helperId) ?? (h.things?.some((y) => y.key === key && isOpen(y)) ? a.now : undefined)
        if (at !== undefined) t.endedAt = whole(at)
      }
      put(t)
    }
  }

  /** Helpers of the conversation before a clear: they go on, and only their own file and the notice here tell of their end. */
  #helpersFromBefore(r: Dossier, h: Held, a: AroundWaits, tasks: ReadonlyMap<string, Task>, over: boolean, older: (at: number | undefined) => boolean, out: Map<string, Thing>, again: (at: number) => void): void {
    for (const id of h.besides.keys()) {
      const t = tasks.get(id)
      const key = `h:${id}`
      if (t?.kind !== "helper" || out.has(key) || a.behind.has(id)) continue
      const step = h.helperSteps.get(id)
      const stopped = r.news?.ended.get(id)
      if (!t.ended && !t.waits && step && step.turn !== "under_way" && step.turn !== "not_known") this.#end(h, taskKey(id), step.turn === "done" ? "succeeded" : step.turn, step.signAt)
      else if (stopped !== undefined && !t.waits && !h.gone.has(id)) h.gone.set(id, stopped)
      const row: Thing = { key, kind: "helper", name: guard(named(t.description, NAMELESS.helper), LENGTHS.awaited), helperId: id, ...this.#taskState(h, t, a.now, over, older(t.startedAt), again) }
      if (step?.last) Object.assign(row, { last: step.last }, step.lastAt !== undefined ? { lastAt: whole(step.lastAt) } : {})
      if (t.helperId !== undefined && t.helperId !== id) row.under = `h:${t.helperId}`
      out.set(key, row)
    }
  }

  #workflows(r: Dossier, h: Held, a: AroundWaits, tasks: ReadonlyMap<string, Task>, over: boolean, older: (at: number | undefined) => boolean, out: Map<string, Thing>): void {
    const flows = new Map((r.said?.workflows ?? []).map((w) => [w.runId, w]))
    const put = (key: string, t: Omit<Thing, "key" | "kind">) => {
      const busy = [...out.values()].some((x) => x.under === key && isOpen(x))
      out.set(key, { key, kind: "workflow", ...t, ...(t.state === "running" && !busy ? { last: plain("Between two steps") } : {}) })
    }
    const mine = new Set<string>()
    for (const t of tasks.values()) {
      if (t.kind !== "workflow") continue
      const flow = t.runId === undefined ? undefined : flows.get(t.runId)
      if (t.runId !== undefined) mine.add(t.runId)
      const key = t.runId === undefined ? taskKey(t.taskId) : `w:${t.runId}`
      const name = guard(named(flow?.name, t.description, NAMELESS.workflow), LENGTHS.workflow)
      put(key, { name, ...this.#taskState(h, t, a.now, over, older(t.startedAt), () => {}) })
    }
    for (const w of flows.values()) {
      if (mine.has(w.runId)) continue
      const key = `w:${w.runId}`
      const runs = w.running > 0 && !over
      const was = h.seenEnded.get(key)
      if (runs || was !== undefined || h.things?.some((x) => x.key === key)) {
        put(key, { name: guard(named(w.name, NAMELESS.workflow), LENGTHS.workflow), ...(runs ? { state: "running" as const } : { state: over ? ("stopped" as const) : w.failed > 0 && w.done === 0 ? ("failed" as const) : ("succeeded" as const), endedAt: whole(was ?? a.now) }) })
      }
    }
  }

  /** How one of the agent's tasks stands. */
  #taskState(h: Held, t: Task, now: number, over: boolean, older: boolean, again: (at: number) => void): Pick<Thing, "endedAt" | "startedAt" | "state"> {
    const key = taskKey(t.taskId)
    const started = t.startedAt === undefined ? {} : { startedAt: whole(t.startedAt) }
    let end = h.ended.get(key)
    if (t.ended) end = this.#end(h, key, t.ended.how, t.ended.at ?? h.gone.get(t.taskId) ?? now)
    // Its program is gone, and with it everything only the agent knew of. One of a program before this one ended with that, whenever it was.
    else if (!end && older) end = this.#end(h, key, "stopped", undefined)
    else if (!end && over) end = this.#end(h, key, "stopped", h.overSince)
    else if (!end) {
      const gone = h.gone.get(t.taskId)
      if (gone !== undefined && now >= gone) {
        if (now - gone >= END_SAID_WITHIN) end = this.#end(h, key, "ended_unknown", gone)
        else again(gone + END_SAID_WITHIN)
      }
    }
    if (!end) return { state: "running", ...started }
    return { state: end.state, ...started, ...(end.at !== undefined ? { endedAt: end.at } : {}) }
  }

  #commands(r: Dossier, h: Held, a: AroundWaits, tasks: ReadonlyMap<string, Task>, over: boolean, older: (at: number | undefined) => boolean, put: (t: Thing) => void, again: (at: number) => void): void {
    const mine = [...tasks.values()].filter((t) => t.kind === "command" || t.kind === "watch")
    if (!over) this.#matchShells(r, h, mine.filter((t) => !t.ended && !h.ended.has(taskKey(t.taskId)) && !older(t.startedAt)), a)
    for (const t of mine) {
      const thing: Thing = {
        key: taskKey(t.taskId), kind: t.kind as "command" | "watch", name: guard(named(t.description, t.command, NAMELESS.command), LENGTHS.awaited),
        ...this.#taskState(h, t, a.now, over, older(t.startedAt), again),
      }
      if (t.command !== undefined && t.command.trim() !== "") thing.like = likeOf(likeCommand(t.command))
      if (t.helperId !== undefined) thing.under = `h:${t.helperId}`
      put(thing)
    }
  }

  /** Which process each command runs in: by its words in the shell's, or as the only one left; and which have none any more. */
  #matchShells(r: Dossier, h: Held, open: readonly Task[], a: AroundWaits): void {
    const { processes } = this.#o
    if (!h.below || !processes.readable || r.carrier.pids.length === 0) return
    const shells = h.below.shells()
    const taken = new Set(h.shells.values())
    const free = () => shells.filter((s) => !taken.has(s.mark))
    const give = (t: Task, mark: string) => {
      h.shells.set(t.taskId, mark)
      taken.add(mark)
    }
    const without = open.filter((t) => !h.shells.has(t.taskId))
    for (const t of without) {
      if (t.command === undefined) continue
      const words = bare(t.command)
      const same = words === "" ? [] : free().filter((s) => bare(s.p.argv.join(" ")).includes(words))
      // The same command twice: the one that began nearest to it.
      const far = (s: Placed) => Math.abs((s.p.startedAt ?? 0) - (t.startedAt ?? 0))
      const best = same.sort((x, y) => far(x) - far(y))[0]
      if (best) give(t, best.mark)
    }
    const left = without.filter((t) => !h.shells.has(t.taskId))
    // While the turn runs, one more shell may be a command it waits for.
    if (left.length === 1 && free().length === 1 && a.own.kind === "at_rest") give(left[0], free()[0].mark)
    for (const t of open) {
      if (h.gone.has(t.taskId)) continue
      // A look from before it was heard of can't have seen it.
      const heard = h.heard.get(t.taskId) ?? (h.heard.set(t.taskId, a.now), a.now)
      if (processes.readAt <= heard) continue
      const mark = h.shells.get(t.taskId)
      const lives = mark !== undefined ? processes.tree.has(mark) : this.#mayRun(r, t)
      if (!lives) h.gone.set(t.taskId, a.now)
    }
  }

  /** Whether some process directly below the session could be that command's: one that began with it or later. */
  #mayRun(r: Dossier, t: Task): boolean {
    const began = t.startedAt ?? t.heardAt
    if (began === undefined) return true
    return r.carrier.pids.some((pid) => this.#o.processes.tree.children(pid).some((c) => c.startedAt === undefined || c.startedAt >= began - PROGRAM_START_SLACK))
  }

  #callsOut(r: Dossier, h: Held, a: AroundWaits, tasks: ReadonlyMap<string, Task>, over: boolean, put: (t: Thing) => void, again: (at: number) => void): void {
    const known = r.callsNow
    const runs = new Map<string, Thing>()
    const thing = (key: string, o: { server: string; tool: string; startedAt?: number; helperId?: string; callId?: string }): Thing => ({
      key, kind: "tool_call", name: guard(`${o.server}: ${o.tool}`, LENGTHS.awaited), state: "running",
      ...(o.startedAt !== undefined ? { startedAt: whole(o.startedAt) } : {}), ...(o.callId !== undefined ? { callId: o.callId } : {}), ...(o.helperId !== undefined ? { under: `h:${o.helperId}` } : {}),
    })
    for (const c of known?.calls ?? []) {
      if (c.where !== "background" || c.taskId === undefined) continue
      const key = taskKey(c.taskId)
      runs.set(key, thing(key, { server: c.server.text, tool: c.tool.text, startedAt: c.startedAt, callId: c.callId, ...(c.helperId !== undefined ? { helperId: c.helperId } : {}) }))
    }
    for (const t of tasks.values()) {
      if (t.kind !== "tool_call") continue
      const key = taskKey(t.taskId)
      if (t.ended) this.#end(h, key, t.ended.how, t.ended.at ?? a.now)
      // How it ended stands in the list also when the server never saw it run; one that runs is told by the calls, where they are known.
      if (!runs.has(key) && !h.calls.has(key) && (t.ended || (!known && !over))) runs.set(key, thing(key, { server: t.server ?? "", tool: t.tool ?? "", ...(t.startedAt !== undefined ? { startedAt: t.startedAt } : {}), ...(t.helperId !== undefined ? { helperId: t.helperId } : {}) }))
    }
    const now = new Map(runs)
    for (const [key, t] of h.calls) if (!runs.has(key)) now.set(key, t)
    h.calls = new Map(now)
    for (const [key, t] of now) {
      let end = h.ended.get(key)
      if (!end && over) end = this.#end(h, key, "stopped", h.overSince)
      if (!end && !runs.has(key)) {
        // It is gone from the calls: how it ended its notice says, which may come a moment later.
        const id = key.slice(2)
        const gone = h.gone.get(id) ?? (h.gone.set(id, a.now), a.now)
        if (a.now - gone >= END_SAID_WITHIN) end = this.#end(h, key, "ended_unknown", gone)
        else again(gone + END_SAID_WITHIN)
      }
      const { callId, ...rest } = t
      put(end ? { ...rest, state: end.state, ...(end.at !== undefined ? { endedAt: end.at } : {}) } : { ...rest, ...(callId !== undefined ? { callId } : {}) })
    }
  }

  /** What the processes show, and what scripts announced of theirs. */
  #processes(r: Dossier, h: Held, a: AroundWaits, tasks: ReadonlyMap<string, Task>, over: boolean, out: Map<string, Thing>, again: (at: number) => void): void {
    const { awaited, table } = this.#o
    /** What stands for a process in the set. */
    const rows = new Map<string, string>()
    for (const [taskId, mark] of h.shells) if (out.has(taskKey(taskId)) || tasks.has(taskId)) rows.set(mark, taskKey(taskId))
    const works = awaited.announced().filter((w) => w.sessionId === r.id)
    const workOf = new Map<string, string>()
    for (const w of works) {
      const mark = markOf({ pid: w.process.pid, start: w.process.began })
      workOf.set(w.workId, mark)
      rows.set(mark, `a:${w.workId}`)
    }
    for (const mark of h.programs.keys()) if (!rows.get(mark)?.startsWith("a:")) rows.set(mark, rows.get(mark) ?? programKey(mark))
    const left = over ? (h.below?.left() ?? []) : (h.below?.left().filter((x) => {
      if (a.now - x.since >= LEFT_RUNS_FROM) return true
      again(x.since + LEFT_RUNS_FROM)
      return false
    }) ?? [])
    for (const { at } of left) if (!rows.has(at.mark)) rows.set(at.mark, `l:${at.mark}`)
    const under = (at: Placed | undefined, self: string): string | undefined => {
      for (const m of at?.above ?? []) {
        const key = rows.get(m)
        if (key !== undefined && key !== self) return key
      }
      return undefined
    }

    for (const [mark, x] of h.programs) {
      const key = programKey(mark)
      x.under = under(x.at, key) ?? (rows.get(mark) !== key ? rows.get(mark) : undefined) ?? x.under
      if (rows.get(mark)?.startsWith("a:")) continue // it announced itself, or a script did for it
      const t = this.#program(r, h, x, key, over, a.now, out, again)
      if (x.under !== undefined && x.under !== key) t.under = x.under
      out.set(key, t)
    }
    for (const { at } of left) {
      const key = rows.get(at.mark)!
      if (!key.startsWith("l:")) continue
      const line = at.p.argv.join(" ")
      const t: Thing = { key, kind: "command", name: guard(line, LENGTHS.awaited), state: "running", leftBehind: true, like: likeOf(likeCommand(line)) }
      if (at.p.startedAt !== undefined) t.startedAt = whole(at.p.startedAt)
      h.left.set(key, t)
      out.set(key, t)
    }
    for (const [key, t] of h.left) {
      if (out.has(key)) continue
      const end = this.#end(h, key, over ? "stopped" : "ended_unknown", a.now)
      // Nobody was to tell how it ended, and nobody waited for it: no news of a failure is made of that.
      if (end.at !== undefined && a.now - end.at < END_SAID_WITHIN) out.set(key, { ...t, state: "stopped", endedAt: end.at })
      else h.left.delete(key)
    }
    for (const w of works) {
      const key = `a:${w.workId}`
      const mark = workOf.get(w.workId)
      const seen = mark === undefined ? undefined : h.programs.get(mark)
      const t: Thing = {
        key, kind: "announced", name: guardShort(w.name, LENGTHS.awaited), state: w.ended ? w.ended.how : "running", startedAt: whole(w.beganAt), signAt: Math.max(w.saidAt, seen?.step?.signAt ?? 0),
        like: likeOf(likeName(w.name.text)),
      }
      if (w.last) Object.assign(t, { last: guardShort(w.last, LENGTHS.awaitedLast), lastAt: whole(w.saidAt) })
      else if (seen?.step?.last) Object.assign(t, { last: seen.step.last }, seen.step.lastAt !== undefined ? { lastAt: whole(seen.step.lastAt) } : {})
      if (w.progress) t.progress = { ...w.progress }
      const listed = seen?.sessionId === undefined ? undefined : table.find(seen.sessionId)
      if (listed?.listed && listed !== r) t.sessionId = listed.id
      const at = mark === undefined ? undefined : (h.below?.get(mark) ?? seen?.at)
      const up = under(at, key)
      if (up !== undefined) t.under = up
      if (w.ended) t.endedAt = whole(w.ended.at)
      else this.#lost(h, w, a.now, again)
      out.set(key, t)
    }
    if (over) for (const t of out.values()) if (isOpen(t) && t.kind !== "isolated") t.orphan = true
  }

  /** An announced piece whose process is gone, and that says nothing more, is over: how, nobody said. */
  #lost(h: Held, w: { workId: string; sessionId: string; saidAt: number; process: ProcessMark }, now: number, again: (at: number) => void): void {
    const { processes, awaited } = this.#o
    if (!processes.readable) return
    if (processes.get(w.process.pid)?.start === w.process.began) return void h.workGone.delete(w.workId)
    const since = h.workGone.get(w.workId) ?? (h.workGone.set(w.workId, now), now)
    const until = Math.max(since, Math.min(w.saidAt, now)) + ANNOUNCED_SILENT_FOR
    if (now < until) return again(until)
    h.workGone.set(w.workId, Infinity)
    if (since !== Infinity) void this.#kept(awaited.end(w.workId, w.sessionId, "ended_unknown"))
  }

  #program(r: Dossier, h: Held, x: SeenProgram, key: string, over: boolean, now: number, out: ReadonlyMap<string, Thing>, again: (at: number) => void): Thing {
    const itsSession = x.sessionId === undefined ? undefined : this.#o.table.find(x.sessionId)
    const file = this.#o.processes.fileOf(x.at.p.pid)
    const title = itsSession?.said ? nameOf({ said: itsSession.said }) : undefined
    // An argument is known as one only where the computer gives them apart.
    const words = named(file?.name, title && title.source !== "agent" ? title.text.text : undefined, x.at.p.oneLine ? undefined : x.is.prompt, title && itsSession?.said?.title ? title.text.text : undefined, x.at.p.argv.join(" "))
    const t: Thing = { key, kind: "agent_program", name: guard(words, LENGTHS.awaited), state: "running", program: x.is.program }
    if (x.at.p.startedAt !== undefined) t.startedAt = whole(x.at.p.startedAt)
    if (x.step?.signAt !== undefined) t.signAt = x.step.signAt
    if (x.step?.last) Object.assign(t, { last: x.step.last }, x.step.lastAt !== undefined ? { lastAt: whole(x.step.lastAt) } : {})
    if (itsSession?.listed && itsSession !== r) t.sessionId = itsSession.id
    if (x.goneAt === undefined) return t
    let end = h.ended.get(key)
    if (!end) {
      const turn = x.step?.turn
      const read = x.sessionId === undefined || x.is.program === "copilot" || x.readAfter === true
      const by = x.under === undefined ? undefined : out.get(x.under)
      const helper = by?.under === undefined ? undefined : out.get(by.under)
      const alone = by !== undefined && ![...h.programs.values()].some((y) => y !== x && y.under === x.under)
      if (over) end = this.#end(h, key, "stopped", x.goneAt)
      else if (read && (turn === "done" || turn === "failed" || turn === "stopped")) end = this.#end(h, key, turn === "done" ? "succeeded" : turn, x.goneAt)
      // The agent ends what a helper started when that helper is stopped.
      else if (by?.state === "stopped" || helper?.state === "stopped") end = this.#end(h, key, "stopped", x.goneAt)
      else if (alone && by.kind === "command" && (by.state === "succeeded" || by.state === "failed")) end = this.#end(h, key, by.state, x.goneAt)
      else if (now - x.goneAt >= END_SAID_WITHIN) end = this.#end(h, key, "ended_unknown", x.goneAt)
      else again(x.goneAt + END_SAID_WITHIN)
    }
    if (end) Object.assign(t, { state: end.state, endedAt: end.at ?? whole(x.goneAt) })
    return t
  }

  /** The isolated sessions it started, and its places in the line. A go-between is never one: its session is. */
  #isolated(r: Dossier, put: (t: Thing) => void): void {
    const { table, line, startedOf, newest, under, works, startedUnder } = this.#o
    const there = new Set<string>()
    for (const id of startedOf(r.id)) {
      const x = table.find(id)
      if (!x?.listed || !x.known || x === r) continue
      there.add(x.id)
      const u = under(x.id)
      if (!u) continue
      const { row } = isolatedRow(x.known, u, [])
      if (row.kind !== "isolated") continue
      const open = works(x, r)
      const atWork = row.state === "under_way" || row.state === "asks_you"
      if (atWork !== open) continue // round in a circle: two that are said to have started each other
      const t: Thing = { key: `i:${x.id}`, kind: "isolated", name: row.name, state: row.state === "asks_you" ? "asks_you" : open ? "running" : HOW_ENDED[row.state as string] ?? "ended_unknown", sessionId: x.id }
      if (row.startedAt !== undefined) t.startedAt = row.startedAt
      if (!open) {
        t.endedAt = row.endedAt ?? whole(x.known.summary.stirredAt)
        if (startedUnder(x.id, r.id)) t.quiet = true
      }
      if (row.last) {
        t.last = row.last
        t.lastAt = x.known.activity?.stepStartedAt ?? x.known.summary.stirredAt
      }
      put(t)
    }
    const mine = waitingRows(line.waiting(), (by) => by?.kind === "session" && "sessionId" in by && newest(table.nameNow(by.sessionId as string)) === newest(r.id), (id) => there.has(id))
    for (const { row } of mine) if (row.kind === "waiting") put({ key: `q:${row.waitId}`, kind: "isolated", name: row.name, state: "in_line", startedAt: row.joinedAt })
  }

  // ---- For whoever asks.

  /** What can't be seen for a session: said in the list, so that an empty one isn't taken for "nothing runs". */
  #cantSee(r: Dossier, known: boolean): AwaitedList["cantSee"] {
    // Codex writes down no command that goes on, and its sessions share one program below which everything hangs.
    if (r.agent === "codex") return ["agent_programs", "commands", "left_running"]
    const processes = this.#o.processes.readable && (r.alive === false || r.carrier.pids.length > 0)
    return [...(processes ? [] : ["agent_programs" as const]), ...(known ? [] : ["commands" as const]), ...(processes ? [] : ["left_running" as const])]
  }

  /** `session.awaited`. `over`: the session has ended and nothing of it runs. Undefined list: not known, though waited for a moment. */
  async list(sessionId: string): Promise<{ over: boolean; list?: AwaitedList }> {
    const { shared, table } = this.#o
    const until = shared.now() + CALLS_WAITED_FOR
    for (;;) {
      const r = table.find(sessionId)
      if (!r?.listed) return { over: true }
      this.#o.changed(r)
      const h = r.waiting
      const known = r.known?.summary.awaited !== undefined && h?.now !== undefined
      if (known) {
        const { all } = h.now!
        if (r.alive === false && !all.some((w) => isOpen(w.thing))) return { over: true }
        const now = shared.now()
        return { over: false, list: listOf(all, { now: whole(now), ...(h.personWroteAt !== undefined ? { personWroteAt: h.personWroteAt } : {}), idOf: thingIdOf, cantSee: this.#cantSee(r, true) }) }
      }
      if (r.alive === false) return { over: true }
      const now = shared.now()
      if (now >= until || until - now > CALLS_WAITED_FOR || this.#o.stopped()) return { over: false }
      await new Promise<void>((resolve) => shared.timer.after(CALLS_ASKED_EVERY, resolve))
    }
  }

  /** The person's word that one counts, or doesn't. */
  async say(sessionId: string, thingId: string, o: { counts: boolean; alike: boolean; deviceId: string }): Promise<Said> {
    const r = this.#o.table.find(sessionId)
    if (!r?.listed) return "over"
    this.#o.changed(r)
    const h = r.waiting
    const thing = h?.things?.find((t) => thingIdOf(t.key) === thingId)
    if (!h || !thing) return r.alive === false ? "over" : "ended"
    if (!isOpen(thing)) return { ended: thing.name }
    if (!canSay(thing)) return thing.orphan ? "over" : { always: thing.kind }
    const { key, like } = thing
    let already: boolean
    if (o.alike) {
      if (!like || r.folder === undefined) return "no_like"
      // What was said of this one alone goes: it is one of them now.
      const own = h.words.get(key)
      already = (await this.#o.awaited.sayCounts({ folder: r.folder, kind: thing.kind, like: like.kept, counts: o.counts, deviceId: o.deviceId })) && (own === undefined || own === o.counts)
      h.words.delete(key)
    } else {
      already = h.words.get(key) === o.counts
      h.words.set(key, o.counts)
    }
    // Every session of the project has it at once.
    for (const x of this.#o.table.all()) if (x.listed && (x === r || (o.alike && x.folder === r.folder))) this.#o.changed(x)
    return { already }
  }
}
