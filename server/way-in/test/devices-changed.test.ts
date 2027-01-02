/**
 * `devices_changed` (PROTOCOL §3.3): after a pairing, a removal, a rename and a mending of the list at once, after a change of who is connected
 * at most once a minute; `paired` once; each device sees itself marked.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { writeEvent } from "../../codec/src/index.ts"
import { loadSample, readByName } from "../../codec/src/testing/index.ts"
import type { DevicesChanged } from "../src/index.ts"
import { cleanDeviceName } from "../src/devices.ts"
import { adminOnce, asDevice, closedWith, openSocket, pairDevice, renew, until, type Harness, SERVER_TEST, withWayIn, breakList } from "./helpers.ts"

type Said = Exclude<ReturnType<DevicesChanged["for"]>, null>

/** What the device `viewer` is told, as the live core would ask for it: right when it hears of the change. */
function hears(h: Harness, viewer: () => string): Said[] {
  const said: Said[] = []
  h.wayIn.onDevicesChanged((c) => {
    const e = c.for(viewer())
    assert.ok(e)
    // It can be sent, and is read again as it was.
    const back = readByName("devices_changed", writeEvent({ ...e, seq: said.length + 2 }))
    assert.ok(back.ok)
    said.push(e)
  })
  return said
}

const connected = (e: Said): string[] => e.devices.filter((d) => d.connectedNow).map((d) => d.deviceId)

test("PROTOCOL 3.3: a pairing is told at once with the new device in `paired`, that one time; a rename and a removal at once without it; a new certificate not at all", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a", name: "Attic phone" })
  const said = hears(h, () => a.deviceId)
  const b = await pairDevice(h, { appMark: "app-b", name: "Priya's tablet", model: "Larkspur Slate" })
  assert.equal(said.length, 1)
  const { type, devices, paired } = said[0]!
  assert.equal(type, "devices_changed")
  assert.deepEqual(devices.map((d) => [d.deviceId, d.thisDevice]).sort(), [[a.deviceId, true], [b.deviceId, false]].sort())
  assert.deepEqual(paired, devices.find((d) => d.deviceId === b.deviceId))
  assert.deepEqual([paired!.name, paired!.model, paired!.thisDevice], ["Priya's tablet", "Larkspur Slate", false])
  const sample = loadSample("devices_changed").value as Said
  assert.deepEqual(Object.keys(said[0]!).sort(), Object.keys(sample).filter((k) => k !== "seq").sort(), "the sample's fields; its number is the live core's")

  await h.wayIn.devices.rename(b.deviceId, "Kitchen")
  assert.equal(said.length, 2)
  assert.equal(said[1]!.devices.find((d) => d.deviceId === b.deviceId)!.name, "Kitchen")
  assert.ok(!("paired" in said[1]!))

  await renew(h, b)
  assert.equal(said.length, 2, "nothing in the list is another")

  const again = await pairDevice(h, { appMark: "app-b" })
  assert.equal(said.length, 3)
  assert.deepEqual([said[2]!.paired!.deviceId, said[2]!.devices.length], [again.deviceId, 2], "the one it replaces is gone in the same event")

  await h.wayIn.devices.remove(again.deviceId, "owner")
  assert.equal(said.length, 4)
  assert.deepEqual(said[3]!.devices.map((d) => d.deviceId), [a.deviceId])
  assert.ok(!("paired" in said[3]!))
}))

test("PROTOCOL 3.3: the first change in who is connected is sent at once, the next a minute later as things stand by then, unless another change to the list goes out sooner and carries it", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const b = await pairDevice(h, { appMark: "app-b" })
  const said = hears(h, () => a.deviceId)
  const open = async () => {
    const { ws, refused } = await openSocket(h.port, "/v1/live", asDevice(b))
    assert.equal(refused, undefined)
    return ws
  }
  const gone = async (ws: Awaited<ReturnType<typeof open>>, left: number) => {
    ws.close()
    await closedWith(ws)
    await until(() => h.wayIn.connections.connected(b.deviceId) === left)
  }
  const first = await open()
  assert.deepEqual(said.map(connected), [[b.deviceId]])
  const second = await open()
  await gone(second, 1)
  h.time.advance(60_000)
  assert.equal(said.length, 1, "a second connection of a connected device changes nothing in the list")

  await gone(first, 0)
  assert.deepEqual(said.map(connected), [[b.deviceId], []], "the minute was over")
  const third = await open()
  await gone(third, 0)
  const fourth = await open()
  h.time.advance(59_999)
  assert.equal(said.length, 2)
  h.time.advance(1)
  assert.deepEqual(said.slice(2).map(connected), [[b.deviceId]], "three changes, one event")
  h.time.advance(300_000)
  assert.equal(said.length, 3, "nothing changed, nothing said")

  await gone(fourth, 0)
  assert.equal(said.length, 4)
  const fifth = await open()
  assert.equal(said.length, 4)
  await h.wayIn.devices.rename(b.deviceId, "Kitchen")
  assert.deepEqual(connected(said[4]!), [b.deviceId], "a rename doesn't wait, and has who is connected in it")
  h.time.advance(60_000)
  assert.equal(said.length, 5, "so that is no longer to be said")
  await gone(fifth, 0)
  assert.equal(said.length, 6)
}))

