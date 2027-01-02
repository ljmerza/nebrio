/**
 * Sessions that come back: `session.pick_up`, `session.restart`, `session.end`, `session.clear`, and a restart this part makes itself for a change
 * that only a start can bring. Each goes on with its own account, its own provider, its own reach and never with a freer way of working than it had
 * (VS-8); nothing is ended that couldn't be begun again.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { AnyRequest, ModelRef, Question } from "../../codec/src/index.ts"
import { atComputer, type Whose } from "./accounts.ts"
import { CLAUDE_MODE, cautionFits, restoredCaution } from "./caution.ts"
import { EFFORTS, typeCommand } from "./claude.ts"
import { asksOpen, isRefusal, ok, ownTurn, refuse, hasTurnGoing, stopsWith, waitsFor, type Core, type Ctx, type Here, type Refusal, type Reply } from "./core.ts"
import { sleep } from "./drive.ts"
import { agreedBefore, askAll, yesTo, type Isolated } from "./isolated.ts"
import type { Jobs } from "./jobs.ts"
import type { Launcher } from "./launch.ts"
import type { ModelChoice } from "./model-from.ts"
import { OtherAccount, type OtherRequest } from "./other-account.ts"
import type { Caution, IsolatedFacts, Known, SealedFile, WaitedRequest } from "./ports.ts"
import { NEEDS_YES, SAYS, type Counted } from "./says.ts"
import type { RunsOnChoice } from "./runs-on.ts"
import type { Starts } from "./start.ts"
import { no, type Starting, type StartResult } from "./starting.ts"
import { LOOK_EVERY } from "./values.ts"

export type PickUpRequest = Extract<AnyRequest, { type: "session.pick_up" }>
export type RestartRequest = Extract<AnyRequest, { type: "session.restart" }>
export const comesBack = (id: string): string => `comes_back:${id}`

export interface Parts {
  c: Core
  starting: Starting
  launcher: Launcher
  isolated: Isolated
  models: ModelChoice
  whose: Whose
  starts: Starts
  jobs: Jobs
  on: RunsOnChoice
}
interface Back {
  caution: Caution
  deviceId: string
  /** The model that is standard now, where it goes over to it. */
  modelNow?: ModelRef | undefined
  isolated?: { record: SealedFile; facts: IsolatedFacts } | undefined
  /** Another provider than the one it had; null: the subscription. */
  providerId?: string | null
  /** It comes from the line, where its memory was given to it. */
  waited?: boolean
}

export class Restarts {
  readonly #p: Parts
  readonly #c: Core
  readonly #other: OtherAccount
  /** Sessions that are being ended, moved or started again: nothing else does so meanwhile. */
  readonly #alone = new Set<string>()
  /** Restarts going on: a second press gets the first one's answer. */
  readonly #restarts = new Map<string, Promise<Reply>>()
  /** Restarts answered "still starting": the press that asks again hears how that one went. */
  readonly #owed = new Set<string>()
  readonly #cleared = new Map<string, { to: string; at: number }>()

  constructor(p: Parts) {
    this.#p = p
    this.#c = p.c
    this.#other = new OtherAccount(p, this)
  }

  /** Whether something else is being done to it; null: it is free. */
  taken(id: string): Refusal | null {
    return this.#alone.has(id) || this.#p.starting.going(comesBack(id)) ? this.#c.stillStarting() : null
  }
  async alone<T>(id: string, job: () => Promise<T>): Promise<T> {
    this.#alone.add(id)
    try {
      return await job()
    } finally {
      this.#alone.delete(id)
    }
  }

  // ---- what every coming back needs

