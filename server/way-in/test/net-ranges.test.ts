import { test } from "node:test"
import assert from "node:assert/strict"
import { addressesToTell, hostPort, isAllowedSource, rangeOf, readAddress, sourceKey } from "../src/net-ranges.ts"

/** Of each range PROTOCOL 1.1 names: the address before it, its first, its last, the one after. Written out, not reckoned with the code under test. */
const EDGES: readonly [string | null, string, string, string | null][] = [
  ["9.255.255.255", "10.0.0.0", "10.255.255.255", "11.0.0.0"],
  ["100.63.255.255", "100.64.0.0", "100.127.255.255", "100.128.0.0"],
  ["126.255.255.255", "127.0.0.0", "127.255.255.255", "128.0.0.0"],
  ["169.253.255.255", "169.254.0.0", "169.254.255.255", "169.255.0.0"],
  ["172.15.255.255", "172.16.0.0", "172.31.255.255", "172.32.0.0"],
  ["192.167.255.255", "192.168.0.0", "192.168.255.255", "192.169.0.0"],
  ["::", "::1", "::1", "::2"],
  ["fbff:ffff::", "fc00::", "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "fe00::"],
  ["fe7f:ffff::", "fe80::", "febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "fec0::"],
]

test("CS-19: sources allowed are exactly PROTOCOL 1.1's private, VPN, link-local and loopback ranges", () => {
  for (const [before, first, last, after] of EDGES) {
    assert.deepEqual([before, first, last, after].map((a) => isAllowedSource(a)), [false, true, true, false], first)
  }
  // The same inside IPv6, with a zone, in brackets.
  for (const a of ["::ffff:172.20.6.31", "[fd4c::31]", "fe80::5c:1%enp4s0"]) assert.equal(isAllowedSource(a), true, a)
  // The blocks set aside for documents (RFC 5737, RFC 3849) stand for the internet at large; then the two ends, and an address carried by NAT64 (RFC 6052).
  for (const a of ["0.0.0.0", "192.0.2.31", "198.51.100.31", "2001:db8::31", "203.0.113.31", "255.255.255.255", "64:ff9b::c000:21f", "::ffff:203.0.113.31"]) assert.equal(isAllowedSource(a), false, a)
  // No address at all: a name, too few, too many, too large, a zero before, a range, two gaps, a gap written wrong.
  for (const a of ["", "localhost", "172.20.6", "172.20.6.31.1", "172.20.6.256", "0172.20.6.31", "172.20.6.0/24", "fd4c::1::2", "fd4c:::1", undefined, null]) assert.equal(isAllowedSource(a), false, String(a))
})

test("addresses: IPv4 through IPv6 becomes IPv4; zones and brackets are dropped; keys are canonical", () => {
  assert.equal(readAddress("::ffff:172.20.6.31")?.written, "172.20.6.31")
  assert.equal(readAddress("::FFFF:ac14:061f")?.written, "172.20.6.31")
  assert.equal(readAddress("fe80::5c:1%enp4s0")?.written, "fe80::5c:1")
  assert.equal(sourceKey("::ffff:172.20.6.52"), "172.20.6.52")
  assert.equal(sourceKey("no address"), "?")
  assert.equal(rangeOf(readAddress("100.71.8.2")!)?.kind, "carrier_or_vpn")
})

test("addresses told: private, VPN and IPv4 link-local of the computer's own interfaces; never loopback or public", () => {
  const got = addressesToTell({
    lo: [{ address: "127.0.0.1", internal: true }, { address: "::1", internal: true }],
    enp4s0: [{ address: "192.168.83.6", internal: false }, { address: "fe80::5c:1", internal: false }, { address: "2001:db8::31", internal: false }],
    vpn: [{ address: "100.71.8.2", internal: false }, { address: "fd4c::31", internal: false }],
    rented: [{ address: "203.0.113.31", internal: false }],
    bridge: [{ address: "192.168.83.6", internal: false }],
    lab: [{ address: "10.44.0.6", internal: false }],
  }, 6327)
  assert.deepEqual(got.map(hostPort), ["192.168.83.6:6327", "10.44.0.6:6327", "100.71.8.2:6327", "[fd4c::31]:6327"])
})
