/**
 * The sessions commands started (`sealed/.commands.json`): who started each, how it ended, and what whoever follows it is shown. One is written
 * down with its session's id before anything of that session is made. Its lines are only in memory: a server that started again shows what comes
 * from then on, and the end.
 *
 * What an agent says is cleaned and masked here, once, before anybody reads it (SAFETY NS-9).
 */
import type { Ask, SealedLess, SealedLook, StartedBy } from "../../codec/src/index.ts"
import type { SealedLine } from "../../../contract/ts/cli.ts"
import { clean, mask, shortText } from "../../conversations/src/index.ts"
import type { SealedCommandsFile } from "../../../contract/ts/storage.ts"
import { COMMANDS_ENDED_MOST, type JsonStore } from "../../storage/src/index.ts"
import { fit } from "./asked.ts"
import type { OverBecause, SessionEnded } from "../../box/src/halves.ts"
import type { CommandNews, Did, Talk } from "./ports.ts"
import type { Clock } from "../../box/src/ports.ts"
import type { Records } from "../../box/src/records.ts"
import { no, type No } from "../../box/src/refused.ts"
import { ANSWER_CHARS_MAX, TASK_CHARS_MAX } from "../../box/src/values.ts"
import { SAYS } from "../../box/src/words.ts"

type EndedLine = Extract<SealedLine, { kind: "ended" }>
export type How = "done" | "failed" | "timed_out" | "stopped" | "server_lost" | "finished" | "gave_way" | "computer_full" | "room_used_up" | "memory_used_up"
type WaitingFor = "agent" | "answer" | "limit" | "container" | "place" | "own_question" | "memory" | "room" | "internet"
type Question = Extract<Ask, { kind: "question" }>
export type Follower = (l: SealedLine) => void

/** What `follow` can still show of one: about an evening's steps. */
const LINES_KEPT = 2_000
/** Of one line, one said whole, one question and one choice: the contract's own bounds of `cli.sealed.line`. */
const STEP_CHARS = 300
const SAID_CHARS = 100_000
const CHOICE_CHARS = 500
const CHOICES_SHOWN = 20

/** What of a session's end is told here. */
export type Over = Pick<SessionEnded, "ids" | "by" | "person" | "notThere">

export interface Entry {
  /** Every id its session had, the newest last; none until it has one. */
  ids: string[]
  /** The id it waited under in the line. */
  waitId?: string
  startedBy: StartedBy
  startedAt: number
  folder: string
  onCopy: boolean
  state: "starting" | "running" | "ended"
  how?: How
  endedAt?: number
  /** Nobody wants it any more: it doesn't begin. */
  unwanted: boolean
  lines: SealedLine[]
  followers: Set<Follower>
  waitingFor?: WaitingFor
  open?: { ask: Question; answers: { questionId: string; chosen: number[]; freeWords?: string }[] }
  /** Asks open that a command can't answer. */
  others: Set<string>
  /** Its last turn is done and nothing is asked. */
  idle: boolean
  /** It ended before its start had its answer: told once that is there, and never of a start that came to nothing. */
  over?: Over
  unwatch?: () => void
}

/** What of a running session's own end is asked of the box half. */
export interface RunHere {
  works(sessionId: string): void
  /** Its last word was read. When it ends by itself, or not yet. */
  spoke(sessionId: string): number | undefined
  finishesAt(sessionId: string): number | undefined
  /** Words are on their way to it, unless it is being ended. */
  mayTell(sessionId: string): Did
  notComing(sessionId: string): void
  /** What is said of it before anything else, if anything. */
  firstOf(sessionId: string): readonly string[]
  end(sessionId: string, by: OverBecause): Promise<void>
  counted(sessionId: string): Pick<EndedLine, "tried" | "reached">
}

