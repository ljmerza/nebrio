/**
 * An isolated session while it runs: its hooks and its door, the looks at its network and its disk, its end by time or after its last word,
 * and more time. Ends it by `Ends` alone. What a session does is told to whoever stands above by the four hooks at the top.
 */
import path from "node:path"
import { makeSpec } from "./spec.ts"
import { admits, CHILD_HEAD_MAX, noteEvent } from "./admit.ts"
import { isTimeUp, minutesInAll, type Cards } from "./card.ts"
import { CHOICE_SAYS } from "./choice-words.ts"
import { devOfPid, Isolated, shareNow, type DoorState } from "./door/isolated.ts"
import { narrow } from "./door/maker.ts"
import type { Ends } from "./end.ts"
import type { OverBecause } from "./halves.ts"
import { hookTarget, openHookSocket } from "./hooks.ts"
import { LastWord, type LastWordOptions } from "./last-word.ts"
import { loadNow } from "./machine.ts"
import { groupMemory, type Stops } from "./memory.ts"
import { conversationPath } from "./mirror.ts"
import { askCounter } from "./own-count.ts"
import { HOSTS_OF } from "./package-fetch.ts"
import { isPast, largest, limitOf, neverBelow, ROOM_MARKS, shareOf } from "./room.ts"
import { RoomWatch, type Counted, type RoomEnd, type Watched } from "./room-watch.ts"
import { changes, nowId, type Run } from "./run.ts"
import type { Side } from "./side.ts"
import { visible, type Json } from "./util.ts"
import { FINISH_AS_EVER, HOME_ADDRESS_AGAIN_MS, MINUTE_MS, MORE_TIME_MOST_MINUTES, NETWORK_LOOK_MS, WORD_BEFORE_END_MS } from "./values.ts"
import { SAYS } from "./words.ts"

/** What lies in the agent's folder is copied out, and an end that failed tried again: the conversation is never further behind than this. */
const TICK_MS = 2_000
/** The memory of each is looked at every so many looks: a build that runs out of it does so in seconds. */
const MEMORY_LOOKS = 5
/** So soon after a program in there was ended for want of memory the agent's own end is that one's. */
const STOPPED_JUST_NOW_MS = 10_000
/** What the kernel calls the agents' own programs. */
const AGENTS: ReadonlySet<string> = new Set(["claude", "node", "codex"])
/** Less than this part of a GB more or less isn't written down, nor told to every phone. */
const WRITTEN_STEP = 1 / 20
/** Docker's events end with Docker, or after a day; listened to again after this. The looks go on meanwhile. */
const EVENTS_AGAIN_MS = 5_000
const EVENTS_MS = 24 * 3600_000
/** Addresses and ports the look tries from inside: the server's on each of this computer's addresses, as many as fit into its twenty seconds. */
const HOSTS_TRIED = 12

export type MoreTime = { ok: true; endsAt: number; moreMinutes: number } | { ok: false; cause: "stale" | "forbidden" | "gone" | "invalid" | "server_broke"; says: string }

export class Watching {
  readonly #s: Side
  readonly #ends: Ends
  readonly #cards: Cards
  /** Whether something of it is open that its card doesn't show. */
  alsoOpen: (r: Run) => boolean = () => false
  /** Whether words may be typed to it now, by what is known above. Undefined: nothing is known. */
  hears: (sessionId: string) => boolean | undefined = () => undefined
  /** It goes by another id now. */
  moved: (ids: readonly string[]) => void = () => {}
  /** It has a container: a new one, or one that was picked up. */
  begun: (sessionId: string) => void = () => {}
  /** One began to wait for the person, or does so no more: another may have its place. */
  waitsChanged: (sessionId: string) => void = () => {}
  /** It ends by itself at another time than was said, or for another reason: said before it ends. */
  hooked: (sessionId: string, ev: Json) => void = () => {}

  #hearing: AbortController | null = null
  #share = 4
  #sharedAt: number
  #homeAt: number
  #ticking = false
  readonly #stopTick: () => void
  /** What each writes, and what the computer keeps for itself. */
  readonly room: RoomWatch
  #looks = 0
  readonly #stopLooks: () => void
  #givingTime: Promise<unknown> = Promise.resolve()

  /** What a server that started while Docker was away has still to find. */
  stillToFind: () => Promise<void> = async () => {}

