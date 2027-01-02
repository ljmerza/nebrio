/**
 * A conversation that goes to the other agent, or to another provider (PROTOCOL §6.5). Never one that would reach more by it than it was given
 * (TS-45): each agent and each provider is one more place that hears what is said.
 */
import { randomUUID } from "node:crypto"
import type { AnyRequest, Question, SessionMove } from "../../codec/src/index.ts"
import { handover, type Handover } from "../../conversations/src/index.ts"
import { isLimit } from "./accounts.ts"
import { CLAUDE_MODE, restoredCaution } from "./caution.ts"
import { isRefusal, ok, ownTurn, refuse, hasTurnGoing, asksOpen, waitsFor, type Core, type Ctx, type Here, type Refusal, type Reply } from "./core.ts"
import { asFirstMessage } from "./handed-over.ts"
import { askAll, type Isolated } from "./isolated.ts"
import type { Launcher } from "./launch.ts"
import type { Agent, Caution, GivenAsked, Known } from "./ports.ts"
import type { Restarts } from "./restart.ts"
import { SAYS } from "./says.ts"
import type { RunsOnChoice } from "./runs-on.ts"
import type { Starts } from "./start.ts"
import { no, type Starting, type StartResult } from "./starting.ts"

type MoveAgent = Extract<AnyRequest, { type: "session.move_agent" }>
/** Where a session goes, and what is so of it before anything is done. */
interface Way {
  to: Agent
  folder: string
  at: NonNullable<Known["at"]>
}

export class Moves {
  readonly #c: Core
  readonly #p: { starting: Starting; launcher: Launcher; isolated: Isolated; starts: Starts; restarts: Restarts; on: RunsOnChoice }

  constructor(c: Core, p: { starting: Starting; launcher: Launcher; isolated: Isolated; starts: Starts; restarts: Restarts; on: RunsOnChoice }) {
    this.#c = c
    this.#p = p
  }

  // ---- to the other agent

