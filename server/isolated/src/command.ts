/**
 * What `nebrio sealed …` calls over the owner's socket (PROTOCOL §10.3, §11.10, SAFETY NS-8, NS-9). It is the narrowest way to an isolated session: only
 * while a paired device said so, as many at a time as it said, in a folder inside the projects folder and never with the home network. Nothing here
 * turns a switch on, confirms anything for somebody else, or answers another session's question.
 */
import { randomUUID } from "node:crypto"
import type { ChoicesReport, LeftReport, RoomReport, SealedStarted } from "../../../contract/ts/cli.ts"
import type { SealedLimit, SealedLineState, StartedBy } from "../../codec/src/index.ts"
import type { RoomChange, RoomSize } from "../../../contract/ts/room.ts"
import type { Leftovers } from "../../box/src/left.ts"
import type { Sizes } from "./sizes.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import { askerOf, readAsked, type CommandStart } from "./asked.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { changeAtComputer, type ChangeDeps, type ShellChange } from "./choices-change.ts"
import type { Choosing } from "./choosing.ts"
import type { CommandSession, Entries, Entry, Follower } from "./entries.ts"
import type { Line, Queued, Started } from "./line.ts"
import type { SealedOptions } from "./ports.ts"
import { no, type No } from "../../box/src/refused.ts"
import { isObj } from "../../box/src/util.ts"
import { MINUTES_MAX, MINUTES_MIN, MORE_TIME_MINUTES, MORE_TIME_MOST_MINUTES } from "../../box/src/values.ts"
import type { MoreTime } from "../../box/src/watch.ts"
import { SAYS } from "../../box/src/words.ts"

type Done = { ok: true; already: boolean }

/** `by`: whose shell a command was typed in, as the program found it by itself. */
export interface SealedCommand {
  start(a: CommandStart): Promise<Started | Queued | No>
  /** Everything it did so far, then each thing as it happens, `ended` last. Its waiting id does as well. */
  follow(id: string, on: Follower): { ok: true; stop: () => void } | No
  tell(id: string, words: string, by: StartedBy): Promise<{ ok: true } | No>
  answer(id: string, a: { numbers?: number[]; words?: string }, by: StartedBy): Promise<{ ok: true } | No>
  stop(id: string, by: StartedBy): Promise<Done | No>
  /** One, or all that are remembered, the newest first. */
  status(id?: string): { ok: true; sessions: CommandSession[] } | No
  more(id: string, by: StartedBy, minutes?: number): Promise<{ ok: true; started: SealedStarted; moreMinutes: number } | No>
  line(): SealedLineState
  remove(waitId: string, by: StartedBy): Promise<Done | No>
  choices(by: StartedBy, folder: string): Promise<ChoicesReport>
  /** The person's presets and lists: changed only in their own shell, after a yes typed there. */
  change(x: ShellChange, by: StartedBy, yes: boolean): Promise<Done | No>
  /** How many may run; only a smaller number is a command's to say. */
  limit(count?: number): Promise<({ limit: SealedLimit } & Done) | No>
  /** The sizes and how the computer stands; with one of them, sets it: the owner's own shell alone. */
  room(by: StartedBy, change?: RoomChange): Promise<{ ok: true; already: boolean; room: RoomReport } | No>
  /** Another size for one, running or ended. It starts nothing. */
  moreRoom(id: string, disk: RoomSize, by: StartedBy): Promise<Done | No>
  /** What the looks at the ends couldn't deal with, all of it or one session's; it is shown to nobody but the person. */
  left(by: StartedBy, sessionId?: string): { ok: true; report: LeftReport } | No
  /** Takes "always", or the whole note, away. */
  note(note: "may_offer" | "not_told"): Promise<Done | No>
  /** Turns isolated sessions off, with all that stands on them. What runs goes on until its end. */
  off(): Promise<Done | No>
}

export interface CommandDeps {
  o: SealedOptions
  line: Line
  entries: Entries
  choosing: Choosing
  sizes: Sizes
  left: Pick<Leftovers, "all">
  change: ChangeDeps
  /** Whether one stands in place of a helper: its questions are the person's alone. */
  standsForHelper(e: Entry): boolean
  /** Why none can ever run here, whatever is switched on. */
  never: string | null
  /** The owner wrote to it in their own shell: from now on it is theirs. */
  personWrote(sessionId: string): void
  more(sessionId: string, most: number, minutes: number): Promise<MoreTime>
  agentsMost(): number
  /** A setting was changed here. */
  changed(): Promise<void>
}

export class Commands implements SealedCommand {
  readonly #d: CommandDeps
  readonly #settings: ServerStorage["settings"]

