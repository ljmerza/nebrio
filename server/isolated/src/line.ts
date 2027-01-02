/**
 * The places, and the line of starts that wait for one (DESIGN §10.2, PROTOCOL §11.1, SAFETY TS-2, TS-3, TS-111). This is their one owner: a place
 * is counted and taken in one step, with nothing awaited between, and given back when the session's end is finished. Who asks to wait joins the
 * line, on disk; when a place comes free its first entry is looked at again, everything that was agreed, and only then started.
 *
 * A no that is only for now puts an entry back into its place, and it is tried again, less and less often. One that no waiting changes is said, and
 * listed for a day.
 */
import { randomUUID } from "node:crypto"
import type { SealedQueued, SealedStarted } from "../../../contract/ts/cli.ts"
import type { SealedImageWord } from "../../../contract/ts/reach.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { Refusal, SealedFinish, SealedLess, SealedLineState, SealedWaiting, StartedBy } from "../../codec/src/index.ts"
import { refuse } from "../../codec/src/index.ts"
import { clean, shortText } from "../../conversations/src/index.ts"
import type { ServerStorage, WaitsFor } from "../../storage/src/index.ts"
import { askerOf, fit, inProjects, minutesOf, realOf, type Asked } from "./asked.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import type { Choosing } from "./choosing.ts"
import type { ProjectCode } from "../../box/src/door/registries.ts"
import { exitCodeOf, send, type CommandSession, type Entries, type Entry, type Follower } from "./entries.ts"
import type { BoxHalf, BoxLooks } from "../../box/src/halves.ts"
import type { SealedOptions } from "./ports.ts"
import type { Placing } from "./placing.ts"
import type { MemoryRoom } from "./room.ts"
import type { ToWait } from "../../box/src/ports.ts"
import type { Records } from "../../box/src/records.ts"
import { isRefused, no, type No, type Refused } from "../../box/src/refused.ts"
import { isObj, overlaps } from "../../box/src/util.ts"
import { COULD_NOT_START_KEPT_MS, FINISH_AS_EVER, LINE_MAX, MINUTES_MAX, NAME_CHARS, SAYS_CHARS } from "../../box/src/values.ts"
import type { Agreed, Allowed } from "./who-may.ts"
import { SAYS } from "../../box/src/words.ts"

type Store = ServerStorage["sealedLine"]
type Waiter = ReturnType<Store["list"]>[number]
type Why = Extract<SealedWaiting["state"], { kind: "could_not_start" }>["why"]

/** So long after a server's start any refusal that waiting may change is one for now, as others aren't ready either. So long, too, one that was
 *  told "not now" holds those behind it; after that it is tried less and less often, and they may go. */
const PATIENT_MS = 120_000
/** What helps against most of them is done in a few seconds: another start is over, a lock is free. */
const RETRY_MS = 5_000
/** A person who starts Docker again waits no longer than this. */
const RETRY_MOST_MS = 5 * 60_000
/** The longest one of the line keeps those behind it from being started: a folder that doesn't answer isn't to hold them up. */
const ORDER_MS = 2_000
/** The ids of entries that were taken out, for whoever asks again. */
const REMOVED_KEPT = 200
/** Refusals that no waiting changes, whatever is said with them. */
const NO_USE_WAITING: ReadonlySet<string> = new Set(["not_shut", "forbidden", "invalid", "folder_gone", "gone", "feature_off", "needs_confirmation", "needs_trust", "too_large"])
/** Docker isn't there, for whatever reason: it may come, and until then all of the line waits. */
const NO_DOCKER = "no_container_tool"

/** It was told "not now": since when, how often the wait has doubled, until when it isn't tried again, and why. */
interface Pause {
  since: number
  slow: number
  until: number
  says: string
}
/** Why an entry didn't become a session. `refused`: what the box said. */
interface CouldNot {
  why: Why
  says: string
  forNow?: true
  /** It waits for this and for nothing else: it stays where it stands, and isn't tried less often. */
  waits?: "internet"
  docker?: true
  refused?: Refusal
  withdrawn?: true
}
/** What was agreed for one that waits, beside what every device is shown of it. */
interface More {
  finish?: SealedFinish
  browser?: boolean
  image?: SealedImageWord
  preset?: { id: string; name: string }
  listNames?: Record<string, string>
  projectCode?: ProjectCode
  model?: string
  helperType?: string
  ticket?: string
  disk?: RoomSize
  /** What it is to run on, chosen in the owner's own shell. */
  providerId?: string
  /** Of a device's request: the session's id, and what was said yes to. */
  sessionId?: string
  yes?: string[]
}
/** Of a start that isn't typed as one: the ticket of the call it is for, and the model and the kind of helper that call named. */
export interface For {
  ticket?: string
  model?: string
  helperType?: string
  /** The id it is to wait under; it then always goes through the line. */
  waitId?: string
}
export type Started = { ok: true; started: SealedStarted }
export type Queued = { ok: true; queued: SealedQueued }
export type LineRemoval = { ok: true; already: boolean } | { ok: false; why: "gone" | "busy" | "not_yours" }

const stateOf = (w: Waiter): string => (w.waiting.state as { kind: string }).kind
const moreOf = (w: Waiter): More => (isObj(w.more) ? (w.more as More) : {})

export interface LineDeps {
  o: SealedOptions
  records: Records
  entries: Entries
  choosing: Choosing
  placing: Placing
  box: BoxHalf & BoxLooks
  memory: Pick<MemoryRoom, "more" | "take" | "makeRoom" | "makePlace">
}

