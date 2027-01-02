/** Every row of the table in DESIGN §11.4: what the installer finds, and what it says and does. */
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { World, type Shell, type WorldOptions } from "./world.ts"

const LIMIT = { timeout: 180_000 }

const inUse = (world: World): string => readlinkSync(join(world.place, "current"))

for (const [shell, busybox] of [["dash", false], ["bash", false], ["busybox", true]] satisfies [Shell, boolean][]) {
  test(`nothing of Nebrio: installs and sets up (${shell}${busybox ? ", BusyBox's tools" : ""})`, LIMIT, async (t) => {
    const world = new World(t, { busybox, node: { version: "24.3.0" } })
    world.release()
    const result = await world.run("install-host.sh", ["--yes"], shell)
    assert.equal(result.code, 0, result.all)
    assert.match(result.out, /^Nebrio 1\.0\.0 will be installed for your user\.$/m)
    assert.match(result.out, /made-up setup of 1\.0\.0/)
    assert.equal(inUse(world), "1.0.0")
    assert.deepEqual(world.nebrio.map((one) => one.words), ["setup --look --json", "setup --yes"])
    assert.ok(!Object.keys(world.picture()).some((path) => path.includes(".coming")))
  })
}

test("CS-53: an older version: installed over it, pairings and settings stay", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
  const paired = world.put("devices.json", '{"devices":["a phone"]}', world.state)
  world.release({ version: "1.1.0" })
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /^Nebrio 1\.0\.0 is replaced by 1\.1\.0\. Pairings, settings and running sessions stay\.$/m)
  assert.equal(inUse(world), "1.1.0")
  assert.equal(readFileSync(paired, "utf8"), '{"devices":["a phone"]}')
  // The one before it stays beside it: going back is one link, and the server clears up.
  assert.ok(world.picture()["home/priya/.local/lib/nebrio-host/1.0.0"])
})

test("the same version: says so and changes nothing", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--yes"])
  const before = world.picture()
  world.forget()
  // Without --yes and without a terminal: nothing is to be asked either.
  const result = await world.run("install-host.sh")
  assert.equal(result.code, 0)
  assert.match(result.out, /^Nebrio 1\.0\.0 is installed already\.$/m)
  assert.match(result.out, /--again/)
  assert.deepEqual(world.picture(), before)
  assert.deepEqual(world.nebrio, [])
})

test("CS-52: a newer version than the release's stays, also with --again", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release({ version: "1.10.0" })
  await world.run("install-host.sh", ["--yes"])
  const before = world.picture()
  world.release({ version: "1.9.2" })
  for (const words of [["--yes"], ["--yes", "--again"]]) {
    const result = await world.run("install-host.sh", words)
    assert.equal(result.code, 0)
    assert.match(result.out, /^Nebrio 1\.10\.0 is installed already, and is newer than 1\.9\.2\.$/m)
  }
  assert.deepEqual(world.picture(), before)
})

test("--again puts the same version back", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--yes"])
  const file = join(world.place, "1.0.0/server/program/main.ts")
  const good = readFileSync(file, "utf8")
  writeFileSync(file, "spoiled")
  const result = await world.run("install-host.sh", ["--yes", "--again"])
  assert.equal(result.code, 0, result.all)
  assert.equal(readFileSync(file, "utf8"), good)
})

test("a setup that was never finished is finished, without fetching the program again", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--yes"])
  rmSync(join(world.state, "installed.json"))
  world.forget()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /putting it in was never finished/)
  assert.ok(!world.asked.some((address) => address.endsWith(".tar.gz")))
  assert.equal(world.nebrio.at(-1)?.words, "setup --yes")
})

test("TS-123: as root it stops, and in a container it goes on", LIMIT, async (t) => {
  const world = new World(t, { uid: 0, node: { version: "24.3.0" }, services: false, sudo: false })
  world.release()
  const before = world.picture()
  for (const name of ["install-host.sh", "install-desktop.sh"] as const) {
    const stopped = await world.run(name, ["--yes"])
    assert.equal(stopped.code, 1)
    assert.equal(stopped.err, "Run this from your own account: root would get a server of its own, with rights over the whole computer.\n")
  }
  assert.deepEqual([world.picture(), world.asked], [before, []])

  // Linux inside Windows names itself a container to systemd, and is a person's own computer.
  world.put("run/systemd/container", "wsl\n", world.system)
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 1)

  world.put(".dockerenv", "", world.system)
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.equal(inUse(world), "1.0.0")
})

