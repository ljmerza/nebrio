/**
 * Sessions that stopped for a reason outside themselves: what stands in the way (`Wall`), whether it goes on without the person (`WhatNext`),
 * and the going on itself (PROTOCOL §6.10).
 *
 * The program goes on by itself only where the person can still want that and nothing is harmed:
 * - What the agent has promised itself is only shown; nothing is typed then.
 * - Never against what the person said, for this session or in the agent's own settings; nor when the end is more than a day from the stop, or the
 *   moment was missed by hours. Then they are asked.
 * - Never after money, a key, a hold or a sign-in that was turned down (AS-27); once that is mended, going on is offered.
 * - An open question waits for its answer, and somebody's words in the box stay as they are (AS-28).
 * - Once for each stop, claimed on disk before anything is typed (AS-29); one session after another; and not round in circles.
 * - In place alone: no other account, provider or model (AS-25).
 *
 * A stop stands while the session's own turn is over, whatever it set going still runs (§11.18). An isolated session that has ended has none
 * (§11.1): its container is gone, and picking it up is a start.
 *
 * Each session has a lane: looking at it, its moment and what a person asks of it go one after another.
 */
import type { AccountHindrance, WhatNext, ProviderHindrance, SessionStop, Wall } from "../../codec/src/index.ts"
import type { AgentName, Clock, CodexPort, Continuations, IsolatedAgain, Known, Report, Sessions, SessionsState, TerminalsServer, Timer, Typist } from "./ports.ts"
import type { KeptTrouble, Standing } from "./standing.ts"
import { modelRefOf } from "./standing.ts"
import { NOT_KNOWN, type Providers } from "./providers/index.ts"
import { claudeGoOn, judge, readTail, type ClaudeGoOn, type Tail } from "./claude/walls.ts"
import {
  AGENT_LATE, ARRANGED_FOR, CIRCLE_TIMES, CIRCLE_WITHIN, ESC_ANSWERED, FAR_OFF, GO_ON_AFTER_END, GO_ON_APART, GO_ON_LATE, LIMIT_WITHOUT_END, LOOK_AT_STOPPED, LOST_AGAIN,
  MINUTE, MODEL_WITHOUT_END, NAME_LONGEST, OFFER_FOR, SERVICE_WITHOUT_END, TAKEN_WAIT,
} from "./limits.ts"
import {
  ANSWER_FIRST, CLEAR_ALREADY, FIRST, GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN, NOT_CLEAR, NOT_KEPT, NOT_STOPPED, NOT_TAKEN, ONLY_WATCHED,
  SESSION_GONE, SESSION_MOVED, STOPPED_WITH_AN_ERROR, TYPE_CONTINUE, OFFERED, UNARRANGED,
} from "./says.ts"
import { says as guard, sleep } from "./util.ts"
import { readAgentText } from "./agent-accounts/paths.ts"

export type Action = "leave_it" | "now" | "when_clear"
type After = "limit" | "provider" | "sign_in"
/** `missed`: its time passed while the computer slept or was off. For the person that is a way that is clear; only the log tells the two apart. */
type OfferWhy = keyof typeof OFFERED | "missed"
type First = "answer" | "sign_in" | "pay" | "key" | "address" | "hold" | "provider"

/** What is known of one session's stop. */
interface Entry {
  sessionId: string
  agent: AgentName
  /** The error's own id: one stop, one going on. */
  stopId: string
  wall: Wall
  since: number
  /** When what stands in the way ends, where that is known. */
  endsAt?: number
  /** It is over, as far as can be told; for a wall whose end is a time, that time says so. */
  over: boolean
  after: After
  whatNext?: WhatNext
  /** What Claude Code's own notices say of going on. */
  claude?: ClaudeGoOn
  lastPersonAt?: number
  /** The person said of this stop that it shall go on. */
  word: boolean
  /** The way is clear, and it is the person's turn until then. */
  offer?: { says: string; from: number; lapsesAt: number }
  /** Its place in the row of those that go on, for what it was given. */
  slot?: { for: string; at: number }
  /** The sign-in it goes on after. */
  round?: string
  /** When it was typed to: what comes of that is still to be seen. */
  wentAt?: number
  /** It has been told of before, perhaps by a server that is gone: news of long ago isn't told for the first time. */
  told: boolean
  timer?: () => void
}

export interface StopsOptions {
  clock: Clock
  timer: Timer
  report: Report
  sessions: Sessions
  standing: Standing
  providers: Providers
  continuations: Continuations
  sessionsState: SessionsState
  terminals: TerminalsServer
  typist: Typist
  codex?: CodexPort
  isolatedAgain?: IsolatedAgain
  /** Claude Code's folder of the account in use: its settings may say that nothing goes on by itself. */
  claudeFolder: () => string
  /** The session runs with the account in use, or nothing says otherwise. One with another account says nothing about the one in use. */
  withAccountInUse?: (k: Known) => boolean
  /** The server's switch: going on after a sign-in. */
  continueAfterSignIn: () => boolean
}

