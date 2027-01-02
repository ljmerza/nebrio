/**
 * The models known by name, what a session on one cost, and whether a session's model is the agent's
 * standard one or was chosen by hand (PROTOCOL §11.7, DESIGN §10.7).
 *
 * A model newer than the table is taken to have its family's window and no price; one that is older than the table, or
 * of no family known here, has neither: nothing is made up for it.
 */
import type { ModelChoice } from "../../codec/src/index.ts"
import type { Said } from "./said.ts"

/** Millionths of a dollar for a token, which is dollars for a million of them. */
interface Prices {
  /** What was there already: read from the cache. */
  read: number
  /** What is new and kept in the cache, for five minutes or for an hour; what is new and isn't. */
  write: number
  writeHour: number
  in: number
  /** What the model wrote. */
  out: number
}
interface Known {
  family: string
  version: [number, number]
  window: number
  price: Prices
  /** With more than `tokens` going in, every price is `times` as high. */
  above?: { tokens: number; times: number }
}

/** As the maker's price page had them on 2026-12-24. */
const KNOWN: Known[] = [
  { family: "fable", version: [5, 2], window: 1_000_000, price: { read: 0.2, write: 10, writeHour: 16, in: 8, out: 40 } },
  { family: "haiku", version: [5, 5], window: 1_000_000, price: { read: 0.01, write: 0.125, writeHour: 0.2, in: 0.1, out: 0.5 }, above: { tokens: 100_000, times: 5 } },
  { family: "opus", version: [5, 6], window: 1_000_000, price: { read: 0.2, write: 5, writeHour: 8, in: 4, out: 20 } },
  { family: "sonnet", version: [5, 6], window: 1_000_000, price: { read: 0.1, write: 2.5, writeHour: 4, in: 2, out: 10 } },
]

/** An id without what doesn't change which model it is: `[1m]` and the date of its making. */
function bare(id: string): string {
  return id.toLowerCase().replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "")
}

function find(id: string | undefined): { is: "known" | "newer"; model: Known } | undefined {
  if (!id) return undefined
  const parts = bare(id).split("-")
  if (parts[0] !== "claude") return undefined
  const model = KNOWN.find((k) => parts.includes(k.family))
  if (!model) return undefined
  // `claude-opus-5-6`, and the oldest ones' `claude-3-5-sonnet`. Without a number: not one of those known here.
  const [major, minor = 0] = parts.filter((p) => /^\d{1,3}$/.test(p)).map(Number)
  if (major === undefined) return { is: "newer", model }
  const by = major - model.version[0] || minor - model.version[1]
  return by < 0 ? undefined : { is: by > 0 ? "newer" : "known", model }
}

/** What `models.list` says of a model's size and price. */
export type ModelFacts = Pick<ModelChoice, "contextFrom" | "contextTokens" | "price" | "priceAbove">

export function modelFacts(id: string | undefined): ModelFacts {
  const f = find(id)
  if (!f) return {}
  const { window, price, above } = f.model
  if (f.is === "newer") return { contextTokens: window, contextFrom: "family" }
  const money = (dollars: number) => ({ microUsd: Math.round(dollars * 1_000_000) })
  return {
    contextTokens: window,
    contextFrom: "known",
    price: { in: money(price.in), out: money(price.out) },
    ...(above ? { priceAbove: { tokens: above.tokens, in: money(price.in * above.times), out: money(price.out * above.times) } } : {}),
  }
}

/** One reply's tokens. `cacheWriteHour`: how many of `cacheWrite` were written for an hour. */
export interface ReplyCounts {
  input: number
  cacheRead: number
  cacheWrite: number
  cacheWriteHour?: number
  output: number
}

/** What a reply cost at list prices, in millionths of a dollar (not rounded). Undefined: no price is known. */
export function costOf(id: string | undefined, c: ReplyCounts): number | undefined {
  const f = find(id)
  if (f?.is !== "known") return undefined
  const { price, above } = f.model
  const hour = Math.min(c.cacheWrite, c.cacheWriteHour ?? 0)
  const cost = c.cacheRead * price.read + (c.cacheWrite - hour) * price.write + hour * price.writeHour + c.input * price.in + c.output * price.out
  return above && c.input + c.cacheRead + c.cacheWrite > above.tokens ? cost * above.times : cost
}

// ---------------------------------------------------------------------------------------------------------------------

/** What the server itself chose when it last started the session's agent. */
export interface StartChoice {
  from: "by_hand" | "standard"
  at: number
  /** The model's whole id, where it was named; never the agent's short word (`opus`), which no answer bears (PROTOCOL §11.17). */
  model?: string
}

/**
 * `SessionSummary.modelFrom`: the start's own choice or what the record says of a later one, whichever came last.
 * Undefined: it can't be told, and such a session never moves. `start` is absent for a session not started here.
 *
 * One said to be on the standard model that has since answered with another isn't told either: somebody started it
 * elsewhere with a model of their choice, which no line in the record says.
 */
export function modelFrom(start: StartChoice | undefined, said: Said | null | undefined): "by_hand" | "standard" | undefined {
  const set = said?.modelChosen
  let last: { from: "by_hand" | "standard"; at?: number; model?: string } | undefined = set ?? start
  if (set && start) {
    if (set.at === undefined) {
      if (set.from !== start.from) return undefined
      last = start
    } else last = set.at >= start.at ? set : start
  }
  if (last?.from !== "standard") return last?.from
  const other = last.model !== undefined && said?.model !== undefined && bare(said.model) !== bare(last.model)
  if (other && last.at !== undefined && said.modelHeardAt !== undefined && said.modelHeardAt > last.at) return undefined
  return "standard"
}
