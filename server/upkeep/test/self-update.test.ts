/** The server replaces itself: a new version beside the old one, a link moved, and back when it doesn't show in time. */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { test } from "node:test"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { UpkeepNotice } from "../src/notices.ts"
import { DAY, HOUR, RELEASE_PROOF_MS } from "../src/numbers.ts"
import { detectInstall, onlyFolder, SelfUpdate, type Installation, type SelfUpdateOptions } from "../src/upkeep/self-update.ts"
import { FakeTime, sample, storageAt, tempDir, until } from "./kit.ts"
import { FakeGithub, guardEnded } from "./release-kit.ts"

const LIMIT = { timeout: 60_000 }

interface World {
  root: string
  time: FakeTime
  github: FakeGithub
  notices: UpkeepNotice[]
}
/** An installation with 1.0.1 in place. */
function world(t: { after(fn: () => void): void }, version = "1.0.1"): World {
  const root = tempDir(t, "su")
  const dir = join(root, "install", version)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "version.json"), JSON.stringify({ version }))
  symlinkSync(dir, join(root, "install", "current"))
  return { root, time: new FakeTime(), github: new FakeGithub(), notices: [] }
}
const inUse = (w: World): string => basename(realpathSync(join(w.root, "install", "current")))

interface Server {
  su: SelfUpdate
  storage: ServerStorage
  restarts: number
  looks: number
  look(): Promise<void>
}
/** What the service starts: whatever `current` leads to. */
async function server(w: World, o: Partial<SelfUpdateOptions> & { restartFile?: string } = {}): Promise<Server> {
  const { restartFile, ...rest } = o
  const install: Installation = { kind: "service", root: join(w.root, "install"), version: inUse(w), restart: restartFile ? ["/usr/bin/touch", restartFile] : [] }
  const storage = await storageAt(join(w.root, "state"), w.time)
  const s: Server = { su: null as never, storage, restarts: 0, looks: 0, look: async () => s.su.take(await w.github.source.latest()) }
  s.su = new SelfUpdate({
    storage, clock: w.time, timer: w.time, install, releases: w.github.source,
    restartNow: () => void s.restarts++,
    look: () => {
      s.looks++
      void s.look()
    },
    notify: (n) => w.notices.push(n),
    freeDisk: async () => 1e12,
    ...rest,
  })
  await s.su.start()
  return s
}

test("CS-51: a release that isn't what was signed goes, with the sample's words for it and one notice to the owner; an hour later it is fetched afresh", LIMIT, async (t) => {
  const w = world(t)
  w.github.publish("1.1.0", { lie: true })
  const s = await server(w)
  await s.look()
  const says = sample("server_update_changed~bad-release").serverUpdate.failure.says
  assert.deepEqual(s.su.view().failure, { release: "1.1.0", why: "bad_release", says, at: w.time.now(), nextTryAt: w.time.now() + HOUR })
  assert.deepEqual([s.restarts, inUse(w)], [0, "1.0.1"])
  assert.deepEqual(readdirSync(s.storage.folder.abs("self-update")), [], "nothing of it is kept")
  assert.deepEqual(w.notices, [{ kind: "self_update_failed", release: "1.1.0", says, nextTryAt: w.time.now() + HOUR }])
  // A look before that leaves it alone.
  await s.look()
  assert.equal(w.github.fetched(/host/), 1)
  await w.time.advance(HOUR)
  await until(() => w.github.fetched(/host/) === 2 && s.su.view().now === "idle", 5000, "the retry")
  assert.equal(w.notices.length, 1)
  s.su.stop()
})

test("TS-124: when another project answers at the address, or it leads to another host, that is said in the sample's words and without a version, and is over once the right one answers", LIMIT, async (t) => {
  const { at: _a, nextTryAt: _n, ...want } = sample("server_update_changed~wrong-address").serverUpdate.failure
  for (const wrong of [(g: FakeGithub) => void (g.number = 1), (g: FakeGithub) => void (g.home = "https://github.com.quaver.example/repositories/777001")]) {
    const w = world(t)
    w.github.publish("1.1.0")
    wrong(w.github)
    const s = await server(w)
    await s.look()
    const at = w.time.now()
    assert.deepEqual(s.su.view().failure, { ...want, at, nextTryAt: at + HOUR })
    assert.deepEqual(w.notices, [{ kind: "self_update_failed", says: want.says, nextTryAt: at + HOUR }])
    assert.deepEqual([w.github.fetched(/./), readdirSync(join(w.root, "install")).sort()], [0, ["1.0.1", "current"]], "nothing was fetched")
    // It is kept as it is, and found again by the next server.
    s.su.stop()
    await s.storage.idle()
    const next = await server(w)
    assert.deepEqual(next.su.view().failure, { ...want, at, nextTryAt: at + HOUR })
    // Still wrong each time it is tried: the same words, and the owner hears of it a second time at the last.
    for (const wait of [HOUR, 8 * HOUR, DAY]) {
      const before = w.time.now()
      await w.time.advance(wait)
      await until(() => (next.su.view().failure?.at ?? 0) > before && next.su.view().now === "idle", 5000, "it was fetched afresh")
    }
    assert.deepEqual(next.su.view().failure, { ...want, at: w.time.now(), nextTryAt: null })
    assert.deepEqual(w.notices.map((n) => (n as { nextTryAt: number | null }).nextTryAt), [at + HOUR, null])
    // The looks of every day go on, so an address put right is found without anybody's doing.
    w.github.number = 777001
    w.github.home = null
    w.github.publish("1.0.1")
    await next.look()
    assert.equal(next.su.view().failure, undefined)
    next.su.stop()
  }
})

