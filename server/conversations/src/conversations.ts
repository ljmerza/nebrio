/**
 * `Conversations` (`said.ts`), and the registry of followed chats.
 *
 * - `watch` keeps a light reader per file (no entries kept beyond what `Said` needs), shared by every watcher of that
 *   file, kept up as the file grows (never read again from the start unless the file was rewritten). It tells at once,
 *   then after each change, at most four times a second.
 * - `look` reads once, to the end, and keeps nothing.
 * - `Chats` holds the followed conversations (a session's own, or a helper's while someone has it open). A chat nobody
 *   follows any more lingers a minute, so a quick return costs nothing, and is then let go.
 * - While a Claude Code workflow runs in a watched or followed conversation, its journal is read for its progress.
 */
import type { ChatCursor, ChatEntry, ConversationRef } from "../../codec/src/index.ts"
import type { Conversations, ConversationAt, Said, SaidHelper } from "./said.ts"
import { ChatView, type Follower, type FollowAnswer } from "./chat.ts"
import { tasksUnknown, type TasksSaid } from "./background-tasks.ts"
import type { Clock, Timer, TurnedCalls } from "./ports.ts"
import type { DeriveOptions, Deriver } from "./derive.ts"
import { journalLine, type JournalLine } from "./journal.ts"
import { findHelper, journalOf, type Homes } from "./locate.ts"
import { ConversationReader, parseLine } from "./reader.ts"
import { FileTail } from "./tail.ts"
import { HelperTree } from "./helper-tree.ts"
import { SilentHelpers } from "./silent-helpers.ts"
import { SessionWork, type WorkNews } from "./session-work.ts"
import { CHAT_AWAITED_MS, CHAT_LINGER_MS, CHAT_PAGE, TAIL_DEFAULTS, WATCH_JOIN_MS } from "./limits.ts"
import type { Located } from "./finding.ts"
import { fileFacts } from "./inside.ts"
import { toolCallsUnknown, type ToolCallsSaid } from "./tool-calls.ts"
import type { SessionTimes } from "./work.ts"
import type { WentBack } from "./went-back.ts"

function emptySaid(at: ConversationAt): Said {
  return { at, turn: { kind: "none" }, open: [], helpers: [], workflows: [], backgroundCommands: [], queued: [] }
}

/** Follows a workflow's journal into the deriver while the run goes on; of a run that is over, its notice has the numbers (`counts`). */
class Journals {
  #tails = new Map<string, FileTail>()
  readonly at: ConversationAt
  readonly deriver: () => Deriver
  readonly changed: () => void
  constructor(at: ConversationAt, deriver: () => Deriver, changed: () => void) {
    this.at = at
    this.deriver = deriver
    this.changed = changed
  }