  /** Its folder is there; an isolated one's is the one its record names. */
  async folder(w: Here): Promise<{ folder: string } | Refusal> {
    const record = await this.#p.isolated.record(w.id)
    const folder = record?.writeFolder || this.#c.folderOf(w)
    if (folder && fs.existsSync(folder)) return { folder }
    if (record?.copy) return refuse("folder_gone", SAYS.copyGone)
    return refuse("folder_gone", folder ? SAYS.sessionFolderGone(folder) : SAYS.sessionGone)
  }
  /** What must be there to begin it again: Codex in use, its account not removed, its provider still set up. */
  #can(w: Here): Refusal | null {
    if (w.agent === "codex" && !this.#c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    if (this.#c.isolated.has(w.id)) return null
    // The provider first: with a key for Anthropic its folder goes too, and it is the key the person has to put back.
    const providerId = this.#p.whose.providerId(w.id, w.known)
    if (providerId !== undefined && !this.#c.o.providers.get(providerId)) return refuse("machine_cannot", SAYS.providerGone)
    const own = this.#p.whose.own(w.id, w.agent, w.known)
    return isRefusal(own) ? own : null
  }
  /** An isolated one goes back only into a container, after its yes again. Null: it isn't isolated. */
  async #isolated(w: Here, deviceId: string, trust: { questionId: string; digest: string } | undefined, noInternet = false): Promise<{ record: SealedFile; facts: IsolatedFacts; questions: Question[] } | Refusal | null> {
    if (!this.#c.isolated.has(w.id)) return null
    const again = await this.#p.isolated.again(w.id, noInternet)
    if (isRefusal(again)) return again
    const asked = await this.#p.isolated.asked(again.record.copy?.real ?? again.facts.folder, deviceId, trust)
    if (asked) return asked
    // The places it may reach had their own yes when it began, and its list never grows (§11.13).
    // One that gave way is as if nothing had been (DESIGN §10.34): it was the server that ended it, and the yes it began with holds for it as it was.
    return { ...again, questions: again.record.overBecause === "gave_way" ? [] : this.#p.isolated.questions({ ...again.facts, ownNames: [] }) }
  }

  /** Brings a session back with its own account in a held terminal, in its container, or through Codex's server. */
  async bringBack(w: Here, folder: string, b: Back): Promise<StartResult> {
    const { launcher, whose, models, starting, isolated } = this.#p
    // Read once it has ended, so that nothing chosen in it at the last moment is missed. Another provider has another usual model.
    const had = b.providerId === undefined ? models.now(w.id, w.known) : { from: "standard" as const, model: undefined, label: undefined }
    const model = b.modelNow?.id ?? had.model
    const effort = w.known?.summary.effort
    const line = { ...(model ? { model } : {}), ...(effort && EFFORTS.includes(effort) ? { effort } : {}) }
    const moved = b.modelNow ? { modelNow: b.modelNow } : {}
    const providerId = b.providerId === undefined ? whose.providerId(w.id, w.known) : b.providerId ?? undefined
    const helperType = this.#c.records.get(w.id)?.helperType
    const done = async (sessionId: string, asks: boolean, accountId?: string): Promise<StartResult> => {
      if (sessionId !== w.id) await this.copied(w.id, sessionId)
      if (b.providerId !== undefined) await this.#uses(sessionId, b.providerId)
      this.#c.records.keep(sessionId, {
        folder, added: b.isolated ? [...b.isolated.facts.readFolders, ...b.isolated.facts.writeFolders.map((x) => x.folder)] : [],
        ...(accountId !== undefined ? { accountId } : {}), ...(providerId !== undefined ? { providerId } : {}),
        ...(helperType !== undefined ? { helperType } : {}),
      })
      // From here on it is what it was, whatever starting it with a model may write into its conversation.
      if (had.from) models.chose(sessionId, had.from, model, b.modelNow?.label ?? had.label)
      this.#c.giveCaution(sessionId, b.caution)
      this.#c.o.desk.flush(sessionId)
      return { kind: "started", sessionId, asks, ...moved }
    }

    const provider = providerId === undefined ? null : this.#c.o.providers.get(providerId)
    if (providerId !== undefined && !provider) return no(refuse("machine_cannot", SAYS.providerGone))
    if (b.isolated) {
      const { record, facts } = b.isolated
      const got = await isolated.launch(w.id, facts, { ...line, ...(helperType !== undefined ? { helperType } : {}), resume: true }, { back: record })
      if (got === "no_memory") return this.#waitsInLine(w, b, { record, facts })
      if (isRefusal(got)) return no(got)
      if (got.terminalId === undefined) return done(got.sessionId, false)
      const s = await this.#p.starts.watch(got.terminalId, undefined, w.id)
      if (s.kind === "ready") return done(s.sessionId, s.asks)
      await this.#c.endTerminal(got.terminalId)
      return no(s.kind === "trust" ? refuse("busy", SAYS.askedAgain, "later") : s.reply)
    }
    const own = whose.own(w.id, w.agent, w.known)
    if (isRefusal(own)) return no(own)
    if (w.agent === "codex") {
      const got = await launcher.startCodex({ folder, caution: b.caution, pickUp: w.id, showInTerminal: true, ...line }, own)
      return isRefusal(got) ? no(got) : done(got.sessionId, false, got.accountId)
    }
    const given = await launcher.given({ accountId: own.accountId, providerId: providerId ?? null })
    if (isRefusal(given)) return no(given)
    const launched = await launcher.claude({ folder, line: { resume: w.id, mode: CLAUDE_MODE[b.caution]!, ...line }, startedFor: w.id, given })
    if (isRefusal(launched)) return no(launched)
    const { terminalId } = launched
    const settle = async (): Promise<StartResult> => {
      const s = await this.#p.starts.watch(terminalId, own.folder, w.id, true)
      if (s.kind === "trust") {
        return starting.asks(terminalId, folder, s, {
          key: comesBack(w.id), sessionId: w.id, startedFor: w.id, deviceId: b.deviceId, says: SAYS.trustWithAccount, command: atComputer(own, `claude --resume ${w.id}`), before: () => null, then: settle,
        })
      }
      return s.kind === "ready" ? done(s.sessionId, s.asks, own.accountId) : s
    }
    return settle()
  }