export type GoOnReply = { ok: WhatNext } | { refused: "busy" | "gone" | "moved" | "not_controllable" | "not_shut"; says: string; howAtTerminal?: string }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const kindNamed = (v: unknown): string => String((v as { kind?: unknown }).kind)
/** What a session is at work with once its own turn is over (PROTOCOL §11.18). */
const SET_GOING: ReadonlySet<unknown> = new Set(["helpers", "isolated", "set_going", "watching"])
const waits = (k: Known): boolean => kindNamed(k.summary.state) === "under_way" && SET_GOING.has((k.summary.state as { because?: unknown }).because)
/** Its own turn runs. At work for a reason this version doesn't know counts as that. */
const ownTurnRuns = (k: Known): boolean => kindNamed(k.summary.state) === "under_way" && !waits(k)
const hasEnded = (k: Known): boolean => k.summary.sealed?.overBecause !== undefined
const askedFirst = (first: First): WhatNext => ({ kind: "something_first", first })
const IF_ARRANGED: WhatNext = { kind: "if_arranged", says: UNARRANGED }
/** The agent itself has promised this going on: the server only waits to see it. */
const agentDoes = (e: Entry, c: WhatNext | undefined = e.whatNext): boolean => c?.kind === "by_itself" && e.claude?.kind === "armed"

export class Stops {
  readonly o: StopsOptions
  readonly #entries = new Map<string, Entry>()
  readonly #lanes = new Map<string, Promise<unknown>>()
  /** Sessions with a look waiting in their lane: another adds nothing. */
  readonly #lookWaits = new Set<string>()
  readonly #shownSwitch = new Map<string, boolean | null>()
  readonly #unsubs: (() => void)[] = []
  #lookTimer?: () => void
  #stopped = false
  /** `autoContinueAtUsageLimit` in Claude Code's own settings: only a plain `false` switches it off. */
  #claudeGoesOn = true
  /** When the last session was typed to. */
  #lastWent = Number.NEGATIVE_INFINITY
  #waitingShown = ""

  constructor(o: StopsOptions) {
    this.o = o
  }

