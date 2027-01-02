/**
 * A conversation that goes on with another account (PROTOCOL §11.5) or with anything else Claude Code runs on (§11.21): only because the person chose it and said yes, never because its own stands at a
 * limit, which is looked at when it is asked, at the yes and right before anything starts (TS-94). The new session is started first, and the old one
 * ends only once it is there: where it can't be, nothing was lost.
 */
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { ISOLATED_SIGN_IN, type AnyRequest, type Question } from "../../codec/src/index.ts"
import { atComputer } from "./accounts.ts"
import { CLAUDE_MODE } from "./caution.ts"
import { EFFORTS } from "./claude.ts"
import { asksOpen, hasTurnGoing, isRefusal, ok, refuse, waitsFor, type Ctx, type Here, type Refusal, type Reply } from "./core.ts"
import { allThatWasSaid, asFirstMessage } from "./handed-over.ts"
import { askAll } from "./isolated.ts"
import type { AccountStart, Agent, Caution, GivenAsked, Known } from "./ports.ts"
import { comesBack, type Parts, type Restarts } from "./restart.ts"
import { NEEDS_YES, SAYS } from "./says.ts"
import { no, type StartResult } from "./starting.ts"

type Asked = Extract<AnyRequest, { type: "session.pick_up" | "session.restart" }>
/** `accountId`, or what it is to run on (§11.21): never both. */
export type OtherRequest = { type: Asked["type"] | "session.move_to"; sessionId: string; accountId?: string; runsOn?: string; caution?: string; trust?: { questionId: string; digest: string } }

interface Go {
  w: Here
  at: NonNullable<Known["at"]>
  /** Absent for Codex, which has accounts alone. */
  asked?: GivenAsked
  to: AccountStart
  /** It keeps its model: between two accounts, where the same ones are offered. */
  keepsModel: boolean
  how: "moved_account" | "moved_provider"
  folder: string
  caution: Caution
  deviceId: string
  key: string
  limited(): Refusal | null
  before(ctx: Ctx): Reply | null
}
interface Up {
  terminalId: string
  /** The id it was given. */
  id: string
  /** What it is told, where it couldn't open the conversation. */
  words: string | undefined
  /** How far the conversation had come as it was read. */
  read: string
}

export class OtherAccount {
  readonly #p: Parts
  readonly #r: Restarts
  /** Agents that were seen not to open a conversation from another account's folder: asked in other words from then on. */
  readonly #byText = new Set<Agent>()

  constructor(p: Parts, r: Restarts) {
    this.#p = p
    this.#r = r
  }

