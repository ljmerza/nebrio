/**
 * Providers (PROTOCOL §6.8 `provider.*`, §6.10; STORAGE `providers.json`, `session-providers.json`).
 *
 * Keys are kept only in `providers.json` (0600, through the real store) and leave the server only in a request to their own address, or in the
 * environment of a session that uses them (AS-1, AS-2). The subscription is listed first and can't be edited or removed.
 */
import type { Credit, KeyCheck, ModelChoice, Provider, ProviderPicks, ProviderHindrance, RequestOf } from "../../../codec/src/index.ts"
import type { JsonStore, ProviderEntry } from "../../../storage/src/index.ts"
import {
  CREDIT_ANEW, MODELS_ANEW, MONEY_AWAITED, NAME_LONGEST, PAUSE_NOT_TOLD, SERVICE_WITHOUT_END, nextLook,
} from "../limits.ts"
import type { Clock, Picture, Report, Sessions, Storage, Timer } from "../ports.ts"
import { sameName } from "../agent-accounts/folders.ts"
import { ADDRESS_UNREAD, ANOTHER_HOST, ANTHROPIC_ADDRESS, CHANGED_SINCE, CREDIT_UNREAD, KEY_MISSING, KEY_NEEDED, NAME_LENGTH, NOT_STORED, NO_CREDIT_KNOWN, PLAIN_ADDRESS, PROVIDER_GONE, forNewStays, nameTaken } from "../says.ts"
import { newId } from "../util.ts"
import { judgeAddress, judgeKey, plainNameStaysPrivate, sameHost } from "./address.ts"
import { ANTHROPIC_HOST, catalogue, type Checked, type KeyKind, MICRO, MODEL_ID, MODEL_LABEL, namesOf, tryKey } from "./check.ts"
import type { HttpPort } from "./http.ts"

type TroubleKind = ProviderHindrance["kind"]
const SUBSCRIPTION: Provider = { hasKey: false, models: {}, name: "Claude subscription", kind: "subscription", sessionsUsing: 0, id: "subscription", revision: "pr-0" }
/** Where OpenRouter's documentation says Claude Code is to send what it asks. */
const OPENROUTER = "https://openrouter.ai/api"

const PLACES = ["main", "large", "middle", "small"] as const satisfies readonly (keyof ProviderPicks)[]

/**
 * How a session's provider is known: `told` by whoever started or moved it, `seen` in the environment of its process, or `kept` from before (this
 * server's last run, or the session it goes on from).
 */
export interface SessionUse {
  providerId: string
  how: "kept" | "seen" | "told"
  /** Since when it is that one, as far as is known. */
  at: number
}
interface WhoUsesIt {
  sessionId: string
  providerId: string
  at: number
}

/** An isolated session whose provider nobody has said. Not a provider: in no list, with no key, and nothing is asked of it. */
export const NOT_KNOWN = { id: "not_known", name: "Not known" } as const

export type Refused = { refused: true; cause: "busy" | "forbidden" | "gone" | "invalid" | "machine_cannot" | "server_broke" | "stale"; says: string; field?: string }

export interface ProvidersOptions {
  clock: Clock
  timer: Timer
  report: Report
  picture: Picture
  store: Storage["providers"]
  /** Which provider each session uses, on disk. */
  kept: JsonStore<{ format: 1; sessions: { sessionId: string; providerId: string; at: number }[] }>
  http: HttpPort
  sessions: Sessions
  /** Resolves a name (tests hand in their own). */
  lookup?: (host: string) => Promise<string[]>
  /** How long a provider has to answer, for tests. */
  keyWait?: number
  /** Sessions waiting on a provider's trouble (from the stops). */
  waiting?: (providerId: string) => number
  /** The names of the subscriptions, which stand in the same list (PROTOCOL §11.21). */
  otherNames?: () => readonly string[]
  /** New sessions start on it. */
  isForNew?: (providerId: string) => boolean
  /** The list of what Claude Code runs on may be another now. */
  listChanged?: () => void
  /** One for Anthropic's API was saved or got another name: the folder its sessions run in is made ready. */
  saved?: (e: ProviderEntry) => Promise<void>
  removed?: (providerId: string) => Promise<void>
}