  update(): void {
    const running = new Set(this.deriver().runningWorkflows())
    for (const runId of running) {
      if (this.#tails.has(runId)) continue
      const file = journalOf(this.at, runId)
      if (!file) continue
      const helpers = new Map<string, JournalLine["how"]>()
      let stage: string | undefined
      const tail = new FileTail(file, {
        pollMs: TAIL_DEFAULTS.pollMs,
        // Written anew: what it said before is no longer said.
        reset: () => {
          helpers.clear()
          stage = undefined
        },
        lines: (batch) => {
          for (const l of batch) {
            const said = journalLine(parseLine(l.text))
            if (!said) continue
            helpers.set(said.helperId, said.how)
            if (said.how === "begun") stage = said.phase ?? stage
          }
          const all = [...helpers.values()]
          this.deriver().workflowStands(runId, {
            ...(stage ? { stage } : {}),
            started: all.length,
            done: all.filter((how) => how === "succeeded").length,
            failed: all.filter((how) => how === "failed").length,
          })
          this.changed()
        },
      })
      this.#tails.set(runId, tail)
      void tail.start()
    }
    for (const [runId, tail] of this.#tails) {
      if (!running.has(runId)) {
        tail.stop()
        this.#tails.delete(runId)
      }
    }
  }

  stop(): void {
    for (const t of this.#tails.values()) t.stop()
    this.#tails.clear()
  }
}

interface Watched {
  reader: ConversationReader
  /** Resolves when the file has been read to its end once. */
  first: Promise<void>
  /** Those told of the session's times, and what they were told last. */
  times: Set<(times: SessionTimes) => void>
  lastTimes: string
  /** There while somebody takes the session's work. */
  work: SessionWork | null
  /** There while somebody is told what the session says: its helpers with who started them. */
  tree: HelperTree | null
  /** There with `tree`: whose helpers are silent. */
  silent: SilentHelpers | null
  told: Set<(said: Said) => void>
  last: string
  cancel: (() => void) | null
  lastTold: number
  ready: boolean
  journals: Journals
}

export interface ConversationsOptions {
  clock: Clock
  timer: Timer
  personFacts?: DeriveOptions["personFacts"]
  /** Where somebody went back through this server. */
  wentBack?: WentBack
  settledBy?: DeriveOptions["settledBy"]
  /** Whether the agent's program of a session runs. Undefined: not known, and then no helper of it is given up as silent. */
  agentRuns?: (sessionId: string) => boolean | undefined
  /** Where Codex's helpers' threads are looked for; absent: in the home the session's own file is in. */
  homes?: Homes
  /**
   * When Claude Code moves an MCP server's call to the background, where whoever starts it told it another time than its own
   * two minutes (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`): its sentence is believed only from about then on.
   */
  toolCallsMoveAfterMs?: number
}

export class ConversationFiles implements Conversations {
  readonly #o: ConversationsOptions
  #watched = new Map<string, Watched>()

  constructor(o: ConversationsOptions) {
    this.#o = o
  }

  /** The one reading of a file, shared by everybody who takes anything of it. */
  #hold(at: ConversationAt): Watched {
    const key = `${at.agent}:${at.path}`
    const had = this.#watched.get(key)
    if (had) return had
    const w: Watched = {
      told: new Set(),
      times: new Set(),
      lastTimes: "",
      work: null,
      tree: null,
      silent: null,
      last: "",
      cancel: null,
      lastTold: -Infinity,
      ready: false,
      first: undefined as unknown as Promise<void>,
      reader: new ConversationReader(at, {
        keepEntries: false,
        work: true,
        toolCallsMoveAfterMs: this.#o.toolCallsMoveAfterMs,
        personFacts: this.#o.personFacts,
        wentBack: this.#o.wentBack,
        settledBy: this.#o.settledBy,
        caughtUp: () => this.#changed(w),
        reset: () => this.#changed(w),
      }),
      journals: undefined as unknown as Journals,
    }
    w.journals = new Journals(at, () => w.reader.deriver, () => this.#changed(w))
    this.#watched.set(key, w)
    w.first = w.reader.start().then(async () => {
      while (w.tree && !w.tree.started) await w.tree.start()
      w.ready = true
      this.#tell(w, true)
    })
    return w
  }

  #saidOf(w: Watched): Said {
    if (!w.reader.exists) return emptySaid(w.reader.at)
    const said = w.reader.said()
    if (!w.tree) return said
    const helpers = w.tree.helpers(said.helpers).map((h): SaidHelper => {
      const signOfLifeAt = h.state === "running" ? w.silent?.heardAt(h.helperId) : undefined
      return signOfLifeAt === undefined ? h : { ...h, state: "ended_unknown", signOfLifeAt }
    })
    return { ...said, helpers }
  }

  #dropHold(at: ConversationAt, w: Watched): void {
    if (!w.told.size) {
      w.tree?.stop()
      w.tree = null
      w.silent?.stop()
      w.silent = null
    }
    if (w.told.size || w.times.size || w.work) return
    w.cancel?.()
    w.cancel = null
    w.reader.stop()
    w.journals.stop()
    const key = `${at.agent}:${at.path}`
    if (this.#watched.get(key) === w) this.#watched.delete(key)
  }

  watch(at: ConversationAt, told: (said: Said) => void): () => void {
    const w = this.#hold(at)
    w.tree ??= new HelperTree({ at, main: () => w.reader.deriver, timer: this.#o.timer, homes: this.#o.homes, changed: () => this.#changed(w) })
    const { agentRuns } = this.#o
    if (agentRuns) {
      w.silent ??= new SilentHelpers({
        at, agentRuns: () => agentRuns(at.sessionId), clock: this.#o.clock, timer: this.#o.timer, homes: this.#o.homes, changed: () => this.#changed(w),
        running: () => (w.tree?.helpers(w.reader.said().helpers) ?? []).filter((h) => h.state === "running"),
      })
    }
    if (w.ready) {
      if (!w.tree.started) void w.tree.start().then(() => this.#changed(w))
      // Told at once with what is known.
      const said = this.#saidOf(w)
      queueMicrotask(() => told(said))
    }
    w.told.add(told)
    return () => {
      w.told.delete(told)
      this.#dropHold(at, w)
    }
  }

  #changed(w: Watched): void {
    if (!w.ready) return
    w.tree?.update()
    w.work?.changed()
    if (w.cancel || !(w.told.size || w.times.size)) return
    const wait = Math.max(0, w.lastTold + WATCH_JOIN_MS - this.#o.clock.now())
    w.cancel = this.#o.timer.after(wait, () => {
      w.cancel = null
      this.#tell(w, false)
    })
  }

  #timesOf(w: Watched): SessionTimes {
    return w.reader.exists ? w.reader.work!.times() : { exact: true }
  }

  #tell(w: Watched, always: boolean): void {
    if (w.times.size) {
      const times = JSON.stringify(this.#timesOf(w))
      if (always || times !== w.lastTimes) {
        w.lastTimes = times
        w.lastTold = this.#o.clock.now()
        for (const f of [...w.times]) this.#safely(() => f(JSON.parse(times) as SessionTimes))
      }
    }
    if (!w.told.size) return
    w.journals.update()
    w.silent?.update()
    const said = this.#saidOf(w)
    const text = JSON.stringify(said)
    if (!always && text === w.last) return
    w.last = text
    w.lastTold = this.#o.clock.now()
    for (const f of [...w.told]) this.#safely(() => f(said))
  }

  /** A watcher's own trouble isn't the reader's. */
  #safely(f: () => void): void {
    try {
      f()
    } catch {
      // Theirs to deal with; nothing read is reported anywhere.
    }
  }

