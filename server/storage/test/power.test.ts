/**
 * The power goes after every single step of a change to every file (a disk in memory that then forgets what wasn't flushed): the next
 * start finds the old content or the new, never half, tells of no damage and leaves nothing lying about. Whoever was told "done"
 * finds the new.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { openServerStorage, type ServerStorage } from "../src/index.ts"
import { SealKey, SETTINGS_KEY } from "../src/seal.ts"
import { StateFolder } from "../src/state-folder.ts"
import { DEVICES, DEVICES_PREV } from "../src/stores/devices.ts"
import { serialise } from "../src/state-folder.ts"
import { FakeClock, collector, digest } from "./helpers.ts"
import { CUTS, MemoryDisk } from "./memory-disk.ts"
import { cases, noteCases, DEFAULTS } from "./cases.ts"
import { samples, notes, T0 } from "./samples.ts"

const ROOT = "/state"

async function start(disk: MemoryDisk): Promise<{ storage: ServerStorage; told: string[] }> {
  const c = collector()
  const r = await openServerStorage({ root: ROOT, disk, clock: new FakeClock(T0), notify: c.notify, settings: DEFAULTS })
  assert.ok(r.ok)
  return { storage: r.storage, told: c.notices.map((n) => JSON.stringify(n)) }
}

/** Only the devices: a word given by one that isn't paired doesn't last to the next start. */
function paired(): MemoryDisk {
  const disk = new MemoryDisk()
  const device = (n: number) => ({ deviceId: `phone-${n}`, appMark: `app-${n}`, name: "P", model: "M", platform: "android", pairedAt: T0, keySha256: digest(`key ${n}`), certificate: { fingerprint: digest(`certificate ${n}`), serial: "01", notAfter: T0 + 1e10 } })
  disk.put(`${ROOT}/${DEVICES}`, serialise({ format: 1, devices: [device(1), device(2)], generation: 2 }))
  disk.put(`${ROOT}/${DEVICES_PREV}`, serialise({ format: 1, devices: [device(1)], generation: 1 }))
  return disk
}

/** Every file as in the samples, sealed ones sealed, and the devices whose word stands in them. */
async function filled(): Promise<MemoryDisk> {
  const disk = paired()
  disk.put(`${ROOT}/${SETTINGS_KEY}`, Buffer.alloc(32, 7))
  disk.put(`${ROOT}/identity/settings.mark`, "")
  const key = new SealKey(new StateFolder({ root: ROOT, disk, clock: new FakeClock(T0), notify: () => {} }))
  for (const c of cases) {
    const v = samples[c.file]!
    disk.put(`${ROOT}/${c.file}`, serialise(c.sealedBut ? { ...v, seal: await key.seal(c.file, v, c.sealedBut) } : v), c.mode)
  }
  for (const n of noteCases) disk.put(`${ROOT}/${n.file}`, serialise(notes[n.file]!), n.mode)
  return disk
}

/** Runs `change` with the power cut after each of its steps in turn, and hands what the next start finds to `judge`. */
async function cutEverywhere(
  before: MemoryDisk,
  change: (s: ServerStorage) => Promise<unknown>,
  judge: (s: ServerStorage, was: { done: boolean; at: string; disk: MemoryDisk }) => Promise<string>,
  ready: (s: ServerStorage) => Promise<unknown> = async () => {},
): Promise<Set<string>> {
  const run = async (cutAfter: number | null): Promise<{ disk: MemoryDisk; done: boolean }> => {
    const disk = before.restarted("everything")
    const { storage } = await start(disk)
    await ready(storage)
    disk.armed = true
    disk.cutAfter = cutAfter
    const done = await change(storage).then((r) => r !== "in_memory", () => false)
    return { disk, done }
  }
  const whole = await run(null)
  assert.ok(whole.done)
  const seen = new Set<string>()
  for (let k = 1; k <= whole.disk.steps + 1; k++) {
    const { disk, done } = await run(k)
    for (const cut of CUTS) {
      const at = `power gone after step ${k} (${cut})`
      const after = disk.restarted(cut)
      const { storage, told } = await start(after)
      assert.deepEqual(told, [], at)
      assert.deepEqual(after.all().filter((f) => f.includes(".tmp-") || f.includes(".damaged-")), [], at)
      seen.add(await judge(storage, { done, at, disk: after }))
    }
  }
  return seen
}

for (const c of cases) {
  for (const first of [false, true]) {
    test(`${c.file}: the power goes at every step of ${first ? "its first writing" : "a change"} → old or new, and new once it was said to be done`, async () => {
      const full = await filled()
      const before = first ? paired() : full
      const seen = await cutEverywhere(
        before,
        async (s) => (await c.of(s)).change(),
        async (s, { done, at }) => {
          const o = await c.of(s)
          const changed = c.isChanged(o.get())
          if (done) assert.ok(changed, `${at}: said to be done`)
          if (!changed && first) assert.ok(c.isEmpty(o.get()), at)
          if (!changed && !first) assert.equal(o.found, "file", at)
          return changed ? "new" : "old"
        },
        async (s) => c.of(s),
      )
      assert.deepEqual([...seen].sort(), ["new", "old"])
    })
  }
}