/** The trouble a try shows. A service that couldn't be asked shows none: the key isn't known to be wrong. */
function troubleOf(c: KeyCheck): { kind: TroubleKind; says?: string; until?: number } | undefined {
  const r = c as Extract<KeyCheck, { result: string }>
  if (r.result === "key_refused" || r.result === "address_wrong" || r.result === "empty" || r.result === "cap_reached") return { kind: r.result, ...("says" in r && r.says !== undefined ? { says: r.says } : {}) }
  return undefined
}

/** For the log: fixed words. */
const resultOf = (c: KeyCheck): string => (c.result === "not_tried" ? c.why : c.result)

/** What asking again can show to be over; the rest the person mends. */
const PASSES = (kind: TroubleKind): boolean => kind === "other" || kind === "paused" || kind === "silent"
const NEEDS_MONEY = (kind: TroubleKind): boolean => kind === "cap_reached" || kind === "empty"
/**
 * The account was empty, and the key works without a word of what it may still spend: OpenRouter tells that of a key with a cap alone. So nothing says that
 * money was added; an answer to a session does (`replied`).
 */
const leavesOpen = (check: KeyCheck, t: ProviderHindrance): boolean => t.kind === "empty" && check.result === "works" && check.credit !== undefined && check.credit.keyRemaining === undefined

export class Providers {
  readonly o: ProvidersOptions
  readonly #credit = new Map<string, Credit>()
  readonly #catalogues = new Map<string, { at: number; models: ModelChoice[] }>()
  readonly #untried = new Set<string>()
  readonly #listeners = new Set<(providerId: string) => void>()
  readonly #timers = new Map<string, () => void>()
  /** The provider each session is on (moves and starts made here, and what processes say). */
  readonly #sessionProvider = new Map<string, SessionUse>()
  readonly #sessionTold = new Set<(sessionId: string) => void>()
  #stopped = false

  constructor(o: ProvidersOptions) {
    this.o = o
    for (const r of o.kept.get().sessions) this.#sessionProvider.set(r.sessionId, { providerId: r.providerId, how: "kept", at: r.at })
    if (o.store.lost) o.report({ kind: "provider_lost" })
  }

  // ---- reading ------------------------------------------------------------------------------------------------------

  /** The list as the app sees it: the subscription first, then the providers not removed. Never a key. */
  list(): Provider[] {
    const using = new Map<string, number>()
    for (const k of this.o.sessions.list()) using.set(k.summary.provider.id, (using.get(k.summary.provider.id) ?? 0) + 1)
    const out: Provider[] = [{ ...SUBSCRIPTION, sessionsUsing: using.get("subscription") ?? 0 }]
    if (this.o.store.lost) return out
    for (const e of this.o.store.active()) out.push(this.#shown(e, using.get(e.id) ?? 0))
    return out
  }

  #shown(e: ProviderEntry, using: number): Provider {
    const credit = this.#credit.get(e.id)
    return {
      // Anthropic's own is said nowhere: it can't be another.
      ...(e.kind === "anthropic_key" ? {} : { address: e.address }), hasKey: e.key !== undefined && e.key !== "", models: { ...e.models },
      name: e.name, kind: e.kind, ...(e.serviceId !== undefined ? { serviceId: e.serviceId } : {}),
      ...(credit ? { credit } : {}), sessionsUsing: using,
      ...(e.trouble ? { trouble: { ...(e.trouble as ProviderHindrance), sessionsWaiting: this.o.waiting?.(e.id) ?? 0 } } : {}),
      id: e.id, revision: e.revision,
    }
  }

  get(id: string): ProviderEntry | undefined {
    if (this.o.store.lost) return undefined
    return this.o.store.get(id)
  }

