/**
 * What an isolated session may reach, what it reached and how it ends, made fit to be sent (PROTOCOL §11.12,
 * §11.13). It comes from other parts and from records on disk, and part of it is the session's own words. So here:
 *
 * - What can't be said costs only itself. The codec's writer refuses a whole card for one wrong value in it, and a session
 *   could silence its own card with a name it asks for.
 * - Nothing is ever said to reach less, or to have ended better, than is known. What a session reaches less and can't be told
 *   is left out, so it looks wider than it may be, never narrower (PROTOCOL §11.12).
 * - A name is a name: one clean line, no link, no address within a site, keys covered (TS-49, TS-70).
 *
 * What the words and names are is read with the contract's own readers; nothing here has a list of its own.
 */
import type { SealedFinish, SealedLess, SealedReached, SealedTried, ShortText, ReachedPlace } from "../../codec/src/index.ts"
import { isPlaceName } from "../../codec/src/index.ts"
import { newContext, type Reader } from "../../../contract/ts/read.ts"
import { lessSaidOnce, readSealedFinish, readSealedLess, readSealedReached, readSealedTried } from "../../../contract/ts/reach.ts"
import { clean, guard, shownName } from "./guard.ts"
import { LENGTHS, MAY_REACH_MOST, REACHED_NAME, REACHED_PLACES, TRIED_PLACES } from "./limits.ts"
import { NAMELESS } from "./says.ts"

type Obj = Record<string, unknown>
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
/** Of all that were handed in, also those that can't be shown. */
const summed = (places: unknown[], k: string) => Math.min(Number.MAX_SAFE_INTEGER, places.reduce((n: number, p) => n + (isObj(p) && count(p[k]) ? p[k] : 0), 0))

/** The value as the contract's writer takes it, or undefined. */
export function fits<T>(read: Reader<T>, v: unknown): T | undefined {
  try {
    return read(v, "$", newContext("write"))
  } catch {
    return undefined
  }
}

/**
 * A name the session asked for. `free`: what isn't an address may have a `/` in it (a package, a tool of the maker's). Of a link, or
 * an address within a site, only the site is left. The port is no secret, though `token.example.org:8443` looks like one.
 */