for (const c of noteCases) {
  test(`${c.file}: the power goes while it is written, and while it is taken away → there whole or not at all`, async () => {
    const written = await cutEverywhere(
      new MemoryDisk(),
      async (s) => (await c.open(s.files)).put(notes[c.file]!),
      async (s, { done, at }) => {
        const v = (await c.open(s.files)).get()
        if (done) assert.ok(v, at)
        if (v) assert.deepEqual(v, notes[c.file], at)
        return v ? "there" : "gone"
      },
    )
    assert.deepEqual([...written].sort(), ["gone", "there"])
    await cutEverywhere(
      await filled(),
      async (s) => (await c.open(s.files)).remove(),
      async (s, { done, at }) => {
        const v = (await c.open(s.files)).get()
        if (done) assert.equal(v, null, at)
        return v ? "there" : "gone"
      },
    )
  })
}

test("devices.json: the power goes at every step of adding a device → the old list or the new, never none", async () => {
  const seen = await cutEverywhere(
    await filled(),
    (s) => s.devices.add({ deviceId: "phone-3", appMark: "app-3", name: "T", model: "M", platform: "android", pairedAt: T0, keySha256: digest("key 3"), certificate: { fingerprint: digest("certificate 3"), serial: "01", notAfter: T0 + 1e10 } }),
    async (s, { done, at }) => {
      const ids = s.devices.list().map((d) => d.deviceId).join()
      assert.ok(ids === "phone-1,phone-2" || ids === "phone-1,phone-2,phone-3", `${at}: ${ids}`)
      if (done) assert.equal(ids, "phone-1,phone-2,phone-3", at)
      return ids
    },
  )
  assert.equal(seen.size, 2)
})

test("NS-15, TS-6, TS-66, TS-116: the power goes at every step of removing a device → once it is gone, nothing it said holds after the next start", async () => {
  const before = await filled()
  const seen = await cutEverywhere(
    before,
    (s) => s.removeDevice("phone-1"),
    async (s, { done, at }) => {
      const there = s.devices.get("phone-1") !== undefined
      if (done) assert.ok(!there, at)
      assert.equal((s.schedules.get("sch-1")!.schedule.state as { kind: string }).kind, there ? "waiting" : "stopped", at)
      assert.equal(s.isolatedChoices.get().presets[0]!.agentsMay, there, at)
      assert.equal(s.isolatedChoices.get().agentsMostMinutes, there ? 120 : 30, at)
      assert.equal(s.isolatedAnswers.get().answers.length, there ? 1 : 0, at)
      assert.equal(s.isolatedAnswers.get().folders.length, 1, `${at}: another device's stays`)
      return there ? "there" : "gone"
    },
  )
  assert.deepEqual([...seen].sort(), ["gone", "there"])
})

test("NS-10, TS-64: sealed files changed by hand: the power goes at every step of the start that puts them right → never wider at the next one", async () => {
  const forged = await filled()
  const text = JSON.parse(forged.text(`${ROOT}/settings.json`)!)
  text.sealedLimit = { limit: { kind: "no_limit" } }
  text.agentsNoInternet = { on: false }
  forged.put(`${ROOT}/settings.json`, JSON.stringify(text))
  const choices = JSON.parse(forged.text(`${ROOT}/isolated-choices.json`)!)
  choices.choices.agentsMostMinutes = 240
  forged.put(`${ROOT}/isolated-choices.json`, JSON.stringify(choices))
  for (let k = 1; ; k++) {
    const disk = forged.restarted("everything")
    disk.armed = true
    disk.cutAfter = k
    // It may come up all the same: that the disk is gone is found out by those who write.
    await start(disk).catch(() => {})
    const whole = disk.steps < k
    for (const cut of CUTS) {
      const after = disk.restarted(cut)
      const { storage } = await start(after)
      const at = `power gone after step ${k} (${cut})`
      assert.deepEqual(storage.settings.limit(), { kind: "up_to", count: 1 }, at)
      assert.equal(storage.settings.agentsNoInternet(), true, at)
      assert.equal(storage.settings.isOn("sealed"), false, at)
      assert.equal(storage.isolatedChoices.get().agentsMostMinutes, 30, `${at}: a missing file would mean 240`)
      assert.ok(after.names(ROOT).some((n) => n.startsWith("settings.json.damaged-")), `${at}: what was found is kept`)
    }
    if (whole) break
  }
})
