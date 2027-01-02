/**
 * A container for one session, made ready (DESIGN §10.13, §10.15): judged as it is asked for (`weigh`), then made as its record says (`prepare`).
 * The starting piece asks the person, writes the record and runs what `prepare` gives it. There is one way: the porch without a network,
 * the door, both containers, the look inside. Whatever isn't as it must be, or isn't in time, starts nothing and leaves nothing.
 */
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { refuse, type RefusalCause } from "../../codec/src/index.ts"
import type { LockedPackage } from "../../files/src/work/types.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import { HOME_IN, sealedClaudeArgs } from "./container.ts"
import { doorExecArgs, TOP_IN } from "./door/containers.ts"
import { ownKeys, OF_A_SUBSCRIPTION } from "./door/keys.ts"
import { hostsFor } from "./door/kept-answers.ts"
import { knownLess, madeUpWord, MODEL_ENV, NotShut, RESOLV, sameLess, type DoorState } from "./door/isolated.ts"
import { ANTHROPIC, CODEX_MAKER, kindOfReach, makerAt, narrow, type Kind } from "./door/maker.ts"
import type { Ends } from "./end.ts"
import type { BoxHalf, BoxLooks, OverBecause, StartAnswer, StartAsked } from "./halves.ts"
import { snapshot } from "./endcheck.ts"
import { COUNT_FOLDER } from "./own-count.ts"
import { Rights, RIGHTS } from "./rights.ts"
import { stillSame, weighFolders, weighReads, weighWriteFolders, type FolderIdentity } from "./folders.ts"
import { asAuthor, nobody, personByGit } from "./git-person.ts"
import { OWN_IN_PROJECT, prepareHome, putOver } from "./home.ts"
import { claudeHeldOff, codexHeldOff } from "./leads-away.ts"
import { trustDigestOf } from "./isolated-answers.ts"
import { baseline, LOOK_LIMITS } from "./look.ts"
import { seedConversations } from "./mirror.ts"
import { orgMounts, RulesRefused, type OrgFile } from "./org-rules.ts"
import { answeredBeforehand } from "./own-questions.ts"
import type { Allowed, ChoiceRefused, IsolatedAsk, IsolatedFacts, Reach, Runner, StillAsked, ToWait, WaitedEnd, WaitedRequest } from "./ports.ts"
import { isRefused, type Refused } from "./refused.ts"
import { setEndedSays } from "./records.ts"
import { changes, emptyDir, namesReached, nth, type Preparing, type Run } from "./run.ts"
import type { Side } from "./side.ts"
import { approvedFor, exists, gitGuards, isProgram, plainDir, realFolder } from "./small-files.ts"
import { AS_TYPE, MAKERS_HELPERS, typesIn } from "./helper-types.ts"
import { STORES } from "./stores.ts"
import { ensurePrivateDir, newSecret, SESSION_ID, slugOf, visible, writePrivate } from "./util.ts"
import { MINUTES_DEFAULT, MINUTE_MS } from "./values.ts"
import type { Watching } from "./watch.ts"
import { CHOICE_SAYS } from "./choice-words.ts"
import { SAYS } from "./words.ts"
import { limitOf } from "./room.ts"

/** The whole of a start, that of the containers and the look of twenty seconds among it: a phone waits half a minute for its answer. */
const START_MS = 31_000
/** Of it, what the containers and the look need at least: reading the agent's own questions waits no longer. */
const LEFT_FOR_BOX_MS = 15_000
/** Lock files are read in well under a second; without them it goes on, and what is kept isn't used. */
const LOCKS_MS = 5_000

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/
/** What a slow disk needs for the first count, however late it is. */
const COUNT_LEAST_MS = 5_000
/** `sealed.heldOff` (contract/ts/reach.ts). */
const HELD_OFF_MOST = 50
const HELD_OFF_CHARS = 200
/** What would change how the programs outside or inside are found and run: never from a start's variables. */
const ENV_NOT_PASSED = /^(DOCKER_.*|LD_.*|DYLD_.*|PATH|HOME|USER|SHELL|TERM|LANG|DISABLE_AUTOUPDATER|NEBRIO_.*|CLAUDE_CODE_EXPERIMENTAL_CODE_MODE)$/
/** The agent's own ways to look things up, which its maker would do for it: a session that is held to places doesn't get them. */
const LOOKS_UP = ["WebSearch", "WebFetch"]

/** Of an API key's end: with the same one each time, the agent's question whether to use it is answered once for its conversation. */
const endOfWord = (volume: string): string => createHash("sha256").update(`word ${volume}`).digest("hex").slice(0, 20)

type No = Refused["refused"]
/** Why nothing is started, on its way out of `prepare`. */
class Stop extends Error {
  readonly refused: No
  constructor(r: Refused) {
    super("refused")
    this.refused = r.refused
  }
}
const cannot = (says: string, retry: "no" | "now" | "later" = "no"): Refused => refuse("machine_cannot", says, retry)
type Prepare = Parameters<Runner["prepare"]>[0]
type Prepared = Exclude<Awaited<ReturnType<Runner["prepare"]>>, Refused>
type Weighed = { folder: string; readFolders: string[]; ids: FolderIdentity[]; writes: { asked: string; real: string; id: FolderIdentity }[] }
/** A copy one works on: whose it is, its top folder, and the folder in it. */
interface OnCopy {
  keep: string
  root: string
  cwd: string
  real: string
}

export class Starting implements Runner, BoxHalf, BoxLooks {
  readonly #s: Side
  readonly #ends: Ends
  readonly #watching: Watching

  constructor(s: Side, ends: Ends, watching: Watching) {
    this.#s = s
    this.#ends = ends
    this.#watching = watching
  }

  // ---- Judging what is asked for

