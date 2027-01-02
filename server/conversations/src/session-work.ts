/**
 * A session's work as another part takes it: what its own file says, joined with what its helpers' own
 * files say. Told whole once, then only the calls that are new or changed.
 *
 * Helpers' files are found the way the agent keeps them (`locate.ts`), read one after the other, and kept up while
 * somebody takes the session's work. While a helper or workflow is at work new files are looked for once a second;
 * after `helperTries` looks with nothing new from any file it stops, until something is written again.
 *
 * The calls to MCP servers without an end, and everything that runs beside the turn, come from the same files in the same
 * way, for whoever takes those: always whole, and told again only when something of them changed.
 */
import * as path from "node:path"
import { joinTasks, tasksUnknown, type TasksSaid } from "./background-tasks.ts"
import type { Clock, Timer } from "./ports.ts"
import type { LineReader } from "./happen.ts"
import { claudeHelperFiles, findHelper, helperMeta, type Homes } from "./locate.ts"
import { HELPERS_MAX, WORK_TIMINGS } from "./limits.ts"
import { lineReaderFor, parseLine } from "./reader.ts"
import type { ConversationAt } from "./said.ts"
import { FileTail } from "./tail.ts"
import { joinToolCalls, ToolCallTracker, toolCallsUnknown, type ToolCallsSaid } from "./tool-calls.ts"
import { addFolder, WorkTracker, type SessionFolder, type SessionTimes, type WorkCall } from "./work.ts"

export interface WorkNews {
  /** `true`: everything there is; forget what was told before. `false`: only the calls that are new or changed. */
  whole: boolean
  /** Whether the conversation's file is there. */
  there: boolean
  calls: WorkCall[]
  times: SessionTimes
  folders: SessionFolder[]
  /** Helpers whose own files couldn't be found, weren't asked for, or were too many: what they changed is missing here. */
  helpersNotRead: number
}

/** One helper's own file, read for its work alone. */
class HelperFile {
  readonly id: string
  /** The call that started it, when its own note says so. */
  readonly callId: string | undefined
  work = new WorkTracker()
  tools: ToolCallTracker
  /** Being read again from the start, and not through yet. */
  again = false
  /** Another one after every reading from the start. */
  reading = 0
  #lr: LineReader
  readonly #tail: FileTail

  constructor(at: ConversationAt, callId: string | undefined, moveAfterMs: number | undefined, changed: () => void) {
    this.id = at.sessionId
    this.callId = callId
    this.#lr = lineReaderFor(at.agent, true, true)
    this.tools = new ToolCallTracker(moveAfterMs)
    const again = (): void => {
      this.#lr = lineReaderFor(at.agent, true, true)
      this.work = new WorkTracker()
      this.tools = new ToolCallTracker(moveAfterMs)
      this.reading++
    }
    this.#tail = new FileTail(at.path, {
      lines: (batch) => {
        for (const l of batch) {
          const obj = l.tooLong ? null : parseLine(l.text)
          if (obj === null || typeof obj !== "object") {
            this.work.damaged(l.no)
            continue
          }
          try {
            const read = this.#lr.read(obj, l.no)
            this.work.line(l.no, read)
            if (read.tools) this.tools.take(read.tools)
          } catch {
            this.work.damaged(l.no) // a line of a shape no reader expected costs only itself
          }
        }
      },
      reset: () => {
        again()
        this.again = true
      },
      gone: () => {
        again()
        this.again = false
        changed()
      },
      caughtUp: () => {
        this.again = false
        changed()
      },
    })
  }

  read(once: boolean): Promise<void> {
    return once ? this.#tail.readOnce() : this.#tail.start()
  }
  stop(): void {
    this.#tail.stop()
  }
}

interface Taker {
  told: (news: WorkNews) => void
  helpers: boolean
  /** Told the whole at least once. */
  begun: boolean
  /** Which reading of each file it was told of, and up to where. */
  seen: Map<string, { reading: string; rev: number }>
  there: boolean
  /** All but the calls, as last told. */
  rest: string
}

/** Somebody who takes the calls to MCP servers, or all that runs beside the turn. */
interface WholeTaker {
  /** What there is to say now, and how to tell it. */
  say: () => { text: string; tell: () => void }
  /** As last told; empty before the first time. */
  last: string
}