  async start(): Promise<void> {
    await this.#readClaudeSetting()
    this.#unsubs.push(
      this.o.sessions.onChange((id) => void this.look(id)),
      this.o.providers.onChange(() => void this.#lookAtStopped()),
      this.o.standing.onChange(() => void this.#lookAtStopped()),
    )
    await this.lookAll()
    this.#tick()
  }

  stop(): void {
    this.#stopped = true
    for (const u of this.#unsubs.splice(0)) u()
    this.#lookTimer?.()
    for (const e of this.#entries.values()) e.timer?.()
  }

  #tick(): void {
    if (this.#stopped) return
    this.#lookTimer = this.o.timer.after(LOOK_AT_STOPPED, () => void this.#lookAtStopped().finally(() => this.#tick()))
  }

  async #readClaudeSetting(): Promise<void> {
    try {
      const s = JSON.parse((await readAgentText("claude_code", this.o.claudeFolder(), "settings.json")) ?? "") as { autoContinueAtUsageLimit?: unknown }
      this.#claudeGoesOn = s.autoContinueAtUsageLimit !== false
    } catch {
      this.#claudeGoesOn = true
    }
  }

  /** Another account is in use: its folder has settings of its own. */
  async accountChanged(): Promise<void> {
    await this.#readClaudeSetting()
    await this.lookAll()
  }

  #inUse(k: Known): boolean {
    return this.o.withAccountInUse?.(k) !== false
  }

  /** How many sessions a provider's trouble keeps waiting. */
  waitingOn(providerId: string): number {
    let n = 0
    for (const e of this.#entries.values()) if (e.whatNext && e.wall.kind === "provider" && e.wall.providerId === providerId) n++
    return n
  }

  /** Providers show how many wait on them. */
  #waitingChanged(): void {
    const ids = [...this.#entries.values()].flatMap((e) => (e.whatNext && e.wall.kind === "provider" ? [e.wall.providerId] : [])).sort().join(" ")
    if (ids === this.#waitingShown) return
    this.#waitingShown = ids
    this.o.providers.publish()
  }

  // ---- looking ------------------------------------------------------------------------------------------------------

  #inLane<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.#lanes.get(sessionId) ?? Promise.resolve()).then(fn)
    const settled = run.then(() => undefined, () => undefined)
    this.#lanes.set(sessionId, settled)
    void settled.then(() => {
      if (this.#lanes.get(sessionId) === settled) this.#lanes.delete(sessionId)
    })
    return run
  }

  async look(sessionId: string): Promise<void> {
    if (this.#stopped || this.#lookWaits.has(sessionId)) return this.#lanes.get(sessionId) as Promise<void> | undefined
    this.#lookWaits.add(sessionId)
    await this.#inLane(sessionId, async () => {
      this.#lookWaits.delete(sessionId)
      await this.#look(sessionId)
    })
  }

  async lookAll(): Promise<void> {
    for (const k of this.o.sessions.list()) await this.look(k.id)
    await this.#lookAtStopped()
  }

  async #lookAtStopped(): Promise<void> {
    for (const id of [...this.#entries.keys()]) await this.look(id)
  }

  /** A session that is stopped no more: it replied, or it is gone. */
  #clear(sessionId: string): void {
    const e = this.#entries.get(sessionId)
    if (!e) return
    e.timer?.()
    this.#entries.delete(sessionId)
    this.#waitingChanged()
    if (this.o.sessions.get(sessionId)) this.o.sessions.part(sessionId, "stop", null)
    // One that was sent on stays as long as that counts towards going round.
    const kept = this.o.continuations.get(sessionId)
    if (kept && kept.continuedAt.length === 0) void this.o.continuations.remove(sessionId).catch(() => this.o.report({ kind: "store_failed", what: "continuations" }))
  }

  /** What the session's own files and the account say now, and what follows from it. */
  async #look(sessionId: string): Promise<void> {
    if (this.#stopped) return
    const k = this.o.sessions.get(sessionId)
    if (!k) return this.#clear(sessionId)
    const agent = k.summary.agent
    if (agent !== "claude_code" && agent !== "codex") return
    this.#showSwitch(k)
    // The model has answered: the stop is over.
    if (hasEnded(k) || ownTurnRuns(k)) return this.#clear(sessionId)
    if (!waits(k) && !["at_rest", "asks_you"].includes(kindNamed(k.summary.state))) return
    if (agent === "codex") await this.#lookAtCodex(k)
    else await this.#lookAtClaude(k)
  }

  async #lookAtClaude(k: Known): Promise<void> {
    const now = this.o.clock.now()
    const providerId = this.o.providers.paidThrough(k.id) ?? k.summary.provider.id
    const onProvider = providerId !== "subscription" && providerId !== NOT_KNOWN.id
    const tail: Tail = k.at?.path ? await readTail(k.at.path) : { error: null }
    const inUse = this.#inUse(k)
    const e = tail.error
    // Its provider was removed: it never goes on with anything else by itself.
    if (onProvider) {
      const p = this.o.providers.get(providerId)
      if (!p || p.removedAt !== undefined) {
        const name = (p?.name ?? k.summary.provider.name).slice(0, NAME_LONGEST)
        return this.#stoppedBy(k, { stopId: e?.lineId ?? `provider-gone ${providerId}`, wall: { kind: "provider_gone", providerId, name }, since: p?.removedAt ?? e?.at ?? now, after: "provider", over: false }, tail)
      }
    }
    if (providerId === "subscription" && inUse) {
      if (tail.overage) await this.o.standing.paidExtra("claude_code", tail.overage.until)
      if (tail.lastReplyAt !== undefined) await this.o.standing.replied("claude_code", tail.lastReplyAt)
    }
    if (onProvider && tail.lastReplyAt !== undefined) await this.o.providers.replied(providerId, tail.lastReplyAt)
    if (!e) return this.#clear(k.id)
    const cur = this.#entries.get(k.id)
    const kept = this.o.continuations.get(k.id)
    const known = cur?.stopId === e.lineId ? cur.wall : kept?.stopId === e.lineId ? (kept.wall as Wall) : undefined
    // The error is of another provider than the one it runs on now: it was moved since, and that is past.
    const errorsProvider = known === undefined || known.kind === "other" ? undefined : "providerId" in known ? known.providerId : "subscription"
    if (errorsProvider !== undefined && errorsProvider !== providerId) return this.#clear(k.id)

    const j = judge(e, now, { onProvider, via: this.o.standing.auth()?.via })
    if (j.kind === "passing") return this.#clear(k.id)
    const since = e.at || now
    const words = guard(e.text)
    const base = { stopId: e.lineId, since }
    const notices = claudeGoOn(e.notices, now)
    if (providerId === NOT_KNOWN.id || j.kind === "other" && onProvider) {
      // Nobody's trouble where nobody can say whose it is.
      return this.#stoppedBy(k, { ...base, wall: { kind: "other", says: words || STOPPED_WITH_AN_ERROR }, after: "limit", over: now >= since + SERVICE_WITHOUT_END }, tail, notices)
    }
    if (j.kind === "model") {
      const model = modelRefOf(j.model.replace(/^./, (c) => c.toUpperCase()))
      if (inUse && !known && (j.endsAt ?? since + MODEL_WITHOUT_END) > now) this.o.standing.modelOut("claude_code", model, j.endsAt)
      const wall: Wall = { kind: "model", model, why: j.why, ...(j.endsAt !== undefined ? { endsAt: j.endsAt } : {}) }
      return this.#stoppedBy(k, { ...base, wall, after: "limit", over: j.why === "week_used" && now >= (j.endsAt ?? since + MODEL_WITHOUT_END), ...(j.endsAt !== undefined ? { endsAt: j.endsAt } : {}) }, tail, notices)
    }
    if (j.kind === "provider") {
      // An error heard before doesn't raise a trouble anew that has ended since.
      if (!known) await this.o.providers.troubleHeard(providerId, j.trouble, { until: j.until, ...(words ? { says: words } : {}) })
      const stands = this.o.providers.trouble(providerId)
      const trouble: ProviderHindrance = stands ?? (known?.kind === "provider" ? known.trouble : { kind: j.trouble, since, sessionsWaiting: 0, occurrence: e.lineId, ...(j.until !== undefined ? { until: j.until } : {}), ...(words && j.trouble === "other" ? { says: words } : {}) })
      const waits = this.waitingOn(providerId)
      const wall: Wall = { kind: "provider", providerId, name: (this.o.providers.nameOf(providerId) ?? k.summary.provider.name).slice(0, NAME_LONGEST), trouble: { ...trouble, sessionsWaiting: Math.max(1, cur?.whatNext && cur.wall.kind === "provider" ? waits : waits + 1) } }
      return this.#stoppedBy(k, { ...base, wall, after: "provider", over: !stands, ...(trouble.kind === "paused" && trouble.until !== undefined ? { endsAt: trouble.until } : {}) }, tail, notices)
    }
    const judged: AccountHindrance = j.kind === "account" ? j.trouble : { kind: "other" }
    const wants = judged.kind === "other" || judged.kind === "held"
    let stands: KeptTrouble | undefined
    if (inUse) {
      if (!known) await this.o.standing.heard("claude_code", judged, { at: since, ...(wants ? { says: words || STOPPED_WITH_AN_ERROR } : {}) })
      stands = this.o.standing.trouble("claude_code")
    }
    const trouble = stands?.trouble ?? (known?.kind === "account" ? (known.trouble as AccountHindrance) : judged)
    const says = trouble.kind === "other" || trouble.kind === "held" ? (stands?.says ?? (known?.kind === "account" ? known.says : undefined) ?? (words || STOPPED_WITH_AN_ERROR)) : undefined
    return this.#stoppedBy(k, {
      ...base, wall: { kind: "account", agent: "claude_code", trouble, ...(says ? { says } : {}) }, after: trouble.kind === "sign_in" ? "sign_in" : "limit",
      over: inUse ? !stands : overByTime(trouble, since, now), ...(trouble.kind === "wait" && trouble.endsAt !== undefined ? { endsAt: trouble.endsAt } : {}),
    }, tail, notices)
  }

  /** Codex says its limits for the account in use alone, and not which session met them: one that stopped or failed while the limit stood. */
  async #lookAtCodex(k: Known): Promise<void> {
    if (!this.#inUse(k)) return
    const stands = this.o.standing.trouble("codex")
    const cur = this.#entries.get(k.id)
    const kept = this.o.continuations.get(k.id)
    const last = k.summary.stirredAt
    if (stands?.trouble.kind === "wait" && stands.trouble.window !== "service") {
      const outcome = (k.summary.state as { outcome?: string }).outcome
      // How its turn ended isn't said of one that waits for what it set going: only what was seen before holds.
      const brokenOff = waits(k) ? (cur ?? kept)?.stopId === stands.occurrence : outcome === "failed" || outcome === "stopped" || outcome === "stopped_unanswered"
      if (!brokenOff || last < stands.since - MINUTE) return this.#clear(k.id)
      const { trouble } = stands
      return this.#stoppedBy(k, { stopId: stands.occurrence, wall: { kind: "account", agent: "codex", trouble }, since: stands.since, after: "limit", over: false, ...(trouble.endsAt !== undefined ? { endsAt: trouble.endsAt } : {}) })
    }
    // The limit is over; a session that hasn't moved since is still where it stopped.
    const wall = cur?.wall ?? (kept?.wall as Wall | undefined)
    const stopId = cur?.stopId ?? kept?.stopId
    if (!wall || !stopId || wall.kind !== "account" || wall.agent !== "codex") return
    const since = cur?.since ?? last
    if (last > since + MINUTE) return this.#clear(k.id)
    const { trouble } = wall
    const endsAt = kindNamed(trouble) === "wait" ? (trouble as { endsAt?: number }).endsAt : undefined
    return this.#stoppedBy(k, { stopId, wall, since, after: "limit", over: true, ...(endsAt !== undefined ? { endsAt } : {}) })
  }

  /** Takes in what is known now, decides, and shows it. */
  async #stoppedBy(k: Known, d: Pick<Entry, "after" | "over" | "since" | "stopId" | "wall"> & { endsAt?: number }, tail?: Tail, claude?: ClaudeGoOn): Promise<void> {
    let e = this.#entries.get(k.id)
    if (!e || e.stopId !== d.stopId) {
      e?.timer?.()
      e = { sessionId: k.id, agent: k.summary.agent as AgentName, word: false, told: false, ...d }
      this.#asKept(e)
      this.#entries.set(k.id, e)
    } else {
      delete e.endsAt
      Object.assign(e, d)
    }
    if (claude) e.claude = claude
    else delete e.claude
    if (tail?.lastPersonAt !== undefined) e.lastPersonAt = tail.lastPersonAt
    await this.#decideAndShow(k, e)
  }

  /** What was arranged for this very stop before the server started again. */
  #asKept(e: Entry): void {
    const kept = this.o.continuations.get(e.sessionId)
    if (!kept || kept.stopId !== e.stopId) return
    e.told = true
    const c = kept.whatNext as WhatNext
    if (c.kind === "ready") e.offer = { says: c.says, from: c.lapsesAt - OFFER_FOR, lapsesAt: c.lapsesAt }
    else if (kept.claimedAt !== undefined) e.offer = { says: OFFERED.cleared, from: kept.claimedAt, lapsesAt: kept.claimedAt + OFFER_FOR }
    if (c.kind !== "by_itself" || kept.agentDoes) return
    e.word = this.o.sessionsState.goOnSwitch(e.sessionId) === true
    // It had its place in the row after a sign-in.
    if (c.after === "sign_in" && c.at !== undefined && !e.offer) e.round = `kept ${e.stopId}`
  }

  // ---- deciding -----------------------------------------------------------------------------------------------------

  /** An isolated session whose container is over, and that can be started again to be sent on. */
  #startsAgain(k: Known): boolean {
    return !!k.summary.sealed && !hasEnded(k) && !this.#takes(k) && this.o.isolatedAgain?.canStartAgain(k.id) === true
  }

  /** Whether it can be sent on from here. */
  #canType(k: Known): boolean {
    return this.#takes(k) || this.#startsAgain(k)
  }

  /** Whether its agent runs and takes what is typed. */
  #takes(k: Known): boolean {
    if (k.summary.agent === "codex") return this.o.codex?.drives(k.id) === true
    return k.summary.control === "types" && k.terminalId !== undefined
  }

  /** The person's word for this session; without one, what they set in Claude Code itself. */
  #switch(sessionId: string): boolean {
    return this.o.sessionsState.goOnSwitch(sessionId) ?? this.#claudeGoesOn
  }

  #showSwitch(k: Known): void {
    const v = this.#canType(k) ? this.#switch(k.id) : null
    if (this.#shownSwitch.get(k.id) === v) return
    this.#shownSwitch.set(k.id, v)
    this.o.sessions.part(k.id, "goOnSwitch", v)
  }

  /** Its place in the row; but one that was sent on so often in the hour before that moment gets nowhere, and is the person's. */
  #inTurn(e: Entry, what: string, from: number): WhatNext {
    const times = this.o.continuations.get(e.sessionId)?.continuedAt ?? []
    if (!e.word && times.filter((t) => t <= e.since && from - t < CIRCLE_WITHIN).length >= CIRCLE_TIMES) return this.#offer(e, "circling")
    return { kind: "by_itself", after: e.after, at: this.#slot(e, what, from) }
  }

  /** It went on after a sign-in, and that sign-in was lost at once. */
  #lostAgain(e: Entry): boolean {
    return this.o.continuations.store.get().signInRounds.some((r) => r.continued.includes(e.sessionId) && e.since >= r.at && e.since - r.at < LOST_AGAIN)
  }

  /** The first free place in the row from `from` on: one session goes, then the next, so that the first reply shows whether the way is clear. */
  #slot(e: Entry, what: string, from: number): number {
    if (e.slot?.for === what) return e.slot.at
    const taken = [this.#lastWent, ...[...this.#entries.values()].flatMap((x) => (x !== e && x.slot && x.whatNext?.kind === "by_itself" ? [x.slot.at] : []))].sort((a, b) => a - b)
    let at = from
    for (const t of taken) if (Math.abs(at - t) < GO_ON_APART) at = t + GO_ON_APART
    e.slot = { for: what, at }
    return at
  }

  #offer(e: Entry, why: OfferWhy): WhatNext {
    const from = this.o.clock.now()
    e.offer = { says: OFFERED[why === "missed" ? "cleared" : why], from, lapsesAt: Math.max(from, e.endsAt ?? from) + OFFER_FOR }
    if (why !== "cleared") this.o.report({ kind: "go_on", what: "skipped", why })
    return { kind: "ready", says: e.offer.says, lapsesAt: e.offer.lapsesAt }
  }

  /** Will it go on without the person? Undefined: there is nothing left to say, what stopped it is long past. */
  #decide(k: Known, e: Entry): WhatNext | undefined {
    const now = this.o.clock.now()
    const from: WhatNext = { kind: "not_from_here", ...(e.claude?.kind === "armed" ? { agentSays: guard(e.claude.says) } : {}) }
    const canType = this.#canType(k)

    if (e.claude?.kind === "armed" && e.claude.at !== undefined) {
      if (now < e.claude.at + AGENT_LATE) return { kind: "by_itself", after: "limit", at: e.claude.at }
      // It didn't. Now it is as if it had never said so.
      return canType ? (e.offer ? this.#standing(e, now) : this.#offer(e, "cleared")) : from
    }
    if (e.claude?.kind === "armed") return from
    if (e.wentAt !== undefined && now < e.wentAt + TAKEN_WAIT && e.whatNext) return e.whatNext

    const first = this.#errand(e)
    if (first && !e.over) return askedFirst(first)
    const signIn = e.wall.kind === "account" && kindNamed(e.wall.trouble) === "sign_in"
    if (signIn && e.round === undefined && !e.offer) {
      if (!canType || this.#lostAgain(e)) return askedFirst("sign_in")
      return this.o.continueAfterSignIn() && (this.#switch(k.id) || e.word) ? { kind: "by_itself", after: "sign_in" } : IF_ARRANGED
    }
    if (!canType) return from
    if (k.summary.asks.length > 0 || kindNamed(k.summary.state) === "asks_you") return askedFirst("answer")
    if (e.offer) return this.#standing(e, now)
    if (e.wentAt !== undefined) {
      this.o.report({ kind: "go_on", what: "not_confirmed" })
      return this.#offer(e, "cleared")
    }
    if (signIn) return this.#inTurn(e, `sign-in ${e.round}`, now)

    const longPast = (at: number): boolean => now >= at + OFFER_FOR
    if (first) return !e.told && longPast(e.since) ? undefined : this.#offer(e, "cleared")
    const end = e.endsAt
    if (end === undefined) {
      if (!e.over) return e.word ? { kind: "by_itself", after: e.after } : IF_ARRANGED
      if (e.word) return this.#inTurn(e, "clear", now)
      return !e.told && longPast(e.since) ? undefined : this.#offer(e, "cleared")
    }
    if (!e.word) {
      // A person's Esc in Claude Code says no to this one going on.
      if (!this.#switch(k.id) || e.claude?.kind === "off") return longPast(end) ? undefined : IF_ARRANGED
      if (end - e.since > FAR_OFF) return now < end ? IF_ARRANGED : longPast(end) ? undefined : this.#offer(e, "cleared")
      if (longPast(end)) return undefined
    }
    const planned = end + GO_ON_AFTER_END
    // The word may come long after the end: from then on it counts.
    if (now > planned + GO_ON_LATE && !e.word) return this.#offer(e, "missed")
    return this.#inTurn(e, `end ${end}`, e.word ? Math.max(planned, now) : planned)
  }

  /** What was offered stands until it lapses, or somebody writes in the session. */
  #standing(e: Entry, now: number): WhatNext | undefined {
    const { says, from, lapsesAt } = e.offer!
    return now >= lapsesAt || (e.lastPersonAt !== undefined && e.lastPersonAt > from) ? undefined : { kind: "ready", says, lapsesAt }
  }

  /** What has to be put right by somebody before the word helps. */
  #errand(e: Entry): First | undefined {
    const w = e.wall
    if (w.kind === "provider_gone") return "provider"
    if (w.kind === "model") return w.why === "week_used" ? undefined : "pay"
    if (w.kind === "provider") return ({ address_wrong: "address", cap_reached: "pay", empty: "pay", key_refused: "key" } as Record<string, First>)[w.trouble.kind]
    if (w.kind !== "account") return undefined
    const t = w.trouble as AccountHindrance
    if (t.kind === "held") return "hold"
    if (t.kind === "pay") return "pay"
    return t.kind === "sign_in" && t.why === "refused" && e.round === undefined && !e.offer ? "sign_in" : undefined
  }

  /** Kept first, then planned, and only then shown: what is shown can be acted on at once, and a moment that comes claims what is kept. */
  async #decideAndShow(k: Known, e: Entry): Promise<void> {
    const c = this.#decide(k, e)
    if (c?.kind !== "by_itself") delete e.slot
    if (c) {
      e.whatNext = c
      e.told = true
    } else delete e.whatNext
    if (c) await this.#keep(e, c)
    if (this.#stopped || this.#entries.get(e.sessionId) !== e) return
    this.#arm(e)
    const now = this.o.sessions.get(e.sessionId)
    if (!now) return
    const stop: SessionStop | null = c ? { wall: e.wall, since: e.since, whatNext: c } : null
    if (!same(now.summary.stop ?? null, stop)) this.o.sessions.part(e.sessionId, "stop", stop)
    this.#waitingChanged()
  }

  async #keep(e: Entry, c: WhatNext): Promise<void> {
    const now = this.o.clock.now()
    const kept = this.o.continuations.get(e.sessionId)
    // A new stop has the last one's goings-on as long as they count.
    const continuedAt = kept ? kept.continuedAt.filter((t) => kept.stopId === e.stopId || now - t < CIRCLE_WITHIN) : []
    const keepUntil = c.kind === "ready" ? c.lapsesAt : Math.max(now, e.endsAt ?? 0) + ARRANGED_FOR
    if (kept && kept.stopId === e.stopId && same(kept.whatNext, c) && kept.agentDoes === (agentDoes(e, c) || undefined) && same(kept.wall, e.wall) && (kept.keepUntil >= keepUntil || kept.keepUntil - now > ARRANGED_FOR / 2)) return
    try {
      await this.o.continuations.arrange({ sessionId: e.sessionId, stopId: e.stopId, wall: e.wall, whatNext: c, ...(agentDoes(e, c) ? { agentDoes: true } : {}), continuedAt, keepUntil })
    } catch {
      this.o.report({ kind: "store_failed", what: "continuations" })
    }
  }

  // ---- its moment ---------------------------------------------------------------------------------------------------

  #arm(e: Entry): void {
    e.timer?.()
    delete e.timer
    const c = e.whatNext
    let at: number | undefined
    if (e.wentAt !== undefined && !e.offer) at = e.wentAt + TAKEN_WAIT
    else if (c?.kind === "by_itself") at = agentDoes(e) ? c.at! + AGENT_LATE : c.at
    else if (c?.kind === "ready") at = c.lapsesAt
    // With the end it is another matter: then there is something to start, or nothing left to say.
    else if (c?.kind === "if_arranged" && e.endsAt !== undefined && e.endsAt > this.o.clock.now()) at = e.endsAt
    if (at === undefined || this.#stopped) return
    const { sessionId, stopId } = e
    e.timer = this.o.timer.after(Math.max(0, at - this.o.clock.now()), () => {
      delete e.timer
      void this.#inLane(sessionId, () => this.#moment(sessionId, stopId))
    })
  }

  async #moment(sessionId: string, stopId: string): Promise<void> {
    // As things are now: it may have been answered, moved or sent on by somebody since.
    await this.#look(sessionId)
    const e = this.#entries.get(sessionId)
    const k = this.o.sessions.get(sessionId)
    const c = e?.whatNext
    const now = this.o.clock.now()
    if (this.#stopped || !e || !k || e.stopId !== stopId || e.wentAt !== undefined || c?.kind !== "by_itself" || agentDoes(e) || c.at === undefined || c.at > now) return
    if (now - this.#lastWent < GO_ON_APART) {
      // Several were due while the computer slept: still one after another.
      const what = e.slot?.for ?? ""
      delete e.slot
      this.#slot(e, what, now)
      await this.#decideAndShow(k, e)
      return
    }
    await this.#proceedWith(k, e, "auto")
  }

  /** Types what sends it on, once. Undefined: it was taken. */
  async #proceedWith(k: Known, e: Entry, how: "auto" | "tap"): Promise<{ refused: "busy" | "not_shut"; says: string } | undefined> {
    const toThePerson = async (says: string, why: OfferWhy = "cleared", refused: "busy" | "not_shut" = "busy"): Promise<{ refused: "busy" | "not_shut"; says: string }> => {
      this.#offer(e, why)
      await this.#decideAndShow(k, e)
      return { refused, says }
    }
    if (this.#startsAgain(k)) {
      const again = await this.o.isolatedAgain!.startAgain(k.id)
      if (!again.ok) return toThePerson(guard(again.says), "cleared", "not_shut")
      const there = this.o.sessions.get(k.id)
      if (!there || !this.#takes(there)) return toThePerson(NOT_TAKEN)
      k = there
    }
    if (k.summary.agent === "claude_code") {
      const screen = this.o.terminals.get(k.terminalId!)?.screen
      if (screen?.kind === "box" && screen.words) return toThePerson(OFFERED.box_taken, "box_taken")
    }
    const now = this.o.clock.now()
    this.#lastWent = now
    try {
      if (how === "auto") {
        const mine = (await this.o.continuations.claim(e.sessionId, e.stopId, now)) && (e.round === undefined || (await this.o.continuations.claimSignInRound(e.round, e.sessionId, now)))
        if (!mine) return await toThePerson(NOT_KEPT)
      } else {
        const kept = this.o.continuations.get(e.sessionId)
        await this.o.continuations.arrange({ sessionId: e.sessionId, stopId: e.stopId, wall: e.wall, whatNext: e.whatNext!, continuedAt: [...(kept?.continuedAt ?? []), now], keepUntil: now + ARRANGED_FOR, claimedAt: now })
      }
    } catch {
      this.o.report({ kind: "go_on", what: "claim_failed" })
      return toThePerson(NOT_KEPT)
    }
    const text = { limit: GO_ON_AFTER_LIMIT, sign_in: GO_ON_AFTER_SIGN_IN, provider: GO_ON_AFTER_PROVIDER }[e.after]
    const got = await (k.summary.agent === "codex" ? this.o.codex!.send(k.id, text, []) : this.o.typist.say(k.terminalId!, { text }))
    if (got.outcome === "not_done") {
      return "why" in got && got.why === "terminal_has_words" ? toThePerson(OFFERED.box_taken, "box_taken") : toThePerson(NOT_TAKEN)
    }
    this.o.report({ kind: "go_on", what: "continued", why: how })
    delete e.offer
    e.wentAt = now
    e.whatNext = { kind: "by_itself", after: e.after, at: now }
    // It may be at work already, and then it isn't stopped any more.
    const there = this.o.sessions.get(e.sessionId)
    if (!there || !ownTurnRuns(there)) await this.#decideAndShow(k, e)
    return undefined
  }

  // ---- after a sign-in ----------------------------------------------------------------------------------------------

  /**
   * The account is signed in again, from wherever: what stopped for want of it goes on, one after another, once for this sign-in. Not what
   * something else still stops, nor what somebody took over since. `itsOwn`: whether a session runs with the account that was signed in to.
   */
  async afterSignIn(occurrence: string, itsOwn: (k: Known) => boolean = (k) => this.#inUse(k)): Promise<void> {
    await this.lookAll()
    const waiting = [...this.#entries.values()].filter((e) => e.wall.kind === "account" && kindNamed(e.wall.trouble) === "sign_in").sort((a, b) => a.since - b.since)
    for (const { sessionId, stopId } of waiting) {
      await this.#inLane(sessionId, async () => {
        const e = this.#entries.get(sessionId)
        const k = this.o.sessions.get(sessionId)
        if (!e || !k || e.stopId !== stopId || !itsOwn(k) || e.round !== undefined || e.offer || this.o.continuations.continuedAfterSignIn(occurrence, sessionId)) return
        const takenOver = e.lastPersonAt !== undefined && e.lastPersonAt > e.since
        const mayGoOn = this.o.continueAfterSignIn() && (this.#switch(sessionId) || e.word) && !this.#lostAgain(e)
        e.over = true
        if (mayGoOn && !takenOver) e.round = occurrence
        else if (this.#canType(k)) this.#offer(e, "cleared")
        await this.#decideAndShow(k, e)
      })
    }
  }

  // ---- session.go_on ---------------------------------------------------------------------------------------------

  async whatNext(sessionId: string, action: Action): Promise<GoOnReply> {
    if (!this.o.sessions.get(sessionId)) return this.o.sessions.movedTo(sessionId) ? { refused: "moved", says: SESSION_MOVED } : { refused: "gone", says: SESSION_GONE }
    return this.#inLane(sessionId, async () => {
      await this.#look(sessionId)
      const k = this.o.sessions.get(sessionId)
      if (!k) return { refused: "gone", says: SESSION_GONE }
      if (hasEnded(k)) return { refused: "busy", says: NOT_STOPPED }
      if (!this.#canType(k)) return { refused: "not_controllable", says: ONLY_WATCHED, howAtTerminal: TYPE_CONTINUE }
      const e = this.#entries.get(sessionId)
      if (!e?.whatNext) return { refused: "busy", says: NOT_STOPPED }
      if (action === "leave_it") return this.#leaveIt(k, e)
      return action === "now" ? this.#now(k, e) : this.#whenClear(k, e)
    })
  }

  async #leaveIt(k: Known, e: Entry): Promise<GoOnReply> {
    if (e.claude?.kind === "armed" && !(await this.#callClaudeOff(k, e))) return { refused: "busy", says: NOT_TAKEN }
    if (!(await this.#setSwitch(k, false))) return { refused: "busy", says: NOT_KEPT }
    e.word = false
    if (e.round !== undefined) {
      // The way is clear; it is the person's turn, when they like.
      delete e.round
      if (e.wentAt === undefined) this.#offer(e, "cleared")
    }
    await this.#decideAndShow(k, e)
    this.o.report({ kind: "go_on", what: "called_off" })
    return this.#reply(e)
  }

  /** What Claude Code promised itself it takes back at an Esc in an empty box, and says so. */
  async #callClaudeOff(k: Known, e: Entry): Promise<boolean> {
    const screen = this.o.terminals.get(k.terminalId!)?.screen
    if (screen?.kind !== "box" || screen.words || !k.at?.path) return false
    this.o.terminals.tracker(k.terminalId!)?.client.input("\x1b")
    for (const until = Date.now() + ESC_ANSWERED; Date.now() < until; await sleep(200)) {
      const { error } = await readTail(k.at.path)
      const says = error ? claudeGoOn(error.notices, this.o.clock.now()) : undefined
      if (says?.kind === "armed") continue
      if (says) e.claude = says
      else delete e.claude
      return true
    }
    this.o.report({ kind: "go_on", what: "not_confirmed" })
    return false
  }

  async #whenClear(k: Known, e: Entry): Promise<GoOnReply> {
    const c = e.whatNext!
    if (c.kind === "something_first") return { refused: "busy", says: FIRST[c.first] ?? ANSWER_FIRST }
    if (c.kind === "ready") return { refused: "busy", says: CLEAR_ALREADY }
    if (c.kind === "if_arranged") {
      if (!(await this.#setSwitch(k, true))) return { refused: "busy", says: NOT_KEPT }
      e.word = true
      await this.#decideAndShow(k, e)
      this.o.report({ kind: "go_on", what: "arranged" })
    }
    return this.#reply(e)
  }

  async #now(k: Known, e: Entry): Promise<GoOnReply> {
    const c = e.whatNext!
    if (c.kind === "something_first") return { refused: "busy", says: FIRST[c.first] ?? ANSWER_FIRST }
    // Said twice: it has gone already.
    if (e.wentAt !== undefined) return this.#reply(e)
    const clear = e.endsAt !== undefined && this.o.clock.now() < e.endsAt ? false : c.kind === "ready" || c.kind === "by_itself" && !agentDoes(e) && (e.round !== undefined || (e.after !== "sign_in" && (e.over || e.endsAt !== undefined)))
    if (!clear) return { refused: "busy", says: NOT_CLEAR }
    const not = await this.#proceedWith(k, e, "tap")
    return not ?? this.#reply(e)
  }

  #reply(e: Entry): GoOnReply {
    return e.whatNext ? { ok: e.whatNext } : { refused: "busy", says: NOT_STOPPED }
  }

  async #setSwitch(k: Known, on: boolean): Promise<boolean> {
    try {
      await this.o.sessionsState.setGoOnSwitch(k.id, on)
    } catch {
      this.o.report({ kind: "store_failed", what: "continuations" })
      return false
    }
    this.#showSwitch(k)
    return true
  }
}

/**
 * Whether the clock alone settles it. Waiting does: until the end that was named, or where none was, as long as such a one lasts at most. So does a failure
 * of no known kind, after the time a service takes to come back. A sign-in, a payment or a setting is waited for in vain, so for those it is never yes.
 */
function overByTime(t: AccountHindrance, since: number, now: number): boolean {
  if (t.kind === "wait") return now >= (t.endsAt ?? since + (t.window === "service" ? SERVICE_WITHOUT_END : LIMIT_WITHOUT_END))
  return t.kind === "other" && now >= since + SERVICE_WITHOUT_END
}