const strangers: [what: string, options: WorldOptions & { uname?: string }, says: string][] = [
  ["a system", { uname: "FreeBSD" }, "Nebrio is made for Ubuntu, Debian and macOS, and this is FreeBSD."],
  ["a processor", { processor: "riscv64" }, "Nebrio is made for processors of the kinds x86_64 and arm64, and this one is riscv64."],
  ["a Linux without Debian's package system", { made: "elsewhere" }, "This Linux isn't one Nebrio is tried on. It knows Ubuntu, Debian and macOS."],
  ["a Linux that has its tools and is made of other packages", { made: "with its tools" }, "This Linux isn't one Nebrio is tried on. It knows Ubuntu, Debian and macOS."],
  ["a macOS older than Node's oldest", { system: "mac", macos: "13.4.1" }, "This Mac has macOS 13.4.1. Nebrio needs 13.5 or newer, because Node.js does."],
]
for (const [what, options, says] of strangers) {
  test(`${what} it doesn't know: stops and names those it knows`, LIMIT, async (t) => {
    const world = new World(t, options)
    if (options.uname !== undefined) world.standIn("uname", `case "$1" in -s) echo ${options.uname} ;; *) echo x86_64 ;; esac`)
    world.release()
    const before = world.picture()
    const result = await world.run("install-host.sh", ["--yes"])
    assert.deepEqual([result.code, result.err], [1, `${says}\n`])
    assert.deepEqual([world.picture(), world.asked], [before, []])
  })
}

test("what is made out of Debian is known whatever it calls itself, and so is a macOS that is just new enough", LIMIT, async (t) => {
  const offshoot = new World(t)
  writeFileSync(join(offshoot.system, "etc/os-release"), "ID=harbour-os\n")
  offshoot.release()
  const looked = await offshoot.run("install-host.sh", ["--look"])
  assert.equal(looked.code, 0)
  assert.match(looked.out, /will be installed/)
  const mac = new World(t, { system: "mac", macos: "13.5" })
  mac.release()
  assert.match((await mac.run("install-host.sh", ["--look"])).out, /will be installed/)
})

for (const [what, node] of [["missing", undefined], ["too old", { version: "22.9.0" }], ["without its header files, where something has to be built", { version: "24.3.0", bare: true }]] as const) {
  test(`Node ${what}: nodejs.org's own goes beside the program, and the system's packages stay out of it`, LIMIT, async (t) => {
    const world = new World(t, node === undefined ? {} : { node })
    world.release()
    world.publishNode()
    const result = await world.run("install-host.sh", ["--yes"])
    assert.equal(result.code, 0, result.all)
    assert.ok(world.picture()["home/priya/.local/lib/nebrio-host/node/bin/node"])
    assert.equal(world.nebrio.at(-1)?.node, join(world.nodePlace, "bin/node"))
    assert.ok(world.asked.includes("https://nodejs.org/dist/v24.12.0/node-v24.12.0-linux-x64.tar.gz"))
    assert.ok(!world.marks.some((mark) => mark.startsWith("apt-get")))
    // Run again, that copy is used and not fetched anew.
    world.release({ version: "1.0.1" })
    world.forget()
    assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
    assert.ok(!world.asked.some((address) => address.includes("nodejs.org")))
  })
}

test("the system's own Node is used where it is new enough", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "25.1.0" } })
  world.release()
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
  assert.equal(world.nebrio.at(-1)?.node, join(world.system, "usr/bin/node"))
  assert.ok(!world.asked.some((address) => address.includes("nodejs.org")))
})

test("no systemd for users: installs all the same, says how to start it and what lingering is", LIMIT, async (t) => {
  const world = new World(t, { services: false, node: { version: "24.3.0" } })
  world.release()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /Start it by hand then: nebrio setup/)
  assert.match(result.out, /"lingering" is what keeps your programs going while you are signed out/)
  assert.doesNotMatch(result.out, /nebrio-host\.service/)
  assert.ok(!world.marks.some((mark) => mark.startsWith("sudo")))
})

test("no session at boot: lingering is turned on, and when that fails it is said", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.ok(world.marks.includes("loginctl enable-linger priya"))
  assert.doesNotMatch(result.out, /lingering is off/)
  // On already: no administrator rights are asked for.
  world.release({ version: "1.0.1" })
  world.forget()
  await world.run("install-host.sh", ["--yes"])
  assert.ok(!world.marks.some((mark) => mark.startsWith("sudo")))

  const refused = new World(t, { node: { version: "24.3.0" } })
  refused.release()
  refused.flag("no-rights")
  const without = await refused.run("install-host.sh", ["--yes"])
  assert.equal(without.code, 0, without.all)
  assert.match(without.out, /Nebrio ends when you sign out, because lingering is off/)
})

test("the disk full: stops with what it needs, before anything is fetched", LIMIT, async (t) => {
  const world = new World(t)
  world.release()
  world.publishNode()
  world.flag("free", "200000")
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /^The disk is too full: 301 MB are needed in .*nebrio-host, and 205 MB are free\. Everything is as it was\.$/m)
  assert.deepEqual(world.picture(), before)
  assert.ok(!world.asked.some((address) => address.endsWith(".tar.gz")))
})

