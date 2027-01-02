/** The app by one line, and taking it off again. */
import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { World, type Shell, type WorldOptions } from "./world.ts"

const LIMIT = { timeout: 180_000 }
const lib = (world: World): string => join(world.home, ".local/lib/nebrio-desktop")
const entry = (world: World): string => join(world.home, ".local/share/applications/nebrio-desktop.desktop")

function desktop(t: TestContext, options: WorldOptions = {}): World {
  const world = new World(t, options)
  world.release({ desktop: true })
  // Which program opens which links, as the desktop keeps it.
  world.standIn("xdg-mime", `case "$1 $2" in "query default") cat "$TRY/opens" 2>/dev/null ;; "default "*) echo "$2" >"$TRY/opens" ;; *) exit 97 ;; esac`)
  return world
}

const opens = (world: World): string => (existsSync(join(world.root, "opens")) ? readFileSync(join(world.root, "opens"), "utf8").trim() : "")

for (const [shell, busybox] of [["dash", false], ["bash", false], ["busybox", true]] satisfies [Shell, boolean][]) {
  test(`Linux: installed for the user, without rights and without Node (${shell})`, LIMIT, async (t) => {
    const world = desktop(t, { busybox })
    const result = await world.run("install-desktop.sh", ["--yes"], shell)
    assert.equal(result.code, 0, result.all)
    assert.equal(readlinkSync(join(lib(world), "current")), "1.0.0")
    assert.match(readFileSync(join(lib(world), "current/AppRun"), "utf8"), /1\.0\.0 x86_64/)
    const text = readFileSync(entry(world), "utf8")
    assert.match(text, /^MimeType=x-scheme-handler\/nebrio;$/m)
    assert.ok(text.includes(`Exec="${lib(world)}/current/AppRun" %u\n`))
    assert.ok(text.includes(`Icon=${lib(world)}/current/nebrio-desktop.png\n`))
    assert.equal(opens(world), "nebrio-desktop.desktop")
    assert.ok(!world.marks.some((mark) => mark.startsWith("sudo")))
    assert.ok(!Object.keys(world.picture()).some((path) => path.includes(".coming")))
  })
}

test("a Linux without desktop menus: it installs all the same and says how links are used", LIMIT, async (t) => {
  const world = desktop(t)
  world.remove("xdg-mime")
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /paste them into it/)
})

test("run again it updates: keys and pairings are untouched, and the version before stays for an app that is open", LIMIT, async (t) => {
  const world = desktop(t)
  await world.run("install-desktop.sh", ["--yes"])
  world.put(".local/share/nebrio-desktop/keys/one", "a key")
  world.flag("processes", `${lib(world)}/1.0.0/AppRun\n`)
  world.release({ version: "1.1.0", desktop: true })
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /The Nebrio app 1\.0\.0 is replaced by 1\.1\.0\. Pairings and settings stay\./)
  assert.match(result.out, /close it and open it again to use the new version/)
  assert.equal(readlinkSync(join(lib(world), "current")), "1.1.0")
  assert.ok(existsSync(join(lib(world), "1.0.0")))
  assert.equal(readFileSync(join(world.home, ".local/share/nebrio-desktop/keys/one"), "utf8"), "a key")
  world.release({ version: "1.2.0", desktop: true })
  await world.run("install-desktop.sh", ["--yes"])
  assert.ok(!existsSync(join(lib(world), "1.0.0")))

  const before = world.picture()
  assert.match((await world.run("install-desktop.sh")).out, /^The Nebrio app 1\.2\.0 is installed already\.$/m)
  world.release({ version: "1.1.0", desktop: true })
  assert.match((await world.run("install-desktop.sh", ["--yes", "--again"])).out, /is newer than 1\.1\.0/)
  assert.deepEqual(world.picture(), before)
})