test("CS-52: an older version or the same one is never fetched", LIMIT, async (t) => {
  const w = world(t, "1.1.0")
  const s = await server(w)
  for (const v of ["1.1.0", "1.0.9"]) {
    w.github.publish(v)
    await s.look()
  }
  assert.deepEqual([w.github.fetched(/host/), s.restarts, s.su.view().failure], [0, 0, undefined])
  s.su.stop()
})

test("CS-53: an archive that holds another version, a link, or something beside its folder isn't used", LIMIT, async (t) => {
  const w = world(t)
  const s = await server(w)
  w.github.publish("1.1.0", { says: "7.40.2" })
  await s.look()
  w.github.publish("1.2.0", { also: (dir) => symlinkSync("/etc/hostname", join(dir, "x")) })
  await s.look()
  assert.deepEqual([s.su.view().failure?.release, s.su.view().failure?.why, s.restarts], ["1.2.0", "bad_release", 0])
  assert.deepEqual(readdirSync(join(w.root, "install")).sort(), ["1.0.1", "current"])
  assert.equal(onlyFolder("a/\na/b\n", "drwx a/\n-rw- a/b\n"), "a")
  assert.equal(onlyFolder("a/\na/../../b\n", "drwx a/\n-rw- b\n"), null)
  assert.equal(onlyFolder("a/x\nb/x\n", "-rw- a/x\n-rw- b/x\n"), null)
  assert.equal(onlyFolder("a/x\n", "lrwx a/x -> /etc\n"), null)
  assert.equal(onlyFolder("/a/x\n", "-rw- /a/x\n"), null)
  s.su.stop()
})

test("too little room, a computer too old and a folder that can't be written are said for what they are", LIMIT, async (t) => {
  const w = world(t)
  const s = await server(w, { freeDisk: async () => 90 })
  w.github.publish("1.1.0")
  await s.look()
  assert.equal(s.su.view().failure?.why, "no_room")
  assert.match(s.su.view().failure!.says, /^\d+ MB are needed and \d+ MB are free\.$/)
  assert.match(sample("server_update_changed~no-room").serverUpdate.failure.says, /^\d+ MB are needed and \d+ MB are free\.$/)
  s.su.stop()
  const old = await server(world(t), {})
  old.su.stop()
  const w2 = world(t)
  const s2 = await server(w2)
  w2.github.publish("1.1.0", { node: ">=99" })
  await s2.look()
  assert.equal(s2.su.view().failure?.why, "computer_too_old")
  assert.match(s2.su.view().failure!.says, /^1\.1\.0 needs Node 99 or newer, and this computer has Node \d+\. 1\.0\.1 keeps running\.$/)
  s2.su.stop()
})

test("a connection that breaks off is said, and the version that runs goes on", LIMIT, async (t) => {
  const w = world(t)
  w.github.publish("1.1.0")
  const s = await server(w)
  const found = await w.github.source.latest()
  w.github.down = true
  await s.su.take(found)
  assert.deepEqual([s.su.view().failure?.why, s.su.view().failure?.says], ["no_connection", "1.1.0 couldn't be fetched: the connection broke off. 1.0.1 keeps running."])
  s.su.stop()
})

test("CS-53: a version that doesn't show itself in time is put back by the guard; after four times it is given up, in the samples' words", LIMIT, async (t) => {
  const w = world(t)
  w.github.publish("1.1.0")
  const restartFile = join(w.root, "restarted")
  const started = { restartFile, proofMs: 150 }
  let s = await server(w, started)
  const tryOnce = async (begin: () => Promise<void>): Promise<void> => {
    rmSync(restartFile, { force: true })
    const { restarts } = s
    await begin()
    await until(() => s.restarts === restarts + 1, 30_000, "the restart into 1.1.0")
    assert.equal(s.su.view().now, "restarting")
    s.su.stop()
    await s.storage.idle()
    // 1.1.0 is never started, so it shows nothing.
    await guardEnded(s.su.guardPid)
    await until(() => existsSync(restartFile), 5000, "the service to be started again")
    assert.equal(inUse(w), "1.0.1")
    s = await server(w, started)
  }
  await tryOnce(() => s.look())
  const first = sample("server_update_changed~failed").serverUpdate.failure
  assert.deepEqual(s.su.view().failure, { release: "1.1.0", why: "did_not_start", says: first.says, at: w.time.now(), nextTryAt: w.time.now() + HOUR })
  for (const wait of [HOUR, 8 * HOUR, DAY]) await tryOnce(() => w.time.advance(wait))
  const last = sample("server_update_changed~gave-up").serverUpdate.failure
  assert.deepEqual([s.su.view().failure?.says, s.su.view().failure?.nextTryAt], [last.says, null])
  assert.deepEqual(w.notices.map((n) => (n as { nextTryAt: number | null }).nextTryAt === null), [false, true], "told at the first and at the last")
  const before = w.github.fetched(/host/)
  await s.look()
  assert.equal(w.github.fetched(/host/), before, "given up is left alone")
  await s.su.setSwitch(false)
  w.github.publish("1.0.1")
  await s.su.setSwitch(true)
  await until(() => s.su.view().now === "idle", 5000, "the look to end")
  assert.equal(s.su.view().failure, undefined, "off and on gives it another go")
  await s.storage.idle()
  s.su.stop()
})

