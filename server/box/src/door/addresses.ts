/**
 * Is this address out in the world, in somebody's network, or this very computer (DESIGN §10.15 "Judging a connection",
 * step 2)? An IPv6 address that only wraps an IPv4 one (mapped, NAT64, 6to4, Teredo) counts as the one inside. The list
 * is of what is public; whatever isn't on it is private, so a range that somebody reserves tomorrow is shut and not
 * open.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { BlockList, isIPv4, isIPv6 } from "node:net"

export type Points = "public" | "home" | "private" | "this_computer"

const block = (...nets: string[]): BlockList => {
  const b = new BlockList()
  for (const n of nets) addNet(b, n)
  return b
}
function addNet(b: BlockList, net: string): boolean {
  const [addr, bits] = net.split("/") as [string, string | undefined]
  const v4 = isIPv4(addr)
  if (!v4 && !isIPv6(addr)) return false
  const n = bits === undefined ? (v4 ? 32 : 128) : Number(bits)
  if (!Number.isInteger(n) || n < 0 || n > (v4 ? 32 : 128)) return false
  b.addSubnet(addr, n, v4 ? "ipv4" : "ipv6")
  return true
}

/** Every IPv4 range that isn't the public internet's (IANA's special-purpose registry, with multicast and the reserved end). */
const NOT_PUBLIC_4 = block(
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
  "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
)
/** The public IPv6 internet is inside 2000::/3; these parts of it aren't. */
const GLOBAL_6 = block("2000::/3")
const NOT_PUBLIC_6 = block("2001::/23", "2001:db8::/32", "3fff::/20")
/** What a home network uses, that one with the home network may reach. 172.16/12 stays shut: Docker's own networks, so this computer's. */
const HOME = block("10.0.0.0/8", "192.168.0.0/16", "fc00::/7")
const LOOPBACK = block("127.0.0.0/8", "0.0.0.0/8", "::1/128", "::/128")

const has = (b: BlockList, a: string): boolean => b.check(a, isIPv4(a) ? "ipv4" : "ipv6")

/** Which gateway leads from an address into the IPv4 world is told by numbers at fixed places in it, so they are laid out one by one first: eight, whichever way it was written. Null where it isn't IPv6. */
function sixteens(a: string): number[] | null {
  const bare = a.split("%")[0]!
  if (!isIPv6(bare)) return null
  let s = bare
  const v4 = /(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s)
  if (v4) s = `${v4[1]}${((Number(v4[2]) << 8) | Number(v4[3])).toString(16)}:${((Number(v4[4]) << 8) | Number(v4[5])).toString(16)}`
  const [l, r] = s.split("::") as [string, string | undefined]
  const part = (x: string): number[] => (x === "" ? [] : x.split(":").map((g) => Number.parseInt(g, 16)))
  const left = part(l)
  const right = r === undefined ? [] : part(r)
  return r === undefined ? left : [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right]
}

/** Where a packet to this IPv6 address could come out in the IPv4 world. Empty: it is IPv6 and nothing else. */
function ipv4Within(a: string): string[] {
  const g = sixteens(a)
  if (!g) return []
  const v4 = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  const zero = (n: number): boolean => g.slice(0, n).every((x) => x === 0)
  // ::ffff:a.b.c.d, ::ffff:0:a.b.c.d and ::a.b.c.d
  if (zero(5) && g[5] === 0xffff) return [v4(g[6]!, g[7]!)]
  if (zero(4) && g[4] === 0xffff && g[5] === 0) return [v4(g[6]!, g[7]!)]
  if (zero(6) && (g[6] !== 0 || g[7]! > 1)) return [v4(g[6]!, g[7]!)]
  // NAT64: the well-known prefix, and the one for use within a network (its place in the address isn't fixed: never public).
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 ? [v4(g[6]!, g[7]!)] : ["0.0.0.0"]
  // 6to4, and Teredo (the server's, and the client's turned over).
  if (g[0] === 0x2002) return [v4(g[1]!, g[2]!)]
  if (g[0] === 0x2001 && g[1] === 0) return [v4(g[2]!, g[3]!), v4(g[6]! ^ 0xffff, g[7]! ^ 0xffff)]
  return []
}

/** This computer as the door has to know it. */
export interface Own {
  /** Its addresses and the networks only it has, as `address` or `address/bits`. Null: they can't be told, and nothing is let through. */
  own: string[] | null
  /** The home's public addresses: they lead back into the home. */
  homePublic: string[]
}