  constructor(s: Side, ends: Ends, cards: Cards) {
    this.#s = s
    this.#ends = ends
    this.#cards = cards
    this.#sharedAt = this.#homeAt = s.m.o.clock.now()
    const one = (id: string, what: (r: Run) => void): void => {
      const r = s.runs.of(id)
      if (r) what(r)
    }
    this.room = new RoomWatch({
      numbers: s.m.room, statfs: s.m.statfs, ask: s.m.o.askCounter ?? askCounter, clock: s.m.o.clock, away: () => s.m.away, shared: () => s.m.shared(),
      acts: {
        hold: async (id) => (await s.runs.of(id)?.isolated?.still(true)) ?? false, proceedWith: async (id) => void (await s.runs.of(id)?.isolated?.still(false)),
        end: (id, why) => one(id, (r) => this.#roomEnds(r, why)), counted: (id, now) => one(id, (r) => this.#counted(r, now)), renew: (id) => one(id, (r) => void r.isolated?.countAnew()),
      },
    })
    s.m.inside = () => s.runs.all().map((r) => this.room.last(r.st.sessionId)?.count.memory).find((x) => x != null) ?? null
    this.#stopLooks = s.m.o.timer.every(s.m.room.everyMs, () => this.#look())
    ends.outOfMemory = (r) => this.#outOfMemory(r)
    ends.onGone = (r) => {
      this.room.drop(r.st.sessionId)
      this.#hearNoMore()
    }
    this.#stopTick = s.m.o.timer.every(s.m.o.tickMs ?? TICK_MS, () => this.#tick())
  }

  // ---- Its door and its hooks

  /** The container of a run and its door, as its state on disk says; the same for one that is made and one that goes on. */
  isolate(r: Run, key: () => { name: string; value: string } | null, goesOn = false): Isolated {
    const { m, runs } = this.#s
    const { o } = m
    const { st } = r
    const hosts = ["127.0.0.1", ...(m.ownAddresses() ?? []).filter((a) => /^\d+(\.\d+){3}$/.test(a) && !a.startsWith("127."))].flatMap((a) => o.serverPorts.map((p): [string, number] => [a, p])).slice(0, HOSTS_TRIED)
    return new Isolated({
      spec: makeSpec(this.#s, r), state: st.door, tag: m.tag, dir: r.dir, clock: o.clock, timer: o.timer, docker: (args, ms) => m.ask(args, ms), failed: (step) => m.report({ kind: "docker_failed", step }),
      signIn: key, own: () => m.own(), ...(o.net ? { net: o.net } : {}), hosts, turn: m.turn, unlisted: m.unlisted, before: () => runs.reachedBefore(st), devOf: o.devOf ?? devOfPid,
      counted: () => {
        this.#cards.changed(runs.recordId(st))
        void runs.note(r, runs.countInto(r)).catch(() => {})
      },
      broke: (says, memory) => (memory ? this.ends(r, "memory_used_up") : this.broke(r, says)), packages: r.packages ?? undefined, refusal: (rule, times) => m.report({ kind: "maker_refused", rule, times }),
    }, goesOn)
  }
  /** The hosts packages may be fetched from for this session: none without internet, else those on its list. */
  mayFetchFrom(door: DoorState): string[] {
    const hosts = Object.values(HOSTS_OF).flatMap((h) => [h.ask, h.files])
    return door.kind === "maker_only" ? [] : narrow(door.kind) ? hosts.filter((h) => door.mayReach.includes(h)) : hosts
  }

  async openSocket(r: Run): Promise<void> {
    const { m, runs } = this.#s
    const { o } = m
    const dir = runs.sockDir(r)
    if (dir === null) throw new Error("no folder for its sockets")
    const ids = r.taken = new Set(r.st.ids)
    r.socket = await openHookSocket({
      path: path.join(dir, "hooks.sock"), secret: r.st.secret, ids,
      knownElsewhere: (id) => runs.all().some((x) => x !== r && x.st.ids.includes(id)) || o.knownElsewhere(id),
      admit: (id, ev) => admits(r.admit, id, ev, { ids, now: o.clock.now(), readChild: (child) => runs.headOf(r, child, CHILD_HEAD_MAX) }),
      took: (id) => this.#now(r, id),
      facts: (id) => ({ cwd: r.st.cwd, transcriptPath: conversationPath(runs.conversationsOf(id), r.st.cwd, id) }),
      saw: (id, ev) => {
        noteEvent(r.admit, id, ev, ids, o.clock.now())
        this.#turn(r, ev)
        this.#heard(r)
        r.finish?.hook(ev)
        this.hooked(id, ev)
        // It finds itself signed out: whether the box is, is asked at once, so the others are told too (DESIGN §10.21).
        if (r.st.door.signIn === "box" && !r.st.codex && ev.hook_event_name === "StopFailure" && ev.error === "authentication_failed") void m.box.look(true)
        runs.sync(r)
      },
      add: (_id, ev) => r.word?.add(ev) ?? r.tells[0]?.add(ev) ?? null,
      target: () => hookTarget(o.claudeSettings()),
      refused: (why) => m.report({ kind: "hook_refused", why }),
    })
  }
  /** Its agent works: it waits for nobody's rules any more. */
  #heard(r: Run): void {
    if (!r.asksRules) return
    r.asksRules = false
    this.#s.m.statusChanged()
  }
  /** Whether a turn goes on, by its own hooks. A helper's end is none of the turn's. */
  #turn(r: Run, ev: Json): void {
    const n = ev.hook_event_name
    if (n === "Stop" || n === "StopFailure" || n === "SessionStart") r.works = false
    else if (n === "UserPromptSubmit" || n === "PreToolUse" || n === "PostToolUse") r.works = true
  }