export class Line {
  readonly #d: LineDeps
  readonly #store: Store
  /** What is held while it is being started, by the id it waits under. */
  readonly #begun = new Map<string, Entry>()
  /** Requests of devices' that are being started: they hold none of the places a command's do. */
  readonly #requests = new Map<string, { since: number }>()
  /** What each of those that wait is held up by. */
  readonly #for = new Map<string, WaitsFor>()
  readonly #pauses = new Map<string, Pause>()
  readonly #followers = new Map<string, Set<Follower>>()
  readonly #removed = new Set<string>()
  /** The whole line waits for Docker. */
  #docker: Pause | null = null
  /** Docker is asked before the next one is given a place: after a server's start, and after anything that may have been Docker's doing. */
  #askDocker = true
  /** Whether entries may begin: only once what still runs was taken up again. */
  #ready = false
  #patientUntil = 0
  /** The line couldn't be written: nothing begins until then. */
  #diskUntil = 0
  #pumping = false
  #again = false
  #cancel = (): void => {}
  #closed = false
  /** Resolves once the one that began last was asked of the box, or never will be. */
  #asked: Promise<void> = Promise.resolve()
  #told = ""
  /** The line waits for Docker now, or no longer does. */
  onWaits: () => void = () => {}
  /** An entry has its session's id, before anything of it is made. A rejection: it isn't made. */
  onNamed: (e: Entry, sessionId: string) => Promise<void> = async () => {}
  /** It runs, or won't. */
  onSettled: (waitId: string | undefined, e: Entry | null, failed: { why: Why; says: string } | null, ticket: string | undefined) => Promise<void> = async () => {}

  constructor(d: LineDeps) {
    this.#d = d
    this.#store = d.o.storage.sealedLine
  }