export interface CommandSession {
  sessionId: string
  /** `waiting`: in the line, with `sessionId` its waiting id until it has a session's. */
  state: "waiting" | "starting" | "running" | "ended"
  folder: string
  startedBy: StartedBy
  startedAt: number
  endsAt?: number
  waitingFor?: WaitingFor
  how?: How
  look?: SealedLook
  exitCode?: number
  waitId?: string
  /** In the line; and why it couldn't start, or why not yet. */
  place?: number
  says?: string
  less?: SealedLess
  mayReach?: string[]
  finishesAt?: number
  tried?: EndedLine["tried"]
  reached?: EndedLine["reached"]
}

const HOW: Record<OverBecause, How> = { finished: "finished", time_up: "timed_out", stopped: "stopped", nobody_waited: "stopped", broke: "failed",
  gave_way: "gave_way", room_used_up: "room_used_up", computer_full: "computer_full", memory_used_up: "memory_used_up",
}

export class Entries {
  readonly #file: JsonStore<SealedCommandsFile>
  readonly #records: Records
  readonly #talk: Talk
  readonly #clock: Clock
  readonly #run: RunHere
  #all: Entry[] = []
  /** Those that ended, in that order: as many are held as are kept on disk. */
  readonly #over: Entry[] = []
  /** Something of one is other than before that its page or its helper's place shows. */
  changed: (e: Entry) => void = () => {}
  /** One that had ended before its start had its answer has that now. */
  late: (over: Over) => void = () => {}

