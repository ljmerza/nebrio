/**
 * What the system says of each of this computer's networks, and from that whether a phone could be in it (PROTOCOL.md §1.2). No name of a card counts:
 * Docker, libvirt and the like call their bridges as they please, and somebody may call a real one `docker7`.
 *
 * On Linux each card has a folder under `/sys/class/net` (the kernel's ABI/testing/sysfs-class-net), and the routes stand in `/proc/net`. On a Mac
 * ifconfig(8) and netstat(1) say the same. Both are read here and nothing else is; a system that says nothing leaves every card as good as the next.
 */
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { rangeOf, readAddress, type CardAddress, type Interfaces } from "./net-ranges.ts"
import { ASK_SYSTEM_AGAIN_MS, ASK_SYSTEM_MS, SYSTEM_SAYS_MAX_CHARS } from "./values.ts"

/**
 * `away`: a tunnel whose other end is where other devices are, too. `here`: the network the computer shares with what is around it. A card that is in
 * none of these ends on this computer: a bridge with nothing but containers on it, a made-up card, a tunnel that only carries this computer's own traffic out.
 */
export interface Card {
  leads: "away" | "here"
  /** By the smallest the computer itself goes out; none: it goes nowhere through this card. */
  metric: number | null
  /** The router it goes out by, as an address is written. */
  router: string | null
}

export interface Networks {
  /** Those a phone could reach this computer through. */
  cards: ReadonlyMap<string, Card>
  /** IPv6 addresses that go away again by themselves, or aren't ready: temporary (RFC 8981), running out, still being tried. */
  passing: ReadonlySet<string>
  /** Those somebody set by hand, or a system that means to keep them. */
  lasting: ReadonlySet<string>
}

export interface SystemFiles {
  /** A file's text; null: it isn't there. */
  read(path: string): string | null
  /** The names in a folder; null: it isn't there. */
  list(path: string): string[] | null
}

interface Way {
  family: 4 | 6
  card: string
  /** How many bits of an address it fixes: 0 is every address there is. */
  bits: number
  metric: number
  router: string | null
}

// ---- Linux

const CARDS = "/sys/class/net"
/** `include/uapi/linux/if_arp.h`: what an Ethernet card calls itself, Wi-Fi among them. Tunnels have no such frames. */
const ETHERNET = 1
/** `include/uapi/linux/if_tun.h`: a card a program made, whole frames or packets; and one that stays when no program has it open. */
const [TAP, STAYS] = [0x2, 0x800]
/** `include/uapi/linux/route.h` and `ipv6_route.h`: the way is open; it says no. */
const [UP, SAYS_NO] = [0x1, 0x200]
/** `include/uapi/linux/if_addr.h`. */
const ADDRESS = { temporary: 0x01, failed: 0x08, runningOut: 0x20, tried: 0x40, permanent: 0x80 }

/** `/proc/net/route`: numbers as they lie in memory, the first part of the address last (every processor Node runs on under Linux but IBM's). */
function ways4(text: string): Way[] {
  return text.split("\n").slice(1).flatMap((line) => {
    const [card, , router, flags, , , metric, mask] = line.trim().split(/\s+/)
    if (card === undefined || mask === undefined || !(parseInt(flags!, 16) & UP) || parseInt(flags!, 16) & SAYS_NO) return []
    const parts = router!.match(/../g)?.map((x) => parseInt(x, 16)).reverse() ?? []
    const bits = parseInt(mask, 16).toString(2).replaceAll("0", "").length
    return [{ family: 4, card, bits, metric: Number(metric), router: parts.some((x) => x > 0) ? parts.join(".") : null }]
  })
}

/** `/proc/net/ipv6_route`; its routes are of every table, those to the computer itself too, which are of `lo`. */
function ways6(text: string): Way[] {
  return text.split("\n").flatMap((line) => {
    const [, bits, , , , metric, , , flags, card] = line.trim().split(/\s+/)
    if (card === undefined || card === "lo" || !(parseInt(flags!, 16) & UP) || parseInt(flags!, 16) & SAYS_NO) return []
    return [{ family: 6, card, bits: parseInt(bits!, 16), metric: parseInt(metric!, 16), router: null }]
  })
}

