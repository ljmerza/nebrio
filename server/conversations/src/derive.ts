/**
 * From `Happening`s, line by line, to the chat's entries and to `Said`. The same for both agents.
 *
 * Every decision here depends only on the lines read so far, never on the clock or on how the file arrived, so a file
 * read whole, read again, or read as it grows one byte at a time gives the same entries with the same ids and order.
 *
 * Ids are `L<line>.<block>` and order is line × 1000 + block, the line being the first line of the entry (0-based).
 * A reply written over several lines is one entry: it keeps the id of its first part and grows by appends.
 */
import type { AskSettlement, AttachmentRef, ChatEntry, ShortText } from "../../codec/src/index.ts"
import type { TurnedCall } from "./ports.ts"
import type { ConversationAt, Said, SaidHelper, SaidTurn } from "./said.ts"
import { clean, cleanWhole, holdsSecret, mask, own, shortText } from "./guard.ts"
import { namesSignIn } from "./agent-folders.ts"
import { isGoingOn, startedAgainSays } from "./going-on.ts"
import { EVENT_SAYS, LIGHT_KEPT, MASK_MARGIN, MENTION_NAME, ORDER_PER_LINE, OUTPUT_TAIL, SHORT, TODO_NAMED, WORKFLOW_NAME, WORKFLOW_STAGE } from "./limits.ts"
import { exitCodeIn, taskStands, waitsForOwnWork } from "./work-words.ts"
import { firstLine, type CallInput, type CallResult, type Happening, type LineRead, type TodoItem } from "./happen.ts"

/** What is said where the agent gave none. */
export const NAMELESS_HELPER = "A sub-agent"
export const NAMELESS_WORKFLOW = "Unnamed workflow"

export type ChatOp = { op: "upsert"; id: string } | { op: "remove"; id: string } | { op: "append"; id: string; from: number; text: string }

export interface PersonFacts {
  from?: "desktop" | "phone" | "scheduled" | "terminal"
  messageId?: string
  dictated?: boolean
  /** How much of the text is the person's own words, their spaces made one, and what went with them: the agent has the files as paths behind the words. */
  length?: number
  attachments?: AttachmentRef[]
}

/** `text` up to where so many characters of it have been, each run of spaces counted as one. */
function beginning(text: string, length: number): string {
  const t = text.trimStart()
  let n = 0
  let i = 0
  for (; i < t.length && n < length; n++) i += /^\s+/.exec(t.slice(i, i + 200))?.[0].length ?? 1
  return t.slice(0, i)
}

export interface DeriveOptions {
  at: ConversationAt
  /** Keep every entry (a chat someone follows) or only what `Said` needs (light). */
  keepEntries: boolean
  /** What the server knows about a message the person sent (from an app, dictated); the file can't say. */
  personFacts?: (text: string, at: number | undefined) => PersonFacts | undefined
  /** Who settled an ask, when the server knows (an app's answer). Otherwise it was settled at the computer. */
  settledBy?: (askId: string) => { by: AskSettlement["by"]; deviceName?: string } | undefined
  /** Told of every change to the entries, in order. */
  onOp?: (op: ChatOp) => void
}

type Entry = ChatEntry
type EntryOf<K extends Entry["kind"]> = Extract<Entry, { kind: K }>

/**
 * A step's file as it may be named, or nothing: a path is for opening, so it is whole or not there. One with characters
 * that can't be seen, one that holds a secret's shape and one that is an agent's sign-in aren't named.
 */
function pathToName(p: string): string | undefined {
  return clean(p).text !== p || holdsSecret(p) || namesSignIn(p) ? undefined : own(p)
}

interface CallSoFar {
  callId: string
  tool: string
  input: CallInput
  at?: number
  /** Entries showing it: one tool entry per file for a many-file patch, else one entry. */
  ids: string[]
  done: boolean
  /** A place kept right after the call for the helper or workflow it starts. */
  slot?: { id: string; order: number }
  helperId?: string
  /** The helper that made it, where the session's own file holds a helper's lines; null: which one isn't said. */
  by?: string | null
}

interface HelperSoFar {
  helperId: string
  purpose: string
  entryId?: string
  slot?: { id: string; order: number }
  startedAt?: number
  endedAt?: number
  state: "running" | "succeeded" | "failed" | "stopped" | "ended_unknown"
  waits?: boolean
  report?: string
  tokens?: number
  toolUses?: number
  /** What kind it is, as the agent called it. */
  type?: string
  callId?: string
  taskId?: string
  /** Said from outside the file: the isolated session it became, and that nothing is heard of it any more. */
  turned?: TurnedCall
  silent?: boolean
  /** As `CallSoFar.by`. */
  by?: string | null
  /** Codex: its place among the helpers. */
  path?: string
}

interface RunSoFar {
  ended?: boolean
  runId: string
  name: string
  taskId?: string
  stage: string
  /** Its helpers, each for itself: how many were begun, and how those ended that did. */
  done: number
  started: number
  failed: number
  entryId?: string
  slot?: { id: string; order: number }
}

interface CommandSoFar {
  id: string
  command: string
  startedAt?: number
  ended?: { exitCode?: number }
}

/** Something in the agent's queue. `own`: words a person wrote. */
interface Waiting {
  text?: string
  at?: number
  own: boolean
}

/** Why an entry left the queue (§6.1), where that means that the agent never got it. Of the other reasons, and of one not known, nothing is said. */
const NEVER_READ: { readonly [why: string]: (words: string) => string } = {
  cleared_on_cancel: (words) => `The agent never read this. It still waited when the turn was stopped: “${words}”`,
  dropped_by_hook: (words) => `The agent never read this. A hook of yours turned it away: “${words}”`,
}

function shortOf(text: string, max: number): ShortText {
  return shortText(text, max, true)
}

/** The end of an output: masked first, then cut to its end (VS-17). */
export function outputTail(text: string): { text: string; cutAtStart: boolean; totalChars?: number } {
  if (text.length <= OUTPUT_TAIL) return { text: cleanWhole(mask(text).text), cutAtStart: false }
  // Mask a little more than is kept, so a secret across the cut is still seen whole.
  const window = mask(text.slice(text.length - OUTPUT_TAIL - MASK_MARGIN)).text
  let tail = window.slice(window.length - OUTPUT_TAIL)
  if (/^[\uDC00-\uDFFF]/.test(tail)) tail = tail.slice(1)
  return { text: own(cleanWhole(tail)), cutAtStart: true, totalChars: text.length }
}

/** Words shown whole inside the unlocked chat: cleaned (DESIGN 6.3), never cut. */
const whole = cleanWhole

