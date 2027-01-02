/** The tries of the build service, each step on a made-up system (systems.ts): that they come to their end where all is well, and stop where it isn't. */
import assert from "node:assert/strict"
import { mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { buildAppImage } from "../src/appimage.ts"
import { buildDeb } from "../src/deb.ts"
import { buildMac } from "../src/mac.ts"
import { buildMsi } from "../src/msi.ts"
import { buildRpm } from "../src/rpm.ts"
import { Eyes, makeEyes } from "../try/eyes.ts"
import { flow, type Place } from "../try/flow.ts"
import { onLinux } from "../try/linux.ts"
import { onMac } from "../try/mac.ts"
import { onWindows } from "../try/windows.ts"
import { given, HERE, place, ran, standInRuntime } from "./kit.ts"
import { substitutes } from "./stand-ins.ts"
import { MadeUpLinux, MadeUpMac, MadeUpWindows, type MadeUpApp } from "./systems.ts"

const at = place("try")
substitutes(at, "rpmbuild", "rpm2cpio", "ditto", "codesign", "xcrun", "hdiutil", "candle.exe", "light.exe")
delete process.env.WIX
const jar = makeEyes(at)
const both = <T>(name: string, make: (version: string, folder: string) => T): [T, T] => [make("1.0.0", join(at, name, "a")), make("1.1.0", join(at, name, "b"))]
const apps: MadeUpApp[] = []
after(() => apps.forEach((a) => a.end()))

const ALL = [
  "the older app has the links", "installed", "installing leaves keys and settings as they were", "it starts", "once started, links are its own", "TS-30 a link is asked about",
  "TS-31 Enter alone answers nothing", "the older app didn't get it", "the key is where it was", "updated from 1.0.0 to 1.1.0", "CS-6 TS-123 an update leaves keys and settings as they were",
  "and the links", "a link starts it", "removed", "CS-6 TS-123 removing leaves keys and settings as they were", "the older app has the links again", "and they open it",
].map((l) => `holds: ${l}`)

async function through(name: string, packages: [string, string], of: (eyes: Eyes, work: string) => { place: Place; app: MadeUpApp }, app = ""): Promise<string[]> {
  const work = join(at, name, "work")
  mkdirSync(work, { recursive: true })
  const eyes = new Eyes(work, jar)
  const system = of(eyes, work)
  apps.push(system.app)
  system.app.broken = app as MadeUpApp["broken"]
  const lines: string[] = []
  await flow(system.place, eyes, ...packages, (l) => lines.push(l))
  return lines
}
const linux = (name: string, kind: "apt" | "dnf" | "zypper", seen: MadeUpLinux[] = []) => (eyes: Eyes) => {
  const [root, home] = [join(at, name, "root"), join(at, name, "root/home/priya")]
  mkdirSync(home, { recursive: true })
  const h = new MadeUpLinux(root, home, kind)
  seen.push(h)
  return { place: onLinux(h, eyes, ":7", root, home), app: h.app }
}

test("T-9.7 CS-6 .deb, .rpm and AppImage beside the older app, by the programs of each system", async () => {
  assert.deepEqual(await through("deb", both("deb", (v, f) => buildDeb(given(f, "linux", "x86_64", v))), linux("deb", "apt")), ALL)
  const rpms = both("rpm", (v, f) => buildRpm(given(f, "linux", "x86_64", v)))
  assert.deepEqual(await through("rpm", rpms, linux("rpm", "dnf")), ALL)
  const seen: MadeUpLinux[] = []
  assert.deepEqual(await through("suse", rpms, linux("suse", "zypper", seen)), ALL)
  assert.ok(seen[0]!.calls.some((c) => c.join(" ").startsWith("zypper --non-interactive --no-gpg-checks install --allow-unsigned-rpm /")))
  const runtime = standInRuntime(at)
  const images = both("image", (v, f) => buildAppImage({ ...given(f, "linux", "x86_64", v), try: true, runtime }))
  assert.deepEqual(await through("image", images, linux("image", "apt")), ALL)
})

test("T-9.7 CS-6 a Mac: out of the disk image into Applications, beside the older app", async () => {
  const images = both("mac", (v, f) => buildMac(given(f, "mac", "arm64", v), {}).file)
  let mac: MadeUpMac
  const lines = await through("mac", images, (eyes, work) => {
    const applications = join(at, "mac/Applications")
    mkdirSync(applications)
    mac = new MadeUpMac(applications)
    return { place: onMac(mac, eyes, work, join(at, "mac/home"), applications), app: mac.app }
  })
  assert.deepEqual(lines, ALL)
  assert.equal(mac!.calls.filter((c) => c[0] === "hdiutil" && c[1] === "detach").length, 2)
})

test("T-9.7 CS-6 Windows: the installer without a window, beside the older app", async () => {
  const msis = both("windows", (v, f) => buildMsi(given(f, "windows", "x86_64", v), {}).file)
  const lines = await through("windows", msis, (eyes, work) => {
    const w = new MadeUpWindows(join(at, "windows/local"))
    return { place: onWindows(w, eyes, work, w.local), app: w.app }
  })
  assert.deepEqual(lines, [...ALL.slice(0, 3), "holds: installing gives it the links", ...ALL.slice(3)])
})

test("TS-31 CS-6 a try stops where something isn't so: Enter that pairs, keys that are gone after an update or a removal, links that stay taken", async () => {
  const packages = both("bad", (v, f) => buildDeb(given(f, "linux", "x86_64", v)))
  await assert.rejects(through("pairs", packages, linux("pairs", "apt"), "pairs"), /not so: TS-31 Enter alone answers nothing/)
  const spoiled = (name: string, change: (p: Place) => void) => through(name, packages, (eyes) => {
    const made = linux(name, "apt")(eyes)
    change(made.place)
    return made
  })
  await assert.rejects(spoiled("updates", (p) => {
    const install = p.install
    let n = 0
    p.install = (f) => { install(f); if (++n === 2) writeFileSync(join(p.data, "keys/made-up"), "another\n") }
  }), /not so: CS-6 TS-123 an update leaves keys/)
  await assert.rejects(spoiled("removes", (p) => {
    const remove = p.remove
    p.remove = () => { remove(); rmSync(p.data, { recursive: true }); mkdirSync(p.data) }
  }), /not so: CS-6 TS-123 removing leaves keys/)
  await assert.rejects(spoiled("late", (p) => {
    const links = p.links
    p.links = () => (links() === "ours" ? "nobody" : links())
  }), /not once started, links are its own within 30 s/)
})

test("it runs only on a computer that is thrown away, and only with two packages for this system", () => {
  const go = (args: string[], env: Record<string, string> = {}) => ran(process.execPath, [join(HERE, "try/try.ts"), ...args], env)
  assert.deepEqual([go([]).code, go(["a.deb"]).code, go(["a.msi", "b.msi"]).code, go(["a.deb", "b.deb", "--what"]).code], [64, 64, 64, 64])
  const r = go(["a.deb", "b.deb"])
  assert.equal(r.code, 64)
  assert.match(r.out, /only for a computer that is thrown away/)
  assert.equal(ran("sh", ["-n", join(HERE, "try/container.sh")]).code, 0)
  assert.equal(ran("sh", [join(HERE, "try/container.sh"), "debian:11"]).code, 64)
})
