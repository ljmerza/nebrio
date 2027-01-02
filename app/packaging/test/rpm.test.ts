/** The RPM, on a stand-in for `rpmbuild` that reads the spec (stand-ins.ts); no RPM can be made or opened here. `try/linux.ts` does it with the real ones. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { buildDeb } from "../src/deb.ts"
import { buildRpm, licenceOf } from "../src/rpm.ts"
import { given, MAKER, must, picture, place, put, ran, well } from "./kit.ts"
import { substitutes } from "./stand-ins.ts"

const at = place("rpm")
const tools = substitutes(at, "rpmbuild", "rpm2cpio")
interface Made { tags: [string, string][]; macros: Record<string, string>; target: string; about: string; post: string; postun: string; epoch: string }
const last = (): Made => JSON.parse(tools.read("rpm.json")) as Made
const g = given(join(at, "a"), "linux")
const rpm = buildRpm(g)
const made = last()
const of = (tag: string): string[] => made.tags.filter(([n]) => n === tag).map(([, v]) => v)

test("its name, version, maker and processor; what it needs is what its files need, and a keychain is only recommended", () => {
  assert.match(rpm, /\/nebrio-desktop-1\.0\.0-linux-x86_64\.rpm$/)
  assert.deepEqual([of("Name"), of("Version"), of("Release"), of("Packager"), made.target], [["nebrio-desktop"], ["1.0.0"], ["1"], [MAKER], "x86_64-linux"])
  assert.deepEqual(of("Requires"), ["libc.so.6()(64bit)", "libc.so.6(GLIBC_2.17)(64bit)"])
  assert.deepEqual(of("AutoReqProv"), ["no"])
  assert.deepEqual(of("Recommends"), ["/usr/bin/notify-send", "/usr/bin/secret-tool", "/usr/bin/xdg-mime"])
  assert.equal(made.epoch, String(g.date))
  assert.match(made.about, /isn't made by, or connected with, Anthropic or OpenAI/)
  buildRpm(given(join(at, "arm"), "linux", "arm64"))
  assert.equal(last().target, "aarch64-linux")
})

test("it puts the same on a computer as the Debian package, but for its page", () => {
  const [a, b] = [join(at, "from-rpm"), join(at, "from-deb")]
  must("mkdir", [a])
  must("sh", ["-c", 'rpm2cpio "$1" | cpio --extract --make-directories --quiet', "sh", rpm], { cwd: a })
  must("dpkg-deb", ["--extract", buildDeb(g), b])
  const app = (root: string) => Object.fromEntries(Object.entries(picture(root)).filter(([p, what]) => !p.includes("/resources/notices") && !p.startsWith("usr/share/doc/") && (p.startsWith("opt/") || !what.endsWith("folder"))))
  assert.deepEqual(app(a), app(b))
  assert.deepEqual(readdirSync(join(a, "usr/share/doc/nebrio-desktop")), ["NOTICES", "README"])
  assert.equal(readFileSync(join(a, "usr/share/doc/nebrio-desktop/NOTICES"), "utf8"), "made up for nebrio-desktop-linux-x86_64-rpm\n")
  assert.match(readFileSync(join(a, "usr/share/doc/nebrio-desktop/README"), "utf8"), /sudo dnf install \.\/nebrio-desktop-<version>-linux-x86_64\.rpm/)
})

test("TS-123 CS-6 its scripts only speak: no program is started and nobody's folder touched, and an update isn't taken for a removal", () => {
  const home = join(at, "home")
  put(join(home, ".local/share/nebrio-desktop/keys/keys.json"), "{}", 0o600)
  const before = picture(home)
  const told = (script: string, n: string): string => well(ran("/usr/bin/bash", ["--posix", "-c", script, "sh", n], { PATH: "/nowhere", HOME: home }, home))
  assert.match(told(made.post, "1"), /Nebrio 1\.0\.0 is here[^]*Start it once/)
  assert.match(told(made.post, "2"), /Pairings, keys and settings are all there/)
  assert.doesNotMatch(told(made.post, "2"), /Start it once/)
  assert.match(told(made.postun, "0"), /is gone from this computer[^]*rm -r ~\/\.local\/share\/nebrio-desktop/)
  assert.equal(told(made.postun, "1"), "")
  assert.deepEqual(picture(home), before)
})

test("the package names the licence that its notices name, and claims none without them", () => {
  assert.equal(of("License")[0], "Not named: made without its notices")
  const notices = join(at, "with-licence")
  put(join(notices, "own-licence.json"), '{ "name": "MIT" }')
  assert.equal(licenceOf(notices), "MIT")
  assert.equal(licenceOf(undefined), "Not named: made without its notices")
})

test("a try says what it is and is older than its release; a failing rpmbuild leaves nothing", () => {
  const t = given(join(at, "t"), "linux")
  assert.match(buildRpm({ ...t, try: true }), /-1\.0\.0-try-linux-/)
  assert.deepEqual(last().tags.find(([n]) => n === "Release"), ["Release", "0.try"])
  rmSync(join(tools.bin, "rpmbuild"))
  put(join(tools.bin, "rpmbuild"), "#!/bin/sh\necho 'no space left' >&2\nexit 1\n", 0o755)
  assert.throws(() => buildRpm(given(join(at, "u"), "linux")), /rpmbuild failed: no space left/)
  assert.deepEqual(readdirSync(join(at, "u/out")), [])
  assert.ok(existsSync(rpm))
})