function reachName(v: unknown, free: boolean): ShortText | undefined {
  if (!isObj(v) || typeof v.text !== "string") return undefined
  const port = /^([^:/]+)(:\d{1,5})$/.exec(v.text)
  const g = guard(port ? port[1] : v.text, REACHED_NAME)
  let text = port && !g.cut ? g.text + port[2] : g.text
  const link = text.includes("://")
  if (link) text = text.slice(text.lastIndexOf("://") + 3)
  if (link || !free) text = text.split(/[/?#\\]/, 1)[0]
  if (link) text = text.slice(text.lastIndexOf("@") + 1)
  text = clean(text).text.trim()
  if (text === "") text = NAMELESS.place
  const altered = text !== (port && !g.cut ? g.text + port[2] : g.text)
  return { text, cut: g.cut || v.cut === true, covered: g.covered || v.covered === true, cleaned: g.cleaned || altered || v.cleaned === true }
}

const once = lessSaidOnce(((v: unknown) => v) as Reader<unknown>)
const takesAway = (less: SealedLess) => fits(once, { network: "less", less }) !== undefined

export interface Reach {
  network: "home_network" | "internet_only" | "less"
  less?: SealedLess
  /** All of it was understood. */
  whole: boolean
}

/**
 * `network` and `less` together: each session is said in one way. What isn't understood in `less` is left out. One held to places nobody can
 * name has at most the internet, since places are never the home network's; one whose reach has an unknown name may have all.
 */
export function reachOf(network: unknown, less: unknown): Reach {
  if (network === "internet_only" || network === "home_network") return { network, whole: less === undefined }
  if (network !== "less" || !isObj(less)) return { network: "home_network", whole: false }
  const tools = Array.isArray(less.tools) && less.tools.every((t) => typeof t === "string") ? { tools: less.tools.map((t: string) => shownName(t, LENGTHS.commandId)) } : {}
  // A list's id is a plain word, with a hyphen too, as the apps make them ("ls-docs"); anything else isn't understood.
  const worded = less.network !== "places" || !isObj(less.places) || list(less.places.lists).every((l) => typeof l === "string" && /^[\w-]{1,64}$/.test(l))
  const tidy = { ...less, ...tools, ...(worded ? {} : { places: undefined }) }
  const right = fits(readSealedLess, tidy)
  if (right && takesAway(right)) return { network, less: right, whole: true }
  const read = (o: Obj) => fits(readSealedLess, o)
  const clean = read({ network: "internet_only", clean: less.clean })?.clean ?? "no"
  const some = read({ network: "internet_only", clean, ...tools }) ? tools : {}
  const known =
    less.network === "maker_only" ? read({ network: "maker_only", clean, ...some })
    : less.network === "places" ? (read({ network: "places", clean, places: tidy.places, ...some }) ?? read({ network: "internet_only", clean, ...some }))
    : read({ network: less.network === "internet_only" ? "internet_only" : "home_network", clean, ...some })
  if (!known) return { network: "home_network", whole: false }
  if (takesAway(known)) return { network, less: known, whole: false }
  return { network: known.network as "internet_only" | "home_network", whole: false }
}

/** What a start that waits, or a row of the board, reaches less. Absent: nothing, or it can't be told. */
export function lessOf(less: unknown): SealedLess | undefined {
  return less === undefined ? undefined : reachOf("less", less).less
}

/** Every name it may reach, or undefined: a list with some left out would read as the whole. */
export function mayReachOf(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.length <= MAY_REACH_MOST && v.every((n) => typeof n === "string" && isPlaceName(n, { many: true })) ? [...v] : undefined
}

export function finishOf(v: unknown): SealedFinish | undefined {
  return fits(readSealedFinish, v) as SealedFinish | undefined
}

/** What it tried and couldn't, the most tried first. A kind nobody here knows isn't named, but counts. */
export function triedOf(v: unknown): SealedTried | undefined {
  if (!isObj(v) || !Array.isArray(v.places) || !count(v.times)) return undefined
  const places = v.places
    .map((p) => isObj(p) && fits(readSealedTried, { times: 0, places: [{ ...p, name: reachName(p.name, p.kind === "makers_web") }] })?.places[0])
    .filter((p) => !!p)
    .sort((a, b) => b.times - a.times)
    .slice(0, TRIED_PLACES)
  return { times: Math.max(v.times, summed(v.places, "times")), places }
}

const UNUSUAL = ["by_address", "much_sent", "never_before", "odd_name", "often_refused"]
const weight = (p: ReachedPlace) => (p.unusual.length === 0 ? 2 : p.unusual.includes("much_sent") || p.unusual.includes("often_refused") ? 0 : 1)
const NOTHING: Omit<SealedReached, "at"> = { places: [], placesTotal: 0, sentBytes: 0, refusedTimes: 0, complete: false }

/** What is said of a count that is missing or damaged: never that it is the whole (STORAGE §2.9). */
export const notCounted = (at: number): SealedReached => ({ ...NOTHING, at })

function placeOf(p: unknown): { place?: ReachedPlace; whole: boolean } {
  if (!isObj(p)) return { whole: false }
  const { why, unusual, ...rest } = p
  const words = list(unusual).filter((u) => typeof u === "string" && UNUSUAL.includes(u) && u !== "by_address")
  if (p.kind === "address") words.push("by_address")
  const as = (o: Obj) => fits(readSealedReached, { ...NOTHING, at: 0, places: [{ ...rest, name: reachName(p.name, p.kind === "package"), unusual: [...new Set(words)], ...o }] })?.places[0]
  if (p.refused === 0) return { place: as({}), whole: why === undefined }
  const place = why === undefined ? undefined : as({ why })
  // Refused, and nobody can say why: the name stays in sight, the refusals count in the total only.
  return place ? { place, whole: true } : { place: count(p.refused) ? as({ refused: 0 }) : undefined, whole: false }
}

/**
 * What it reached: the unusual first, then by how much was sent. The totals count everything handed in, also what isn't listed; when
 * something can't be said, or the totals can't be right, the count isn't called complete.
 */
export function reachedOf(v: unknown): SealedReached | undefined {
  if (!isObj(v) || !Array.isArray(v.places) || !count(v.at)) return undefined
  const all = v.places.map(placeOf)
  const places = all.flatMap((a) => (a.place ? [a.place] : []))
  const crowded = places.length > REACHED_PLACES
  // In the order they were handed in, unless some have to stay out: then those that show harm stay (TS-70).
  places.sort((a, b) => (crowded ? weight(a) - weight(b) : Math.max(weight(a), 1) - Math.max(weight(b), 1)) || (weight(a) === 2 ? b.sentBytes - a.sentBytes : 0))
  const least = {
    placesTotal: v.places.length,
    sentBytes: summed(v.places, "sentBytes"),
    refusedTimes: summed(v.places, "refused"),
  }
  let right = v.complete === true && all.every((a) => a.place && a.whole)
  const total = (k: keyof typeof least) => {
    const said = v[k]
    if (count(said) && said >= least[k]) return said
    right = false
    return least[k]
  }
  const out = { places: places.slice(0, REACHED_PLACES), placesTotal: total("placesTotal"), sentBytes: total("sentBytes"), refusedTimes: total("refusedTimes") }
  return { ...out, complete: right, at: v.at }
}