  // ---- It goes by another id

  /** The starting piece wrote the record of the new one. */
  async follow(from: string, to: string): Promise<void> {
    const { runs, records } = this.#s
    await records.know(to)
    const r = runs.of(from)
    if (!r) return
    if (from !== to) this.#now(r, to)
    // The word before its end was given while its record went over: neither one or only the old one has it.
    const { endTold } = r
    if (endTold !== undefined && records.get(to)?.endToldAt === undefined) await runs.note(r, (d) => void (d.endToldAt = endTold))
  }
  #now(r: Run, id: string): void {
    r.taken.add(id)
    if (!r.st.ids.includes(id)) r.st.ids.push(id)
    this.#s.runs.save(r)
    this.moved(r.st.ids)
    this.#cards.changed(id)
  }

  // ---- From its start to its end

  /** It runs: `made` just now, or found by a server that started again. */
  begin(r: Run, made: boolean): void {
    if (made) this.begun(r.st.sessionId)
    const id = nowId(r.st)
    r.isolated?.watch()
    this.#listen()
    this.room.add(r.st.sessionId, this.#watched(r))
    // One that stood still when its server went is looked at anew before it stands still again.
    if (!made) void r.isolated?.still(false)
    const { m } = this.#s
    const { o } = m
    this.#lastWord(r)
    r.finish = this.#s.makeFinish({
      clock: o.clock, timer: o.timer, finish: this.#s.runs.record(r)?.finish ?? FINISH_AS_EVER, card: () => o.sessions.get(nowId(r.st))?.summary, alsoOpen: () => this.alsoOpen(r),
      changed: () => this.#cards.changed(nowId(r.st)), over: () => this.ends(r, "finished"),
    })
    if (!made) r.finish.look()
    // Beside its first words: what is kept is there in a moment, the rest as it comes.
    void r.packages?.fill().catch(() => {})
    this.#cards.began(id)
    // Counted just before its first word: its card says so at once.
    const first = this.room.last(r.st.sessionId)
    if (made && first) this.#counted(r, first)
    if (r.asksRules) m.statusChanged()
  }
  /** One that still runs ends now, by itself. */
  ends(r: Run, by: OverBecause): void {
    if (r.ending || r.st.phase !== "running" || this.#s.m.stopped) return
    void this.#ends.end(r, by)
  }
  /** It can't go on: its door is shut already. */
  broke(r: Run, says: string): void {
    if (this.#s.m.stopped || r.ending || r.st.phase !== "running") return
    this.#s.m.report({ kind: "isolated_broke" })
    r.st.says = says
    this.ends(r, "broke")
  }

  /** The word ten minutes before its end; none for one that has no longer than that in all. */
  #lastWord(r: Run): void {
    const { m, runs } = this.#s
    const { o } = m
    r.word?.stop()
    r.word = null
    const rec = runs.record(r)
    if (rec?.endsAt === undefined || rec.endToldAt !== undefined || rec.waitsSince !== undefined || minutesInAll(r, rec.endsAt, rec.waitedMs) * MINUTE_MS <= WORD_BEFORE_END_MS) return
    r.word = new LastWord({
      clock: o.clock, timer: o.timer, endsAt: rec.endsAt, words: SAYS.command.tenLeft,
      ...this.#typing(r),
      told: () => {
        const at = r.endTold = o.clock.now()
        void runs.note(r, (d) => void (d.endToldAt = at)).catch(() => {})
      },
    })
  }

  /**
   * More time (TS-68). One after the other: of two at once the second finds another end than it saw. On disk before it is answered.
   * `seen`: the end the person saw; a command names none.
   */
  more(id: string, most: number, minutes: number, seen?: number): Promise<MoreTime> {
    const given = this.#givingTime.then(() => this.#more(id, most, minutes, seen))
    this.#givingTime = given.catch(() => {})
    return given
  }
  async #more(id: string, most: number, minutes: number, seen: number | undefined): Promise<MoreTime> {
    const { m, runs } = this.#s
    const no = (cause: Extract<MoreTime, { ok: false }>["cause"], says: string): MoreTime => ({ ok: false, cause, says })
    const r = runs.of(id)
    const now = m.o.clock.now()
    const rec = r && runs.record(r)
    const endsAt = rec?.endsAt
    if (!r || r.ending || r.st.phase !== "running" || isTimeUp(rec, now)) return no("gone", CHOICE_SAYS.moreTime.ended)
    if (endsAt === undefined) return no("invalid", CHOICE_SAYS.moreTime.noEnd)
    if (seen !== undefined && seen !== endsAt) return no("stale", CHOICE_SAYS.moreTime.stale(endsAt))
    const had = minutesInAll(r, endsAt, rec!.waitedMs)
    const more = Math.min(minutes, most - had)
    if (more <= 0) return no("forbidden", most < MORE_TIME_MOST_MINUTES ? CHOICE_SAYS.moreTime.agentsMost(most) : CHOICE_SAYS.moreTime.most)
    const then = endsAt + more * MINUTE_MS
    delete r.endTold
    try {
      await runs.note(r, (d) => {
        d.endsAt = then
        delete d.endToldAt
      })
    } catch {
      return no("server_broke", SAYS.notKept)
    }
    // The word ten minutes before the end comes again, before the new one.
    if (r.st.phase === "running") this.#lastWord(r)
    this.#cards.changed(runs.recordId(r.st))
    // Of one that waits for the person: when it would end if it had its answer now.
    return { ok: true, endsAt: then + (rec!.waitsSince === undefined ? 0 : Math.max(0, now - rec!.waitsSince)), moreMinutes: Math.max(0, MORE_TIME_MOST_MINUTES - had - more) }
  }

  /** Words are about to go to it: until they are there it isn't ended for being done. */
  mayTell(id: string): { ok: true } | { ok: false; says: string } {
    const { runs, records } = this.#s
    const r = runs.of(id)
    // One that was isolated and has no run any more has ended; one that is being made or brought back takes them.
    if (!r && (records.get(id) === undefined || [...runs.preparing].some((p) => p.sessionId === id))) return { ok: true }
    if (!r || r.ending || r.st.phase !== "running") return { ok: false, says: CHOICE_SAYS.endedMeanwhile }
    r.finish?.coming()
    return { ok: true }
  }

  // ---- Its room, its memory and its end by time

  /** What is watched of one: by its record, whichever id that stands under now. */
  #watched(r: Run): Watched {
    const { m, runs } = this.#s
    const folders = changes(r.st)
    const rec = () => runs.record(r)
    return {
      dir: r.dir, folders, works: () => r.works, limit: () => limitOf(m.diskOf(rec()), m.room),
      before: (count) => {
        const known = [...(rec()?.before ?? []), ...r.before]
        // A copy counts whole; any other folder from what lay in it when it was first counted, also for one that an older server began.
        const fresh = count === undefined ? [] : folders.flatMap((folder, i) => (i === 0 && r.st.copyOf !== undefined) || known.some((b) => b.folder === folder) ? [] : [{ folder, bytes: count.work[i]![0], files: count.work[i]![1] }])
        if (fresh.length > 0) {
          r.before.push(...fresh)
          void runs.note(r, (d) => void (d.before = [...(d.before ?? []), ...fresh])).catch(() => this.#s.m.report({ kind: "not_written", what: "record" }))
        }
        return [...known, ...fresh]
      },
    }
  }
  /** Counted before its first word; false: it couldn't be by then, so nobody would see what it writes. */
  async counts(r: Run, ms: number): Promise<{ past: boolean } | null> {
    const w = this.#watched(r)
    const c = await this.room.first(r.st.sessionId, w, ms)
    return c && { past: isPast(c.count, c.used, w.limit()) }
  }

  /** Every second. Whether its time is up is looked at here, so that no timer has to be right over hours. */
  #look(): void {
    const { m, runs } = this.#s
    if (m.stopped) return
    this.#looks++
    for (const r of runs.all()) {
      if (r.st.phase !== "running" || r.ending) {
        this.room.ending(r.st.sessionId)
        continue
      }
      this.#standsStill(r)
      if (!r.standsStill && isTimeUp(runs.record(r), m.o.clock.now())) this.ends(r, "time_up")
      // Without it nobody could take this session up again, and its door and hooks are gone with it.
      else if (!runs.isKept(r)) {
        r.st.bare = true
        this.broke(r, SAYS.runLost)
      } else if (this.#looks % MEMORY_LOOKS === 0) this.#memory(r)
    }
    this.room.look()
  }

  /**
   * While it waits for the person its time stands still (PROTOCOL §11.1): nobody is to lose what is being worked at because they were away. By its card:
   * a question of the agent's or a menu that is open. A question it ended its turn with doesn't hold it: its work is done, and words bring it back.
   * What isn't known changes nothing. On disk, so that a server that starts again counts as this one does.
   */
  #standsStill(r: Run): void {
    const { m, runs } = this.#s
    const rec = runs.record(r)
    const card = m.o.sessions.get(nowId(r.st))?.summary
    if (rec?.endsAt === undefined || !card) return
    const state = card.state as { kind?: unknown; by?: unknown }
    const waits = state.kind === "asks_you" && state.by !== "question_in_words"
    const now = m.o.clock.now()
    r.standsStill = waits
    if (waits === (rec.waitsSince !== undefined) || r.stilling) return
    r.stilling = true
    if (waits) r.word?.stop()
    void runs.note(r, (d) => {
      if (waits) return void (d.waitsSince = now)
      const waited = Math.max(0, now - (d.waitsSince ?? now))
      delete d.waitsSince
      d.waitedMs = (d.waitedMs ?? 0) + waited
      d.endsAt = d.endsAt! + waited
    }).catch(() => m.report({ kind: "not_written", what: "record" })).finally(() => {
      r.stilling = false
      if (!waits && r.st.phase === "running" && !r.ending) this.#lastWord(r)
      this.#cards.changed(nowId(r.st))
      this.waitsChanged(nowId(r.st))
    })
  }

  #counted(r: Run, now: Counted): void {
    const { m, runs } = this.#s
    const rec = runs.record(r)
    const size = m.diskOf(rec)
    const limit = limitOf(size, m.room)
    const { used } = now
    const took = shareOf(used, limit)
    const told = rec?.roomToldAt ?? 0
    // Said again only when it had come well below in between: by what it deleted, or by a larger size.
    const level: 0 | (typeof ROOM_MARKS)[number] = ROOM_MARKS.find((mark) => took * 100 >= mark) ?? 0
    const back = told > 0 && took < told / 100 - 0.1
    const fresh = level > (back ? 0 : told)
    const last = rec?.written
    const step = Math.max(m.room.gb * WRITTEN_STEP, (limit?.bytes ?? 0) / 100)
    // What it is ended for is always written: whether it may go on is judged by that.
    if (!fresh && !back && !isPast(now.count, used, limit) && last && Math.abs(last.bytes - used.bytes) < step) return
    r.most = largest(now.count.most, used.bytes, (place, where) => this.#called(r, place, where))
    void runs.note(r, (d) => {
      d.written = { ...used, at: now.at }
      if (fresh && level !== 0) d.roomToldAt = level
      else if (back) delete d.roomToldAt
    }).catch(() => m.report({ kind: "not_written", what: "record" })).then(() => this.#cards.changed(nowId(r.st)))
    if (fresh && limit !== null && size.kind === "up_to") {
      this.tell(r, used.bytes / limit.bytes >= used.files / limit.files ? SAYS.room.near(used.bytes, size.gb, r.most) : SAYS.room.nearFiles(used.files, limit.files))
    }
  }
  /** What a place the counter names is called on the card and to the session: its own names, on one line. */
  #called(r: Run, place: string, where: string): string | undefined {
    const { places } = SAYS.room
    if (place.startsWith("own")) return places.own
    if (place.startsWith("also")) return !r.st.codex && place === "also0" ? places.conversations : places.stores
    const i = Number(place.slice("work".length))
    const folder = changes(r.st)[i]
    return folder === undefined ? undefined : visible(i === 0 ? where || places.folder : where === "" ? folder : `${folder}/${where}`)
  }
  #roomEnds(r: Run, why: RoomEnd): void {
    const { m } = this.#s
    m.report({ kind: "room", why })
    if (why === "room_used_up" || why === "computer_full") return this.ends(r, why)
    if (why === "sign_in_large") r.st.signInLarge = true
    r.st.says = SAYS.stoppedFor[why]
    this.ends(r, "broke")
  }
  /** Another size holds from now on, for all or for one: for one that runs never less than it has written and a tenth more. */
  async sized(): Promise<void> {
    const { m, runs } = this.#s
    for (const r of runs.all()) {
      const rec = runs.record(r)
      if (r.st.phase !== "running" || !rec) continue
      const written = this.room.last(r.st.sessionId)?.used.bytes ?? rec.written?.bytes
      const size = rec.disk === undefined && written !== undefined ? neverBelow(m.sizes().disk, written, m.room) : undefined
      if (size !== undefined && size !== m.sizes().disk && JSON.stringify(size) !== JSON.stringify(m.sizes().disk)) await runs.note(r, (d) => void (d.disk = size))
      this.#cards.changed(nowId(r.st))
    }
  }

  #memory(r: Run): void {
    const { m } = this.#s
    const pid = r.isolated?.agentPid
    // The numbers of a machine of Docker's own are no processes of this computer.
    if (pid == null || m.ownMachine()) return
    const stops = r.memory.look((m.o.groupMemory ?? groupMemory)(pid))
    if (stops) this.#stopped(r, stops)
  }
  /** Programs in it were ended for want of memory (SAFETY TS-163). */
  #stopped(r: Run, stops: Stops): void {
    const { m } = this.#s
    r.stoppedAt = m.o.clock.now()
    r.stoppedLast = stops.program
    const program = stops.program === undefined ? undefined : visible(stops.program)
    r.stops = { times: (r.stops?.times ?? 0) + stops.times, program: program ?? SAYS.room.aProgram, at: r.stoppedAt }
    m.report({ kind: "memory_stop", times: stops.times })
    this.tell(r, SAYS.room.stoppedProgram(program, r.st.memoryGb))
    this.#cards.changed(nowId(r.st))
  }
  /** One whose program left by itself, a moment after the kernel ended one in there: it was the agent. */
  #outOfMemory(r: Run): boolean {
    this.#memory(r)
    if (r.stoppedAt === undefined || this.#s.m.o.clock.now() - r.stoppedAt > STOPPED_JUST_NOW_MS) return false
    return r.stoppedLast === undefined || AGENTS.has(r.stoppedLast)
  }

  /** Words of the server's own to it, by the next hook or typed: after those that wait already. */
  tell(r: Run, words: string): void {
    const { o } = this.#s.m
    const one = new LastWord({ clock: o.clock, timer: o.timer, endsAt: o.clock.now(), words, ...this.#typing(r), told: () => void (r.tells = r.tells.filter((x) => x !== one)) })
    r.tells.push(one)
  }
  #typing(r: Run): Pick<LastWordOptions, "canType" | "type"> {
    const { o } = this.#s.m
    return {
      // One that is done and about to end isn't woken by it.
      canType: () => r.finish?.at === undefined && !this.room.isHeld(r.st.sessionId) && (this.hears(nowId(r.st)) ?? o.sessions.get(nowId(r.st))?.summary.menu === undefined),
      type: async (words) => (await o.talk.tell(nowId(r.st), words)).ok,
    }
  }

  // ---- For all of them

  #tick(): void {
    const { m, runs } = this.#s
    if (m.stopped) return
    // Never behind a Docker that takes its time.
    for (const r of runs.all()) if (r.st.phase === "running") r.finish?.look()
    if (this.#ticking) return
    this.#ticking = true
    void this.#round().catch(() => {}).finally(() => (this.#ticking = false))
  }
  async #round(): Promise<void> {
    const { m, runs } = this.#s
    for (const r of runs.all()) if (r.st.phase === "running") runs.sync(r)
    if (!this.#ends.findingOut) await this.#ends.again()
    await this.stillToFind()
    await this.#yieldCpus()
    // The door judges each connection by the home's address as it is known then.
    if (m.o.clock.now() - this.#homeAt >= HOME_ADDRESS_AGAIN_MS && runs.all().some((r) => r.st.phase === "running" && r.st.door.kind !== "maker_only")) {
      this.#homeAt = m.o.clock.now()
      await m.homes.look()
    }
  }
  /** While others wait for the processor, isolated sessions get less of it (DESIGN §10.13 "Coming last"). */
  async #yieldCpus(): Promise<void> {
    const { m, runs } = this.#s
    const mine = runs.all().filter((r) => r.isolated && r.st.phase === "running")
    if (mine.length === 0 || m.o.clock.now() - this.#sharedAt < NETWORK_LOOK_MS) return
    this.#sharedAt = m.o.clock.now()
    this.#share = shareNow({ ...loadNow(m.o), sessions: mine.length, now: this.#share })
    for (const r of mine) await r.isolated?.yieldCpus(this.#share)
  }

  /** Docker's own events: a container of ours joined to a network, or one that died, is looked at within a moment, not at the
   *  next turn. What it held, the turn at the maker's sign-in above all, is free with that. */
  #listen(): void {
    const { m, runs } = this.#s
    if (this.#hearing || m.stopped || !runs.all().some((r) => r.isolated)) return
    const mine = this.#hearing = new AbortController()
    const args = ["events", "--filter", "type=network", "--filter", "type=container", "--filter", "event=connect", "--filter", "event=disconnect", "--filter", "event=die", "--filter", "event=oom", "--format", "{{json .}}"]
    const onLine = (line: string): void => {
      const { id, oom } = concerned(line)
      if (id === null) return
      for (const r of runs.all()) {
        if (!r.isolated?.concerns(id)) continue
        if (!oom) void r.isolated.lookNow()
        // The kernel's own count says how many, and its list which; without them there was one.
        else if (r.isolated.agentPid !== null && !m.ownMachine() && (m.o.groupMemory ?? groupMemory)(r.isolated.agentPid) !== null) this.#memory(r)
        else this.#stopped(r, { times: 1, program: undefined })
      }
    }
    void Promise.resolve()
      .then(() => m.o.docker(args, { timeoutMs: EVENTS_MS, onLine, signal: mine.signal }))
      .catch(() => {})
      .finally(() => m.o.timer.after(EVENTS_AGAIN_MS, () => {
        if (this.#hearing === mine) this.#hearing = null
        this.#listen()
      }))
  }
  #hearNoMore(): void {
    if (this.#s.runs.all().some((r) => r.isolated)) return
    this.#hearing?.abort()
    this.#hearing = null
  }

  /** The server stops; its sessions go on by themselves, and the next server finds them. */
  stop(): void {
    this.#stopTick()
    this.#stopLooks()
    this.#hearing?.abort()
    for (const r of this.#s.runs.all()) {
      this.#ends.leave(r)
      void this.#ends.closeSocket(r)
      void r.isolated?.leave()
    }
  }
}

/** Which container one of Docker's events is about, and whether a program in it was ended for want of memory. */
function concerned(line: string): { id: string | null; oom: boolean } {
  try {
    const v = JSON.parse(line) as { Type?: unknown; Action?: unknown; Actor?: { ID?: unknown; Attributes?: { container?: unknown } } }
    const id = v.Type === "container" ? v.Actor?.ID : v.Actor?.Attributes?.container
    return { id: typeof id === "string" ? id : null, oom: v.Type === "container" && v.Action === "oom" }
  } catch {
    return { id: null, oom: false }
  }
}