test("PROTOCOL 3.3: a removed device's connections, closing after it, are nobody's news; a listener that throws keeps nobody else from hearing; after stopping nothing is said", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const b = await pairDevice(h, { appMark: "app-b" })
  const off = h.wayIn.onDevicesChanged(() => {
    throw new Error("a listener's trouble")
  })
  const said = hears(h, () => a.deviceId)
  const { ws } = await openSocket(h.port, "/v1/live", asDevice(b))
  const closed = closedWith(ws)
  await h.wayIn.devices.remove(b.deviceId, "owner")
  assert.equal(await closed, 4330)
  await until(() => h.wayIn.connections.count() === 0)
  h.time.advance(120_000)
  assert.deepEqual(said.map((e) => e.devices.length), [2, 1], "connected, removed")
  off()

  const mine = await openSocket(h.port, "/v1/live", asDevice(a))
  assert.equal(said.length, 3)
  const bye = closedWith(mine.ws)
  await h.wayIn.stop()
  assert.equal(await bye, 4110)
  h.time.advance(120_000)
  assert.equal(said.length, 3)
}))

test("STORAGE 2.3, PROTOCOL 3.3: a list that can't be trusted is never told as an empty one; once it is mended or begun afresh, the devices are told what it is", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  let told = 0
  const lists: (number | null)[] = []
  h.wayIn.onDevicesChanged((c) => {
    told++
    lists.push(c.for(a.deviceId)?.devices.length ?? null)
  })
  const mend = await breakList(h)
  assert.equal(told, 0)
  await mend()
  assert.deepEqual(lists, [1])
  assert.equal((await adminOnce(h.adminPath, { cmd: "reset_pairing", confirm: true })).ok, true)
  assert.deepEqual(lists, [1, 0])
}))

test("an app is told at most a hundred devices, the newest; the owner sees all", SERVER_TEST, () => withWayIn({}, async (h) => {
  const real = h.storage.devices.read()
  assert.ok(real.kind === "ok")
  const devices = Array.from({ length: 101 }, (_, i) => ({ deviceId: i === 0 ? "the-oldest" : i === 100 ? "the-newest" : `in-between-${i}`, appMark: `app-${i}`, name: `Handset ${i}`, model: "Larkspur L2", platform: "android" as const, pairedAt: h.time.now() + i, keySha256: "0".repeat(64), certificate: { fingerprint: "0".repeat(64), serial: "01", notAfter: h.time.now() } }))
  h.storage.devices.read = () => ({ kind: "ok", devices })
  const app = h.wayIn.devices.listFor("the-newest")
  assert.ok(app.kind === "ok")
  assert.deepEqual([app.devices.length, app.devices[0]!.deviceId, app.devices.at(-1)!.deviceId], [100, "the-newest", "in-between-1"])
  const owner = h.wayIn.devices.listFor(null)
  assert.ok(owner.kind === "ok")
  assert.equal(owner.devices.length, 101)
}))

test("a name keeps the vowels its script writes as marks; what is hidden, turns the reading or is piled up goes", () => {
  for (const name of ["\u0939\u093f\u0928\u094d\u0926\u0940 \u092b\u093c\u094b\u0928", "\u0e42\u0e17\u0e23\u0e28\u0e31\u0e1e\u0e17\u0e4c", "\u1019\u103c\u103d\u1031\u1037", "Jos\u00e9's phone", "\u2764\ufe0f"]) assert.equal(cleanDeviceName(name), name)
  assert.equal(cleanDeviceName(" Den\n\t\u202ephone\u200b\u3164\u00a0 2 "), "Den phone 2")
  assert.equal(cleanDeviceName("Z\u0337\u0338\u0335\u0336a"), "Z\u0337\u0338a")
  assert.equal(cleanDeviceName("\u202e\u200b"), "Unnamed device")
  const long = cleanDeviceName("\u0915\u0940".repeat(60))
  assert.ok(long.length <= 72 && long.endsWith("\u0940"), "no letter loses its vowel at the end")
})