  #answer(req: OtherRequest, res: StartResult | Reply): Reply {
    // One in the line for memory is there all the same, under its id.
    if ("kind" in res && res.kind === "waits" && req.type !== "session.pick_up") return ok(req.type === "session.move_to" ? { sessionId: res.sessionId } : { done: true, already: false })
    return this.#p.starting.answer(res, (r) => (req.type === "session.move_to" ? { sessionId: r.sessionId, ...(r.handedOver ? { handedOver: true } : {}) } : req.type === "session.pick_up" ? { sessionId: r.sessionId } : { done: true, already: false, sessionId: r.sessionId, ...(r.handedOver ? { handedOver: true } : {}) }))
  }

  /** Whether the request names something else than the session has. One without an account has every named one for another. */
  isOther(w: Here, { accountId, runsOn }: OtherRequest): boolean {
    const { whose } = this.#p
    if (runsOn !== undefined) return w.agent === "codex" || this.#p.on.of(w.id, w.known) !== runsOn
    return whose.hasNone(w.id, w.known) !== undefined || whose.id(w.id, w.agent, w.known) !== accountId
  }

  /** The same press again: how it goes, or went. Asked before where the session is, since by then it went on as the new one. */
  async again(req: OtherRequest, ctx: Ctx): Promise<Reply | undefined> {
    const { starting, c } = this.#p
    const id = c.o.sessions.nameNow(req.sessionId.toLowerCase())
    const key = this.#key(id, req)
    // Where it stays in its folder, its question is that of its own coming back.
    const said = req.trust ? (await starting.said(req.trust, key, ctx)) ?? (req.runsOn !== undefined && !c.isolated.has(id) ? await starting.said(req.trust, comesBack(id), ctx) : undefined) : undefined
    if (said) return this.#answer(req, said)
    const going = starting.going(key)
    const res = going ? await starting.inTime(going) : starting.recent(key)
    return res && this.#answer(req, res)
  }
  #key(id: string, { accountId, runsOn }: OtherRequest): string {
    return `other:${id}:${runsOn ?? accountId}`
  }

  async proceedWith(w: Here, req: OtherRequest, ctx: Ctx): Promise<Reply> {
    if (req.runsOn !== undefined) return this.#toEntry(w, req, req.runsOn, ctx)
    return this.#toAccount(w, req, req.accountId!, ctx)
  }

  // ---- to another entry of the list

  /** What is refused comes first, then what stops, then the one yes that says all of it; nothing has ended before that (PROTOCOL §11.21). */
  async #toEntry(w: Here, req: OtherRequest, runsOn: string, ctx: Ctx): Promise<Reply> {
    const { starting, whose, on, launcher, isolated, c } = this.#p
    const field = { field: "runsOn" }
    const restart = req.type === "session.restart"
    if (w.agent !== "claude_code") return refuse("machine_cannot", SAYS.onlyClaudeRunsOn, "no", field)
    const from = on.of(w.id, w.known)
    if (from === runsOn) return refuse("invalid", SAYS.runsOnThis(on.nameOf(runsOn)), "no", field)
    const sealed = c.isolated.has(w.id)
    const entry = runsOn === ISOLATED_SIGN_IN ? null : on.takes(runsOn)
    if (entry !== null && "refused" in entry) return entry
    if (sealed) {
      const less = await isolated.lessOf(w.id)
      if (less !== undefined && less !== "home_network") return refuse("forbidden", less === "places" ? SAYS.placesNoProvider : SAYS.lessNoProvider, "no", field)
      if (entry && !entry.isolated.possible) return refuse("forbidden", entry.isolated.says, "no", field)
    } else if (entry === null) return refuse("invalid", SAYS.onlyIsolated, "no", field)
    const own = sealed ? undefined : whose.id(w.id, w.agent, w.known)
    const onSubscription = !sealed && whose.providerId(w.id, w.known) === undefined
    // Never one subscription as the way round another's limit. With a key of their own the person may go on.
    const limited = (): Refusal | null => (onSubscription && entry?.kind === "subscription" && whose.atLimit(w.id, w.agent, own) ? refuse("forbidden", SAYS.otherAtLimit, "no", field) : null)
    const not = limited()
    if (not) return not
    const key = this.#key(w.id, req)
    const standing = starting.standing(key) ?? (sealed ? undefined : starting.standing(comesBack(w.id)))
    if (standing && standing.wait.deviceId === ctx.deviceId && !starting.answeredThere(standing.wait)) return this.#answer(req, standing)
    if (w.kind === "outside") return c.notHeld(w)
    if (req.type === "session.pick_up" && w.kind !== "finished") return refuse("busy", SAYS.runsAlready)
    const folder = await this.#r.folder(w)
    if (isRefusal(folder)) return folder
    const taken = this.#r.taken(w.id)
    if (taken) return taken

    // What it will be given, and whether that could start here at all: looked at before anything is asked, as a no after the yes would be one too late.
    const providerId = entry && !entry.isSubscription ? entry.entryId : null
    const ownFolder = own === undefined ? undefined : c.o.accounts.startWith("claude_code", own)
    const asked: GivenAsked = providerId === null ? { runsOn } : { providerId, ...(ownFolder && ownFolder.runsOn === undefined ? { accountId: own } : {}) }
    const given = sealed ? undefined : await launcher.given(asked)
    if (given && isRefusal(given)) return given
    const refused = given && (await launcher.wouldRefuse({ folder: folder.folder, given }))
    if (refused) return refuse("forbidden", refused.refused.says, "no", field)
    const same = given === undefined || given.account.accountId === own
    const at = w.known?.at
    if (!same && (!at || !fs.existsSync(at.path))) return refuse("busy", SAYS.nothingSaid)

    const chosen = sealed ? { caution: "skip_asking" as Caution, questions: [] } : await this.#r.cautionFor(w, req.type === "session.pick_up" ? req.caution : undefined, folder.folder, ctx.deviceId)
    if (isRefusal(chosen)) return chosen
    const now = (): Known | undefined => c.o.sessions.get(w.id) ?? w.known
    const stops = (): Question[] => (hasTurnGoing(now()) || asksOpen(now()) ? [{ kind: "interrupt_work", says: restart ? SAYS.restartSays(waitsFor(now())) : SAYS.moveToSays(waitsFor(now())) }] : [])
    const short = (kind: string): string => (kind === "interrupt_work" ? (restart ? SAYS.restartShort : SAYS.moveToShort)(waitsFor(now())) : kind === "skip_asking_mode" ? SAYS.wontAsk : NEEDS_YES)
    const seen = entry ? `${entry.sees} ${entry.paid}` : `${SAYS.isolatedSees} ${SAYS.isolatedPaid}`
    const how = same ? "same" as const : this.#byText.has(w.agent) ? "as_text" as const : "new" as const
    const other: Question = { kind: "other_entry", says: SAYS.otherEntry(on.nameOf(from), entry?.name ?? SAYS.isolatedSignIn, how), warning: seen }
    const interrupted = stops()
    const ask = askAll(ctx, [...interrupted, other, ...chosen.questions], short)
    if (ask) return ask
    const before = (by: Ctx): Reply | null => {
      const cur = c.where(w.id)
      const gone = limited() ?? (cur.kind === "gone" || cur.kind === "moved" ? c.notThere(cur) : null) ?? this.#r.taken(w.id)
      return gone ?? (interrupted.length === 0 ? askAll(by, stops(), short) : null)
    }
    if (interrupted.length === 0 && stops().length > 0) return refuse("busy", SAYS.beganToWork, "now")

    if (sealed) {
      const next = await isolated.withEntry(w.id, providerId ?? undefined)
      if (isRefusal(next)) return next
      const asks = await isolated.asked(next.record.copy?.real ?? next.facts.folder, ctx.deviceId, req.trust)
      if (asks) return asks
      return this.#answer(req, await this.#r.goesOnHere(w, folder.folder, { caution: "skip_asking", deviceId: ctx.deviceId, isolated: next, providerId }, async () =>
        ((await isolated.takesEntry(w.id, providerId ?? undefined).catch(() => false)) ? null : refuse("server_broke", SAYS.otherBroke, "later"))))
    }
    if (same) return this.#answer(req, await this.#r.goesOnHere(w, folder.folder, { caution: chosen.caution, deviceId: ctx.deviceId, providerId }, async () => limited()))
    await starting.dropHold(starting.waitsOf(w.id))
    const accounts = onSubscription && providerId === null
    const go: Go = {
      w, at: at!, asked, to: given!.account, keepsModel: accounts, how: accounts ? "moved_account" : "moved_provider", folder: folder.folder, caution: chosen.caution, deviceId: ctx.deviceId, key, limited, before,
    }
    return this.#answer(req, await starting.once(key, () => this.#r.alone(w.id, () => this.#start(go, this.#byText.has(w.agent)))))
  }

  // ---- to another account

  async #toAccount(w: Here, req: OtherRequest, accountId: string, ctx: Ctx): Promise<Reply> {
    const { starting, whose, c } = this.#p
    const { accounts } = c.o
    const field = { field: "accountId" }
    const restart = req.type === "session.restart"
    const none = whose.hasNone(w.id, w.known)
    if (none) return refuse("forbidden", none === "isolated" ? SAYS.isolatedHasNoAccount : SAYS.providerHasNoAccount, "no", field)
    const own = whose.id(w.id, w.agent, w.known)
    const limited = (): Refusal | null => (whose.atLimit(w.id, w.agent, own) ? refuse("forbidden", SAYS.atLimit, "no", field) : null)
    const to = accounts.startWith(w.agent, accountId)
    const not = limited() ?? (to ? null : refuse("gone", SAYS.accountRemoved, "no", field))
    if (not) return not
    const key = this.#key(w.id, req)
    // Its agent asks about the folder already, and this device said yes to the account: the question again, and no second one.
    const standing = starting.standing(key)
    if (standing && standing.wait.deviceId === ctx.deviceId && !starting.answeredThere(standing.wait)) return this.#answer(req, standing)
    if (w.kind === "outside") return c.notHeld(w)
    if (!restart && w.kind !== "finished") return refuse("busy", SAYS.runsAlready)
    if (w.agent === "codex" && !c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    const folder = await this.#r.folder(w)
    if (isRefusal(folder)) return folder
    const at = w.known?.at
    if (!at || !fs.existsSync(at.path)) return refuse("busy", SAYS.nothingSaid)
    const taken = this.#r.taken(w.id)
    if (taken) return taken
    const chosen = await this.#r.cautionFor(w, restart ? undefined : req.caution, folder.folder, ctx.deviceId)
    if (isRefusal(chosen)) return chosen
    const now = (): Known | undefined => c.o.sessions.get(w.id) ?? w.known
    const stops = () => (restart ? this.#r.interrupts(now()) : [])
    const short = (kind: string): string => (kind === "interrupt_work" ? SAYS.restartShort(waitsFor(now())) : kind === "skip_asking_mode" ? SAYS.wontAsk : NEEDS_YES)
    const ownName = accounts.folders(w.agent).find((f) => f.accountId === own)?.name ?? ""
    const words = this.#byText.has(w.agent) ? SAYS.otherAccountByText : SAYS.otherAccount
    const interrupted = stops()
    const asked = askAll(ctx, [{ kind: "other_account", says: words(w.agent, to!.name, ownName) }, ...interrupted, ...chosen.questions], short)
    if (asked) return asked
    await starting.dropHold(starting.waitsOf(w.id))
    /** Before a yes to the folder goes in: what held at the yes to the account holds still. */
    const before = (by: Ctx): Reply | null => {
      const cur = c.where(w.id)
      const gone = limited() ?? (cur.kind === "gone" || cur.kind === "moved" ? c.notThere(cur) : null) ?? this.#r.taken(w.id)
      if (gone) return gone
      return interrupted.length === 0 ? askAll(by, stops(), short) : null
    }
    const go: Go = { w, at, ...(w.agent === "claude_code" ? { asked: { accountId } } : {}), to: to!, keepsModel: true, how: "moved_account", folder: folder.folder, caution: chosen.caution, deviceId: ctx.deviceId, key, limited, before }
    return this.#answer(req, await starting.once(key, () => this.#r.alone(w.id, () => this.#start(go, this.#byText.has(w.agent)))))
  }

  /** From the conversation's own file, or, where the agent can't, from what was said as text. */
  async #start(g: Go, byText: boolean): Promise<StartResult> {
    const { launcher, models } = this.#p
    const { w, to, folder, caution, at } = g
    const had = g.keepsModel ? models.now(w.id, w.known) : { from: "standard" as const, model: undefined, label: undefined }
    const effort = w.known?.summary.effort
    const line = { ...(had.model ? { model: had.model } : {}), ...(effort && EFFORTS.includes(effort) ? { effort } : {}) }
    const read = howFar(at.path)
    const words = byText ? await allThatWasSaid(at, w.agent) : undefined
    if (words === null) return no(refuse("busy", SAYS.conversationUnreadable, "later"))
    if (w.agent === "codex") {
      const limit = g.limited()
      if (limit) return no(limit)
      const begin = { folder, caution, showInTerminal: true, ...line }
      if (words !== undefined) {
        const got = await launcher.startCodex({ ...begin, background: words }, to)
        return isRefusal(got) ? no(got) : this.#there(g, got.sessionId, false, words)
      }
      let cannot = false
      const got = await launcher.codex((codex, accountId) => codex.proceedWith({ ...begin, accountId, from: { sessionId: w.id, file: at.path } }).catch((e: unknown) => {
        cannot = (e as { why?: unknown } | null)?.why === "hand_over"
        throw e
      }), to)
      if (!isRefusal(got)) return this.#there(g, got.sessionId, false, undefined)
      if (!cannot) return no(got)
      this.#byText.add("codex")
      return this.#start(g, true)
    }
    const id = randomUUID()
    const given = await launcher.given(g.asked!)
    if (isRefusal(given)) return no(given)
    const launched = await launcher.claude({ folder, line: { mode: CLAUDE_MODE[caution]!, ...line, ...(byText ? { sessionId: id } : { resume: at.path, fork: id }) }, given, may: g.limited })
    return isRefusal(launched) ? no(launched) : this.#look(g, { terminalId: launched.terminalId, id, words, read }, false)
  }

  /** Waits until it is there. `asked`: its question about the folder was answered meanwhile. */
  async #look(g: Go, up: Up, asked: boolean): Promise<StartResult> {
    const { c, starting, starts } = this.#p
    const { w, to } = g
    const s = await starts.watch(up.terminalId, to.folder, up.id, up.words !== undefined)
    if (s.kind === "trust") {
      // After a start of the server its question stands on a card of its own.
      c.records.keep(up.id, { folder: g.folder, added: [], accountId: to.accountId, terminalId: up.terminalId })
      return starting.asks(up.terminalId, g.folder, s, {
        key: g.key, sessionId: w.id, deviceId: g.deviceId, says: SAYS.trustWithAccount, command: atComputer(to, "claude"), before: g.before, then: () => this.#r.alone(w.id, () => this.#look(g, up, true)),
      })
    }
    if (s.kind === "refused") {
      if (s.why === "sign_in") return no(refuse("busy", SAYS.notSignedIn(to.name), "later"))
      return s.why === "died" && up.words === undefined ? this.#start(g, true) : s
    }
    if (asked) {
      const cur = c.where(w.id)
      const not = g.limited() ?? (cur.kind === "gone" || cur.kind === "moved" ? c.notThere(cur) : null)
      const more = howFar(g.at.path) !== up.read
      if (not || more) await c.endTerminal(up.terminalId)
      if (not) return no(not)
      // More was said in the old one while the question stood there: what the new one read isn't all of it.
      if (more) return this.#start(g, up.words !== undefined)
    }
    // It starts without the conversation and didn't with it: that is what it can't do.
    if (up.words !== undefined) this.#byText.add("claude_code")
    return this.#there(g, s.sessionId, s.asks, up.words)
  }

  async #there(g: Go, sessionId: string, asks: boolean, words: string | undefined): Promise<StartResult> {
    const { c, starts, starting, models } = this.#p
    const { w } = g
    const had = g.keepsModel ? models.now(w.id, w.known) : { from: "standard" as const, model: undefined, label: undefined }
    await starts.began({
      sessionId, folder: g.folder, accountId: g.to.accountId, providerId: g.asked?.providerId ?? undefined, caution: g.caution, deviceId: g.deviceId, asks, ...(words !== undefined && w.agent === "claude_code" ? { first: asFirstMessage(w.id, words) } : {}),
    })
    if (had.from) models.chose(sessionId, had.from, had.model, had.label)
    // As it is now: it may have ended meanwhile, or been picked up.
    const cur = c.where(w.id)
    const ended = cur.kind === "gone" || cur.kind === "moved" || (await this.#r.ended(cur))
    if (!ended) c.report({ kind: "not_known", request: "session.restart", why: "other_account_not_ended" })
    starting.forget(comesBack(w.id))
    await c.o.sessions.move(w.id, { to: sessionId, how: g.how, old: ended ? "finished" : "still_there", at: c.o.clock.now() })
    c.o.desk.follow(w.id, sessionId)
    c.o.desk.flush(sessionId)
    return { kind: "started", sessionId, asks, ...(words !== undefined ? { handedOver: true } : {}) }
  }
}

function howFar(file: string): string {
  const st = fs.statSync(file, { throwIfNoEntry: false })
  return st ? `${st.size} ${st.mtimeMs}` : ""
}