  get #now(): number {
    return this.#d.o.clock.now()
  }
  #on(): boolean {
    const { settings } = this.#d.o.storage
    return settings.isOn("sealed") && settings.isOn("sealedCommand")
  }
  #off(): string {
    return SAYS.command.off
  }

  // ---- A start

  /** `yes`: typed in the owner's own shell. Nobody else is asked anything here: what isn't theirs to choose is refused. */
  async start(a: Asked, f: For = {}): Promise<Started | Queued | No> {
    const { choosing, box, entries, memory } = this.#d
    if (!this.#on()) return no(69, this.#off(), "turned_off")
    const asker = askerOf(a.startedBy)
    // An agent doesn't choose what costs, nor what anything runs on (TS-170).
    if (a.on !== undefined && asker !== "shell") return no(69, CHOICE_SAYS.notYoursToRunOn, "not_yours_to_choose")
    const on = a.on === undefined ? undefined : this.#d.o.entryNamed?.(a.on) ?? { cannot: SAYS.command.notAnOption("--on") }
    if (on && "cannot" in on) return no(64, on.cannot)
    const v = await choosing.may(a.said, asker, a.folder, on?.providerId)
    if (!v.ok) return v.cause === "internet_off" ? no(69, v.says, "internet_off") : v.cause === "invalid" ? no(64, v.says) : v.cause === "forbidden" ? (v.field === "sealed.browser" ? no(1, v.says) : no(64, v.says)) : no(69, v.says, v.cause)
    const needs = [...v.needs.map((n) => (n.warning ? `${n.says} ${n.warning}` : n.says)), ...(on?.costs !== undefined ? [on.costs] : [])]
    if (needs.length > 0 && !(a.yes && asker === "shell")) return no(64, CHOICE_SAYS.yesFirst(needs.join(" ")), "needs_yes")
    // A preset's folders are the person's own choice, wherever they lie; each as it really is now.
    const reads = v.readFolders.map(realOf)
    const lost = reads.indexOf(null)
    if (lost >= 0) return no(1, SAYS.line.folderGone(v.readFolders[lost]!))
    const { ok: _ok, needs: _needs, onLists: _on, ...chosen } = v
    const minutes = minutesOf(v.minutes)
    const agreed: Agreed = { ...chosen, readFolders: reads as string[], minutes, ...(on ? { providerId: on.providerId } : {}) }
    const asks = await box.asks(a.folder, false)
    if (asks === "own" || asks === "trust") return no(69, asks === "trust" ? SAYS.answers.notTrusted : SAYS.answers.inApp, "answer_in_app")
    const facts = await box.judge({ ...v, readFolders: agreed.readFolders, ...(on ? { providerId: on.providerId } : {}) }, a.folder)
    const folders = [a.folder, ...agreed.readFolders]
    // What can't start for another reason than room is said now, not when its turn comes: only a folder another session has comes free.
    const waits = isRefused(facts) && a.wait && facts.refused.cause === "forbidden" && facts.refused.retry === "later"
    if (isRefused(facts) && !waits) return this.#noFor(facts.refused, agreed, true)
    // An agent waits for this one in place of a helper: it hears at once that there is none, and goes on.
    if (f.ticket !== undefined) {
      const can = await box.ready()
      if (!can.ok) return no(1, can.says)
    }
    const full = await box.full(folders)
    if (full !== null && !a.wait) return no(75, full, "no_room")
    if (!this.#on()) return no(69, this.#off(), "turned_off")
    // Memory is waited for with or without `--wait`, unless it was said that it isn't to be (PROTOCOL §11.10).
    const none = (): boolean => this.waitsForMemory() || this.#d.memory.more() < 1
    if (none() && this.#room() && a.noWait) return no(75, SAYS.room.noMemory, "no_memory")

    // From here to where a place is taken, or the line joined, nothing is awaited.
    if ((this.#room() && none() && !a.noWait) || (full !== null && a.wait)) return this.#join(a, agreed, minutes, f)
    if (a.wait && (f.waitId !== undefined || waits || !this.#room() || (!v.onCopy && this.#isHeld(folders)))) return this.#join(a, agreed, minutes, f)
    if (!this.#room()) {
      const most = this.#places()
      const running = entries.all().filter((e) => e.state === "running").length
      return running >= most || !entries.all().some((e) => e.state === "starting") ? no(75, SAYS.command.taken(entries.held(), most), "places_taken") : no(75, SAYS.command.tryAgain, "try_again")
    }
    const e = entries.take({ startedBy: a.startedBy, folder: a.folder, onCopy: v.onCopy })
    this.#tell()
    const room = memory.take(`c-${randomUUID()}`)
    const bad = await this.#launch(e, { agreed, task: a.task, minutes, ...f }).finally(() => room?.free())
    if (bad) {
      await entries.drop(e)
      this.#tell()
      this.pump()
      if (bad.refused) return this.#noFor(bad.refused, agreed, false)
      if (bad.why === "answer_in_app") return no(69, bad.says, "answer_in_app")
      if (bad.why === "choice_gone") return no(69, bad.says, "not_yours_to_choose")
      return bad.why === "turned_off" || bad.why === "internet_off" ? no(69, bad.says, bad.why) : no(1, bad.says)
    }
    this.#tell()
    return { ok: true, started: this.started(e.ids.at(-1)!) }
  }
  #noFor(r: Refusal, agreed: Agreed, before: boolean): No {
    if (r.cause === "internet_off") return no(69, r.says, "internet_off")
    if (r.cause === "no_room") return no(75, r.says, "no_room")
    if (r.cause === "not_shut") return no(71, CHOICE_SAYS.notShut(agreed.reach), "not_shut")
    return before && (r.cause === "forbidden" || r.cause === "invalid" || r.cause === "folder_gone") ? no(64, r.says) : no(1, r.says)
  }
  /** What `start` prints of one that runs: as its record says, whatever was asked for. */
  started(sessionId: string): SealedStarted {
    const r = this.#d.records.get(sessionId)
    return {
      sessionId, endsAt: r?.endsAt ?? this.#now, ...(r?.less ? { less: r.less as SealedLess } : {}), ...(r?.finish ? { finish: r.finish as SealedFinish } : {}), ...(r?.mayReach ? { mayReach: r.mayReach } : {}), ...(r?.signIn ? { signIn: r.signIn } : {}),
      ...(r?.image ? { image: r.image } : {}), disk: this.#d.o.storage.settings.isolatedRoom(0).disk, ...(r?.disk ? { disk: r.disk as RoomSize } : {}),
    }
  }

  // ---- Places

  #places(): number {
    const l = this.#d.o.storage.settings.limit()
    return l.kind === "up_to" ? l.count : Infinity
  }
  /** One that was told "not now" for so long that others go meanwhile. It is the first again when its time comes. */
  #rests(waitId: string): boolean {
    const p = this.#pauses.get(waitId)
    return p !== undefined && this.#now < p.until && this.#now - p.since >= PATIENT_MS
  }
  /** Those that wait, in their order, without the ones being started. */
  #waiting(): Waiter[] {
    return this.#store.list().filter((w) => stateOf(w) === "waiting" && !this.#begun.has(w.waiting.waitId) && !this.#requests.has(w.waiting.waitId) && !this.#removed.has(w.waiting.waitId))
  }
  /** A place for one that doesn't stand in the line: those that do come first. */
  #room(): boolean {
    return this.#d.entries.held() + this.#waiting().filter((w) => !w.request && this.#for.get(w.waiting.waitId) !== "internet" && !this.#rests(w.waiting.waitId)).length < this.#places()
  }
  #isHeld(folders: readonly string[]): boolean {
    return this.#d.box.held(folders) || this.#d.entries.all().some((e) => e.state === "starting" && !e.onCopy && folders.some((f) => overlaps(f, e.folder)))
  }

  // ---- Joining, and leaving

  async #join(a: Asked, agreed: Agreed, minutes: number, f: For): Promise<Queued | No> {
    const { o, entries } = this.#d
    const more: More = {
      ...(agreed.finish ? { finish: agreed.finish } : {}), ...(agreed.browser ? { browser: true } : {}), ...(agreed.image ? { image: agreed.image } : {}), ...(agreed.preset ? { preset: agreed.preset } : {}),
      ...(agreed.disk ? { disk: agreed.disk } : {}), ...(agreed.providerId !== undefined ? { providerId: agreed.providerId } : {}), ...(agreed.listNames ? { listNames: agreed.listNames } : {}), ...(agreed.projectCode ? { projectCode: agreed.projectCode } : {}), ...(f.model !== undefined ? { model: f.model } : {}), ...(f.helperType !== undefined ? { helperType: f.helperType } : {}), ...(f.ticket !== undefined ? { ticket: f.ticket } : {}),
    }
    const waiting: SealedWaiting = {
      waitId: f.waitId ?? newWaitId(), name: shortText(a.task, NAME_CHARS), folder: a.folder, minutes, onCopy: agreed.onCopy, startedBy: a.startedBy, joinedAt: this.#now, state: { kind: "waiting" }, ...(agreed.less ? { less: agreed.less } : {}),
    }
    const joined = await this.#store.join({ waiting, task: a.task, readFolders: agreed.readFolders, more: more, ...(agreed.mayReach ? { mayReach: agreed.mayReach } : {}) }, LINE_MAX).catch(() => null)
    if (joined === null) return no(1, SAYS.startFailed)
    if (!joined) return no(75, SAYS.command.lineFull(LINE_MAX), "line_full")
    this.#tell()
    const place = this.#placeOf(waiting.waitId)
    const running = entries.held()
    const l = o.storage.settings.limit()
    this.#next()
    const why = this.#for.get(waiting.waitId)
    this.pump()
    return { ok: true, queued: { waitId: waiting.waitId, place, running, ...(l.kind === "up_to" ? { limit: l.count } : {}), ...(waiting.less ? { less: waiting.less } : {}), ...(why === "memory" || why === "room" ? { for: why } : {}) } }
  }
  /** A device's start or picking up for which there wasn't memory (PROTOCOL §11.20). It takes none of the places, and waits in the same order. */
  async join(w: ToWait): Promise<{ waitId: string } | Refused> {
    const had = this.waitsAs(w.sessionId)
    if (had !== undefined) return { waitId: had }
    const { facts: f } = w
    const more: More = { ...(f.finish ? { finish: f.finish } : {}), ...(f.browser ? { browser: true } : {}), ...(f.image ? { image: f.image } : {}), ...(f.disk ? { disk: f.disk } : {}), sessionId: w.sessionId, yes: w.yes }
    const waiting: SealedWaiting = {
      waitId: newWaitId(), name: shortText(w.name, NAME_CHARS), folder: f.folder, ...(f.minutes !== undefined ? { minutes: f.minutes } : {}), onCopy: f.onCopy, startedBy: w.by, joinedAt: this.#now, state: { kind: "waiting", for: "memory" }, ...(f.less ? { less: f.less } : {}),
    }
    const joined = await this.#store.join({ waiting, task: "", readFolders: f.readFolders, more, ...(f.mayReach ? { mayReach: f.mayReach } : {}), request: { type: w.type, deviceId: w.deviceId, fields: w.fields } }, LINE_MAX).catch(() => null)
    if (joined === null) return refuse("server_broke", SAYS.startFailed, "later")
    if (!joined) return refuse("busy", SAYS.command.lineFull(LINE_MAX), "later")
    this.#for.set(waiting.waitId, "memory")
    this.#tell()
    this.pump()
    return { waitId: waiting.waitId }
  }
  waitsAs(sessionId: string): string | undefined {
    return this.#store.list().find((w) => w.request !== undefined && moreOf(w).sessionId === sessionId && stateOf(w) !== "could_not_start" && !this.#removed.has(w.waiting.waitId))?.waiting.waitId
  }
  /** Whether somebody waits for memory already: whoever comes now comes after them. */
  waitsForMemory(): boolean {
    return this.#waiting().some((w) => this.#for.get(w.waiting.waitId) === "memory")
  }
  #placeOf(waitId: string): number {
    return this.#store.list().filter((w) => stateOf(w) !== "could_not_start").findIndex((w) => w.waiting.waitId === waitId) + 1
  }
  has(waitId: string): boolean {
    return this.#store.list().some((w) => w.waiting.waitId === waitId) || this.#removed.has(waitId)
  }

  /** Takes one out of the line. `by` left out: a paired device says so. */
  async remove(waitId: string, by?: StartedBy): Promise<LineRemoval> {
    const w = this.#store.list().find((x) => x.waiting.waitId === waitId)
    if (this.#removed.has(waitId)) return { ok: true, already: true }
    if (!w) return this.#d.entries.of(waitId) ? { ok: false, why: "gone" } : { ok: true, already: true }
    if (by && !this.theirs(w.waiting.startedBy as StartedBy, by)) return { ok: false, why: "not_yours" }
    if (this.#begun.has(waitId) || this.#requests.has(waitId) || stateOf(w) === "starting") return { ok: false, why: "busy" }
    // From this moment on it doesn't begin, however long the disk takes.
    this.#removed.add(waitId)
    if (this.#removed.size > REMOVED_KEPT) this.#removed.delete(this.#removed.values().next().value!)
    try {
      await this.#store.remove(waitId)
    } catch (err) {
      this.#removed.delete(waitId)
      throw err
    }
    this.#over(waitId, "stopped")
    this.#tell()
    this.pump()
    return { ok: true, already: false }
  }
  /** Whoever wanted it has gone: it doesn't begin, or ends. */
  async withdraw(waitId: string): Promise<void> {
    const e = this.#begun.get(waitId) ?? this.#d.entries.of(waitId)
    if (e) {
      e.unwanted = true
      if (e.state === "running") await this.#d.entries.stop(e, "nobody_waited")
    } else await this.remove(waitId)
  }
  /** Whose one is: the owner's own shell may touch any, a session only what it asked for itself. */
  theirs(asked: StartedBy, by: StartedBy): boolean {
    if (by.kind === "computer") return true
    return by.kind === "session" && asked.kind === "session" && this.#newest(asked.sessionId) === this.#newest(by.sessionId)
  }
  /** A session that went on under a new id is the same one. */
  #newest(sessionId: string): string {
    return this.#d.o.sessions.movedTo(sessionId)?.to ?? sessionId
  }

  // ---- Beginning

  /** Begins as many of the line as there are places for, in their order. Called after anything that may free one. */
  pump(): void {
    if (this.#closed || !this.#ready) return
    if (this.#pumping) return void (this.#again = true)
    this.#pumping = true
    void this.#pumpAll().catch(() => {}).finally(() => {
      this.#pumping = false
      if (!this.#again) return
      this.#again = false
      this.pump()
    })
  }
  /** One whose folder another isolated session is changing waits for it in its place. One that was told "not now" keeps those behind it waiting
   *  too, so that the order holds; but not for ever. */
  #next(): Waiter | undefined {
    const now = this.#now
    const { box, choosing, memory, entries } = this.#d
    let next: Waiter | undefined
    /** What holds up the first of them holds up all behind it. */
    let shut: WaitsFor | undefined
    const not = this.#closed || now < this.#diskUntil || (this.#docker !== null && now < this.#docker.until)
    for (const w of this.#waiting()) {
      const { waitId, onCopy, folder } = w.waiting
      const is = (what: WaitsFor): void => this.#waitsFor(waitId, what)
      // It has no place, and holds up nobody (PROTOCOL §11.19).
      if (choosing.waitsForInternet(reachOf(w))) {
        is("internet")
        continue
      }
      if (shut !== undefined || next !== undefined || not) {
        is(shut ?? "place")
        continue
      }
      if (!w.request) {
        if (!this.#on() || entries.held() >= this.#places() || this.#rests(waitId)) {
          is("place")
          continue
        }
        if (now < (this.#pauses.get(waitId)?.until ?? 0)) {
          is(shut = "place")
          continue
        }
        if (!onCopy && this.#isHeld([folder, ...w.readFolders])) {
          is("place")
          continue
        }
      } else if (now < (this.#pauses.get(waitId)?.until ?? 0)) {
        is("place")
        continue
      }
      if (box.low([folder])) is(shut = "room")
      else if (memory.more() < 1) is(shut = "memory")
      else next = w
    }
    return next
  }
  #waitsFor(waitId: string, what: WaitsFor): void {
    if (this.#for.get(waitId) === what) return
    this.#for.set(waitId, what)
    for (const f of this.#followers.get(waitId) ?? []) send(f, { kind: "waiting", at: this.#now, for: what })
    void this.#store.waitsFor(waitId, what).catch(() => {})
  }
  /** What the first of them waits for is made where that costs nobody anything: one whose work is over gives way (DESIGN §10.34). */
  #makeWay(): void {
    const first = (what: WaitsFor): Waiter | undefined => this.#waiting().find((w) => this.#for.get(w.waiting.waitId) === what && !this.#rests(w.waiting.waitId) && !this.#pauses.has(w.waiting.waitId))
    if (first("memory")) return void this.#d.memory.makeRoom()
    const { entries, memory } = this.#d
    const w = first("place")
    if (w && !w.request && this.#on() && entries.held() >= this.#places()) memory.makePlace((r) => r.st.ids.some((id) => entries.of(id)?.state === "running"))
  }
  async #pumpAll(): Promise<void> {
    try {
      for (;;) {
        if (!this.#next()) return
        if (this.#askDocker || this.#docker) {
          const can = await this.#d.box.ready()
          if (!can.ok && (can.why === NO_DOCKER || (can.why !== "turned_off" && this.#now < this.#patientUntil))) return this.#setDocker(pauseAfter(this.#docker, can.says, this.#now))
          this.#askDocker = false
          this.#setDocker(null)
        }
        // Looked for again after what was awaited; counted and taken in one step (TS-2).
        const w = this.#next()
        if (!w) return
        const room = this.#d.memory.take(w.waiting.waitId)
        if (!room) return
        if (w.request) {
          this.#requests.set(w.waiting.waitId, { since: this.#now })
          this.#tell()
          void this.#beginRequest(w, w.request).finally(() => room.free()).finally(() => this.pump())
          continue
        }
        const e = this.#d.entries.take({ startedBy: w.waiting.startedBy as StartedBy, folder: w.waiting.folder, onCopy: w.waiting.onCopy, waitId: w.waiting.waitId })
        this.#begun.set(w.waiting.waitId, e)
        this.#tell()
        void this.#begin(w, e, room)
      }
    } finally {
      this.#makeWay()
      this.#later()
      this.#tell()
    }
  }
  /** Looks again when the first of those that wait for a moment may be tried. Anything else that frees a place calls `pump` itself. */
  #later(): void {
    this.#cancel()
    this.#cancel = () => {}
    const waiting = this.#waiting()
    if (this.#closed || waiting.length === 0) return
    const now = this.#now
    const times = [this.#diskUntil, this.#docker?.until ?? 0, ...waiting.map((w) => this.#pauses.get(w.waiting.waitId)?.until ?? 0)].filter((t) => t > now)
    // What the computer has is looked at again so often while one waits for it (DESIGN §10.34); one that may give way in a while is asked again too.
    if (waiting.some((w) => this.#for.get(w.waiting.waitId) !== "internet")) times.push(now + RETRY_MS)
    if (times.length > 0) this.#cancel = this.#d.o.timer.after(Math.min(...times) - now, () => this.pump())
  }
  #setDocker(p: Pause | null): void {
    const was = this.#docker
    this.#docker = p
    if (was !== p) this.onWaits()
  }
  /** Docker is there again, whoever found out. */
  woken(): void {
    if (this.#docker === null) return
    this.#setDocker(null)
    this.pump()
  }
  get waitsForDocker(): boolean {
    return this.#docker !== null && this.#waiting().length > 0
  }

  /** One of a device's: its request is made again as it was agreed, and judged by what is so now. */
  async #beginRequest(w: Waiter, r: NonNullable<Waiter["request"]>): Promise<void> {
    const { box, placing } = this.#d
    const { waitId } = w.waiting
    const { sessionId = "", yes = [] } = moreOf(w)
    const may = (): boolean => !this.#closed && this.#d.o.storage.settings.isOn("sealed")
    let bad: CouldNot | null = null
    try {
      if (!(await this.#store.starting(waitId, sessionId, this.#now))) return
      const got = await placing.claim(async () => null, () => box.startWaited({ type: r.type, deviceId: r.deviceId, fields: r.fields, sessionId, yes, may }))
      if (!got.ok) bad = !may() ? { why: "turned_off", says: SAYS.line.turnedOff } : this.#couldNotBe(got.refused, agreedOf(w), true)
    } catch {
      bad = { why: "other", says: SAYS.startFailed }
    }
    try {
      if (bad?.forNow) {
        if (!bad.waits) this.#pauses.set(waitId, pauseAfter(this.#pauses.get(waitId), bad.says, this.#now))
        this.#askDocker = true
        await this.#putBack([waitId])
      } else {
        this.#pauses.delete(waitId)
        if (bad) await this.#couldNot(waitId, bad)
        else await this.#store.remove(waitId)
      }
    } catch {
      this.#diskUntil = this.#now + RETRY_MS
    } finally {
      this.#requests.delete(waitId)
      this.#tell()
    }
  }
  async #begin(w: Waiter, e: Entry, room: { free(): void }): Promise<void> {
    const { waitId, minutes } = w.waiting
    const m = moreOf(w)
    // The line's order holds at the box too, however long looking at each folder takes.
    const before = this.#asked
    let asked = (): void => {}
    this.#asked = new Promise<void>((done) => (asked = done))
    const stop = this.#d.o.timer.after(ORDER_MS, asked)
    let bad: CouldNot | null
    try {
      bad = (await this.#stillAgreed(w)) ?? (await this.#launch(e, { agreed: agreedOf(w), task: w.task, minutes: minutes ?? MINUTES_MAX, ...(m.model !== undefined ? { model: m.model } : {}), ...(m.helperType !== undefined ? { helperType: m.helperType } : {}) }, { before, asked }))
    } catch {
      bad = { why: "other", says: SAYS.startFailed }
    }
    // One that couldn't start lets those behind it go only once those before it went.
    void before.then(() => {
      asked()
      stop()
    })
    try {
      await this.#settle(w, e, bad)
    } catch {
      // The disk refuses: the entry stays as it was last written, and nothing more begins for a moment.
      this.#diskUntil = this.#now + RETRY_MS
      if (bad) await this.#d.entries.drop(e)
    } finally {
      room.free()
      this.#begun.delete(waitId)
      this.#tell()
      this.pump()
    }
  }
  async #settle(w: Waiter, e: Entry, bad: CouldNot | null): Promise<void> {
    const { waitId } = w.waiting
    const { ticket } = moreOf(w)
    const { entries } = this.#d
    if (bad?.waits && this.#on() && !e.unwanted) {
      await entries.drop(e)
      return this.#putBack([waitId])
    }
    if (bad?.forNow && !(bad.docker && ticket !== undefined) && this.#on() && !e.unwanted) {
      await entries.drop(e)
      if (bad.docker) this.#setDocker(pauseAfter(this.#docker, bad.says, this.#now))
      else {
        this.#pauses.set(waitId, pauseAfter(this.#pauses.get(waitId), bad.says, this.#now))
        // It may be that Docker went meanwhile: then all of them wait for that, and none is tried.
        if (bad.why !== "asker_gone") this.#askDocker = true
      }
      return this.#putBack([waitId])
    }
    this.#pauses.delete(waitId)
    if (bad) {
      await entries.drop(e)
      if (e.unwanted) {
        await this.#store.remove(waitId)
        this.#over(waitId, "stopped")
        return this.onSettled(waitId, e, { why: "other", says: bad.says }, ticket)
      }
      const said = !this.#on() ? { why: "turned_off" as const, says: SAYS.line.turnedOff } : { why: bad.why, says: bad.says }
      await this.#couldNot(waitId, said)
      return this.onSettled(waitId, e, said, ticket)
    }
    // Its session is on disk as one that runs before its entry goes out of the line.
    for (const f of this.#followers.get(waitId) ?? []) entries.follow(e, f)
    this.#followers.delete(waitId)
    await this.onSettled(waitId, e, null, ticket)
    await this.#store.remove(waitId)
    if (e.unwanted) await entries.stop(e, "nobody_waited")
  }
  /** Back in its place: nothing was made, and it begins under a new id. */
  async #putBack(waitIds: readonly string[]): Promise<void> {
    await this.#store.store.update((d) => {
      for (const w of d.waiting) {
        if (!waitIds.includes(w.waiting.waitId) || stateOf(w) !== "starting") continue
        w.waiting.state = { kind: "waiting" }
        delete w.sessionId
      }
    })
  }

  /** Starts what holds a place. Null: it runs, and that is on disk. */
  async #launch(e: Entry, a: { agreed: Agreed; task: string; minutes: number; model?: string; helperType?: string }, order?: { before: Promise<void>; asked: () => void }): Promise<CouldNot | null> {
    const { box, choosing, placing, entries } = this.#d
    // Whoever asked for it, only the person answers what the agent asks of itself, and only in the app (TS-103, TS-114).
    const asks = await box.asks(e.folder, true)
    if (asks === "not_read") return { why: "not_ready", says: SAYS.answers.notRead, forNow: true }
    if (asks !== null) return { why: "answer_in_app", says: asks === "trust" ? SAYS.answers.notTrusted : order ? SAYS.answers.line : SAYS.answers.inApp }
    const still = await choosing.still(a.agreed, askerOf(e.startedBy), e.folder)
    if (!still.ok) return { why: still.why, says: still.says, ...(still.waits && e.waitId !== undefined ? { forNow: true, waits: "internet" as const } : {}) }
    const facts = await box.judge(allowedOf(a.agreed, still), e.folder)
    if (isRefused(facts)) return this.#couldNotBe(facts.refused, a.agreed, e.waitId !== undefined)
    await order?.before
    // Meanwhile a person may have said no more of these, or whoever asked may be gone.
    if (!this.#on()) return { why: "turned_off", says: this.#off() }
    const asker = e.waitId === undefined ? null : this.#asker(e.startedBy)
    if (asker) return asker
    const by = e.startedBy
    const going = placing.claim((id) => this.#named(e, id), () => box.start({
      facts: { ...facts, task: a.task }, deviceId: by.kind === "device" ? by.deviceId : "computer", by, words: `${SAYS.command.first(a.minutes)}\n\n${a.task}`, may: () => this.#on() && !e.unwanted && !this.#closed, ...(a.model !== undefined ? { model: a.model } : {}),
      ...(a.helperType !== undefined ? { helperType: a.helperType } : {}),
    }))
    order?.asked()
    const r = await going
    if (!r.ok) return r.withdrawn && !this.#on() ? { why: "turned_off", says: this.#off() } : r.withdrawn ? { why: "other", says: SAYS.startFailed, withdrawn: true } : this.#couldNotBe(r.refused, a.agreed, e.waitId !== undefined)
    // One that reaches or works in anything else than was agreed isn't let go on, whoever started it (TS-8, TS-47).
    if (e.state !== "ended" && !box.asAgreed(r.sessionId, facts)) {
      await box.end(r.sessionId, "broke")
      return { why: "other", says: SAYS.startFailed }
    }
    entries.runs(e)
    return null
  }
  async #named(e: Entry, sessionId: string): Promise<Refused | null> {
    try {
      if (e.waitId !== undefined && !(await this.#store.starting(e.waitId, sessionId, this.#now))) return { refused: { cause: "gone", says: SAYS.startFailed, retry: "no" } }
      await this.#d.entries.named(e, sessionId)
      await this.onNamed(e, sessionId)
      return null
    } catch {
      return { refused: { cause: "server_broke", says: SAYS.startFailed, retry: "later" } }
    }
  }
  #couldNotBe(r: Refusal, agreed: Agreed, waited: boolean): CouldNot {
    // The switch went off in this very moment: it stays, and goes once that is on again (SAFETY TS-154).
    if (r.cause === "internet_off") return { why: "internet_off", says: r.says, refused: r, ...(waited ? { forNow: true, waits: "internet" as const } : {}) }
    if (r.cause === "needs_trust") return { why: "answer_in_app", says: SAYS.answers.line, refused: r }
    if (r.cause === "not_shut") return { why: "not_shut", says: CHOICE_SAYS.lineNotShut(agreed.reach), refused: r }
    const later = r.retry === "later" || r.retry === "now"
    // A folder that another session has comes free; one forbidden for any other reason doesn't.
    const good = NO_USE_WAITING.has(r.cause) && !(r.cause === "forbidden" && later)
    const forNow = waited && !good && (later || this.#now < this.#patientUntil)
    return { why: r.cause === "folder_gone" ? "folder_gone" : r.cause === "machine_cannot" ? "not_ready" : "other", says: r.says, refused: r, ...(forNow ? { forNow: true } : {}) }
  }

  /** Everything that was agreed when it joined, looked at again now that its turn came (TS-3); what may be chosen is judged right before it starts. */
  async #stillAgreed(w: Waiter): Promise<CouldNot | null> {
    const { box, o } = this.#d
    if (!this.#on()) return { why: "turned_off", says: SAYS.line.turnedOff }
    const asker = this.#asker(w.waiting.startedBy as StartedBy)
    if (asker) return asker
    const can = await box.ready()
    if (!can.ok) return { why: "not_ready", says: can.says, ...(can.why === NO_DOCKER ? { forNow: true, docker: true } : this.#now < this.#patientUntil ? { forNow: true } : {}) }
    const { folder } = w.waiting
    for (const f of [folder, ...w.readFolders]) {
      const real = realOf(f)
      if (real === null) return { why: "folder_gone", says: SAYS.line.folderGone(f) }
      if (real !== f) return { why: "other", says: SAYS.line.folderOther(f) }
    }
    // What a preset gave to read may lie outside the projects.
    const outside = [folder, ...(moreOf(w).preset ? [] : w.readFolders)].find((f) => inProjects(f, projectsOf(o)) === null)
    return outside === undefined ? null : { why: "other", says: SAYS.command.notInProject(outside, projectsOf(o)) }
  }
  /** Whether whoever asked for one that waits is still there (TS-3). */
  #asker(by: StartedBy): CouldNot | null {
    const { o } = this.#d
    if (by.kind !== "session" || o.sessions.get(this.#newest(by.sessionId)) || o.askerThere(by.sessionId)) return null
    return this.#now < this.#patientUntil ? { why: "asker_gone", says: SAYS.line.askerNotKnown, forNow: true } : { why: "asker_gone", says: SAYS.line.askerGone }
  }

  async #couldNot(waitId: string, x: { why: Why; says: string }): Promise<void> {
    this.#pauses.delete(waitId)
    // With a removed device the storage has ended it already, and says why.
    const was = this.#store.list().find((w) => w.waiting.waitId === waitId)
    if (!was || stateOf(was) !== "could_not_start") await this.#store.couldNotStart(waitId, x.why, fit(clean(x.says).text, SAYS_CHARS), this.#now)
    this.#over(waitId, "failed")
  }
  /** Whoever follows one that never became a session is told that nothing came of it: nothing ran, so nothing was left. */
  #over(waitId: string, how: "failed" | "stopped"): void {
    for (const f of this.#followers.get(waitId) ?? []) send(f, this.#never(how))
    this.#followers.delete(waitId)
  }
  #never(how: "failed" | "stopped") {
    const at = this.#now
    const look = { kind: "nothing_found" as const, at }
    return { kind: "ended" as const, at, how, look, exitCode: exitCodeOf(how, look) }
  }

  // ---- What it is told

  /**
   * The server started, and what still runs was taken up again: an entry cut off while it began is one session, or none yet. `isThere`: a
   * session of this id has a record. The others get their place back.
   */
  async recover(isThere: (sessionId: string) => boolean): Promise<void> {
    const cut = this.#store.list().filter((w) => stateOf(w) === "starting")
    const { box } = this.#d
    // A request's is there when it runs: its first words go in after that. A record without that is one that broke off, which a person has to know.
    for (const w of cut) if (w.request?.type === "session.start" && isThere(w.sessionId!) && !box.isUp(w.sessionId!)) await this.#couldNot(w.waiting.waitId, { why: "other", says: SAYS.startFailed })
    const there = cut.filter((w) => w.sessionId !== undefined && (w.request ? box.isUp(w.sessionId) : isThere(w.sessionId)))
    for (const w of there) {
      if (w.request) continue
      await this.#d.entries.adopt({ sessionId: w.sessionId!, waitId: w.waiting.waitId, startedBy: w.waiting.startedBy as StartedBy, startedAt: (w.waiting.state as { since: number }).since })
      const { ticket } = moreOf(w)
      if (ticket !== undefined) await this.onSettled(w.waiting.waitId, this.#d.entries.of(w.sessionId!)!, null, ticket)
    }
    await this.#store.existing(there.map((w) => w.sessionId!))
    await this.#putBack(cut.map((w) => w.waiting.waitId))
    if (this.#closed) return
    this.#ready = true
    this.#patientUntil = this.#now + PATIENT_MS
    await this.switched()
  }
  /** A switch or the limit changed, a device was removed: with starting by command off nothing that waits is agreed any more (TS-3). */
  async switched(): Promise<void> {
    const { settings } = this.#d.o.storage
    if (this.#ready) {
      for (const w of this.#waiting()) {
        if (w.request ? settings.isOn("sealed") : this.#on()) continue
        await this.#couldNot(w.waiting.waitId, { why: "turned_off", says: SAYS.line.turnedOff })
        const { ticket } = moreOf(w)
        if (ticket !== undefined) await this.onSettled(w.waiting.waitId, null, { why: "turned_off", says: SAYS.line.turnedOff }, ticket)
      }
    }
    for (const w of this.#store.list()) if (stateOf(w) === "could_not_start" && this.#followers.has(w.waiting.waitId)) this.#over(w.waiting.waitId, "failed")
    this.#tell()
    this.pump()
  }

  state(): SealedLineState {
    let place = 0
    const failed = (w: Waiter): number => (stateOf(w) === "could_not_start" ? 1 : 0)
    return {
      running: this.#d.entries.held(),
      // Those that couldn't start come last.
      waiting: this.#store.list().filter((w) => !this.#removed.has(w.waiting.waitId)).sort((a, b) => failed(a) - failed(b)).map((w) => {
        const { place: _p, ...s } = w.waiting
        const since = this.#begun.get(s.waitId)?.startedAt ?? this.#requests.get(s.waitId)?.since
        if (stateOf(w) === "could_not_start") return s
        const what = this.#for.get(s.waitId) ?? (w.waiting.state as { for?: WaitsFor }).for
        if (stateOf(w) === "waiting" && since === undefined && what === "internet") return { ...s, state: { kind: "waiting" as const, for: what } }
        return { ...s, place: ++place, ...(stateOf(w) !== "waiting" ? {} : since !== undefined ? { state: { kind: "starting" as const, since } } : what !== undefined ? { state: { kind: "waiting" as const, for: what } } : {}) }
      }),
    }
  }
  /** Tells how many run and who waits, when that changed. */
  #tell(): void {
    if (this.#closed) return
    const l = this.state()
    const text = JSON.stringify(l)
    if (text === this.#told) return
    this.#told = text
    this.#d.o.picture.setSealedLine(l)
  }
  /** What holds a place is other than before: said, and the next one goes. */
  freed(): void {
    this.#tell()
    this.pump()
  }

  /** One that couldn't start is listed for a day: whatever is written to the line's file takes older ones out. */
  async tidy(): Promise<void> {
    const old = (w: Waiter): boolean => {
      const { kind, at } = w.waiting.state as { kind: string; at?: number }
      return kind === "could_not_start" && this.#now - at! >= COULD_NOT_START_KEPT_MS
    }
    if (this.#closed || !this.#store.list().some(old)) return
    await this.#store.store.committer.rewrite()
    this.#tell()
  }

  // ---- One that waits, as a command sees it

  follow(waitId: string, on: Follower): (() => void) | null {
    const w = this.#store.list().find((x) => x.waiting.waitId === waitId)
    if (!w || this.#removed.has(waitId)) return null
    if (stateOf(w) === "could_not_start") {
      send(on, this.#never("failed"))
      return () => {}
    }
    send(on, { kind: "waiting", at: this.#now, for: this.#for.get(waitId) ?? "place" })
    const all = this.#followers.get(waitId) ?? new Set()
    this.#followers.set(waitId, all.add(on))
    return () => {
      all.delete(on)
      this.#d.entries.of(waitId)?.followers.delete(on)
    }
  }
  view(waitId: string): CommandSession | null {
    const w = this.#store.list().find((x) => x.waiting.waitId === waitId)
    if (!w || this.#removed.has(waitId)) return null
    const s = w.waiting.state as { kind: string; says?: string }
    const failed = s.kind === "could_not_start"
    const begun = this.#begun.has(waitId) || this.#requests.has(waitId) || s.kind === "starting"
    const p = begun ? undefined : (this.#docker ?? this.#pauses.get(waitId))
    return {
      sessionId: waitId, state: failed ? "ended" : begun ? "starting" : "waiting", folder: w.waiting.folder, startedBy: w.waiting.startedBy as StartedBy, startedAt: w.waiting.joinedAt, waitId,
      ...(w.waiting.less ? { less: w.waiting.less as SealedLess } : {}),
      ...(failed ? { how: "failed" as const, exitCode: 1, ...(s.says !== undefined ? { says: s.says } : {}) } : { waitingFor: this.#for.get(waitId) ?? "place", place: this.#placeOf(waitId), ...(p ? { says: fit(clean(SAYS.line.triedAgain(p.says, p.until - this.#now)).text, SAYS_CHARS) } : {}) }),
    }
  }
  /** Whether isolated sessions this one asked for still wait, begin or run. */
  hasOwn(ids: readonly string[]): boolean {
    const its = (by: unknown): boolean => isObj(by) && by.kind === "session" && ids.includes(by.sessionId as string)
    return this.#d.entries.all().some((e) => e.state !== "ended" && its(e.startedBy)) || this.#waiting().some((w) => its(w.waiting.startedBy))
  }

  /** The server stops: nothing more begins, and what waits is on disk. */
  close(): void {
    this.#closed = true
    this.#cancel()
  }
}

export const newWaitId = (): string => `wait-${randomUUID()}`
const reachOf = (w: Waiter): Agreed["reach"] => ((w.waiting.less as SealedLess | undefined)?.network ?? "internet_only") as Agreed["reach"]
const projectsOf = (o: SealedOptions): string => o.storage.settings.get().projectsFolder

/** Until when the next try waits: soon at first, then twice as long each time. */
function pauseAfter(was: Pause | null | undefined, says: string, now: number): Pause {
  const since = was?.since ?? now
  const slow = now - since < PATIENT_MS ? 0 : (was?.slow ?? 0) + 1
  return { since, slow, until: now + Math.min(RETRY_MOST_MS, RETRY_MS * 2 ** slow), says }
}

/** What was agreed for one that waits, for looking at it again when its turn comes. */
function agreedOf(w: Waiter): Agreed {
  const { model: _m, ticket: _t, helperType: _h, sessionId: _s, yes: _y, ...more } = moreOf(w)
  const less = w.waiting.less as SealedLess | undefined
  return {
    reach: reachOf(w), ...(less ? { less } : {}), readFolders: w.readFolders, onCopy: w.waiting.onCopy, ...(w.waiting.minutes !== undefined ? { minutes: w.waiting.minutes } : {}), ...more, ...(w.mayReach ? { mayReach: w.mayReach } : {}),
  }
}
/** The same as the judge says it of a start, with the places as they are now. */
const allowedOf = (a: Agreed, now: { mayReach?: string[]; onLists?: string[] }): Allowed => {
  const { mayReach: _was, ...rest } = a
  return { ...rest, ok: true, needs: [], finish: a.finish ?? FINISH_AS_EVER, browser: a.browser ?? false, ...(now.mayReach ? { mayReach: now.mayReach, onLists: now.onLists ?? [] } : {}) }
}
