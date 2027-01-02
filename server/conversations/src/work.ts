/**
 * What a session did to files, and how long its agent worked, from its own conversation file.
 */
import { own } from "./guard.ts"
import { WORK_LIMITS } from "./limits.ts"
import type { FactFile, LineRead, WorkFact } from "./happen.ts"

export interface FileTouch {
  /** Absolute, as the agent named it: neither opened, resolved through links, nor guarded. */
  path: string
  /** Absent: the file doesn't say (yet). */
  how?: "changed" | "made" | "moved" | "removed"
  /** For `moved`: where it was. */
  from?: string
}

/**
 * - `running`: begun and not answered.
 * - `done`, `failed`: it ran. A failed command may have changed files all the same.
 * - `stopped`: cut off while it ran, or while it waited to.
 * - `not_run`: refused, denied or skipped: it did nothing.
 * - `not_said`: its turn ended and the file never says what became of it.
 */
export type WorkState = "done" | "failed" | "not_run" | "not_said" | "running" | "stopped"

interface WorkBase {
  /** The agent's own id for the call: the `tool_use_id` its hooks carry. Unique together with `helperId`. */
  callId: string
  /** The helper that made it; absent: the session itself. */
  helperId?: string
  tool: string
  /** The folder it ran in, absolute. */
  folder?: string
  startedAt?: number
  /** For a call whose end the file doesn't tell (`stopped` by its turn, `not_said`): when it was over at the latest. */
  endedAt?: number
  state: WorkState
  /** Copied from the conversation this one was made from: that one did it. */
  copied?: true
  files: FileTouch[]
  /** There were more files than are listed. */
  moreFiles?: true
}

/** A call of a tool that changes the files it names. */
export interface FileCall extends WorkBase {
  kind: "file"
  certain: true
}

/** A command: whatever changed under its folders between its start and its end may be its doing, or somebody else's. */
export interface CommandCall extends WorkBase {
  kind: "command"
  certain: false
  /** As the agent wrote it, not guarded; its first 4,000 characters. */
  command: string
  commandCut?: true
  /** It goes on after its call was answered; `endedAt` is then when it was heard to have ended. */
  background: boolean
}

export type WorkCall = FileCall | CommandCall

export interface SessionTimes {
  /** The first line's time. */
  startedAt?: number
  /** Time worked in the turns that have ended, waits for the person left out. Absent: no such time is known. */
  agentSeconds?: number
  /** Every ended turn's time was written down by the agent; otherwise some were worked out from the lines' times. */
  exact: boolean
  /** The part done in the conversation this one was copied from; not in `agentSeconds`. */
  copiedSeconds?: number
  /** The turn going on now, as far as the file says. */
  turn?: { startedAt?: number; waitedMs: number; waitingSince?: number }
}

export interface SessionFolder {
  folder: string
  why: "first" | "given" | "moved" | "worked_in" | "worktree"
}

/** A helper or a workflow this conversation started. */
export interface StartedHelper {
  /** The agent's own id; absent while only the call is known. */
  id?: string
  callId?: string
  workflow: boolean
  over: boolean
  endedAt?: number
}

interface Kept {
  call: WorkCall
  rev: number
}

interface Turn {
  startedAt?: number
  /** The latest time any of its lines carried. */
  lastAt?: number
  waitedMs: number
  /** The waits going on, by call. */
  waiting: Map<string, number | undefined>
  since?: number
  copied: boolean
  /** Begun by a line that says so, not just by the agent being at work. */
  said: boolean
}

interface Ended {
  ms?: number
  waitedMs: number
  exact: boolean
  copied: boolean
  /** The agent's own time may still come for it (`turn_duration` after a failed request). */
  open: boolean
}

/** Whether `folder` is `inside` or below it. */
function within(folder: string, inside: string): boolean {
  return folder === inside || folder.startsWith(inside.endsWith("/") ? inside : inside + "/")
}

/** Where Claude Code puts the worktrees it makes. */
const WORKTREE = /^(.*\/\.claude\/worktrees\/[^/]+)(?:\/|$)/

/** Adds a folder unless it's there; one only worked in counts only outside those there, but a worktree is its own place. */
export function addFolder(list: SessionFolder[], folder: string, why: SessionFolder["why"]): void {
  if (why === "worked_in") {
    const wt = WORKTREE.exec(folder)?.[1]
    if (wt !== undefined && !list.some((f) => within(f.folder, wt))) {
      folder = wt
      why = "worktree"
    }
  }
  const had = list.find((f) => f.folder === folder)
  if (had) {
    if (had.why === "worked_in") had.why = why
    return
  }
  if (why === "worked_in" && list.some((f) => within(folder, f.folder))) return
  if (list.length < WORK_LIMITS.folders) list.push({ folder, why })
}