function stateOf(r: CallResult): EntryOf<"tool">["state"] {
  switch (r.outcome) {
    case "ok":
      return "succeeded"
    case "failed":
    case "refused":
      return "failed"
    case "stopped":
      return "stopped"
    default:
      return "unknown"
  }
}

/** How a helper stands that became an isolated session: it follows that one's outcome, and only `finished` is done (PROTOCOL §11.3). */
export function stateOfTurned(outcome: TurnedCall["outcome"]): EntryOf<"helper">["state"] {
  switch (outcome) {
    case undefined: // it runs, or waits for a place
    case "still_runs":
    case "asks":
      return "running"
    case "finished":
      return "succeeded"
    case "stopped":
    case "nobody_waited":
      return "stopped"
    case "failed":
    case "out_of_time":
    case "refused":
    case "not_started":
      return "failed"
  }
  return "ended_unknown" // `not_known`, and any word added later
}

/** The question a reply ends with, if its last line asks one. */
export function endingQuestion(text: string): string | undefined {
  const lines = text.trim().split("\n").map((l) => l.trim()).filter(Boolean)
  const last = lines[lines.length - 1]
  if (!last || !/\?[*_)"'”’\s]*$/.test(last)) return undefined
  return last.replace(/^[#>*\-\s]+/, "")
}

export class Deriver {
  readonly opts: DeriveOptions
  #entries = new Map<string, Entry>()
  /** Ids by order (kept sorted). */
  #ids: string[] = []
  #line = -1
  #block = 0
  #last: string | undefined
  #writing: string | undefined
  #replyKey: string | undefined
  #calls = new Map<string, CallSoFar>()
  #helpers = new Map<string, HelperSoFar>()
  #helperOrder: string[] = []
  #workflows = new Map<string, RunSoFar>()
  #background = new Map<string, CommandSoFar>()
  #usage = new Map<string, number>()
  #turnUsage = new Set<string>()
  #todos: TodoItem[] = []
  /** All that waits, notices and entries without their words too: the lines that take one out go by its place (§6.1). */
  #queued: Waiting[] = []
  /** Of the messages given in the middle of a turn, by the id both their lines have: what the first of the two took out. */
  #takenUp = new Map<string, Waiting | undefined>()
  #turnReplies: string[] = []
  #lastModel: string | undefined
  /** The reply being read, as written (for `Said.lastWords`, which is unguarded). */
  #replyRaw = ""

  // Said
  folder?: string
  title?: { text: string; source: "agent" | "given" }
  firstMessage?: string
  openedWith?: string
  lastWords?: { text: string; at?: number }
  lastReadableAt?: number
  stirredAt?: number
  model?: string
  modelHeardAt?: number
  modelChosen?: Said["modelChosen"]
  effort?: string
  mode?: string
  agentVersion?: string
  /** This helper's own place (Codex), and who its file says started it. */
  agentPath?: string
  helperOf?: string
  copiedFrom?: string
  turn: SaidTurn = { kind: "none" }
  wall?: { says: string; code?: string; at?: number }
  /** A limit was the last to stop it, and no reply has come since. */
  #limited = false
  leftFor?: { sessionId: string; how: "cleared" | "copied" | "went_back" }
  /** The first words a helper was given, when this is a helper's conversation. */
  task?: string
  lines = 0

  constructor(opts: DeriveOptions) {
    this.opts = opts
  }

  // ---------------------------------------------------------------- entries

  entries(): Entry[] {
    return this.#ids.map((id) => this.#entries.get(id)!)
  }
  get size(): number {
    return this.#ids.length
  }
  entry(id: string): Entry | undefined {
    return this.#entries.get(id)
  }
  /** Ids in order, for paging. */
  idsInOrder(): readonly string[] {
    return this.#ids
  }

  #op(op: ChatOp): void {
    this.opts.onOp?.(op)
  }

  #newId(): { id: string; order: number } {
    const block = this.#block++
    return { id: `L${this.#line}.${block}`, order: this.#line * ORDER_PER_LINE + block }
  }

  #insert(e: Entry): void {
    this.#entries.set(e.id, e)
    // Most come last; one with a place kept for it (`slot`) a little before.
    this.#ids.splice(this.#ids.findLastIndex((id) => this.#entries.get(id)!.order < e.order) + 1, 0, e.id)
    this.#op({ op: "upsert", id: e.id })
  }

  #add<E extends Entry>(make: (slot: { id: string; order: number }) => E, slot?: { id: string; order: number }): E {
    this.#stopWriting()
    const e = make(slot ?? this.#newId())
    this.#insert(e)
    this.#last = e.id
    this.#replyKey = undefined
    return e
  }

  #event(what: EntryOf<"event">["what"], at: number | undefined, says?: string): void {
    if (what === "limit_reached") this.#limited = true
    this.#add((s) => ({ ...s, kind: "event", what, ...(says !== undefined ? { says: whole(says).slice(0, EVENT_SAYS) } : {}), ...(at !== undefined ? { at } : {}) }) as EntryOf<"event">)
  }

  #lastEntry(): Entry | undefined {
    return this.#last === undefined ? undefined : this.#entries.get(this.#last)
  }

  /** The one entry of something that changes: where it stands, else in the place kept for it, else at the end. */
  #place(of: { entryId?: string; slot?: { id: string; order: number } }, make: (s: { id: string; order: number }) => Entry): void {
    const old = of.entryId === undefined ? undefined : this.#entries.get(of.entryId)
    if (old) {
      this.#entries.set(old.id, make({ id: old.id, order: old.order }))
      this.#op({ op: "upsert", id: old.id })
    } else if (of.slot) {
      const e = make(of.slot)
      this.#insert(e)
      of.entryId = e.id
    } else of.entryId = this.#add(make).id
  }

  #update(id: string, change: (e: Entry) => void): void {
    const e = this.#entries.get(id)
    if (!e) return
    change(e)
    this.#op({ op: "upsert", id })
  }

  #remove(id: string): void {
    if (!this.#entries.delete(id)) return
    const i = this.#ids.indexOf(id)
    if (i >= 0) this.#ids.splice(i, 1)
    if (this.#last === id) this.#last = this.#ids[this.#ids.length - 1]
    if (this.#writing === id) this.#writing = undefined
    this.#op({ op: "remove", id })
  }

  #stopWriting(): void {
    const w = this.#writing
    if (!w) return
    this.#writing = undefined
    const e = this.#entries.get(w)
    if (e && e.kind === "reply" && e.writing) this.#update(w, (x) => ((x as EntryOf<"reply">).writing = false))
  }

  /** In the light mode, forgets entries nothing will touch again. */
  #trim(): void {
    if (this.opts.keepEntries || this.#ids.length <= 2 * LIGHT_KEPT) return
    const keep = new Set<string>()
    for (const c of this.#calls.values()) if (!c.done) for (const id of c.ids) keep.add(id)
    for (const h of this.#helpers.values()) if (h.entryId) keep.add(h.entryId)
    for (const w of this.#workflows.values()) if (w.entryId) keep.add(w.entryId)
    if (this.#last) keep.add(this.#last)
    const drop = this.#ids.slice(0, this.#ids.length - LIGHT_KEPT).filter((id) => !keep.has(id))
    if (!drop.length) return
    const gone = new Set(drop)
    this.#ids = this.#ids.filter((id) => !gone.has(id))
    for (const id of drop) this.#entries.delete(id)
    for (const [k, c] of this.#calls) if (c.done && c.ids.every((id) => gone.has(id))) this.#calls.delete(k)
  }

  // ---------------------------------------------------------------- lines

  line(lineNo: number, read: LineRead): void {
    this.#line = lineNo
    this.#block = 0
    this.lines = lineNo + 1
    if (read.activity && read.at !== undefined) this.stirredAt = Math.max(this.stirredAt ?? 0, read.at)
    for (const h of read.happenings) this.#happen(h, read.at)
    this.#trim()
  }

  /** A line that couldn't be read: it costs only itself. */
  damaged(lineNo: number): void {
    this.#line = lineNo
    this.lines = lineNo + 1
  }

  #happen(h: Happening, lineAt: number | undefined): void {
    switch (h.k) {
      case "meta":
        if (h.folder && this.folder === undefined) this.folder = h.folder
        else if (h.folder && h.mode === undefined && h.model === undefined && h.version === undefined) this.folder = h.folder
        if (h.version) this.agentVersion = h.version
        if (h.model) {
          this.#modelSeen(h.model, lineAt)
          this.modelHeardAt = lineAt ?? h.modelHeardAt ?? this.modelHeardAt
        }
        if (h.effort) this.effort = h.effort
        if (h.mode) this.mode = h.mode
        if (h.helperOf) this.helperOf = h.helperOf
        if (h.agentPath) this.agentPath = h.agentPath
        return
      case "model_chosen": {
        const at = h.at ?? lineAt
        this.modelChosen = { from: h.from, ...(h.model ? { model: h.model } : {}), ...(at !== undefined ? { at } : {}) }
        return
      }
      case "title":
        if (h.source === "given" || this.title?.source !== "given") this.title = { text: h.text, source: h.source }
        return
      case "turn_start":
        this.#turnStart(h.at ?? lineAt, h.by, h.itself === true)
        return
      case "person":
        this.#person(h)
        return
      case "task":
        this.task ??= h.text
        return
      case "command":
        this.#command(h)
        return
      case "command_output": {
        const last = this.#lastEntry()
        if (last && last.kind === "command" && !last.output && h.text.trim()) this.#update(last.id, (e) => ((e as EntryOf<"command">).output = outputTail(h.text.replace(/\s+$/, ""))))
        return
      }
      case "shell":
        this.#ensureTurn(h.at ?? lineAt, "person")
        this.#add((s) => ({ ...s, kind: "shell", line: whole(h.line), ...(h.at !== undefined ? { at: h.at } : {}) }) as EntryOf<"shell">)
        this.lastReadableAt = h.at ?? this.lastReadableAt
        return
      case "shell_output": {
        const last = this.#lastEntry()
        if (last && last.kind === "shell" && !last.output) this.#update(last.id, (e) => ((e as EntryOf<"shell">).output = outputTail(h.text.replace(/\s+$/, ""))))
        return
      }
      case "reply":
        this.#reply(h)
        return
      case "thinking": {
        this.#ensureTurn(h.at ?? lineAt, "agent")
        const last = this.#lastEntry()
        if (last && last.kind === "thinking" && this.#replyKey === undefined) {
          if (h.seconds !== undefined) this.#update(last.id, (e) => ((e as EntryOf<"thinking">).seconds = ((e as EntryOf<"thinking">).seconds ?? 0) + h.seconds!))
          return
        }
        this.#add((s) => ({ ...s, kind: "thinking", ...(h.seconds !== undefined ? { seconds: h.seconds } : {}), ...(h.at !== undefined ? { at: h.at } : {}) }) as EntryOf<"thinking">)
        return
      }
      case "call":
        this.#call(h.callId, h.tool, h.input, h.at ?? lineAt, h.by)
        return
      case "result":
        this.#result(h.callId, h.result, h.at ?? lineAt)
        return
      case "turn_end":
        this.#turnEnd(h, lineAt)
        return
      case "interrupted":
        this.#event("stopped", h.at)
        this.#closeTurn({ how: "stopped", at: h.at ?? lineAt })
        return
      case "api_error": {
        const at = h.at ?? lineAt
        if (h.what === "limit" || h.what === "account") {
          this.#event(h.what === "limit" ? "limit_reached" : "account_notice", at, h.text)
          this.wall = { says: h.text, code: h.code, at }
          this.#closeTurn({ how: "wall", at, failure: h.text })
        } else {
          this.#closeTurn({ how: "failed", at, failure: h.text })
        }
        return
      }
      case "notice": {
        const at = h.at ?? lineAt
        this.#event(h.what, at, h.says)
        if (h.what === "limit_reached") this.wall = { says: h.says, at }
        if (h.what === "limit_lifted") this.wall = undefined
        return
      }
      case "condensed":
        this.#event("condensed", h.at)
        return
      case "task_notice":
        this.#taskNotice(h, lineAt)
        return
      case "queue":
        this.#queue(h)
        return
      case "todo_set":
        this.#todos = h.items.map((t) => ({ ...t }))
        return
      case "usage": {
        // A reply's counts are repeated on each of its lines: the largest is its own.
        this.#usage.set(h.msgKey, Math.max(this.#usage.get(h.msgKey) ?? 0, h.output))
        if (h.main) this.#turnUsage.add(h.msgKey)
        return
      }
      case "context":
      case "totals":
      case "cost":
        return // for `use.ts`
      case "left_for":
        this.leftFor = { sessionId: h.sessionId, how: h.how }
        return
      case "copied_from":
        this.copiedFrom = h.sessionId
        this.#event("copied_from", h.at)
        return
      case "retract": {
        const lines = new Set(h.lines)
        for (const id of [...this.#ids]) {
          const ln = Number(id.slice(1, id.indexOf(".")))
          const e = this.#entries.get(id)!
          if (lines.has(ln) && (e.kind === "reply" || e.kind === "thinking")) this.#remove(id)
        }
        return
      }
      case "rewind":
        this.#rewind(h.toLine, lineAt)
        return
      case "helper_event":
        this.#helperEvent(h, lineAt)
        return
    }
  }

  #modelSeen(model: string, at: number | undefined): void {
    if (this.#lastModel !== undefined && this.#lastModel !== model) {
      this.#event("model_changed", at, model)
    }
    this.#lastModel = model
    this.model = model
  }

  // ---------------------------------------------------------------- turns

  #turnStart(at: number | undefined, by: "agent" | "person", itself: boolean): void {
    if (this.turn.kind === "open") this.#closeTurn({ how: "stopped", at, silent: true })
    this.turn = { kind: "open", startedAt: at, by }
    this.#turnUsage.clear()
    this.#turnReplies = []
    if (itself) this.#event("started_again", at)
  }

  /** The agent does something while no turn is open (a file without turn lines, a turn picked up after a wall). */
  #ensureTurn(at: number | undefined, by: "agent" | "person"): void {
    if (this.turn.kind === "open") return
    this.turn = { kind: "open", startedAt: at, by }
    this.#turnUsage.clear()
    this.#turnReplies = []
  }

  #closeTurn(o: { how: "done" | "failed" | "stopped" | "wall"; at?: number; failure?: string; silent?: boolean }): void {
    this.#stopWriting()
    // Steps still running when their turn ended didn't finish.
    for (const c of this.#calls.values()) {
      if (c.done) continue
      c.done = true
      for (const id of c.ids) {
        const e = this.#entries.get(id)
        if (e && e.kind === "tool" && e.state === "running") this.#update(id, (x) => ((x as EntryOf<"tool">).state = "stopped"))
        if (e && e.kind === "ask" && !e.settled && o.at !== undefined) {
          this.#update(id, (x) => ((x as EntryOf<"ask">).settled = { outcome: "gone", by: "nobody", at: o.at! }))
        }
      }
    }
    if (o.silent && this.turn.kind !== "open") return
    const startedAt = this.turn.kind === "none" ? undefined : this.turn.startedAt
    const newestReply = this.#turnReplies.length ? this.#entries.get(this.#turnReplies[this.#turnReplies.length - 1]!) : undefined
    const question = o.how === "done" && newestReply && newestReply.kind === "reply" ? endingQuestion(newestReply.markdown) : undefined
    this.turn = {
      kind: "closed",
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(o.at !== undefined ? { endedAt: o.at } : {}),
      how: o.how,
      ...(o.failure !== undefined ? { failure: o.failure } : {}),
      ...(question !== undefined ? { question } : {}),
    }
  }

  #turnEnd(h: Extract<Happening, { k: "turn_end" }>, lineAt: number | undefined): void {
    const at = h.at ?? lineAt
    if (h.how === "wall" && h.wall) {
      this.wall = { says: h.wall.says, code: h.wall.code, at }
      this.#event("limit_reached", at, h.wall.says)
    }
    this.#add((s) => ({ ...s, kind: "turn_end", ...(h.seconds !== undefined ? { seconds: h.seconds } : {}), ...(at !== undefined ? { at } : {}) }) as EntryOf<"turn_end">)
    this.#closeTurn({ how: h.how, at, failure: h.failure })
  }

  // ---------------------------------------------------------------- the person, commands, replies

  #person(h: Extract<Happening, { k: "person" }>): void {
    if (this.turn.kind !== "open") this.#ensureTurn(h.at, "person")
    const facts = this.opts.personFacts?.(h.text, h.at)
    // A queued message taken up is no longer waiting.
    this.#takeUp(h.text, h.queueKey)
    if (isGoingOn(h.text)) {
      this.#event("started_again", h.at, startedAgainSays(h.text, this.#limited))
      this.lastReadableAt = h.at ?? this.lastReadableAt
      return
    }
    const from = facts?.from ?? (h.scheduled ? "scheduled" : "terminal")
    const named = h.attachments.map((a) => ({ kind: "server_file" as const, path: a.path, name: a.name.slice(0, MENTION_NAME) }))
    const sent = facts?.attachments?.filter((a) => named.some((n) => (a.kind === "upload" ? n.path.split("/").includes(a.uploadId) : n.path === a.path)))
    const words = sent?.length && facts?.length !== undefined ? beginning(h.text, facts.length) : h.text
    this.#add(
      (s) =>
        ({
          ...s,
          kind: "person",
          text: whole(words),
          attachments: sent?.length ? sent : named,
          from,
          ...(facts?.messageId ? { messageId: facts.messageId } : {}),
          ...(facts?.dictated ? { dictated: true } : {}),
          ...(h.at !== undefined ? { at: h.at } : {}),
        }) as EntryOf<"person">,
    )
    if (this.firstMessage === undefined && words.trim()) this.firstMessage = words
    this.lastReadableAt = h.at ?? this.lastReadableAt
  }

  #command(h: Extract<Happening, { k: "command" }>): void {
    if (h.startsTurn) this.#ensureTurn(h.at, "person")
    this.#add((s) => ({ ...s, kind: "command", name: whole(h.name), ...(h.args !== undefined ? { args: whole(h.args) } : {}), ...(h.at !== undefined ? { at: h.at } : {}) }) as EntryOf<"command">)
    if (this.openedWith === undefined) this.openedWith = h.args ? `${h.name} ${h.args}` : h.name
  }

  #reply(h: Extract<Happening, { k: "reply" }>): void {
    this.#ensureTurn(h.at, "agent")
    this.wall = undefined
    this.#limited = false
    const last = this.#lastEntry()
    if (last && last.kind === "reply" && this.#replyKey === h.msgKey) {
      // The next part of the same reply.
      const join = last.markdown.length && h.text.length ? "\n\n" : ""
      const add = join + whole(h.text)
      this.#replyRaw += join + h.text
      const from = last.markdown.length
      last.markdown += add
      const writing = !h.finished && this.turn.kind === "open"
      if (last.writing !== writing) {
        last.writing = writing
        this.#op({ op: "upsert", id: last.id })
      } else this.#op({ op: "append", id: last.id, from, text: add })
      this.#writing = writing ? last.id : undefined
    } else {
      const writing = !h.finished && this.turn.kind === "open"
      const e = this.#add((s) => ({ ...s, kind: "reply", markdown: whole(h.text), writing, ...(h.at !== undefined ? { at: h.at } : {}) }) as EntryOf<"reply">)
      this.#replyKey = h.msgKey
      this.#replyRaw = h.text
      if (writing) this.#writing = e.id
      this.#turnReplies.push(e.id)
    }
    this.lastWords = { text: this.#replyRaw, at: h.at ?? this.lastWords?.at }
    this.lastReadableAt = h.at ?? this.lastReadableAt
  }

  // ---------------------------------------------------------------- calls and results

  #call(callId: string, tool: string, input: CallInput, at: number | undefined, by: string | null | undefined): void {
    this.#ensureTurn(at, "agent")
    const call: CallSoFar = { callId, tool, input, at, ids: [], done: false, ...(by !== undefined ? { by } : {}) }
    const atField = at !== undefined ? { at } : {}
    if (input.question) {
      const short = input.question.count > 1 ? `${input.question.first} (+${input.question.count - 1} more)` : input.question.first
      const e = this.#add((s) => ({ ...s, kind: "ask", askId: `call-${callId}`, askKind: "question", short: shortOf(short, SHORT.ask), stillOpen: false, ...atField }) as EntryOf<"ask">)
      call.ids.push(e.id)
    } else if (input.plan !== undefined) {
      const first = firstLine(input.plan.replace(/^#+\s*/gm, "")) || "A plan"
      const e = this.#add((s) => ({ ...s, kind: "ask", askId: `call-${callId}`, askKind: "plan", short: shortOf(first, SHORT.ask), stillOpen: false, ...atField }) as EntryOf<"ask">)
      call.ids.push(e.id)
    } else if (input.chart) {
      const fallback = input.chart.title ? shortOf(`Chart: ${input.chart.title}`, SHORT.summary).text : "A chart"
      const e = this.#add((s) => ({ ...s, kind: "chart", spec: input.chart!.spec ?? null, fallback, ...atField }) as EntryOf<"chart">)
      call.ids.push(e.id)
    } else {
      const files = input.changes && input.changes.length > 1 ? input.changes : [input.changes?.[0]]
      for (const [i, change] of files.entries()) {
        const named = input.paths?.[i] ?? input.path
        const file = named !== undefined && this.opts.keepEntries && (input.work === "read" || input.work === "edit" || input.work === "write") ? pathToName(named) : undefined
        const summary = change && files.length > 1 ? `Edited ${change.path}` : input.summary
        const e = this.#add(
          (s) =>
            ({
              ...s,
              ...atField,
              kind: "tool",
              ...(change ? { change } : {}),
              ...(file !== undefined ? { path: file } : {}),
              state: "running",
              summary: shortOf(summary, SHORT.summary),
              tool,
              work: input.work,
            }) as EntryOf<"tool">,
        )
        call.ids.push(e.id)
      }
      if (input.helper || input.workflow) call.slot = this.#newId()
    }
    this.#calls.set(callId, call)
    if (input.todoUpdate) {
      const u = input.todoUpdate
      const t = this.#todos.find((x) => x.id === u.id)
      if (t) {
        if (u.status === "deleted") this.#todos = this.#todos.filter((x) => x !== t)
        else {
          if (u.status) t.status = u.status
          if (u.subject) t.subject = u.subject
        }
      }
    }
    if (input.todoSet) this.#todos = input.todoSet.map((t) => ({ ...t }))
  }

  #result(callId: string, r: CallResult, at: number | undefined): void {
    const call = this.#calls.get(callId)
    if (!call) return
    call.done = true
    if (r.outcome === "skipped") {
      for (const id of call.ids) this.#remove(id)
      this.#calls.delete(callId)
      return
    }
    const input = call.input
    for (let i = 0; i < call.ids.length; i++) {
      const id = call.ids[i]!
      const e = this.#entries.get(id)
      if (!e) continue
      if (e.kind === "ask") {
        const outcome: AskSettlement["outcome"] =
          e.askKind === "plan"
            ? r.outcome === "ok" ? "plan_approved" : r.outcome === "refused" || r.outcome === "failed" ? "kept_planning" : "gone"
            : r.outcome === "ok" ? (r.answered === false ? "declined" : "answered") : r.outcome === "refused" || r.outcome === "failed" ? "declined" : "gone"
        const who = this.opts.settledBy?.(e.askId)
        const settled: AskSettlement = { outcome, by: who?.by ?? (outcome === "gone" ? "nobody" : "computer"), ...(who?.deviceName ? { deviceName: who.deviceName } : {}), at: at ?? call.at ?? 0 }
        this.#update(id, (x) => ((x as EntryOf<"ask">).settled = settled))
        continue
      }
      if (e.kind !== "tool") continue
      this.#update(id, (x) => {
        const t = x as EntryOf<"tool">
        t.state = stateOf(r)
        if (r.seconds !== undefined) t.seconds = Math.max(0, Math.round(r.seconds))
        else if (at !== undefined && call.at !== undefined && at >= call.at) t.seconds = Math.round((at - call.at) / 1000)
        if (r.failure !== undefined && t.state === "failed") t.failure = shortOf(r.failure, SHORT.failure)
        if (r.outcome === "refused" && r.failure === undefined) t.failure = shortOf("Refused", SHORT.failure)
        if (r.output !== undefined && input.work === "run" && !r.background && r.output.length) t.output = outputTail(r.output.replace(/\s+$/, ""))
        if (r.exitCode !== undefined && input.work === "run") t.exitCode = r.exitCode
        if (r.read && (r.read.lines !== undefined || r.read.bytes !== undefined)) t.read = { ...(r.read.lines !== undefined ? { lines: r.read.lines } : {}), ...(r.read.bytes !== undefined ? { bytes: r.read.bytes } : {}) }
        const change = r.changes?.find((c) => c.path === t.change?.path) ?? (call.ids.length === 1 ? r.changes?.[0] : undefined)
        if (change) t.change = change
        if (r.helper) t.helperId = r.helper.agentId
      })
    }
    if (r.background) this.#background.set(r.background, { id: r.background, command: input.command ?? input.summary, startedAt: call.at })
    if (r.stoppedTask ?? input.stopsTask) {
      const id = r.stoppedTask ?? input.stopsTask!
      if (r.outcome === "ok") this.#taskEnded(id, "stopped", at, undefined)
    }
    if (r.helper) this.#helperFromCall(call, r, at)
    if (r.wokenHelper !== undefined) this.#helperGoesOn(r.wokenHelper, false)
    if (r.workflow) this.#workflowFromCall(call, r.workflow)
    if (r.todoAdded) this.#todos.push({ ...r.todoAdded })
  }

  // ---------------------------------------------------------------- helpers, workflows, background work

  #helperEntry(h: HelperSoFar): void {
    const { turned } = h
    const state = turned ? stateOfTurned(turned.outcome) : h.silent && h.state === "running" ? "ended_unknown" : h.state
    const endedAt = state === "running" ? undefined : (turned?.endedAt ?? h.endedAt)
    const report = turned ? turned.record : h.report
    const make = (s: { id: string; order: number }) =>
      ({
        ...s,
        kind: "helper",
        helperId: h.helperId,
        purpose: shortOf(h.purpose, SHORT.purpose),
        state,
        ...(h.startedAt !== undefined ? { startedAt: h.startedAt } : {}),
        ...(endedAt !== undefined ? { endedAt } : {}),
        ...(report !== undefined ? { report: shortOf(report, SHORT.report) } : {}),
        ...(h.type !== undefined ? { helperType: shortOf(h.type, SHORT.helperType).text } : {}),
        ...(state !== "running" && h.tokens !== undefined ? { tokens: h.tokens } : {}),
        ...(state !== "running" && h.toolUses !== undefined ? { toolUses: h.toolUses } : {}),
        ...(turned
          ? { turnedInto: { ...(turned.sessionId !== undefined ? { sessionId: turned.sessionId } : {}), ...(turned.outcome !== undefined ? { outcome: turned.outcome } : {}) } }
          : {}),
      }) as EntryOf<"helper">
    this.#place(h, make)
  }

  #helperFromCall(call: CallSoFar, r: CallResult, at: number | undefined): void {
    const hr = r.helper!
    let h = this.#helpers.get(hr.agentId)
    if (!h) {
      h = { helperId: hr.agentId, purpose: call.input.helper?.description ?? call.input.summary, startedAt: call.at, state: "running", callId: call.callId, slot: call.slot, by: call.by, ...(call.input.helper?.type ? { type: call.input.helper.type } : {}) }
      this.#helpers.set(hr.agentId, h)
      this.#helperOrder.push(hr.agentId)
    }
    call.helperId = hr.agentId
    if (!hr.async) {
      h.state = hr.failed ? "failed" : r.outcome === "stopped" ? "stopped" : r.outcome === "ok" ? "succeeded" : "failed"
      h.endedAt = at
      if (hr.report) h.report = hr.report
      if (hr.tokens !== undefined) h.tokens = hr.tokens
      if (hr.toolUses !== undefined) h.toolUses = hr.toolUses
    }
    this.#helperEntry(h)
  }

  /** A helper runs, whatever was told of its end before: it was written to, or it waits for work of its own. */
  #helperGoesOn(helperId: string, waits: boolean): void {
    const h = this.#helpers.get(helperId)
    if (!h) return
    h.waits = waits
    if (h.state === "running") return
    h.state = "running"
    h.endedAt = undefined
    this.#helperEntry(h)
  }

  #workflowFromCall(call: CallSoFar, w: NonNullable<CallResult["workflow"]>): void {
    let wf = this.#workflows.get(w.runId)
    if (!wf) {
      wf = { runId: w.runId, name: w.name ?? call.input.workflow?.name ?? NAMELESS_WORKFLOW, taskId: w.taskId, stage: "running", done: 0, started: 0, failed: 0, slot: call.slot }
      this.#workflows.set(w.runId, wf)
    } else if (wf.ended && w.taskId !== undefined && w.taskId !== wf.taskId) {
      // Launched once more under the same name, as this very line says; how it stands its journal tells, read anew.
      wf.ended = false
      wf.taskId = w.taskId
      wf.stage = "running"
      wf.done = wf.started = wf.failed = 0
    }
    this.#workflowEntry(wf)
  }

  /** Its name and stage are the agent's words, in a place that has only a text: guarded and cut as a `ShortText` is. */
  #workflowNow(wf: RunSoFar): Omit<Said["workflows"][number], "runId"> {
    const running = wf.ended ? 0 : Math.max(0, wf.started - wf.done - wf.failed)
    return { name: shortOf(wf.name, WORKFLOW_NAME).text, stage: shortOf(wf.stage, WORKFLOW_STAGE).text, running, done: wf.done, failed: wf.failed }
  }

  #workflowEntry(wf: RunSoFar): void {
    this.#place(wf, (s) => ({ ...s, kind: "workflow", runId: wf.runId, ...this.#workflowNow(wf) }) as EntryOf<"workflow">)
  }

  /** A workflow's progress, from its own journal (the Conversations layer reads it). */
  workflowStands(runId: string, p: { name?: string; stage?: string; done?: number; started?: number; failed?: number }): void {
    const wf = this.#workflows.get(runId)
    if (!wf || wf.ended) return
    const before = JSON.stringify(wf)
    if (p.name) wf.name = p.name
    if (p.stage) wf.stage = p.stage
    if (p.done !== undefined) wf.done = p.done
    if (p.started !== undefined) wf.started = p.started
    if (p.failed !== undefined) wf.failed = p.failed
    if (JSON.stringify(wf) !== before && wf.entryId) this.#workflowEntry(wf)
  }

  #taskEnded(taskId: string, how: "succeeded" | "failed" | "stopped" | "ended_unknown", at: number | undefined, n: Extract<Happening, { k: "task_notice" }> | undefined): void {
    const bg = this.#background.get(taskId)
    if (bg && !bg.ended) {
      const exitCode = exitCodeIn(n?.summary)
      bg.ended = exitCode !== undefined ? { exitCode } : {}
    }
    const h = this.#helpers.get(taskId) ?? [...this.#helpers.values()].find((x) => x.taskId === taskId || (n?.toolUseId && x.callId === n.toolUseId))
    if (h && h.state === "running") {
      h.state = how
      h.endedAt = at
      h.waits = false
      if (n?.result) h.report = n.result.trim()
      if (n?.tokens !== undefined) h.tokens = n.tokens
      if (n?.toolUses !== undefined) h.toolUses = n.toolUses
      this.#helperEntry(h)
    }
    const wf = [...this.#workflows.values()].find((w) => w.taskId === taskId)
    if (wf) {
      wf.ended = true
      wf.stage = how === "succeeded" ? "completed" : how === "ended_unknown" ? "unknown" : how
      if (n?.counts) {
        if (n.counts.started !== undefined) wf.started = n.counts.started
        if (n.counts.done !== undefined) wf.done = n.counts.done
        if (n.counts.failed !== undefined) wf.failed = n.counts.failed
      }
      this.#workflowEntry(wf)
    }
  }

  #taskNotice(n: Extract<Happening, { k: "task_notice" }>, lineAt: number | undefined): void {
    const at = n.at ?? lineAt
    const waits = waitsForOwnWork(n.summary)
    const stands = taskStands(n.status)
    const how = n.unsure ? "ended_unknown" : stands === "done" ? "succeeded" : stands === "failed" || stands === "stopped" ? stands : undefined
    if (!how && !waits) return
    // A helper known only from its call (the notice carries the call's id).
    if (n.toolUseId && !this.#helpers.has(n.taskId)) {
      const call = this.#calls.get(n.toolUseId)
      if (call && call.input.helper) {
        const h: HelperSoFar = { helperId: n.taskId, purpose: call.input.helper.description, startedAt: call.at, state: "running", callId: call.callId, slot: call.slot, by: call.by, ...(call.input.helper.type ? { type: call.input.helper.type } : {}) }
        this.#helpers.set(n.taskId, h)
        this.#helperOrder.push(n.taskId)
        for (const id of call.ids) this.#update(id, (x) => ((x as EntryOf<"tool">).helperId = n.taskId))
      }
    }
    // The agent says that a helper waits for its own work: it hasn't ended.
    if (waits) this.#helperGoesOn(n.taskId, true)
    else if (how) this.#taskEnded(n.taskId, how, at, n)
  }

  #helperEvent(ev: Extract<Happening, { k: "helper_event" }>, lineAt: number | undefined): void {
    const at = ev.at ?? lineAt
    let h = this.#helpers.get(ev.helperId)
    if (!h) {
      if (ev.what !== "started") return
      h = { helperId: ev.helperId, purpose: ev.purpose ?? NAMELESS_HELPER, startedAt: at, state: "running", path: ev.path }
      this.#helpers.set(ev.helperId, h)
      this.#helperOrder.push(ev.helperId)
      this.#helperEntry(h)
      return
    }
    if (ev.what === "succeeded" || ev.what === "failed" || ev.what === "stopped") this.#taskEnded(ev.helperId, ev.what, at, undefined)
  }

  /** What is known of a helper from elsewhere: whether it became an isolated session, and whether it is given up as silent. */
  helperKnown(helperId: string, known: { turned: TurnedCall | undefined; silent: boolean }): void {
    const h = this.#helpers.get(helperId)
    if (!h || (JSON.stringify(h.turned) === JSON.stringify(known.turned) && (h.silent ?? false) === known.silent)) return
    h.turned = known.turned
    h.silent = known.silent
    if (h.entryId !== undefined) this.#helperEntry(h)
  }
  /** The helpers this file tells of, each with the agent's id of the call that started it. */
  helpersHere(): { helperId: string; callId?: string; running: boolean; startedAt?: number }[] {
    return this.#helperOrder.map((helperId) => {
      const h = this.#helpers.get(helperId)!
      return { helperId, running: h.state === "running", ...(h.callId !== undefined ? { callId: h.callId } : {}), ...(h.startedAt !== undefined ? { startedAt: h.startedAt } : {}) }
    })
  }

  helperIds(): string[] {
    return [...this.#helperOrder]
  }
  // What `helper-tree.ts` asks, to tell of the helpers this file doesn't.

  /** Who this file says was started, how they stand, and the calls for one not answered yet. */
  helperMark(): string {
    let m = this.#helperOrder.map((id) => `${id} ${this.#helpers.get(id)!.state}`).join()
    for (const c of this.#calls.values()) if (!c.done && c.input.helper) m += `+${c.callId}`
    return m
  }
  helperAtWork(): boolean {
    for (const h of this.#helpers.values()) if (h.state === "running") return true
    for (const c of this.#calls.values()) if (!c.done && c.input.helper) return true
    return false
  }
  /** This conversation itself made the call that started a helper. */
  startedHelper(callId: string): boolean {
    const c = this.#calls.get(callId)
    return c?.input.helper !== undefined && c.by === undefined
  }
  openCall(callId: string): { at?: number } | undefined {
    const c = this.#calls.get(callId)
    return c && !c.done ? { at: c.at } : undefined
  }
  helperSaid(helperId: string): Omit<SaidHelper, "parent"> | undefined {
    const h = this.#helpers.get(helperId)
    return h ? this.#saidHelper(h) : undefined
  }

  /** Workflows whose end the file hasn't told yet. */
  runningWorkflows(): string[] {
    return [...this.#workflows.values()].filter((w) => !w.ended).map((w) => w.runId)
  }

  // ---------------------------------------------------------------- queue, going back

  #queue(q: Extract<Happening, { k: "queue" }>): void {
    switch (q.op) {
      case "enqueue":
        this.#queued.push({ text: q.text, at: q.at, own: q.text !== undefined && !q.notPerson && q.text.trim() !== "" })
        return
      case "dequeue":
        this.#queued.shift()
        return
      case "remove": {
        // Its message was here first, and took it out by its words.
        if (q.key !== undefined && this.#takenUp.has(q.key)) return
        const gone = this.#takeOut(this.#leaves(q))
        if (q.why === "absorbed_mid_turn" && q.key !== undefined) this.#takenUp.set(q.key, gone)
        const says = q.why === undefined ? undefined : NEVER_READ[q.why]
        if (gone?.own && says) this.#event("message_returned", q.at, says(gone.text!))
        return
      }
      case "popAll":
        if (this.#queued.some((x) => x.own)) this.#event("message_returned", q.at)
        this.#queued = []
        return
    }
  }

  /** Which one a `remove` means. It has no words and names none, so its reason has to tell: a notice, a message, or a command, which waits for the turn's end (§6.1, §6.2). */
  #leaves(q: { text?: string; why?: string }): number {
    if (q.text !== undefined) return this.#queued.findIndex((x) => x.text === q.text)
    if (q.why === "delivered_to_agent") return this.#queued.findIndex((x) => !x.own)
    if (q.why === "absorbed_mid_turn") return this.#queued.findIndex((x) => !x.text?.trimStart().startsWith("/"))
    if (q.why === "cleared_on_cancel" || q.why === "dropped_by_hook") return this.#queued.findIndex((x) => x.own)
    return this.#queued.length ? 0 : -1
  }

  #takeOut(i: number): Waiting | undefined {
    return i < 0 ? undefined : this.#queued.splice(i, 1)[0]
  }

  /** A message is there, so it waits no longer. Where its `remove` came first and took another for it, that one goes back to its place. */
  #takeUp(text: string, key: string | undefined): void {
    const i = this.#queued.findIndex((q) => q.text === text)
    const guessed = key === undefined ? undefined : this.#takenUp.get(key)
    if (guessed?.text === text) return
    const gone = this.#takeOut(i)
    if (!gone) return
    if (guessed) this.#queued.unshift(guessed)
    if (key !== undefined) this.#takenUp.set(key, gone)
  }

  /** Somebody went back, and the file doesn't say so yet: all after `toLine` goes. */
  wentBack(toLine: number, at: number): void {
    this.#rewind(toLine, at, this.#line + 1)
  }

  #rewind(toLine: number, at: number | undefined, before = this.#line): void {
    const after = this.#ids.filter((id) => this.#entries.get(id)!.order >= (toLine + 1) * ORDER_PER_LINE && this.#entries.get(id)!.order < before * ORDER_PER_LINE)
    if (!after.length) return
    for (const id of after) this.#remove(id)
    for (const [k, c] of this.#calls) if (c.ids.length && c.ids.every((id) => !this.#entries.has(id))) this.#calls.delete(k)
    this.#writing = undefined
    this.#replyKey = undefined
    this.#last = this.#ids[this.#ids.length - 1]
    this.turn = { kind: "none" }
    this.#event("went_back_here", at)
    // What `lastWords` says must come from what is still there.
    const newestReply = [...this.#ids].reverse().map((id) => this.#entries.get(id)!).find((e) => e.kind === "reply") as EntryOf<"reply"> | undefined
    this.lastWords = newestReply ? { text: newestReply.markdown, at: newestReply.at } : undefined
  }

  // ---------------------------------------------------------------- said

  said(at: ConversationAt): Said {
    const open: Said["open"] = []
    for (const c of this.#calls.values()) {
      if (c.done) continue
      open.push({ callId: c.callId, tool: c.tool, summary: c.input.summary, ...(c.at !== undefined ? { startedAt: c.at } : {}), ...(c.helperId ? { helperId: c.helperId } : {}) })
    }
    const helpers: SaidHelper[] = this.#helperOrder.map((id) => {
      const h = this.#helpers.get(id)!
      const parent = this.#parentOf(h, at.sessionId)
      return { ...this.#saidHelper(h), ...(parent ? { parent } : {}) }
    })
    let tokensWritten: number | undefined
    if (this.#turnUsage.size) {
      tokensWritten = 0
      for (const k of this.#turnUsage) tokensWritten += this.#usage.get(k) ?? 0
    }
    const s: Said = {
      at,
      turn: this.turn,
      open,
      helpers,
      workflows: [...this.#workflows.values()].map((w) => ({ runId: w.runId, ...this.#workflowNow(w) })),
      backgroundCommands: [...this.#background.values()].map((b) => ({ id: b.id, command: b.command, ...(b.startedAt !== undefined ? { startedAt: b.startedAt } : {}), ...(b.ended ? { ended: b.ended } : {}) })),
      queued: this.#queued.flatMap((q) => (q.own ? [{ text: q.text!, ...(q.at !== undefined ? { at: q.at } : {}) }] : [])),
    }
    if (this.folder !== undefined) s.folder = this.folder
    if (this.title) s.title = { ...this.title }
    if (this.firstMessage !== undefined) s.firstMessage = this.firstMessage
    if (this.openedWith !== undefined && this.firstMessage === undefined) s.openedWith = this.openedWith
    if (this.lastWords) s.lastWords = { ...this.lastWords }
    if (this.lastReadableAt !== undefined) s.lastReadableAt = this.lastReadableAt
    if (this.stirredAt !== undefined) s.stirredAt = this.stirredAt
    if (this.model !== undefined) s.model = this.model
    if (this.modelHeardAt !== undefined) s.modelHeardAt = this.modelHeardAt
    if (this.modelChosen) s.modelChosen = { ...this.modelChosen }
    if (this.effort !== undefined) s.effort = this.effort
    if (this.mode !== undefined) s.mode = this.mode
    if (this.agentVersion !== undefined) s.agentVersion = this.agentVersion
    const todo = this.todo()
    if (todo) s.todo = todo
    if (tokensWritten !== undefined) s.tokensWritten = tokensWritten
    if (this.wall) s.wall = { ...this.wall }
    if (this.leftFor) s.leftFor = { ...this.leftFor }
    if (this.copiedFrom) s.copiedFrom = this.copiedFrom
    return s
  }

  #saidHelper(h: HelperSoFar): Omit<SaidHelper, "parent"> {
    return {
      helperId: h.helperId,
      purpose: h.purpose,
      ...(h.callId !== undefined ? { callId: h.callId } : {}),
      ...(h.startedAt !== undefined ? { startedAt: h.startedAt } : {}),
      ...(h.endedAt !== undefined ? { endedAt: h.endedAt } : {}),
      state: h.state,
      ...(h.waits && h.state === "running" ? { waits: true as const } : {}),
      ...(h.tokens !== undefined ? { tokens: h.tokens } : {}),
    }
  }

  /** Who started it, as far as this one file says. Undefined: a helper did, and which one isn't said. */
  #parentOf(h: HelperSoFar, self: string): string | undefined {
    if (h.by !== undefined) return h.by ?? undefined
    const mine = this.agentPath ?? "/root"
    if (!h.path?.startsWith(`${mine}/`)) return self
    const up = h.path.slice(0, h.path.lastIndexOf("/"))
    if (up === mine) return self
    // A name may be used again: the latest before it.
    const before = this.#helperOrder.slice(0, this.#helperOrder.indexOf(h.helperId))
    return before.reverse().find((id) => this.#helpers.get(id)!.path === up)
  }

  /** What was done or said last, in the line the chat shows, and when that began. */
  lastDone(): { says: ShortText; at?: number } | undefined {
    for (let i = this.#ids.length - 1; i >= 0; i--) {
      const e = this.#entries.get(this.#ids[i]!)
      const says = e?.kind === "tool" ? e.summary : e?.kind === "reply" && e.markdown.trim() ? shortOf(e.markdown.trim().split("\n")[0]!, SHORT.summary) : undefined
      if (says) return { says, ...(e!.at !== undefined ? { at: e!.at } : {}) }
    }
    return undefined
  }

  /** What it is at and what is still to come. One ticked off and opened again is simply still to come. */
  todo(): Said["todo"] {
    const left = this.#todos.filter((t) => t.status !== "completed")
    if (!left.length) return undefined
    const now = left.find((t) => t.status === "in_progress")
    const next = left.filter((t) => t !== now).map((t) => t.subject)
    return { ...(now ? { now: now.activeForm ?? now.subject } : {}), next: next.slice(0, TODO_NAMED), later: Math.max(0, next.length - TODO_NAMED) }
  }
}
