/** Which of a computer's networks a phone could be in (PROTOCOL.md §1.2), by made-up computers whose system says of itself what a real one does. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { addressesToTell, type Interfaces } from "../src/net-ranges.ts"
import { linuxNetworks, macNetworks, type SystemFiles } from "../src/networks.ts"

interface Made {
  /** Names in the card's folder: `device`, `lower_…`. */
  has?: string[]
  devtype?: string
  type?: number
  tun?: number
  /** `address/bits`. */
  at: string[]
}
/** `0`: everything there is. */
interface Way { card: string; to: string; router?: string; metric?: number }

const maskOf = (bits: number): string => [0, 8, 16, 24].map((from) => 256 - 2 ** (8 - Math.min(8, Math.max(0, bits - from)))).join(".")
const inMemory = (dotted: string): string => dotted.split(".").reverse().map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase()

/** What `os.networkInterfaces()` gives, and the files of the kernel that go with it. */
function linux(cards: Record<string, Made>, ways: Way[], o: { flags6?: Record<string, number>; sys?: false } = {}): { cards: Interfaces; files: SystemFiles } {
  const files = new Map<string, string>()
  const folders = new Map<string, string[]>()
  if (o.sys !== false) {
    folders.set("/sys/class/net", Object.keys(cards))
    for (const [name, c] of Object.entries(cards)) {
      const at = `/sys/class/net/${name}`
      folders.set(at, ["address", "flags", "mtu", "type", "uevent", ...(c.has ?? [])])
      files.set(`${at}/uevent`, `${c.devtype ? `DEVTYPE=${c.devtype}\n` : ""}INTERFACE=${name}\nIFINDEX=7\n`)
      files.set(`${at}/type`, `${c.type ?? 1}\n`)
      if (c.tun !== undefined) files.set(`${at}/tun_flags`, `0x${c.tun.toString(16)}\n`)
    }
  }
  const row = (w: Way): string => {
    const [to, bits] = w.to === "0" ? ["0.0.0.0", 0] : [w.to.split("/")[0]!, Number(w.to.split("/")[1])]
    return [w.card, inMemory(to), inMemory(w.router ?? "0.0.0.0"), w.router ? "0003" : "0001", 0, 0, w.metric ?? 0, inMemory(maskOf(bits)), 0, 0, 0].join("\t")
  }
  files.set("/proc/net/route", ["Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT", ...ways.map(row), ""].join("\n"))
  const six = Object.values(cards).flatMap((c) => c.at).filter((a) => a.includes(":"))
  files.set("/proc/net/if_inet6", six.map((a) => {
    const [head, tail] = a.split("/")[0]!.split("::").map((h) => h.split(":").filter(Boolean)) as [string[], string[] | undefined]
    const hex = [...head, ...Array<string>(8 - head.length - (tail?.length ?? 0)).fill("0"), ...(tail ?? [])].map((g) => g.padStart(4, "0")).join("")
    return `${hex} 02 40 00 ${(o.flags6?.[a.split("/")[0]!] ?? 0).toString(16).padStart(2, "0")}     lan\n`
  }).join(""))
  return {
    cards: Object.fromEntries(Object.entries(cards).map(([name, c]) => [name, c.at.map((a) => {
      const [address, bits] = a.split("/")
      return { address: address!, internal: name === "lo", ...(address!.includes(":") ? {} : { netmask: maskOf(Number(bits)) }) }
    })])),
    files: { read: (p) => files.get(p) ?? null, list: (p) => folders.get(p) ?? null },
  }
}
const told = (c: ReturnType<typeof linux>): string[] => addressesToTell(c.cards, 6327, linuxNetworks(c.files, c.cards)).map((a) => a.host)

const plugged = { has: ["device"] }
/** A home server: two cards in one house, ten networks of Docker's, one of them with a name like a card's. */
const dockers = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i === 0 ? "docker0" : i === 1 ? "enp9s0" : `br-0${i}c4`, { devtype: "bridge", has: ["bridge", "brif", `lower_veth${i}a`], at: [`172.${17 + i}.0.1/16`] }]))
const cellar = {
  lo: { type: 772, at: ["127.0.0.1/8", "::1/128"] },
  enp3s0: { ...plugged, at: ["192.168.84.31/24"] },
  enp4s0: { ...plugged, at: ["192.168.84.12/24"] },
  ...dockers,
  ...Object.fromEntries(Object.keys(dockers).map((_, i) => [`veth${i}a`, { at: [] }])),
}
const cellarWays: Way[] = [
  { card: "enp3s0", to: "0", router: "192.168.84.1", metric: 300 }, { card: "enp4s0", to: "0", router: "192.168.84.1", metric: 100 },
  ...Object.entries(dockers).map(([card, d]) => ({ card, to: d.at[0]!.replace(".1/", ".0/") })),
]