  async weigh(ask: IsolatedAsk): Promise<{ facts: IsolatedFacts } | Refused> {
    const { choosing, copies } = this.#s
    if (ask.onCopy && ask.writeFolders.length > 0) return refuse("invalid", SAYS.copy.withWrites, "no", { field: "sealed.onCopy" })
    const can = this.#machineCan(ask.network === "home_network")
    if (can) return can
    const v = await choosing.mayAsk(ask)
    if (!v.ok) return choiceRefused(v)
    const facts = await this.factsOf(v, { agent: ask.agent, folder: ask.folder, writeFolders: ask.writeFolders, ...(ask.providerId !== undefined ? { providerId: ask.providerId } : {}) })
    if (isRefused(facts)) return facts
    return (await this.#noRoom([facts.folder, ...facts.writeFolders.map((f) => f.folder)])) ?? (facts.onCopy ? await copies.wouldRefuse(facts.folder) : null) ?? { facts }
  }

  /** What a choice comes to on this computer: every folder judged, and whether its agent could speak to its maker. */
  async factsOf(v: Allowed, w: { agent: IsolatedAsk["agent"]; folder: string; writeFolders: string[]; providerId?: string }): Promise<IsolatedFacts | Refused> {
    const kind = v.reach
    const shut = this.#agentCan(w.agent, kind, v.less, w.providerId)
    if (shut) return shut
    const f = await this.#folders({ folder: w.folder, readFolders: v.readFolders, writeFolders: w.writeFolders, onCopy: v.onCopy })
    if (isRefused(f)) return f
    const rules = this.#worksInside(w.agent)
    if (rules) return rules
    const signIn = w.providerId === undefined ? "box" : "key_outside"
    if (signIn === "box" && w.agent === "claude_code") {
      const no = await this.#notSignedIn(false)
      if (no) return no
    }
    return this.#telling({
      agent: w.agent, folder: f.folder, readFolders: f.readFolders, writeFolders: f.writes.map((x) => ({ asked: x.asked, folder: x.real, dev: x.id.dev, ino: x.id.ino })), onCopy: v.onCopy,
      network: v.less ? "less" : (v.reach as "internet_only" | "home_network"), ...(v.less ? { less: v.less } : {}), ...(v.mayReach ? { mayReach: v.mayReach } : {}),
      ownNames: (v.mayReach ?? []).filter((n) => !v.onLists?.includes(n)), ...(v.minutes !== undefined ? { minutes: v.minutes } : {}), finish: v.finish, browser: v.browser,
      ...(v.disk ? { disk: v.disk } : {}), ...(v.preset ? { preset: v.preset.name } : {}), ...(v.image !== undefined ? { image: v.image } : {}), ...(w.providerId !== undefined ? { providerId: w.providerId } : {}), signIn,
    }, kind)
  }
  /** With what is to be said in the yes to it beside what it may do (DESIGN §10.24): the starting piece writes that yes from the facts. */
  #telling(f: IsolatedFacts, kind: Kind, own?: OnCopy): IsolatedFacts {
    const { m } = this.#s
    const held = f.agent === "codex" ? codexHeldOff(own?.cwd ?? f.folder, own?.root ?? f.folder, [own?.root ?? f.folder], m.o.toml).says : claudeHeldOff(own?.cwd ?? f.folder, cleared(f.less)).says
    const says = [...(f.agent === "codex" ? [] : m.saysFirst(kind)), ...(held !== undefined ? [held] : [])]
    return says.length === 0 ? f : { ...f, startSays: says.join(" ") }
  }

  async weighAgain(record: SealedFile): Promise<{ facts: IsolatedFacts } | Refused> {
    const { m, records } = this.#s
    await records.know(record.sessionId)
    const agent = m.o.sessions.get(record.sessionId)?.summary.agent === "codex" ? "codex" : "claude_code"
    const kind = kindOfReach(record)
    const off = this.#s.choosing.reachesNow(kind)
    if (off) return choiceRefused(off)
    const no = this.#machineCan(kind === "home_network") ?? this.#agentCan(agent, kind, record.less, record.providerId) ?? this.#keptTo(record)
    if (no) return no
    let v: Weighed | Refused
    let at: OnCopy | null = null
    if (record.copy) {
      at = this.#copyOf(record)
      if (!at) return refuse("folder_gone", SAYS.copy.gone)
      v = await this.#onOwnCopy(at, record.readFolders)
    } else v = await this.#folders({ folder: record.writeFolder, readFolders: record.readFolders, writeFolders: record.writeFolders ?? [], onCopy: false })
    if (isRefused(v)) return v
    const full = this.#usedUp(record) ?? (await this.#noRoom([v.folder, ...v.writes.map((x) => x.real)]))
    if (full) return full
    const rules = this.#worksInside(agent)
    if (rules) return rules
    const signIn = record.signIn ?? "box"
    if (signIn === "box" && agent === "claude_code") {
      const out = await this.#notSignedIn(false)
      if (out) return out
    }
    const mayReach = record.mayReach
    return {
      facts: this.#telling({
        agent, folder: record.copy ? approvedFor(record.copy, v.folder, record.writeFolder) : v.folder, readFolders: v.readFolders, writeFolders: v.writes.map((x) => ({ asked: x.asked, folder: x.real, dev: x.id.dev, ino: x.id.ino })), onCopy: record.copy !== undefined,
        network: record.network, ...(record.less ? { less: record.less } : {}), ...(mayReach ? { mayReach } : {}), ownNames: [],
        // It had an end: it gets one again, as long as a start nobody said anything of.
        ...(record.endsAt !== undefined ? { minutes: MINUTES_DEFAULT } : {}), ...(record.finish ? { finish: record.finish } : {}), browser: record.browser === true,
        ...(record.disk !== undefined ? { disk: record.disk } : {}), ...(record.preset !== undefined ? { preset: record.preset } : {}), ...(record.image !== undefined ? { image: record.image } : {}), ...(record.providerId !== undefined ? { providerId: record.providerId } : {}), signIn,
      }, kind, at ?? undefined),
    }
  }

  #machineCan(home: boolean): Refused | null {
    const { m } = this.#s
    const c = m.can()
    // Docker went between two looks: that is only for now.
    if (!c.possible) return cannot(m.cannotSays(c), c.why === "no_container_tool" ? "later" : "no")
    return home && !c.homeNetworkPossible ? refuse("forbidden", SAYS.homeNetworkOff, "no", { field: "sealed.network" }) : null
  }
  /** Codex can be held to its maker's names with the box's own sign-in (SAFETY TS-157), and to a list of places not yet. */
  #agentCan(agent: string, kind: Kind, less?: SealedFile["less"], providerId?: string): Refused | null {
    if (agent === "claude_code") return null
    const itsWay = kind === "maker_only" ? providerId === undefined : !narrow(kind)
    if (agent === "codex" && itsWay && (less === undefined || (less.clean === "no" && less.tools === undefined)) && this.#s.codexBox) return null
    return refuse("not_shut", SAYS.door.otherAgent(agent === "codex" ? "Codex" : "This agent", kind), "no", narrow(kind) ? { field: "sealed.less" } : {})
  }
  /** Less is free than the computer keeps for itself: nothing starts (DESIGN §10.33). */
  async #noRoom(folders: readonly string[]): Promise<Refused | null> {
    const says = await this.#s.m.noRoom(folders)
    return says === null ? null : refuse("no_room", `Nothing was started: ${says}`, "later")
  }
  /** It wrote what it may, and nobody has given it more since. */
  #usedUp(r: Readonly<SealedFile>): Refused | null {
    const { m } = this.#s
    const size = m.diskOf(r)
    const limit = limitOf(size, m.room)
    if (size.kind !== "up_to" || limit === null || !r.written || (r.written.bytes < limit.bytes && r.written.files < limit.files)) return null
    return refuse("no_room", SAYS.room.used(size.gb), "no", { field: "disk" })
  }
  /** Whether the agent's program can work inside, by its organisation's rules and by what it did in there. */
  #worksInside(agent: string): Refused | null {
    if (agent === "codex") return null
    try {
      this.#s.m.rules()
    } catch (e) {
      return cannot(e instanceof RulesRefused ? e.says : SAYS.settingsUnreadable)
    }
    return this.#s.m.first.trouble()?.kind === "cannot_run" ? cannot(SAYS.answers.cannotRun("Claude Code")) : null
  }
  /** Why a session can't have the box's sign-in, asked of the agent (`now`: this moment, for a start); null: it can. */
  async #notSignedIn(now: boolean): Promise<Refused | null> {
    const { box } = this.#s.m
    const a = await box.look(now)
    if (box.refusal !== null) return cannot(box.refusal)
    if (a.kind === "not_known") {
      const none = a.says === SAYS.door.imageComes
      // What is said here is made so: nobody else begins one where the sign-in is there and the image has gone.
      if (none) void this.#s.m.images.with_tools.ready().catch(() => {})
      // Docker went away just now: that is why, and not something of the sign-in.
      if (!none) await this.#s.m.fresh(this.#s.m.away)
      return (none ? null : this.#machineCan(false)) ?? cannot(none ? a.says : SAYS.signInNotKnown, "later")
    }
    const { state } = box.status()
    if (a.kind === "signed_in" && state !== "expired") return null
    return cannot(box.emptied ? SAYS.signInEmptied : state === "expired" ? SAYS.signInEnded : SAYS.box.missing)
  }
  /** Whether a record can be gone by: one whose reach can't be read whole starts nothing, and never something wider (TS-45). */
  #keptTo(r: Readonly<SealedFile>): Refused | null {
    if (r.network !== "less" || (knownLess(r.less) && (r.less.network === "places") === Array.isArray(r.mayReach) && (r.signIn !== "key_outside" || r.providerId !== undefined))) return null
    return refuse("not_shut", SAYS.door.recordLost, "no", { field: "sealed.less" })
  }

  // ---- Its folders

  async #folders(w: { folder: string; readFolders: string[]; writeFolders: string[]; onCopy: boolean }): Promise<Weighed | Refused> {
    const { m, runs } = this.#s
    const say = (v: { cause: "forbidden" | "folder_gone" | "invalid"; folder: string; why: Parameters<typeof SAYS.folderRefused>[1] }, field: string): Refused =>
      refuse(v.cause, v.why === "too_many" ? (field === "sealed.writeFolders" ? SAYS.tooManyWrites : SAYS.tooMany) : v.cause === "folder_gone" ? SAYS.folderGone(v.folder) : SAYS.folderRefused(v.folder, v.why), v.why === "other_session" ? "later" : "no", { field: v.folder === w.folder ? "folder" : field })
    // What others change in the real folder is no hindrance to a copy of it.
    const places = m.places(runs.heldFolders())
    const v = await weighFolders(w.folder, w.readFolders, w.onCopy ? m.places([]) : places, m.o.judge)
    if (!v.ok) return say(v, "sealed.readFolders")
    const more = await weighWriteFolders(w.writeFolders, v.folder, v.readFolders, places, m.o.judge)
    return more.ok ? { ...v, writes: more.writes } : say(more, "sealed.writeFolders")
  }
  /**
   * A copy this server made lies in its own state folder, where nothing else may be given to a container: it is taken by its
   * record, never by judging a path. What may be read beside it is judged as ever.
   */
  async #onOwnCopy(at: OnCopy, readFolders: string[]): Promise<Weighed | Refused> {
    const { m, runs } = this.#s
    const v = await weighReads(readFolders, m.places(runs.heldFolders()), m.o.judge)
    if (!v.ok) return refuse(v.cause, v.why === "too_many" ? SAYS.tooMany : v.cause === "folder_gone" ? SAYS.folderGone(v.folder) : SAYS.folderRefused(v.folder, v.why), "no", { field: "sealed.readFolders" })
    return { folder: at.root, readFolders: v.readFolders, ids: [plainDir(at.root)!, ...v.ids], writes: [] }
  }
  /** The copy its record names, there and reached through no link; null: it is gone. */
  #copyOf(record: SealedFile): OnCopy | null {
    const { copies } = this.#s
    const keep = copies.keepOf(record)
    if (keep === undefined || !plainDir(copies.rootOf(keep)) || !plainDir(record.writeFolder)) return null
    return { keep, root: copies.rootOf(keep), cwd: record.writeFolder, real: record.copy!.real }
  }

  // ---- What the agent asks at its first start

  async stillAsked(folder: string): Promise<StillAsked | null> {
    const { m } = this.#s
    // One that can't run in there asks nothing: the start itself says why there is none.
    if (m.first.trouble()?.kind === "cannot_run") return null
    let a = m.first.toAsk(folder)
    if (a?.kind === "not_read") {
      // Without an image there is nothing to read it in: the start says that one is being made.
      if (!m.canRead) return null
      await m.knowFirst(START_MS - LEFT_FOR_BOX_MS)
      if (m.first.trouble()?.kind === "cannot_run") return null
      a = m.first.toAsk(folder)
    }
    if (a?.kind === "not_read") throw new Error("the agent's own questions aren't read yet")
    return a === null ? null : a.kind === "trust" ? { kind: "trust", words: a.trust.words } : { kind: "own_question", title: SAYS.answers.title[a.question] }
  }
  async trusts(folder: string, words: string, deviceId: string): Promise<void> {
    const by = { kind: "device" as const, deviceId, deviceName: this.#s.m.o.deviceName(deviceId) ?? "" }
    if (await this.#s.m.first.trust(folder, trustDigestOf(folder, words), by)) this.#s.m.onAnswers(by.deviceName || undefined)
  }

  // ---- A copy

  async makeCopy(o: { sessionId: string; folder: string; signal: AbortSignal; disk?: RoomSize | undefined }): ReturnType<Runner["makeCopy"]> {
    const t = await this.#s.places.takePlace({ ...o, onCopy: true })
    return isRefused(t) ? t : { folder: t.folder, copy: t.copy! }
  }
  dropCopy(sessionId: string): Promise<void> {
    // Its record was taken away before this is asked.
    this.#s.records.forget(sessionId)
    return this.#s.copies.drop(sessionId)
  }

  // ---- Making it ready

  async prepare(p: Prepare): Promise<Prepared | Refused> {
    const { m, runs, records, volumes } = this.#s
    const held: Preparing = { sessionId: p.record.sessionId, folder: p.record.writeFolder, writeFolders: [] }
    const made: { run: Run | null; volume: string | null } = { run: null, volume: null }
    try {
      return await this.#prepare(p, held, made)
    } catch (e) {
      if (e instanceof NotShut) m.report({ kind: "not_shut", wrong: e.wrong })
      m.report({ kind: "start_refused", why: e instanceof NotShut ? "not_shut" : e instanceof Stop ? (e.refused.cause as RefusalCause) : "server_broke" })
      if (made.run) await this.#ends.takeDown(made.run)
      if (made.volume !== null) await volumes.remove(made.volume)
      const rec = records.get(p.record.sessionId)
      // The starting piece takes away the record of one that never was.
      if (rec && neverBegan(rec)) {
        records.forget(p.record.sessionId)
        if (!exists(path.join(runs.conversationsOf(p.record.sessionId), "projects"))) await m.o.storage.files.removeFolder(`less-reach/${p.record.sessionId}`).catch(() => {})
      }
      // What it may reach was never in doubt there.
      if (e instanceof NotShut && e.wrong === "not_counted") return refuse("busy", SAYS.door.notCounted, "later")
      if (e instanceof NotShut) return refuse("not_shut", SAYS.door.notShut(kindOfReach(p.record), e.wrong), "now", p.record.network === "less" ? { field: "sealed.less" } : {})
      return e instanceof Stop ? { refused: e.refused } : cannot(SAYS.startFailed, "now")
    } finally {
      runs.preparing.delete(held)
    }
  }

  async #prepare(p: Prepare, held: Preparing, made: { run: Run | null; volume: string | null }): Promise<Prepared> {
    const { m, runs, records, copies, packages, volumes, codexBox, choosing, places } = this.#s
    const { o } = m
    const { facts } = p
    const id = p.record.sessionId
    const until = o.clock.now() + START_MS
    const need = <T>(v: T | Refused | null | undefined): T => {
      if (v !== null && typeof v === "object" && isRefused(v)) throw new Stop(v)
      return v as T
    }
    if (!SESSION_ID.test(id)) throw new Stop(refuse("invalid", SAYS.sessionIdBad))
    const busy = (): void => {
      if (runs.of(id) || [...runs.preparing].some((x) => x !== held && x.sessionId === id)) throw new Stop(refuse("busy", SAYS.alreadyRunning))
    }
    busy()
    const record = await records.know(id)
    if (!record) throw new Stop(refuse("not_shut", SAYS.door.recordLost))
    need(this.#keptTo(record as SealedFile))
    if (!record.copy) need(await places.takePlace({ sessionId: id, folder: record.writeFolder, onCopy: false, signal: new AbortController().signal }))
    // Each as it was agreed to: the very folder, by its real path (NS-19).
    const allAgreed = (): boolean => facts.writeFolders.every((f) => stillSame(f.folder, f))
    for (const f of facts.writeFolders) if (!stillSame(f.folder, f)) throw new Stop(refuse("forbidden", SAYS.writeFolderChanged(f.folder), "no", { field: "sealed.writeFolders" }))
    // One on a copy goes on there and nowhere else, and gets that copy and no other folder of the server's (TS-8).
    const own = record.copy ? this.#copyOf(record as SealedFile) : null
    if (record.copy && !own) throw new Stop(refuse("folder_gone", SAYS.copy.gone))
    const kind = kindOfReach(record)
    // Whatever was asked, agreed or written down: this is where every container of an isolated session is made, and its network is made from this answer.
    const off = choosing.reachesNow(kind)
    if (off) throw new Stop(choiceRefused(off))
    const codex = facts.agent === "codex"
    need(this.#machineCan(kind === "home_network"))
    need(this.#agentCan(facts.agent, kind, record.less, record.providerId))
    // Whatever was found when it was agreed to: a list, a preset or a start that waited may name one that leads home by now.
    const leadsHome = kind === "places" ? await choosing.atHome(record.mayReach!) : undefined
    if (leadsHome !== undefined) throw new Stop(refuse("forbidden", CHOICE_SAYS.atHome(leadsHome), "no", { field: "sealed.less.places" }))
    const v = need(own ? await this.#onOwnCopy(own, record.readFolders) : await this.#folders({ folder: record.writeFolder, readFolders: record.readFolders, writeFolders: facts.writeFolders.map((f) => f.folder), onCopy: false }))

    // Two starts at once: checked and held in one step (nothing awaits between), so they can't both have one folder.
    busy()
    const writes = v.writes.map((x) => x.real)
    const taken = runs.areHeld([v.folder, ...writes, ...v.readFolders])
    if (taken !== undefined) throw new Stop(refuse("busy", SAYS.folderRefused(taken, "other_session"), "later"))
    if (own && (copies.held(own.keep) || copies.under(own.keep) !== null)) throw new Stop(refuse("busy", SAYS.copy.beingBrought, "later"))
    Object.assign(held, { folder: v.folder, writeFolders: writes, ...(own ? { copyOf: own.keep } : {}) })
    runs.preparing.add(held)
    const cwd = own ? own.cwd : v.folder
    const real = own ? realFolder(approvedFor({ real: own.real }, own.root, own.cwd)) : v.folder
    const locked = own && !codex ? this.#lockedFor(real, record.copy!.beganAtCommit) : null
    /** Whether every folder is still the one judged: none swapped for a link, or for another. */
    const allSame = (): void => {
      if (![v.folder, ...v.readFolders].every((f, i) => stillSame(f, v.ids[i]!)) || !plainDir(cwd) || !v.writes.every((x) => stillSame(x.real, x.id)) || !allAgreed()) throw new Stop(refuse("forbidden", SAYS.folderChanged, "now"))
    }
    need(this.#usedUp(record as SealedFile))
    if (m.low([v.folder, ...writes]) !== null) need(await this.#noRoom([v.folder, ...writes]))
    const program = codex ? o.codexProgram : o.claudeProgram
    if (!program || !isProgram(program)) throw new Stop(cannot(codex ? SAYS.noCodex : SAYS.noProgram))
    need(this.#worksInside(facts.agent))
    const org: OrgFile[] = codex ? [] : m.rules()

    // ---- With what it speaks to its maker
    const env: Record<string, string> = {}
    // Codex isolated has its own sign-in in its box and nothing of anybody's.
    if (!codex) for (const [k, val] of Object.entries(p.env)) if (ENV_NAME.test(k) && !ENV_NOT_PASSED.test(k) && !OF_A_SUBSCRIPTION(k, val)) env[k] = val
    const key = ownKeys(env)[0]
    // Without one it is the agent's own sign-in in the closed box, asked of the agent right now. An address without its key is no
    // subscription's, and nothing of the box's would go there.
    const signedInInside = !key && !env.ANTHROPIC_BASE_URL
    if (signedInInside !== (record.signIn !== "key_outside")) throw new Stop(cannot(SAYS.door.noKey))
    if (codex) {
      // Codex locks its sign-in file inside one container: whether two would renew it over each other isn't known.
      if (runs.all().some((r) => r.st.codex) || [...runs.preparing].some((x) => x !== held && x.codex)) throw new Stop(cannot(SAYS.box.oneAtATime, "later"))
      held.codex = true
    } else if (signedInInside) {
      held.box = true
      need(await this.#notSignedIn(true))
    }
    const maker = codex ? CODEX_MAKER : env.ANTHROPIC_BASE_URL ? makerAt(env.ANTHROPIC_BASE_URL) : ANTHROPIC
    if (!maker) throw new Stop(refuse("forbidden", SAYS.door.provider, "no", { field: "providerId" }))

    if (!m.ownAddresses()?.length) throw new Stop(cannot(SAYS.hostUnknown, "later"))
    // One without internet goes to its maker and nowhere else: nobody is asked for this home's address because of it. One held to
    // places starts anyway: each was looked at by its name.
    if (kind !== "maker_only" && (await m.homes.learn()) === null && !narrow(kind)) throw new Stop(refuse("not_shut", SAYS.addressesUnknown, "later"))

    const parsed = sealedClaudeArgs(codex ? [] : p.claudeArgs, { sessionId: id, readFolders: [...writes, ...v.readFolders], topSettings: TOP_IN })
    // Picking up without a copy keeps the id: the session the terminal is for must be that conversation.
    if (parsed.resumes && !parsed.forks && parsed.resumes !== id) throw new Stop(refuse("invalid", SAYS.sessionIdBad))
    if (parsed.resumes && parsed.resumes !== id) need(await this.#noMoreThan(parsed.resumes, record as SealedFile))

    // ---- What it runs in
    const image = record.image ?? (parsed.resumes ? records.get(parsed.resumes)?.image : undefined) ?? "with_tools"
    const browser = record.browser === true
    const noWeb = browser ? (codex ? SAYS.noBrowserInCodex : m.noBrowser(kind)) : null
    if (noWeb !== null) throw new Stop(refuse("forbidden", noWeb, "no", { field: "sealed.browser" }))
    const from = m.imageFor(image, browser)
    const last = browser ? from.state().state : null
    const img = await from.ready()
    if (img === null) throw new Stop(cannot(!browser ? SAYS.door.imageComes : last?.state === "failed" ? SAYS.door.browserFailed(last.says ?? "") : SAYS.door.browserComes, "later"))
    if (codex) {
      const has = await codexBox!.ready(img.id)
      if (!has.ok) throw new Stop(has.says === undefined ? cannot(SAYS.signInNotKnown, "later") : cannot(has.says))
    }
    // Looked at before anything is made, whoever starts it and whether it is new or goes on (TS-103, TS-104). A copy goes by its real folder.
    if (!codex && m.first.toAsk(real)?.kind === "not_read") await m.knowFirst(Math.max(0, until - o.clock.now() - LEFT_FOR_BOX_MS))
    need(this.#worksInside(facts.agent))
    const still = codex ? null : m.first.toAsk(real)
    if (still) throw new Stop(still.kind === "not_read" ? cannot(still.says, "later") : cannot(still.kind === "trust" ? SAYS.answers.notTrusted : SAYS.answers.inApp))
    const told = codex ? null : m.first.given(real)
    // One whose agent asks what nobody here knows goes on with what its folder was given at its first start.
    const answersDigest = !told ? undefined : told.asksItself ? record.answersDigest : told.digest

    // ---- From here on there is something on disk: whatever fails, it is taken down again
    // After a clear the conversation lies in the folder of the session it began in; a copy of a conversation begins a new one.
    // So does one of Codex's, which names its conversation itself after its container was made.
    const volumeOf = record.keptWith ?? id
    const mayReach = kind === "places" ? [...record.mayReach!] : []
    const code = mayReach.length > 0 ? await choosing.codeAmong(real, mayReach) : null
    const door: DoorState = {
      kind, word: madeUpWord(key?.name, codex ? "" : endOfWord(volumeOf)), mayReach, onLists: mayReach.filter((n) => !facts.ownNames.includes(n)), ...(code ? { code } : {}), maker,
      signIn: signedInInside ? "box" : "key_outside", ...(key?.name === "ANTHROPIC_API_KEY" ? { keyName: key.name } : {}),
    }
    ensurePrivateDir(codex ? runs.lessOf(id) : runs.conversationsOf(id))
    emptyDir(path.join(runs.lessOf(id), "door"))
    const run = made.run = runs.make({
      format: 1, sessionId: id, ids: [id], folder: v.folder, cwd, readFolders: v.readFolders, writeFolders: writes, ...(own ? { copyOf: own.keep } : {}), door, secret: newSecret(), phase: "preparing", startedAt: o.clock.now(),
      volumeOf, ...(codex ? { codex: {} } : {}), ...(browser ? { browser: true as const } : {}),
      made: { image: img.id, program, gitGuards: own ? [] : [v.folder, ...writes].flatMap(gitGuards), org: orgMounts(org, m.rulesBase), put: [], over: [], before: namesReached(record) },
    })
    const mounted = [v.folder, ...writes, ...v.readFolders]
    const heldOff = codex ? codexHeldOff(cwd, v.folder, mounted, o.toml) : { files: [], ...claudeHeldOff(cwd, cleared(record.less)) }
    run.first = [...(codex ? [] : m.saysFirst(kind, told?.asksItself === true && answersDigest === undefined)), ...(heldOff.says !== undefined ? [heldOff.says] : [])]
    const { memory } = m.sizes()
    if (memory.kind === "up_to") run.st.memoryGb = memory.gb
    run.asksRules = !codex && narrow(kind)
    fs.rmSync(run.dir, { recursive: true, force: true })
    fs.mkdirSync(run.dir, { mode: 0o700 })
    // Whoever counts isn't this server's user; nobody else comes past the run's own folder.
    fs.mkdirSync(path.join(run.dir, COUNT_FOLDER))
    fs.chmodSync(path.join(run.dir, COUNT_FOLDER), 0o777)
    runs.save(run)
    if (own) await copies.noted(id)
    const fresh = volumeOf === id && (!parsed.resumes || parsed.forks)
    const had = await volumes.ready(volumeOf, fresh)
    if (had === "anothers") throw new Stop(cannot(SAYS.answers.volumeAnothers))
    if (had === "failed") throw new Stop(cannot(SAYS.startFailed, "now"))
    if (had === "made" && fresh) made.volume = volumeOf
    // Its folder is gone and begins anew; the conversation, which lay in it, is put back from the server's copy.
    if (had === "made" && !fresh && run.st.codex && plainDir(path.join(runs.conversationsOf(id), "sessions"))) run.st.codex.before = id
    const rights = new Rights(path.join(run.dir, RIGHTS))
    try {
      for (const [i, f] of changes(run.st).entries()) {
        if (!own) await snapshot(f, path.join(run.dir, nth("snap", i)), rights)
        writePrivate(path.join(run.dir, nth("before.json", i)), JSON.stringify(await baseline(f, { ...LOOK_LIMITS, ...o.look }, () => o.clock.now(), rights, own !== null)))
      }
    } finally {
      rights.back()
    }
    const unapproved = this.#home(run, p, { codex, off: heldOff.files, cwd, real, own: own !== null, org, narrow: narrow(kind), look: told && !told.asksItself ? told.look : undefined, browser })
    // Its own conversation goes in as the server has it, and nothing else of the outside does.
    if (parsed.resumes && !codex) seedConversations(runs.conversationsOf(parsed.resumes), runs.homeOf(run).claude, slugOf(cwd), [parsed.resumes], run.mirror)
    fs.writeFileSync(runs.homeOf(run).resolv, RESOLV, { mode: 0o600 })
    const locks = await locked
    if (locks) {
      door.packages = hostsFor(locks)
      writePrivate(path.join(run.dir, "packages.json"), JSON.stringify({ packages: locks }))
      run.packages = packages.session(id, locks, this.#watching.mayFetchFrom(door))
    }
    const args = codex ? [] : this.#withItsType(run, parsed.args)
    allSame()
    await this.#watching.openSocket(run)
    runs.save(run)

    const iso = run.isolated = this.#watching.isolate(run, () => key ?? null)
    await iso.listen()
    await iso.make(until)
    runs.save(run)
    // A folder swapped for a link (or another folder) while Docker mounted it: what was mounted isn't what was judged.
    allSame()
    await iso.check(until)
    allSame()
    // What is there now is what it begins with; from here on somebody sees what it writes.
    const count = await this.#watching.counts(run, Math.min(m.room.stillMs, Math.max(COUNT_LEAST_MS, until - o.clock.now())))
    if (count === null) throw new NotShut("not_counted")
    if (count.past) throw new Stop(this.#usedUp(records.get(id)! as SealedFile) ?? refuse("no_room", SAYS.room.used(gbOf(m.diskOf(record))), "no", { field: "disk" }))

    // What stood of an earlier run in its record was that run's: a look counts for one.
    const at = o.clock.now()
    const began = !neverBegan(record)
    const endsAt = facts.minutes === undefined ? undefined : began ? Math.max(record.endsAt ?? 0, at + facts.minutes * MINUTE_MS) : record.endsAt ?? at + facts.minutes * MINUTE_MS
    await records.update(id, (d) => {
      for (const k of ["look", "overBecause", "endToldAt", "leftWork", "patchSha256", "answeredAlone", "reached", "tried", "heldOff", "waitsSince", "waitedMs"] as const) delete d[k]
      setEndedSays(d, undefined)
      if (endsAt !== undefined) d.endsAt = endsAt
      d.image = image
      if (answersDigest !== undefined) d.answersDigest = answersDigest
      if (heldOff.names.length > 0) d.heldOff = heldOff.names.slice(0, HELD_OFF_MOST).map((n) => visible(n).slice(0, HELD_OFF_CHARS))
      const settled = answeredBeforehand(unapproved, at)
      if (settled.length > 0) d.answeredAlone = settled
    })
    if (own) await copies.began(id, own.keep)
    if (endsAt !== undefined) run.st.countsFrom = began ? at : endsAt - facts.minutes! * MINUTE_MS
    // What it commits is the person's work: their name stands on it, as it would outside (TS-110). Asked of git for the real folder.
    // Where git names nobody a copy's commits are nobody's; in the person's own folder git goes on asking, as it does outside.
    const person = await personByGit(real, { home: o.home, ...(o.git ? { git: o.git } : {}) })
    run.author = own || person.name !== nobody.name || person.email !== nobody.email ? asAuthor(person) : {}
    run.st.phase = "running"
    runs.save(run)
    runs.hold(run)
    iso.open()
    this.#watching.begin(run, true)
    const inside = iso.env()
    // What Codex runs is said by its own piece, which speaks with it (`BoxContainers.open`, with this session).
    if (codex) return { agent: "codex", session: volumeOf }
    const given = { ...Object.fromEntries(Object.entries(env).filter(([k]) => MODEL_ENV.test(k))), ...inside.word, ...run.author }
    return { agent: "claude_code", program: m.dockerProgram, args: doorExecArgs(iso.o.spec, { env: inside.env, byName: Object.keys(given), args }), env: given }
  }

  /** What it gets of the person's own, in files. The project's MCP servers nobody approved are given back. */
  #home(run: Run, p: Prepare, w: { codex: boolean; off: readonly string[]; cwd: string; real: string; own: boolean; org: OrgFile[]; narrow: boolean; look: string | undefined; browser: boolean }): string[] {
    const { m, runs, records } = this.#s
    const { dir } = runs.homeOf(run)
    if (w.codex) {
      for (const d of ["", "cfg", STORES]) fs.mkdirSync(path.join(dir, d), { mode: 0o700 })
      const nothing = path.join(dir, "cfg", "empty")
      fs.writeFileSync(nothing, "", { mode: 0o600 })
      run.st.made!.over = w.off.map((f) => [nothing, f])
      return []
    }
    const { less } = records.get(run.st.sessionId)!
    try {
      const home = prepareHome({
        dir, claudeDir: m.o.claudeDir, claudeJson: m.o.claudeJson, folder: w.cwd, ...(w.own ? { approvedFor: w.real } : {}), secret: run.st.secret, own: m.o.claudeSettings(), home: m.o.home, claudeDirInside: `${HOME_IN}/.claude`, org: w.org,
        never: [...p.never, ...(w.narrow ? LOOKS_UP : [])], ...(less ? { less } : {}), ...(w.look !== undefined ? { look: w.look } : {}), ...(run.st.door.keyName ? { word: run.st.door.word } : {}),
        goes: {
          maker: run.st.door.maker, kind: run.st.door.kind, way: run.st.door.signIn, config: `${HOME_IN}/.claude`,
          ...(run.st.door.signIn === "key_outside" ? { word: { name: run.st.door.keyName ?? "ANTHROPIC_AUTH_TOKEN", value: run.st.door.word } } : {}),
        },
        ...(w.browser ? { browser: { folder: run.st.copyOf !== undefined ? run.st.folder : w.cwd, homeInside: HOME_IN } } : {}),
      })
      Object.assign(run.st.made!, { over: home.emptied, put: putOver(home.claude) })
      return home.unapproved
    } catch {
      throw new Stop(cannot(SAYS.settingsUnreadable))
    }
  }

  /** One started as a kind of helper is that kind only where there is one of the name inside; else it works as any does, and its record says so. */
  #withItsType(run: Run, args: string[]): string[] {
    const at = args.indexOf(AS_TYPE)
    const type = args[at + 1]
    if (at < 0 || type === undefined || MAKERS_HELPERS.has(type) || [path.join(this.#s.runs.homeOf(run).claude, "agents"), path.join(run.st.cwd, ".claude", "agents")].some((d) => typesIn(d).has(type))) return args
    run.st.notThere = type
    return args.toSpliced(at, 2)
  }

  /** Whether one that goes on from another's conversation reaches no further than that one did (TS-45): never on a guess. */
  async #noMoreThan(from: string, now: SealedFile): Promise<Refused | null> {
    const { records, runs } = this.#s
    const was = await records.know(from)
    const no = (says: string): Refused => refuse("not_shut", says, "no", { field: "sealed.less" })
    // Its conversation is one of an isolated session, and its record is lost.
    if (!was) return exists(path.join(runs.conversationsOf(from), "projects")) ? no(SAYS.door.recordLost) : null
    if (was.network !== "less") return null
    const lost = this.#keptTo(was as SealedFile)
    if (lost) return lost
    if (now.network !== "less" || !sameLess(was.less, now.less) || (now.mayReach ?? []).some((n) => !was.mayReach?.includes(n))) return no(SAYS.door.recordOther)
    return was.signIn === "key_outside" && was.providerId !== now.providerId ? no(SAYS.door.recordOther) : null
  }

  /** What the lock files of the commit its copy began at name; null: none, or it couldn't be told in time. */
  async #lockedFor(folder: string, commit: string): Promise<LockedPackage[] | null> {
    const { o } = this.#s.m
    const late = new AbortController()
    let stop = (): void => {}
    try {
      const r = await Promise.race([o.files.work.packages({ folder, commit, signal: late.signal }), new Promise<null>((done) => (stop = o.timer.after(o.keptTimes?.locksMs ?? LOCKS_MS, () => done(null))))])
      return r?.r === "read" && r.packages.length > 0 ? r.packages : null
    } catch {
      return null
    } finally {
      stop()
      late.abort()
    }
  }

  // ---- For the line

  async start(s: StartAsked): Promise<StartAnswer> {
    const r = await this.#s.m.o.starts().startIsolated({
      facts: s.facts, deviceId: s.deviceId, by: s.by, first: { messageId: randomUUID(), text: s.words, attachments: [] }, may: s.may, ...(s.model !== undefined ? { model: s.model } : {}), ...(s.effort !== undefined ? { effort: s.effort } : {}),
      ...(s.helperType !== undefined ? { helperType: s.helperType } : {}),
    })
    return r.ok ? r : { ok: false, refused: r.reply.refused, ...(r.withdrawn ? { withdrawn: true as const } : {}) }
  }
  startWaited(w: WaitedRequest): Promise<WaitedEnd> {
    return this.#s.m.o.starts().startWaited(w)
  }
  async full(folders: readonly string[]): Promise<string | null> {
    const { m } = this.#s
    const low = m.low(folders)
    return low && SAYS.room.forCommand(low.bytes < low.kept ? { free: low.bytes, kept: low.kept } : null, (await m.could().catch(() => 0)) > 0)
  }
  low(folders: readonly string[]): boolean {
    return this.#s.m.low(folders) !== null
  }
  isUp(sessionId: string): boolean {
    return this.#s.runs.of(sessionId)?.st.phase === "running"
  }
  reachesNow(network: Reach): Refused | null {
    const off = this.#s.choosing.reachesNow(network)
    return off && choiceRefused(off)
  }
  hasMemory(): boolean {
    return this.#s.memory().has()
  }
  memory(sessionId: string): { free(): void } | null {
    return this.#s.memory().take(sessionId)
  }
  waitForMemory(w: ToWait): Promise<{ waitId: string } | Refused> {
    return this.#s.memory().join(w)
  }
  waitsAs(sessionId: string): string | undefined {
    return this.#s.memory().waitsAs(sessionId)
  }
  ready(): ReturnType<BoxLooks["ready"]> {
    return this.#s.m.readyNow()
  }
  async judge(v: Allowed, folder: string): Promise<IsolatedFacts | Refused> {
    const can = this.#machineCan(v.reach === "home_network")
    if (can) return can
    const facts = await this.factsOf(v, { agent: "claude_code", folder, writeFolders: [], ...(v.providerId !== undefined ? { providerId: v.providerId } : {}) })
    return isRefused(facts) || !facts.onCopy ? facts : ((await this.#s.copies.wouldRefuse(facts.folder)) ?? facts)
  }
  async asks(folder: string, wait: boolean): ReturnType<BoxLooks["asks"]> {
    let a: { kind: string } | null
    try {
      a = wait || this.#s.m.first.trouble()?.kind === "cannot_run" ? await this.stillAsked(folder) : this.#s.m.first.toAsk(folder)
    } catch {
      return "not_read"
    }
    return a === null ? null : a.kind === "trust" || a.kind === "not_read" ? a.kind : "own"
  }
  held(folders: readonly string[]): boolean {
    return this.#s.runs.areHeld(folders) !== undefined
  }
  asAgreed(sessionId: string, f: IsolatedFacts): boolean {
    const r = this.#s.records.get(sessionId)
    const names = (v: readonly string[] | undefined): string => JSON.stringify([...(v ?? [])].sort())
    return r !== undefined && r.network === f.network && sameLess(r.less, f.less) && names(r.mayReach) === names(f.mayReach) && r.endsAt !== undefined && (r.copy !== undefined) === f.onCopy
      && (r.writeFolder === f.folder) !== f.onCopy && (r.writeFolders ?? []).length === 0
  }
  end(sessionId: string, by: OverBecause): Promise<void> {
    return this.#ends.over(sessionId, by)
  }
  reached(sessionId: string): ReturnType<BoxHalf["reached"]> {
    const c = this.#s.runs.of(sessionId)?.isolated?.said() ?? this.#s.records.get(sessionId)
    return { ...(c?.reached ? { reached: c.reached } : {}), ...(c?.tried ? { tried: c.tried } : {}) }
  }

  // ---- While it runs, and after

  over(sessionId: string, person = false): Promise<void> {
    return this.#ends.over(sessionId, "stopped", person)
  }
  async runs(sessionId: string): Promise<string | undefined> {
    return this.#s.runs.of(sessionId)?.st.ids.at(-1)
  }
  follow(from: string, to: string): Promise<void> {
    return this.#watching.follow(from, to)
  }
}

const gbOf = (s: RoomSize): number => (s.kind === "up_to" ? s.gb : 0)
/** A clean start leaves the person's own of a project out (home.ts). */
const cleared = (less: SealedFile["less"]): readonly string[] => (less !== undefined && less.clean !== "no" ? OWN_IN_PROJECT : [])

/** Whether nothing of it ever ran, by its record alone: one that ran has an end, or a count. */
export const neverBegan = (r: Readonly<SealedFile>): boolean => r.look === undefined && r.overBecause === undefined && r.reached === undefined

/** A choice that isn't theirs, as a device's request or a session's own is answered. */
export function choiceRefused(v: ChoiceRefused): Refused {
  return refuse(v.cause === "not_yours_to_choose" ? "forbidden" : v.cause, v.says, "no", v.field !== undefined ? { field: v.field } : {})
}
