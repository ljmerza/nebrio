/**
 * One conversation file kept read: a `FileTail` feeding the agent's line reader feeding a `Deriver`. When the file is
 * rewritten (cut short, replaced, gone and back) everything is read again from the start under a new epoch.
 */
import { randomBytes } from "node:crypto"
import type { ConversationAt, Said } from "./said.ts"
import { ClaudeLines } from "./claude-lines.ts"
import { CodexLines } from "./codex-lines.ts"
import { Deriver, type ChatOp, type DeriveOptions } from "./derive.ts"
import type { LineReader } from "./happen.ts"
import { confinedTo } from "./inside.ts"
import { ToolCallTracker } from "./tool-calls.ts"
import { WorkTracker } from "./work.ts"
import type { WentBack, WentBackMark } from "./went-back.ts"
import { FileTail, type Line, type ResetWhy, type TailOptions } from "./tail.ts"

export function lineReaderFor(agent: ConversationAt["agent"], helper = false, work = false): LineReader {
  return agent === "codex" ? new CodexLines({ helper, work }) : new ClaudeLines({ helper, work })
}

/** Parses one line; null when it isn't JSON (a damaged line costs only itself). */
export function parseLine(text: string): unknown {
  if (!text || text.charCodeAt(0) !== 123 /* { */) {
    const t = text.trimStart()
    if (!t.startsWith("{")) return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface ReaderOptions extends Pick<DeriveOptions, "personFacts" | "settledBy"> {
  keepEntries: boolean
  /** A helper's own conversation: its first words are its task, not the person's. */
  helper?: boolean
  /** Also keep what was done to files and how long it took, in `work`. */
  work?: boolean
  /** When the agent moves an MCP server's call to the background, where it was told another time than its own. */
  toolCallsMoveAfterMs?: number
  /** After each batch of lines, with the changes it made to the entries. */
  changed?: (ops: ChatOp[]) => void
  /** Where somebody went back through this server, which the file doesn't say yet. */
  wentBack?: WentBack | undefined
  /** Everything was read again: entries and ids before this no longer hold. */
  reset?: (why: ResetWhy | "gone") => void
  /** Read up to the end of the file. */
  caughtUp?: () => void
  tail?: Pick<TailOptions, "chunkBytes" | "debounceMs" | "maxLineBytes" | "pollMs">
}

/** The name of one reading of a file, drawn anew for each: nobody has to know what came before, and none comes again after the server was restarted. */
const newReading = (): string => randomBytes(9).toString("base64url")

export class ConversationReader {
  readonly at: ConversationAt
  readonly o: ReaderOptions
  deriver: Deriver
  epoch: string
  /** There when asked for; a new one after every reading from the start. */
  work: WorkTracker | undefined
  /** The calls to MCP servers without an end, there and renewed like `work`. */
  tools: ToolCallTracker | undefined
  /** Reading from the start and not through yet: what is held is only the file's beginning. */
  catchingUp = true
  damagedLines = 0
  #lr: LineReader
  #tail: FileTail
  #ops: ChatOp[] = []
  #gone = false
  #backAt: WentBackMark | undefined
  #unhear: (() => void) | undefined

  constructor(at: ConversationAt, o: ReaderOptions) {
    this.at = at
    this.o = o
    this.epoch = newReading()
    this.#lr = lineReaderFor(at.agent, o.helper, o.work)
    this.work = o.work ? new WorkTracker() : undefined
    this.tools = o.work ? new ToolCallTracker(o.toolCallsMoveAfterMs) : undefined
    this.deriver = this.#newDeriver()
    this.#tail = new FileTail(at.path, {
      ...o.tail,
      lines: (batch) => this.#lines(batch),
      reset: (why) => this.#reset(why),
      gone: () => {
        this.#gone = true
        this.#reset("gone")
      },
      caughtUp: () => {
        this.catchingUp = false
        o.caughtUp?.()
      },
    })
  }

  #newDeriver(): Deriver {
    return new Deriver({
      at: this.at,
      keepEntries: this.o.keepEntries,
      personFacts: this.o.personFacts,
      settledBy: this.o.settledBy,
      onOp: (op) => this.#ops.push(op),
    })
  }

  /** Takes out what was gone back over, once, when the file has been read as far as it was then. */
  #goBack(): boolean {
    const mark = this.o.wentBack?.of(this.at.path)
    if (!mark || mark === this.#backAt || this.deriver.lines !== mark.lines) return false
    this.#backAt = mark
    this.deriver.wentBack(mark.toLine, mark.at)
    return true
  }

  #reset(why: ResetWhy | "gone"): void {
    if (why !== "gone") this.#gone = false
    this.catchingUp = why !== "gone"
    this.epoch = newReading()
    this.#lr = lineReaderFor(this.at.agent, this.o.helper, this.o.work)
    this.work = this.o.work ? new WorkTracker() : undefined
    this.tools = this.o.work ? new ToolCallTracker(this.o.toolCallsMoveAfterMs) : undefined
    this.deriver = this.#newDeriver()
    this.#ops = []
    this.#backAt = undefined
    this.damagedLines = 0
    this.o.reset?.(why)
  }

  #lines(batch: Line[]): void {
    for (const l of batch) {
      this.#goBack()
      const obj = l.tooLong ? null : parseLine(l.text)
      if (obj === null || typeof obj !== "object") {
        if (l.text.trim() || l.tooLong) this.damagedLines++
        this.deriver.damaged(l.no)
        this.work?.damaged(l.no)
        continue
      }
      let read
      try {
        read = this.#lr.read(obj, l.no)
      } catch {
        // A line of a shape no reader expected: it costs only itself.
        this.damagedLines++
        this.deriver.damaged(l.no)
        this.work?.damaged(l.no)
        continue
      }
      this.deriver.line(l.no, read)
      this.work?.line(l.no, read)
      if (read.tools) this.tools?.take(read.tools)
    }
    this.#goBack()
    this.tell()
  }

  /** Hands on what changed in the entries: after lines, and after news from outside the file (a workflow's journal, a helper's session). */
  tell(): void {
    if (!this.#ops.length) return
    const ops = this.#ops
    this.#ops = []
    this.o.changed?.(ops)
  }

  get gone(): boolean {
    return this.#gone
  }
  get exists(): boolean {
    return this.#tail.exists
  }
  get offset(): number {
    return this.#tail.offset
  }

  start(): Promise<void> {
    this.#unhear ??= this.o.wentBack?.onChange((path) => {
      if (path !== this.at.path || !this.#goBack()) return
      this.tell()
      if (!this.catchingUp) this.o.caughtUp?.()
    })
    return this.#tail.start()
  }
  readOnce(): Promise<void> {
    return this.#tail.readOnce()
  }
  poke(): void {
    this.#tail.poke()
  }
  stop(): void {
    this.#unhear?.()
    this.#unhear = undefined
    this.#tail.stop()
  }

  said(): Said {
    const said = this.deriver.said(this.at)
    // Written where a container writes: it can't send the person, or the server, on to another session.
    if (said.leftFor && confinedTo(this.at.path) !== null) delete said.leftFor
    return said
  }
}
