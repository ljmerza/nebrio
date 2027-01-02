/**
 * What a removed device had set for good ends with it, and what a certificate that ran out had open is closed (SAFETY TS-6, TS-52, TS-66, VS-31;
 * PROTOCOL §1.3, §3.6). Storage ends what was set; that removing goes through that, and that the others are told, is held to here.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { DeviceChange } from "../src/index.ts"
import { DEVICE_CERTIFICATE_LASTS_MS, SWEEP_MS } from "../src/values.ts"
import {
  adminOnce, ask, asDevice, closedWith, deviceKeys, join, openSocket, pairDevice, renew, SERVER_TEST, type Harness, type PairedDevice,
  withWayIn,
} from "./helpers.ts"

/** Sets everything a device can give for good, as it would from the phone. */
async function setsAll(h: Harness, { deviceId }: PairedDevice): Promise<void> {
  const by = { deviceId }
  const { settings, isolatedChoices } = h.storage
  for (const answer of [
    await settings.setNote("always", by), await settings.setLimit({ kind: "no_limit" }, by), await settings.setAgentsNoInternet(true, by),
    await isolatedChoices.change(by, (c) => {
      c.agentsMostMinutes = 120
      c.oldCopiesAfterDays = 30
      return { ok: true, already: false }
    }),
  ]) assert.equal(answer.ok, true)
}

function isNarrow(h: Harness): void {
  const s = h.storage.settings.get()
  assert.deepEqual([s.isolatedNote.note, s.sealedLimit.limit], ["may_offer", { kind: "up_to", count: 1 }], "TS-6")
  assert.equal(s.agentsNoInternet?.on, true, "TS-52: what makes it narrower stays")
  const c = h.storage.isolatedChoices.get()
  assert.deepEqual([c.agentsMostMinutes, c.oldCopiesAfterDays], [30, undefined], "TS-66")
}

test("TS-6, TS-52, TS-66: what a device had set for good ends when it is removed, by the owner or itself, replaced by its own new pairing, or unpaired with all others; the rest is told what", SERVER_TEST, () => withWayIn({}, async (h) => {
  const changes: DeviceChange[] = []
  h.wayIn.devices.onChange((c) => void (c.kind !== "connection" && c.kind !== "certificate" && changes.push(c)))
  const ways: [string, (d: PairedDevice) => Promise<unknown>][] = [
    ["removed", (d) => h.wayIn.devices.remove(d.deviceId, "owner")],
    ["removed", (d) => h.wayIn.devices.remove(d.deviceId, "itself")],
    ["paired", () => pairDevice(h)],
    ["all_removed", () => adminOnce(h.adminPath, { cmd: "reset_pairing", confirm: true })],
  ]
  for (const [kind, away] of ways) {
    const d = await pairDevice(h)
    await setsAll(h, d)
    await away(d)
    isNarrow(h)
    const told = changes.at(-1)!
    assert.equal(told.kind, kind)
    assert.ok("ended" in told && told.ended)
    assert.deepEqual([told.ended.settings.sort(), told.ended.choices.sort()], [["isolatedNote", "sealedLimit"], ["agents_most_minutes", "old_copies"]], kind)
    await h.storage.settings.setAgentsNoInternet(false, { deviceId: "dev-other" })
  }
}))

test("CS-6, PROTOCOL 1.3: a connection open when its device's certificate runs out closes with 4220 at the next look; with a fresh one the device is back", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  h.time.jump(DEVICE_CERTIFICATE_LASTS_MS / 2)
  const other = await pairDevice(h, { appMark: "app-other" })
  const mine = await openSocket(h.port, "/v1/live", asDevice(d))
  const theirs = await openSocket(h.port, "/v1/live", asDevice(other))
  const closed = closedWith(mine.ws)
  h.time.jump(d.notAfter - h.time.now() - SWEEP_MS - 1)
  h.time.advance(SWEEP_MS)
  assert.equal(h.wayIn.connections.connected(d.deviceId), 1, "still counts")
  h.time.advance(SWEEP_MS)
  assert.equal(await closed, 4220)
  assert.equal(theirs.ws.readyState, theirs.ws.OPEN)
  const fresh = await renew(h, d)
  assert.equal((await openSocket(h.port, "/v1/live", asDevice(fresh))).refused, undefined)
}))

test("a disk that refuses the device: 500 server_broke, the owner is told, and the same code is still good; one that refuses a certificate leaves the one before", SERVER_TEST, () => withWayIn({}, async (h) => {
  const shown = h.wayIn.showPairing()
  assert.ok(shown.ok)
  const real = h.storage.pairDevice.bind(h.storage)
  h.storage.pairDevice = async () => Promise.reject(new Error("ENOSPC /private/place"))
  const keys = deviceKeys()
  const refused = await join(h, shown.shown.code, keys)
  assert.deepEqual([refused.status, refused.json().cause], [500, "server_broke"])
  assert.ok(!refused.text.includes("private"))
  assert.ok(h.notices.some((n) => n.kind === "device_list_unwritable"))
  h.storage.pairDevice = real
  assert.equal(h.wayIn.pairingLive(), true)
  assert.equal((await join(h, shown.shown.code, keys)).status, 200)
  const d = await pairDevice(h, { keys })
  const set = h.storage.devices.setCertificate.bind(h.storage.devices)
  h.storage.devices.setCertificate = async () => Promise.reject(new Error("ENOSPC"))
  assert.equal((await ask(h.port, { method: "POST", path: "/v1/certificate", ...asDevice(d) })).status, 500)
  h.storage.devices.setCertificate = set
  assert.equal((await openSocket(h.port, "/v1/live", asDevice(d))).refused, undefined, "the certificate before still counts")
}))
