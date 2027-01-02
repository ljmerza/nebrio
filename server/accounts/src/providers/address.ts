/**
 * Two questions before a key is kept: where would it go (AS-3), and is it one at all (AS-4)?
 *
 * Over `https` it may go anywhere. Without that it may go only where no stranger listens: this computer, a private
 * network, a VPN of one's own. A name that only such a network knows is looked up again in the moment before the key
 * leaves, and one public address among the answers stops it.
 *
 * An address with a user name or a password in it isn't taken. A `/v1` at the end is dropped, for Claude Code writes
 * `/v1/messages` behind it.
 */
import net from "node:net"
import dns from "node:dns/promises"
import { KEY_LONGEST } from "../limits.ts"
import { ADDRESS_UNREAD, ADDRESS_WITH_NAME, KEY_LENGTH, KEY_LINE_BREAK, KEY_MISSING, KEY_ODD, PLAIN_ADDRESS } from "../says.ts"

export type AddressVerdict =
  | { ok: true; address: string; url: URL; plain: boolean }
  | { ok: false; cause: "forbidden" | "invalid"; says: string }

/** Names no public server answers for (RFC 6761, 6762, 8375; ICANN's `.internal`; Tailscale's own names), by the alphabet. */
const PRIVATE_NAMES = [".home.arpa", ".internal", ".lan", ".local", ".localhost", ".ts.net"]

/** This computer, private networks and private VPNs, by number: first address, bits of it that count, what it is. */
export const PRIVATE_4 = [
  ["10.0.0.0", 8, "a private network (RFC 1918)"],
  ["100.64.0.0", 10, "a provider's own network, and VPNs that use its addresses (RFC 6598)"],
  ["127.0.0.0", 8, "this computer (RFC 1122)"],
  ["169.254.0.0", 16, "the same cable or radio (RFC 3927)"],
  ["172.16.0.0", 12, "a private network (RFC 1918)"],
  ["192.168.0.0", 16, "a private network (RFC 1918)"],
] as const
const PRIVATE_6 = [
  ["::1", 128, "this computer (RFC 4291)"],
  ["fc00::", 7, "a private network (RFC 4193)"],
  ["fe80::", 10, "the same cable or radio (RFC 4291)"],
] as const

const privateAddresses = new net.BlockList()
for (const [first, bits] of PRIVATE_4) privateAddresses.addSubnet(first, bits, "ipv4")
for (const [first, bits] of PRIVATE_6) privateAddresses.addSubnet(first, bits, "ipv6")

const bare = (host: string): string => host.replace(/^\[|\]$/g, "")

/** Whether an IP address is this computer, a private network or a private VPN. An IPv4 address written as IPv6 counts as what it is. */
export function privateIp(ip: string): boolean {
  const kind = net.isIP(bare(ip))
  return kind !== 0 && privateAddresses.check(bare(ip), kind === 4 ? "ipv4" : "ipv6")
}

function privateName(host: string): boolean {
  const name = host.toLowerCase()
  return name === "localhost" || PRIVATE_NAMES.some((n) => name.endsWith(n))
}

export function judgeAddress(raw: string): AddressVerdict {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, cause: "invalid", says: ADDRESS_UNREAD }
  }
  if (url.username || url.password) return { ok: false, cause: "forbidden", says: ADDRESS_WITH_NAME }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.search || url.hash) return { ok: false, cause: "invalid", says: ADDRESS_UNREAD }
  const host = url.hostname
  const plain = url.protocol === "http:"
  if (plain) {
    const known = net.isIP(bare(host)) !== 0 ? privateIp(host) : privateName(host)
    if (!known) return { ok: false, cause: "forbidden", says: PLAIN_ADDRESS }
  }
  let pathName = url.pathname.replace(/\/+$/, "")
  if (/\/v1$/i.test(pathName)) pathName = pathName.slice(0, -3)
  const address = `${url.protocol}//${url.host}${pathName}`
  return { ok: true, address, url: new URL(address), plain }
}

/** For a plain address given by name: where it leads now must be private too. */
export async function plainNameStaysPrivate(url: URL, lookup: (host: string) => Promise<string[]> = defaultLookup): Promise<boolean> {
  const host = bare(url.hostname)
  if (net.isIP(host)) return privateIp(host)
  try {
    const ips = await lookup(host)
    return ips.length > 0 && ips.every(privateIp)
  } catch {
    return false
  }
}

async function defaultLookup(host: string): Promise<string[]> {
  const r = await dns.lookup(host, { all: true })
  return r.map((x) => x.address)
}

export function sameHost(a: string, b: string): boolean {
  try {
    const x = new URL(a)
    const y = new URL(b)
    return x.protocol === y.protocol && x.host.toLowerCase() === y.host.toLowerCase()
  } catch {
    return false
  }
}

export type KeyJudged = { ok: true; key: string } | { ok: false; says: string }

/** A key as it was typed or pasted. Line breaks at its end are taken off. A blank, a second line or anything outside ASCII is refused, and so is a key over the longest. */
export function judgeKey(raw: string): KeyJudged {
  const key = raw.replace(/[\r\n]+$/, "")
  if (/[\r\n]/.test(key)) return { ok: false, says: KEY_LINE_BREAK }
  if (key.length === 0) return { ok: false, says: KEY_MISSING }
  if (key.length > KEY_LONGEST) return { ok: false, says: KEY_LENGTH }
  if (!/^[\x21-\x7e]+$/.test(key)) return { ok: false, says: KEY_ODD }
  return { ok: true, key }
}
