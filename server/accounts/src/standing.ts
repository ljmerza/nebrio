/**
 * How each agent stands (PROTOCOL §6.8 `account.check`, `allowance.refresh`; §6.10): installed, signed in, able to work, its trouble by the
 * person's next step, the models that are out, and the allowance read from the agent's own page without spending any of it. Published whole as
 * `AgentOnServer` in the live core's picture.
 *
 * A trouble, its occurrence and since when it stands are kept in `accounts.json` until it ends, so that a restart doesn't announce it again.
 */
import type { AccountHindrance, AgentOnServer, AgentUpdateState, Allowance, AllowanceWindow, ModelOut, ModelAllowance } from "../../codec/src/index.ts"
import { readAgentText } from "./agent-accounts/paths.ts"
import { type StoredSignIn, type ClaudeCommands, compareVersions } from "./claude/auth.ts"
import type { HiddenLookups } from "./claude/lookup.ts"
import { readUsage, type UsageRead } from "./claude/screens.ts"
import { type WhoseCodex, codexAllowance, readCodexAccount, readCodexLimits } from "./codex.ts"
import {
  ANSWER_WAIT, CHECK_AGAIN_AFTER, DAY, FALL_BELIEVED, FIGURE_COUNTS_AFTER, FIGURE_THOUGHT_OVER, LIMIT_WITHOUT_END, MINUTE, MODEL_WITHOUT_END, OFFER_FOR, OLDEST_CLAUDE, SERVICE_WITHOUT_END,
  SIGN_IN_ENDS_SOONER, nextLook,
} from "./limits.ts"
import type { AgentName, Clock, CodexPort, Picture, Report, Sessions, Storage, Timer } from "./ports.ts"
import { ReadingDue } from "./reading-due.ts"
import { NOT_KNOWN_YET, codexTurnedOff, didntAnswer, notInstalled, notSignedIn, olderThanDriven, updateNotKnown, USES_A_CLOUD } from "./says.ts"
import { Shared, newId, says as guard } from "./util.ts"

/** The contract's own longest list of models that are out. */
const MODELS_OUT_MOST = 16

/** How long each window lasts, in minutes: 5 hours and 7 days, as the makers name them. */
const WINDOW_MINUTES = { session: LIMIT_WITHOUT_END / MINUTE, week: (7 * DAY) / MINUTE }

export interface KeptTrouble {
  trouble: AccountHindrance
  since: number
  occurrence: string
  says?: string
}

type TroubleFrom = "error" | "sign_out" | "status"

interface AgentState {
  agent: AgentName
  installed?: boolean
  version?: string
  /** The version its entry was last given from here. */
  toldVersion?: string
  probeFailed?: boolean
  auth?: StoredSignIn
  codexAccount?: WhoseCodex
  codexSays?: string
  /** It was signed in once, as far as this server saw: a sign-in that is missing now has ended. */
  wasSignedIn?: boolean
  checkedAt?: number
  allowance: Allowance
  allowanceFailures: number
  /** `until`: its end, or when one without an end is dropped. */
  modelsOut: (ModelOut & { until: number })[]
  trouble?: KeptTrouble
  /** Where it was learnt. What the stored sign-in alone said (`status`), it can also take back; a refusal seen in a reply it can't (AS-33). */
  troubleFrom?: TroubleFrom
  paidExtra?: { until?: number }
  health?: { readAt: number; canReport: boolean; problems: number }
  update?: AgentUpdateState
  jobsBehind: number
  usualCaution: AgentOnServer["usualCaution"]
  published: boolean
  /** Goes up with every change of account: what was read for the one before is dropped. */
  epoch: number
  /** Since when this account is in use, when it took another's place: an older error was the other's. */
  accountSince?: number
  /** When the model last answered a session here, as far as one had an answer. */
  repliedAt?: number
}

export interface StandingOptions {
  clock: Clock
  timer: Timer
  report: Report
  picture: Picture
  accounts: Storage["accounts"]
  /** Null: Claude Code isn't installed. */
  claude: ClaudeCommands | null
  lookups: HiddenLookups
  codex?: CodexPort
  /** The person's switch for Codex. */
  withCodex: () => boolean
  sessions: Sessions
  /** The folder of the account in use of Claude Code; its settings give the usual caution. */
  claudeFolder: () => string
  /** Another provider could run Claude Code without a sign-in. */
  providersAvailable: () => boolean
  /** The computer's name, as people read it. */
  computer: () => string
  /** The computer's time zone, for times read off a screen without one. */
  zone?: string
  /** Claude Code was signed in to again at the computer, as a check or a reply showed: the sign-in trouble that ended. */
  signedInAgain?: (ended: { occurrence: string; since: number }) => void
  /** Codex's own server runs with the folder of the account in use. */
  codexServesInUse: () => boolean
}