function filesOf(files: FactFile[], more: boolean | undefined): { files: FileTouch[]; moreFiles?: true } {
  const cut = files.length > WORK_LIMITS.filesPerCall
  return { files: files.slice(0, WORK_LIMITS.filesPerCall).map((f) => ({ ...f })), ...(cut || more ? { moreFiles: true as const } : {}) }
}

/**
 * Keeps, line by line, what the facts add up to. It depends only on the lines, never on the clock or on how the file
 * arrived, and holds no more of a file than the calls themselves.
 */
export class WorkTracker {
  /** Grows with every change to a call; `callsSince` takes it. */
  rev = 0
  /** Grows when a helper or workflow is started, learnt of or over. */
  helperRev = 0
  #calls = new Map<string, Kept>()
  /** Running in the foreground: over when their turn is. */
  #open = new Set<string>()
  /** Background work by its id. */
  #tasks = new Map<string, { callId: string; believeFrom?: number }>()
  #helpers = new Map<string, StartedHelper>()
  #startedAt: number | undefined
  #copying = false
  #turn: Turn | undefined
  #last: Ended | undefined
  #ownMs = 0
  #copiedMs = 0
  #known = { own: false, copied: false }
  /** Turns whose time was worked out rather than written down. */
  #inexact = 0
  #folders: SessionFolder[] = []

  line(_no: number, read: LineRead): void {
    const copied = read.copied === true
    if (this.#copying && !copied && (read.activity || read.work?.length)) this.#ownBegins(read.at)
    if (copied) this.#copying = true
    else if (this.#startedAt === undefined && read.at !== undefined) this.#startedAt = read.at
    for (const f of read.work ?? []) this.#fact(f, read.at, copied)
    const t = this.#turn
    if (t && read.at !== undefined && read.activity) t.lastAt = Math.max(t.lastAt ?? read.at, read.at)
  }

  /** A line that couldn't be read costs only itself. */
  damaged(_no: number): void {}

  /** The copy ends here: what it left open was the other conversation's, which this file says no more about. */
  #ownBegins(at: number | undefined): void {
    this.#copying = false
    this.#overOpen("not_said", at)
    this.#closeTurn(undefined, { how: "left" })
    this.#last = undefined
  }

  #fact(f: WorkFact, lineAt: number | undefined, copied: boolean): void {
    switch (f.f) {
      case "began":
        this.#startedAt = f.at ?? this.#startedAt
        return
      case "folder":
        this.#folder(f.folder, f.why)
        return
      case "file":
      case "command": {
        if (this.#calls.has(f.callId)) return
        // Only the call's own time: first heard of when it had ended, its start isn't known.
        const at = f.at
        const base = {
          callId: f.callId, tool: f.tool, ...(f.folder !== undefined ? { folder: f.folder } : {}), ...(at !== undefined ? { startedAt: at } : {}),
          state: "running" as const, ...(copied ? { copied: true as const } : {}),
        }
        if (f.folder !== undefined) this.#folder(f.folder, "worked_in")
        if (f.f === "file") this.#set({ kind: "file", certain: true, ...base, ...filesOf(f.files, f.more) })
        else {
          const cut = f.command.length > WORK_LIMITS.commandChars
          this.#set({ kind: "command", certain: false, ...base, files: [], command: cut ? own(f.command.slice(0, WORK_LIMITS.commandChars)) : f.command, ...(cut ? { commandCut: true as const } : {}), background: false })
        }
        this.#open.add(f.callId)
        return
      }
      case "answer":
        this.#answer(f, f.at ?? lineAt)
        return
      case "ended":
        this.#ended(f, f.at ?? lineAt)
        return
      case "starts":
        this.#helpers.set(`call ${f.callId}`, { callId: f.callId, workflow: false, over: false })
        this.helperRev++
        return
      case "helper": {
        const key = `id ${f.id}`
        const had = this.#helpers.get(key)
        if (f.callId !== undefined) this.#helpers.delete(`call ${f.callId}`)
        // Told again: woken, and at work once more.
        this.#helpers.set(key, { id: f.id, ...(had?.callId !== undefined ? { callId: had.callId } : f.callId !== undefined ? { callId: f.callId } : {}), workflow: f.workflow === true || had?.workflow === true, over: false })
        this.helperRev++
        return
      }
      case "waits": {
        const t = this.#ensureTurn(f.at ?? lineAt, copied)
        const at = f.at ?? lineAt
        if (t.waiting.size === 0) t.since = at
        t.waiting.set(f.callId, at)
        return
      }
      case "waited": {
        const t = this.#turn
        if (!t) return
        const at = f.at ?? lineAt
        if (t.waiting.delete(f.callId)) {
          if (t.waiting.size > 0) return
          this.#addWait(t, t.since, at)
          t.since = undefined
        } else if (t.waiting.size === 0) this.#addWait(t, f.from, at)
        return
      }
      case "active":
        this.#ensureTurn(lineAt, copied)
        return
      case "turn": {
        const at = f.at ?? lineAt
        if (this.#turn) {
          this.#overOpen("not_said", at)
          this.#closeTurn(undefined, { how: "left" })
        }
        this.#last = undefined
        this.#turn = { startedAt: at, lastAt: at, waitedMs: 0, waiting: new Map(), copied, said: true }
        return
      }
      case "turn_over": {
        const at = f.at ?? lineAt
        this.#overOpen(f.how === "stopped" ? "stopped" : "not_said", at)
        this.#closeTurn(at, { how: f.how, ms: f.ms, waitsIn: f.waitsIn === true, copied })
        return
      }
    }
  }

  // ---------------------------------------------------------------- calls

  #set(call: WorkCall): void {
    this.#calls.set(call.callId, { call, rev: ++this.rev })
  }