test("CS-51: a wrong fingerprint, an app that doesn't unpack, a link in its place, a package: nothing is changed", LIMIT, async (t) => {
  const spoil: [(world: World) => void, RegExp][] = [
    [(world) => world.serve("https://release-assets.githubusercontent.com/made-up/1.0.0/nebrio-desktop-1.0.0-linux-x86_64.AppImage", world.appImage("1.0.0", "arm64").padEnd(400)), /Everything is as it was/i],
    [(world) => world.flag("no-extract"), /couldn't be unpacked/],
    [(world) => { mkdirSync(join(world.home, "elsewhere")); mkdirSync(join(world.home, ".local/lib"), { recursive: true }); symlinkSync("../../elsewhere", lib(world)) }, /is a link/],
    [(world) => mkdirSync(join(world.system, "opt/nebrio-desktop"), { recursive: true }), /is here from a package/],
    [(world) => world.flag("free", "1"), /The disk is too full/],
  ]
  for (const [does, says] of spoil) {
    const world = desktop(t)
    does(world)
    const before = world.picture()
    const result = await world.run("install-desktop.sh", ["--yes"])
    assert.equal(result.code, 1, result.all)
    assert.match(result.err, says)
    assert.deepEqual([world.picture(), opens(world)], [before, ""])
  }
})

test("a release that left the package out says why", LIMIT, async (t) => {
  const world = desktop(t)
  world.publish("1.0.0", new Map([["nebrio-phone-1.0.0.apk", Buffer.from("x")]]), [{ name: "nebrio-desktop-1.0.0-linux-x86_64.AppImage", why: "It didn't pass its install test." }])
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.equal(result.err, "Release 1.0.0 has no nebrio-desktop-1.0.0-linux-x86_64.AppImage. It didn't pass its install test. Everything is as it was.\n")
})

test("T-9.7: the older app is told of, with how to remove it; the new one opens the links, and gives them back", LIMIT, async (t) => {
  const world = desktop(t)
  mkdirSync(join(world.system, "opt/nebrio-client"), { recursive: true })
  world.flag("opens", "nebrio-client.desktop\n")
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.match(result.out, /The older app, Nebrio Client, stays beside the new one\. To remove it: sudo apt remove nebrio-client/)
  assert.equal(opens(world), "nebrio-desktop.desktop")
  // Installed again, it doesn't take itself for the one before.
  await world.run("install-desktop.sh", ["--yes", "--again"])
  const off = await world.runText(readFileSync(join(lib(world), "uninstall-desktop.sh"), "utf8"), ["--yes"])
  assert.equal(off.code, 0, off.all)
  assert.equal(opens(world), "nebrio-client.desktop")
})

test("taking it off: says what goes and stays, asks, and leaves what isn't the app's", LIMIT, async (t) => {
  const world = desktop(t)
  world.put(".claude-made-up/settings.json", "the agent's own")
  const before = world.picture()
  await world.run("install-desktop.sh", ["--yes"])
  world.put(".local/share/nebrio-desktop/settings.json", "{}")
  const script = join(lib(world), "uninstall-desktop.sh")
  const installed = world.picture()

  const text = readFileSync(script, "utf8")
  assert.equal((await world.runText(text, ["--look"])).code, 0)
  assert.equal((await world.runText(text)).code, 64)
  assert.equal((await world.runInTerminal({ file: script }, [], [["Take it off? [y/N]", "n\n"]])).code, 1)
  assert.deepEqual(world.picture(), installed)

  const off = await world.runInTerminal({ file: script }, [], [["Take it off? [y/N]", "y\n"]])
  assert.equal(off.code, 0, off.all)
  assert.match(off.out, /This stays:\n.*\.local\/share\/nebrio-desktop.*--forget-everything takes them too/)
  assert.ok(!existsSync(lib(world)) && !existsSync(entry(world)))
  assert.ok(existsSync(join(world.home, ".local/share/nebrio-desktop/settings.json")))
  for (const [path, was] of Object.entries(before)) assert.equal(world.picture()[path], was)
})

test("--forget-everything takes pairings, settings and keys too; what somebody put beside the app stays; nothing goes through a link", LIMIT, async (t) => {
  const world = desktop(t)
  await world.run("install-desktop.sh", ["--yes"])
  world.standIn("secret-tool", "")
  world.put(".local/share/nebrio-desktop/settings.json", "{}")
  const own = world.put("notes.txt", "mine", lib(world))
  const text = readFileSync(join(lib(world), "uninstall-desktop.sh"), "utf8")
  const off = await world.runText(text, ["--yes", "--forget-everything"])
  assert.equal(off.code, 0, off.all)
  assert.ok(!existsSync(join(world.home, ".local/share/nebrio-desktop")))
  assert.ok(world.marks.includes("secret-tool clear service nebrio-desktop"))
  assert.equal(readFileSync(own, "utf8"), "mine")
  assert.match(off.out, /Left, since it holds things that aren't the app's/)

  const linked = desktop(t)
  await linked.run("install-desktop.sh", ["--yes"])
  linked.put("elsewhere/precious", "mine")
  symlinkSync(join(linked.home, "elsewhere"), join(linked.home, ".local/share/nebrio-desktop"))
  symlinkSync(join(linked.home, "elsewhere"), join(lib(linked), "7.40.2"))
  const left = await linked.runText(text, ["--yes", "--forget-everything"])
  assert.match(left.out, /Left: .*nebrio-desktop is a link/)
  assert.ok(existsSync(join(linked.home, "elsewhere/precious")))
})

test("a Mac: into Applications, unsigned is said beforehand, and the one there is replaced whole", LIMIT, async (t) => {
  const world = desktop(t, { system: "mac" })
  const app = join(world.system, "Applications/Nebrio.app")
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /Apple hasn't signed this app\..*\n.*xattr -dr com\.apple\.quarantine .*Nebrio\.app/)
  assert.equal(readFileSync(join(app, "Contents/version"), "utf8"), "1.0.0\n")
  assert.ok(!world.marks.some((mark) => mark.startsWith("sudo")))
  writeFileSync(join(app, "Contents/left-over"), "of the version before")
  world.release({ version: "1.1.0", desktop: true })
  const update = await world.run("install-desktop.sh", ["--yes"])
  assert.match(update.out, /The Nebrio app 1\.0\.0 is replaced by 1\.1\.0/)
  assert.equal(readFileSync(join(app, "Contents/version"), "utf8"), "1.1.0\n")
  assert.ok(!existsSync(join(app, "Contents/left-over")))
  assert.ok(!Object.keys(world.picture()).some((path) => /\.coming|\.was|desktop-install$/.test(path)))
})

test("a Mac whose user may not write to Applications: asked for by itself, with the reason; a no changes nothing", LIMIT, async (t) => {
  const world = desktop(t, { system: "mac" })
  const applications = join(world.system, "Applications")
  world.standIn("sudo", `[ "$1" = -n ] && shift\nchmod u+w "$TRY/system/Applications"; "$@"; code=$?; chmod u-w "$TRY/system/Applications"; exit $code`)
  chmodSync(applications, 0o555)
  const before = world.picture()
  const no = await world.runInTerminal("install-desktop.sh", [], [["Go on?", "y\n"], ["belongs to everybody on this Mac", ""], ["turn comes?", "n\n"]])
  assert.equal(no.code, 1)
  assert.deepEqual(world.picture(), before)
  const yes = await world.runInTerminal("install-desktop.sh", [], [["Go on?", "y\n"], ["turn comes?", "y\n"]])
  assert.equal(yes.code, 0, yes.all)
  // What was agreed to is what was run, to the letter.
  const command = /This needs administrator rights:\n {2}(sudo .*)\n/.exec(yes.all)?.[1] ?? ""
  assert.equal(command.replaceAll("'", ""), world.marks.find((mark) => mark.startsWith("sudo ")))
  assert.ok(existsSync(join(applications, "Nebrio.app/Contents/version")))
})

test("a Mac's disk image that can't be opened leaves the app that was there", LIMIT, async (t) => {
  const world = desktop(t, { system: "mac" })
  await world.run("install-desktop.sh", ["--yes"])
  world.release({ version: "1.1.0", desktop: true })
  world.standIn("hdiutil", "exit 1")
  const before = world.picture()
  const result = await world.run("install-desktop.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /wouldn't open the disk image/)
  assert.deepEqual(world.picture(), before)
})
