/**
 * Places by name (DESIGN §10.15): what a start may reach, matched whole; what the program knows of a place (that
 * it only fetches there, that anybody can put things there, that others answer at the same address).
 * The person's own lists ask here what to say beside a name.
 */
import type { ListedPlace as Place } from "../../../codec/src/index.ts"
import { isPlaceName } from "../../../codec/src/index.ts"
import { endings } from "./endings.ts"
import { ANYBODY_CAN_PUT, sharedAddress } from "./lists.ts"
import { SIGNING_IN_HOSTS } from "./maker.ts"
import { registryOf } from "./registries.ts"

/** One place a session may reach. `onList`: it came from one of the person's lists. */
export interface Reach {
  /** `name`, `name:port` or `*.name`, as `mayReach` says it. */
  name: string
  how: "fetch_only" | "open"
  onList?: boolean
}

export interface Named {
  host: string
  port: number
  many: boolean
}
export function parsePlace(name: string): Named | null {
  if (!isPlaceName(name, { many: true })) return null
  const [host, port] = name.split(":") as [string, string | undefined]
  const many = host.startsWith("*.")
  return { host: many ? host.slice(2) : host, port: Number(port ?? 443), many }
}

/** Brings a name into the form the door compares: small letters, no dot at the end. Null if it can't name a place. */
export function plainName(asked: string): string | null {
  const n = asked.toLowerCase().replace(/\.$/, "")
  return n.length > 0 && n.length <= 253 && /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/.test(n) ? n : null
}

/** The place this name and port is, among those a session may reach; null: none. */
export function placeFor(reach: readonly Reach[], host: string, port: number | null): Reach | null {
  for (const r of reach) {
    const p = parsePlace(r.name)
    if (!p || (port !== null && p.port !== port)) continue
    if (p.many ? host.endsWith(`.${p.host}`) && host.length > p.host.length + 1 : host === p.host) return r
  }
  return null
}

// ---- What the program knows of places ----------------------------------------------------------------------------------

/** Whether anybody can put data there: the site itself, one under it, or a name that anybody is given. */
export function anybodyCanPut(host: string): boolean {
  const parts = host.split(".")
  for (let i = 0; i < parts.length - 1; i++) {
    const up = parts.slice(i).join(".")
    if (ANYBODY_CAN_PUT.has(up)) return true
    if (endings().givesNames(up)) return true
  }
  return false
}

/** What a list or a question says beside a name. `addresses`: where it points now, when that was looked up. */
export function describePlace(name: string, addresses: readonly string[] = []): Place | null {
  const p = parsePlace(name)
  if (!p) return null
  const warns: Place["warns"] = []
  // At a registry only fetching is let through, so nobody's data gets there; at a code host the list says it all the same.
  const reg = p.many || p.port !== 443 ? null : registryOf(p.host)
  if (anybodyCanPut(p.host) && (reg === null || reg.kind === "git")) warns.push("anybody_can_put")
  if (sharedAddress(addresses)) warns.push("shared_address")
  if (p.many) warns.push("many_names")
  return { name, how: reg ? "fetch_only" : "open", warns }
}

/** Whether a name may stand on a list or in a start: a place's name, and `*.` only above what one owner holds (TS-60, TS-61). */
export function placeProblem(name: string, many: boolean): "not_a_name" | "too_wide" | null {
  const p = parsePlace(name)
  if (!p || (p.many && !many)) return "not_a_name"
  return p.many && endings().open(p.host) ? "too_wide" : null
}

// ---- Names that look like others ---------------------------------------------------------------------------------------

const KNOWN = ["registry.npmjs.org", "npmjs.org", "npmjs.com", "pypi.org", "files.pythonhosted.org", "crates.io", "static.crates.io", "index.crates.io", "proxy.golang.org", "github.com", "gitlab.com", "codeberg.org", "anthropic.com", ...SIGNING_IN_HOSTS, "openai.com", "google.com", "microsoft.com", "apple.com", "amazon.com"]
const LOOKS: [RegExp, string][] = [[/0/g, "o"], [/[1!|]/g, "l"], [/rn/g, "m"], [/vv/g, "w"], [/5/g, "s"], [/3/g, "e"], [/cl/g, "d"]]
const skeleton = (s: string): string => LOOKS.reduce((t, [re, to]) => t.replace(re, to), s.normalize("NFKC").toLowerCase()).replace(/i/g, "l")

/** `odd_name`: letters that pass for others, or a known name inside a longer one (TS-70). `mine`: the names it may reach. */
export function oddName(name: string, mine: readonly string[] = []): boolean {
  if (/[^\x21-\x7e]/.test(name) || /(^|\.)xn--/.test(name)) return true
  const known = [...KNOWN, ...mine.map((m) => parsePlace(m)?.host).filter((x): x is string => x !== undefined)]
  if (known.includes(name)) return false
  return known.some((k) => {
    if (name.endsWith(`.${k}`)) return false
    if (name.startsWith(`${k}.`) || name.includes(`.${k}.`) || name.startsWith(`${k}-`)) return true
    return skeleton(name) === skeleton(k)
  })
}
