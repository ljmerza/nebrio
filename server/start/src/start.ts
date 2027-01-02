/**
 * `session.start`, and the same with nobody there. Every start goes one way: what is asked, what is refused, what needs a yes, then the start. With
 * nobody there no yes can be asked for and nothing is answered: whatever would need a person ends the start instead (NS-17).
 */
import { createHash, randomUUID } from "node:crypto"
import path from "node:path"
import type { AnyRequest, AtStake, Question, StartedBy } from "../../codec/src/index.ts"
import { CLAUDE_MODE, cautionFits } from "./caution.ts"
import { watchStart } from "./claude.ts"
import { isRefusal, refuse, type Core, type Ctx, type Refusal, type Reply } from "./core.ts"
import { judgeStartFolder, type StartFolder } from "./folders.ts"
import { agreedBefore, askAll, yesTo, type Isolated } from "./isolated.ts"
import type { Launcher } from "./launch.ts"
import type { ModelChoice } from "./model-from.ts"
import type { Agent, Caution, GivenAsked, IsolatedFacts, Provider, WaitedRequest } from "./ports.ts"
import type { Named, RunsOnChoice } from "./runs-on.ts"
import { SAYS } from "./says.ts"
import type { FirstMessage, Words } from "./send.ts"
import { no, type Starting, type StartResult } from "./starting.ts"

export type StartRequest = Extract<AnyRequest, { type: "session.start" }>

/** What came up, for whoever keeps it from then on. */
export interface Began {
  sessionId: string
  folder: string
  added?: string[]
  accountId?: string | undefined
  providerId?: string | undefined
  model?: string | undefined
  helperType?: string | undefined
  caution: Caution
  deviceId: string
  by?: StartedBy
  first?: FirstMessage | undefined
  asks: boolean
  /** It stands at a question before the agent has written down whose terminal it is. */
  terminalId?: string
}

/** A start nobody is at. */
export interface Unattended {
  agent: Agent
  folder: string
  caution: Caution
  model?: string | undefined
  effort?: string | undefined
  providerId?: string | undefined
  /** An entry of the list (§11.21); without a word the subscription in use, never what costs. */
  runsOn?: string | undefined
  isolated?: IsolatedFacts
  /** The type a turned helper was asked for; for an isolated one alone. */
  helperType?: string | undefined
  deviceId: string
  by: StartedBy
  first: FirstMessage
  /** Its schedule may have been stopped or changed meanwhile. */
  may(): boolean
}
/** `waits`: nothing was made, as there isn't memory for one more isolated session now. */
export type UnattendedEnd = { ok: true; sessionId: string } | { ok: false; reply: Refusal; withdrawn?: true; waits?: "memory" }

/** What makes two starts the same press: the device and the fields. */
export function startKey(deviceId: string, req: { requestId: string }): string {
  const { requestId: _r, trust: _t, confirmed: _c, ...rest } = req as { requestId: string; trust?: unknown; confirmed?: unknown }
  return `start:${deviceId}:${createHash("sha256").update(JSON.stringify(rest)).digest("hex")}`
}

function inCopy(a: unknown, real: string, copy: string): unknown {
  const file = a as { kind?: string; path?: string }
  if (real === copy || file.kind !== "server_file" || !file.path?.startsWith(real + path.sep)) return a
  return { ...file, path: path.join(copy, path.relative(real, file.path)) }
}

export class Starts {
  readonly #c: Core
  readonly #starting: Starting
  readonly #launcher: Launcher
  readonly #isolated: Isolated
  readonly #words: Words
  readonly #models: ModelChoice
  readonly #on: RunsOnChoice
  /** Terminals started with nobody there, for whoever asks before their session has a name. */
  readonly #alone = new Set<string>()

  constructor(c: Core, p: { starting: Starting; launcher: Launcher; isolated: Isolated; words: Words; models: ModelChoice; on: RunsOnChoice }) {
    this.#c = c
    this.#starting = p.starting
    this.#launcher = p.launcher
    this.#isolated = p.isolated
    this.#words = p.words
    this.#models = p.models
    this.#on = p.on
  }