  #answer(f: Extract<WorkFact, { f: "answer" }>, at: number | undefined): void {
    this.#open.delete(f.callId)
    const starts = this.#helpers.get(`call ${f.callId}`)
    if (starts) {
      this.#helpers.set(`call ${f.callId}`, { ...starts, over: true, ...(at !== undefined ? { endedAt: at } : {}) })
      this.helperRev++
    }
    const old = this.#calls.get(f.callId)?.call
    if (!old) return
    const goesOn = f.task !== undefined && (f.state === "done" || f.state === "stopped")
    const { endedAt: _gone, ...rest } = old
    const files = f.files
      ? filesOf(f.files.map((x) => ({ ...x, ...(x.how === undefined && old.files.length === 1 && old.files[0]!.how ? { how: old.files[0]!.how } : {}) })), f.more)
      : { files: old.files, ...(old.moreFiles ? { moreFiles: true as const } : {}) }
    const next = { ...rest, ...files, ...(f.folder !== undefined ? { folder: f.folder } : {}), state: goesOn ? ("running" as const) : f.state, ...(!goesOn && at !== undefined ? { endedAt: at } : {}) } as WorkCall
    if (f.files && !files.moreFiles) delete next.moreFiles
    if (f.folder !== undefined) this.#folder(f.folder, "worked_in")
    if (next.kind === "command" && goesOn) {
      next.background = true
      this.#tasks.set(f.task!, { callId: f.callId, ...(f.lastsMs !== undefined && next.startedAt !== undefined ? { believeFrom: next.startedAt + f.lastsMs - 1000 } : {}) })
    }
    this.#set(next)
  }

  #ended(f: Extract<WorkFact, { f: "ended" }>, at: number | undefined): void {
    const h = this.#helpers.get(`id ${f.task}`)
    if (h && !h.over && !f.ranOut) {
      this.#helpers.set(`id ${f.task}`, { ...h, over: true, ...(at !== undefined ? { endedAt: at } : {}) })
      this.helperRev++
    }
    const task = this.#tasks.get(f.task)
    const old = task ? this.#calls.get(task.callId)?.call : undefined
    if (!task || !old) return
    // The event's words may be the command's own: too early, they can't be true.
    if (f.ranOut && (task.believeFrom === undefined || at === undefined || at < task.believeFrom)) return
    this.#tasks.delete(f.task)
    if (old.state === "running") this.#set({ ...old, state: f.state, ...(at !== undefined ? { endedAt: at } : {}) })
  }

  /** Foreground calls nobody answered: their turn is over, so they are too. An answer that still comes counts. */
  #overOpen(state: "not_said" | "stopped", at: number | undefined, onlyBegunBy?: number): void {
    for (const id of [...this.#open]) {
      const c = this.#calls.get(id)?.call
      if (c && onlyBegunBy !== undefined && c.startedAt !== undefined && c.startedAt > onlyBegunBy) continue
      this.#open.delete(id)
      if (c) this.#set({ ...c, state, ...(at !== undefined ? { endedAt: Math.max(at, c.startedAt ?? at) } : {}) })
    }
    let any = false
    for (const [k, h] of this.#helpers) {
      if (h.id !== undefined || h.over) continue
      this.#helpers.set(k, { ...h, over: true, ...(at !== undefined ? { endedAt: at } : {}) })
      any = true
    }
    if (any) this.helperRev++
  }

  /** Whoever did this has ended: what still runs in the foreground is over. What began after that began when it was woken. */
  over(at: number | undefined): void {
    this.#overOpen("not_said", at, at)
  }

  has(callId: string): boolean {
    return this.#calls.has(callId)
  }

  /** The calls that are new or changed since `rev`, in the order they began in the file. Copies: change them freely. */
  callsSince(rev: number): WorkCall[] {
    if (rev >= this.rev) return []
    const out: WorkCall[] = []
    for (const k of this.#calls.values()) if (k.rev > rev) out.push({ ...k.call, files: k.call.files.map((f) => ({ ...f })) })
    return out
  }

  /** The helpers and workflows this conversation started, as far as it says. */
  helpers(): StartedHelper[] {
    return [...this.#helpers.values()].map((h) => ({ ...h }))
  }

  // ---------------------------------------------------------------- time

  #ensureTurn(at: number | undefined, copied: boolean): Turn {
    this.#turn ??= { startedAt: at, lastAt: at, waitedMs: 0, waiting: new Map(), copied, said: false }
    return this.#turn
  }

  #addWait(t: Turn, from: number | undefined, to: number | undefined): void {
    if (from !== undefined && to !== undefined && to > from) t.waitedMs += to - from
  }

  #closeTurn(at: number | undefined, o: { how: "ended" | "left" | "stopped"; ms?: number; waitsIn?: boolean; copied?: boolean }): void {
    const t = this.#turn
    this.#turn = undefined
    if (!t) {
      if (o.ms === undefined) return
      if (this.#last?.open) this.#count(this.#last, -1)
      this.#last = { ms: o.waitsIn ? Math.max(0, o.ms - (this.#last?.open ? this.#last.waitedMs : 0)) : o.ms, waitedMs: 0, exact: true, copied: o.copied === true, open: false }
      this.#count(this.#last, 1)
      return
    }
    const end = at ?? t.lastAt
    if (t.waiting.size > 0) this.#addWait(t, t.since, end)
    // Going on after a failed request, it is the same turn: its parts are added up, until the agent's own time for all of it comes.
    const part = !t.said && this.#last?.open ? this.#last : undefined
    if (part) this.#count(part, -1)
    const waitedMs = t.waitedMs + (part?.waitedMs ?? 0)
    const span = t.startedAt !== undefined && end !== undefined ? Math.max(0, end - t.startedAt - t.waitedMs) : undefined
    const ms = o.ms !== undefined ? Math.max(0, o.ms - (o.waitsIn ? waitedMs : 0)) : span === undefined && part?.ms === undefined ? undefined : (span ?? 0) + (part?.ms ?? 0)
    this.#last = { ms, waitedMs, exact: o.ms !== undefined, copied: t.copied, open: o.ms === undefined && o.how !== "left" }
    this.#count(this.#last, 1)
  }

  #count(e: Ended, by: 1 | -1): void {
    if (!e.exact && !e.copied) this.#inexact += by
    if (e.ms === undefined) return
    if (e.copied) {
      this.#copiedMs += by * e.ms
      this.#known.copied = true
    } else {
      this.#ownMs += by * e.ms
      this.#known.own = true
    }
  }

  times(): SessionTimes {
    const t = this.#turn
    return {
      ...(this.#startedAt !== undefined ? { startedAt: this.#startedAt } : {}),
      ...(this.#known.own ? { agentSeconds: Math.round(this.#ownMs / 1000) } : {}),
      exact: this.#inexact === 0,
      ...(this.#known.copied ? { copiedSeconds: Math.round(this.#copiedMs / 1000) } : {}),
      ...(t && !t.copied
        ? { turn: { ...(t.startedAt !== undefined ? { startedAt: t.startedAt } : {}), waitedMs: t.waitedMs, ...(t.waiting.size > 0 && t.since !== undefined ? { waitingSince: t.since } : {}) } }
        : {}),
    }
  }

  // ---------------------------------------------------------------- folders

  #folder(folder: string, why: SessionFolder["why"]): void {
    addFolder(this.#folders, folder, why)
  }

  /** Where the session worked: its first folder first, then as the file told of them. */
  folders(): SessionFolder[] {
    return this.#folders.map((f) => ({ ...f }))
  }
}
