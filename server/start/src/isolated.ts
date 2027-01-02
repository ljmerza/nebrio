/**
 * An isolated session: what a start asks for is read here, weighed by the runner, agreed to by the person, written down before anything is made
 * (TS-45), and started in its container. What it reaches is fixed from then on: every later start of it goes by the record, never by anything newer,
 * and one whose record can't be read isn't started again.
 */
import { createHash } from "node:crypto"
import { realpathSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { reachRefusal } from "../../codex/src/index.ts"
import { trustDigest, type AnyRequest, type Question } from "../../codec/src/index.ts"
import { closedSide, sealedRecord } from "../../storage/src/index.ts"
import { claudeArgs, type ClaudeLine } from "./claude.ts"
import { isRefusal, refuse, within, type Core, type Ctx, type Refusal, type Reply } from "./core.ts"
import type { Launcher } from "./launch.ts"
import type { RoomSize } from "../../../contract/ts/room.ts"
import { no, type StartResult } from "./starting.ts"
import type { Agent, IsolatedAsk, IsolatedFacts, Runner, SealedCopy, SealedFile, StillAsked, ToWait, WhoStarts, WriteFolder } from "./ports.ts"
import { lineOf, readReach, withoutInternet } from "./reach.ts"
import { NEEDS_YES, SAYS } from "./says.ts"
import { FOLDERS_SHOWN_MOST, MINUTE } from "./values.ts"

export type SealedAsked = NonNullable<Extract<AnyRequest, { type: "session.start" }>["sealed"]>
export interface IsolatedRequest {
  agent: string
  folder: string
  providerId?: string | undefined
  sealed: SealedAsked
  attachments: readonly { kind: string }[]
}
export interface Begin {
  model?: string
  effort?: string
  resume?: boolean
  /** The type a turned helper was asked for. What isn't there inside, the command that turned it has left out. */
  helperType?: string
}
/** `terminalId`: absent for Codex, whose server holds it. */
export type IsolatedLaunched = { folder: string; terminalId?: string; sessionId: string }

export class Isolated {
  readonly #c: Core
  readonly #launcher: Launcher
  readonly #overs = new Map<string, Promise<void>>()
  readonly #followed = new Set<string>()
  /** Those a person ended, until they are gone into again. */
  readonly #byPerson = new Set<string>()
  /** Which folders on the disk were meant when the person was asked about them (NS-19). */
  readonly #shown = new Map<string, string>()

  constructor(c: Core, launcher: Launcher) {
    this.#c = c
    this.#launcher = launcher
  }

  /** Which sessions there is a record of, read once: from then on this part writes them itself or hears of them here. */
  async load(): Promise<void> {
    for (const id of await this.#c.o.storage.isolatedSessions.ids()) this.#c.isolated.add(id)
  }
  runner(): Runner | Refusal {
    const i = this.#c.o.isolated
    return i.runner ?? refuse("machine_cannot", (i as { says: string }).says)
  }

  // ---- before the yes

  /**
   * What a request asks for, or why it can't be read as something this server knows. How many and how long the codec has seen to; words nobody knows may
   * stand in a schedule a newer server kept, and none is passed over: it may be one more thing taken away.
   */
  read(r: IsolatedRequest, folder: string, by: WhoStarts): IsolatedAsk | Refusal {
    const { sealed } = r
    const agent = r.agent as Agent
    const field = (name: string) => ({ field: `sealed.${name}` })
    const reach = readReach(sealed.network, sealed.less)
    if (!reach) return refuse("invalid", SAYS.reachUnclear, "no", field(sealed.network === "less" || sealed.less !== undefined ? "less" : "network"))
    if (agent === "codex" && reach.less) {
      const no = reachRefusal(reach.less.network, reach.less)
      if (no !== undefined) return refuse("not_shut", no, "no", field("less"))
    }
    const writeFolders = sealed.writeFolders ?? []
    if (!r.attachments.every((a) => a.kind === "server_file" && liesIn((a as unknown as { path: string }).path, [folder, ...sealed.readFolders, ...writeFolders]))) return refuse("invalid", SAYS.onlyWords, "no", { field: "firstMessage" })
    const finish = sealed.finish as { kind: string } | undefined
    if (finish && finish.kind !== "never" && finish.kind !== "after") return refuse("invalid", SAYS.reachUnclear, "no", field("finish"))
    const image = sealed.image as string | undefined
    if (image !== undefined && image !== "with_tools" && image !== "small") return refuse("invalid", SAYS.reachUnclear, "no", field("image"))
    const providerId = r.providerId === "subscription" ? undefined : r.providerId
    if (withoutInternet(reach) && providerId !== undefined) {
      return refuse("forbidden", SAYS.lessWithProvider(this.#c.o.providers.nameOf(providerId) ?? providerId), "no", { field: "providerId" })
    }
    return {
      agent, folder, readFolders: [...sealed.readFolders], writeFolders: [...writeFolders], onCopy: sealed.onCopy === true, network: reach.network, browser: sealed.browser === true, by,
      ...(reach.less ? { less: structuredClone(reach.less) } : {}), ...(sealed.minutes !== undefined ? { minutes: sealed.minutes } : {}), ...(finish ? { finish: { ...finish } as never } : {}),
      ...(sealed.presetId !== undefined ? { presetId: sealed.presetId } : {}), ...(sealed.disk !== undefined ? { disk: sealed.disk as RoomSize } : {}), ...(image !== undefined ? { image } : {}), ...(providerId !== undefined ? { providerId } : {}),
    }
  }

  async weigh(ask: IsolatedAsk): Promise<IsolatedFacts | Refusal> {
    const runner = this.runner()
    if (isRefusal(runner)) return runner
    const got = await runner.weigh(ask).catch(() => null)
    return this.#weighed(got)
  }
  /** How the same work could run apart from the person's own files and sign-ins: only what a container could be started for here and now.
   * Weighed without the internet: that is how one starts as long as its switch is off, and whoever can have one with it can have one without. */
  async safer(at: { agent: Agent; folder: string; deviceId: string }, ms: number): Promise<("copy" | "isolated")[]> {
    const { runner } = this.#c.o.isolated
    if (!runner) return []
    const could = (onCopy: boolean): Promise<boolean> => within(
      runner.weigh({ agent: at.agent, folder: at.folder, readFolders: [], writeFolders: [], onCopy, network: "less", less: { network: "maker_only", clean: "no" }, browser: false, by: { kind: "device", deviceId: at.deviceId } })
        .then((got) => "facts" in got, () => false), ms, false)
    const [copy, isolated] = await Promise.all([could(true), could(false)])
    return [...(copy ? ["copy" as const] : []), ...(isolated ? ["isolated" as const] : [])]
  }
  #weighed(got: { facts: IsolatedFacts } | { refused: unknown } | null): IsolatedFacts | Refusal {
    if (got === null) {
      this.#c.report({ kind: "not_known", request: "isolated", why: "weigh_failed" })
      return refuse("server_broke", SAYS.startBroke, "later")
    }
    return "facts" in got ? got.facts : (got as Refusal)
  }

  /** What the agent would ask before it works in there (§11.15), by the real folder also of a copy. */
  async stillAsked(folder: string): Promise<StillAsked | null | Refusal> {
    const runner = this.runner()
    if (isRefusal(runner)) return runner
    try {
      return await runner.stillAsked(folder)
    } catch {
      this.#c.report({ kind: "not_known", request: "isolated", why: "questions_unread" })
      return refuse("busy", SAYS.questionsUnread, "later")
    }
  }
  /** Nobody but the person answers that, and only in the app; trust comes with the start itself, by its words. Null: nothing is asked. */
  async asked(folder: string, deviceId: string, trust?: { questionId: string; digest: string }): Promise<Refusal | null> {
    let asked = await this.stillAsked(folder)
    if (!isRefusal(asked) && asked?.kind === "trust" && trust?.digest === trustDigest(folder, asked.words)) {
      await (this.runner() as Runner).trusts(folder, asked.words, deviceId)
      asked = await this.stillAsked(folder)
    }
    if (!asked || isRefusal(asked)) return asked
    if (asked.kind === "own_question") return refuse("busy", SAYS.ownQuestion(asked.title))
    const digest = trustDigest(folder, asked.words)
    return refuse("needs_trust", SAYS.trustIsolated, "no", { trust: { id: `tq-${digest.slice(0, 32)}`, folder, words: asked.words, digest } })
  }

  /** The yeses it takes, in the order in which they are asked (PROTOCOL §6.3). */
  questions(facts: IsolatedFacts, first = SAYS.sealedStart(facts), warning: string = SAYS.sealedWarning(facts)): Question[] {
    const says = facts.startSays === undefined ? first : `${first} ${facts.startSays}`
    return [
      { kind: "sealed_start", says, ...(warning ? { warning } : {}) },
      ...(facts.network === "home_network" || facts.less?.network === "home_network" ? [{ kind: "sealed_home_network" as const, says: SAYS.homeNetwork }] : []),
      ...facts.writeFolders.map((w) => ({ kind: "sealed_write_folder" as const, says: SAYS.writeFolder(w.folder), command: w.folder })),
      ...(facts.ownNames.length > 0 ? [{ kind: "sealed_places" as const, says: SAYS.places(facts.ownNames), warning: SAYS.placesWarning }] : []),
    ]
  }
  /** The sentence above a question, where the contract has one of its own. */
  shortOf(facts: IsolatedFacts) {
    return (kind: string): string => (kind === "sealed_write_folder" ? SAYS.writeFolderShort : kind === "sealed_start" && facts.signIn === "key_outside" ? SAYS.wontAsk : NEEDS_YES)
  }

  /** A folder that is another by now than the one shown: the yes was for that one. Asked before the questions, `agreed` after. */
  meant(key: string, writes: readonly WriteFolder[]): void {
    this.#shown.delete(key)
    this.#shown.set(key, disks(writes))
    if (this.#shown.size > FOLDERS_SHOWN_MOST) this.#shown.delete(this.#shown.keys().next().value!)
  }
  stillMeant(key: string, writes: readonly WriteFolder[]): boolean {
    return (this.#shown.get(key) ?? disks(writes)) === disks(writes)
  }

  // ---- its record

  /** What it was given, for going back into it. `null`: it isn't an isolated one. */
  async record(id: string): Promise<SealedFile | null> {
    if (!this.#c.isolated.has(id)) return null
    const store = await this.#c.o.storage.isolatedSessions.open(id)
    // There was a record: without it nobody can say any more what it was to be kept from.
    return store ? (store.get() as SealedFile) : { format: 1, sessionId: id, network: "less", writeFolder: "", readFolders: [], setAside: [] }
  }

  /** The same reach and the same copy, judged as things are now. `noInternet`: from now on it has none, for good; that is written down before it starts. */
  async again(id: string, noInternet = false): Promise<{ record: SealedFile; facts: IsolatedFacts } | Refusal> {
    const runner = this.runner()
    if (isRefusal(runner)) return runner
    const was = (await this.record(id))!
    const record = noInternet && was.writeFolder !== "" ? withoutReach(was) : was
    if (!closedSide(record, this.#c.o.clock.now()).mayStartAgain || record.writeFolder === "") return refuse("not_shut", SAYS.recordLost, "no", { field: "sealed.less" })
    if (record.copy) {
      if (!(await exists(record.writeFolder))) return refuse("folder_gone", SAYS.copyGone)
      if (!(await apart(record.writeFolder, record.copy.real))) return refuse("forbidden", SAYS.notApart)
    }
    const facts = this.#weighed(await runner.weighAgain(record).catch(() => null))
    return isRefusal(facts) ? facts : { record, facts }
  }

  /** The same with another way to its maker: `providerId`, or its own sign-in. Weighed, and nothing written yet. */
  async withEntry(id: string, providerId: string | undefined): Promise<{ record: SealedFile; facts: IsolatedFacts } | Refusal> {
    const now = await this.again(id)
    if (isRefusal(now)) return now
    const { providerId: _was, ...rest } = now.record
    const record: SealedFile = { ...rest, signIn: providerId === undefined ? "box" : "key_outside", ...(providerId !== undefined ? { providerId } : {}) }
    const facts = this.#weighed(await (this.runner() as Runner).weighAgain(record).catch(() => null))
    return isRefusal(facts) ? facts : { record, facts }
  }
  /** Written before it starts with it: every later start goes by the record. */
  async takesEntry(id: string, providerId: string | undefined): Promise<boolean> {
    const store = await this.#c.o.storage.isolatedSessions.open(id)
    if (!store) return false
    await store.update((d) => {
      const r = d as SealedFile
      r.signIn = providerId === undefined ? "box" : "key_outside"
      if (providerId === undefined) delete r.providerId
      else r.providerId = providerId
    })
    return true
  }

  /** What a person took from it when they brought it back: for good, as every reach is (PROTOCOL §11.19). */
  async takeInternet(id: string): Promise<boolean> {
    const store = await this.#c.o.storage.isolatedSessions.open(id)
    if (!store) return false
    await store.update((d) => {
      const less = withoutReach(d as SealedFile)
      delete (d as SealedFile).mayReach
      Object.assign(d, less)
    })
    return true
  }

  /** How far one reaches that was given less; `lost`: that can't be read. Undefined: as far as usual, or not isolated. */
  async lessOf(id: string): Promise<string | undefined> {
    const r = await this.record(id)
    if (!r || r.network !== "less") return undefined
    return closedSide(r, this.#c.o.clock.now()).less?.network ?? "lost"
  }

  // ---- starting

  /** Makes everything ready and starts it; what fails leaves nothing behind. `back`: the record it goes back by. `may`: asked once more before each step. */
  async launch(id: string, facts: IsolatedFacts, begin: Begin, o: { back?: SealedFile; may?: () => boolean } = {}): Promise<IsolatedLaunched | Refusal | "no_memory"> {
    const runner = this.runner()
    if (isRefusal(runner)) return runner
    // Before anything of it is made, and held until it runs or won't: two starts never have the same memory (SAFETY TS-161).
    const room = runner.memory(id)
    if (!room) return "no_memory"
    try {
      return await this.#launch(id, facts, begin, o)
    } finally {
      room.free()
    }
  }
  /** It waits in the line from now on, as it was agreed. */
  async waits(w: ToWait): Promise<StartResult> {
    const runner = this.runner()
    if (isRefusal(runner)) return no(runner)
    const got = await runner.waitForMemory(w).catch(() => null)
    if (got === null) return no(refuse("server_broke", SAYS.startBroke, "later"))
    return "refused" in got ? no(got as Refusal) : { kind: "waits", sessionId: w.sessionId, waitId: got.waitId }
  }
  /** Under which id it waits there already. */
  waitsAs(id: string): string | undefined {
    const runner = this.runner()
    return isRefusal(runner) ? undefined : runner.waitsAs(id)
  }
  async #launch(id: string, facts: IsolatedFacts, begin: Begin, o: { back?: SealedFile; may?: () => boolean }): Promise<IsolatedLaunched | Refusal> {
    const runner = this.runner()
    if (isRefusal(runner)) return runner
    this.#byPerson.delete(id)
    const may = (): boolean => !this.#c.stopping.signal.aborted && (o.may?.() ?? true)
    const unwanted = refuse("busy", SAYS.notWanted)
    const never = await this.#launcher.neverRules()
    if (isRefusal(never)) return never
    // An earlier container of this session goes first.
    await this.#overs.get(id)
    if (!may()) return unwanted
    let folder = o.back?.writeFolder ?? facts.folder
    let copy: SealedCopy | undefined
    if (!o.back && facts.onCopy) {
      const made = await runner.makeCopy({ sessionId: id, folder: facts.folder, signal: this.#c.stopping.signal, disk: facts.disk }).catch(() => null)
      if (made === null || isRefusal(made)) {
        this.#c.report({ kind: "start_failed", agent: facts.agent, why: "copy" })
        return made ?? refuse("server_broke", SAYS.startBroke, "later")
      }
      ;({ folder, copy } = made as { folder: string; copy: SealedCopy })
    }
    const undo = async (): Promise<void> => {
      if (o.back) return
      await this.#overs.get(id)
      await this.#forget(id)
      if (copy) await runner.dropCopy(id).catch(() => this.#c.report({ kind: "not_known", request: "isolated", why: "copy_not_dropped" }))
    }
    // Looked at last of all: what the container gets is never the real folder (TS-8).
    if (copy && !(await apart(folder, facts.folder))) {
      await undo()
      return refuse("server_broke", SAYS.notApart)
    }
    if (!may()) {
      await undo()
      return unwanted
    }
    let record: SealedFile
    if (o.back) record = o.back
    else {
      record = this.#recordOf(id, facts, folder, copy)
      try {
        // Before anything is made: whatever happens next, nobody goes on with it as with an ordinary one.
        await this.#c.o.storage.isolatedSessions.create(record)
        this.#c.isolated.add(id)
      } catch {
        await undo()
        return refuse("server_broke", SAYS.recordFailed, "later")
      }
    }
    await this.#c.o.providers.uses(id, facts.providerId ?? null).catch(() => this.#c.report({ kind: "store_failed", what: "session_provider" }))
    const line: ClaudeLine = {
      ...(begin.resume ? { resume: id } : { sessionId: id }), mode: "bypassPermissions", ...lineOf(record),
      ...(begin.model ? { model: begin.model } : {}), ...(begin.effort ? { effort: begin.effort } : {}),
      ...(begin.helperType ? { helperType: begin.helperType } : {}),
    }
    // Asked right before: whoever took its key away meanwhile is heard.
    const env = facts.providerId === undefined ? {} : this.#c.o.accounts.inside(facts.providerId)
    if (env === null) {
      await undo()
      return refuse("machine_cannot", SAYS.providerGone)
    }
    const ready = await runner.prepare({ record, facts, claudeArgs: facts.agent === "claude_code" ? claudeArgs(line) : [], never, env }).catch(() => null)
    if (ready === null || "refused" in ready) {
      this.#c.report({ kind: "start_failed", agent: facts.agent, why: ready ? "not_ready" : "prepare" })
      this.#over(id)
      await undo()
      return (ready as Refusal | null) ?? refuse("server_broke", SAYS.startBroke, "later")
    }
    if (!may()) {
      this.#over(id)
      await undo()
      return unwanted
    }
    if (ready.agent === "codex") {
      const got = await this.#launcher.codex((codex) => codex.start({
        folder, caution: "skip_asking", showInTerminal: true, isolated: { reach: record.less?.network === "maker_only" ? "maker_only" : record.network, session: ready.session },
        ...(begin.resume ? { pickUp: id } : {}), ...(begin.model ? { model: begin.model } : {}), ...(begin.effort ? { effort: begin.effort } : {}),
      }))
      if (isRefusal(got)) {
        this.#over(id)
        await undo()
        return got
      }
      // Codex names its conversation itself: what was written down under the id its container was made ready with goes with it.
      if (got.sessionId !== id) await this.follow(id, got.sessionId)
      return { folder, sessionId: got.sessionId }
    }
    try {
      const { CLAUDE_CONFIG_DIR: _own, ...inherited } = this.#c.o.serverEnv
      const held = await this.#c.o.terminals.start({ agent: "claude_code", folder, program: ready.program, args: ready.args, baseEnv: inherited, env: ready.env, startedFor: id, inContainer: true })
      this.#c.holds.set(held.terminalId, id)
      // Ended before it was known here: over all the same.
      if (!this.#c.alive(held.terminalId)) this.terminalOver(held.terminalId)
      return { folder, terminalId: held.terminalId, sessionId: id }
    } catch (e) {
      this.#over(id)
      await undo()
      return this.#launcher.notLaunched(e)
    }
  }

  #recordOf(id: string, f: IsolatedFacts, folder: string, copy: SealedCopy | undefined): SealedFile {
    return {
      format: 1, sessionId: id, network: f.network, writeFolder: folder, readFolders: [...f.readFolders], setAside: [], signIn: f.signIn, browser: f.browser,
      ...(f.writeFolders.length ? { writeFolders: f.writeFolders.map((w) => w.folder) } : {}), ...(copy ? { copy } : {}),
      ...(f.less ? { less: structuredClone(f.less) } : {}), ...(f.mayReach ? { mayReach: [...f.mayReach] } : {}),
      ...(f.minutes !== undefined ? { endsAt: this.#c.o.clock.now() + f.minutes * MINUTE } : {}), ...(f.finish ? { finish: { ...f.finish } } : {}),
      ...(f.task !== undefined ? { task: f.task } : {}), ...(f.preset !== undefined ? { preset: f.preset } : {}), ...(f.image ? { image: f.image } : {}), ...(f.providerId ? { providerId: f.providerId } : {}),
      ...(f.disk ? { disk: f.disk } : {}),
    }
  }

  /** The start came to nothing after it had been launched: its terminal, its container, its record and its copy go. */
  async discard(id: string, terminalId?: string): Promise<void> {
    if (terminalId !== undefined) {
      await this.#c.endTerminal(terminalId)
      this.terminalOver(terminalId)
      // Its terminal bore its name, so the watcher lists it as a session that has ended: the person never had one.
      await this.#c.o.sessions.takeOff(id).catch(() => this.#c.report({ kind: "store_failed", what: "take_off" }))
    } else this.#over(id)
    await this.#overs.get(id)
    const copy = (await this.record(id))?.copy
    await this.#forget(id)
    const runner = this.runner()
    if (copy && !isRefusal(runner)) await runner.dropCopy(id).catch(() => this.#c.report({ kind: "not_known", request: "isolated", why: "copy_not_dropped" }))
  }
  async #forget(id: string): Promise<void> {
    this.#c.records.forget(id)
    if (!this.#c.isolated.delete(id)) return
    await this.#c.o.providers.uses(id, null).catch(() => {})
    await this.#c.o.storage.isolatedSessions.folder.remove(sealedRecord(id)).catch(() => this.#c.report({ kind: "store_failed", what: "isolated_record" }))
  }

  // ---- while it runs

  /** A person ends it: said before its terminal goes, so that whoever watches that knows why. False again when it couldn't be ended. */
  personEnds(id: string, ends = true): void {
    if (ends && this.#c.isolated.has(id)) this.#byPerson.add(id)
    else this.#byPerson.delete(id)
  }
  /** Whether a person ended it; answered once its end is finished. */
  async endedByPerson(id: string): Promise<boolean> {
    if (!this.#byPerson.has(id)) return false
    await this.#overs.get(id)
    return true
  }
  /** Its terminal is over, whatever ended it: its container goes, once. */
  terminalOver(terminalId: string): void {
    const id = this.#c.holds.get(terminalId)
    if (id === undefined) return
    this.#c.holds.delete(terminalId)
    this.#over(id)
  }
  #over(id: string): void {
    const runner = this.runner()
    if (isRefusal(runner)) return
    const p = (this.#overs.get(id) ?? Promise.resolve()).then(() => runner.over(id, this.#byPerson.has(id))).catch(() => this.#c.report({ kind: "not_known", request: "isolated", why: "over_failed" }))
      .then(() => {
        if (this.#overs.get(id) === p) this.#overs.delete(id)
      })
    this.#overs.set(id, p)
    this.#c.background(p)
  }
  /** One an earlier run of the server left: its container goes when its terminal ends. */
  adopt(terminalId: string, sessionId: string): void {
    this.#c.holds.set(terminalId, sessionId)
    if (!this.#c.alive(terminalId)) this.terminalOver(terminalId)
  }
  /** Which conversation the agent in its container has now; undefined: that can't be told. */
  async runs(id: string): Promise<string | undefined> {
    const runner = this.runner()
    return isRefusal(runner) ? undefined : runner.runs(id).catch(() => undefined)
  }
  /** A terminal's agent runs another conversation than before (cleared at the computer): the same container, so the same limits. */
  terminalShows(terminalId: string, now: string): void {
    const was = this.#c.holds.get(terminalId)
    if (was !== undefined && was !== now) this.#c.background(this.follow(was, now))
  }

  /** The conversation went on under a new id, in the same container: it stays isolated, with the same limits (TS-45). */
  async follow(from: string, to: string): Promise<void> {
    // The terminal's own change and the request that made it may both see it.
    if (from === to || this.#followed.has(`${from}>${to}`) || !this.#c.isolated.has(from)) return
    this.#followed.add(`${from}>${to}`)
    this.#c.isolated.add(to)
    for (const [tid, id] of this.#c.holds) if (id === from) this.#c.holds.set(tid, to)
    // With what is just being written to it, too: the old record is no longer changed once the new one is there.
    await (await this.#c.o.storage.isolatedSessions.open(from))?.idle()
    const was = await this.record(from)
    if (was) {
      try {
        await this.#c.o.storage.isolatedSessions.create({ ...structuredClone(was), sessionId: to, keptWith: was.keptWith ?? from })
      } catch {
        this.#c.report({ kind: "store_failed", what: "isolated_record" })
      }
    }
    const runner = this.runner()
    if (!isRefusal(runner)) await runner.follow(from, to).catch(() => this.#c.report({ kind: "not_known", request: "isolated", why: "follow_failed" }))
  }
}

const disks = (l: readonly WriteFolder[]): string => l.map((w) => `${w.dev}:${w.ino}:${w.folder}`).join("\n")
/** Whether a file of the computer's lies in what the session is given: another it couldn't open. */
function liesIn(file: string, folders: readonly string[]): boolean {
  try {
    const at = realpathSync(file)
    return folders.some((f) => at.startsWith(realpathSync(f) + path.sep))
  } catch {
    return false
  }
}
const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false)

/** Whether neither folder is the other or lies in it, wherever they really lead (TS-8). */
export async function apart(a: string, b: string): Promise<boolean> {
  const x = await fs.realpath(a).catch(() => null)
  if (x === null) return false
  const y = await fs.realpath(b).catch(() => path.resolve(b))
  const inside = (p: string, q: string): boolean => p === q || p.startsWith(q + path.sep)
  return !inside(x, y) && !inside(y, x)
}

/** The same record without the internet; what else was taken from it stays taken. */
function withoutReach(r: SealedFile): SealedFile {
  const { mayReach: _m, less, ...rest } = structuredClone(r)
  return { ...rest, network: "less", less: { network: "maker_only", clean: less?.clean ?? "no", ...(less?.tools ? { tools: less.tools } : {}) } }
}
/** What a yes was for, so that the same start can be made again later without asking, and no other (`ToWait.yes`). */
export const yesTo = (q: Question): string => createHash("sha256").update(JSON.stringify([q.kind, q.says, q.warning ?? "", q.command ?? ""])).digest("hex")
/** Whoever waited: what was agreed is agreed, and anything else ends it. */
export const agreedBefore = (deviceId: string, yes: readonly string[]): Ctx => ({
  deviceId, requestId: "", ask: ((...q: Question[]) => (q.every((x) => yes.includes(yesTo(x))) ? undefined : refuse("needs_confirmation", q[0]!.says))) as never,
})

/**
 * Asks for every yes a request needs, all at once and in their order. The refusal's own short sentence is the contract's for that kind; the question's
 * words say the rest.
 */
export function askAll(ctx: Ctx, questions: readonly Question[], short: (kind: string) => string): Reply | null {
  if (questions.length === 0) return null
  const no = ctx.ask(...questions)
  if (!no) return null
  const { refused } = no
  // One that waited has nobody to ask any more.
  return refused.confirmation ? ({ refused: { ...refused, says: short(refused.confirmation.kind) } } as Refusal) : no
}
