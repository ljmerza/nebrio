/**
 * The home's own public address (DESIGN §10.15): it leads back through the router, so it counts as this computer's own. It is the one the
 * owner named; else one service is asked for it, when a session with a network starts and when this computer's network has changed while
 * one runs. The owner named one: nobody is asked.
 */
import { isIP, isIPv4, isIPv6 } from "node:net"
import { lookup } from "node:dns/promises"
import { Addresses, thisComputer } from "./door/addresses.ts"

const plain = new Addresses({ own: [], homePublic: [] })
const isPublic = (a: string): boolean => plain.points(a) === "public"

export interface HomeAddressOptions {
  /** `statedAddress`: an address or a name, with a port or without. */
  named: () => string | undefined
  /** Asks the service in this family. */
  ask: (family: 4 | 6) => Promise<string | null>
  /** This computer's own addresses; null: they can't be read. */
  own?: () => string[] | null
  /** The addresses of the name the owner gave. */
  resolve?: (name: string) => Promise<string[]>
}

/** `[2001:db8::1]:6327`, `home.example:6327`, `203.0.113.7`: without what isn't the host. */
export function hostOf(stated: string): string {
  const s = stated.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split("/")[0]!
  const six = /^\[([^\]]+)\](?::\d+)?$/.exec(s)
  if (six) return six[1]!
  return isIPv6(s) ? s : s.replace(/:\d+$/, "")
}

export class HomeAddresses {
  readonly #o: HomeAddressOptions
  /** What was learnt last, and in which network. */
  #known: { addresses: string[]; network: string } | null = null
  /** The network the last question was asked in, answered or not. */
  #tried = ""
  #asking: Promise<string[] | null> | null = null

  constructor(o: HomeAddressOptions) {
    this.#o = o
  }

  #network(): string {
    return JSON.stringify([...((this.#o.own ?? thisComputer)() ?? [])].sort())
  }

  /** Asked now, for a start. Null: it can't be told. */
  learn(): Promise<string[] | null> {
    this.#asking ??= this.#learn().finally(() => (this.#asking = null))
    return this.#asking
  }
  async #learn(): Promise<string[] | null> {
    const network = this.#network()
    this.#tried = network
    const stated = this.#o.named()
    const got = stated !== undefined && stated !== "" ? await this.#named(hostOf(stated)) : await this.#asked()
    if (got) this.#known = { addresses: got, network }
    return got
  }
  async #named(host: string): Promise<string[] | null> {
    if (isIP(host)) return [host]
    const all = await (this.#o.resolve ?? (async (n: string) => (await lookup(n, { all: true })).map((a) => a.address)))(host).catch(() => [])
    return all.length > 0 ? all : null
  }
  /** Both families this computer has, and both must answer: the one that didn't would stay open. */
  async #asked(): Promise<string[] | null> {
    const own = (this.#o.own ?? thisComputer)() ?? []
    // Without a public address of that family the computer doesn't reach anything by it, nor does a session.
    const families: (4 | 6)[] = own.some((a) => isIPv6(a) && isPublic(a)) ? [4, 6] : [4]
    const got = await Promise.all(families.map((f) => this.#o.ask(f).catch(() => null)))
    return got.every((a, i) => a !== null && isPublic(a) && (families[i] === 4 ? isIPv4(a) : isIPv6(a))) ? (got as string[]) : null
  }

  /** What was learnt last: for the sessions that run. */
  known(): string[] {
    return this.#known?.addresses ?? []
  }
  /** While one runs: asked again when this computer's network isn't what it was, until somebody answers; what is known stays meanwhile. */
  async look(): Promise<void> {
    const now = this.#network()
    if (this.#known ? this.#known.network === now : this.#tried === now) return
    const was = this.known()
    const got = await this.learn()
    // The one before may still lead home for a while, so it stays shut as well.
    if (got) this.#known = { addresses: [...new Set([...got, ...was])], network: this.#known!.network }
  }
}
