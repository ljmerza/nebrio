/**
 * Where a connection may come from, and which of the computer's own addresses devices are told (PROTOCOL.md §1.1, SAFETY.md CS-19).
 * Everything is judged by one table; an address that is in none of its ranges, or can't be read, is a stranger's.
 */
import { isIP } from "node:net"
import type { Card, Networks } from "./networks.ts"
import { TOLD_MAX } from "./values.ts"

/** An address as it lies on the wire, with the one way we write it. */
export interface HostAddress {
  /** What it is written as: dotted for IPv4, shortened and in small letters for IPv6; no brackets, no zone. */
  written: string
  /** 4 bytes, or 16. IPv4 carried inside IPv6 (`::ffff:10.63.8.114`) is IPv4 here. */
  octets: Uint8Array
}

/** In which kind of network a range lies. */
export type NetworkKind = "carrier_or_vpn" | "home" | "link" | "this_computer"

interface Range {
  first: string
  bits: number
  kind: NetworkKind
  /** Whether an address of ours in it is told to devices. */
  told: boolean
}

/**
 * PROTOCOL §1.1's ranges in numeric order, IPv4 before IPv6. Not told: loopback, which no other device can use, and IPv6 link-local, which means
 * nothing without the network card's name on the other side.
 */
export const RANGES: readonly Range[] = [
  { first: "10.0.0.0", bits: 8, kind: "home", told: true },
  { first: "100.64.0.0", bits: 10, kind: "carrier_or_vpn", told: true },
  { first: "127.0.0.0", bits: 8, kind: "this_computer", told: false },
  { first: "169.254.0.0", bits: 16, kind: "link", told: true },
  { first: "172.16.0.0", bits: 12, kind: "home", told: true },
  { first: "192.168.0.0", bits: 16, kind: "home", told: true },
  { first: "::1", bits: 128, kind: "this_computer", told: false },
  { first: "fc00::", bits: 7, kind: "home", told: true },
  { first: "fe80::", bits: 10, kind: "link", told: false },
]

/** The longest text looked at: an IPv6 address has at most 45 characters, and a zone is a network card's name, at most 15. */
const TEXT_MAX_CHARS = 64

const dotted = (octets: Uint8Array): string => octets.join(".")

function fourOctets(text: string): Uint8Array {
  return Uint8Array.from(text.split("."), Number)
}

/** The eight groups of an IPv6 text that `isIP` has found good, with its `::` filled up. */
function sixteenOctets(text: string): Uint8Array {
  // A dotted end stands for the last two groups.
  const plain = text.replace(/[0-9.]+\.[0-9.]+$/, (end) => {
    const [a, b, c, d] = fourOctets(end) as unknown as [number, number, number, number]
    return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  })
  const [before, after] = plain.split("::").map((half) => half.split(":").filter((g) => g !== "")) as [string[], string[] | undefined]
  const groups = after === undefined ? before : [...before, ...Array<string>(8 - before.length - after.length).fill("0"), ...after]
  return Uint8Array.from(groups.flatMap((g) => {
    const n = parseInt(g, 16)
    return [n >> 8, n & 0xff]
  }))
}

const CARRIES_IPV4 = [...Array<number>(10).fill(0), 0xff, 0xff]

/** Reads an address as a socket or a network card gives it, in brackets or with a zone too. `null`: it is none. */
export function readAddress(text: string | null | undefined): HostAddress | null {
  if (typeof text !== "string" || text.length > TEXT_MAX_CHARS) return null
  const bare = text.replace(/^\[(.*)\]$/, "$1").replace(/%.*$/, "")
  const family = isIP(bare)
  if (family === 0) return null
  if (family === 4) return { written: dotted(fourOctets(bare)), octets: fourOctets(bare) }
  const octets = sixteenOctets(bare)
  if (CARRIES_IPV4.every((x, i) => octets[i] === x)) {
    const inside = octets.slice(12)
    return { written: dotted(inside), octets: inside }
  }
  return { written: new URL(`http://[${bare}]`).hostname.slice(1, -1), octets }
}

