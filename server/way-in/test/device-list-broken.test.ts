/**
 * STORAGE §2.3 while the way in runs: the device list stops being trustworthy (damaged with no good `.prev`, picked up by
 * the owner's `reload_devices`). Every place the way in asks storage about devices, in turn: credentialed requests get
 * 503 `server_broke` `retry: "later"`, never `device_unknown`; pairing and the owner's commands do what the contract
 * says; the rest runs on; nothing crashes or reports the list as empty.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import { judgeCredential, readPresented } from "../src/credentials.ts"
import {
  admin, adminOnce, ask, asDevice, breakList, byKey, closedWith, deviceKeys, join, openSocket, pairDevice, renew, selfMade, sleep, SERVER_TEST, withWayIn,
} from "./helpers.ts"

function isListBroken(r: { status: number; json(): any }, what: string): void {
  assert.equal(r.status, 503, what)
  assert.equal(r.json().cause, "server_broke", what)
  assert.equal(r.json().retry, "later", what)
}

test("STORAGE 2.3 at run time: every request with a certificate is 503 server_broke later (HTTP routes, live, socket routes, unknown paths), never device_unknown; the rest runs on", SERVER_TEST, () => withWayIn({}, async (h) => {
  let routeCalls = 0
  let socketCalls = 0
  h.wayIn.addRoute({ method: "GET", path: "/v1/probe", credential: "device", takes: { body: "none" }, handle: (_req, reply) => (routeCalls++, reply.json(200, "{}")) })
  h.wayIn.addSocketRoute({ path: "/v1/terminal", credential: "device", maxFrame: 1024, accept: () => (socketCalls++, { open: () => ({ frame: () => undefined, closed: () => undefined }) }) })
  const a = await pairDevice(h, { appMark: "app-a" })
  const b = await pairDevice(h, { appMark: "app-b" })
  const live = await openSocket(h.port, "/v1/live", asDevice(b))
  assert.equal(live.refused, undefined)
  await sleep(20)
  const repair = await breakList(h)

  // A paired device, a stranger's key, a paired key with a certificate of its own: all 503 later, none device_unknown.
  isListBroken(await ask(h.port, { path: "/v1/probe", ...asDevice(a) }), "a paired device")
  isListBroken(await ask(h.port, { path: "/v1/probe", ...byKey(deviceKeys()) }), "an unknown key")
  isListBroken(await ask(h.port, { path: "/v1/probe", ...byKey(a.keys) }), "a paired key alone")
  isListBroken(await ask(h.port, { path: "/v1/not-yet", ...asDevice(a) }), "an unknown path of ours")
  isListBroken(await ask(h.port, { path: "/elsewhere", ...asDevice(a) }), "an unknown path")
  assert.equal(routeCalls, 0, "no route is called")
  const up = await openSocket(h.port, "/v1/live", asDevice(a))
  assert.equal(up.refused?.status, 503)
  assert.deepEqual([JSON.parse(up.refused!.body).cause, JSON.parse(up.refused!.body).retry], ["server_broke", "later"])
  const term = await openSocket(h.port, "/v1/terminal", asDevice(a))
  assert.equal(term.refused?.status, 503)
  assert.equal(socketCalls, 0)

  // Without a certificate nothing is judged; visitors' paths answer as ever; the way in stays on.
  assert.equal((await ask(h.port, { path: "/v1/probe" })).json().cause, "certificate_needed")
  assert.equal((await ask(h.port, { path: "/v1/hello" })).status, 200)
  assert.equal(h.wayIn.status().kind, "on")
  assert.equal(live.ws.readyState, live.ws.OPEN, "a connection made before isn't cut")

  // Repaired: it is let in again.
  await repair()
  const ok = await ask(h.port, { path: "/v1/probe", ...asDevice(a) })
  assert.equal(ok.status, 200)
  assert.equal(routeCalls, 1)
  live.ws.close()
  await closedWith(live.ws)
}))

test("STORAGE 2.3 at run time: asking for the next certificate is 503 later for whoever asks, and works again after the repair", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const repair = await breakList(h)
  isListBroken(await ask(h.port, { method: "POST", path: "/v1/certificate", ...asDevice(a) }), "a device renewing")
  isListBroken(await ask(h.port, { method: "POST", path: "/v1/certificate", ...byKey(deviceKeys()) }), "an unknown key")
  await repair()
  const next = await renew(h, a)
  assert.equal(h.storage.devices.get(a.deviceId)!.certificate.fingerprint, next.fingerprint)
}))

test("STORAGE 2.3: a list that breaks while a certificate or a new device is written down answers 503 later (not 500, not device_unknown), and the code pairs after the repair", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const store = h.storage.devices
  let repair: (() => Promise<void>) | null = null
  const realSet = store.setCertificate.bind(store)
  store.setCertificate = async (...what) => {
    repair = await breakList(h)
    return realSet(...what)
  }
  isListBroken(await ask(h.port, { method: "POST", path: "/v1/certificate", ...asDevice(a) }), "broke while renewing")
  store.setCertificate = realSet
  await repair!()

  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const keys = deviceKeys()
  const realPair = h.storage.pairDevice.bind(h.storage)
  h.storage.pairDevice = async (d) => {
    repair = await breakList(h)
    return realPair(d)
  }
  isListBroken(await join(h, shown.shown.code, keys, { appMark: "app-p" }), "broke while adding")
  h.storage.pairDevice = realPair
  assert.equal(h.notices.some((n) => n.kind === "device_list_unwritable"), false, "the owner was told it's broken, not that a write failed")
  await repair!()
  assert.equal((await join(h, shown.shown.code, keys, { appMark: "app-p" })).status, 200)
}))

test("STORAGE 2.3, PROTOCOL 2.2: pairing while the list is broken: a right code is 503 later and not spent, earlier refusals keep their order, and the same code pairs after the repair", SERVER_TEST, () => withWayIn({}, async (h) => {
  await pairDevice(h, { appMark: "app-a" })
  const repair = await breakList(h)
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok, "the owner can still put a code up")
  assert.equal((await join(h, "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA", deviceKeys())).json().cause, "code_wrong")
  assert.equal((await join(h, shown.shown.code, deviceKeys(), { protocol: 0 })).status, 426)
  const p = await join(h, shown.shown.code, deviceKeys(), { appMark: "app-a" })
  isListBroken(p, "a right code")
  assert.equal(h.wayIn.pairingLive(), true, "the code isn't spent")
  await repair()
  const again = await join(h, shown.shown.code, deviceKeys(), { appMark: "app-a" })
  assert.equal(again.status, 200)
  assert.ok(again.json().replaced, "the earlier device of this installation is named, from the repaired list")
}))

test("STORAGE 2.3: the owner's commands while the list is broken: status and devices say broken (never none), rename and remove change nothing, reload repairs, reset_pairing starts afresh", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const live = await openSocket(h.port, "/v1/live", asDevice(a))
  await sleep(20)
  let repair = await breakList(h)

  const s = await adminOnce(h.adminPath, { cmd: "status" })
  assert.equal(s.ok, true)
  assert.equal(s.deviceList, "broken")
  assert.equal(s.deviceListWhy, "damaged")
  assert.equal(s.devices, null, "not 0")
  assert.equal(s.wayIn.kind, "on")
  const list = await adminOnce(h.adminPath, { cmd: "devices" })
  assert.equal(list.ok, false)
  assert.equal(list.deviceList, "broken")
  assert.equal(list.devices, undefined, "no list at all rather than an empty one")
  assert.match(list.says, /reload_devices/)
  assert.match(list.says, /reset_pairing/)
  const rn = await adminOnce(h.adminPath, { cmd: "rename", deviceId: a.deviceId, name: "New" })
  assert.equal(rn.ok, false)
  assert.match(rn.says, /can't be used/)
  const rm = await adminOnce(h.adminPath, { cmd: "remove", deviceId: a.deviceId })
  assert.equal(rm.ok, false)
  assert.match(rm.says, /can't be used/, "not 'No such device'")
  assert.equal(live.ws.readyState, live.ws.OPEN, "nothing closed")
  const code = await admin(h.adminPath, { cmd: "pair" })
  assert.equal(code.lines[0].kind, "code")
  code.socket.destroy()

  await repair()
  assert.equal((await adminOnce(h.adminPath, { cmd: "devices" })).devices.length, 1)
  assert.notEqual(h.storage.devices.get(a.deviceId)!.name, "New", "the rename didn't happen")

  repair = await breakList(h)
  const closed = closedWith(live.ws)
  assert.equal((await adminOnce(h.adminPath, { cmd: "reset_pairing", confirm: true })).ok, true)
  assert.equal(await closed, 4330)
  assert.equal(h.storage.devices.status.kind, "ok")
  assert.deepEqual((await adminOnce(h.adminPath, { cmd: "devices" })).devices, [])
  assert.equal((await ask(h.port, { path: "/v1/live", ...asDevice(a) })).json().cause, "device_unknown", "after the reset the device is truly gone")
  const set = (await fsp.readdir(h.root)).filter((f) => f.startsWith("devices.json") && f !== "devices.json")
  assert.ok(set.length >= 2, "the damaged files were set aside, not deleted")
  await pairDevice(h, { appMark: "app-b" })
  assert.equal((await adminOnce(h.adminPath, { cmd: "status" })).devices, 1)
}))

test("STORAGE 2.3: DeviceList for the live core while the list is broken: listFor says broken, listing knows nothing, rename and forget_me change and close nothing", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const live = await openSocket(h.port, "/v1/live", asDevice(a))
  await sleep(20)
  const changes: string[] = []
  h.wayIn.devices.onChange((c) => changes.push(c.kind))
  const repair = await breakList(h)
  assert.deepEqual(h.wayIn.devices.listFor(a.deviceId), { kind: "broken", why: "damaged" })
  assert.equal(h.wayIn.devices.listing(a.deviceId, null), undefined)
  assert.equal(await h.wayIn.devices.rename(a.deviceId, "x"), "broken")
  assert.equal(await h.wayIn.devices.remove(a.deviceId, "itself"), "broken")
  await sleep(20)
  assert.equal(live.ws.readyState, live.ws.OPEN)
  assert.deepEqual(changes, [])
  assert.equal(h.notices.some((n) => n.kind === "device_removed" || n.kind === "device_renamed"), false)
  await repair()
  const read = h.wayIn.devices.listFor(a.deviceId)
  assert.ok(read.kind === "ok" && read.devices.length === 1 && read.devices[0]!.thisDevice)
  const closing = closedWith(live.ws)
  assert.equal(await h.wayIn.devices.remove(a.deviceId, "itself"), "removed")
  assert.equal(await closing, 4330)
}))

test("judgeCredential: a broken list says nothing about any key; without a certificate it isn't even asked", () => {
  const broken = { kind: "broken", why: "newer" } as const
  const judge = (presented: Parameters<typeof judgeCredential>[0]["presented"]) => {
    const o = judgeCredential({ presented, list: broken, now: 0, serverName: "x" })
    assert.ok(o.kind === "refused")
    return `${o.refusal.cause} ${o.refusal.retry}`
  }
  assert.equal(judge(readPresented(selfMade(deviceKeys()))), "server_broke later")
  assert.equal(judge({ fingerprint: "ab".repeat(32), key: null }), "server_broke later")
  assert.equal(judge(null), "certificate_needed now")
})
