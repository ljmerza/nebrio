/**
 * Trying a key without cost and without asking a model (PROTOCOL §6.8 `provider.check`, AS-26): OpenRouter's page about a key, `/v1/key`, or the
 * list of models of Anthropic or of a service that speaks as it does, `/v1/models`. One that knows no such list is sent an empty request, which it
 * can only refuse: how it does says whether it took the key.
 */
import type { Credit, KeyCheck, ModelChoice } from "../../../codec/src/index.ts"
import { KEY_WAIT, NO_CREDIT, SECOND } from "../limits.ts"
import { fieldsOf, numberIn, says as guard, textIn } from "../util.ts"
import type { HttpAnswer, HttpPort } from "./http.ts"
import { foundThere } from "../says.ts"
import { keyToSend } from "./no-key.ts"

/** Those that are tried: all but the subscription. */
export type KeyKind = "anthropic_compatible" | "anthropic_key" | "openrouter"
/** Where a key for Anthropic's API goes, and nowhere else: the form has no field for it. */
export const ANTHROPIC_HOST = "https://api.anthropic.com"

/** The contract's lengths for a model's id, its label, and an answer's own sentence. */
export const MODEL_ID = 200
export const MODEL_LABEL = 120
/** Dollars are counted in millionths. */
export const MICRO = 1_000_000
/** What a moment in seconds, and in milliseconds, since 1970 is larger than from 2001 on. */
const SECONDS_BELOW = 1e9
const IN_MILLISECONDS = 1e12

/**
 * As the agent will ask: started with `ANTHROPIC_AUTH_TOKEN` alone (`last-look.ts`), Claude Code gives the key as a bearer and names the version of
 * the interface (its own documentation; the version was seen on its requests). A service that wants the key in another place, or that wouldn't take the word sent where there is no
 * key, is found out here and not by a session. What asks says that it is this server, and not Claude Code.
 */
const asTheAgent = (kind: KeyKind, key: string | undefined): Record<string, string> =>
  ({ ...(kind === "anthropic_key" ? { "x-api-key": keyToSend(key) } : { authorization: `Bearer ${keyToSend(key)}` }), "anthropic-version": "2023-06-01" })
/** How a service says that it knows no such page, or takes no such question there: 404, 405 and 501 (RFC 9110 §15). */
const NO_SUCH_PAGE = [404, 405, 501]