/** The updater's own state replaces this as soon as it says something. */
const updateNotSaid = (word: string): AgentUpdateState => ({ standing: "cannot_tell", fromPhone: { possible: false, says: updateNotKnown(word) }, itself: "cannot_tell", history: [] })

export const WORD: Record<AgentName, string> = { claude_code: "Claude Code", codex: "Codex" }

/**
 * Whether what is heard at `at` is the trouble that stands. A limit is of one window, and a window has one limit until it ends: so whatever is told of it
 * before then is the same one, however the end is rounded or corrected.
 */
function sameTrouble(a: AccountHindrance, b: AccountHindrance, at: number): boolean {
  if (a.kind === "wait" && b.kind === "wait") return a.window === b.window && (a.endsAt === undefined || at < a.endsAt)
  if (a.kind === "pay" && b.kind === "pay") return a.errand === b.errand
  if (a.kind === "held" && b.kind === "held") return a.by === b.by
  // A sign-in that ran out and is then turned down is one errand.
  return a.kind === b.kind
}

/** Since when a sign-in or money would mend it, which somebody may be seeing to right now. */
const mendableSince = (k: KeptTrouble | undefined): number | undefined => (k?.trouble.kind === "sign_in" || k?.trouble.kind === "pay" ? k.since : undefined)

/** After how long a trouble without an end is dropped, when nothing confirms it; undefined: it stays until a check or a reply. */
function dropAfter(t: AccountHindrance): number | undefined {
  if (t.kind === "wait") return t.window === "service" ? SERVICE_WITHOUT_END : LIMIT_WITHOUT_END
  return t.kind === "other" ? SERVICE_WITHOUT_END : undefined
}

export function modelRefOf(name: string): { id: string; label: string } {
  const label = name.trim().slice(0, 72)
  return { id: label.toLowerCase().replace(/\s+\d[\d.]*$/, "").replace(/\s+/g, "-"), label }
}

/** What is said of a window that is still the same one: a new figure that is lower counts from `FALL_BELIEVED` points on. */
const held = (read: number, before: number | undefined): number => (before !== undefined && read < before && before - read < FALL_BELIEVED ? before : read)

export class Standing {
  readonly o: StandingOptions
  readonly #agents = new Map<AgentName, AgentState>()
  readonly #listeners = new Set<(agent: AgentName) => void>()
  readonly #checks = new Map<AgentName, Shared<AgentOnServer>>()
  readonly #reads = new Map<AgentName, Shared<Allowance | undefined>>()
  #stopped = false
  #signInRunning = false