  /** It isn't running and there isn't memory for it: it stands in the line, whatever brought it back, and is picked up when its turn comes. */
  #waitsInLine(w: Here, b: Back, { facts }: NonNullable<Back["isolated"]>): Promise<StartResult> | StartResult {
    if (b.waited) return { kind: "no_memory" }
    const { isolated } = this.#p
    return isolated.waits({
      type: "session.pick_up", deviceId: b.deviceId, by: { kind: "device", deviceId: b.deviceId, deviceName: this.#c.o.deviceName(b.deviceId) ?? "" }, fields: { sessionId: w.id }, sessionId: w.id,
      yes: isolated.questions({ ...facts, ownNames: [] }).map(yesTo), facts, name: w.known?.summary.name.text.text || path.basename(facts.folder),
    })
  }
  /** One that waited in the line, picked up as it was agreed. */
  pickUpWaited(r: WaitedRequest): Promise<Reply> {
    return this.pickUp({ sessionId: r.sessionId }, agreedBefore(r.deviceId, r.yes), true)
  }

  async #uses(sessionId: string, providerId: string | null): Promise<void> {
    await this.#c.o.providers.uses(sessionId, providerId).catch(() => this.#c.report({ kind: "store_failed", what: "session_provider" }))
    const p = providerId === null ? null : this.#c.o.providers.get(providerId)
    this.#c.o.sessions.part(sessionId, "provider", p && { id: p.id, name: p.name })
  }

  /**
   * A copy of a conversation that runs where the server can only watch, in a held terminal under a new id; the one it is of stays as it is. With
   * `providerId` the copy goes on with that provider and its usual model.
   */
  async copy(w: Here, b: Pick<Back, "caution" | "deviceId" | "providerId">): Promise<StartResult> {
    const at = await this.folder(w)
    if (isRefusal(at)) return no(at)
    if (w.agent === "codex") return no(refuse("not_controllable", SAYS.watched))
    const cannot = b.providerId === undefined ? this.#can(w) : null
    if (cannot) return no(cannot)
    if (!w.known?.at) return no(refuse("busy", SAYS.nothingSaid))
    const own = this.#p.whose.own(w.id, w.agent, w.known)
    if (isRefusal(own)) return no(own)
    const moves = b.providerId !== undefined
    const providerId = b.providerId === undefined ? this.#p.whose.providerId(w.id, w.known) : b.providerId ?? undefined
    const provider = providerId === undefined ? null : this.#c.o.providers.get(providerId)
    if (providerId !== undefined && !provider) return no(refuse("machine_cannot", SAYS.providerGone))
    const had = moves ? { from: "standard" as const, model: undefined, label: undefined } : this.#p.models.now(w.id, w.known)
    const id = randomUUID()
    const given = await this.#p.launcher.given({ accountId: own.accountId, providerId: providerId ?? null })
    if (isRefusal(given)) return no(given)
    const launched = await this.#p.launcher.claude({
      folder: at.folder, line: { resume: w.id, fork: id, mode: CLAUDE_MODE[b.caution]!, ...(had.model ? { model: had.model } : {}) }, given,
    })
    if (isRefusal(launched)) return no(launched)
    const s = await this.#p.starts.watch(launched.terminalId, own.folder, id)
    if (s.kind === "trust") {
      // Neither request that makes a copy has a word for that question.
      await this.#c.endTerminal(launched.terminalId)
      return no(refuse("busy", SAYS.trustBeforeMove("claude_code", at.folder)))
    }
    if (s.kind === "refused") return s
    await this.#p.starts.began({ sessionId: id, folder: at.folder, accountId: own.accountId, providerId, caution: b.caution, deviceId: b.deviceId, asks: s.asks })
    if (had.from) this.#p.models.chose(id, had.from, had.model, had.label)
    await this.#c.o.sessions.move(w.id, { to: id, how: moves ? "moved_provider" : "copied", old: "still_there", at: this.#c.o.clock.now() })
    if (moves) this.#c.o.desk.follow(w.id, id)
    this.#c.o.desk.flush(id)
    return { kind: "started", sessionId: id, asks: s.asks }
  }

  /** With the way of working it has, for a message that can't go to where it runs. */
  copyAsIs(w: Here, deviceId: string): Promise<StartResult> {
    return this.copy(w, { caution: restoredCaution(w.agent, this.#c.hadCaution(w.id, w.known)), deviceId })
  }

  /** It came back under another id, as a copy: what waits for it follows, and what it was given holds. */
  async copied(from: string, to: string): Promise<void> {
    await this.#p.isolated.follow(from, to)
    this.#c.records.follow(from, to)
    await this.#c.o.sessions.move(from, { to, how: "copied", old: "finished", at: this.#c.o.clock.now() })
    this.#c.o.desk.follow(from, to)
  }

  /** The trust question its own coming back waits at: answered by this request, or put to the person again without ending anything. */
  async #ownTrust(id: string, trust: { questionId: string; digest: string } | undefined, ctx: Ctx): Promise<StartResult | Reply | undefined> {
    const said = trust ? await this.#p.starting.said(trust, comesBack(id), ctx) : undefined
    if (said) return said
    const standing = this.#p.starting.standing(comesBack(id))
    return standing && !this.#p.starting.answeredThere(standing.wait) ? standing : undefined
  }

  // ---- session.pick_up

  async pickUp(req: Omit<PickUpRequest, "requestId" | "type">, ctx: Ctx, waited = false): Promise<Reply> {
    const other = req.accountId === undefined && req.runsOn === undefined ? undefined : { ...req, type: "session.pick_up" } as OtherRequest
    const heard = other && (await this.#other.again(other, ctx))
    if (heard) return heard
    const answer = (res: StartResult | Reply): Reply => this.#p.starting.answer(res, (r) => ({ sessionId: r.sessionId }))
    const w = await this.#c.whereSettled(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (other && this.#other.isOther(w, other)) return this.#other.proceedWith(w, other, ctx)
    const said = await this.#ownTrust(w.id, this.#c.isolated.has(w.id) ? undefined : req.trust, ctx)
    if (said) return answer(said)
    const key = comesBack(w.id)
    const going = this.#p.starting.going(key)
    if (going) return answer(await this.#p.starting.inTime(going))
    // Already up: the same session, so that pressing twice gives one.
    if (w.kind !== "finished") return ok({ sessionId: w.id })
    const standing = waited ? undefined : this.#p.isolated.waitsAs(w.id)
    if (standing !== undefined) return answer({ kind: "waits", sessionId: w.id, waitId: standing })
    const taken = this.taken(w.id)
    if (taken) return taken
    const at = await this.folder(w)
    if (isRefusal(at)) return at
    const cannot = this.#can(w)
    if (cannot) return cannot
    const noInternet = req.noInternet === true && this.#c.isolated.has(w.id)
    const isolated = await this.#isolated(w, ctx.deviceId, req.trust, noInternet)
    if (isRefusal(isolated)) return isolated
    const chosen = isolated ? { caution: "skip_asking" as const, questions: isolated.questions } : await this.cautionFor(w, req.caution, at.folder, ctx.deviceId)
    if (isRefusal(chosen)) return chosen
    const not = askAll(ctx, chosen.questions, isolated ? this.#p.isolated.shortOf(isolated.facts) : () => SAYS.wontAsk)
    if (not) return not
    if (noInternet && !(await this.#p.isolated.takeInternet(w.id).catch(() => false))) return refuse("server_broke", SAYS.startBroke, "later")
    // One that waits to go on with another account goes: the person chose its own.
    await this.#p.starting.dropHold(this.#p.starting.waitsOf(w.id))
    // It isn't running: whatever start is remembered of it has ended since.
    this.#p.starting.forget(key)
    return answer(await this.#p.starting.once(key, () => this.bringBack(w, at.folder, { caution: chosen.caution, deviceId: ctx.deviceId, isolated: isolated ?? undefined, waited })))
  }

  /** The one named, which may need a yes, or the one it had. */
  async cautionFor(w: Here, wanted: string | undefined, folder: string, deviceId: string): Promise<{ caution: Caution; questions: Question[] } | Refusal> {
    if (wanted === undefined) return { caution: restoredCaution(w.agent, this.#c.hadCaution(w.id, w.known)), questions: [] }
    if (!cautionFits(w.agent, wanted)) return refuse("invalid", SAYS.cautionUnknown(w.agent), "no", { field: "caution" })
    const questions = await this.#p.starts.unasked(wanted, { agent: w.agent, folder, deviceId })
    return isRefusal(questions) ? questions : { caution: wanted, questions }
  }

  // ---- session.restart

  interrupts(k: Known | undefined): Question[] {
    return hasTurnGoing(k) || asksOpen(k) ? [{ kind: "interrupt_work", says: SAYS.restartSays(waitsFor(k)) }] : []
  }
  /**
   * What a change that ends its program would stop beside the session's own turn, which such a change waits for: nothing the session set going is
   * stopped by a press that didn't say so. Where the server only watches, nothing is ended.
   */
  besides(w: Here, says: (l: Counted) => string): Question[] {
    const k = this.#c.o.sessions.get(w.id) ?? w.known
    return w.kind !== "outside" && w.kind !== "finished" && hasTurnGoing(k) && !ownTurn(k) ? [{ kind: "interrupt_work", says: says(waitsFor(k)) }] : []
  }
  /** For a restart the person didn't ask for in so many words: all that stops with it, and that it isn't known where it isn't. */
  allThatStops(w: Here): Question[] {
    const k = this.#c.o.sessions.get(w.id) ?? w.known
    const stops = stopsWith(k)
    if (stops.length > 0) return [{ kind: "interrupt_work", says: SAYS.restartSays(stops) }]
    return k?.summary.awaited ? [] : [{ kind: "interrupt_work", says: SAYS.restartStopsAny }]
  }
  /** Asks for that beside `others`, each time as things are then: what it began since the first time was never said yes to, so nothing is stopped. */
  asksBesides(w: Here, ctx: Ctx, says: (l: Counted) => string, others: readonly Question[], short: (kind: string) => string, stops = (): Question[] => this.besides(w, says)): () => Refusal | null {
    let first: number | undefined
    return () => {
      const questions = [...stops(), ...others]
      first ??= questions.length
      return questions.length > first ? refuse("busy", SAYS.beganToWork, "now") : (askAll(ctx, questions, short) as Refusal | null)
    }
  }

  async restart(req: Omit<RestartRequest, "requestId" | "type">, ctx: Ctx): Promise<Reply> {
    const other = req.accountId === undefined && req.runsOn === undefined ? undefined : { ...req, type: "session.restart" } as OtherRequest
    const heard = other && (await this.#other.again(other, ctx))
    if (heard) return heard
    const { starting } = this.#p
    // It ended, and what it had wasn't enough for it to begin again: it waits in the line, which every device is shown.
    const answer = (res: StartResult | Reply): Reply =>
      "kind" in res && res.kind === "waits" ? ok({ done: true, already: false }) : starting.answer(res, (r) => ({ done: true, already: false, ...(r.modelNow ? { modelNow: r.modelNow } : {}) }))
    const w = await this.#c.whereSettled(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (other && this.#other.isOther(w, other)) return this.#other.proceedWith(w, other, ctx)
    const said = await this.#ownTrust(w.id, this.#c.isolated.has(w.id) ? undefined : req.trust, ctx)
    if (said) return this.#atRestart(answer(said))
    if (w.kind === "outside") return this.#c.notHeld(w)
    const going = this.#restarts.get(w.id)
    if (going) return going
    const key = comesBack(w.id)
    const starts = starting.going(key)
    if (starts) return this.#hears(w.id, starts, answer)
    const before = this.#owed.delete(w.id) && w.kind !== "finished" ? starting.recent(key) : undefined
    if (before) return answer(before)

    const at = await this.folder(w)
    if (isRefusal(at)) return at
    const cannot = this.#can(w)
    if (cannot) return cannot
    const isolated = await this.#isolated(w, ctx.deviceId, req.trust)
    if (isRefusal(isolated)) return isolated
    const questions = (): Question[] => [...this.interrupts(this.#c.o.sessions.get(w.id) ?? w.known), ...(isolated?.questions ?? [])]
    const short = (kind: string): string =>
      kind === "interrupt_work" ? SAYS.restartShort(waitsFor(this.#c.o.sessions.get(w.id) ?? w.known)) : isolated ? this.#p.isolated.shortOf(isolated.facts)(kind) : NEEDS_YES
    const first = questions()
    const not = askAll(ctx, first, short)
    if (not) return not
    const modelAfterMove = isolated ? undefined : await this.#p.models.movesTo(w)
    // It may have begun to work, or have set more going, while that was asked: then the yes was for something else.
    const since = questions()
    if (since.length > first.length) return refuse("busy", SAYS.beganToWork, "now")
    const again = since.length === first.length ? askAll(ctx, since, short) : null
    if (again) return again
    const meanwhile = this.#restarts.get(w.id)
    if (meanwhile) return meanwhile
    // The mode that skips asking is never restored, but in a container, where nothing else is.
    const caution = isolated ? "skip_asking" : restoredCaution(w.agent, this.#c.hadCaution(w.id, w.known))
    const taken = this.taken(w.id)
    if (taken) return taken
    const run = this.alone(w.id, async (): Promise<Reply> => {
      await starting.dropHold(starting.waitsOf(w.id))
      if (w.kind === "job") {
        const done = await this.#p.jobs.restart(w, at.folder, modelAfterMove)
        return isRefusal(done) ? this.#atRestart(done) : done === "again" ? answer({ kind: "started", sessionId: w.id, asks: false, ...(modelAfterMove ? { modelNow: modelAfterMove } : {}) }) : this.#c.notSeen("session.restart", "job")
      }
      const no = await this.#wouldRefuse(w, at.folder)
      if (no) return this.#atRestart(no)
      if (!(await this.ended(w))) return this.#c.notSeen("session.restart", "not_ended")
      starting.forget(key)
      const res = await starting.once(key, () => this.bringBack(w, at.folder, { caution, deviceId: ctx.deviceId, modelNow: modelAfterMove, isolated: isolated ?? undefined }))
      if (res.kind === "slow") this.#owed.add(w.id)
      return this.#atRestart(answer(res))
    }).finally(() => this.#restarts.delete(w.id))
    this.#restarts.set(w.id, run)
    return run
  }
  async #hears(id: string, res: Promise<StartResult>, answer: (r: StartResult) => Reply): Promise<Reply> {
    const r = await this.#p.starting.inTime(res)
    if (r.kind === "slow") this.#owed.add(id)
    else this.#owed.delete(id)
    return this.#atRestart(answer(r))
  }
  /** A restart says `forbidden` only of an account or an entry that was named (PROTOCOL §11.17). What only the person at the computer can do is said all the same. */
  #atRestart(r: Reply): Reply {
    if (!isRefusal(r) || r.refused.cause !== "forbidden") return r
    const { howAtTerminal } = r.refused
    return refuse("busy", r.refused.says, "no", howAtTerminal ? { howAtTerminal } : {})
  }

  /** Whether it couldn't be started again as `bringBack` would: looked at before anything of it ends. */
  async #wouldRefuse(w: Here, folder: string, provider?: string | null): Promise<Refusal | null> {
    if (w.agent !== "claude_code" || this.#c.isolated.has(w.id)) return null
    const own = this.#p.whose.own(w.id, w.agent, w.known)
    if (isRefusal(own)) return own
    const id = provider === undefined ? this.#p.whose.providerId(w.id, w.known) : provider ?? undefined
    const given = await this.#p.launcher.given({ accountId: own.accountId, providerId: id ?? null })
    return isRefusal(given) ? given : this.#p.launcher.wouldRefuse({ folder, given })
  }

  /** Lets go of the program that runs it. False: it couldn't be seen to end. */
  async ended(w: Here): Promise<boolean> {
    switch (w.kind) {
      case "terminal": {
        const ended = await this.#c.onTerminal(w.terminalId, w.id, () => this.#c.endTerminal(w.terminalId))
        // Its container goes before a new one is made.
        if (ended) this.#p.isolated.terminalOver(w.terminalId)
        return ended
      }
      case "codex": return (await this.#c.codex()?.end(w.id).catch(() => undefined))?.outcome === "done"
      case "job": return this.#p.jobs.stop(w, this.#c.folderOf(w))
      case "finished": return true
      case "outside": return false
    }
  }

  /** A restart, its own turn over, that this part makes for a change only a start brings; it goes over to the newest model as any other does (§11.7). `still`: what was said yes to, looked at once more right before anything ends. */
  async restartHere(w: Here, b: Omit<Back, "modelNow">, still: () => Refusal | null): Promise<StartResult> {
    const at = await this.folder(w)
    if (isRefusal(at)) return no(at)
    const cannot = b.providerId === undefined ? this.#can(w) : null
    if (cannot) return no(cannot)
    const taken = this.taken(w.id)
    if (taken) return no(taken)
    const modelNow = b.providerId === undefined ? await this.#p.models.movesTo(w, this.#c.t.standardMs / 2) : undefined
    if ((await this.#c.now(w)).working) return no(refuse("busy", SAYS.stopFirst))
    const not = still()
    if (not) return no(not)
    return this.alone(w.id, async () => {
      const refused = await this.#wouldRefuse(w, at.folder, b.providerId)
      if (refused) return no(refused)
      if (!(await this.ended(w))) return no(this.#c.notSeen("restart_in_place", "not_ended"))
      this.#p.starting.forget(comesBack(w.id))
      return this.#p.starting.once(comesBack(w.id), () => this.bringBack(w, at.folder, { ...b, modelNow }), this.#c.t.quickAnswerMs / 2)
    })
  }

  // ---- session.move_to

  async moveTo(req: { sessionId: string; runsOn: string; trust?: { questionId: string; digest: string } | undefined }, ctx: Ctx): Promise<Reply> {
    const to: OtherRequest = { type: "session.move_to", sessionId: req.sessionId, runsOn: req.runsOn, ...(req.trust ? { trust: req.trust } : {}) }
    const heard = await this.#other.again(to, ctx)
    if (heard) return heard
    const w = await this.#c.whereSettled(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    return this.#other.proceedWith(w, to, ctx)
  }

  /** In the folder it is in, with another entry: the program that runs it ends, and it comes back as the session it is. What was agreed is looked at once more by `still`. */
  goesOnHere(w: Here, folder: string, b: Pick<Back, "caution" | "deviceId" | "isolated" | "providerId">, ready: () => Promise<Refusal | null>): Promise<StartResult> {
    return this.alone(w.id, async () => {
      if (!(await this.ended(w))) return no(this.#c.notSeen("session.move_to", "not_ended"))
      const not = await ready()
      if (not) return no(not)
      await this.#p.starting.dropHold(this.#p.starting.waitsOf(w.id))
      this.#p.starting.forget(comesBack(w.id))
      return this.#p.starting.once(comesBack(w.id), () => this.bringBack(w, folder, b))
    })
  }

  // ---- session.end

  async end(sessionId: string, ctx: Ctx | null): Promise<Reply> {
    const w = await this.#c.whereSettled(sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.kind === "finished") {
      // Nothing of it stays waiting at a trust question either.
      const waits = this.#p.starting.waitsOf(w.id)
      await this.#p.starting.dropHold(waits)
      return ok({ done: true, already: waits.length === 0 })
    }
    if (w.kind === "outside") return this.#c.notHeld(w, w.agent === "codex" ? "Press Ctrl+C twice in its terminal." : "Type /exit in its terminal.")
    const no = ctx && askAll(ctx, [{ kind: "end_job", says: SAYS.endSays(w.agent, waitsFor(w.known)) }], () => SAYS.endShort)
    if (no) return no
    await this.#p.starting.dropHold(this.#p.starting.waitsOf(w.id))
    this.#p.starting.forget(comesBack(w.id))
    this.#p.isolated.personEnds(w.id)
    if (await this.alone(w.id, () => this.ended(w))) return ok({ done: true, already: false })
    this.#p.isolated.personEnds(w.id, false)
    return w.kind === "job" ? refuse("machine_cannot", SAYS.jobNotStopped) : this.#c.notSeen("session.end", "not_ended")
  }

  // ---- session.clear

  async clear(sessionId: string): Promise<Reply> {
    const w = this.#c.where(sessionId)
    const done = this.#cleared.get(sessionId.toLowerCase())
    if (done && this.#c.o.clock.now() - done.at <= this.#c.t.twiceMs) return ok({ sessionId: done.to })
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (w.kind !== "terminal" && w.kind !== "codex") return this.#c.notHeld(w, "Type /clear in its terminal.")
    const now = await this.#c.now(w)
    // Codex goes on as another session and the old one ends, with all it set going; Claude Code's program stays, and what it set going with it.
    if (now.working || (w.kind === "codex" && hasTurnGoing(w.known))) return refuse("busy", SAYS.stopFirst)
    if (now.asks) return refuse("busy", SAYS.answerFirst)
    return w.kind === "codex" ? this.#clearCodex(w) : this.#clearClaude(w)
  }
  async #clearCodex(w: Extract<Here, { kind: "codex" }>): Promise<Reply> {
    const at = await this.folder(w)
    if (isRefusal(at)) return at
    if (this.#c.isolated.has(w.id)) return refuse("machine_cannot", SAYS.codexIsolatedClear)
    const own = this.#p.whose.own(w.id, "codex", w.known)
    if (isRefusal(own)) return own
    const had = this.#p.models.now(w.id, w.known)
    const caution = this.#c.hadCaution(w.id, w.known)
    const got = await this.#p.launcher.startCodex({
      folder: at.folder, caution: caution !== undefined && cautionFits("codex", caution) ? caution : "ask", showInTerminal: true, ...(had.model ? { model: had.model } : {}),
    }, own)
    if (isRefusal(got)) return got
    if (!(await this.ended(w))) this.#c.report({ kind: "not_known", request: "session.clear", why: "not_ended" })
    return this.#clearedTo(w, got.sessionId)
  }
  #clearClaude(w: Extract<Here, { kind: "terminal" }>): Promise<Reply> {
    const { terminalId } = w
    return this.#c.onTerminal(terminalId, w.id, async () => {
      const typed = await typeCommand(this.#c.d, terminalId, "/clear")
      if (!typed.ok) return this.#c.notTyped("session.clear", typed.why)
      // The program stays and its process file names the new conversation.
      for (const until = Date.now() + this.#c.t.commandMs; Date.now() < until; await sleep(LOOK_EVERY)) {
        const to = this.#c.isolated.has(w.id) ? await this.#p.isolated.runs(w.id) : this.#c.fileSession(terminalId)
        if (to !== undefined && to !== w.id) return this.#clearedTo(w, to)
      }
      return this.#c.notSeen("session.clear", "no_new_id")
    })
  }
  async #clearedTo(w: Here, to: string): Promise<Reply> {
    this.#cleared.set(w.id, { to, at: this.#c.o.clock.now() })
    const had = this.#p.models.now(w.id, w.known)
    const caution = this.#c.hadCaution(w.id, w.known)
    await this.#p.isolated.follow(w.id, to)
    this.#c.records.follow(w.id, to)
    await this.#c.o.sessions.move(w.id, { to, how: "cleared", old: "still_there", at: this.#c.o.clock.now() })
    this.#c.o.desk.follow(w.id, to)
    if (had.from) this.#p.models.chose(to, had.from, had.model, had.label)
    if (caution !== undefined && cautionFits(w.agent, caution)) this.#c.giveCaution(to, caution)
    return ok({ sessionId: to })
  }
}