type Made = "alone" | "card" | "tunnel"

/** What a card is, by its folder: a thing one can touch, a tunnel, or something this computer made for itself. */
function whatIs(f: SystemFiles, card: string, deep = 0): Made {
  const at = `${CARDS}/${card}`
  const has = f.list(at) ?? []
  const kind = /^DEVTYPE=(.*)$/m.exec(f.read(`${at}/uevent`) ?? "")?.[1]
  // A modem's address is the carrier's, and phones have no way from one customer to the next.
  if (kind === "wwan") return "alone"
  if (has.includes("device")) return "card"
  const flags = f.read(`${at}/tun_flags`)
  if (flags !== null) return Number(flags) & TAP && Number(flags) & STAYS ? "alone" : "tunnel"
  if (kind === "wireguard" || Number(f.read(`${at}/type`) ?? ETHERNET) !== ETHERNET) return "tunnel"
  // Networks laid over a network: what is in them is in them only for this program's other computers.
  if (kind === "vxlan" || kind === "geneve") return "alone"
  // A bridge, a bond, a VLAN: as good as the best it is made of. Eight deep nobody builds.
  const under = has.flatMap((n) => (n.startsWith("lower_") ? [n.slice("lower_".length)] : []))
  return deep < 8 && under.some((u) => whatIs(f, u, deep + 1) === "card") ? "card" : "alone"
}

export function linuxNetworks(f: SystemFiles, cards: Interfaces): Networks | null {
  const four = f.read("/proc/net/route")
  if (four === null) return null
  const said = f.list(CARDS) !== null
  const passing = new Set<string>()
  const lasting = new Set<string>()
  for (const line of (f.read("/proc/net/if_inet6") ?? "").split("\n")) {
    const [hex, , , , flags] = line.trim().split(/\s+/)
    const written = flags === undefined ? undefined : readAddress(hex!.match(/.{4}/g)?.join(":"))?.written
    if (written === undefined) continue
    const f6 = parseInt(flags!, 16)
    if (f6 & (ADDRESS.temporary | ADDRESS.failed | ADDRESS.runningOut | ADDRESS.tried)) passing.add(written)
    else if (f6 & ADDRESS.permanent) lasting.add(written)
  }
  const found = judged(cards, [...ways4(four), ...ways6(f.read("/proc/net/ipv6_route") ?? "")], (c) => (said ? whatIs(f, c) : "alone"))
  // Shut off from `/sys` and without a way out: nothing is known, which is no reason to tell nothing.
  return said || found.size > 0 ? { cards: found, passing, lasting } : null
}

// ---- a Mac

export function macNetworks(ifconfig: string, netstat: string, cards: Interfaces): Networks | null {
  const parts = new Map(ifconfig.split(/^(?=\S+: flags=)/m).flatMap((part) => {
    const name = /^(\S+): flags=/.exec(part)?.[1]
    return name === undefined ? [] : [[name, part] as const]
  }))
  if (parts.size === 0) return null
  const kind = (name: string): Made => {
    const part = parts.get(name) ?? ""
    if (/^\S+ flags=\w+<[^>]*\bPOINTOPOINT\b/.test(part)) return "tunnel"
    const members = [...part.matchAll(/^\s+member: (\S+)/gm)].map((m) => m[1]!)
    if (members.length > 0) return members.some((m) => /^\s+media: /m.test(parts.get(m) ?? "") && !/^\s+status: inactive/m.test(parts.get(m)!)) ? "card" : "alone"
    // Only what has a plug or an antenna has a medium.
    return /^\s+media: /m.test(part) ? "card" : "alone"
  }
  const passing = new Set<string>()
  const lasting = new Set<string>()
  for (const [, address, more] of ifconfig.matchAll(/^\s+inet6 (\S+)(.*)$/gm)) {
    const written = readAddress(address)?.written
    if (written === undefined) continue
    if (/\b(deprecated|detached|duplicated|temporary|tentative)\b/.test(more!)) passing.add(written)
    else if (!/\bautoconf\b/.test(more!)) lasting.add(written)
  }
  // The first way out in the list is the one it takes: a Mac has no metrics, it orders its services.
  const ways = netstat.split("\n").flatMap((line, i): Way[] => {
    const [to, router, , card] = line.trim().split(/\s+/)
    const bits = to === "default" ? 0 : to === "0/1" || to === "128.0/1" ? 1 : null
    return card === undefined || bits === null ? [] : [{ family: router?.includes(":") ? 6 : 4, card, bits, metric: i, router: readAddress(router)?.written ?? null }]
  })
  return { cards: judged(cards, ways, kind), passing, lasting }
}