  constructor(d: CommandDeps) {
    this.#d = d
    this.#settings = d.o.storage.settings
  }
  #on(): boolean {
    return this.#settings.isOn("sealed") && this.#settings.isOn("sealedCommand")
  }

  async start(a: CommandStart): Promise<Started | Queued | No> {
    if (this.#d.never !== null) return no(1, this.#d.never)
    if (!this.#on()) return no(69, SAYS.command.off, "turned_off")
    const r = readAsked(a, this.#settings.get().projectsFolder)
    return "wrong" in r ? no(64, r.wrong) : this.#d.line.start(r)
  }

  follow(id: string, on: Follower): { ok: true; stop: () => void } | No {
    const waits = this.#d.line.follow(id, on)
    if (waits) return { ok: true, stop: waits }
    const e = this.#d.entries.of(id)
    return e ? { ok: true, stop: this.#d.entries.follow(e, on) } : no(1, SAYS.command.notOurs, "not_found")
  }
  /** One that words can go to, or why not. */
  #open(id: string, by: StartedBy): Entry | No {
    if (!this.#on()) return no(69, SAYS.command.off, "turned_off")
    const v = this.#d.line.view(id)
    if (v && v.state !== "ended") return no(1, v.state === "starting" ? SAYS.command.starting : SAYS.command.waits)
    const e = this.#d.entries.of(id)
    if (!e) return no(1, v ? SAYS.command.ended : SAYS.command.notOurs, v ? "other" : "not_found")
    if (e.state === "starting") return no(1, SAYS.command.starting)
    if (e.state === "ended" || e.how !== undefined) return no(1, SAYS.command.ended)
    return this.#d.standsForHelper(e) && askerOf(by) !== "shell" ? no(77, SAYS.command.personsQuestions, "from_an_agent") : e
  }
  async tell(id: string, words: string, by: StartedBy): Promise<{ ok: true } | No> {
    const over = this.#on() && !this.#d.line.view(id) ? this.#d.entries.of(id) : undefined
    if (over && this.#d.entries.comesBack(over) && (askerOf(by) === "shell" || !this.#d.standsForHelper(over))) {
      // It is a start: only whoever may have asked for it brings it back, and it needs a place like any.
      if (!isObj(by) || !this.#d.line.theirs(over.startedBy, by)) return no(1, SAYS.command.ended)
      const most = this.#settings.limit()
      if (most.kind === "up_to" && this.#d.entries.held() >= most.count) return no(1, SAYS.command.takenAgain(this.#d.entries.held(), most.count), "places_taken")
      return this.#d.entries.wake(over, words)
    }
    const e = this.#open(id, by)
    if ("exitCode" in e) return e
    // Before the words go: an end for want of anybody to run for can't come between.
    if (askerOf(by) === "shell" && this.#d.standsForHelper(e)) this.#d.personWrote(e.ids.at(-1)!)
    return this.#d.entries.tell(e, words)
  }
  async answer(id: string, a: { numbers?: number[]; words?: string }, by: StartedBy): Promise<{ ok: true } | No> {
    const e = this.#open(id, by)
    return "exitCode" in e ? e : this.#d.entries.answer(e, isObj(a) ? a : {})
  }

  async stop(id: string, by: StartedBy): Promise<Done | No> {
    const e = this.#d.entries.of(id)
    if (this.#d.line.has(id)) return this.remove(id, by)
    if (!e) return no(1, SAYS.command.notOurs, "not_found")
    if (e.state === "ended") return { ok: true, already: true }
    if (e.state === "starting") return no(1, SAYS.command.starting)
    // The record of one in a helper's place names who stopped it: only the person's stop is "by the person".
    await this.#d.entries.stop(e, askerOf(by) !== "shell" && this.#d.standsForHelper(e) ? "nobody_waited" : "stopped")
    return { ok: true, already: false }
  }
  status(id?: string): { ok: true; sessions: CommandSession[] } | No {
    const { line, entries } = this.#d
    if (id === undefined) return { ok: true, sessions: entries.all().map((e) => entries.view(e)).reverse() }
    const waits = line.view(id)
    if (waits) return { ok: true, sessions: [waits] }
    const e = entries.of(id)
    return e ? { ok: true, sessions: [entries.view(e)] } : no(1, SAYS.command.notOurs, "not_found")
  }

  /** Whose it is stands in its entry, not in what the command says (TS-68). */
  async more(id: string, by: StartedBy, minutes = MORE_TIME_MINUTES): Promise<{ ok: true; started: SealedStarted; moreMinutes: number } | No> {
    if (!Number.isInteger(minutes) || minutes < MINUTES_MIN || minutes > MINUTES_MAX) return no(64, CHOICE_SAYS.moreTime.wrong)
    const v = this.#d.line.view(id)
    if (v && v.state !== "ended") return no(1, SAYS.command.waits)
    const e = this.#d.entries.of(id)
    if (!e) return no(1, v ? CHOICE_SAYS.moreTime.ended : SAYS.command.notOurs, v ? "other" : "not_found")
    if (!isObj(by) || !this.#d.line.theirs(e.startedBy, by)) return no(77, CHOICE_SAYS.moreTime.notYours)
    if (e.state !== "running" || e.how !== undefined) return no(1, CHOICE_SAYS.moreTime.ended)
    const now = e.ids.at(-1)!
    const r = await this.#d.more(now, askerOf(by) === "agent" ? this.#d.agentsMost() : MORE_TIME_MOST_MINUTES, minutes)
    if (!r.ok) return r.cause === "forbidden" ? no(69, r.says, askerOf(by) === "agent" ? "not_yours_to_choose" : "other") : no(1, r.says)
    return { ok: true, started: this.#d.line.started(now), moreMinutes: r.moreMinutes }
  }

  line(): SealedLineState {
    return this.#d.line.state()
  }
  async remove(waitId: string, by: StartedBy): Promise<Done | No> {
    try {
      const r = await this.#d.line.remove(String(waitId), isObj(by) ? by : ({ kind: "session", sessionId: "" }))
      if (r.ok) return r
      return r.why === "gone" ? no(1, SAYS.line.begun, "not_found") : r.why === "busy" ? no(1, SAYS.line.beingStarted, "try_again") : no(77, SAYS.line.notYours)
    } catch {
      return no(1, SAYS.line.notRemoved)
    }
  }

  choices(by: StartedBy, folder: string): Promise<ChoicesReport> {
    return this.#d.choosing.report(askerOf(by), String(folder))
  }
  async change(x: ShellChange, by: StartedBy, yes: boolean): Promise<Done | No> {
    const r = await changeAtComputer(this.#d.change, x, { shell: askerOf(by) === "shell", yes: yes === true, newId: randomUUID })
    return r
  }

  async limit(count?: number): Promise<({ limit: SealedLimit } & Done) | No> {
    if (count === undefined) return { ok: true, limit: this.#settings.limit(), already: true }
    return this.#set(() => this.#settings.setLimit({ kind: "up_to", count }, "command"), (r) => ({ ...r, limit: this.#settings.limit() }), SAYS.limit.onlyLess, SAYS.limit.wrong)
  }
  async room(by: StartedBy, change?: RoomChange): Promise<{ ok: true; already: boolean; room: RoomReport } | No> {
    let already = true
    if (change !== undefined) {
      if (askerOf(by) !== "shell") return no(77, SAYS.room.onlyOwner, "from_an_agent")
      const r = await this.#d.sizes.set(change)
      if (!r.ok) return no(r.why === "invalid" ? 64 : 1, r.says)
      already = r.already
    }
    return { ok: true, already, room: { internet: this.#settings.isolatedInternet(), ...this.#d.sizes.sizes(), now: await this.#d.sizes.read() } }
  }
  async moreRoom(id: string, disk: RoomSize, by: StartedBy): Promise<Done | No> {
    if (askerOf(by) !== "shell") return no(77, SAYS.room.onlyOwner, "from_an_agent")
    const r = await this.#d.sizes.more(this.#d.entries.of(id)?.ids.at(-1) ?? id, disk)
    return r.ok ? r : no(r.why === "invalid" ? 64 : 1, r.says, r.why === "gone" ? "not_found" : "other")
  }
  left(by: StartedBy, sessionId?: string): { ok: true; report: LeftReport } | No {
    if (askerOf(by) !== "shell") return no(77, SAYS.room.leftForOwner, "from_an_agent")
    return { ok: true, report: { left: this.#d.left.all(sessionId) } }
  }
  note(note: "may_offer" | "not_told"): Promise<Done | No> {
    if (note !== "may_offer" && note !== "not_told") return Promise.resolve(no(64, SAYS.note.unknown))
    return this.#set(() => this.#settings.setNote(note, "command"), (r) => r, SAYS.note.onlyLess, SAYS.note.unknown)
  }
  off(): Promise<Done | No> {
    return this.#set(() => this.#settings.isolatedOff("command"), (r) => r, SAYS.command.offNotKept, SAYS.command.offNotKept)
  }
  async #set<T extends object>(set: () => Promise<{ ok: true; already: boolean } | { ok: false; why: string }>, as: (r: Done) => T, needsDevice: string, invalid: string): Promise<T | No> {
    try {
      const r = await set()
      if (!r.ok) return r.why === "needs_device" ? no(69, needsDevice) : no(64, invalid)
      if (!r.already) await this.#d.changed()
      return as({ ok: true, already: r.already })
    } catch {
      return no(1, SAYS.command.notKept)
    }
  }
}