/** Judges one address. `own` is read by the caller for each connection anew. */
export class Addresses {
  readonly #own: BlockList | null
  constructor(o: Own) {
    if (o.own === null) this.#own = null
    else {
      this.#own = new BlockList()
      for (const a of [...o.own, ...o.homePublic]) addNet(this.#own, a.split("%")[0]!)
    }
  }

  points(address: string): Points {
    const a = address.split("%")[0]!
    if (!isIPv4(a) && !isIPv6(a)) return "private"
    if (this.#own === null) return "this_computer"
    const within = isIPv6(a) ? ipv4Within(a) : []
    const all = [a, ...within]
    if (all.some((x) => has(LOOPBACK, x) || has(this.#own!, x))) return "this_computer"
    if (within.length > 0) {
      // Only ways of writing or reaching an IPv4 address: as good as that address, and never better.
      const p = within.map((x) => this.points(x))
      return p.every((x) => x === "public") ? "public" : "private"
    }
    if (isIPv4(a)) return !has(NOT_PUBLIC_4, a) ? "public" : has(HOME, a) ? "home" : "private"
    if (has(HOME, a)) return "home"
    return has(GLOBAL_6, a) && !has(NOT_PUBLIC_6, a) ? "public" : "private"
  }
}

/** Where Linux shows its network interfaces, a folder each (kernel.org, "ABI/testing/sysfs-class-net"). */
const INTERFACES = "/sys/class/net"

/**
 * Whether the network an interface is in lies wholly on this computer: that of its containers and virtual machines. Asked of the system, whatever
 * the program that made it called it. An interface leads away when it has hardware (`device`), when it is no Ethernet (`type` other than 1: a
 * tunnel), when a program carries its packets elsewhere (`tun_flags`, or a kind of its own such as `vxlan`), or when one that leads away hangs
 * on it (`brif/`, the ports of a bridge) or below it (`lower_*`). What can't be read is taken to lie here: that shuts something and opens nothing.
 */
export function liesHere(name: string, at: string = INTERFACES): boolean {
  const names = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir)
    } catch {
      return []
    }
  }
  const text = (file: string): string => {
    try {
      return fs.readFileSync(file, "utf8").trim()
    } catch {
      return ""
    }
  }
  const seen = new Set<string>()
  const away = (one: string, port: boolean): boolean => {
    if (seen.has(one)) return false
    seen.add(one)
    const dir = path.join(at, one)
    const has = names(dir)
    if (has.length === 0) return false
    const kind = /^DEVTYPE=(.*)$/m.exec(text(path.join(dir, "uevent")))?.[1]
    if (has.includes("device") || text(path.join(dir, "type")) !== "1") return true
    // A virtual machine hangs on its bridge by such a one; standing alone it is a program's way to somewhere else.
    if (has.includes("tun_flags") && !port) return true
    if (kind !== undefined && kind !== "bridge") return true
    return names(path.join(dir, "brif")).some((p) => away(p, true)) || has.some((l) => l.startsWith("lower_") && away(l.slice("lower_".length), port))
  }
  return !away(name, false)
}

/** This computer's addresses in both families, and whole the networks that are only on it. Null when they can't be read. */
export function thisComputer(interfaces = os.networkInterfaces, at?: string): string[] | null {
  try {
    const out = new Set<string>(["127.0.0.0/8", "::1"])
    for (const [name, list] of Object.entries(interfaces())) {
      const here = liesHere(name, at)
      for (const a of list ?? []) {
        out.add(a.address.split("%")[0]!)
        if (here && a.cidr && !a.address.startsWith("fe80")) out.add(a.cidr)
      }
    }
    return [...out]
  } catch {
    return null
  }
}

/**
 * An address said by number, in any writing the C library takes (`0x01010101`, `1.1`, `017700000001`, `[::1]`), as it is
 * usually written; null for what is a name.
 */
export function byNumber(host: string): string | null {
  const h = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  if (h.includes(":")) return isIPv6(h.split("%")[0]!) ? h.split("%")[0]!.toLowerCase() : null
  const t = h.endsWith(".") ? h.slice(0, -1) : h
  const parts = t.split(".")
  if (parts.length < 1 || parts.length > 4) return null
  const nums: number[] = []
  for (const p of parts) {
    const n = /^0x[0-9a-f]*$/i.test(p) ? (p.length === 2 ? 0 : Number.parseInt(p, 16)) : /^0[0-7]*$/.test(p) ? Number.parseInt(p, 8) : /^[1-9][0-9]*$/.test(p) ? Number(p) : Number.NaN
    if (!Number.isFinite(n)) return null
    nums.push(n)
  }
  const last = nums.pop()!
  if (nums.some((n) => n > 255) || last >= 256 ** (4 - nums.length)) return null
  const v = nums.reduce((s, n, i) => s + n * 256 ** (3 - i), 0) + last
  return [v / 2 ** 24, v / 2 ** 16, v / 2 ** 8, v].map((x) => Math.floor(x) % 256).join(".")
}