  async look(at: ConversationAt): Promise<Said | null> {
    const r = new ConversationReader(at, { keepEntries: false, personFacts: this.#o.personFacts, wentBack: this.#o.wentBack, settledBy: this.#o.settledBy, tail: { pollMs: 0 } })
    await r.readOnce()
    if (!r.exists) return null
    const tree = new HelperTree({ at, main: () => r.deriver, timer: this.#o.timer, homes: this.#o.homes, once: true })
    await tree.start()
    const said = r.said()
    return { ...said, helpers: tree.helpers(said.helpers) }
  }

  /**
   * The session's file-changing calls and its commands, its helpers' among them unless `helpers` is false:
   * whole at once, then what is new or changed, at most four times a second. See `WorkNews`.
   */
  watchWork(at: ConversationAt, told: (news: WorkNews) => void, o: { helpers?: boolean } = {}): () => void {
    const w = this.#hold(at)
    return this.#take(at, w, (work) => work.add(told, o.helpers !== false, w.first))
  }

  #take(at: ConversationAt, w: Watched, add: (work: SessionWork) => () => void): () => void {
    w.work ??= new SessionWork({ at, main: () => w.reader, clock: this.#o.clock, timer: this.#o.timer, homes: this.#o.homes, toolCallsMoveAfterMs: this.#o.toolCallsMoveAfterMs })
    const work = w.work
    const stop = add(work)
    return () => {
      stop()
      if (w.work === work && work.takers === 0) {
        work.stop()
        w.work = null
      }
      this.#dropHold(at, w)
    }
  }

  /**
   * The session's calls to MCP servers that have no end yet, and the latest ends, its helpers' among them: at once when the
   * files are read, then whole again after each change, at most four times a second. Never what a call was given or gave back. Of Codex
   * nothing can be said (`known: false`), told once: its record names a call only when it is over.
   */
  watchToolCalls(at: ConversationAt, told: (said: ToolCallsSaid) => void): () => void {
    if (at.agent === "codex") return this.#tellOnce(() => told(toolCallsUnknown()))
    const w = this.#hold(at)
    return this.#take(at, w, (work) => work.addCalls(told, w.first))
  }

  /** The same, once, keeping nothing. Null when there is no such file. */
  async lookToolCalls(at: ConversationAt): Promise<ToolCallsSaid | null> {
    if (at.agent === "codex") return (await fileFacts(at.path))?.isFile ? toolCallsUnknown() : null
    return this.#lookOnce(at, (work) => work.lookCalls())
  }

  /**
   * Everything the session set going that runs beside its turn, its helpers' among them, by the agent's own ids: told as `watchToolCalls` tells.
   * Never what a task printed or gave back. Of Codex nothing can be said (`known: false`), told once.
   */
  watchTasks(at: ConversationAt, told: (said: TasksSaid) => void): () => void {
    if (at.agent === "codex") return this.#tellOnce(() => told(tasksUnknown()))
    const w = this.#hold(at)
    return this.#take(at, w, (work) => work.addTasks(told, w.first))
  }

  /** The same, once, keeping nothing. Null when there is no such file. */
  async lookTasks(at: ConversationAt): Promise<TasksSaid | null> {
    if (at.agent === "codex") return (await fileFacts(at.path))?.isFile ? tasksUnknown() : null
    return this.#lookOnce(at, (work) => work.lookTasks())
  }

  #tellOnce(tell: () => void): () => void {
    let stopped = false
    queueMicrotask(() => {
      if (!stopped) this.#safely(tell)
    })
    return () => {
      stopped = true
    }
  }

  /** When the session began and how long its agent worked: at once, then after each change, joined like `watch`. */
  watchTimes(at: ConversationAt, told: (times: SessionTimes) => void): () => void {
    const w = this.#hold(at)
    if (w.ready) {
      const times = this.#timesOf(w)
      queueMicrotask(() => this.#safely(() => told(times)))
    }
    w.times.add(told)
    return () => {
      w.times.delete(told)
      this.#dropHold(at, w)
    }
  }

  /** The same as `watchWork`'s first news, once, keeping nothing. Null when there is no such file. */
  async lookWork(at: ConversationAt, o: { helpers?: boolean } = {}): Promise<WorkNews | null> {
    return this.#lookOnce(at, (work) => work.look(o.helpers !== false))
  }

  async #lookOnce<T>(at: ConversationAt, take: (work: SessionWork) => Promise<T>): Promise<T | null> {
    const { toolCallsMoveAfterMs } = this.#o
    const r = new ConversationReader(at, { keepEntries: false, work: true, toolCallsMoveAfterMs, tail: { pollMs: 0 } })
    await r.readOnce()
    if (!r.exists) return null
    const work = new SessionWork({ at, main: () => r, clock: this.#o.clock, timer: this.#o.timer, homes: this.#o.homes, once: true, toolCallsMoveAfterMs })
    try {
      return await take(work)
    } finally {
      work.stop()
    }
  }

  /** The reader kept for a watched file (tests look at its epoch and offset). */
  readerOf(at: ConversationAt): ConversationReader | undefined {
    return this.#watched.get(`${at.agent}:${at.path}`)?.reader
  }

  /** So that a test can see it has stopped watching everything. */
  get watching(): number {
    return this.#watched.size
  }

  stop(): void {
    for (const w of this.#watched.values()) {
      w.cancel?.()
      w.reader.stop()
      w.journals.stop()
      w.work?.stop()
      w.tree?.stop()
      w.silent?.stop()
    }
    this.#watched.clear()
  }
}

// ---------------------------------------------------------------------------------------------------------------------

export interface ChatsOptions extends Omit<ConversationsOptions, "homes"> {
  /** Where a session's own conversation is (the watcher knows its sessions). */
  locate: (sessionId: string) => Promise<Located> | Located
  homes?: Homes
  lingerMs?: number
  /** Which helpers became isolated sessions, and how those stand. */
  turned?: TurnedCalls
}

/** A chat whose file its agent hasn't written yet: empty, and looked for again while somebody follows it. */
interface Awaited {
  epoch: string
  followers: Set<Follower>
  stop: () => void
}

interface Held {
  view: ChatView
  linger: (() => void) | null
  journals: Journals
  silent: SilentHelpers | null
}

function keyOf(ref: ConversationRef): string {
  return `${ref.sessionId}/${ref.helperId ?? ""}`
}

export class Chats {
  readonly #o: ChatsOptions
  #held = new Map<string, Held>()
  #opening = new Map<string, Promise<Held | Located>>()
  readonly #awaited = new Map<string, Awaited>()
  #awaitedCount = 0

  readonly #stopTurned: (() => void) | undefined

  constructor(o: ChatsOptions) {
    this.#o = o
    this.#stopTurned = o.turned?.onChange((sessionId) => {
      for (const h of this.#held.values()) if (h.view.conversation.sessionId === sessionId) h.view.poke()
    })
  }

  /** What the file doesn't say of its helpers. */
  #adjust(held: Held): void {
    const d = held.view.reader.deriver
    const { sessionId } = held.view.conversation
    for (const h of d.helpersHere()) {
      d.helperKnown(h.helperId, { turned: h.callId === undefined ? undefined : this.#o.turned?.get(sessionId, h.callId), silent: held.silent?.heardAt(h.helperId) !== undefined })
    }
  }

  #dropHold(held: Held): void {
    held.linger?.()
    held.view.stop()
    held.journals.stop()
    held.silent?.stop()
  }

  async #open(ref: ConversationRef): Promise<Held | Exclude<Located, { at: ConversationAt }>> {
    const key = keyOf(ref)
    const have = this.#held.get(key)
    if (have) return have
    let p = this.#opening.get(key)
    if (!p) {
      p = (async () => {
        const loc = await this.#o.locate(ref.sessionId)
        if (!("at" in loc)) return loc
        let at = loc.at
        if (ref.helperId) {
          const h = await findHelper(loc.at, ref.helperId, this.#o.homes)
          if (!h) return { refused: "gone" } as const
          at = h
        }
        const view = new ChatView({
          at,
          conversation: ref.helperId ? { sessionId: ref.sessionId, helperId: ref.helperId } : { sessionId: ref.sessionId },
          clock: this.#o.clock,
          timer: this.#o.timer,
          reader: { helper: !!ref.helperId, wentBack: ref.helperId ? undefined : this.#o.wentBack, personFacts: ref.helperId ? undefined : this.#o.personFacts, settledBy: this.#o.settledBy },
        })
        const held: Held = { view, linger: null, journals: new Journals(at, () => view.reader.deriver, () => view.poke()), silent: null }
        const { agentRuns } = this.#o
        if (agentRuns) {
          held.silent = new SilentHelpers({
            at: loc.at, agentRuns: () => agentRuns(ref.sessionId), clock: this.#o.clock, timer: this.#o.timer, homes: this.#o.homes, changed: () => view.poke(),
            running: () => view.reader.deriver.helpersHere().filter((h) => h.running),
          })
        }
        view.adjust = () => this.#adjust(held)
        view.flushed = () => {
          held.journals.update()
          held.silent?.update()
        }
        await view.ready()
        view.flush()
        this.#held.set(key, held)
        return held
      })().finally(() => this.#opening.delete(key))
      this.#opening.set(key, p)
    }
    return p as Promise<Held | Exclude<Located, { at: ConversationAt }>>
  }

  #lingerIfUnused(ref: ConversationRef, held: Held): void {
    if (held.view.followers > 0 || held.linger) return
    held.linger = this.#o.timer.after(this.#o.lingerMs ?? CHAT_LINGER_MS, () => {
      held.linger = null
      if (held.view.followers > 0) return
      this.#dropHold(held)
      if (this.#held.get(keyOf(ref)) === held) this.#held.delete(keyOf(ref))
    })
  }

  async follow(ref: ConversationRef, cursor: ChatCursor | undefined, follower: Follower): Promise<{ ok: FollowAnswer } | { refused: Exclude<Located, { at: ConversationAt }> }> {
    const held = await this.#open(ref)
    if ("refused" in held) return held.refused === "not_yet" ? { ok: this.#await(ref, follower) } : { refused: held }
    held.linger?.()
    held.linger = null
    const answer = await held.view.follow(cursor, follower)
    return { ok: answer }
  }

  #await(ref: ConversationRef, follower: Follower): FollowAnswer {
    const key = keyOf(ref)
    let a = this.#awaited.get(key)
    if (!a) {
      a = { epoch: `not-yet-${++this.#awaitedCount}`, followers: new Set(), stop: () => {} }
      this.#awaited.set(key, a)
      this.#readAnew(ref, a)
    }
    a.followers.add(follower)
    return { epoch: a.epoch, revision: 0, reset: true, entries: [], removed: [], reachedStart: true }
  }

  #readAnew(ref: ConversationRef, a: Awaited): void {
    a.stop = this.#o.timer.after(CHAT_AWAITED_MS, () => {
      void this.#open(ref).catch(() => ({ refused: "not_yet" }) as const).then((held) => {
        if (this.#awaited.get(keyOf(ref)) !== a) {
          if (!("refused" in held)) this.#lingerIfUnused(ref, held)
          return
        }
        if ("refused" in held && held.refused === "not_yet") return this.#readAnew(ref, a)
        this.#awaited.delete(keyOf(ref))
        // Another epoch: whoever follows asks again, and gets the page, or where the conversation went.
        const { epoch, revision } = "refused" in held ? { epoch: `${a.epoch}-over`, revision: 0 } : held.view
        for (const f of a.followers) {
          if (!("refused" in held)) void held.view.follow(undefined, f)
          try {
            f.send({ type: "chat_update", conversation: ref, epoch, revision: Math.max(1, revision), upserts: [], removed: [], appends: [] })
          } catch {
            // One connection that fails costs only itself.
          }
        }
      })
    })
  }

