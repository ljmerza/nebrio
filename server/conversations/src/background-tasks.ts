/**
 * Everything a session set going that runs beside its turn, as its files say it: each under the agent's own number, with the call that began
 * it and how it ended (DESIGN §10.31). Read again from the start it is the same, so a server started in the middle knows it too.
 *
 * - A task has ended by its notice, or by a `TaskStop` that succeeded, after which no notice comes. A helper whose notice says that it waits
 *   for its own work goes on, though the agent calls it completed there; one that is written to goes on, too.
 * - A notice stands in a file up to three times: once as the task ends, while it waits to be given, and again when it is given. The later copy
 *   says nothing new, and may come when the helper has been woken already.
 * - What a task printed or gave back is never in here: only names, the command, ids and times.
 */
import { TASK_LIMITS } from "./limits.ts"
import type { ToolCallsSaid, ToolFact } from "./tool-calls.ts"

/** `watch`: the agent's `Monitor`, also where its own list calls it a `shell` (up to 2.1.328). */
export type TaskKind = "helper" | "workflow" | "command" | "tool_call" | "watch"

export interface TaskEnd {
  /** `ended_unknown`: it isn't there any more, and nobody saw how it ended. */
  how: "succeeded" | "failed" | "stopped" | "ended_unknown"
  at?: number
}

export interface BackgroundTask {
  /** The agent's own number: its notices, its `TaskStop` and its list at a stop name it so. A helper's is its `helperId`. */
  taskId: string
  kind: TaskKind
  /** The call that began it. */
  callId: string
  /** The helper that made that call; absent: the session itself. */
  helperId?: string
  /** The words the agent gave it, and what it runs: as written, not guarded. Cut where they are very long. */
  description?: string
  command?: string
  /** Of an MCP server's call. */
  server?: string
  tool?: string
  /** Of a workflow. */
  runId?: string
  startedAt?: number
  /** A helper whose turn is over and that waits for work of its own: it hasn't ended, whatever a hook at its stop says. */
  waits?: true
  ended?: TaskEnd
}

export interface TasksSaid {
  /** `false`: nothing can be said (no file, one being read anew, or Codex, whose record doesn't tell of them). Not "none". */
  known: boolean
  /** In the order they began: all that have no end, and the latest that ended. */
  tasks: BackgroundTask[]
  /** Ends of tasks these files don't know: after a clear those of the old conversation come here. */
  endedElsewhere: ({ taskId: string } & TaskEnd)[]
  /** Helpers whose own files couldn't be read: what they set going is missing here. */
  helpersNotRead: number
}

export const tasksUnknown = (): TasksSaid => ({ known: false, tasks: [], endedElsewhere: [], helpersNotRead: 0 })

/** What a call set going, as its answer tells. */
export interface SetGoing extends Pick<BackgroundTask, "callId" | "command" | "description" | "runId" | "startedAt" | "taskId"> {
  kind: Exclude<TaskKind, "tool_call">
  /** The helper whose call it was, where the session's own file holds a helper's lines. */
  by?: string
  /** A watch's own time, after which the agent ends it. */
  lastsMs?: number
}

/** An MCP server's call that went on in the background (`tool-calls.ts` judges which did). */
export type BackgroundCall = Omit<BackgroundTask, "ended" | "kind"> & { t: number; ended?: TaskEnd }

const HOW = { answered: "succeeded", failed: "failed", stopped: "stopped", not_said: "ended_unknown" } as const
/** A clock in a file may be a little off: a watch is believed to be out of time from a second before on. */
const SOONER_MS = 1000

interface End extends TaskEnd {
  t: number
}
/** What one file says of one task's state. */
interface Heard {
  end?: End
  /** The last time it was told to go on: it waits, or was written to. */
  goesOnT?: number
  waits?: true
  /** The latest time it was stopped, also when it was woken since. */
  stoppedT?: number
  /** What notices said that were written while they waited to be given, and that weren't given yet. */
  toCome: string[]
}

/** The background tasks of one file, from its facts in order. */
export class TaskTracker {
  #tasks = new Map<string, SetGoing & { t: number }>()
  #heard = new Map<string, Heard>()
  #last = 0

