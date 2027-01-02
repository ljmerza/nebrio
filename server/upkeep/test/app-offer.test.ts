/** The app that phones are offered: the newest release's, or a newer one the owner placed. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { request } from "node:https"
import { networkInterfaces } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { AppOffer } from "../../codec/src/index.ts"
import { createWayIn } from "../../way-in/src/index.ts"
import { ANDROID_PACKAGE, PHONE_MARK, TRIAL_PACKAGE } from "../src/names.ts"
import type { UpkeepNotice } from "../src/notices.ts"
import { APP_PLACED_EVERY_MS, SECOND } from "../src/numbers.ts"
import { systemClock, systemTimer } from "../src/ports.ts"
import { readApk } from "../src/upkeep/apk.ts"
import { AppOffers } from "../src/upkeep/app-offer.ts"
import { apk, writeApk } from "./apk-kit.ts"
import { FakeTime, storageAt, tempDir, until } from "./kit.ts"
import { FakeGithub, sha256 } from "./release-kit.ts"

const LIMIT = { timeout: 60_000 }

async function offers(t: { after(fn: () => void): void }) {
  const root = tempDir(t, "offer")
  const time = new FakeTime()
  const storage = await storageAt(join(root, "state"), time)
  const github = new FakeGithub()
  const notices: UpkeepNotice[] = []
  const told: (AppOffer | null)[] = []
  const apps = new AppOffers({ storage, clock: time, timer: time, androidPackage: ANDROID_PACKAGE, trialPackage: TRIAL_PACKAGE, releases: github.source, notify: (n) => notices.push(n), changed: (o) => told.push(o) })
  await apps.start()
  t.after(() => apps.stop())
  const dir = storage.folder.abs("app")
  return { apps, github, notices, told, time, dir, storage, place: (name: string, code: number, version: string, pkg = ANDROID_PACKAGE) => writeApk(join(dir, name), pkg, code, version), release: async () => apps.take(await github.source.latest()) }
}

test("an app file's package and versions are read from its manifest; anything else is no app file", LIMIT, async (t) => {
  const dir = tempDir(t, "apk")
  const whole = apk(ANDROID_PACKAGE, 1_001_000, "1.1.0")
  const at = (b: Uint8Array | string) => (writeFileSync(join(dir, "a.apk"), b), readApk(join(dir, "a.apk"), PHONE_MARK))
  assert.deepEqual(await at(whole), { package: ANDROID_PACKAGE, versionCode: 1_001_000, versionName: "1.1.0", marked: true })
  assert.equal((await at(apk(ANDROID_PACKAGE, 1_001_000, "1.1.0", { unmarked: true })))?.marked, false)
  for (const look of [{ utf8: true }, { nameless: true }, { stored: true }, { comment: "a comment with PK\x05\x06 in it" }]) assert.deepEqual(await at(apk(ANDROID_PACKAGE, 1_001_000, "1.1.0", look)), await at(whole), JSON.stringify(look))
  for (const pkg of ["é".repeat(100), "a".repeat(300)]) for (const utf8 of [true, false]) assert.equal((await at(apk(pkg, 1, "1.0.0", { utf8 })))?.package, pkg)
  assert.equal(await at(apk(ANDROID_PACKAGE, 0, "1.1.0")), null)
  assert.equal(await at(""), null)
  assert.equal(await at("not a zip at all"), null)
  assert.equal(await at(whole.subarray(0, 100)), null)
})

test("a file the owner places is offered within ten seconds, under the name of the contract", LIMIT, async (t) => {
  const w = await offers(t)
  assert.ok(2 * APP_PLACED_EVERY_MS <= 10 * SECOND)
  w.place("my build.apk", 1_001_000, "1.1.0")
  await w.time.advance(10 * SECOND)
  await until(() => w.told.length === 1, 5000, "the offer")
  const path = join(w.dir, "nebrio-phone-1.1.0.apk")
  assert.deepEqual(w.told, [{ version: "1.1.0", versionCode: 1_001_000, size: statSync(path).size, sha256: sha256(apk(ANDROID_PACKAGE, 1_001_000, "1.1.0")), source: "placed_by_owner" }])
  assert.deepEqual(w.apps.appFile(), { offer: w.told[0], path })
  assert.deepEqual(w.notices, [{ kind: "app_offered", version: "1.1.0", source: "placed_by_owner" }])
})

test("CS-52: an older file, another app and one that can't be read aren't offered; each is said once", LIMIT, async (t) => {
  const w = await offers(t)
  w.place("a.apk", 1_001_000, "1.1.0")
  await w.apps.lookPlaced()
  w.place("old.apk", 1_000_000, "1.0.0")
  w.place("other.apk", 9_000_000, "9.0.0", "example.quaver.songs")
  w.place("odd.apk", 9_000_000, "1.0.0")
  writeFileSync(join(w.dir, "torn.apk"), "PK")
  for (let i = 0; i < 4; i++) await w.apps.lookPlaced()
  const why = w.notices.flatMap((n) => (n.kind === "app_file_refused" ? [n.why] : []))
  assert.deepEqual(why.sort(), ["not_newer", "not_ours", "unreadable", "unreadable"])
  assert.equal(w.apps.offer()?.version, "1.1.0")
})

test("CS-52: a release replaces an older file of the owner's, never a newer one, and is fetched only when it is newer", LIMIT, async (t) => {
  const w = await offers(t)
  w.place("a.apk", 1_001_000, "1.1.0")
  await w.apps.lookPlaced()
  w.github.publish("1.1.0")
  await w.release()
  assert.equal(w.github.fetched(/phone/), 0)
  w.github.publish("1.2.0")
  await w.release()
  assert.deepEqual([w.apps.offer()?.version, w.apps.offer()?.source], ["1.2.0", "release"])
  assert.deepEqual(readdirSync(w.dir).filter((n) => n.endsWith(".apk")), ["nebrio-phone-1.2.0.apk"])
  w.place("mine.apk", 1_003_000, "1.3.0")
  await w.apps.lookPlaced()
  await w.release()
  assert.deepEqual([w.apps.offer()?.version, w.apps.offer()?.source, w.github.fetched(/phone/)], ["1.3.0", "placed_by_owner", 1])
})

test("CS-49, CS-51: a release's app that isn't Nebrio, or has another version in it, is thrown away", LIMIT, async (t) => {
  const w = await offers(t)
  for (const app of [apk("example.quaver.songs", 1_001_000, "1.1.0"), apk(ANDROID_PACKAGE, 1_000_000, "1.0.0"), Buffer.from("nothing")]) {
    w.github.publish("1.1.0", { app })
    await w.release()
    assert.equal(w.apps.offer(), null)
    assert.deepEqual(readdirSync(w.dir).filter((n) => n.includes("apk")), [])
  }
})

test("CS-49, CS-52: the older Nebrio's app has this one's id and a higher number, and is never offered, neither placed nor from a release", LIMIT, async (t) => {
  const w = await offers(t)
  const older = apk(ANDROID_PACKAGE, 2_009_004, "2.9.4", { unmarked: true })
  writeFileSync(join(w.dir, "nebrio-v2.9.4.apk"), older)
  await w.apps.lookPlaced()
  assert.equal(w.apps.offer(), null)
  assert.deepEqual(w.notices, [{ kind: "app_file_refused", why: "older_program" }])
  assert.deepEqual(readdirSync(w.dir).filter((n) => n.endsWith(".apk")), ["nebrio-v2.9.4.apk"], "the owner's file stays what it was")
  w.github.publish("2.9.4", { app: older })
  await w.release()
  assert.equal(w.apps.offer(), null)
  w.github.publish("1.0.0")
  await w.release()
  assert.equal(w.apps.offer()?.version, "1.0.0")
})

test("the app's own manifest has the mark a server looks for", () => {
  const manifest = readFileSync(new URL("../../../app/phone/src/main/AndroidManifest.xml", import.meta.url), "utf8")
  assert.match(manifest, new RegExp(`<meta-data android:name="${PHONE_MARK}" android:value="true" />\\s*</application>`))
})

test("the build to try, placed by the owner, goes before the released app until its file is gone; a strange id never goes out", LIMIT, async (t) => {
  const w = await offers(t)
  w.github.publish("1.2.0")
  await w.release()
  w.place("debug.apk", 1_000_000, "1.0.0", TRIAL_PACKAGE)
  await w.apps.lookPlaced()
  const first = w.apps.offer()!
  assert.deepEqual([first.version, first.source, first.trial], ["1.0.0", "placed_by_owner", true])
  assert.deepEqual(readdirSync(w.dir).filter((n) => n.endsWith(".apk")), ["nebrio-phone-trial-1.0.0.apk"])
  // Built anew under the same number.
  writeFileSync(join(w.dir, "again.apk"), apk(TRIAL_PACKAGE, 1_000_000, "1.0.0", { stored: true }))
  await w.apps.lookPlaced()
  assert.notEqual(w.apps.offer()!.sha256, first.sha256)
  // Neither a release nor a placed one of the other kind comes past it.
  w.github.publish("1.4.0")
  await w.release()
  w.place("released.apk", 1_005_000, "1.5.0")
  for (const id of [`${TRIAL_PACKAGE}.more`, `${TRIAL_PACKAGE}x`, `x${TRIAL_PACKAGE}`, "example.quaver.trial"]) w.place(`${id}.apk`, 1_009_000, "1.9.0", id)
  await w.apps.lookPlaced()
  assert.equal(w.apps.offer()?.trial, true)
  assert.deepEqual(w.notices.flatMap((n) => (n.kind === "app_file_refused" ? [n.why] : [])).sort(), ["beside_trial", "not_ours", "not_ours", "not_ours", "not_ours"])
  rmSync(join(w.dir, "nebrio-phone-trial-1.0.0.apk"))
  await w.apps.lookPlaced()
  assert.deepEqual([w.apps.offer()?.version, w.apps.offer()?.trial], ["1.5.0", undefined])
})

test("an offer whose file the owner took away is taken back", LIMIT, async (t) => {
  const w = await offers(t)
  w.place("a.apk", 1_001_000, "1.1.0")
  await w.apps.lookPlaced()
  rmSync(join(w.dir, "nebrio-phone-1.1.0.apk"))
  await w.apps.lookPlaced()
  assert.deepEqual([w.apps.offer(), w.told.at(-1)], [null, null])
})

test("the way in sends the file on offer, whole and in part", LIMIT, async (t) => {
  const root = tempDir(t, "wayin")
  const storage = await storageAt(join(root, "state"), systemClock)
  const apps = new AppOffers({ storage, clock: systemClock, timer: systemTimer, androidPackage: ANDROID_PACKAGE })
  await storage.folder.ensureDir("app")
  writeApk(join(storage.folder.abs("app"), "placed.apk"), ANDROID_PACKAGE, 1_001_000, "1.1.0")
  await apps.lookPlaced()
  const wayIn = createWayIn({
    clock: systemClock,
    timer: systemTimer,
    interfaces: () => networkInterfaces(),
    // The way in brings its own copy of the storage's types; at run time it is the same.
    storage: storage as never,
    appFile: () => apps.appFile(),
    tell: () => {},
    server: { name: () => "attic-box", version: "1.0.1", machine: "linux" },
    androidPackage: ANDROID_PACKAGE,
    port: 0,
    bindHost: "127.0.0.1",
    adminSocketPath: null,
    openLive: () => ({ frame: () => {}, closed: () => {} }),
    judgeSource: () => true,
  })
  const st = await wayIn.start()
  t.after(() => wayIn.stop(4110))
  assert.equal(st.kind, "on")
  const get = (headers: Record<string, string> = {}) =>
    new Promise<{ status?: number; type?: string; body: Buffer }>((resolve, reject) => {
      request({ host: "127.0.0.1", port: (st as { port: number }).port, path: "/v1/app.apk", headers, rejectUnauthorized: false }, (res) => {
        const all: Buffer[] = []
        res.on("data", (b: Buffer) => all.push(b)).on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(all) }))
      }).on("error", reject).end()
    })
  const whole = await get()
  assert.deepEqual([whole.status, whole.type], [200, "application/vnd.android.package-archive"])
  const sha = createHash("sha256").update(whole.body).digest("hex")
  assert.equal(sha, apps.offer()!.sha256)
  const part = await get({ range: "bytes=10-19", "if-range": `"${sha}"` })
  assert.deepEqual([part.status, part.body], [206, whole.body.subarray(10, 20)])
})
