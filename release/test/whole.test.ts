/** The whole action, twice into a throwaway repository: the first release, and one after it. Then a server and an older program meet what went out. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { after, before, describe, test } from "node:test"
import { readApk } from "../../server/upkeep/src/upkeep/apk.ts"
import { olderNames } from "../src/files.ts"
import { NUMBER, REPOSITORY } from "./code-host.ts"
import { MAC_SECRETS, ofRelease, place, RUN, SHA, told, WINDOWS_SECRETS, world, type Run, type World } from "./world.ts"

type Upkeep = typeof import("../../server/upkeep/src/upkeep/self-update.ts") & typeof import("../../server/upkeep/src/upkeep/releases.ts") & typeof import("../../server/upkeep/src/upkeep/release-notes.ts") & typeof import("../../server/upkeep/src/upkeep/app-offer.ts")
type Storage = typeof import("../../server/storage/src/index.ts")

/** DESIGN §11.2, written out: whoever changes a name there changes it here. */
const NAMES = (v: string): string[] => [
  `NOTICES-${v}.tar.gz`, "SHA256SUMS", "install-desktop.sh", "install-host.sh",
  `nebrio-desktop-${v}-linux-arm64.AppImage`, `nebrio-desktop-${v}-linux-arm64.deb`, `nebrio-desktop-${v}-linux-arm64.rpm`,
  `nebrio-desktop-${v}-linux-x86_64.AppImage`, `nebrio-desktop-${v}-linux-x86_64.deb`, `nebrio-desktop-${v}-linux-x86_64.rpm`,
  `nebrio-desktop-${v}-mac-arm64.dmg`, `nebrio-desktop-${v}-mac-x86_64.dmg`, `nebrio-desktop-${v}-windows-x86_64.msi`,
  `nebrio-host-${v}-linux-arm64.deb`, `nebrio-host-${v}-linux-x86_64.deb`, `nebrio-host-${v}-mac.pkg`, `nebrio-host-${v}.tar.gz`, `nebrio-phone-${v}.apk`, "nebrio-release.json",
].sort()
const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex")