// ---- both

/** Whether more than this one computer has a place in the network an address lies in: by its mask, or as an address of a VPN that gives each device one. */
function shared({ address, netmask }: CardAddress): boolean {
  const read = readAddress(address)
  if (read === null || read.octets.length !== 4) return false
  return rangeOf(read)?.kind === "carrier_or_vpn" || (netmask !== undefined && netmask !== "255.255.255.255")
}

function judged(cards: Interfaces, ways: readonly Way[], whatIs: (card: string) => Made): Map<string, Card> {
  const found = new Map<string, Card>()
  for (const [name, addresses] of Object.entries(cards)) {
    const its = ways.filter((w) => w.card === name)
    // Some programs take the whole internet in two halves, so that the old way out stays in the table beside them.
    const out = its.filter((w) => w.bits <= 1).sort((a, b) => a.metric - b.metric)
    const made = whatIs(name)
    // A tunnel that takes the whole internet is a way out and no place where others are. One to a network has a way there, or a mask with room for others.
    const joins = out.length === 0 && ((addresses ?? []).some(shared) || its.some((w) => w.family === 4 && w.bits < 32))
    // A computer that is itself a guest has no card one could touch, but its way out leads to its host's network.
    if (made === "tunnel" ? joins : made === "card" || out.some((w) => w.router !== null)) {
      const first = out.find((w) => w.router !== null) ?? out[0]
      found.set(name, { leads: made === "tunnel" ? "away" : "here", metric: first?.metric ?? null, router: first?.router ?? null })
    }
  }
  return found
}

// ---- the one that is asked

const systemFiles: SystemFiles = {
  read(path) {
    try {
      return readFileSync(path, "utf8").slice(0, SYSTEM_SAYS_MAX_CHARS)
    } catch {
      return null
    }
  },
  list(path) {
    try {
      return readdirSync(path)
    } catch {
      return null
    }
  },
}

function said(program: string, args: string[]): string {
  try {
    return execFileSync(program, args, { encoding: "utf8", timeout: ASK_SYSTEM_MS, maxBuffer: SYSTEM_SAYS_MAX_CHARS, stdio: ["ignore", "pipe", "ignore"] })
  } catch {
    return ""
  }
}

/**
 * What this system says, for each look at the addresses. Linux only has to be read. A Mac's two programs are run when a card or an address is another,
 * and otherwise once in a while, for a way out that changed alone.
 */
export function networksHere(platform: NodeJS.Platform): (cards: Interfaces) => Networks | null {
  if (platform === "linux") return (cards) => linuxNetworks(systemFiles, cards)
  if (platform !== "darwin") return () => null
  let last: { of: string; at: number; found: Networks | null } | null = null
  return (cards) => {
    const of = JSON.stringify(cards)
    const now = performance.now()
    if (last === null || last.of !== of || now - last.at >= ASK_SYSTEM_AGAIN_MS) last = { of, at: now, found: macNetworks(said("/sbin/ifconfig", ["-a"]), said("/usr/sbin/netstat", ["-rn"]), cards) }
    return last.found
  }
}