  /** Whether a provider (other than the subscription) could run Claude Code now. */
  anyUsable(): boolean {
    return !this.o.store.lost && this.o.store.active().some((e) => !e.trouble || e.trouble.kind === "paused")
  }

  /** Those not removed. With their keys: never to be sent. */
  kept(): readonly ProviderEntry[] {
    return this.o.store.lost ? [] : this.o.store.active()
  }
  /** Nobody answered when it was saved, and nothing was heard of it since. */
  untried(id: string): boolean {
    return this.#untried.has(id)
  }

  publish(): void {
    this.o.listChanged?.()
    if (this.#stopped) return
    this.o.picture.setProviders(this.list())
  }

  onChange(told: (providerId: string) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }

  #changed(id: string): void {
    this.publish()
    for (const l of this.#listeners) l(id)
  }

  /** The provider a session runs on, as known here. */
  paidThrough(sessionId: string): string | undefined {
    return this.#sessionProvider.get(sessionId)?.providerId
  }

  sessionUse(sessionId: string): Readonly<SessionUse> | undefined {
    return this.#sessionProvider.get(sessionId)
  }

  /** Every session whose provider is known. */
  sessionIds(): string[] {
    return [...this.#sessionProvider.keys()]
  }

  /**
   * Which provider a session uses, said by whoever starts or moves it. For an isolated one nobody else can say: call it before its
   * container starts. Known at once; resolved once it is on disk, or once the owner's log says it couldn't be. Never rejects.
   */
  setSessionProvider(sessionId: string, providerId: string, how: SessionUse["how"] = "told"): Promise<void> {
    const before = this.#rowOf(sessionId)?.providerId
    const was = this.#sessionProvider.get(sessionId)
    this.#sessionProvider.set(sessionId, { providerId, how, at: was?.providerId === providerId ? was.at : this.o.clock.now() })
    const kept = this.#rowOf(sessionId)?.providerId === before ? Promise.resolve() : this.#keepSessions()
    if (how === "told") for (const l of this.#sessionTold) l(sessionId)
    return kept
  }

  forgetSession(sessionId: string): void {
    const row = this.#rowOf(sessionId)
    this.#sessionProvider.delete(sessionId)
    if (row) void this.#keepSessions()
  }

  /** Told when somebody said which provider a session uses. */
  onSessionTold(told: (sessionId: string) => void): () => void {
    this.#sessionTold.add(told)
    return () => this.#sessionTold.delete(told)
  }

  /** What is kept of it. A process seen without a provider is the usual case and is seen again: not worth a row. */
  #rowOf(sessionId: string): WhoUsesIt | undefined {
    const u = this.#sessionProvider.get(sessionId)
    return u && !(u.how === "seen" && u.providerId === "subscription") ? { sessionId, providerId: u.providerId, at: u.at } : undefined
  }

  async #keepSessions(): Promise<void> {
    try {
      // All of them, as they are when it is written: what a write before couldn't keep goes with this one.
      await this.o.kept.update((d) => void (d.sessions = this.sessionIds().flatMap((id) => this.#rowOf(id) ?? [])))
    } catch {
      this.o.report({ kind: "store_failed", what: "session_provider" })
    }
  }

  /** The provider whose address a process was started with (`ANTHROPIC_BASE_URL`), or the subscription. Of two at one address, `known`. */
  providerForAddress(base: string | undefined, known?: string): string | undefined {
    if (!base) return "subscription"
    const v = judgeAddress(base)
    const addr = v.ok ? v.address : base
    // A key for Anthropic has the address the subscription has: its sessions are known by their folder.
    const there = this.o.store.all().filter((e) => e.kind !== "anthropic_key").filter((e) => e.address === addr || (sameHost(e.address, addr) && new URL(e.address).pathname === new URL(addr).pathname))
    return (there.find((e) => e.id === known) ?? there[0])?.id ?? (v.ok && v.address === ANTHROPIC_HOST ? "subscription" : undefined)
  }

  // ---- what sessions cost (what they are given: `given.ts`) ----------------------------------------------------------

  /** It charges money: OpenRouter always; another service when it takes a key. */
  charges(providerId: string): boolean {
    if (providerId === "subscription") return false
    const e = this.get(providerId)
    return !!e && (e.kind === "openrouter" || (e.key !== undefined && e.key !== ""))
  }

  /** A model known to cost nothing there (OpenRouter's `:free` ones, or a catalogue's zero price). */
  freeModel(providerId: string, model: string | undefined): boolean {
    if (!model) return false
    if (/:free$/.test(model)) return true
    const c = this.#catalogues.get(providerId)
    return !!c?.models.find((m) => m.model.id === model)?.free
  }

  /** What a model costs there, in dollars for a million tokens. Null: nothing, or the provider doesn't say. */
  price(providerId: string, model: string): { in: number; out: number } | null {
    const p = this.freeModel(providerId, model) ? undefined : this.#catalogues.get(providerId)?.models.find((m) => m.model.id === model)?.price
    return p ? { in: p.in.microUsd / MICRO, out: p.out.microUsd / MICRO } : null
  }

  // ---- provider.check -----------------------------------------------------------------------------------------------

  async check(req: RequestOf<"provider.check">): Promise<{ ok: KeyCheck } | Refused> {
    const entry = req.providerId !== undefined ? this.get(req.providerId) : undefined
    if (req.providerId !== undefined && (!entry || entry.removedAt !== undefined)) return { refused: true, cause: "gone", says: PROVIDER_GONE }
    const kind = req.kind as KeyKind
    const where = await this.#address(kind, req.address ?? (entry?.kind === "anthropic_key" ? undefined : entry?.address))
    if ("refused" in where) return where
    const key = this.#key(kind, req.key, entry, where.address)
    if ("refused" in key) return key
    const r = await tryKey(this.o.http, kind, where.address, key.key, this.o.clock.now(), this.o.keyWait)
    this.o.report({ kind: "provider_check", result: resultOf(r.check) })
    if (entry && req.key.kind === "keep" && kind === entry.kind && where.address === entry.address) await this.#found(entry.id, r.check)
    // OpenRouter has its list on another page, which it shows to anybody.
    const offers = kind === "openrouter" && r.check.result === "works" ? await catalogue(this.o.http, kind, where.address, undefined) : undefined
    return { ok: offers && offers.length > 0 && r.check.result === "works" ? { ...r.check, models: namesOf(offers) } : r.check }
  }

  /** The kept key was tried where it is kept for: what came of it is how the entry stands. */
  async #found(id: string, check: KeyCheck): Promise<void> {
    if (check.result === "not_tried") return
    const was = this.#untried.delete(id)
    const t = troubleOf(check)
    if (t) await this.troubleHeard(id, t.kind as TroubleKind, { says: t.says })
    else if (this.trouble(id) && !leavesOpen(check, this.trouble(id)!)) await this.troubleEnded(id)
    else if (was) this.#changed(id)
  }

  async #address(kind: KeyKind, given: string | undefined): Promise<{ address: string } | Refused> {
    if (kind === "anthropic_key") return given === undefined ? { address: ANTHROPIC_HOST } : { refused: true, cause: "invalid", says: ANTHROPIC_ADDRESS, field: "address" }
    const raw = given ?? (kind === "openrouter" ? OPENROUTER : undefined)
    if (!raw) return { refused: true, cause: "invalid", says: ADDRESS_UNREAD, field: "address" }
    const v = judgeAddress(raw)
    if (!v.ok) return { refused: true, cause: v.cause, says: v.says, field: "address" }
    if (v.plain && !(await plainNameStaysPrivate(v.url, this.o.lookup))) return { refused: true, cause: "forbidden", says: PLAIN_ADDRESS, field: "address" }
    return { address: v.address }
  }

  /** Whether a stored plain address still leads to a private network: what a name stands for can change after it was saved (AS-3). */
  async #leadsHome(e: ProviderEntry): Promise<boolean> {
    const v = judgeAddress(e.address)
    return v.ok && (!v.plain || (await plainNameStaysPrivate(v.url, this.o.lookup)))
  }

  /** Tries the stored key at the stored address. One that leads elsewhere now gets nothing. */
  async #tryKept(e: ProviderEntry): Promise<Checked> {
    if (!(await this.#leadsHome(e))) return { check: { result: "not_tried", why: "no_answer" } }
    return tryKey(this.o.http, e.kind, e.address, e.key, this.o.clock.now(), this.o.keyWait)
  }

  /** The key to use: typed now, kept (only for the same host), or none. */
  #key(kind: KeyKind, k: RequestOf<"provider.check">["key"], entry: ProviderEntry | undefined, address: string): { key: string | undefined } | Refused {
    if (k.kind === "set") {
      const v = judgeKey(k.key)
      return v.ok ? { key: v.key } : { refused: true, cause: "invalid", says: v.says, field: "key" }
    }
    if (k.kind === "none") return kind === "anthropic_key" ? { refused: true, cause: "invalid", says: KEY_NEEDED, field: "key" } : { key: undefined }
    if (k.kind === "keep") {
      if (!entry || entry.key === undefined) return { refused: true, cause: "invalid", says: KEY_MISSING, field: "key" }
      if (!sameHost(entry.address, address)) return { refused: true, cause: "invalid", says: ANOTHER_HOST, field: "key" }
      return { key: entry.key }
    }
    return { refused: true, cause: "invalid", says: KEY_MISSING, field: "key" }
  }

  // ---- provider.save ------------------------------------------------------------------------------------------------

  async save(req: RequestOf<"provider.save">): Promise<{ ok: { provider: Provider; check: KeyCheck } } | Refused> {
    const name = req.name.trim()
    if (!name || name.length > NAME_LONGEST) return { refused: true, cause: "invalid", says: NAME_LENGTH, field: "name" }
    let entry: ProviderEntry | undefined
    if (req.providerId !== undefined) {
      entry = this.get(req.providerId)
      if (!entry || entry.removedAt !== undefined) return { refused: true, cause: "gone", says: PROVIDER_GONE }
      if (req.basedOn !== entry.revision) return { refused: true, cause: "stale", says: CHANGED_SINCE }
    }
    // Before the key goes anywhere and before anything is written.
    const twin = [SUBSCRIPTION.name, ...(this.o.otherNames?.() ?? []), ...this.o.store.active().filter((e) => e.id !== entry?.id).map((e) => e.name)].find((n) => sameName(n) === sameName(name))
    if (twin !== undefined) return { refused: true, cause: "invalid", says: nameTaken(twin), field: "name" }
    const kind = req.kind as KeyKind
    const where = await this.#address(kind, req.address ?? (entry?.kind === "anthropic_key" ? undefined : kind === "anthropic_key" ? undefined : entry?.address))
    if ("refused" in where) return where
    const key = this.#key(kind, req.key, entry, where.address)
    if ("refused" in key) return key
    const changed = !entry || req.key.kind === "set" || where.address !== entry.address || kind !== entry.kind || (req.key.kind === "none" && entry.key !== undefined)
    const now = this.o.clock.now()
    let check: KeyCheck = { result: "works" }
    let credit: Credit | undefined
    if (changed) {
      const r = await tryKey(this.o.http, kind, where.address, key.key, now, this.o.keyWait)
      check = r.check
      credit = r.credit
      this.o.report({ kind: "provider_check", result: resultOf(check) })
      if (check.result === "key_refused") {
        // The form stays open; nothing is saved.
        const unchanged = entry ? this.#shown(entry, this.#using(entry.id)) : { ...(kind === "anthropic_key" ? {} : { address: where.address }), hasKey: false, models: { ...req.models }, name, kind, sessionsUsing: 0, id: "unsaved", revision: SUBSCRIPTION.revision }
        return { ok: { provider: unchanged, check } }
      }
    }
    const id = entry?.id ?? newId("pv")
    const next: ProviderEntry = {
      address: where.address,
      ...(key.key !== undefined ? { key: key.key } : {}),
      models: this.#models(req.models),
      name,
      kind,
      ...(req.serviceId !== undefined ? { serviceId: req.serviceId } : {}),
      id,
      revision: newId("pr"),
    }
    const found = changed ? troubleOf(check) : undefined
    const keepTrouble = !changed && entry?.trouble ? (entry.trouble as ProviderHindrance) : undefined
    if (found) next.trouble = { ...found, since: now, sessionsWaiting: 0, occurrence: newId("oc") }
    else if (keepTrouble) next.trouble = keepTrouble
    try {
      await this.o.store.save(next)
    } catch {
      this.o.report({ kind: "store_failed", what: "providers" })
      return { refused: true, cause: "server_broke", says: NOT_STORED }
    }
    if (credit) this.#credit.set(id, credit)
    if (changed && check.result === "not_tried") this.#untried.add(id)
    else if (changed) this.#untried.delete(id)
    if (kind === "anthropic_key") await this.o.saved?.(next)
    else if (entry?.kind === "anthropic_key") await this.o.removed?.(id)
    this.#catalogues.delete(id)
    this.#changed(id)
    const stands = next.trouble as ProviderHindrance | undefined
    if (stands && NEEDS_MONEY(stands.kind)) this.#awaitMoney(id, stands)
    // What it offers was for the form, which has it from `provider.check`.
    if (check.result === "works" && check.models) check = { result: "works", ...(check.credit ? { credit: check.credit } : {}) }
    return { ok: { provider: this.#shown(next, this.#using(id)), check } }
  }

  #using(id: string): number {
    return this.o.sessions.list().filter((k) => k.summary.provider.id === id).length
  }

  #models(m: ProviderPicks): ProviderPicks {
    const out: ProviderPicks = {}
    for (const place of PLACES) {
      const named = m[place]?.trim()
      if (named && named.length <= MODEL_ID) out[place] = named
    }
    return out
  }

  // ---- provider.remove ----------------------------------------------------------------------------------------------

  whoUses(providerId: string): string[] {
    return this.o.sessions.list().filter((k) => k.summary.provider.id === providerId).map((k) => k.id)
  }

  async remove(providerId: string): Promise<{ ok: { already: boolean } } | Refused> {
    const e = this.o.store.get(providerId)
    if (!e) return { refused: true, cause: "gone", says: PROVIDER_GONE }
    if (e.removedAt !== undefined) return { ok: { already: true } }
    if (this.o.isForNew?.(providerId)) return { refused: true, cause: "busy", says: forNewStays(e.name) }
    try {
      await this.o.store.remove(providerId, this.o.clock.now())
    } catch {
      this.o.report({ kind: "store_failed", what: "providers" })
      return { refused: true, cause: "server_broke", says: NOT_STORED }
    }
    if (e.kind === "anthropic_key") await this.o.removed?.(providerId)
    this.#credit.delete(providerId)
    this.#catalogues.delete(providerId)
    for (const name of [providerId, `over:${providerId}`]) {
      this.#timers.get(name)?.()
      this.#timers.delete(name)
    }
    this.#changed(providerId)
    return { ok: { already: false } }
  }

  /** Name kept for a removed provider (its sessions say it's gone). */
  nameOf(providerId: string): string | undefined {
    if (providerId === "subscription") return SUBSCRIPTION.name
    return this.o.store.get(providerId)?.name
  }

  // ---- provider.credit ----------------------------------------------------------------------------------------------

  async credit(providerId: string): Promise<{ ok: Credit } | Refused> {
    const e = this.get(providerId)
    if (!e || e.removedAt !== undefined) return { refused: true, cause: "gone", says: PROVIDER_GONE }
    if (e.kind !== "openrouter") return { refused: true, cause: "machine_cannot", says: NO_CREDIT_KNOWN }
    const last = this.#young(e.id)
    if (last) return { ok: last }
    const r = await this.#readCredit(e)
    if (!r) return { refused: true, cause: "machine_cannot", says: CREDIT_UNREAD }
    return { ok: r }
  }

  async #readCredit(e: ProviderEntry): Promise<Credit | undefined> {
    const r = await this.#tryKept(e)
    this.o.report({ kind: "credit_read", result: resultOf(r.check) })
    if (r.credit) this.#credit.set(e.id, r.credit)
    const cur = this.o.store.get(e.id)
    if (!cur || cur.removedAt !== undefined) return r.credit
    const t = cur.trouble as ProviderHindrance | undefined
    const found = troubleOf(r.check)
    if (r.check.result !== "not_tried") this.#untried.delete(e.id)
    // Money was added, or the key put right: the trouble ends; no session starts by that.
    if (r.check.result === "works" && t && !leavesOpen(r.check, t)) await this.troubleEnded(e.id)
    else if (found) await this.troubleHeard(e.id, found.kind, { says: found.says })
    else this.#changed(e.id)
    return r.credit
  }

