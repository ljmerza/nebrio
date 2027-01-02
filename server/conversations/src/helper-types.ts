/**
 * Which types of helpers Claude Code offers in a conversation, and with which tools (DESIGN §10.30). It writes that list into the
 * conversation itself, as attachments `agent_listing_delta`: whole at first, later what came and went. Whether a type only reads is judged
 * elsewhere, by the tools given here.
 *
 * That form is no documented interface, so it is taken literally or not at all: whatever is missing, cut or written otherwise is "not
 * known", for one type or for the whole list, and never "has no tools" (SAFETY TS-133).
 */
import { isObj } from "./happen.ts"
import { TYPES_KEPT, WORDS_LINE_BYTES } from "./limits.ts"
import type { Timer } from "./ports.ts"
import { parseLine } from "./reader.ts"
import type { ConversationAt } from "./said.ts"
import { FileTail, type Line } from "./tail.ts"

export type HelperTools =
  /** Exactly these. */
  | { kind: "only"; tools: string[] }
  | { kind: "all" }
  | { kind: "all_but"; tools: string[] }
  | { kind: "not_known" }

export interface HelperType {
  tools: HelperTools
  /** The agent's own; false for one that a person, a project or a plugin made, whatever its name. */
  fromTheAgent: boolean
}

/** `known: false`: there is no list, or one that can't be read. A type that isn't in a known list isn't known either. */
export type HelperTypeList = { known: true; types: ReadonlyMap<string, HelperType> } | { known: false }

const MARK = "agent_listing_delta"
/** As tools are named: Claude Code's own, and `mcp__server__tool`. */
const TOOL = /^[A-Za-z][\w.-]*$/

/** From the end of a type's line in the list: `… (Tools: Read, Grep)`. */
export function toolsOfLine(line: string): HelperTools {
  const said = /\(Tools: ([^()]*)\)\s*$/.exec(line)?.[1]
  if (said === undefined) return { kind: "not_known" }
  if (said === "*" || said === "All tools") return { kind: "all" }
  const but = /^All tools except (.*)$/.exec(said)?.[1]
  const tools = (but ?? said).split(", ")
  if (but === undefined && tools.includes("*")) return { kind: "all" }
  if (!tools.every((t) => TOOL.test(t))) return { kind: "not_known" }
  return { kind: but === undefined ? "only" : "all_but", tools }
}

const words = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string")

/** One conversation's list, line by line. */
export class HelperTypeReader {
  #types: Map<string, HelperType> | null = null
  /** Something of the list couldn't be read: nothing in it is certain until it is written whole again. */
  #broken = false

  get list(): HelperTypeList {
    return this.#types && !this.#broken ? { known: true, types: this.#types } : { known: false }
  }
  /** Nothing of a list was seen yet: it may still come. */
  get missing(): boolean {
    return !this.#types && !this.#broken
  }

  forget(): void {
    this.#types = null
    this.#broken = false
  }

  line(l: Pick<Line, "text" | "tooLong">): void {
    // What a line too long to be read held, nobody knows.
    if (l.tooLong) return void (this.#broken = true)
    if (!l.text.includes(MARK)) return
    const o = parseLine(l.text)
    if (!isObj(o)) return void (this.#broken = true)
    // The words may stand in anybody's text: only the agent's own attachment is the list.
    if (o.type !== "attachment" || !isObj(o.attachment) || o.attachment.type !== MARK) return
    const { addedTypes, addedLines, removedTypes, builtInTypes, isInitial } = o.attachment
    const readable = words(addedTypes) && words(addedLines) && words(removedTypes) && words(builtInTypes) && typeof isInitial === "boolean"
    if (!readable || addedTypes.length !== addedLines.length || new Set(addedTypes).size !== addedTypes.length) return void (this.#broken = true)
    if (isInitial) this.forget()
    const types = new Map(this.#types)
    for (const name of removedTypes) types.delete(name)
    addedTypes.forEach((name, i) => types.set(name, { tools: toolsOfLine(addedLines[i]!), fromTheAgent: builtInTypes.includes(name) }))
    this.#types = types
  }
}

interface Kept {
  reader: HelperTypeReader
  tail: FileTail
  heard: Set<() => void>
}

/** The lists of the conversations asked about last, each kept up while it is kept. */
export class HelperTypes {
  readonly #timer: Timer
  #kept = new Map<string, Kept>()

  constructor(o: { timer: Timer }) {
    this.#timer = o.timer
  }

  #hold(file: string): Kept {
    let k = this.#kept.get(file)
    if (!k) {
      const reader = new HelperTypeReader()
      const heard = new Set<() => void>()
      const tell = (): void => {
        for (const f of [...heard]) f()
      }
      const tail = new FileTail(file, {
        maxLineBytes: WORDS_LINE_BYTES,
        lines: (batch) => batch.forEach((l) => reader.line(l)),
        reset: () => reader.forget(),
        gone: () => reader.forget(),
        caughtUp: tell,
      })
      k = { reader, tail, heard }
    }
    // The one asked about last goes last.
    this.#kept.delete(file)
    this.#kept.set(file, k)
    for (const [old, o] of this.#kept) {
      if (this.#kept.size <= TYPES_KEPT) break
      // One that somebody waits for stays until they have their answer.
      if (o.heard.size || o === k) continue
      o.tail.stop()
      this.#kept.delete(old)
    }
    return k
  }

  /** The list as it stands. While there is none, up to `waitMs` for it: the file lags behind a session's first step. */
  async of(at: ConversationAt, waitMs = 0): Promise<HelperTypeList> {
    // Codex writes no such list, and its helpers aren't turned.
    if (at.agent !== "claude_code") return { known: false }
    const { reader, tail, heard } = this.#hold(at.path)
    let over = false
    let wake = (): void => {}
    let news = false
    const hear = (): void => {
      news = true
      wake()
    }
    heard.add(hear)
    const cancel = this.#timer.after(waitMs, () => {
      over = true
      wake()
    })
    try {
      await tail.start()
      await tail.readOnce()
      while (reader.missing && !over) {
        if (!news) await new Promise<void>((done) => (wake = done))
        news = false
      }
      return reader.list
    } finally {
      cancel()
      heard.delete(hear)
    }
  }

  /** Conversations kept now. */
  get size(): number {
    return this.#kept.size
  }

  stop(): void {
    for (const k of this.#kept.values()) k.tail.stop()
    this.#kept.clear()
  }
}