  take(f: ToolFact): void {
    if (f.t !== "set_going" && f.t !== "over" && f.t !== "waits" && f.t !== "ran_out" && f.t !== "woken") return
    const t = (this.#last = f.at ?? this.#last)
    if (f.t === "set_going") {
      if (!this.#tasks.has(f.task.taskId)) this.#tasks.set(f.task.taskId, { ...f.task, t: f.task.startedAt ?? t })
      return
    }
    const h: Heard = this.#heard.get(f.taskId) ?? { toCome: [] }
    this.#heard.set(f.taskId, h)
    const at = f.at !== undefined ? { at: f.at } : {}
    if (f.t === "ran_out") {
      // The words may be the watched command's own: too early, they can't be true.
      const task = this.#tasks.get(f.taskId)
      if (task?.lastsMs !== undefined && task.startedAt !== undefined && f.at !== undefined && f.at >= task.startedAt + task.lastsMs - SOONER_MS) h.end ??= { how: "stopped", ...at, t }
      return
    }
    if (f.t === "woken") {
      this.#goesOn(h, t)
      return
    }
    const says = f.t === "waits" ? "waits" : f.how
    if (f.from === "queue") h.toCome.push(says)
    else if (f.from === "given" && h.toCome.includes(says)) {
      h.toCome.splice(h.toCome.indexOf(says), 1)
      return
    }
    if (f.t === "waits") {
      this.#goesOn(h, t)
      h.waits = true
      return
    }
    delete h.waits
    if (f.how === "stopped") h.stoppedT = t
    // The first end counts; only where nobody knew how it ended a later word is better.
    if (!h.end || (h.end.how === "ended_unknown" && f.how !== "not_said")) h.end = { how: HOW[f.how], ...at, t }
  }

  #goesOn(h: Heard, t: number): void {
    delete h.end
    delete h.waits
    h.goesOnT = t
  }

  tasks(): Iterable<Readonly<SetGoing & { t: number }>> {
    return this.#tasks.values()
  }
  heard(): ReadonlyMap<string, Readonly<Heard>> {
    return this.#heard
  }
}

/** One task's state out of every file that speaks of it: the latest word that it goes on takes back the ends before it. */
function together(all: readonly Readonly<Heard>[]): { end?: End; waits: boolean; stoppedT?: number } {
  const goesOnT = Math.max(...all.map((h) => h.goesOnT ?? -Infinity))
  let end: End | undefined
  for (const h of all) {
    const e = h.end
    if (!e || e.t < goesOnT) continue
    const unknown = (x: End): number => (x.how === "ended_unknown" ? 1 : 0)
    if (!end || unknown(e) - unknown(end) < 0 || (unknown(e) === unknown(end) && e.t < end.t)) end = e
  }
  const stops = all.flatMap((h) => h.stoppedT ?? [])
  return { ...(end ? { end } : {}), waits: !end && all.some((h) => h.waits && h.goesOnT === goesOnT), ...(stops.length ? { stoppedT: Math.max(...stops) } : {}) }
}

/**
 * The tasks of a session: its own file's and its helpers', together. An end counts wherever it is told: a helper's command is told of in the
 * helper's file and may pass through the session's. When a helper is stopped, the agent ends what it had started, and writes nothing of it.
 */
export function joinTasks(main: TaskTracker, helpers: { id: string; tasks: TaskTracker }[], calls: { background: BackgroundCall[]; said: ToolCallsSaid }): TasksSaid {
  // Always in one order, whatever the order in which the helpers' files were found.
  const sources = [{ id: undefined as string | undefined, tasks: main }, ...[...helpers].sort((a, b) => (a.id < b.id ? -1 : 1))]
  const heard = new Map<string, Readonly<Heard>[]>()
  for (const { tasks } of sources) for (const [taskId, h] of tasks.heard()) heard.set(taskId, [...(heard.get(taskId) ?? []), h])
  const all = new Map<string, { task: BackgroundTask; t: number; stoppedT?: number }>()
  for (const { id, tasks } of sources) {
    for (const { t, by, lastsMs: _l, ...set } of tasks.tasks()) {
      // A helper that began as a copy of its parent repeats the parent's calls: they are the parent's.
      if (all.has(set.taskId)) continue
      const { end, waits, stoppedT } = together(heard.get(set.taskId) ?? [])
      const helperId = id ?? by
      const task: BackgroundTask = { ...set, ...(helperId !== undefined ? { helperId } : {}), ...(waits ? { waits: true } : {}), ...(end ? { ended: { how: end.how, ...(end.at !== undefined ? { at: end.at } : {}) } } : {}) }
      all.set(set.taskId, { task, t, ...(stoppedT !== undefined ? { stoppedT } : {}) })
    }
  }
  for (let more = true; more; ) {
    more = false
    for (const one of all.values()) {
      const up = one.task.helperId === undefined ? undefined : all.get(one.task.helperId)
      if (one.task.ended || up?.stoppedT === undefined || one.t > up.stoppedT) continue
      delete one.task.waits
      one.task.ended = { how: "stopped", ...(up.stoppedT > 0 ? { at: up.stoppedT } : {}) }
      one.stoppedT = up.stoppedT
      more = true
    }
  }
  const known = new Set(all.keys())
  for (const { t, ...call } of calls.background) {
    known.add(call.taskId)
    if (!all.has(call.taskId)) all.set(call.taskId, { t, task: { ...call, kind: "tool_call" } })
  }
  const list = [...all.values()].sort((a, b) => a.t - b.t).map((x) => x.task)
  const running = new Set(list.filter((x) => !x.ended).slice(-TASK_LIMITS.open))
  const over = new Set(list.filter((x) => x.ended).sort((a, b) => (a.ended!.at ?? 0) - (b.ended!.at ?? 0)).slice(-TASK_LIMITS.ended))
  const elsewhere = [...heard].flatMap(([taskId, h]) => {
    const { end } = known.has(taskId) ? {} : together(h)
    return end ? [{ taskId, ...end }] : []
  })
  return {
    known: true,
    tasks: list.filter((x) => running.has(x) || over.has(x)),
    endedElsewhere: elsewhere.sort((a, b) => a.t - b.t).slice(-TASK_LIMITS.ended).map(({ t: _t, ...e }) => e),
    helpersNotRead: calls.said.helpersNotRead,
  }
}