test("no network: stops with what it needs, and nothing was changed", LIMIT, async (t) => {
  const world = new World(t)
  world.fault(world.latestAddress, "stops")
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /api\.github\.com can't be reached.*on the internet\. Everything is as it was\./)
  assert.deepEqual(world.picture(), before)
})

test("a compiler missing where a native part has no ready build: it is installed, and the part built for the Node in use", LIMIT, async (t) => {
  const world = new World(t, { compiler: false, node: { version: "24.3.0" } })
  world.release()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.ok(world.marks.includes("apt-get install -y build-essential python3"))
  assert.ok(world.marks.some((mark) => mark === `npm rebuild node-pty nodedir=${join(world.system, "usr")} offline=true`))
  assert.ok(world.picture()["home/priya/.local/lib/nebrio-host/1.0.0/node_modules/node-pty/build/Release/pty.node"])

  // Where the archive brings one for this system, neither is wanted.
  const ready = new World(t, { compiler: false, node: { version: "24.3.0", bare: true } })
  ready.ready = ["linux-x86_64"]
  ready.release()
  assert.equal((await ready.run("install-host.sh", ["--yes"])).code, 0)
  assert.ok(!ready.marks.some((mark) => /^(apt-get|npm)/.test(mark)))
})

test("a compiler missing and no sudo: stops with the command for an administrator", LIMIT, async (t) => {
  const world = new World(t, { compiler: false, sudo: false, node: { version: "24.3.0" } })
  world.release()
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /Have an administrator run: apt-get update && apt-get install -y build-essential python3\n$/)
  assert.deepEqual(world.picture(), before)
})

test("a Mac: its own folders, Node beside the program, no compiler and no administrator rights", LIMIT, async (t) => {
  const world = new World(t, { system: "mac" })
  world.release()
  world.publishNode()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  assert.equal(inUse(world), "1.0.0")
  assert.equal(world.nebrio.at(-1)?.node, join(world.nodePlace, "bin/node"))
  assert.ok(world.asked.includes("https://nodejs.org/dist/v24.12.0/node-v24.12.0-darwin-arm64.tar.gz"))
  assert.ok(!world.marks.some((mark) => /^(sudo|npm)/.test(mark)))
  assert.match(result.out, /Library\/LaunchAgents\/io\.github\.ljmerza\.nebrio\.host\.plist/)
  assert.match(result.out, /when you sign in to this Mac/)
})

test("a Mac's shell translated for the older processor still gets the files for its own", LIMIT, async (t) => {
  const world = new World(t, { system: "mac", processor: "x86_64" })
  world.release()
  world.publishNode()
  world.flag("translated", "1")
  await world.run("install-host.sh", ["--yes"])
  assert.ok(world.asked.includes("https://nodejs.org/dist/v24.12.0/node-v24.12.0-darwin-arm64.tar.gz"))
})

test("Nebrio from a Debian package is left to the package system", LIMIT, async (t) => {
  const world = new World(t)
  world.release()
  mkdirSync(join(world.system, "usr/lib/nebrio-host"), { recursive: true })
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /sudo apt remove nebrio-host/)
  assert.deepEqual(world.picture(), before)
})

test("from a downloaded release: nothing of it is fetched, and it is checked all the same", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  const files = world.release()
  const folder = join(world.root, "work/downloaded")
  mkdirSync(folder)
  for (const [name, bytes] of files) writeFileSync(join(folder, name), bytes)
  writeFileSync(join(folder, "nebrio-release.json"), world.manifest("1.0.0", files))
  world.releases = { repository: "", number: 0 }
  assert.match((await world.run("install-host.sh", ["--yes"])).err, /wasn't told where Nebrio's releases are/)

  writeFileSync(join(folder, "nebrio-host-1.0.0.tar.gz"), "another file")
  const before = world.picture()
  assert.match((await world.run("install-host.sh", ["--yes", "--lies-in", folder])).err, /isn't the one of release/)
  assert.deepEqual(world.picture(), before)

  writeFileSync(join(folder, "nebrio-host-1.0.0.tar.gz"), files.get("nebrio-host-1.0.0.tar.gz") ?? "")
  const result = await world.run("install-host.sh", ["--yes", "--lies-in", folder])
  assert.equal(result.code, 0, result.all)
  assert.deepEqual(world.asked, [])
  assert.equal(inUse(world), "1.0.0")
})

test("from a checkout: what an archive would hold, and nothing else of it", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  const checkout = world.programFolder()
  mkdirSync(join(checkout, "test"))
  const result = await world.run("install-host.sh", ["--yes", "--lies-in", checkout])
  assert.equal(result.code, 0, result.all)
  const there = Object.keys(world.picture())
  assert.ok(there.some((path) => path.endsWith("1.0.0/server/program/main.ts")))
  assert.ok(!there.some((path) => path.endsWith("1.0.0/test")))
  rmSync(join(checkout, "node_modules"), { recursive: true })
  assert.match((await world.run("install-host.sh", ["--yes", "--again", "--lies-in", checkout])).err, /Run npm ci/)
})