  constructor(o: StandingOptions) {
    this.o = o
    for (const agent of ["claude_code", "codex"] as const) {
      const kept = o.accounts.get(agent)?.trouble as KeptTrouble | undefined
      this.#agents.set(agent, {
        agent,
        allowance: { state: "nothing_yet" },
        allowanceFailures: 0,
        modelsOut: [],
        ...(kept ? { trouble: kept, troubleFrom: "error" as const } : {}),
        jobsBehind: 0,
        usualCaution: "ask",
        published: false,
        epoch: 0,
      })
      this.#checks.set(agent, new Shared())
      this.#reads.set(agent, new Shared())
    }
  }

  // ---- reading ------------------------------------------------------------------------------------------------------

  /**
   * Its updates and its own report are kept by others, who write them into the entry for all to see (upkeep). They stay in it as they are, and so
   * does a version they read later than the last look here: an entry put together without them would tell of a state that is over.
   */
  #takeOver(a: AgentState): void {
    const now = this.o.picture.view().agents.find((x) => x.agent === a.agent)
    if (!now) return
    a.update = now.update
    if (now.health) a.health = now.health
    if (now.version !== undefined && now.version !== a.toldVersion && a.version === a.toldVersion) a.version = now.version
  }

  /** The whole status as the app is told it. */
  status(agent: AgentName): AgentOnServer {
    const a = this.#agents.get(agent)!
    this.#takeOver(a)
    const now = this.o.clock.now()
    const out: AgentOnServer = {
      agent,
      readiness: this.#readiness(a),
      account: this.#account(a),
      modelsOut: this.#modelsOut(a, now),
      allowance: this.#allowanceNow(a),
      usualCaution: a.usualCaution,
      update: a.update ?? updateNotSaid(WORD[agent]),
      jobsBehind: a.jobsBehind,
    }
    if (a.version) out.version = a.version
    if (a.auth?.endsAt !== undefined) out.signInEnds = { reported: a.auth.endsAt, earliest: a.auth.endsAt - SIGN_IN_ENDS_SOONER }
    if (a.health) out.health = a.health
    return out
  }

  #modelsOut(a: AgentState, now: number): ModelOut[] {
    return a.modelsOut.filter((m) => m.until > now).slice(0, MODELS_OUT_MOST).map((m) => ({ model: m.model, ...(m.endsAt !== undefined ? { endsAt: m.endsAt } : {}) }))
  }

  /** What is left, as it is known now. */
  allowance(agent: AgentName): Allowance {
    return this.#allowanceNow(this.#agents.get(agent)!)
  }

  trouble(agent: AgentName): KeptTrouble | undefined {
    return this.#agents.get(agent)!.trouble
  }

  auth(): StoredSignIn | undefined {
    return this.#agents.get("claude_code")!.auth
  }

  installed(agent: AgentName): boolean | undefined {
    return this.#agents.get(agent)!.installed
  }

  version(agent: AgentName): string | undefined {
    return this.#agents.get(agent)!.version
  }

  /** Whether Claude Code can be signed in to from a device here, and why not. */
  canSignIn(): { ok: true } | { ok: false; says: string } {
    const a = this.#agents.get("claude_code")!
    if (!this.o.claude || a.installed === false) return { ok: false, says: notInstalled(WORD.claude_code, this.o.computer()) }
    if (a.auth?.thirdParty) return { ok: false, says: USES_A_CLOUD }
    return { ok: true }
  }

  /** Signed in as far as anything here knows (no sign-in trouble and the stored sign-in says so). */
  signedIn(): boolean {
    const a = this.#agents.get("claude_code")!
    return !!a.auth?.loggedIn && a.trouble?.trouble.kind !== "sign_in"
  }

  onChange(told: (agent: AgentName) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }

  // ---- the parts others hand in ---------------------------------------------------------------------------------------

  /** The updater's state, as it changes. */
  setUpdate(agent: AgentName, update: AgentUpdateState): void {
    this.#agents.get(agent)!.update = update
    this.publish(agent)
  }

  setHealth(agent: AgentName, health: { readAt: number; canReport: boolean; problems: number }): void {
    this.#agents.get(agent)!.health = health
    this.publish(agent)
  }

  setSignInRunning(on: boolean): void {
    this.#signInRunning = on
  }

  signInRunning(): boolean {
    return this.#signInRunning
  }

  // ---- what was heard -----------------------------------------------------------------------------------------------

  /** A trouble of the account in use, heard from the agent's own error or found by a check. The same trouble keeps its occurrence. */
  async heard(agent: AgentName, trouble: AccountHindrance, o: { says?: string; at: number; from?: TroubleFrom }): Promise<KeptTrouble> {
    const a = this.#agents.get(agent)!
    const cur = a.trouble
    let next: KeptTrouble
    if (cur && sameTrouble(cur.trouble, trouble, o.at)) {
      // New words or a corrected end, never a new occurrence. The later end holds, and one that was known isn't lost to a report without.
      const merged = { ...trouble } as AccountHindrance
      if (merged.kind === "wait" && cur.trouble.kind === "wait" && cur.trouble.endsAt !== undefined) merged.endsAt = Math.max(cur.trouble.endsAt, merged.endsAt ?? 0)
      const says = o.says ?? cur.says
      next = { trouble: merged, since: cur.since, occurrence: cur.occurrence, ...(says !== undefined ? { says } : {}) }
    } else {
      next = { trouble, since: o.at, occurrence: newId("oc"), ...(o.says !== undefined ? { says: o.says } : {}) }
      // An error from before the account was changed: true for its session, not for the one in use now. One that a reply came after, whose end has
      // passed or that is days old says nothing of today either.
      const now = this.o.clock.now()
      const drop = dropAfter(trouble)
      const end = (trouble.kind === "wait" ? trouble.endsAt : undefined) ?? (drop !== undefined ? o.at + drop : undefined)
      if (o.at < (a.accountSince ?? 0) || o.at < (a.repliedAt ?? 0) || (end !== undefined && end <= now) || o.at + OFFER_FOR <= now) return next
    }
    if (trouble.kind === "wait" || trouble.kind === "pay") a.paidExtra = undefined
    a.trouble = next
    a.troubleFrom = o.from ?? "error"
    await this.#keep(agent)
    this.#armEnd(agent, next)
    this.publish(agent)
    this.#mindTrouble(agent, cur, next)
    if (trouble.kind === "wait" && trouble.window !== "service") this.#readSoon(agent)
    return next
  }

  #endTimers = new Map<AgentName, () => void>()

  /** It ends at its stated end; one without is dropped when its time is up. */
  #armEnd(agent: AgentName, k: KeptTrouble): void {
    this.#endTimers.get(agent)?.()
    this.#endTimers.delete(agent)
    if (this.#stopped) return
    const after = dropAfter(k.trouble)
    const at = (k.trouble.kind === "wait" ? k.trouble.endsAt : undefined) ?? (after !== undefined ? k.since + after : undefined)
    if (at === undefined) return
    const cancel = this.o.timer.after(Math.max(0, at - this.o.clock.now()), () => {
      this.#endTimers.delete(agent)
      if (this.#agents.get(agent)!.trouble?.occurrence === k.occurrence) void this.ended(agent)
    })
    this.#endTimers.set(agent, cancel)
  }

  /** Paid extra use is covering the replies: no trouble, a calm word with until when. */
  async paidExtra(agent: AgentName, until: number | undefined): Promise<void> {
    const a = this.#agents.get(agent)!
    a.paidExtra = until !== undefined ? { until } : {}
    const t = a.trouble?.trouble
    if (t && ((t.kind === "wait" && t.window !== "service") || (t.kind === "pay" && t.errand === "extra_use"))) {
      a.trouble = undefined
      a.troubleFrom = undefined
      await this.#keep(agent)
    }
    this.publish(agent)
  }

  /** One model's week is used up: only that model is marked. */
  modelOut(agent: AgentName, model: { id: string; label: string }, endsAt?: number): void {
    const a = this.#agents.get(agent)!
    const rest = a.modelsOut.filter((m) => m.model.id !== model.id)
    a.modelsOut = [...rest, { model, until: endsAt ?? this.o.clock.now() + MODEL_WITHOUT_END, ...(endsAt !== undefined ? { endsAt } : {}) }]
    this.publish(agent)
  }

  /** The model answered after the trouble began: the account works again. */
  async replied(agent: AgentName, at: number): Promise<void> {
    const a = this.#agents.get(agent)!
    a.repliedAt = Math.max(at, a.repliedAt ?? 0)
    const was = a.trouble
    if (!was || at <= was.since) return
    await this.ended(agent)
    if (was.trouble.kind === "sign_in" && agent === "claude_code") this.o.signedInAgain?.({ occurrence: was.occurrence, since: was.since })
  }

  async ended(agent: AgentName): Promise<void> {
    const a = this.#agents.get(agent)!
    if (!a.trouble) return
    const was = a.trouble
    a.trouble = undefined
    a.troubleFrom = undefined
    await this.#keep(agent)
    this.publish(agent)
    this.#mindTrouble(agent, was, undefined)
  }

  /** After a start: the account in use has been so since a switch at this moment. */
  accountSince(agent: AgentName, at: number): void {
    this.#agents.get(agent)!.accountSince = at
  }

  /**
   * Another account is in use: nothing read for the old one is shown as the new one's. After a switch its troubles go too; no session is sent
   * on by that (DESIGN §10.5). For one signed in to at the computer only the limits go: whether a refused sign-in is over is for a check or a
   * reply to say.
   */
  async accountChanged(agent: AgentName, how: "at_the_computer" | "switched"): Promise<void> {
    const a = this.#agents.get(agent)!
    a.epoch++
    a.accountSince = this.o.clock.now()
    a.repliedAt = undefined
    a.allowance = { state: "nothing_yet" }
    a.allowanceFailures = 0
    a.modelsOut = []
    a.paidExtra = undefined
    a.codexAccount = undefined
    a.wasSignedIn = undefined
    if (a.trouble && (how === "switched" || a.trouble.trouble.kind !== "sign_in")) {
      a.trouble = undefined
      a.troubleFrom = undefined
      this.#endTimers.get(agent)?.()
      this.#endTimers.delete(agent)
      await this.#keep(agent)
    }
    this.publish(agent)
    // A check under way began with the old account: let it end, then look again.
    if (this.#checks.get(agent)!.busy) await this.check(agent, false).catch(() => undefined)
    if (this.#stopped) return
    await this.check(agent, false)
    this.#readSoon(agent)
  }

  // ---- checking -----------------------------------------------------------------------------------------------------

  /** `account.check`. Asked for sooner than that, it gives the status as it is. `asked: false`: the server looks by itself. */
  async check(agent: AgentName, asked = true): Promise<AgentOnServer> {
    const a = this.#agents.get(agent)!
    const now = this.o.clock.now()
    if (asked && a.checkedAt !== undefined && now - a.checkedAt < CHECK_AGAIN_AFTER) return this.status(agent)
    return this.#checks.get(agent)!.run(async () => {
      if (agent === "claude_code") await this.#checkClaude(a)
      else await this.#checkCodex(a)
      a.checkedAt = this.o.clock.now()
      this.publish(agent)
      return this.status(agent)
    })
  }

  async #checkClaude(a: AgentState): Promise<void> {
    const c = this.o.claude
    if (!c) {
      a.installed = false
      return
    }
    const v = await c.version()
    if (v.kind === "missing") {
      a.installed = false
      a.version = undefined
      a.auth = undefined
      return
    }
    a.installed = true
    a.probeFailed = v.kind === "failed"
    if (v.kind === "ok") a.version = v.value
    a.usualCaution = await this.#usualCaution()
    const epoch = a.epoch
    const s = await c.authStatus()
    if (s.kind !== "ok" || a.epoch !== epoch) return
    a.auth = s.value
    const now = this.o.clock.now()
    const t = a.trouble?.trouble
    if (!s.value.loggedIn && !s.value.thirdParty) {
      const why = t?.kind === "sign_in" ? t.why : a.wasSignedIn ? "ended" : "never"
      await this.heard("claude_code", { kind: "sign_in", why, ...(t?.kind === "sign_in" && t.planMayBeOver ? { planMayBeOver: true } : {}) }, { at: now, from: a.troubleFrom === "sign_out" ? "sign_out" : "status" })
    } else if (s.value.loggedIn) {
      a.wasSignedIn = true
      if (t?.kind !== "sign_in" || a.troubleFrom === "error") return
      // Signed in to at the computer: the stored sign-in is back. A refusal seen in a reply isn't over by this (AS-33).
      const was = a.trouble!
      await this.ended("claude_code")
      this.o.signedInAgain?.({ occurrence: was.occurrence, since: was.since })
    }
  }

  async #checkCodex(a: AgentState): Promise<void> {
    const cx = this.o.codex
    if (!cx) {
      a.installed = false
      return
    }
    const r = await cx.ready()
    if (!r.ready) {
      a.installed = !r.notThere
      a.probeFailed = true
      a.codexSays = guard(r.says)
      return
    }
    a.installed = true
    a.probeFailed = false
    a.codexSays = undefined
    a.version = r.version
    const epoch = a.epoch
    try {
      const raw = await cx.link.request("account/read", {}, { timeoutMs: ANSWER_WAIT })
      if (a.epoch !== epoch) return
      if (!this.o.codexServesInUse()) {
        // Its server still runs with another account's folder: nothing it says is the one's in use.
        a.codexAccount = undefined
        a.allowance = { state: "nothing_yet" }
        this.o.report({ kind: "codex_account", why: "another_account" })
        return
      }
      const acc = readCodexAccount(raw)
      if (acc) a.codexAccount = acc
    } catch {
      this.o.report({ kind: "codex_account", why: "account_read_failed" })
    }
    await this.#readCodexLimits(a)
  }

  async #readCodexLimits(a: AgentState): Promise<void> {
    const cx = this.o.codex
    if (!cx || !a.codexAccount) return
    const now = this.o.clock.now()
    if (a.codexAccount.kind !== "chatgpt") {
      a.allowance = codexAllowance(a.codexAccount, undefined, now, "fresh")
      if (a.codexAccount.kind === "none") await this.heard("codex", { kind: "sign_in", why: a.wasSignedIn ? "ended" : "never" }, { at: now, from: "status" })
      return
    }
    a.wasSignedIn = true
    if (a.trouble?.trouble.kind === "sign_in" && a.troubleFrom === "status") await this.ended("codex")
    try {
      const epoch = a.epoch
      const limits = readCodexLimits(await cx.link.request("account/rateLimits/read", {}, { timeoutMs: ANSWER_WAIT }), now)
      if (!limits || a.epoch !== epoch) return
      a.allowance = codexAllowance(a.codexAccount, limits, now, "fresh")
      a.allowanceFailures = 0
      if (limits.reached) {
        await this.heard("codex", { kind: "wait", window: limits.reached.which === "short" ? "short" : "week", endsAt: limits.reached.resetsAt }, { at: now })
      } else if (a.trouble?.trouble.kind === "wait") await this.ended("codex")
    } catch {
      a.allowanceFailures++
      this.o.report({ kind: "codex_account", why: "limits_read_failed" })
    }
  }

  // ---- the allowance ------------------------------------------------------------------------------------------------

  /** `allowance.refresh`: read now, without using any; several asking share one reading. Undefined: the agent didn't answer. */
  async refreshAllowance(agent: AgentName): Promise<Allowance | undefined> {
    const read = await this.#reads.get(agent)!.run(async () => {
      const got = await this.#readAllowance(agent)
      this.#due[agent].tried(this.o.clock.now(), got?.state === "read" || got?.state === "not_measurable")
      return got
    })
    this.#planReading(agent)
    return read
  }

  async #readAllowance(agent: AgentName): Promise<Allowance | undefined> {
    const a = this.#agents.get(agent)!
    if (agent === "codex") {
      if (!a.codexAccount) await this.#checkCodex(a)
      else await this.#readCodexLimits(a)
      this.publish(agent)
      return a.allowanceFailures > 0 ? undefined : this.#allowanceNow(a)
    }
    if (!a.auth) await this.check("claude_code", false)
    const nm = this.#notMeasurable(a)
    if (nm) {
      a.allowance = nm
      this.publish(agent)
      return nm
    }
    const look = () =>
      this.o.lookups.look("/usage", (rows) => readUsage(rows, this.o.clock.now(), this.o.zone))
    let epoch = a.epoch
    let r = await look()
    if (a.epoch !== epoch && !this.#stopped) {
      // Another account was chosen meanwhile: those were the old one's numbers.
      epoch = a.epoch
      r = await look()
      if (a.epoch !== epoch) return this.#allowanceNow(a)
    }
    if (r.kind === "read") {
      this.#tookUsage(a, r.value)
      a.allowanceFailures = 0
    } else {
      a.allowanceFailures++
      this.o.report({ kind: "lookup_failed", what: "usage", why: r.why })
    }
    this.publish(agent)
    return r.kind === "read" ? this.#allowanceNow(a) : undefined
  }

  #notMeasurable(a: AgentState): Allowance | undefined {
    if (a.trouble?.trouble.kind === "held") return { state: "not_measurable", why: "held" }
    if (a.auth && !a.auth.loggedIn) return { state: "not_measurable", why: "signed_out" }
    if (a.trouble?.trouble.kind === "sign_in") return { state: "not_measurable", why: "signed_out" }
    // Billed by use, or an account without a plan: there are no windows.
    if (a.auth?.via === "api_billing" || (a.auth?.loggedIn && a.auth.via === "plan" && a.auth.plan === undefined)) return { state: "not_measurable", why: "no_plan" }
    return undefined
  }

  #tookUsage(a: AgentState, u: UsageRead): void {
    const now = this.o.clock.now()
    const before = a.allowance.state === "read" ? a.allowance : undefined
    const windows: AllowanceWindow[] = []
    for (const row of u.rows) {
      if (row.which === "model" || row.resetsAt === undefined) continue
      const which = row.which === "session" ? "short" : "week"
      const used = held(row.usedPercent, before?.windows.find((w) => w.which === which && now < w.resetsAt)?.usedPercent)
      const t = a.trouble?.trouble
      const atLimit = used >= 100 || (t?.kind === "wait" && t.window === which)
      windows.push({ which, lengthMinutes: WINDOW_MINUTES[row.which], usedPercent: used, resetsAt: row.resetsAt, atLimit })
    }
    const weeks: ModelAllowance[] = []
    const known = before && "models" in before.perModel ? before.perModel.models ?? [] : []
    for (const row of u.rows) {
      if (row.which !== "model" || !row.model || row.resetsAt === undefined) continue
      const model = modelRefOf(row.model)
      const usedPercent = held(row.usedPercent, known.find((w) => w.model.id === model.id && now < w.resetsAt)?.usedPercent)
      weeks.push({ model, usedPercent, resetsAt: row.resetsAt, atLimit: usedPercent >= 100 })
    }
    a.allowance = {
      state: "read",
      windows,
      readAt: now,
      trust: u.partial ? "old" : "fresh",
      perModel: u.perModel === "unavailable" ? { state: "missing" } : { state: "read", models: weeks, readAt: now },
    }
    if (u.perModel === "read") {
      // Models whose own week is used up; others are back.
      a.modelsOut = weeks.filter((w) => w.atLimit).map((w) => ({ model: w.model, endsAt: w.resetsAt, until: w.resetsAt }))
    }
  }

  #allowanceNow(a: AgentState): Allowance {
    if (a.agent === "codex" && (!this.o.withCodex() || !this.o.codex || a.installed === false)) return { state: "not_measurable", why: "turned_off" }
    if (a.agent === "claude_code") {
      const nm = this.#notMeasurable(a)
      if (nm) return nm
    }
    const al = a.allowance
    if (al.state !== "read") return al
    // Failed readings since: what is shown is old (never as fresh).
    if (a.allowanceFailures > 0 && al.trust === "fresh") return { ...al, trust: "old" }
    return al
  }

  // ---- publishing ---------------------------------------------------------------------------------------------------

  /** Whether the agent is spoken of at all: Claude Code always, Codex once it is there. */
  listed(agent: AgentName): boolean {
    if (agent === "claude_code") return true
    const a = this.#agents.get(agent)!
    return !!this.o.codex && a.installed === true
  }

  #behind(agent: AgentName): number {
    return this.o.sessions.list().filter((k) => k.summary.agent === agent && k.summary.agentBehind).length
  }

  /** Jobs that run an older version than the one installed make a card of their own (PROTOCOL `agent_changed`): told when their number changes. */
  sessionsChanged(): void {
    for (const agent of ["claude_code", "codex"] as const) {
      const a = this.#agents.get(agent)
      if (a?.published && a.jobsBehind !== this.#behind(agent)) this.publish(agent)
      else this.#planReading(agent)
    }
  }

  publish(agent: AgentName): void {
    if (this.#stopped) return
    const a = this.#agents.get(agent)!
    a.jobsBehind = this.#behind(agent)
    if (!this.listed(agent) && !a.published) return
    a.published = true
    this.o.picture.setAgent(this.status(agent))
    a.toldVersion = a.version
    for (const l of this.#listeners) l(agent)
    this.#planReading(agent)
  }

  // ---- inside -------------------------------------------------------------------------------------------------------

  /** The first thing that stands in the way, with the command that removes it where there is one. */
  #readiness(a: AgentState): AgentOnServer["readiness"] {
    const word = WORD[a.agent]
    const computer = this.o.computer()
    if (a.agent === "codex" && !this.o.withCodex()) return { ready: false, why: "turned_off", says: codexTurnedOff(computer) }
    if (!(a.agent === "codex" ? this.o.codex : this.o.claude) || a.installed === false) return { ready: false, why: "not_installed", says: notInstalled(word, computer) }
    if (a.agent === "codex") {
      if (a.codexSays && /too old/.test(a.codexSays)) return { ready: false, why: "too_old", says: a.codexSays, command: "codex update" }
      if (a.probeFailed) return { ready: false, why: "unreachable", says: a.codexSays ?? didntAnswer(word) }
      if (a.codexAccount?.kind === "none") return { ready: false, why: "signed_out", says: notSignedIn(word), command: "codex login" }
      return { ready: true }
    }
    if (a.installed === undefined) return { ready: false, why: "unreachable", says: NOT_KNOWN_YET }
    if (a.version && compareVersions(a.version, OLDEST_CLAUDE) < 0) return { ready: false, why: "too_old", says: olderThanDriven(word, a.version), command: "claude update" }
    if (a.probeFailed && !a.version) return { ready: false, why: "unreachable", says: didntAnswer(word) }
    if (this.o.providersAvailable()) return { ready: true }
    if ((a.auth && !a.auth.loggedIn && !a.auth.thirdParty) || a.trouble?.trouble.kind === "sign_in") return { ready: false, why: "signed_out", says: notSignedIn(word), command: "claude auth login" }
    if (a.trouble?.trouble.kind === "held") return { ready: false, why: "held", says: a.trouble.says ?? didntAnswer(word) }
    return { ready: true }
  }

  #account(a: AgentState): AgentOnServer["account"] {
    const t = a.trouble
    if (t) {
      const out: AgentOnServer["account"] = { state: "stopped", trouble: t.trouble, since: t.since, occurrence: t.occurrence }
      if (t.says) out.says = t.says
      return out
    }
    if (a.agent === "codex") {
      if (a.codexAccount?.kind === "chatgpt") return { state: "fine", via: "plan", ...(a.codexAccount.plan ? { plan: a.codexAccount.plan } : {}) }
      if (a.codexAccount?.kind === "api_key") return { state: "fine", via: "api_billing" }
      return { state: "unknown" }
    }
    if (!a.auth || !a.auth.loggedIn || !a.auth.via) return { state: "unknown" }
    const fine: AgentOnServer["account"] = { state: "fine", via: a.auth.via }
    if (a.auth.plan) fine.plan = a.auth.plan
    if (a.paidExtra) fine.paidExtra = a.paidExtra.until !== undefined && a.paidExtra.until > this.o.clock.now() ? { until: a.paidExtra.until } : {}
    return fine
  }

  async #keep(agent: AgentName): Promise<void> {
    const a = this.#agents.get(agent)!
    try {
      await this.o.accounts.setTrouble(agent, a.trouble ? structuredClone(a.trouble) : undefined)
    } catch {
      this.o.report({ kind: "store_failed", what: "accounts" })
    }
  }

  async #usualCaution(): Promise<AgentOnServer["usualCaution"]> {
    try {
      const s = JSON.parse((await readAgentText("claude_code", this.o.claudeFolder(), "settings.json")) ?? "") as { permissions?: { defaultMode?: unknown } }
      const m = s?.permissions?.defaultMode
      const map: Record<string, AgentOnServer["usualCaution"]> = { default: "ask", manual: "ask", plan: "plan_first", acceptEdits: "accept_edits", auto: "own_judgement", dontAsk: "refuse_unasked" }
      // Never `skip_asking` (sent as `ask`), nor anything unknown.
      return typeof m === "string" ? (map[m] ?? "ask") : "ask"
    } catch {
      return "ask"
    }
  }

  // ---- the clock ----------------------------------------------------------------------------------------------------

  /** Checks both agents now, then keeps them looked at, and the allowance read when its figure has gone stale. */
  async start(o: { connections: () => number }): Promise<void> {
    this.#connections = o.connections
    this.#started = true
    for (const agent of ["claude_code", "codex"] as const) {
      const k = this.#agents.get(agent)!.trouble
      if (k) this.#armEnd(agent, k)
    }
    await Promise.all([this.check("claude_code", false), this.o.codex ? this.check("codex", false) : Promise.resolve()])
    this.publish("claude_code")
    if (this.o.codex) this.publish("codex")
    for (const agent of ["claude_code", "codex"] as const) {
      this.#scheduleCheck(agent)
      this.#planReading(agent)
    }
  }

  #connections: () => number = () => 0
  #started = false

  #checkTimer = new Map<AgentName, () => void>()

  #scheduleCheck(agent: AgentName): void {
    this.#checkTimer.get(agent)?.()
    if (this.#stopped) return
    const ms = nextLook(mendableSince(this.#agents.get(agent)!.trouble), this.o.clock.now())
    this.#checkTimer.set(agent, this.o.timer.after(ms, () => {
      this.#checkTimer.delete(agent)
      void this.check(agent, false).catch(() => undefined).finally(() => this.#scheduleCheck(agent))
    }))
  }

  /** Somebody may have begun to mend it, or needn't any more: the next look comes sooner, or later. */
  #mindTrouble(agent: AgentName, was: KeptTrouble | undefined, is: KeptTrouble | undefined): void {
    if (this.#started && mendableSince(was) !== mendableSince(is)) this.#scheduleCheck(agent)
  }

  /** How long until the allowance is read again by itself; undefined: nothing makes the figure stale. */
  readingDueIn(agent: AgentName): number | undefined {
    const a = this.#agents.get(agent)!
    const al = a.allowance
    return this.#due[agent].in({
      now: this.o.clock.now(),
      working: this.o.sessions.list().filter((k) => k.summary.agent === agent && k.summary.provider.id === "subscription" && (k.summary.state as { kind: string }).kind === "under_way").length,
      looked: this.#connections() > 0,
      ...(al.state === "read" ? { figure: { readAt: al.readAt, ends: al.windows.map((w) => w.resetsAt) } } : {}),
      dependsOn: JSON.stringify([a.epoch, a.version, agent === "codex" ? a.codexAccount?.kind : [a.auth?.loggedIn, a.auth?.via, a.auth?.plan, a.trouble?.trouble.kind === "sign_in"]]),
    })
  }

  readonly #due: Record<AgentName, ReadingDue> = { claude_code: new ReadingDue(), codex: new ReadingDue() }
  readonly #readingPlanned = new Map<AgentName, () => void>()
  /** Being read by the plan: what changes meanwhile is looked at when it is over. */
  readonly #readingNow = new Set<AgentName>()
  /** A limit was met: the figure is wanted whatever else is known, not before this. */
  readonly #wantedFrom = new Map<AgentName, number>()

  #planReading(agent: AgentName): void {
    if (!this.#started || this.#stopped || this.#readingNow.has(agent)) return
    this.#readingPlanned.get(agent)?.()
    this.#readingPlanned.delete(agent)
    if (!this.listed(agent)) return
    const measurable = agent === "codex" || !this.#notMeasurable(this.#agents.get(agent)!)
    const wanted = this.#wantedFrom.get(agent)
    const due = !measurable || this.#signInRunning ? undefined : wanted !== undefined ? Math.max(0, wanted - this.o.clock.now()) : this.readingDueIn(agent)
    const again = due === undefined || due > FIGURE_THOUGHT_OVER
    this.#readingPlanned.set(agent, this.o.timer.after(again ? FIGURE_THOUGHT_OVER : due, () => {
      this.#readingPlanned.delete(agent)
      if (this.#stopped) return
      if (again) return this.#planReading(agent)
      this.#readingNow.add(agent)
      this.#wantedFrom.delete(agent)
      void this.refreshAllowance(agent).catch(() => undefined).finally(() => {
        this.#readingNow.delete(agent)
        this.#planReading(agent)
      })
    }))
  }

  /** A limit was met, or another account is in use: a reading a few seconds from now. */
  #readSoon(agent: AgentName): void {
    this.#wantedFrom.set(agent, this.o.clock.now() + FIGURE_COUNTS_AFTER)
    this.#planReading(agent)
  }

  stop(): void {
    this.#stopped = true
    for (const timers of [this.#readingPlanned, this.#checkTimer, this.#endTimers]) {
      for (const cancel of timers.values()) cancel()
      timers.clear()
    }
  }
}