export interface SessionWorkOptions {
  at: ConversationAt
  /** The session's own file, read by somebody else. */
  main: () => { work: WorkTracker | undefined; epoch: string; exists: boolean; tools: ToolCallTracker | undefined; catchingUp: boolean }
  clock: Clock
  timer: Timer
  homes?: Homes
  /** Read once, keep nothing up. */
  once?: boolean
  toolCallsMoveAfterMs?: number
}

export class SessionWork {
  readonly #o: SessionWorkOptions
  #takers = new Set<Taker>()
  #wholeTakers = new Set<WholeTaker>()
  #helpers = new Map<string, HelperFile>()
  /** Helpers the files name whose own files weren't found, and files over the most that are read. */
  #missing = 0
  #tooMany = 0
  #looking: Promise<void> | null = null
  #readAnew = false
  #triesLeft = 0
  #seenRev = -1
  #cancelLook: (() => void) | null = null
  #cancelTell: (() => void) | null = null
  #lastTold = -Infinity
  #stopped = false

  constructor(o: SessionWorkOptions) {
    this.#o = o
  }

  get takers(): number {
    return this.#takers.size + this.#wholeTakers.size
  }

  add(told: (news: WorkNews) => void, helpers: boolean, ready: Promise<void>): () => void {
    const t: Taker = { told, helpers, begun: false, seen: new Map(), there: false, rest: "" }
    this.#takers.add(t)
    void ready.then(async () => {
      if (helpers && this.#takers.has(t) && !this.#stopped) {
        this.#triesLeft = WORK_TIMINGS.helperTries
        await this.#look()
        this.#plan()
      }
      if (this.#takers.has(t) && !this.#stopped) this.#tell(t)
    })
    return () => {
      this.#takers.delete(t)
    }
  }

  /** The calls to MCP servers without an end: at once when the files are read, then whenever something of them changed. */
  addCalls(told: (said: ToolCallsSaid) => void, ready: Promise<void>): () => void {
    return this.#addWhole(() => this.#callsSaid(), told, ready)
  }

  /** Everything that runs beside the turn, in the same way. */
  addTasks(told: (said: TasksSaid) => void, ready: Promise<void>): () => void {
    return this.#addWhole(() => this.#tasksSaid(), told, ready)
  }

  #addWhole<T>(now: () => T, told: (said: T) => void, ready: Promise<void>): () => void {
    const say: WholeTaker["say"] = () => {
      const said = now()
      return { text: JSON.stringify(said), tell: () => told(said) }
    }
    const t: WholeTaker = { say, last: "" }
    this.#wholeTakers.add(t)
    void ready.then(async () => {
      if (this.#wholeTakers.has(t) && !this.#stopped) {
        this.#triesLeft = WORK_TIMINGS.helperTries
        await this.#look()
        this.#plan()
      }
      if (this.#wholeTakers.has(t) && !this.#stopped) this.#tellWhole(t)
    })
    return () => {
      this.#wholeTakers.delete(t)
    }
  }

  /** The same, once. */
  async lookCalls(): Promise<ToolCallsSaid> {
    await this.#look()
    return this.#callsSaid()
  }
  async lookTasks(): Promise<TasksSaid> {
    await this.#look()
    return this.#tasksSaid()
  }

  /** Once, whole. */
  async look(helpers: boolean): Promise<WorkNews> {
    if (helpers) await this.#look()
    return this.#news({ told: () => {}, helpers, begun: false, seen: new Map(), there: false, rest: "" }).news
  }

  /** Something was read in the session's own file or a helper's. */
  changed(): void {
    if (this.#stopped || this.#o.once) return
    if (this.#wantsHelpers()) {
      this.#endings()
      const rev = this.#helperRev()
      if (rev !== this.#seenRev) {
        // Somebody was started, or ended: their files are looked for at once.
        this.#triesLeft = WORK_TIMINGS.helperTries
        void this.#look().then(() => {
          this.#join()
          this.#plan()
        })
      } else {
        if (this.#busy()) this.#triesLeft = WORK_TIMINGS.helperTries
        this.#plan()
      }
    }
    this.#join()
  }

  stop(): void {
    this.#stopped = true
    this.#cancelLook?.()
    this.#cancelTell?.()
    this.#cancelLook = null
    this.#cancelTell = null
    for (const h of this.#helpers.values()) h.stop()
    this.#helpers.clear()
    this.#takers.clear()
    this.#wholeTakers.clear()
  }

  // ---------------------------------------------------------------- helpers' files

  #wantsHelpers(): boolean {
    if (this.#wholeTakers.size) return true
    for (const t of this.#takers) if (t.helpers) return true
    return false
  }

  #trackers(): WorkTracker[] {
    const main = this.#o.main().work
    return [...(main ? [main] : []), ...[...this.#helpers.values()].map((h) => h.work)]
  }

  #helperRev(): number {
    let n = 0
    for (const t of this.#trackers()) n += t.helperRev
    return n
  }

  #busy(): boolean {
    return this.#trackers().some((t) => t.helpers().some((h) => !h.over))
  }

  /** A helper that ended leaves nothing running in the foreground, though its own file may not say so. */
  #endings(): void {
    for (const t of this.#trackers()) {
      for (const s of t.helpers()) {
        if (!s.over) continue
        const h = s.id !== undefined ? this.#helpers.get(s.id) : [...this.#helpers.values()].find((x) => x.callId !== undefined && x.callId === s.callId)
        h?.work.over(s.endedAt)
        h?.tools.over(s.endedAt)
      }
    }
  }

  #look(): Promise<void> {
    if (this.#looking) {
      this.#readAnew = true
      return this.#looking
    }
    this.#looking = (async () => {
      do {
        this.#readAnew = false
        await this.#lookOnce()
      } while (this.#readAnew && !this.#stopped)
    })().finally(() => {
      this.#looking = null
    })
    return this.#looking
  }