test("a home server with ten networks of Docker's: only its own two cards are told, and first the one it goes out by", () => {
  const c = linux(cellar, cellarWays)
  assert.equal(Object.keys(c.cards).length, 23)
  assert.deepEqual(told(c), ["192.168.84.12", "192.168.84.31"])
})

test("a network of a container program comes and goes, and nothing is another for a phone", () => {
  const fewer = Object.fromEntries(Object.entries(cellar).filter(([name]) => name !== "docker0"))
  const more = { ...cellar, "br-new": { devtype: "bridge", has: ["bridge"], at: ["10.89.0.1/24"] } }
  const at = [cellar, fewer, more].map((cards) => told(linux(cards as Record<string, Made>, cellarWays)))
  assert.deepEqual(at[1], at[0])
  assert.deepEqual(at[2], at[0])
})

test("a bridge is what is on it: with a cable in it the house is there, with virtual computers alone it ends here", () => {
  const c = linux({
    house: { devtype: "bridge", has: ["bridge", "lower_bond0", "lower_vnet0"], at: ["10.31.7.4/24"] },
    bond0: { devtype: "bond", has: ["lower_eno1", "lower_eno2"], at: [] },
    eno1: { ...plugged, at: [] },
    eno2: { ...plugged, at: [] },
    vnet0: { tun: 0x1802, at: [] },
    virbr0: { devtype: "bridge", has: ["bridge", "lower_vnet1"], at: ["192.168.122.1/24"] },
    vnet1: { tun: 0x1802, at: [] },
    "eno1.30": { devtype: "vlan", has: ["lower_eno1"], at: ["10.31.30.4/24"] },
    "flannel.1": { devtype: "vxlan", has: ["lower_eno1"], at: ["10.42.0.0/32"] },
    vboxnet0: { at: ["192.168.56.1/24"] },
  }, [{ card: "house", to: "0", router: "10.31.7.1" }])
  assert.deepEqual(told(c), ["10.31.7.4", "10.31.30.4"])
})

test("a VPN that phones are in too is told after the house; one that only carries this computer's traffic out isn't", () => {
  const c = linux({
    wlan0: { ...plugged, devtype: "wlan", at: ["192.168.84.40/24"] },
    tailscale0: { type: 65534, tun: 0x1001, at: ["100.71.8.2/32", "fd7a:115c:a1e0::2/128"] },
    wg0: { type: 65534, devtype: "wireguard", at: ["10.63.8.1/24"] },
    office: { type: 65534, tun: 0x1001, at: ["10.99.4.17/32"] },
    ztlarch: { tun: 0x1002, at: ["10.147.17.5/24"] },
    fire0: { tun: 0x1802, at: ["172.16.0.1/30"] },
    hidden: { type: 65534, devtype: "wireguard", at: ["10.2.0.2/32"] },
    tun0: { type: 65534, tun: 0x1001, at: ["10.8.0.6/24"] },
    wwan0: { ...plugged, devtype: "wwan", at: ["100.90.3.3/30"] },
  }, [
    { card: "tun0", to: "0.0.0.0/1", router: "10.8.0.1" }, { card: "tun0", to: "128.0.0.0/1", router: "10.8.0.1" }, { card: "wlan0", to: "0", router: "192.168.84.1", metric: 600 },
    { card: "wwan0", to: "0", metric: 700 }, { card: "office", to: "10.99.0.0/16" }, { card: "wg0", to: "10.63.8.0/24" },
  ])
  assert.deepEqual(told(c), ["192.168.84.40", "10.99.4.17", "100.71.8.2", "10.63.8.1", "10.147.17.5", "fd7a:115c:a1e0::2"])
})

test("a computer that is a guest itself has no card one could touch: its way out is the one", () => {
  const c = linux({ eth0: { at: ["10.31.7.90/24"] }, dummy0: { at: ["10.200.0.1/24"] } }, [{ card: "eth0", to: "0", router: "10.31.7.1" }])
  assert.deepEqual(told(c), ["10.31.7.90"])
})

