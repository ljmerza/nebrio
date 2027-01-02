/**
 * `*.` before a name is taken only where one owner holds all that ends in it (DESIGN §10.15 "Names that are too
 * wide", TS-61). The endings are in `endings.txt`, part of the program and never fetched.
 */
import fs from "node:fs"
import path from "node:path"

/** Second parts that are an ending under nearly every country that has them. */
const COMMON = new Set(["ac", "co", "com", "edu", "go", "gob", "gouv", "gov", "gr", "id", "in", "info", "ltd", "me", "mil", "name", "ne", "net", "nom", "or", "org", "sch", "web"])
/** Countries that give out names under their towns and regions: only the whole list can tell those. */
const BY_TOWN = new Set(["jp", "no", "it", "us", "ca", "pl", "ua", "ru", "vn", "br", "tr", "sa"])

export class Endings {
  readonly #rules = new Set<string>()
  readonly #but = new Set<string>()
  /** Those that are a site's own, where anybody is given a name. */
  readonly #sites = new Set<string>()
  /** Whether it is the whole public list. */
  readonly whole: boolean

  constructor(text: string) {
    this.whole = text.includes("===END PRIVATE DOMAINS===")
    let sites = false
    for (const l of text.split("\n")) {
      if (l.includes("===BEGIN PRIVATE DOMAINS===")) sites = true
      const rule = l.trim().split(/\s/)[0]!.toLowerCase()
      if (rule === "" || rule.startsWith("//")) continue
      if (rule.startsWith("!")) this.#but.add(rule.slice(1))
      else this.#rules.add(rule)
      if (sites) this.#sites.add(rule)
    }
  }

  /** Whether this is a site's own ending under which anybody is given a name (`github.io`). */
  givesNames(name: string): boolean {
    return this.#sites.has(name) || this.#sites.has(["*", ...name.split(".").slice(1)].join("."))
  }

  /** Whether anybody can register, or is given, a name right under this one. When that can't be told: yes. */
  open(name: string): boolean {
    const parts = name.split(".")
    if (parts.length < 2) return true
    if (this.#but.has(name)) return false
    if (this.#rules.has(name) || this.#rules.has(["*", ...parts.slice(1)].join("."))) return true
    // `*.sch.uk` in the list: names are given two steps under `sch.uk`, so it is open itself as well.
    if (this.#rules.has(`*.${name}`)) return true
    if (this.whole) return false
    const top = parts[parts.length - 1]!
    if (top.length !== 2) return false
    return BY_TOWN.has(top) || (parts.length === 2 && COMMON.has(parts[0]!))
  }
}

let ours: Endings | null = null
export function endings(): Endings {
  ours ??= new Endings(fs.readFileSync(path.join(import.meta.dirname, "endings.txt"), "utf8"))
  return ours
}