  async #lookOnce(): Promise<void> {
    const { at } = this.#o
    const files = at.agent === "claude_code" ? await claudeHelperFiles(at) : []
    this.#tooMany = 0
    for (const file of files) {
      await this.#open({ agent: at.agent, sessionId: path.basename(file, ".jsonl").replace(/^agent-/, ""), path: file })
      if (this.#stopped) return
    }
    // Helpers named by the files read so far; reading one may name more.
    const tried = new Set<string>([at.sessionId])
    let missing = 0
    for (let more = true; more; ) {
      more = false
      for (const t of this.#trackers()) {
        for (const s of t.helpers()) {
          if (s.id === undefined || s.workflow || tried.has(s.id)) continue
          tried.add(s.id)
          if (this.#helpers.has(s.id)) continue
          const found = at.agent === "codex" ? await findHelper(at, s.id, this.#o.homes) : null
          if (this.#stopped) return
          if (!found) {
            // One over the limit is counted as that already.
            if (!files.some((f) => path.basename(f) === `agent-${s.id}.jsonl`)) missing++
            continue
          }
          await this.#open(found)
          if (this.#stopped) return
          more = true
        }
      }
    }
    this.#missing = missing
    this.#endings()
    this.#seenRev = this.#helperRev()
  }

  /** Opens a helper's file, unless it is open. One at a time: the next waits until this one is read. */
  async #open(at: ConversationAt): Promise<void> {
    if (this.#helpers.has(at.sessionId)) return
    if (this.#helpers.size >= HELPERS_MAX) {
      this.#tooMany++
      return
    }
    const meta = at.agent === "claude_code" ? await helperMeta(at.path) : null
    if (this.#stopped) return
    const h = new HelperFile(at, meta?.toolUseId, this.#o.toolCallsMoveAfterMs, () => this.changed())
    this.#helpers.set(at.sessionId, h)
    await h.read(this.#o.once === true)
  }

  /** Looks again in a second, as long as there may be something to find. */
  #plan(): void {
    if (this.#stopped || this.#o.once || this.#cancelLook || this.#triesLeft <= 0 || !this.#wantsHelpers()) return
    if (this.#missing === 0 && !this.#busy()) return
    this.#cancelLook = this.#o.timer.after(WORK_TIMINGS.helperLookMs, () => {
      this.#cancelLook = null
      this.#triesLeft--
      const had = this.#helpers.size
      void this.#look().then(() => {
        if (this.#helpers.size !== had) this.#join()
        this.#plan()
      })
    })
  }

  // ---------------------------------------------------------------- telling

  #join(): void {
    if (this.#stopped || this.#cancelTell || this.takers === 0) return
    const wait = Math.max(0, this.#lastTold + WORK_TIMINGS.joinMs - this.#o.clock.now())
    this.#cancelTell = this.#o.timer.after(wait, () => {
      this.#cancelTell = null
      const tell = (): void => {
        if (this.#stopped) return
        for (const t of [...this.#takers]) if (t.begun) this.#tell(t)
        for (const t of [...this.#wholeTakers]) if (t.last) this.#tellWhole(t)
      }
      // Half way through the helpers' files, the calls of one just read would stand beside "not read".
      if (this.#looking) void this.#looking.then(tell, tell)
      else tell()
    })
  }

  #tell(t: Taker): void {
    const { news, rest } = this.#news(t)
    if (t.begun && !news.whole && news.calls.length === 0 && rest === t.rest) return
    t.begun = true
    t.rest = rest
    t.there = news.there
    this.#lastTold = this.#o.clock.now()
    try {
      t.told(news)
    } catch {
      // The taker's own trouble isn't the reader's.
    }
  }

  /** The calls of every file together; undefined while one of them is read anew. */
  #calls(): { main: ToolCallTracker; helpers: HelperFile[]; calls: ReturnType<typeof joinToolCalls> } | undefined {
    const m = this.#o.main()
    const helpers = [...this.#helpers.values()]
    if (!m.exists || !m.tools || m.catchingUp || helpers.some((h) => h.again)) return undefined
    return { main: m.tools, helpers, calls: joinToolCalls(m.tools, helpers, this.#missing + this.#tooMany) }
  }

  #callsSaid(): ToolCallsSaid {
    return this.#calls()?.calls.said ?? toolCallsUnknown()
  }

  #tasksSaid(): TasksSaid {
    const c = this.#calls()
    return c ? joinTasks(c.main.background, c.helpers.map((h) => ({ id: h.id, tasks: h.tools.background })), c.calls) : tasksUnknown()
  }

  #tellWhole(t: WholeTaker): void {
    const { text, tell } = t.say()
    if (text === t.last) return
    t.last = text
    this.#lastTold = this.#o.clock.now()
    try {
      tell()
    } catch {
      // The taker's own trouble isn't the reader's.
    }
  }

  #news(t: Taker, again = false): { news: WorkNews; rest: string } {
    const m = this.#o.main()
    const there = m.exists && m.work !== undefined
    const own = m.work ?? new WorkTracker()
    const sources: { key: string; reading: string; work: WorkTracker; helperId?: string }[] = there ? [{ key: "", reading: m.epoch, work: own }] : []
    if (there && t.helpers) for (const h of this.#helpers.values()) sources.push({ key: `h ${h.id}`, reading: String(h.reading), work: h.work, helperId: h.id })
    const whole = again || !t.begun || t.there !== there || sources.some((s) => (t.seen.get(s.key)?.reading ?? s.reading) !== s.reading)
    if (whole) t.seen.clear()
    const calls: WorkCall[] = []
    for (const [i, s] of sources.entries()) {
      for (const c of s.work.callsSince(t.seen.get(s.key)?.rev ?? 0)) {
        // A helper that began as a copy of its parent repeats the parent's calls: they are the parent's.
        if (s.helperId !== undefined && (c.copied || sources.slice(0, i).some((o) => o.work.has(c.callId)))) continue
        // Told as a helper's before its own file was read this far: only the whole puts that right.
        if (!whole && sources.slice(i + 1).some((o) => o.work.has(c.callId) && t.seen.has(o.key))) return this.#news(t, true)
        calls.push(s.helperId !== undefined ? { ...c, helperId: s.helperId } : c)
      }
      t.seen.set(s.key, { reading: s.reading, rev: s.work.rev })
    }
    const folders = there ? own.folders() : []
    if (t.helpers) for (const s of sources) if (s.helperId !== undefined) for (const f of s.work.folders()) addFolder(folders, f.folder, f.why === "first" ? "worked_in" : f.why)
    const news: WorkNews = {
      whole,
      there,
      calls,
      times: there ? own.times() : { exact: true },
      folders,
      helpersNotRead: !there ? 0 : t.helpers ? this.#missing + this.#tooMany : own.helpers().filter((h) => h.id !== undefined && !h.workflow).length,
    }
    return { news, rest: JSON.stringify([there, news.times, news.folders, news.helpersNotRead]) }
  }
}