describe("two releases, one after the other", { timeout: 2 * RUN.timeout }, () => {
  let w: World
  let first: Run
  let second: Run
  let pictureOfFirst = ""
  const ends: (() => void)[] = []
  after(() => ends.reverse().forEach((f) => f()))
  before(async () => {
    w = await world({ after: (f: () => void) => void ends.push(f) } as never)
    w.secrets = { ...w.secrets, ...MAC_SECRETS, ...WINDOWS_SECRETS }
    // The older program's releases are in the same repository, with higher numbers. They count for nothing.
    w.host.was("v2.9.4", { "nebrio-v2.9.4.json": Buffer.from("{}"), "nebrio-v2.9.4.apk": Buffer.from("old") })
    first = await w.run()
    pictureOfFirst = w.host.picture()
    w.next("1.1.0", "Plums.\n\n<img src=x onerror=alert(1)> **stay** text.\n")
    second = await w.run()
  }, { timeout: 2 * RUN.timeout })

  /** An installed server of a release that went out: its own archive unpacked, its own code. */
  async function server(of: number, o: { fetch?: typeof fetch; proofMs?: number } = {}) {
    const at = place({ after: (f) => void ends.push(f as () => void) }, "server")
    const { manifest, file } = ofRelease(w, of)
    const install = join(at, "install")
    mkdirSync(install)
    writeFileSync(join(at, "a.tar.gz"), file(`nebrio-host-${manifest.version}.tar.gz`))
    execFileSync("tar", ["-xzf", join(at, "a.tar.gz"), "-C", install])
    cpSync(join(install, `nebrio-host-${manifest.version}`), join(install, manifest.version), { recursive: true })
    symlinkSync(join(install, manifest.version), join(install, "current"))
    const asked: string[] = []
    /** The made-up code host under the real one's names. */
    const lead = (async (input: string | URL | Request, init?: RequestInit) => {
      asked.push(String(input))
      const u = new URL(String(input))
      return fetch(`${w.host.url}/${u.hostname}${u.pathname}${u.search}`, init)
    }) as typeof fetch
    const start = async () => {
      const root = realpathSync(join(install, "current"))
      const from = <T>(path: string): Promise<T> => import(pathToFileURL(join(root, path)).href) as Promise<T>
      const parts = ["self-update", "releases", "release-notes", "app-offer"].map((n) => from<Partial<Upkeep>>(`server/upkeep/src/upkeep/${n}.ts`))
      const upkeep = Object.assign({}, ...(await Promise.all(parts))) as Upkeep
      const storage = await from<Storage>("server/storage/src/index.ts")
      const opened = await storage.openServerStorage({ root: join(at, "state"), disk: storage.realDisk, clock: { now: () => Date.now() }, notify: () => {}, settings: { projectsFolder: join(at, "projects"), phoneWayIn: false } })
      assert.ok(opened.ok)
      const timer = { after: (ms: number, f: () => void) => { const t = setTimeout(f, ms); t.unref(); return () => clearTimeout(t) } }
      // Its own setting, as it was packed.
      const address = upkeep.releaseAddress(join(root, "server/upkeep/releases.json"))
      assert.deepEqual(address, { repository: REPOSITORY, number: NUMBER })
      const source = upkeep.githubReleases(address, { fetch: o.fetch ?? lead })
      let restarts = 0
      const { version } = JSON.parse(readFileSync(join(root, "version.json"), "utf8")) as { version: string }
      const su = new upkeep.SelfUpdate({ storage: opened.storage, clock: { now: () => Date.now() }, timer, install: { kind: "service", root: install, version, restart: [] }, proofMs: o.proofMs ?? 5_000, releases: source, restartNow: () => void restarts++, look: () => {} })
      await su.start()
      ends.push(() => su.stop())
      return { version, su, source, upkeep, timer, storage: opened.storage, restarts: () => restarts, look: async () => { if (su.looks()) await su.take(await source.latest()) } }
    }
    return { install, asked, start }
  }

  test("everything of DESIGN §11.2 went out, both times, under one number", () => {
    assert.equal(first.publishedNow, 1, told(first))
    assert.equal(second.publishedNow, 1, told(second))
    for (const [n, v, code] of [[-2, "1.0.0", 1_000_000], [-1, "1.1.0", 1_001_000]] as const) {
      const r = ofRelease(w, n)
      assert.deepEqual(r.names, NAMES(v))
      assert.equal(r.manifest.version, v)
      assert.equal(r.manifest.versionCode, code)
      assert.deepEqual(r.manifest.leftOut, [])
      assert.deepEqual(r.manifest.unsigned, [])
      assert.equal(w.host.published.at(n)!.tag, `v${v}`)
      assert.equal(w.host.published.at(n)!.commit, SHA)
      // The list and the sums say what the files are.
      assert.deepEqual(r.manifest.files.map((f) => f.name).sort(), NAMES(v).filter((x) => x !== "SHA256SUMS" && x !== "nebrio-release.json"))
      for (const f of r.manifest.files) assert.deepEqual([f.name, f.size, f.sha256], [f.name, r.file(f.name).length, sha(r.file(f.name))])
      assert.equal(r.file("SHA256SUMS").toString(), r.manifest.files.map((f) => `${f.sha256}  ${f.name}\n`).join(""))
    }
  })

  test("nothing that was published is changed by a later release", () => {
    const now = JSON.parse(w.host.picture()) as unknown[]
    const then = JSON.parse(pictureOfFirst) as unknown[]
    assert.equal(then.length, 2)
    assert.deepEqual(now.slice(0, 2), then)
  })

  test("CS-49: the phone app is Nebrio, has a higher code each time, and carries the certificate the owner named; the new one was put over the one before", async (t) => {
    const at = place(t, "apk")
    let code = 0
    for (const n of [-2, -1]) {
      const { manifest, file } = ofRelease(w, n)
      const name = `nebrio-phone-${manifest.version}.apk`
      writeFileSync(join(at, name), file(name))
      const facts = await readApk(join(at, name), "nebrio.phone.app")
      assert.deepEqual(facts, { package: "io.github.ljmerza.nebrio", versionCode: manifest.versionCode, versionName: manifest.version, marked: true })
      assert.ok(facts.versionCode > code)
      code = facts.versionCode
      const tools = join(w.at, "android/build-tools", readdirSync(join(w.at, "android/build-tools")).at(-1)!)
      const said = execFileSync(join(tools, "apksigner"), ["verify", "--print-certs", join(at, name)], { encoding: "utf8" })
      assert.ok(said.includes(w.keys.certificate))
      assert.ok(execFileSync("unzip", ["-Z1", join(at, name)], { encoding: "utf8" }).includes("assets/notices/NOTICES"))
    }
    const adb = w.marks().filter((m) => m.startsWith("adb install"))
    assert.equal(adb.length, 3)
    assert.match(adb[1]!, /install .*nebrio-phone-1\.0\.0\.apk$/)
    assert.match(adb[2]!, /install -r .*nebrio-phone-1\.1\.0\.apk$/)
  })

  test("CS-49: a server offers phones the new app of the release, and never an older or the same one", async () => {
    const s = await (await server(-2)).start()
    const offers = new s.upkeep.AppOffers({ storage: s.storage, clock: { now: () => Date.now() }, timer: s.timer, androidPackage: "io.github.ljmerza.nebrio", releases: s.source })
    await offers.start()
    await offers.take(await s.source.latest())
    assert.equal(offers.offer()?.version, "1.1.0")
    assert.equal(offers.offer()?.sha256, sha(ofRelease(w).file("nebrio-phone-1.1.0.apk")))
    const before = JSON.stringify(offers.offer())
    // The release before, whole and right as it went out: it is only older.
    const found = await s.source.latest()
    assert.ok(found.kind === "release")
    const app = w.host.published.at(-2)!.assets.find((a) => a.name === "nebrio-phone-1.0.0.apk")!
    const fetched = w.host.asked.length
    await offers.take({ kind: "release", release: { ...found.release, version: "1.0.0", app: { name: app.name, size: app.bytes.length, sha256: sha(app.bytes), id: app.id } } })
    await offers.take(found)
    assert.equal(JSON.stringify(offers.offer()), before)
    assert.equal(w.host.asked.length, fetched, "an app was fetched that no phone should get")
    offers.stop()
  })

  test("CS-51, CS-52, CS-53: a server of the release before updates itself from this one, to exactly what was published, and then takes nothing more", async () => {
    const s = await server(-2)
    const old = await s.start()
    assert.equal(old.version, "1.0.0")
    await old.look()
    assert.equal(old.su.view().failure, undefined)
    assert.equal(old.restarts(), 1)
    old.su.stop()
    const next = await s.start()
    assert.equal(next.version, "1.1.0")
    const { last } = next.su.view()
    assert.deepEqual([last?.from, last?.to], ["1.0.0", "1.1.0"])
    // Over TLS from the code host's own two addresses, and nowhere else.
    assert.ok(s.asked.length > 0 && s.asked.every((a) => /^https:\/\/(api\.github\.com|release-assets\.githubusercontent\.com)\//.test(a)), s.asked.join("\n"))
    // Terminals work without building anything, on both processors.
    for (const p of ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]) assert.ok(readFileSync(join(s.install, "1.1.0/node_modules/node-pty/prebuilds", p, "pty.node")).length > 0)
    await next.look()
    assert.equal(next.restarts(), 0, "the same version was taken once more")
  })

  test("CS-53: when the new version doesn't come up, the one before is put back and says so", async () => {
    const s = await server(-2, { proofMs: 500 })
    const old = await s.start()
    await old.look()
    old.su.stop()
    const current = join(s.install, "current")
    assert.equal(realpathSync(current), realpathSync(join(s.install, "1.1.0")))
    // Nobody starts it. The guard is a program of its own and looks by the real clock.
    for (let n = 0; n < 200 && realpathSync(current) !== realpathSync(join(s.install, "1.0.0")); n++) await new Promise((d) => setTimeout(d, 100))
    const again = await s.start()
    assert.equal(again.version, "1.0.0")
    assert.equal(again.su.view().failure?.why, "did_not_start")
  })

  test("CS-51, TS-120: a file that isn't the one the release names isn't used, and the server goes on as it is", async () => {
    const archive = w.host.published.at(-1)!.assets.find((a) => a.name === "nebrio-host-1.1.0.tar.gz")!
    const right = archive.bytes
    try {
      archive.bytes = Buffer.from(right)
      // The byte that names the system it was packed on: the same length, and it unpacks as before, so nothing but the fingerprint tells.
      archive.bytes[9]! ^= 1
      const s = await server(-2)
      const old = await s.start()
      await old.look()
      assert.equal(old.su.view().failure?.why, "bad_release")
      assert.equal(old.restarts(), 0)
      assert.equal(realpathSync(join(s.install, "current")), realpathSync(join(s.install, "1.0.0")))
    } finally {
      archive.bytes = right
    }
  })

  test("CS-54: with self-update off a server asks for no release", async () => {
    const s = await server(-2)
    const old = await s.start()
    assert.deepEqual(await old.su.setSwitch(false), { already: false })
    await old.look()
    assert.deepEqual(s.asked, [])
    assert.equal(old.restarts(), 0)
  })

  test("TS-124: when another repository answers under the name, a server takes nothing from it", async () => {
    const other = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(input))
      const r = await fetch(`${w.host.url}/${u.hostname}${u.pathname}${u.search}`, init)
      return u.pathname === `/repos/${REPOSITORY}` ? new Response(JSON.stringify({ id: NUMBER + 1, full_name: REPOSITORY })) : r
    }) as typeof fetch
    const old = await (await server(-2, { fetch: other })).start()
    await old.look()
    assert.equal(old.restarts(), 0)
    assert.equal(old.su.view().failure?.why, "bad_release")
  })

  test("NS-26: release.notes shows this release's notes as the text they are, from the release itself", async () => {
    const s = await server(-2)
    const old = await s.start()
    const notes = new old.upkeep.ReleaseNotes({ folder: old.storage.folder, source: old.source, clock: { now: () => Date.now() }, timer: old.timer })
    const all = await notes.read("server", "0.9.0")
    assert.deepEqual(all.notes.map((n) => [n.version, n.cut]), [["1.1.0", false], ["1.0.0", false]])
    assert.equal(all.notes[0]!.markdown.trim(), "Plums.\n\n<img src=x onerror=alert(1)> **stay** text.")
    assert.equal(all.unavailable, undefined)
    assert.ok(s.asked.every((a) => a.startsWith("https://api.github.com/")))
  })

  /** The older server's updater: it looks at the newest release for files of these names. */
  const older = (): string[] => {
    const newest = w.host.published.filter((r) => r.latest).at(-1)!
    return newest.assets.map((a) => a.name).filter((n) => olderNames(newest.tag).includes(n))
  }
  test("T-9.4: the older program's updater looks at the newest release and finds nothing to take", () => {
    assert.equal(w.host.published.filter((r) => r.latest).at(-1)!.tag, "v1.1.0")
    assert.deepEqual(older(), [])
    // The same look does find what is meant for it.
    const fake = w.host.was("v9.0.0", { "nebrio-v9.0.0.apk": Buffer.from("x"), "nebrio-server-v9.0.0-linux.tar.gz": Buffer.from("x") })
    try {
      assert.equal(older().length, 2)
    } finally {
      w.host.releases.splice(w.host.releases.indexOf(fake), 1)
    }
  })

  test("the tries the action makes by itself were made: the old server's update, both installers, every package", () => {
    assert.match(first.log("whole"), /A server 0\.0\.1 updated itself to 1\.0\.0, and the older program finds nothing/)
    assert.match(second.log("whole"), /A server 1\.0\.0 updated itself to 1\.1\.0, and the older program finds nothing/)
    assert.match(second.log("whole"), /install-host\.sh passed/)
    assert.match(second.log("whole"), /install-desktop\.sh passed/)
    const tried = [...second.log("try-packages").matchAll(/^(\S+) passed on (\S+)$/gm)].map((m) => `${m[1]}@${m[2]}`)
    assert.equal(tried.length, 13)
    assert.equal(new Set(tried).size, 13)
  })

  test("the keys are only in the jobs that sign, and only the last job may write", () => {
    const secrets = Object.values(w.secrets)
    for (const j of [...first.jobs, ...second.jobs]) {
      const has = j.env.some((e) => Object.values(e).some((v) => secrets.includes(v)))
      assert.equal(has, ["sign-mac", "sign-phone", "sign-windows"].includes(j.job), j.job)
      assert.equal(j.env.some((e) => Object.values(e).includes("made-up-token-that-writes")), j.job === "publish", j.job)
      for (const s of secrets) assert.ok(!j.log.includes(s), `${j.job} wrote a secret into its log`)
    }
  })
})