function json(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

const usd = (dollars: number | undefined): { microUsd: number } | undefined => (dollars === undefined ? undefined : { microUsd: Math.max(0, Math.round(dollars * MICRO)) })

/** In how many seconds it may be asked again: `Retry-After` (RFC 9110 §10.2.3: seconds, or a date), else OpenRouter's `X-RateLimit-Reset`. */
function retryAfter(h: HttpAnswer["headers"], now: number): number | undefined {
  const until = (at: number): number => Math.max(0, Math.round((at - now) / SECOND))
  const after = h["retry-after"]?.trim() ?? ""
  if (/^\d+$/.test(after)) return Number(after)
  const date = Date.parse(after)
  if (Number.isFinite(date)) return until(date)
  const reset = h["x-ratelimit-reset"]?.trim() ?? ""
  if (!/^\d+(\.\d+)?$/.test(reset)) return undefined
  // A moment since 1970 in milliseconds or in seconds, or seconds from now.
  const n = Number(reset)
  return n > IN_MILLISECONDS ? until(n) : n > SECONDS_BELOW ? until(n * SECOND) : Math.round(n)
}

/** The service's own sentence, from the places such answers have it. A page of HTML has none. */
function sentenceOf(body: string): { says?: string } {
  const { error, message } = fieldsOf(json(body))
  const says = guard(textIn(error) ?? textIn(fieldsOf(error).message) ?? textIn(message) ?? "")
  return says ? { says } : {}
}

/** Something else is at this address: its own words, or what it is, so that the person can tell. */
const wrong = (a: HttpAnswer): KeyCheck => ({ result: "address_wrong", says: sentenceOf(a.body).says ?? foundThere(a.status, a.headers["content-type"]) })

function byStatus(a: HttpAnswer, now: number): KeyCheck | undefined {
  const says = sentenceOf(a.body)
  if (a.status === 401 || a.status === 403) return { result: "key_refused", ...says }
  if (a.status === 402) return { result: "empty", ...says }
  if (a.status === 429) {
    const s = retryAfter(a.headers, now)
    return { result: "not_tried", why: "paused", ...says, ...(s !== undefined ? { retryAfterSeconds: s } : {}) }
  }
  if (a.status >= 500) return { result: "not_tried", why: "service_fault", ...says }
  // Not there, or somewhere else: a redirect isn't followed.
  if (a.status !== 200) return wrong(a)
  return undefined
}

/**
 * OpenRouter's word on a key, as its reference for the present key gives it: `limit` and `limit_remaining` are the cap set on the key itself, and
 * `effective_budget` is the narrowest of all that hold for it, with whose it is in `scope`: `api_key`, `key_limit`, `workspace` and others. The account's own balance isn't
 * on this page; a request refused for it says so (402). So whatever has come to its end here is a cap somebody set, unless its scope speaks of
 * credits: that is assumed, and wrongly taken it would send the person to their balance and not to their caps.
 */
function readOpenRouterKey(body: unknown, now: number): { check: KeyCheck; credit?: Credit } | undefined {
  const { data } = fieldsOf(body)
  if (typeof data !== "object" || data === null) return undefined
  const key = fieldsOf(data)
  const budget = fieldsOf(key.effective_budget)
  const remaining = numberIn(budget.remaining_usd) ?? numberIn(key.limit_remaining)
  const free = numberIn(key.free_model_daily_requests) ?? numberIn(fieldsOf(key.free_model_daily_requests).remaining)
  const [keyRemaining, spentToday] = [usd(remaining), usd(numberIn(key.usage_daily))]
  const credit: Credit = {
    readAt: now, ...(free !== undefined && Number.isInteger(free) && free >= 0 ? { freeRequestsLeftToday: free } : {}),
    ...(keyRemaining ? { keyRemaining } : {}), ...(spentToday ? { spentToday } : {}),
  }
  if (!keyRemaining || keyRemaining.microUsd > NO_CREDIT) return { check: { result: "works", credit }, credit }
  return { check: { result: /credits/.test(textIn(budget.scope) ?? "") ? "empty" : "cap_reached", credit }, credit }
}

export interface Checked {
  check: KeyCheck
  credit?: Credit
}

/** Tries a key at its own address. `key` undefined: the service needs none. What it offers comes with a `works`, except OpenRouter's, whose list is another page. */
export async function tryKey(http: HttpPort, kind: KeyKind, address: string, key: string | undefined, now: number, wait = KEY_WAIT): Promise<Checked> {
  const r = kind === "openrouter" ? await http.get(`${address}/v1/key`, { authorization: `Bearer ${keyToSend(key)}` }, wait) : await http.get(`${address}/v1/models`, asTheAgent(kind, key), wait)
  if (r.kind === "no_answer") return { check: { result: "not_tried", why: "no_answer" } }
  if (kind === "anthropic_compatible" && NO_SUCH_PAGE.includes(r.status)) return { check: await withoutList(http, address, key, now, wait) }
  const s = byStatus(r, now)
  if (s) return { check: s }
  if (kind === "openrouter") return readOpenRouterKey(json(r.body), now) ?? { check: wrong(r) }
  const offers = offeredIn(kind, json(r.body))
  return { check: !offers ? wrong(r) : { result: "works", ...(offers.length > 0 ? { models: namesOf(offers) } : { noList: true }) } }
}

/** The service knows no list of models: whether it speaks as Anthropic's does, and what it makes of the key, shows how it turns down an empty request. */
async function withoutList(http: HttpPort, address: string, key: string | undefined, now: number, wait: number): Promise<KeyCheck> {
  const r = await http.ask(`${address}/v1/messages`, asTheAgent("anthropic_compatible", key), wait)
  if (r.kind === "no_answer") return { result: "not_tried", why: "no_answer" }
  const { error } = fieldsOf(json(r.body))
  // 400 and 422 are what a form that isn't filled in gets.
  if ((r.status === 400 || r.status === 422) && typeof error === "object" && error !== null) return { result: "works", noList: true }
  return NO_SUCH_PAGE.includes(r.status) || r.status === 200 ? wrong(r) : byStatus(r, now) ?? wrong(r)
}

/** As a person picks from them: no more than the contract carries. */
const MODELS_CARRIED = 2000
export const namesOf = (models: readonly ModelChoice[]): ModelChoice["model"][] => models.slice(0, MODELS_CARRIED).map((m) => m.model)

/** A catalogue's price, in dollars for one token (OpenRouter writes it as text), for a million of them. */
function forAMillion(price: unknown): { microUsd: number } | undefined {
  const dollars = textIn(price)?.trim() ? Number(price) : numberIn(price)
  return Number.isFinite(dollars) ? { microUsd: Math.round(dollars! * MICRO * MICRO) } : undefined
}

/** A provider's catalogue: OpenRouter's public one is read without the key (AS-2); others with it, at their address. */
export async function catalogue(http: HttpPort, kind: KeyKind, address: string, key: string | undefined): Promise<ModelChoice[] | undefined> {
  const r = await http.get(`${address}/v1/models`, kind === "openrouter" ? {} : asTheAgent(kind, key), KEY_WAIT)
  return r.kind === "answer" && r.status === 200 ? offeredIn(kind, json(r.body)) : undefined
}

/** The models in a service's list; undefined: it is none. */
function offeredIn(kind: KeyKind, list: unknown): ModelChoice[] | undefined {
  const router = kind === "openrouter"
  const { data } = fieldsOf(list)
  if (!Array.isArray(data)) return undefined
  return data.map(fieldsOf).flatMap((m): ModelChoice[] => {
    const id = textIn(m.id)
    // A session is a conversation with tools. OpenRouter marks what can hold one: `tools` stands among an entry's `supported_parameters`; `:batch` at the end of an id marks an entry for batch jobs.
    // One longer than the contract carries is left out: cut, it would be the name of another model or of none.
    if (!id || id.length > MODEL_ID || id.endsWith(":batch") || (router && !(Array.isArray(m.supported_parameters) && m.supported_parameters.includes("tools")))) return []
    const pricing = fieldsOf(m.pricing)
    const [input, output] = [forAMillion(pricing.prompt), forAMillion(pricing.completion)]
    const free = input?.microUsd === 0 && output?.microUsd === 0
    const contextTokens = numberIn(m.context_length)
    return [{
      model: { id, label: (textIn(m.name) ?? textIn(m.display_name) ?? id).slice(0, MODEL_LABEL) },
      ...(Number.isInteger(contextTokens) && contextTokens! > 0 ? { contextTokens: contextTokens! } : {}),
      ...(input && output && !free ? { price: { in: input, out: output } } : {}),
      free,
      hasNewer: false,
    }]
  })
}