  // ---- trouble ------------------------------------------------------------------------------------------------------

  /** Trouble heard from a session's error or found by a check. The same kind keeps its occurrence. */
  async troubleHeard(providerId: string, kind: TroubleKind, o: { until?: number | undefined; says?: string | undefined } = {}): Promise<ProviderHindrance | undefined> {
    const e = this.o.store.get(providerId)
    if (!e || e.removedAt !== undefined) return undefined
    const cur = e.trouble as ProviderHindrance | undefined
    const same = cur?.kind === kind
    const next: ProviderHindrance = {
      ...(same ? cur : { kind, since: this.o.clock.now(), sessionsWaiting: 0, occurrence: newId("oc") }),
      ...(o.until !== undefined ? { until: o.until } : {}), ...(o.says ? { says: o.says } : {}),
    }
    try {
      await this.o.store.save({ ...e, trouble: next })
    } catch {
      this.o.report({ kind: "store_failed", what: "providers" })
    }
    this.#changed(providerId)
    // Heard again at every look: only a new trouble (or none planned) sets the next reading, else it would never come.
    if (NEEDS_MONEY(kind) && (!same || !this.#timers.has(providerId))) this.#awaitMoney(providerId, next)
    if (PASSES(kind) && (!same || o.until !== undefined || !this.#timers.has(`over:${providerId}`))) this.#lookForItsEnd(providerId, next)
    return next
  }

  /** A pause ends when the provider said. Without a word, the key is tried now and then, which costs nothing; after half an hour it counts as over. */
  #lookForItsEnd(providerId: string, t: ProviderHindrance): void {
    const name = `over:${providerId}`
    this.#timers.get(name)?.()
    this.#timers.delete(name)
    if (this.#stopped) return
    const now = this.o.clock.now()
    const over = (): void => void this.troubleEnded(providerId, t.occurrence)
    const at = t.until ?? Math.min(now + PAUSE_NOT_TOLD, t.since + SERVICE_WITHOUT_END)
    this.#timers.set(name, this.o.timer.after(Math.max(0, at - now), () => {
      this.#timers.delete(name)
      const e = this.get(providerId)
      if (this.#stopped || !e || (e.trouble as ProviderHindrance | undefined)?.occurrence !== t.occurrence) return
      if (t.until !== undefined || this.o.clock.now() >= t.since + SERVICE_WITHOUT_END) return over()
      void this.#tryKept(e).then((r) => (r.check.result === "works" ? over() : this.#lookForItsEnd(providerId, t)))
    }))
  }

  async troubleEnded(providerId: string, only?: string): Promise<void> {
    const e = this.o.store.get(providerId)
    if (!e?.trouble) return
    if (only !== undefined && (e.trouble as ProviderHindrance).occurrence !== only) return
    try {
      await this.o.store.save({ ...e, trouble: undefined })
    } catch {
      this.o.report({ kind: "store_failed", what: "providers" })
    }
    this.#changed(providerId)
  }

  /** A session on it had an answer: whatever stood in the way before that is over. */
  async replied(providerId: string, at: number): Promise<void> {
    const t = this.trouble(providerId)
    if (t && t.since < at) await this.troubleEnded(providerId, t.occurrence)
  }

  trouble(providerId: string): ProviderHindrance | undefined {
    return this.get(providerId)?.trouble as ProviderHindrance | undefined
  }

  // ---- what is left, when nobody asks -------------------------------------------------------------------------------

  /** Something that costs is about to begin with it: the figure on its card is made a fresh one. Nobody waits for that. */
  aboutToSpend(providerId: string): void {
    const e = this.get(providerId)
    if (this.#stopped || e?.kind !== "openrouter" || e.removedAt !== undefined || this.#young(providerId)) return
    void this.#readCredit(e).catch(() => undefined)
  }

  /** What was read a moment ago. */
  #young(providerId: string): Credit | undefined {
    const c = this.#credit.get(providerId)
    return c && this.o.clock.now() - c.readAt < CREDIT_ANEW ? c : undefined
  }

  /** While its money is gone or its cap reached, it is asked as an account is that money would mend, for `MONEY_AWAITED`; otherwise never by a clock. */
  #awaitMoney(providerId: string, t: ProviderHindrance): void {
    this.#timers.get(providerId)?.()
    this.#timers.delete(providerId)
    if (this.#stopped || this.get(providerId)?.kind !== "openrouter" || this.o.clock.now() - t.since >= MONEY_AWAITED) return
    this.#timers.set(providerId, this.o.timer.after(nextLook(t.since, this.o.clock.now()), () => {
      this.#timers.delete(providerId)
      const e = this.get(providerId)
      if (!e || e.removedAt !== undefined || this.trouble(providerId)?.occurrence !== t.occurrence) return
      void this.#readCredit(e).finally(() => {
        const still = this.trouble(providerId)
        if (still && NEEDS_MONEY(still.kind)) this.#awaitMoney(providerId, still)
      })
    }))
  }

  // ---- models -------------------------------------------------------------------------------------------------------

  async models(providerId: string): Promise<{ models: ModelChoice[]; partial: boolean } | undefined> {
    const e = this.get(providerId)
    if (!e || e.removedAt !== undefined) return undefined
    const now = this.o.clock.now()
    const cached = this.#catalogues.get(providerId)
    let cat = cached && now - cached.at < MODELS_ANEW ? cached.models : undefined
    let partial = false
    if (!cat) {
      cat = (await this.#leadsHome(e)) ? await catalogue(this.o.http, e.kind, e.address, e.key) : undefined
      if (cat) this.#catalogues.set(providerId, { at: now, models: cat })
      else partial = true
    }
    // The person's named models first, then the catalogue by name: among hundreds one looks for a name, and which came out last says nothing of which is meant.
    const own = e.models as ProviderPicks
    const names = new Set(PLACES.flatMap((place) => own[place] ?? []))
    const named = [...names].map((id): ModelChoice => cat?.find((x) => x.model.id === id) ?? {
      model: { id, label: id.slice(0, MODEL_LABEL) }, ...(id === own.main ? { purpose: "Your main model" } : {}), free: this.freeModel(providerId, id), hasNewer: false,
    })
    return { models: [...named, ...(cat ?? []).filter((x) => !names.has(x.model.id)).sort((a, b) => a.model.label.localeCompare(b.model.label, "en"))], partial }
  }

  start(): void {
    for (const e of this.o.store.active()) {
      const t = e.trouble as ProviderHindrance | undefined
      if (t && PASSES(t.kind)) this.#lookForItsEnd(e.id, t)
      if (t && NEEDS_MONEY(t.kind)) this.#awaitMoney(e.id, t)
    }
    this.publish()
  }

  stop(): void {
    this.#stopped = true
    for (const c of this.#timers.values()) c()
    this.#timers.clear()
  }
}
