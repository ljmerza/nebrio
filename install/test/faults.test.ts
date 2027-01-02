/** What goes wrong on the way: the computer is afterwards as it was before, or whole with the new version. */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { World } from "./world.ts"

const LIMIT = { timeout: 180_000 }
const ARCHIVE = "https://release-assets.githubusercontent.com/made-up/1.0.0/nebrio-host-1.0.0.tar.gz"

async function refuses(world: World, says: RegExp, words: string[] = ["--yes"]): Promise<void> {
  const before = world.picture()
  const result = await world.run("install-host.sh", words)
  assert.equal(result.code, 1, result.all)
  assert.match(result.err, says)
  assert.deepEqual(world.picture(), before)
  assert.deepEqual(world.nebrio, [])
}

test("CS-51, TS-123: an archive with another fingerprint is put nowhere", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  const good = world.release().get("nebrio-host-1.0.0.tar.gz") as Buffer
  const bad = Buffer.from(good)
  bad[bad.length - 1] = (bad.at(-1) ?? 0) ^ 1
  world.serve(ARCHIVE, bad)
  await refuses(world, /the \S+ that came isn't the one of release 1\.0\.0: it is deleted, and this computer is as it was\./)
  world.serve(ARCHIVE, good.subarray(0, 200))
  await refuses(world, /isn't the one of release/)
  // One longer than the release says isn't even taken whole.
  world.serve(ARCHIVE, Buffer.concat([good, good]))
  await refuses(world, /Everything is as it was/)
})

test("a Node.js with another fingerprint, and one that doesn't run here, are put nowhere", LIMIT, async (t) => {
  const world = new World(t)
  world.release()
  world.publishNode("24.12.0", { tampered: true })
  await refuses(world, /isn't the one nodejs\.org lists: it is deleted/)
  world.publishNode("24.12.0", { runs: false })
  await refuses(world, /won't start here/)
})

test("an archive that holds something else than it should isn't put in place", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  // The right folder with another version in it, and a second folder beside the right one.
  const folder = world.programFolder({ version: "1.0.0" })
  writeFileSync(join(folder, "version.json"), '{ "version": "2.0.0" }')
  world.publish("1.0.0", new Map([["nebrio-host-1.0.0.tar.gz", world.archive(join(folder, ".."), "nebrio-host-1.0.0")]]))
  await refuses(world, /was to hold Nebrio 1\.0\.0/)
  mkdirSync(join(folder, "../also"))
  world.publish("1.0.0", new Map([["nebrio-host-1.0.0.tar.gz", world.archive(join(folder, ".."), ".")]]))
  await refuses(world, /there should be nebrio-host-1\.0\.0 and nothing else/)
})

test("a connection that breaks off, a place that is overrun and one without the file each say what to do", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  world.fault(ARCHIVE, "breaks")
  await refuses(world, /release-assets\.githubusercontent\.com can't be reached, or the connection broke off/)
  world.fault(world.latestAddress, "status", "403")
  await refuses(world, /Try again in an hour\. Everything is as it was\./)
  world.fault(world.latestAddress, "status", "404")
  await refuses(world, /answered with 404 instead of the file/)
})

test("TS-124: a download is followed only to GitHub's own hosts, over TLS, and not without end", LIMIT, async (t) => {
  for (const elsewhere of ["http://github.com/x", "https://example.org/nebrio-release.json", "https://github.com.example.org/x", "https://github.com@example.org/x"]) {
    const world = new World(t, { node: { version: "24.3.0" } })
    world.release()
    world.fault(world.manifestAddress, "leads-to", elsewhere)
    await refuses(world, /was sent on to .*isn't one of the release's places/)
    assert.ok(!world.asked.includes(elsewhere))
  }
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  world.fault(world.manifestAddress, "leads-to", world.manifestAddress)
  await refuses(world, /only sent the download on and on/)
})

test("TS-124: the release is asked for by the repository's number, so that a name taken over by somebody leads nowhere", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--look"])
  assert.equal(world.asked[0], world.latestAddress)
})

test("a release's list that can't be read, or that doesn't name the server's archive, changes nothing", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  const files = world.release()
  const list = "https://release-assets.githubusercontent.com/made-up/1.0.0/nebrio-release.json"
  for (const text of ["", "<html>", '{"version":"1.0.0; rm -rf ~"}', '{"version":"three"}']) {
    world.serve(list, text)
    await refuses(world, /that list is unreadable\. Everything is as it was\./)
  }
  const good = world.manifest("1.0.0", files)
  world.serve(list, good.replace('"kind": "server"', '"kind": "phone_app"'))
  await refuses(world, /Release 1\.0\.0 has no nebrio-host-1\.0\.0\.tar\.gz/)
  world.serve(list, good.replace(/"sha256": "[0-9a-f]{4}/, '"sha256": "$(ls'))
  await refuses(world, /has no nebrio-host-1\.0\.0\.tar\.gz/)
  world.serve(list, world.manifest("1.0.0", new Map(), [{ name: "nebrio-host-1.0.0.tar.gz", why: "It didn't pass \u202E\u001b[31mits tests." }]))
  await refuses(world, /has no nebrio-host-1\.0\.0\.tar\.gz\. It didn't pass \\u001b\[31mits tests\. Everything/)
  // Written without a line break it says the same.
  world.serve(list, JSON.stringify(JSON.parse(good)))
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
})

for (const system of ["linux", "mac"] as const) {
  test(`a link in place of a folder: stopped and named, and nothing written where it leads (${system})`, LIMIT, async (t) => {
    const shape = new World(t, { system })
    const top = system === "mac" ? join(shape.home, "Library/Application Support/nebrio-host") : shape.place
    for (const place of [top, shape.nodePlace, join(shape.place, "1.0.0")]) {
      const world = new World(t, { system, node: { version: "22.0.0" } })
      world.release()
      world.publishNode()
      const link = place.replace(shape.root, world.root)
      const elsewhere = join(world.home, "elsewhere")
      mkdirSync(elsewhere)
      mkdirSync(join(link, ".."), { recursive: true })
      symlinkSync(elsewhere, link)
      await refuses(world, /is a link, and Nebrio doesn't write through one/)
    }
  })
}

test("a file or a real folder where one of ours belongs is left and named", LIMIT, async (t) => {
  const file = new World(t)
  file.release()
  file.put(".local/lib/nebrio-host", "somebody's notes")
  await refuses(file, /is a file where Nebrio's folder belongs/)
  const folder = new World(t)
  folder.release()
  mkdirSync(join(folder.place, "current"), { recursive: true })
  await refuses(folder, /isn't Nebrio's link to the version in use/)
})

/** Replaces the tools that change something by ones that count, and at the turn named in `turn` do what `then` says. */
function counts(world: World, tools: string[], then: string): void {
  for (const tool of tools) {
    world.standIn(tool, `n=$(($(/usr/bin/cat "$TRY/turns" 2>/dev/null || echo 0) + 1)); echo $n >"$TRY/turns"
if [ "$n" = "$(/usr/bin/cat "$TRY/turn" 2>/dev/null)" ]; then ${then}; fi
exec /usr/bin/${tool} "$@"`)
  }
}

const VERSIONS = ["1.0.0", "1.1.0"]
const place = "home/priya/.local/lib/nebrio-host"

/** A computer with 1.0.0 in use, and 1.1.0 with a new Node ready to come. */
async function beforeUpdate(t: TestContext): Promise<World> {
  const world = new World(t, { lingers: true })
  world.release()
  world.publishNode()
  const first = await world.run("install-host.sh", ["--yes"])
  assert.equal(first.code, 0, first.all)
  // Its own copy has become too old meanwhile, so that all that can be replaced is.
  const node = join(world.nodePlace, "bin/node")
  writeFileSync(node, readFileSync(node, "utf8").replaceAll('"24 ', '"22 ').replaceAll("echo 24", "echo 22"))
  world.release({ version: "1.1.0" })
  world.publishNode("24.13.0")
  return world
}

/** Does `each` with the computer as it was before the update, once for every turn at which a tool can be stopped. */
async function atEveryTurn(t: TestContext, tools: string[], then: string, each: (world: World, turn: number) => Promise<void>): Promise<number> {
  const world = await beforeUpdate(t)
  const saved = join(world.root, "home-saved")
  cpSync(join(world.root, "home"), saved, { recursive: true, verbatimSymlinks: true })
  counts(world, tools, then)
  for (let turn = 1; ; turn++) {
    rmSync(join(world.root, "home"), { recursive: true })
    cpSync(saved, join(world.root, "home"), { recursive: true, verbatimSymlinks: true })
    world.flag("turn", String(turn))
    world.flag("turns", "0")
    await each(world, turn)
    if (Number(readFileSync(join(world.root, "turns"), "utf8")) < turn) return turn - 1
  }
}

test("the disk fills up at any step of an update: the version before is in use, to the byte", { timeout: 300_000 }, async (t) => {
  let failed = 0
  const turns = await atEveryTurn(t, ["mkdir", "tar", "mv", "ln"], "exit 1", async (world, turn) => {
    const before = world.picture()
    const result = await world.run("install-host.sh", ["--yes"])
    if (result.code === 0) {
      // Only what comes after setup may fail and the rest be whole.
      assert.equal(readlinkSync(join(world.place, "current")), "1.1.0")
      assert.ok(result.err === "" || /What was found couldn't be written/.test(result.err), result.err)
      return
    }
    failed++
    assert.deepEqual(world.picture(), before, `turn ${turn}: ${result.all}`)
    assert.match(result.err, /Everything is as it was|What was there before stands/, `turn ${turn}`)
  })
  assert.ok(failed >= 10, `${failed} of ${turns} steps failed`)
})

test("killed at any step of an update: a version is in use, and run again it mends", { timeout: 180_000 }, async (t) => {
  const turns = await atEveryTurn(t, ["mkdir", "tar", "mv", "ln", "rm", "rmdir"], "kill -KILL 0", async (world, turn) => {
    const result = await world.run("install-host.sh", ["--yes"])
    if (result.code !== 0) assert.equal(result.code, null)
    assert.ok(VERSIONS.includes(readlinkSync(join(world.place, "current"))))
    assert.ok(existsSync(join(world.place, "current/nebrio")), `turn ${turn}: a version is in use`)
    if (result.code === 0) return
    const turnsTaken = readFileSync(join(world.root, "turns"), "utf8")
    world.flag("turn", "none")
    const again = await world.run("install-host.sh", ["--yes"])
    world.flag("turns", turnsTaken)
    assert.equal(again.code, 0, `turn ${turn}: ${again.all}`)
    assert.equal(readlinkSync(join(world.place, "current")), "1.1.0")
    const there = Object.keys(world.picture())
    assert.ok(there.includes(`${place}/node/bin/node`))
    assert.ok(!there.some((path) => path.includes(".coming")), `turn ${turn}: nothing is left over`)
  })
  assert.ok(turns >= 14, `${turns} steps were tried`)
})

test("a download that doesn't fit on the disk, in an empty home: not even an empty folder is left", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  world.standIn("tar", `case "$1" in -x*) /usr/bin/mkdir "$4/half"; exit 2 ;; esac; exec /usr/bin/tar "$@"`)
  await refuses(world, /couldn't be unpacked: the disk may be full\. Everything is as it was\./)
})

test("a part that can't be built: the compiler's last words are shown, and the version before stays", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  world.flag("no-build")
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /made-up compiler: no such header\n.*couldn't be built\. Nothing of Nebrio was changed\./)
  assert.deepEqual(world.picture(), before)
})

test("CS-53: a new version whose setup fails gives way to the one before, which sets itself up again", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--yes"])
  const before = world.picture()
  world.release({ version: "1.1.0", setupEnds: 1 })
  world.forget()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /the service couldn't be started/)
  assert.match(result.err, /Nebrio 1\.1\.0 couldn't be set up, so 1\.0\.0 is in use again\./)
  assert.deepEqual(world.nebrio.map((one) => `${one.version} ${one.words}`), ["1.1.0 setup --look --json", "1.1.0 setup --yes", "1.0.0 setup --yes"])
  assert.deepEqual(world.picture(), before)
})

test("a first setup that fails: the program stays, the code is setup's, and a further run finishes it", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release({ setupEnds: 1 })
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /Mend what it names above, and run this again\./)
  assert.equal(readlinkSync(join(world.place, "current")), "1.0.0")
  const nebrio = join(world.place, "1.0.0/nebrio")
  writeFileSync(nebrio, readFileSync(nebrio, "utf8").replace(/^\[ 1 = 0 \].*$/m, ""))
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
})

test("two installs at once: the second says so and leaves the first alone", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  // A process that lives as long as this test stands for the other install.
  const other = spawn("/usr/bin/sleep", ["60"], { stdio: "ignore" })
  t.after(() => other.kill("SIGKILL"))
  world.put(".coming/pid", `${other.pid}\n`, world.place)
  await refuses(world, new RegExp(`Somebody is installing Nebrio already \\(process ${other.pid}\\)`))
})

test("ended from outside while setup runs: a first install stays to be finished, an update gives way", LIMIT, async (t) => {
  for (const update of [false, true]) {
    const world = new World(t, { node: { version: "24.3.0" } })
    if (update) {
      world.release()
      await world.run("install-host.sh", ["--yes"])
    }
    const version = update ? "1.1.0" : "1.0.0"
    world.release({ version })
    // The made-up setup ends the whole group it runs in, as Ctrl-C at a terminal would.
    world.flag("at-setup", "/usr/bin/kill -TERM 0; /usr/bin/sleep 1\n")
    const result = await world.run("install-host.sh", ["--yes"])
    assert.notEqual(result.code, 0)
    assert.equal(readlinkSync(join(world.place, "current")), "1.0.0")
    assert.ok(existsSync(join(world.place, "current/nebrio")))
    assert.ok(!existsSync(join(world.place, ".coming")))
  }
})