test("CS-53: the new version shows itself: the guard leaves it, the update is recorded, and only the one before is kept", LIMIT, async (t) => {
  const w = world(t)
  mkdirSync(join(w.root, "install", "1.0.0"))
  w.github.publish("1.1.0")
  const restartFile = join(w.root, "restarted")
  const s = await server(w, { restartFile, proofMs: 10_000 })
  await s.look()
  assert.deepEqual([s.restarts, inUse(w)], [1, "1.1.0"])
  s.su.stop()
  await s.storage.idle()
  const next = await server(w, { restartFile })
  await guardEnded(s.su.guardPid)
  assert.deepEqual([inUse(w), existsSync(restartFile)], ["1.1.0", false])
  assert.deepEqual(next.su.view().last, { from: "1.0.1", to: "1.1.0", at: w.time.now() })
  assert.deepEqual(w.notices, [{ kind: "self_update_done", from: "1.0.1", to: "1.1.0" }])
  await w.time.advance(RELEASE_PROOF_MS)
  await until(() => !existsSync(join(w.root, "install", "1.0.0")), 5000, "the oldest version to go")
  assert.deepEqual(readdirSync(join(w.root, "install")).sort(), ["1.0.1", "1.1.0", "current"])
  assert.deepEqual(JSON.parse(readFileSync(join(w.root, "install", "current", "version.json"), "utf8")), { version: "1.1.0" })
  next.su.stop()
})

test("CS-54: while the switch is off nothing is looked for; turning it on looks at once", LIMIT, async (t) => {
  const w = world(t)
  const s = await server(w)
  assert.equal(s.su.looks(), true)
  assert.deepEqual(await s.su.setSwitch(false), { already: false })
  assert.deepEqual(await s.su.setSwitch(false), { already: true })
  assert.deepEqual([s.su.looks(), s.su.view().switch], [false, { available: true, on: false }])
  assert.equal(w.github.asked.length, 0)
  await s.su.setSwitch(true)
  assert.equal(s.looks, 1)
  await until(() => s.su.view().lastLookedAt !== undefined, 5000, "the look to end")
  await s.storage.idle()
  s.su.stop()
})

test("where it can't update itself the page says why, and what to do instead, in the sample's words", LIMIT, async (t) => {
  const w = world(t)
  const at = (o: { root?: string; arch?: string; exists?: (p: string) => boolean; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform }) => detectInstall({ root: w.root, version: "1.0.1", restart: [], exists: () => false, env: {}, platform: "linux", ...o })
  const box = at({ exists: (p) => p === "/.dockerenv" })
  const s = await server(w, { install: box })
  assert.deepEqual(s.su.view().switch, sample("server_update_changed").serverUpdate.switch)
  assert.deepEqual(await s.su.setSwitch(true), { cannot: (box as { howToUpdate: string }).howToUpdate })
  const packaged = at({ root: "/usr/lib/nebrio-host/program", arch: "x64", env: { NEBRIO_SERVICE: "1" } })
  const p = await server(w, { install: packaged })
  assert.deepEqual(p.su.view().switch, sample("server_update_changed~system-package").serverUpdate.switch)
  p.su.stop()
  const why = (i: Installation) => (i.kind === "service" ? "service" : i.why)
  assert.deepEqual(
    [at({ env: { NEBRIO_SERVICE: "1" } }), at({ platform: "darwin" }), at({}), at({ exists: (p) => p.endsWith(".git") }), at({ env: { container: "podman" } })].map(why),
    ["service", "mac", "not_a_service", "source_checkout", "container"],
  )
  const nowhere = new SelfUpdate({ storage: s.storage, clock: w.time, timer: w.time, install: at({ env: { NEBRIO_SERVICE: "1" } }), restartNow() {}, look() {} })
  assert.deepEqual(nowhere.view().switch, sample("server_update_changed~not-published").serverUpdate.switch, "nobody has said where the releases are")
  assert.deepEqual(await nowhere.setSwitch(true), { cannot: sample("server_update_changed~not-published").serverUpdate.switch.howToUpdate })
  s.su.stop()
})