test("on one card the address beside the router comes first, and one the computer gave itself last", () => {
  const c = linux({ eno1: { ...plugged, at: ["169.254.7.7/16", "10.200.3.3/24", "192.168.84.12/24"] }, eno2: { ...plugged, at: ["10.44.0.6/24"] } }, [{ card: "eno1", to: "0", router: "192.168.84.1" }])
  assert.deepEqual(told(c), ["192.168.84.12", "10.200.3.3", "10.44.0.6", "169.254.7.7"])
})

test("IPv6: one for each card, set by hand before given for good before passing, and all behind IPv4", () => {
  const eno1 = { ...plugged, at: ["fd4c::a:1/64", "fd4c::a:2/64", "fd4c::a:3/64", "2001:db8::31/64", "192.168.84.12/24", "fe80::1/64"] }
  const eno2 = { ...plugged, at: ["fd4c::b:1/64"] }
  const ways = [{ card: "eno1", to: "0", router: "192.168.84.1" }]
  assert.deepEqual(told(linux({ eno1, eno2 }, ways, { flags6: { "fd4c::a:1": 0x01, "fd4c::a:3": 0x80, "fd4c::b:1": 0x01 } })), ["192.168.84.12", "fd4c::a:3", "fd4c::b:1"])
  assert.deepEqual(told(linux({ eno1 }, ways, { flags6: { "fd4c::a:1": 0x01, "fd4c::a:3": 0x21 } })), ["192.168.84.12", "fd4c::a:2"])
})

test("shut off from /sys the way out still tells; where the system says nothing every address counts", () => {
  assert.deepEqual(told(linux(cellar, cellarWays, { sys: false })), ["192.168.84.12", "192.168.84.31"])
  const nowhere = linux({ enp3s0: { ...plugged, at: ["192.168.84.31/24"] }, docker0: { at: ["172.17.0.1/16"] } }, [], { sys: false })
  assert.deepEqual(told(nowhere), ["172.17.0.1", "192.168.84.31"])
  assert.equal(linuxNetworks({ read: () => null, list: () => null }, nowhere.cards), null)
})

test("a Mac: its card and Wi-Fi, a bridge by its members, tunnels as anywhere", () => {
  const ifconfig = `lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384
\tinet 127.0.0.1 netmask 0xff000000
en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
\tinet6 fe80::1c2b%en0 prefixlen 64 secured scopeid 0xb
\tinet6 fd4c::c:1 prefixlen 64 autoconf temporary
\tinet6 fd4c::c:2 prefixlen 64 autoconf secured
\tinet 192.168.84.77 netmask 0xffffff00 broadcast 192.168.84.255
\tmedia: autoselect
\tstatus: active
en7: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500
\tinet 192.168.84.78 netmask 0xffffff00 broadcast 192.168.84.255
\tmedia: autoselect (1000baseT <full-duplex>)
\tstatus: active
bridge100: flags=8a63<UP,BROADCAST,SMART,RUNNING,ALLMULTI,SIMPLEX,MULTICAST> mtu 1500
\tinet 192.168.64.1 netmask 0xffffff00 broadcast 192.168.64.255
\tmember: vmenet0 flags=3<LEARNING,DISCOVER>
vmenet0: flags=8963<UP,BROADCAST,SMART,RUNNING,PROMISC,SIMPLEX,MULTICAST> mtu 1500
utun6: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1280
\tinet 100.71.8.4 --> 100.71.8.4 netmask 0xffffffff
utun13: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1280
\tinet 10.2.0.2 --> 10.2.0.2 netmask 0xffffffff
`
  const netstat = `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.84.1       UGScg                 en7
default            192.168.84.1       UGScIg                en0
127                127.0.0.1          UCS                   lo0

Internet6:
Destination                             Gateway                                 Flags               Netif Expire
default                                 fe80::%utun13                            UGcIg               utun13
`
  const at = (address: string, netmask?: string) => ({ address, internal: address === "127.0.0.1", ...(netmask ? { netmask } : {}) })
  const cards: Interfaces = {
    lo0: [at("127.0.0.1", "255.0.0.0")], en0: [at("fd4c::c:1"), at("fd4c::c:2"), at("192.168.84.77", "255.255.255.0")], en7: [at("192.168.84.78", "255.255.255.0")],
    bridge100: [at("192.168.64.1", "255.255.255.0")], utun6: [at("100.71.8.4", "255.255.255.255")], utun13: [at("10.2.0.2", "255.255.255.255")],
  }
  assert.deepEqual(addressesToTell(cards, 6327, macNetworks(ifconfig, netstat, cards)).map((a) => a.host), ["192.168.84.78", "192.168.84.77", "100.71.8.4", "fd4c::c:2"])
  assert.equal(macNetworks("", "", cards), null, "it said nothing")
})
