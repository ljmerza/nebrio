/** The Debian package, in throwaway roots: a dpkg with books of its own, two people's folders, and the older app. */
import assert from "node:assert/strict"
import { copyFileSync, existsSync, readFileSync, rmSync, truncateSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { buildDeb, scripts } from "../src/deb.ts"
import { everything } from "../src/files.ts"
import { Computer, given, HERE, MAKER, must, OLDER, olderFiles, picture, place, put, ran, well } from "./kit.ts"

const at = place("deb")
const older = given(join(at, "older"), "linux", "x86_64", "1.0.0")
const newer = given(join(at, "newer"), "linux", "x86_64", "1.1.0")
const [deb300, deb310] = [buildDeb(older), buildDeb(newer)] as [string, string]
const NEEDS = ["libc6"]

/** One person with pairings and keys in a file, one who starts it with the computer, and the older app's data. */
function people(root: string): void {
  put(join(root, "home/priya/.local/share/nebrio-desktop/keys/keys.json"), '{ "made": "up" }\n', 0o600)
  put(join(root, "home/priya/.local/share/nebrio-desktop/files/servers.json"), "[]\n", 0o600)
  put(join(root, "home/priya/.config/nebrio-client/settings.json"), "{}\n", 0o600)
  put(join(root, "home/jonas/.config/autostart/nebrio-desktop.desktop"), "[Desktop Entry]\nTryExec=/opt/nebrio-desktop/bin/nebrio-desktop\n")
  put(join(root, "home/jonas/.claude/settings.json"), "{}\n", 0o600)
}
function computer(name: string): Computer {
  const c = new Computer(join(at, name))
  people(c.root)
  for (const p of NEEDS) c.has(p, "2.31-13")
  return c
}

test("TS-123 CS-6 T-9.7 installed, brought up to date and removed beside the older app: keys, people's folders and the older app are the same before and after", () => {
  const c = computer("whole")
  c.has(OLDER.name, "2.9.0", olderFiles(`/opt/${OLDER.name}/bin/older`))
  const before = c.picture()
  const homes = picture(join(c.root, "home"))
  const first = well(c.dpkg("--install", deb300))
  assert.match(first, /Nebrio 1\.0\.0 is here/)
  assert.match(first, /takes the pairing links from then on/)
  const came = Object.keys(c.picture()).filter((p) => !(p in before))
  assert.deepEqual(came.filter((p) => !/^(opt\/nebrio-desktop(\/.*)?|usr\/share\/(applications\/nebrio-desktop\.desktop|doc|doc\/nebrio-desktop(\/.*)?|icons(\/hicolor(\/512x512(\/apps(\/nebrio-desktop\.png)?)?)?)?))$/.test(p)), [])
  assert.equal(well(c.dpkg("--verify", "nebrio-desktop")), "")
  assert.deepEqual(picture(join(c.root, "home")), homes)

  const next = well(c.dpkg("--install", deb310))
  assert.match(next, /Pairings, keys and settings are all there\.\nIs Nebrio open\? It becomes the new one/)
  assert.doesNotMatch(next, /Start it once/)
  assert.match(readFileSync(join(c.root, "opt/nebrio-desktop/lib/app/nebrio-desktop.cfg"), "utf8"), /1\.1\.0/)
  assert.deepEqual(picture(join(c.root, "home")), homes)

  const gone = well(c.dpkg("--remove", "nebrio-desktop"))
  assert.match(gone, /~\/\.local\/share\/nebrio-desktop   pairings and settings/)
  assert.match(gone, /secret-tool clear service nebrio-desktop/)
  assert.deepEqual(c.picture(), before)
  well(c.dpkg("--purge", "nebrio-desktop"))
  assert.deepEqual(c.picture(), before)
})

test("a Linux without menus, keychain or any desktop program takes it all the same", () => {
  const c = computer("bare")
  assert.ok(!existsSync(join(c.root, "usr/share/applications")))
  well(c.dpkg("--install", deb300))
  well(c.dpkg("--remove", "nebrio-desktop"))
  const depends = must("dpkg-deb", ["--field", deb300, "Depends"])
  assert.equal(depends.trim(), "libc6 (>= 2.17)")
  assert.match(must("dpkg-deb", ["--field", deb300, "Recommends"]), /gnome-keyring \| kwalletmanager \| keepassxc.*libsecret-tools/)
})

test("TS-123 half a package puts nothing in, and nothing of it is anybody's but root's to write", () => {
  const c = computer("half")
  const before = c.picture()
  const size = readFileSync(deb300).length
  for (const part of [1, size >> 2, size >> 1, size - 1]) {
    const half = join(at, `half-${part}.deb`)
    copyFileSync(deb300, half)
    truncateSync(half, part)
    assert.notEqual(c.dpkg("--install", half).code, 0, `${part} bytes`)
    assert.deepEqual(c.picture(), before, `${part} bytes`)
  }
  const list = must("dpkg-deb", ["--contents", deb300]).trim().split("\n")
  assert.deepEqual(list.filter((l) => !/^(d|-|l)rw[x-]r-[x-]r-[x-] root\/root |^lrwxrwxrwx root\/root /.test(l)), [])
})

test("TS-123 its scripts only speak: no program is started, in every shell, and they are quiet for what isn't theirs to tell", () => {
  const home = join(at, "speaks")
  put(join(home, ".bashrc"), "# mine\n")
  const before = picture(home)
  const made = join(at, "control")
  must("dpkg-deb", ["--control", deb300, made])
  assert.deepEqual(everything(made).map((f) => f.slice(made.length + 1)), ["control", "md5sums", "postinst", "postrm"])
  for (const name of Object.keys(scripts("1.0.0"))) for (const [shell, ...first] of [["/usr/bin/dash"], ["/usr/bin/bash", "--posix"], ["/usr/bin/busybox", "sh"]] as [string, ...string[]][]) {
    const told = (...words: string[]): string => well(ran(shell, [...first, join(made, name), ...words], { PATH: "/nowhere", HOME: home }, home))
    if (name === "postinst") {
      assert.match(told("configure", ""), /Start it once/)
      assert.match(told("configure", "1.0.0"), /when you end it and open it again/)
      for (const w of [["abort-upgrade", "1.0.0"], ["abort-remove"], ["triggered", "x"]]) assert.equal(told(...w), "")
    } else {
      assert.match(told("remove"), /is gone from this computer/)
      for (const w of [["purge"], ["upgrade", "1.1.0"], ["failed-upgrade", "1.0.0"], ["disappear", "x", "1"]]) assert.equal(told(...w), "")
    }
  }
  assert.deepEqual(picture(home), before)
})

test("its name, version, maker and processor; the same input gives the same file; nothing that is there is overwritten", () => {
  assert.match(deb300, /\/nebrio-desktop-1\.0\.0-linux-x86_64\.deb$/)
  const field = (deb: string, f: string): string => must("dpkg-deb", ["--field", deb, f]).trim()
  assert.deepEqual(["Package", "Version", "Architecture", "Maintainer"].map((f) => field(deb300, f)), ["nebrio-desktop", "1.0.0", "amd64", MAKER])
  assert.deepEqual(field(deb300, "Description").split("\n").filter((l) => l.length >= 80), [], "a plain terminal shows each line whole")
  assert.throws(() => buildDeb(older), /is there already/)
  const arm = buildDeb(given(join(at, "arm"), "linux", "arm64"))
  assert.match(arm, /-linux-arm64\.deb$/)
  assert.equal(field(arm, "Architecture"), "arm64")
  const first = readFileSync(deb300)
  rmSync(deb300)
  assert.deepEqual(readFileSync(buildDeb(older)), first)
  assert.ok(!everything(older.out).some((f) => f.includes(".building-")), "nothing half is left")
})

test("the entry and the page: links are taken, the licences are the notices', and what a person types is what there is", () => {
  const root = join(at, "looked-at")
  must("dpkg-deb", ["--extract", deb300, root])
  const entry = join(root, "usr/share/applications/nebrio-desktop.desktop")
  assert.equal(well(ran("desktop-file-validate", [entry])), "")
  assert.match(readFileSync(entry, "utf8"), /^Exec=\/opt\/nebrio-desktop\/bin\/nebrio-desktop %u$/m)
  assert.match(readFileSync(entry, "utf8"), /^Comment=Where your coding agents find you when they need a decision$/m)
  assert.match(readFileSync(entry, "utf8"), /^MimeType=x-scheme-handler\/nebrio;$/m)
  const page = readFileSync(join(root, "usr/share/doc/nebrio-desktop/README.Debian"), "utf8")
  assert.match(page, /Nebrio isn't made by, or connected with, Anthropic or OpenAI/)
  assert.match(page, /sudo apt install \.\/nebrio-desktop-<version>-linux-x86_64\.deb/)
  // The licences stand in one place, the notices; the link leads there.
  assert.equal(readFileSync(join(root, "usr/share/doc/nebrio-desktop/copyright"), "utf8"), "made up for nebrio-desktop-linux-x86_64-deb\n")
  assert.doesNotMatch(readFileSync(join(HERE, "src/deb.ts"), "utf8"), /Licen[cs]e:/)
  for (const f of ["bin/nebrio-desktop", "lib/app/nebrio-desktop.cfg", "lib/runtime/legal/java.base/LICENSE"]) assert.ok(existsSync(join(root, "opt/nebrio-desktop", f)), f)
})

test("a release stops without a maker, the notices, the version's file or for a stranger's file; a try says it and goes on", () => {
  const g = given(join(at, "stops"), "linux")
  assert.throws(() => buildDeb({ ...g, maintainer: "" }), /maker\.json names nobody/)
  const { notices: _, ...without } = g
  assert.throws(() => buildDeb(without), /no notices/)
  const { versionFile: __, ...unnumbered } = g
  assert.throws(() => buildDeb(unnumbered), /--version-file/)
  assert.throws(() => buildDeb({ ...g, versionFile: put(join(at, "stops/other.json"), '{ "version": "1.0.1" }') }), /says 1\.0\.1, and the app says 1\.0\.0/)
  put(join(g.app, "lib/app/STRANGER"), "x")
  assert.throws(() => buildDeb(g), /don't account for everything/)
  assert.ok(g.lines.includes("wrong: STRANGER: nobody accounts for it"))
  assert.deepEqual(everything(g.out), [])
  const tried = buildDeb({ ...without, try: true, maintainer: "" })
  assert.match(tried, /nebrio-desktop-1\.0\.0-try-linux/)
  assert.equal(must("dpkg-deb", ["--field", tried, "Version"]).trim(), "1.0.0~try")
  assert.equal(g.lines.filter((l) => l.startsWith("before a release: ")).length, 2)
})