  async #way(w: Here): Promise<Way | Refusal> {
    if ((await this.#p.isolated.lessOf(w.id)) !== undefined) return refuse("forbidden", SAYS.lessStays)
    if (this.#c.isolated.has(w.id)) return refuse("machine_cannot", SAYS.isolatedStays)
    const to: Agent = w.agent === "codex" ? "claude_code" : "codex"
    if (to === "codex" && !this.#c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    const folder = this.#c.folderOf(w)
    const at = w.known?.at
    return at && folder !== undefined ? { to, folder, at } : refuse("machine_cannot", SAYS.conversationUnreadable)
  }
  /** What the other agent may read, as it stands now; null: nothing. */
  async #text(at: Way["at"], tell: MoveAgent["tell"]): Promise<Handover | null | Refusal> {
    if (tell.what === "nothing") return null
    const said = await handover(at, { ...(tell.what === "from" ? { from: tell.entryId } : {}), wentBack: this.#c.o.wentBack })
    if (said === null) return refuse("machine_cannot", SAYS.conversationUnreadable)
    // Nothing said yet is nothing to tell. A message that isn't there any more is another matter: the person meant that one.
    return said === "no_message" ? (tell.what === "all" ? null : refuse("gone", SAYS.noSuchMessage)) : said
  }

  async moveAgent(req: MoveAgent, ctx: Ctx): Promise<Reply> {
    const { starting, starts, restarts } = this.#p
    const answer = (r: StartResult): Reply => starting.answer(r, (x) => ({ sessionId: x.sessionId }))
    const key = `move:${this.#c.o.sessions.nameNow(req.sessionId.toLowerCase())}`
    const going = starting.going(key)
    const again = going ? await starting.inTime(going, this.#c.t.quickAnswerMs) : starting.recent(key)
    if (again) return answer(again)
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    const taken = restarts.taken(w.id)
    if (taken) return taken
    const f = await this.#way(w)
    if (isRefusal(f)) return f
    if (w.kind === "outside" && ownTurn(w.known)) return refuse("busy", SAYS.watchedAtWork, "later")
    const fits = starts.fits(f.to, req.caution ?? "ask")
    if (isRefusal(fits)) return fits
    const judged = await starts.folder(f.folder)
    if (isRefusal(judged)) return judged
    // Seen before anything ends: a session stopped for a move that then can't be would be stopped for nothing.
    if (await this.#asksTrust(f.to, judged.folder)) return refuse("busy", SAYS.trustBeforeMove(f.to, judged.folder))
    const on = this.#p.on.forStart(f.to, { runsOn: req.runsOn }, req.model)
    if (isRefusal(on)) return on
    const unasked = await starts.unasked(fits.caution, { ...judged, agent: f.to, deviceId: ctx.deviceId })
    if (isRefusal(unasked)) return unasked
    const told = await this.#text(f.at, req.tell)
    if (told && isRefusal(told)) return told
    // First who gets to read what, then what stops: the one can't be taken back, the other only costs time.
    const tells: Question[] = req.tell.what === "nothing" ? [] : [{ kind: "hand_over", says: told ? SAYS.tells(f.to, told, this.#atWork(w)) : SAYS.nothingToTell(f.to) }]
    const not = askAll(ctx, [...tells, ...this.#ends(w, f.to), ...unasked, ...on.questions], (kind) =>
      kind === "hand_over" ? SAYS.tellsShort(f.to) : kind === "interrupt_work" ? SAYS.moveShort(waitsFor(this.#known(w))) : starts.short(on.provider)(kind))
    if (not) return not
    return answer(await starting.once(key, () => restarts.alone(w.id, () => this.#toAgent(w, req, f.at, { ...fits, folder: judged.folder, asked: on.asked }, ctx.deviceId)), this.#c.t.quickAnswerMs))
  }

  #known(w: Here): Known | undefined {
    return this.#c.o.sessions.get(w.id) ?? w.known
  }
  #atWork(w: Here): boolean {
    const k = this.#known(w)
    return w.kind !== "outside" && w.kind !== "finished" && (hasTurnGoing(k) || asksOpen(k))
  }
  #ends(w: Here, to: Agent): Question[] {
    return this.#atWork(w) ? [{ kind: "interrupt_work", says: SAYS.moveSays(to, waitsFor(this.#known(w))) }] : []
  }
  async #asksTrust(to: Agent, folder: string): Promise<boolean> {
    if (to === "codex") {
      const no = this.#c.codex()?.wouldAsk(folder)
      return !!no && no.cause !== "folder_gone"
    }
    return (await this.#c.o.accounts.wouldAskTrust(this.#c.o.accounts.inUseId(to), folder).catch(() => undefined)) === true
  }

  async #toAgent(w: Here, req: MoveAgent, at: Way["at"], to: { agent: Agent; asked: GivenAsked; caution: Caution; folder: string }, deviceId: string): Promise<StartResult> {
    const { launcher, starts, restarts } = this.#p
    // Work under way ends before the other begins in the same folder. At rest the old one stays until the new one is there.
    const given = to.agent === "claude_code" ? await launcher.given(to.asked) : null
    if (given && isRefusal(given)) return no(given)
    const stopped = this.#atWork(w)
    if (stopped && !(await restarts.ended(w))) return no(refuse("busy", SAYS.moveNotEnded))
    // Read only now: what was still said until it stopped belongs to it.
    const told = await this.#text(at, req.tell)
    if (told && isRefusal(told)) return no(told)
    const model = req.model ? { model: req.model } : {}
    const providerId = given?.providerId ?? undefined
    let sessionId: string
    let accountId: string | undefined
    let asks = false
    if (given === null) {
      const got = await launcher.startCodex({ folder: to.folder, caution: to.caution, showInTerminal: true, ...model, ...(told ? { background: told.text } : {}) })
      if (isRefusal(got)) return no(got)
      ;({ sessionId, accountId } = got)
    } else {
      const id = randomUUID()
      const launched = await launcher.claude({ folder: to.folder, line: { sessionId: id, mode: CLAUDE_MODE[to.caution]!, ...model }, given })
      if (isRefusal(launched)) return no(launched)
      const s = await starts.watch(launched.terminalId, launched.account.folder, id, true)
      if (s.kind === "trust") {
        // That question isn't put to the person here: they are told what to do first (PROTOCOL §6.5).
        await this.#c.endTerminal(launched.terminalId)
        return no(refuse("busy", SAYS.trustBeforeMove(to.agent, to.folder)))
      }
      if (s.kind === "refused") return s
      ;({ sessionId, asks } = s)
      accountId = launched.account.accountId
    }
    await starts.began({
      sessionId, folder: to.folder, accountId, providerId, model: req.model, caution: to.caution, deviceId, asks, ...(told && to.agent === "claude_code" ? { first: asFirstMessage(w.id, told.text) } : {}),
    })
    await this.#wentOn(w, sessionId, "moved_agent", stopped)
    return { kind: "started", sessionId, asks }
  }
  /** The new one is there: the old one lets go, and each points to the other. */
  async #wentOn(w: Here, to: string, how: SessionMove["how"], stopped: boolean): Promise<void> {
    const ended = stopped || (w.kind !== "outside" && (await this.#p.restarts.ended(w)))
    await this.#c.o.sessions.move(w.id, { to, how, old: ended ? "finished" : "still_there", at: this.#c.o.clock.now() })
    this.#c.o.desk.follow(w.id, to)
    this.#c.o.desk.flush(to)
  }

  // ---- to another provider

  async moveProvider(req: Extract<AnyRequest, { type: "session.move_provider" }>, ctx: Ctx): Promise<Reply> {
    const { starting, starts, restarts, isolated } = this.#p
    const key = `provider:${this.#c.o.sessions.nameNow(req.sessionId.toLowerCase())}:${req.providerId}`
    const copied = (r: StartResult): Reply => starting.answer(r, (x) => ({ sessionId: x.sessionId, copied: true }))
    const going = starting.going(key)
    const again = going ? await starting.inTime(going, this.#c.t.quickAnswerMs) : starting.recent(key)
    if (again) return copied(again)
    // By a name it had before it is the same conversation still, held to the same.
    const less = (await isolated.lessOf(req.sessionId.toLowerCase())) ?? (await isolated.lessOf(this.#c.o.sessions.movedTo(req.sessionId.toLowerCase())?.to ?? ""))
    if (less === "maker_only" || less === "lost") return refuse("forbidden", SAYS.lessNoProvider)
    if (less === "places") return refuse("forbidden", SAYS.placesNoProvider)
    const w = this.#c.where(req.sessionId)
    if (w.kind === "gone" || w.kind === "moved") return this.#c.notThere(w)
    if (this.#c.isolated.has(w.id)) return refuse("forbidden", SAYS.isolatedKeepsProvider)
    if (w.agent === "codex") return refuse("feature_off", SAYS.onlyClaudeProviders)
    const providerId = req.providerId === "subscription" ? null : req.providerId
    const now = w.known?.summary.provider.id ?? this.#c.records.get(w.id)?.providerId ?? "subscription"
    if (now === req.providerId) return ok({ sessionId: w.id, copied: false })
    const provider = providerId === null ? null : this.#c.o.providers.get(providerId)
    if (providerId !== null && !provider) return refuse("feature_off", SAYS.noProvider, "no", { field: "providerId" })
    // A key for Anthropic has a folder of its own, so it can't stay the session it is: that is `session.move_to`.
    if ([now, req.providerId].some((id) => this.#c.o.accounts.entry(id)?.kind === "anthropic_key")) return refuse("feature_off", SAYS.anotherFolder)
    const state = await this.#c.now(w)
    if (state.working) return refuse("busy", SAYS.atWorkMove, "later")
    // What a limit stopped shows a menu of its agent's, and that is why the person moves it. Nothing else that stops a session puts one up:
    // beside another stop it is a question of its own.
    if (state.asks && !isLimit(w.known?.summary.stop?.wall)) return refuse("busy", SAYS.answerFirst)
    const taken = restarts.taken(w.id)
    if (taken) return taken
    const folder = await restarts.folder(w)
    if (isRefusal(folder)) return refuse("busy", folder.refused.says)
    const paid: Question[] = provider ? this.#p.on.paid(provider, undefined) : []
    const asks = restarts.asksBesides(w, ctx, SAYS.providerSays, paid, (kind) => (kind === "interrupt_work" ? SAYS.providerShort(waitsFor(this.#known(w))) : starts.short(provider)(kind)))
    const not = asks()
    if (not) return not
    const caution = restoredCaution(w.agent, this.#c.hadCaution(w.id, w.known))
    if (w.kind === "outside") return copied(await starting.once(key, () => restarts.copy(w, { caution, deviceId: ctx.deviceId, providerId }), this.#c.t.quickAnswerMs))
    const res = await restarts.restartHere(w, { caution, deviceId: ctx.deviceId, providerId }, asks)
    // The question about the folder waits, and a restart puts it to the person.
    return res.kind === "trust" ? refuse("busy", SAYS.trustAtRestart) : starting.answer(res, (x) => ({ sessionId: x.sessionId, copied: false }))
  }
}