  unfollow(ref: ConversationRef, follower: Follower): boolean {
    const a = this.#awaited.get(keyOf(ref))
    if (a?.followers.delete(follower)) {
      if (a.followers.size === 0) {
        a.stop()
        this.#awaited.delete(keyOf(ref))
      }
      return true
    }
    const held = this.#held.get(keyOf(ref))
    if (!held) return false
    const had = held.view.unfollow(follower)
    this.#lingerIfUnused(ref, held)
    return had
  }

  async page(ref: ConversationRef, before: number, limit: number): Promise<{ ok: { entries: ChatEntry[]; reachedStart: boolean } } | { refused: Exclude<Located, { at: ConversationAt }> }> {
    const held = await this.#open(ref)
    if ("refused" in held) return held.refused === "not_yet" ? { ok: { entries: [], reachedStart: true } } : { refused: held }
    const page = await held.view.page(before, Math.max(1, Math.min(CHAT_PAGE, limit)))
    this.#lingerIfUnused(ref, held)
    return { ok: page }
  }

  /** The view of a conversation, if held now. */
  view(ref: ConversationRef): ChatView | undefined {
    return this.#held.get(keyOf(ref))?.view
  }

  get holding(): number {
    return this.#held.size
  }

  stop(): void {
    this.#stopTurned?.()
    for (const a of this.#awaited.values()) a.stop()
    this.#awaited.clear()
    for (const h of this.#held.values()) this.#dropHold(h)
    this.#held.clear()
  }
}
