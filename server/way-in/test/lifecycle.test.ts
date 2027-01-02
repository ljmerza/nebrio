/**
 * The listener while running: turned off and on (CS-20), moved to another port, a port that can't be had (CS-21), the
 * addresses as the server reports them and noticed when they change.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { createServer } from "node:net"
import { OWNER } from "../src/says.ts"
import { ADDRESSES_HELD_MS, ADDRESSES_LOOK_MS, HOUR, SWEEP_MS } from "../src/values.ts"
import { FakeTime, ask, asDevice, closedWith, openSocket, pairDevice, startWayIn, rawTls, SERVER_TEST, withWayIn } from "./helpers.ts"

test("CS-20: turning the way in off closes every connection with 4310 at once and stops listening; on again works", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  let term = 0
  h.wayIn.addSocketRoute({ path: "/v1/terminal", credential: "device", maxFrame: 1024, accept: () => ({ open: () => (term++, { frame: () => undefined, closed: () => undefined }) }) })
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  const t = await openSocket(h.port, "/v1/terminal", asDevice(d))
  const closing = [closedWith(live.ws), closedWith(t.ws)]
  // It is shut and said before the setting is written: a disk that refuses doesn't keep it open.
  const set = h.storage.settings.set.bind(h.storage.settings)
  let whenWritten = ""
  h.storage.settings.set = async (...a: Parameters<typeof set>) => {
    whenWritten = `${h.wayIn.status().kind} ${h.wayIn.connections.count()}`
    return set(...a)
  }
  await h.wayIn.shutOff()
  assert.equal(whenWritten, "off 0")
  assert.deepEqual(await Promise.all(closing), [4310, 4310])
  assert.equal(term, 1)
  assert.deepEqual(h.wayIn.status(), { kind: "off", because: "owner" })
  assert.equal(h.storage.settings.get().phoneWayIn, false)
  await assert.rejects(ask(h.port, { path: "/v1/hello" }))
  const on = await h.wayIn.openUp()
  assert.equal(on.kind, "on")
  const port = on.kind === "on" ? on.port : 0
  assert.equal((await ask(port, { path: "/v1/hello" })).status, 200)
}))

test("CS-20: a server whose settings say off starts with the way in off, and says so", SERVER_TEST, () => withWayIn({ phoneWayIn: false }, async (h) => {
  assert.deepEqual(h.wayIn.status(), { kind: "off", because: "settings" })
  assert.ok(h.notices.some((n) => n.kind === "way_in_off" && n.because === "settings"))
  assert.equal(h.wayIn.showPairing().ok, false)
}))

test("moved to another port while running: the new port answers, the old doesn't, open connections stay", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  const r = await h.wayIn.movePort(0)
  assert.equal(r.kind, "on")
  const to = r.kind === "on" ? r.port : 0
  assert.notEqual(to, h.port)
  assert.equal((await ask(to, { path: "/v1/hello" })).status, 200)
  await assert.rejects(ask(h.port, { path: "/v1/hello" }))
  assert.equal(live.ws.readyState, live.ws.OPEN)
  assert.ok(h.notices.some((n) => n.kind === "port_moved" && n.to === to))
  assert.ok(h.wayIn.facts().addresses.every((a) => a.port === to))
  live.ws.close()
  await closedWith(live.ws)
}))

test("CS-21: a port in use: the way in says it couldn't start, and the rest runs; moving to a taken port keeps the old one", SERVER_TEST, async () => {
  const blocker = createServer()
  await new Promise<void>((r) => blocker.listen({ host: "127.0.0.1", port: 0 }, r))
  const taken = (blocker.address() as { port: number }).port
  try {
    const h = await startWayIn({ port: taken })
    try {
      assert.deepEqual(h.wayIn.status(), { kind: "failed", port: taken, why: "port_in_use" })
      assert.ok(h.notices.some((n) => n.kind === "way_in_failed" && n.why === "port_in_use"))
      const moved = await h.wayIn.movePort(0)
      assert.equal(moved.kind, "on", "moving it brings it up")
    } finally {
      await h.stop()
    }
    const h2 = await startWayIn()
    try {
      const r = await h2.wayIn.movePort(taken)
      assert.deepEqual(r, { kind: "refused", why: "port_in_use" })
      assert.equal((await ask(h2.port, { path: "/v1/hello" })).status, 200)
    } finally {
      await h2.stop()
    }
  } finally {
    blocker.close()
  }
})

test("addresses as the server reports them; a change is noticed at the next look and told to listeners", SERVER_TEST, async () => {
  let ifs: Record<string, { address: string; family: string; internal: boolean }[]> = { eth0: [{ address: "192.168.6.41", family: "IPv4", internal: false }] }
  const h = await startWayIn({ interfaces: () => ifs })
  try {
    assert.deepEqual(h.wayIn.facts().addresses, [{ host: "192.168.6.41", port: h.port }])
    const seen: string[][] = []
    h.wayIn.onFacts((f) => seen.push(f.addresses.map((a) => a.host)))
    ifs = { wlan0: [{ address: "10.61.0.7", family: "IPv4", internal: false }], pub: [{ address: "203.0.113.1", family: "IPv4", internal: false }] }
    h.time.advance(ADDRESSES_LOOK_MS)
    assert.deepEqual(seen, [["10.61.0.7"]])
    const said = () => h.notices.filter((n) => n.kind === "addresses_changed")
    assert.deepEqual(said(), [], "the owner hears of it only when it lasts")
    h.time.advance(ADDRESSES_HELD_MS + ADDRESSES_LOOK_MS)
    assert.deepEqual(said(), [{ kind: "addresses_changed", count: 1 }], "once, and never that they changed at the start itself")
    assert.equal(seen.length, 1, "no news when nothing changed")
    // Wi-Fi that drops out for a minute.
    const wlan = ifs
    ifs = {}
    h.time.advance(60_000)
    ifs = wlan
    h.time.advance(2 * ADDRESSES_HELD_MS)
    assert.equal(said().length, 1)
    await h.wayIn.setStatedAddress({ host: "attic.vpn.example", port: 6327 })
    assert.deepEqual(h.wayIn.facts().statedAddress, { host: "attic.vpn.example", port: 6327 })
    const shown = h.wayIn.showPairing()
    assert.ok(shown.ok)
    assert.match(shown.shown.link, new RegExp(`^https://10\\.61\\.0\\.7:${h.port}/join#speaks=1&proof=${h.wayIn.facts().identity!.fingerprint}&code=[A-Z2-7-]{29}&at=10\\.61\\.0\\.7:${h.port}&paired=attic\\.vpn\\.example:6327&name=attic-box$`))
    // With no usable address, the stated one leads.
    ifs = {}
    h.time.advance(ADDRESSES_LOOK_MS)
    const s2 = h.wayIn.showPairing()
    assert.ok(s2.ok)
    assert.match(s2.shown.link, /^https:\/\/attic\.vpn\.example:6327\/join#speaks=1&proof=[0-9a-f]{64}&code=[A-Z2-7-]{29}&paired=attic\.vpn\.example:6327&name=attic-box$/)
    await h.wayIn.setStatedAddress(null)
    assert.equal(h.wayIn.showPairing().ok, false)
  } finally {
    await h.stop()
  }
})

test("stop: everything closes with 4110 and nothing is left listening", SERVER_TEST, async () => {
  const h = await startWayIn()
  const d = await pairDevice(h)
  const live = await openSocket(h.port, "/v1/live", asDevice(d))
  const closing = closedWith(live.ws)
  await h.stop()
  assert.equal(await closing, 4110)
  await assert.rejects(rawTls(h.port))
})

test("in a container the computer's own addresses are never told: only the one the owner names, which the link and the pairing page then use", SERVER_TEST, () => withWayIn({ machine: "container" }, async (h) => {
  assert.deepEqual(h.wayIn.facts().addresses, [])
  assert.deepEqual(h.wayIn.showPairing(), { ok: false, says: OWNER.noAddress })
  await h.wayIn.setStatedAddress({ host: "nas.example", port: 7000 })
  assert.deepEqual(h.wayIn.facts().addresses, [{ host: "nas.example", port: 7000 }])
  const s = h.wayIn.showPairing()
  assert.ok(s.ok)
  assert.match(s.shown.link, /^https:\/\/nas\.example:7000\/join#speaks=1&proof=[0-9a-f]{64}&code=[A-Z2-7-]{29}&at=nas\.example:7000&name=attic-box$/)
  const page = await ask(h.port, { path: "/join" })
  assert.equal(page.status, 200)
  assert.ok(!page.text.includes("127.0.0.1"), "the socket's address is one inside the container")
}))

test("CS-28: the server announces itself nowhere: no code of the way in opens a datagram socket or connects to anything on a network", async () => {
  const src = path.join(import.meta.dirname, "..", "src")
  for (const f of await fsp.readdir(src)) {
    const text = await fsp.readFile(path.join(src, f), "utf8")
    assert.ok(!/node:dgram|node:http2|\bfetch\(|httpsRequest|\bmdns\b/.test(text), f)
    // The one connection it makes is to its own command socket, to see whether another server has it.
    for (const m of text.matchAll(/(?:createConnection|netConnect|tlsConnect|\bconnect)\(([^)]*)/g)) assert.match(m[1]!, /path/, f)
  }
})

test("what is looked at again and again leaves nothing behind: after an hour of looking, stopping has no more to take back than after the first", SERVER_TEST, async () => {
  const time = new FakeTime()
  const takenBack = async (ms: number): Promise<number> => {
    const h = await startWayIn({ time })
    time.advance(ms)
    let n = 0
    time.onCancel = () => void n++
    await h.stop()
    time.onCancel = null
    return n
  }
  const first = await takenBack(SWEEP_MS)
  assert.equal(await takenBack(HOUR), first)
})