  // ---- what is refused, and what needs a yes: the same for every start

  async folder(folder: string): Promise<{ folder: string } | Refusal> {
    const judged = await judgeStartFolder(folder, this.#c.o.folders)
    return judged.ok ? { folder: judged.folder } : this.folderNo(judged)
  }
  folderNo(judged: Extract<StartFolder, { ok: false }>): Refusal {
    switch (judged.why) {
      case "gone": return refuse("folder_gone", SAYS.folderAway(this.#c.o.computerName()))
      case "not_full": return refuse("invalid", SAYS.folderNotFull, "no", { field: "folder" })
      case "closed": return refuse("file_refused", SAYS.folderClosed, "no", { file: judged.file })
    }
  }
  /** The agent is in use here, and works this way. */
  fits(agent: Agent, caution: string): { agent: Agent; caution: Caution } | Refusal {
    if (!cautionFits(agent, caution)) return refuse("invalid", SAYS.cautionUnknown(agent), "no", { field: "caution" })
    return agent === "codex" && !this.#c.codex() ? refuse("feature_off", SAYS.codexNotUsedHere) : { agent, caution }
  }
  /** The mode that skips asking: never as root, and a yes for each use (VS-8). */
  async unasked(caution: Caution, at: { agent: Agent; folder: string; deviceId: string }): Promise<Question[] | Refusal> {
    if (caution !== "skip_asking") return []
    if (this.#c.o.asRoot()) return refuse("forbidden", SAYS.root, "no", { field: "caution" })
    const [stake, safer] = await Promise.all([this.#c.o.atStake?.(at.folder).catch(() => null), this.#isolated.safer(at, this.#c.t.saferMs)])
    const atStake: AtStake = { ...(stake ?? { pushesTo: [], signedIn: [], notKnown: ["pushes", "repository", "sign_ins"] }), safer }
    return [{ kind: "skip_asking_mode", says: SAYS.skipAsking(at.folder), warning: SAYS.skipAskingWarning, atStake }]
  }
  short(provider: Pick<Provider, "name"> | null): (kind: string) => string {
    return (kind) => (kind === "paid_provider" ? SAYS.paidProviderShort(provider!.name) : SAYS.wontAsk)
  }

  // ---- session.start

  async start(req: StartRequest, ctx: Ctx): Promise<Reply> {
    if (req.sealed) return this.#startIsolated(req, ctx)
    const fits = this.fits(req.agent, req.caution)
    if (isRefusal(fits)) return fits
    const { agent, caution } = fits
    const judged = await this.folder(req.folder)
    if (isRefusal(judged)) return judged
    const { folder } = judged
    const key = this.#fresh(startKey(ctx.deviceId, req), agent, req)
    const answer = (res: StartResult | Reply): Reply => this.#starting.answer(res, (r) => ({ sessionId: r.sessionId }))
    // Its yes to work without asking was given before it was started: here it only gets the one to the folder.
    const said = req.trust ? await this.#starting.said(req.trust, key, ctx) : undefined
    if (said) return answer(said)
    const unasked = await this.unasked(caution, { agent, folder, deviceId: ctx.deviceId })
    if (isRefusal(unasked)) return unasked
    const by = this.#on.forStart(agent, req, req.model)
    if (isRefusal(by)) return by
    const { provider } = by
    const no = askAll(ctx, [...unasked, ...by.questions], this.short(provider))
    if (no) return no
    const began = { folder, providerId: provider?.id, model: req.model, caution, deviceId: ctx.deviceId, by: this.#device(ctx.deviceId), first: req.firstMessage as FirstMessage | undefined }
    return answer(await this.#starting.once(key, () => (agent === "codex" ? this.#codex(req, began) : this.#claude(req, began, key, by.asked))))
  }
  /** The same press again gives the same session, but not once new ones start on something else, where it names nothing: then the person means that. */
  #fresh(key: string, agent: Agent, named: Named): string {
    const r = this.#starting.recent(key)
    const had = r && this.#c.records.get(r.sessionId)
    const now = agent === "codex" ? this.#c.o.accounts.inUseId(agent) : named.providerId === undefined ? this.#c.o.accounts.forNew() : this.#c.o.accounts.inUseId(agent)
    if (r && named.runsOn === undefined && now !== (named.providerId === undefined ? had?.providerId ?? had?.accountId : had?.accountId)) this.#starting.forget(key)
    return key
  }
  #device(deviceId: string): StartedBy | undefined {
    const deviceName = this.#c.o.deviceName(deviceId)
    return deviceName === undefined ? undefined : { kind: "device", deviceId, deviceName }
  }

  async #codex(req: { model?: string; effort?: string }, b: Omit<Began, "asks" | "sessionId">): Promise<StartResult> {
    const got = await this.#launcher.startCodex({ folder: b.folder, caution: b.caution, showInTerminal: true, ...(req.model ? { model: req.model } : {}), ...(req.effort ? { effort: req.effort } : {}) })
    if (isRefusal(got)) return no(got)
    await this.began({ ...b, ...got, asks: false })
    return { kind: "started", sessionId: got.sessionId, asks: false }
  }
  async #claude(req: { model?: string; effort?: string }, b: Omit<Began, "asks" | "sessionId">, key: string, asked: GivenAsked): Promise<StartResult> {
    const given = await this.#launcher.given(asked)
    if (isRefusal(given)) return no(given)
    // Its id is given to it, but the terminal isn't said to be started for it: one that never comes up is listed nowhere.
    const id = randomUUID()
    const launched = await this.#launcher.claude({
      folder: b.folder, line: { sessionId: id, mode: CLAUDE_MODE[b.caution]!, ...(req.model ? { model: req.model } : {}), ...(req.effort ? { effort: req.effort } : {}) }, given,
    })
    if (isRefusal(launched)) return no(launched)
    const { terminalId, account } = launched
    let listed: Promise<void> | undefined
    const there = (): Promise<void> => (listed ??= (this.#hearNew(terminalId, id), this.began({ ...b, sessionId: id, accountId: account.accountId, asks: true, terminalId })))
    const settle = async (): Promise<StartResult> => {
      const s = await this.watch(terminalId, account.folder, id, true)
      if (s.kind === "trust") {
        return this.#starting.asks(terminalId, b.folder, s, {
          key, sessionId: id, startedFor: id, deviceId: b.deviceId, says: SAYS.trust, command: "claude", before: () => null, then: settle, begins: { sessionId: id, there },
        })
      }
      if (s.kind === "refused") return s
      if (listed) {
        await listed
        this.#c.o.desk.flush(id)
      } else await this.began({ ...b, sessionId: s.sessionId, accountId: account.accountId, asks: s.asks })
      return { kind: "started", sessionId: s.sessionId, asks: s.asks }
    }
    return settle()
  }

  /** Watches a Claude Code that starts, ends its terminal when nothing will come of it, and words why. */
  async watch(terminalId: string, configDir: string | undefined, id: string, fresh = false): Promise<Extract<Awaited<ReturnType<typeof watchStart>>, { kind: "trust" }> | { kind: "ready"; sessionId: string; asks: boolean } | { kind: "refused"; reply: Refusal; why: "died" | "sign_in" | "slow" }> {
    const s = await watchStart(this.#c.d, terminalId, { ...(configDir ? { configDir } : {}), ...(fresh ? { named: id } : { expect: id }), ms: this.#c.t.agentThereMs })
    if (s.kind === "trust") return s
    if (s.kind === "ready" || s.kind === "asks") {
      // Whoever is given its id asks for it at once, and the watcher reads the agent's own file only in its next round. At a question, as about
      // the project's MCP servers, that file isn't even there yet.
      this.#hearNew(terminalId, id)
      return s.kind === "ready" ? { ...s, asks: false } : { kind: "ready", sessionId: id, asks: true }
    }
    if (s.kind !== "died") await this.#c.endTerminal(terminalId)
    this.#c.report({ kind: "start_failed", agent: "claude_code", why: s.kind })
    switch (s.kind) {
      case "sign_in": return { kind: "refused", why: s.kind, reply: refuse("busy", SAYS.signIn, "later") }
      case "died": return { kind: "refused", why: s.kind, reply: refuse("busy", SAYS.diedAtStart("claude_code"), "later") }
      case "slow": return { kind: "refused", why: s.kind, reply: refuse("busy", SAYS.neverThere("claude_code"), "later") }
    }
  }

  /** Once for each terminal: from then on its session has a name and a card. */
  #hearNew(terminalId: string, id: string): void {
    if (this.#c.unnamed.delete(terminalId)) this.#c.o.sessions.hear({ agent: "claude_code", sessionId: id, at: this.#c.o.clock.now(), terminalId, kind: "began", how: "new" })
  }

  /** A session is there: what is known of it is written down, its first words are kept, and its card is told. */
  async began(b: Began): Promise<void> {
    const { sessionId } = b
    this.#c.records.keep(sessionId, {
      folder: b.folder, added: b.added ?? [], ...(b.accountId !== undefined ? { accountId: b.accountId } : {}), ...(b.providerId !== undefined ? { providerId: b.providerId } : {}),
      ...(b.helperType !== undefined ? { helperType: b.helperType } : {}), ...(b.terminalId !== undefined ? { terminalId: b.terminalId } : {}),
    })
    if (b.providerId !== undefined && !this.#c.isolated.has(sessionId)) {
      await this.#c.o.providers.uses(sessionId, b.providerId).catch(() => this.#c.report({ kind: "store_failed", what: "session_provider" }))
      const p = this.#c.o.providers.get(b.providerId)
      if (p) this.#c.o.sessions.part(sessionId, "provider", { id: p.id, name: p.name })
    }
    if (b.accountId !== undefined) this.#c.o.sessions.part(sessionId, "accountId", b.accountId)
    this.#models.chose(sessionId, b.model ? "by_hand" : "standard", b.model)
    this.#c.giveCaution(sessionId, b.caution)
    if (b.by) this.#c.background(this.#c.o.sessions.startedBy({ sessionId }, b.by))
    await this.#words.first(sessionId, b.deviceId, b.first, b.asks)
  }

  // ---- isolated

  /** One that waited for memory, as it was agreed: judged by what is so now, under the id the device was told. */
  async startWaited(w: WaitedRequest): Promise<Reply> {
    return this.#startIsolated({ ...w.fields, type: "session.start", requestId: "" } as unknown as StartRequest, agreedBefore(w.deviceId, w.yes), { id: w.sessionId, may: () => w.may() })
  }
  async #startIsolated(req: StartRequest, ctx: Ctx, waited?: { id: string; may(): boolean }): Promise<Reply> {
    const sealed = req.sealed!
    if (req.agent === "codex" && !this.#c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    const judged = await this.folder(req.folder)
    if (isRefusal(judged)) return judged
    const answer = (res: StartResult): Reply => this.#starting.answer(res, (r) => ({ sessionId: r.sessionId }))
    const on = this.#on.forIsolated(req.agent as Agent, req)
    if (isRefusal(on)) return on
    const ask = this.#isolated.read({ ...req, providerId: on.providerId, sealed, attachments: req.firstMessage?.attachments ?? [] }, judged.folder, { kind: "device", deviceId: ctx.deviceId })
    if (isRefusal(ask)) return ask
    const facts = await this.#isolated.weigh(ask)
    if (isRefusal(facts)) return facts
    // Before any yes: a yes to a start that then couldn't be would be asked for twice.
    const asked = await this.#isolated.asked(facts.folder, ctx.deviceId, req.trust)
    if (asked) return asked
    const by = this.#on.forStart(facts.agent, { providerId: facts.providerId ?? "subscription" }, req.model)
    if (isRefusal(by)) return by
    const key = startKey(ctx.deviceId, req)
    const questions = [...this.#isolated.questions(facts), ...by.questions]
    const same = this.#isolated.stillMeant(key, facts.writeFolders)
    const short = this.#isolated.shortOf(facts)
    const no = askAll(ctx, questions, (kind) => (kind === "paid_provider" ? this.short(by.provider)(kind) : short(kind)))
    if (no) {
      this.#isolated.meant(key, facts.writeFolders)
      return no
    }
    if (!same) return refuse("stale", SAYS.folderSwapped, "now", { field: "sealed.writeFolders" })
    const first = req.firstMessage as FirstMessage | undefined
    const who = this.#device(ctx.deviceId)
    const id = waited?.id ?? randomUUID()
    return answer(await this.#starting.once(waited ? `waited:${id}` : key, async () => {
      const got = await this.#bringUp(id, facts, req, { deviceId: ctx.deviceId, by: who, first }, waited?.may)
      if (got.kind !== "no_memory" || waited) return got
      const { requestId: _r, confirmed: _c, trust: _t, type: _y, ...fields } = req as StartRequest & { confirmed?: unknown; trust?: unknown }
      return this.#isolated.waits({
        type: "session.start", deviceId: ctx.deviceId, by: who ?? { kind: "device", deviceId: ctx.deviceId, deviceName: "" }, fields: structuredClone(fields) as Record<string, unknown>, sessionId: id, yes: questions.map(yesTo), facts,
        name: first?.text || path.basename(facts.folder),
      })
    }))
  }
  async #bringUp(id: string, facts: IsolatedFacts, line: { model?: string | undefined; effort?: string | undefined; helperType?: string | undefined }, who: Pick<Began, "by" | "deviceId" | "first">, may?: () => boolean): Promise<StartResult> {
    const begin = { ...(line.model ? { model: line.model } : {}), ...(line.effort ? { effort: line.effort } : {}), ...(line.helperType ? { helperType: line.helperType } : {}) }
    const got = await this.#isolated.launch(id, facts, begin, may ? { may } : {})
    if (got === "no_memory") return { kind: "no_memory" }
    if (isRefusal(got)) return no(got)
    let asks = false
    if (got.terminalId !== undefined) {
      const s = await this.watch(got.terminalId, undefined, id)
      // It has its answers with it: one that asks all the same was given others than it understands, and nobody guesses.
      if (s.kind === "refused" || s.kind === "trust") {
        // A person ended it on its card: that is its end, for whoever asked for it too, and nothing to try again (TS-128). Its own start says so itself.
        if (may && (await this.#isolated.endedByPerson(id))) {
          await this.began({ ...who, first: undefined, sessionId: id, folder: got.folder, added: facts.readFolders, providerId: facts.providerId, model: line.model, helperType: line.helperType, caution: "skip_asking", asks: false })
          return { kind: "started", sessionId: id, asks: false }
        }
        await this.#isolated.discard(id, got.terminalId)
        return no(s.kind === "refused" ? s.reply : refuse("busy", SAYS.askedAgain, "later"))
      }
      asks = s.asks
    }
    // On a copy a file of the project is the copy's.
    const first = who.first && { ...who.first, attachments: who.first.attachments.map((a) => inCopy(a, facts.folder, got.folder)) }
    await this.began({
      ...who, first, sessionId: got.sessionId, folder: got.folder, added: [...facts.readFolders, ...facts.writeFolders.map((w) => w.folder)], providerId: facts.providerId, model: line.model, helperType: line.helperType, caution: "skip_asking", asks,
    })
    return { kind: "started", sessionId: got.sessionId, asks }
  }

  // ---- with nobody there

  /** Nothing is pressed or answered in it: a trust question, MCP servers nobody allowed (VS-11) or anything else asked ends it. */
  async unattended(u: Unattended): Promise<UnattendedEnd> {
    const withdrawn: UnattendedEnd = { ok: false, reply: refuse("busy", SAYS.notWanted), withdrawn: true }
    const failed = (r: Refusal): UnattendedEnd => (u.may() ? { ok: false, reply: r } : withdrawn)
    const on = this.#on.forStart(u.agent, u.isolated ? { providerId: u.providerId ?? "subscription" } : u, u.model, "subscription")
    if (isRefusal(on)) return failed(on)
    if (!u.may()) return withdrawn
    if (u.isolated) {
      const res = await this.#bringUp(randomUUID(), u.isolated, { model: u.model, effort: u.effort, helperType: u.helperType }, { deviceId: u.deviceId, by: u.by, first: u.first }, u.may)
      if (res.kind === "no_memory") return { ok: false, reply: refuse("busy", SAYS.noMemory, "later"), waits: "memory" }
      return res.kind === "started" ? { ok: true, sessionId: res.sessionId } : failed((res as Extract<StartResult, { kind: "refused" }>).reply)
    }
    const line = { ...(u.model ? { model: u.model } : {}), ...(u.effort ? { effort: u.effort } : {}) }
    const began = { folder: u.folder, providerId: on.provider?.id, model: u.model, caution: u.caution, deviceId: u.deviceId, by: u.by, first: u.first, asks: false }
    if (u.agent === "codex") {
      const got = await this.#launcher.codex((codex, accountId) => codex.startUnattended({ folder: u.folder, caution: u.caution, showInTerminal: true, accountId, ...line }))
      if (isRefusal(got)) return failed(got)
      await this.began({ ...began, ...got })
      return { ok: true, sessionId: got.sessionId }
    }
    const given = await this.#launcher.given(on.asked)
    if (isRefusal(given)) return failed(given)
    const launched = await this.#launcher.claude({
      folder: u.folder, line: { mode: CLAUDE_MODE[u.caution]!, ...line }, given, may: () => (u.may() ? null : withdrawn.reply),
    })
    if (isRefusal(launched)) return failed(launched)
    const { terminalId, account } = launched
    this.#alone.add(terminalId)
    const s = await watchStart(this.#c.d, terminalId, { configDir: account.folder, ms: this.#c.t.agentThereMs, nobody: true })
    // Ready by its file, and yet something may stand on its screen: looked at once more before anything goes in.
    const after = s.kind === "ready" ? await this.#c.d.settled(terminalId) : null
    const which = after?.says.kind === "menu" ? after.menu?.which ?? "other" : s.kind === "asks" ? s.which : s.kind
    if (s.kind === "ready" && which === "ready" && u.may()) {
      await this.began({ ...began, sessionId: s.sessionId, accountId: account.accountId })
      return { ok: true, sessionId: s.sessionId }
    }
    await this.#c.endTerminal(terminalId)
    this.#c.report({ kind: "start_failed", agent: "claude_code", why: which })
    switch (which) {
      case "ready": return withdrawn
      case "trust": return failed(refuse("busy", SAYS.ranTrust))
      case "tool_servers": return failed(refuse("busy", SAYS.ranServers))
      case "sign_in": return failed(refuse("busy", SAYS.signIn))
      case "died": return failed(refuse("busy", SAYS.diedAtStart("claude_code")))
      case "slow": return failed(refuse("busy", SAYS.neverThere("claude_code")))
      default: return failed(refuse("busy", SAYS.ranOwnQuestion))
    }
  }

  /** Whether nobody is at a session: one a schedule started, or an isolated one a command or another agent did. */
  nobodyThere(who: { sessionId?: string; terminalId?: string }): boolean {
    if (who.terminalId !== undefined && this.#alone.has(who.terminalId)) return true
    const card = who.sessionId === undefined ? undefined : this.#c.o.sessions.get(who.sessionId)?.summary
    const by = (card?.startedBy as { kind?: string } | undefined)?.kind
    return by === "schedule" || (by === "session" && card!.sealed !== undefined)
  }
  terminalGone(terminalId: string): void {
    this.#alone.delete(terminalId)
  }
}