  constructor(o: { file: JsonStore<SealedCommandsFile>; records: Records; talk: Talk; clock: Clock; run: RunHere }) {
    this.#file = o.file
    this.#records = o.records
    this.#talk = o.talk
    this.#clock = o.clock
    this.#run = o.run
    for (const s of this.#file.get().sessions) {
      const rec = this.#records.get(s.sessionId)
      this.#all.push(entry({
        ids: [s.sessionId], startedBy: s.by, startedAt: s.startedAt, folder: rec?.copy?.real ?? rec?.writeFolder ?? "", onCopy: rec?.copy !== undefined,
        state: s.ended ? "ended" : "running", ...(s.ended ? { how: s.ended.how as How, endedAt: s.ended.at } : {}),
      }))
      if (s.ended) this.#over.push(this.#all.at(-1)!)
    }
  }

  // ---- Which there are

  all(): readonly Entry[] {
    return this.#all
  }
  /**
   * How many hold a place: from the moment it is taken until the session's end is finished. One that waits for the person holds none, or a question left
   * for a week would keep everybody behind it waiting too. Once it has its answer it goes on at once, and for a while one more than the limit may work.
   */
  held(): number {
    return this.#all.filter((e) => e.state !== "ended" && !e.ids.some((id) => this.#records.get(id)?.waitsSince !== undefined)).length
  }
  /** By any id it had as a session, or the one it waited under. */
  of(id: string): Entry | undefined {
    return typeof id === "string" ? this.#all.findLast((e) => e.ids.includes(id) || e.waitId === id) : undefined
  }
  /** A place is taken, in one step: nothing is awaited between counting and this. */
  take(x: Pick<Entry, "startedBy" | "folder" | "onCopy"> & { waitId?: string }): Entry {
    const e = entry({ ids: [], ...x, startedAt: this.#clock.now(), state: "starting" })
    this.#all.push(e)
    return e
  }
  /** It has a session's id now: on disk before anything is made. */
  async named(e: Entry, sessionId: string): Promise<void> {
    e.ids = [sessionId]
    await this.#write(e, sessionId)
  }
  async #write(e: Entry, sessionId: string): Promise<void> {
    // Its record is written after this when it is new: `until` adds the end.
    const endsAt = this.#records.get(sessionId)?.endsAt
    await this.#file.update((d) => {
      d.sessions = [...d.sessions.filter((s) => !e.ids.includes(s.sessionId)), { sessionId, by: e.startedBy, startedAt: e.startedAt, ...(endsAt !== undefined ? { endsAt } : {}) }]
    })
  }
  /** When its time is up was set, or put off. */
  until(id: string): void {
    const now = this.of(id)?.ids.at(-1)
    const endsAt = now === undefined ? undefined : this.#records.get(now)?.endsAt
    if (endsAt === undefined) return
    void this.#file.update((d) => {
      for (const s of d.sessions) if (s.sessionId === now && !s.ended) s.endsAt = endsAt
    }).catch(() => {})
  }
  /** It never became a session: its place is free again. */
  async drop(e: Entry): Promise<void> {
    this.#all = this.#all.filter((x) => x !== e)
    e.unwatch?.()
    if (e.ids.length > 0) await this.#file.update((d) => void (d.sessions = d.sessions.filter((s) => !e.ids.includes(s.sessionId)))).catch(() => {})
  }
  runs(e: Entry): void {
    if (e.state !== "starting") return
    e.state = "running"
    const id = e.ids.at(-1)!
    for (const text of this.#run.firstOf(id)) this.#put(e, { kind: "step", at: this.#clock.now(), text })
    this.#watch(e)
    this.until(id)
    this.changed(e)
    if (e.over) this.late(e.over)
  }

  /** What was written down is gone: made anew from what runs. How earlier ones ended isn't known. */
  async anew(running: readonly { sessionId: string; startedBy: StartedBy; startedAt: number }[]): Promise<void> {
    if (this.#file.origin === "file") return
    for (const x of running) {
      if (this.of(x.sessionId)) continue
      const e = this.#ofRecord(x)
      this.#all.push(e)
      await this.#write(e, x.sessionId).catch(() => {})
    }
  }
  #ofRecord(x: { sessionId: string; waitId?: string; startedBy: StartedBy; startedAt: number }): Entry {
    const { sessionId, ...rest } = x
    const rec = this.#records.get(sessionId)
    return entry({ ids: [sessionId], ...rest, folder: rec?.copy?.real ?? rec?.writeFolder ?? "", onCopy: rec?.copy !== undefined, state: "running" })
  }
  /** The server started: those it knows of and that run are followed again. Any other ended while it was away. */
  proceedWith(isThere: (sessionId: string) => boolean): void {
    for (const e of this.#all) {
      if (e.state !== "running") continue
      const id = e.ids.at(-1)!
      if (isThere(id)) this.#watch(e)
      else this.ended({ ids: e.ids, by: undefined })
    }
    // One that got its id and never began has no record: it was no session.
    for (const e of this.#all.filter((x) => x.state === "ended" && !this.#records.get(x.ids.at(-1)!))) void this.drop(e)
  }
  /** One of the line whose session was made before its entry left it. */
  async adopt(x: { sessionId: string; waitId: string; startedBy: StartedBy; startedAt: number }): Promise<void> {
    const known = this.of(x.sessionId)
    if (known) return void (known.waitId = x.waitId)
    const e = this.#ofRecord(x)
    this.#all.push(e)
    await this.#write(e, x.sessionId)
  }

  /** One that had ended runs again, whoever picked it up: it holds a place, and what it does is followed from here on. */
  again(sessionId: string): void {
    const e = this.of(sessionId)
    if (!e || e.state !== "ended") return
    const at = this.#over.indexOf(e)
    if (at >= 0) this.#over.splice(at, 1)
    delete e.how
    delete e.over
    delete e.endedAt
    e.idle = false
    e.state = "running"
    e.lines = e.lines.filter((l) => l.kind !== "ended")
    this.#watch(e)
    void this.#write(e, e.ids.at(-1)!).catch(() => {})
    this.changed(e)
  }
  /** Its session goes by another id now. */
  moved(ids: readonly string[]): void {
    const e = this.#all.find((x) => x.state !== "ended" && x.ids.some((i) => ids.includes(i)))
    if (!e || ids.every((i) => e.ids.includes(i))) return
    e.ids = [...e.ids, ...ids.filter((i) => !e.ids.includes(i))]
    if (e.state === "running") this.#watch(e)
    void this.#write(e, e.ids.at(-1)!).catch(() => {})
  }

  /** Its end is finished, its look done. `by` undefined: it ended while the server was away. */
  ended(over: Over): Entry | undefined {
    const { ids, by } = over
    const e = this.#all.find((x) => x.state !== "ended" && x.ids.some((i) => ids.includes(i)))
    if (!e) return undefined
    // A start that comes to nothing may be made once more, and what it would say here is final.
    if (e.state === "starting") return void (e.over = over)
    // Its program left without anybody having stopped it: done, when it had said its last word.
    e.how ??= by === undefined ? "server_lost" : by === "stopped" ? (e.idle ? "done" : over.person ? "stopped" : "failed") : HOW[by]
    e.state = "ended"
    e.unwatch?.()
    delete e.unwatch
    delete e.open
    delete e.waitingFor
    const line = this.#endedLine(e)
    this.#put(e, line)
    e.followers.clear()
    const { at, how, exitCode } = line
    e.endedAt = at
    void this.#file.update((d) => {
      for (const s of d.sessions) if (e.ids.includes(s.sessionId)) s.ended = { how, exitCode, at }
    }).catch(() => {})
    this.changed(e)
    this.#over.push(e)
    const old = new Set(this.#over.splice(0, Math.max(0, this.#over.length - COMMANDS_ENDED_MOST)))
    if (old.size > 0) this.#all = this.#all.filter((x) => !old.has(x))
    return e
  }
  /** Stopped by a command. */
  async stop(e: Entry, by: OverBecause = "stopped"): Promise<void> {
    e.how ??= HOW[by]
    await this.#run.end(e.ids.at(-1)!, by)
  }

  // ---- Following

  follow(e: Entry, on: Follower): () => void {
    for (const l of [...e.lines]) send(on, l)
    if (e.state !== "ended") e.followers.add(on)
    else if (e.lines.at(-1)?.kind !== "ended") send(on, this.#endedLine(e))
    return () => void e.followers.delete(on)
  }
  #watch(e: Entry): void {
    e.unwatch?.()
    try {
      e.unwatch = this.#talk.watch(e.ids.at(-1)!, (n) => {
        if (e.state === "running" && e.how === undefined) this.#news(e, n)
      })
    } catch {
      /* it runs on, and ends with its minutes */
    }
  }
  /** A question of it waits for somebody. */
  asks(sessionId: string): boolean {
    const e = this.of(sessionId)
    return e !== undefined && (e.open !== undefined || e.others.size > 0 || e.waitingFor === "own_question")
  }
  /** Whether words can be typed to it now: not into a question, and not when it is done and about to be ended. Undefined: it isn't a command's. */
  hears(sessionId: string): boolean | undefined {
    const e = this.of(sessionId)
    return e && (e.state === "running" && e.how === undefined && !this.asks(sessionId) && this.#run.finishesAt(e.ids.at(-1)!) === undefined)
  }

  #news(e: Entry, n: CommandNews): void {
    const at = this.#clock.now()
    const id = e.ids.at(-1)!
    if (n.kind === "step" || (n.kind === "waiting" && n.for === "agent")) this.#run.works(id)
    switch (n.kind) {
      case "step": {
        const text = fit(shortText(n.text, STEP_CHARS).text, STEP_CHARS)
        e.idle = false
        if (e.waitingFor === "agent") delete e.waitingFor
        if (text !== "") this.#put(e, { kind: "step", at, text })
        break
      }
      case "waiting":
        if (n.for === "agent") e.idle = false
        this.#waiting(e, n.for)
        break
      case "question":
        e.idle = false
        this.#waiting(e, "answer")
        // Only a question is a command's to answer; a plan or a tool's permission is a paired device's (NS-8).
        if (n.ask.kind !== "question" || n.ask.questions.length === 0) e.others.add(n.ask.id)
        else {
          e.open = { ask: n.ask, answers: [] }
          this.#showQuestion(e)
        }
        break
      case "settled":
        e.others.delete(n.askId)
        if (e.open?.ask.id === n.askId) delete e.open
        if (!e.open && e.others.size === 0 && e.waitingFor === "answer") delete e.waitingFor
        break
      case "said": {
        const text = clean(mask(n.text).text, false).text
        delete e.waitingFor
        const finishesAt = this.#run.spoke(id)
        this.#put(e, { kind: "said", at, text: fit(text, SAID_CHARS), ...(finishesAt !== undefined ? { finishesAt } : {}) })
        if (!e.open && e.others.size === 0) e.idle = true
        break
      }
      case "failed":
      case "stopped":
        e.how ??= n.kind
        void this.#run.end(id, n.kind === "failed" ? "broke" : "stopped").catch(() => {})
    }
    this.changed(e)
  }
  #waiting(e: Entry, what: WaitingFor): void {
    if (e.waitingFor === what) return
    e.waitingFor = what
    this.#put(e, { kind: "waiting", at: this.#clock.now(), for: what })
  }
  #showQuestion(e: Entry): void {
    const { ask, answers } = e.open!
    const q = ask.questions[answers.length]!
    this.#put(e, {
      kind: "question", at: this.#clock.now(), askId: ask.id, text: fit(shortText(q.text, ANSWER_CHARS_MAX, false).text, ANSWER_CHARS_MAX),
      choices: q.options.slice(0, CHOICES_SHOWN).map((c) => fit(shortText(c.description ? `${c.label}: ${c.description}` : c.label, CHOICE_CHARS).text, CHOICE_CHARS)), multiple: q.multiple, freeWords: q.freeWords, ...(q.secret === true ? { secret: true } : {}),
    })
  }
  #put(e: Entry, l: SealedLine): void {
    e.lines.push(l)
    if (e.lines.length > LINES_KEPT) e.lines.splice(0, e.lines.length - LINES_KEPT)
    for (const f of [...e.followers]) send(f, l)
  }
  #endedLine(e: Entry): EndedLine {
    const how = e.how ?? "server_lost"
    const look = this.lookShown(e)
    return { kind: "ended", at: this.#clock.now(), how, look, exitCode: exitCodeOf(how, look), ...this.#run.counted(e.ids.at(-1)!) }
  }
  lookShown(e: Entry): SealedLook {
    for (const i of [...e.ids].reverse()) {
      const l = this.#records.get(i)?.look
      if (l) return l as SealedLook
    }
    // Its record is gone, or it was never looked at: never "nothing found".
    return { kind: "incomplete", why: "server_stopped", findings: [], at: this.#clock.now() }
  }

  // ---- Words to one

  /** One that ended with everything it had, and only for want of room, or for others: words bring it back (PROTOCOL §11.10). */
  comesBack(e: Entry): boolean {
    return e.state === "ended" && ["computer_full", "gave_way", "memory_used_up", "room_used_up"].includes(e.how ?? "")
  }
  /** What it may reach and take is looked at as for any start, where it is picked up. */
  async wake(e: Entry, words: unknown): Promise<{ ok: true } | No> {
    if (typeof words !== "string" || words.trim() === "" || words.length > TASK_CHARS_MAX) return no(64, SAYS.command.words)
    const r = await this.#talk.tell(e.ids.at(-1)!, words).catch(() => ({ ok: false as const, says: SAYS.command.notTold }))
    return r.ok ? { ok: true } : no(1, r.says)
  }

  async tell(e: Entry, words: unknown): Promise<{ ok: true } | No> {
    if (typeof words !== "string" || words.trim() === "" || words.length > TASK_CHARS_MAX) return no(64, SAYS.command.words)
    const id = e.ids.at(-1)!
    const may = this.#run.mayTell(id)
    if (!may.ok) return no(1, may.says)
    e.idle = false
    const r = await this.#talk.tell(id, words).catch(() => ({ ok: false as const, says: SAYS.command.notTold }))
    if (!r.ok) this.#run.notComing(id)
    return r.ok ? { ok: true } : no(1, r.says)
  }
  /** Answers the question shown, by its choices' numbers (from 1) or, where it has room for them, in own words. */
  async answer(e: Entry, a: { numbers?: number[]; words?: string }): Promise<{ ok: true } | No> {
    const { open } = e
    const q = open?.ask.questions[open.answers.length]
    if (!open || !q) return no(1, SAYS.command.nothingAsked)
    const numbers = Array.isArray(a.numbers) ? [...new Set(a.numbers)] : []
    const words = typeof a.words === "string" ? a.words.trim() : ""
    if (words !== "" && numbers.length === 0) {
      if (!q.freeWords) return no(64, SAYS.command.noOwnWords(q.options.length))
      if (words.length > ANSWER_CHARS_MAX) return no(64, SAYS.command.words)
      open.answers.push({ questionId: q.id, chosen: [], freeWords: words })
    } else {
      if (words !== "" || numbers.length === 0 || !numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= q.options.length) || (numbers.length > 1 && !q.multiple)) return no(64, SAYS.command.choices(q.options.length, q.multiple, q.freeWords))
      open.answers.push({ questionId: q.id, chosen: numbers.map((n) => n - 1).sort((x, y) => x - y) })
    }
    if (open.answers.length < open.ask.questions.length) {
      this.#showQuestion(e)
      return { ok: true }
    }
    const { ask, answers } = open
    delete e.open
    const r = await this.#talk.answer(e.ids.at(-1)!, ask.id, { kind: "answer", answers }).catch(() => ({ ok: false as const, says: SAYS.command.notTold }))
    if (r.ok) return { ok: true }
    // Still asked: from its first question again.
    if (!e.open && e.state === "running") e.open = { ask, answers: [] }
    return no(1, r.says)
  }

  // ---- As `status` says it

  view(e: Entry): CommandSession {
    const id = e.ids.at(-1)
    const rec = id === undefined ? undefined : this.#records.get(id)
    const how = e.how ?? "server_lost"
    const look = e.state === "ended" ? this.lookShown(e) : undefined
    const finishesAt = id === undefined ? undefined : this.#run.finishesAt(id)
    return {
      sessionId: id ?? e.waitId ?? "", state: e.state, folder: e.folder, startedBy: e.startedBy, startedAt: e.startedAt, ...(e.waitId !== undefined ? { waitId: e.waitId } : {}),
      ...(rec?.endsAt !== undefined && rec.waitsSince === undefined ? { endsAt: rec.endsAt } : {}), ...(e.waitingFor ? { waitingFor: e.waitingFor } : {}), ...(rec?.less ? { less: rec.less as SealedLess } : {}), ...(rec?.mayReach ? { mayReach: rec.mayReach } : {}),
      ...(finishesAt !== undefined ? { finishesAt } : {}), ...(look ? { how, look, exitCode: exitCodeOf(how, look) } : {}), ...(id !== undefined ? this.#run.counted(id) : {}),
    }
  }

  close(): void {
    for (const e of this.#all) {
      e.unwatch?.()
      delete e.unwatch
    }
  }
}

const entry = (e: Omit<Entry, "lines" | "followers" | "others" | "idle" | "unwanted">): Entry => ({ ...e, lines: [], followers: new Set(), others: new Set(), idle: false, unwanted: false })

export function send(on: Follower, l: SealedLine): void {
  try {
    on(l)
  } catch {
    /* a follower's trouble isn't the session's */
  }
}

/**
 * The exit code `follow` ends with (PROTOCOL §10.7): the look not finished, something found, then how it ended. 0 is only for one that ended
 * done with nothing found.
 */
export function exitCodeOf(how: How, look: { kind: string }): number {
  if (look.kind !== "nothing_found" && look.kind !== "found") return 3
  if (look.kind === "found") return 2
  if (how === "timed_out") return 4
  if (how === "stopped") return 5
  return how === "done" || how === "finished" || how === "gave_way" ? 0 : 1
}