function liesIn(octets: Uint8Array, first: Uint8Array, bits: number): boolean {
  if (octets.length !== first.length) return false
  for (let at = 0; at < bits; at += 8) {
    const counted = Math.min(8, bits - at)
    const mask = (0xff << (8 - counted)) & 0xff
    if (((octets[at / 8]! ^ first[at / 8]!) & mask) !== 0) return false
  }
  return true
}

const TABLE = RANGES.map((range) => ({ range, first: readAddress(range.first)!.octets }))

/** The range an address lies in; `null`: it is one of the internet at large. */
export function rangeOf(address: HostAddress): Range | null {
  return TABLE.find((t) => liesIn(address.octets, t.first, t.range.bits))?.range ?? null
}

/** Whether a connection from here may be talked to at all. Judged on the socket's own word, before TLS. */
export function isAllowedSource(remote: string | null | undefined): boolean {
  const address = readAddress(remote)
  return address !== null && rangeOf(address) !== null
}

/** Under which name connections and wrong codes of a source are counted. */
export function sourceKey(remote: string | null | undefined): string {
  return readAddress(remote)?.written ?? "?"
}

/** One address of a network card, of what `os.networkInterfaces()` gives. */
export interface CardAddress {
  address: string
  internal: boolean
  netmask?: string
}
export type Interfaces = Record<string, CardAddress[] | undefined>

/**
 * The computer's own addresses a device could reach it at, the likeliest first. `networks`: what the system says of the cards (`networks.ts`); without
 * it every card counts.
 *
 * First come IPv4 addresses, for every phone has those and they stay: the card the computer itself goes out by, on it the one its router shares, then its
 * other cards, then its tunnels. After them one IPv6 address for each card, one that lasts before one that doesn't. Last what a computer gives itself on a
 * network without anybody who gives any.
 */
export function addressesToTell(cards: Interfaces, port: number, networks: Networks | null = null): { host: string; port: number }[] {
  const names = Object.keys(cards).filter((name) => networks === null || networks.cards.has(name))
  const card = (name: string): Card | undefined => networks?.cards.get(name)
  const far = (name: string): number => (card(name)?.leads === "away" ? 1 : 0)
  const metric = (name: string): number => card(name)?.metric ?? Number.MAX_SAFE_INTEGER
  names.sort((a, b) => far(a) - far(b) || metric(a) - metric(b) || (a < b ? -1 : 1))
  const four: HostAddress[] = []
  const six: HostAddress[] = []
  const alone: HostAddress[] = []
  for (const name of names) {
    const its = (cards[name] ?? []).flatMap(({ address, internal, netmask }) => {
      const read = internal ? null : readAddress(address)
      return read && rangeOf(read)?.told ? [{ read, netmask }] : []
    })
    const router = readAddress(card(name)?.router)
    const beside = ({ read, netmask }: (typeof its)[number]): number => (router !== null && netmask !== undefined && sameNetwork(read, router, netmask) ? 0 : 1)
    for (const a of its.filter((x) => x.read.octets.length === 4).sort((a, b) => beside(a) - beside(b))) (rangeOf(a.read)!.kind === "link" ? alone : four).push(a.read)
    const passes = ({ read }: (typeof its)[number]): number => (networks?.passing.has(read.written) ? 2 : networks?.lasting.has(read.written) ? 0 : 1)
    const best = its.filter((x) => x.read.octets.length === 16).sort((a, b) => passes(a) - passes(b))[0]
    if (best) six.push(best.read)
  }
  const told = new Map([...four, ...six, ...alone].map((a) => [a.written, a]))
  return [...told.keys()].slice(0, TOLD_MAX).map((host) => ({ host, port }))
}

function sameNetwork(a: HostAddress, b: HostAddress, netmask: string): boolean {
  const mask = readAddress(netmask)?.octets
  return mask?.length === a.octets.length && b.octets.length === mask.length && mask.every((m, i) => (a.octets[i]! & m) === (b.octets[i]! & m))
}

/** `host:port` as a link has it, IPv6 in brackets (PROTOCOL §2.1). */
export function hostPort({ host, port }: { host: string; port: number }): string {
  return `${host.includes(":") ? `[${host}]` : host}:${port}`
}
