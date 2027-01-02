/** What the installers print and read, held to the contract's readers and samples. */
import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { readInstallFound, readReleaseManifest, sample, sampleText, strictly, type InstallFound } from "./contract.ts"
import { World, type WorldOptions } from "./world.ts"

const LIMIT = { timeout: 180_000 }

async function found(world: World, name: "install-desktop.sh" | "install-host.sh" = "install-host.sh"): Promise<InstallFound> {
  const result = await world.run(name, ["--look", "--json"])
  assert.deepEqual([result.code, result.err], [0, ""])
  assert.equal(result.out.split("\n").length, 2, "one line")
  return strictly(readInstallFound, JSON.parse(result.out))
}

/** The sample's words, for a home that lies elsewhere. */
const said = (name: string): InstallFound => sample(name) as unknown as InstallFound
const placed = (world: World, one: InstallFound): { path: string; what: string }[] => one.puts.map((put) => ({ ...put, path: put.path.replace("/home/priya", world.home) }))

test("cli.install.found: nothing here yet, as the sample has it", LIMIT, async (t) => {
  const world = new World(t, { compiler: false })
  world.release()
  const one = await found(world)
  const like = said("cli.install.found")
  assert.deepEqual([one.system, one.processor, one.version, one.would, one.says, one.older, one.installed], [like.system, like.processor, like.version, like.would, like.says, like.older, undefined])
  assert.deepEqual(one.missing, like.missing)
  assert.deepEqual(one.needsAdmin, like.needsAdmin)
  for (const put of placed(world, like)) assert.ok(one.puts.some((has) => has.path === put.path && has.what === put.what), put.path)
  assert.ok(Math.abs(one.at - Date.now()) < 60_000)
})

test("cli.install.found~cannot, ~older-program, ~update, ~same-version: the samples' sentences, letter for letter", LIMIT, async (t) => {
  const node = { version: "24.3.0" }
  const cannot = new World(t, { uid: 0 })
  const like = said("cli.install.found~cannot")
  const one = await found(cannot)
  assert.deepEqual({ ...one, at: 0, version: "" }, { ...like, at: 0, version: "" })

  const older = new World(t, { node })
  older.flag("packages", "nebrio-server installed 2.9.4-1\n")
  older.release()
  const replaces = await found(older)
  assert.deepEqual([replaces.would, replaces.says, replaces.older], ["replace_older", said("cli.install.found~older-program").says, true])

  const world = new World(t, { node })
  world.release()
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
  const same = await found(world)
  assert.deepEqual({ ...same, at: 0 }, { ...said("cli.install.found~same-version"), at: 0 })

  world.release({ version: "1.1.0" })
  const update = await found(world)
  const updateLike = said("cli.install.found~update")
  assert.deepEqual([update.version, update.would, update.says, update.installed], [updateLike.version, updateLike.would, updateLike.says, updateLike.installed])
  for (const put of placed(world, updateLike)) assert.ok(update.puts.some((has) => has.path === put.path && has.what === put.what), put.path)
})

test("cli.install.found stands in the log of a run, and only of the last", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  await world.run("install-host.sh", ["--yes"])
  await world.run("install-host.sh", ["--yes", "--again"])
  const lines = readFileSync(join(world.place, "install.log"), "utf8").trimEnd().split("\n")
  assert.equal(lines.length, 1)
  assert.equal(strictly(readInstallFound, JSON.parse(lines[0] ?? "")).would, "install")
})

test("cli.install.found can be read whatever is found, and however the home is called", LIMIT, async (t) => {
  const worlds: WorldOptions[] = [{ services: false }, { system: "mac" }, { made: "elsewhere" }, { compiler: false, sudo: false }]
  for (const options of worlds) {
    const world = new World(t, options)
    world.release({ desktop: true })
    for (const name of ["install-host.sh", "install-desktop.sh"] as const) await found(world, name)
  }
  const world = new World(t, { node: { version: "24.3.0" } })
  world.fault(world.latestAddress, "stops")
  assert.deepEqual([(await found(world)).would, (await found(world)).version], ["stop", ""])

  const odd = new World(t, { node: { version: "24.3.0" } })
  odd.release()
  const home = join(odd.root, 'home/pri"ya \\ $(ls) \u00e9')
  mkdirSync(home)
  odd.env["HOME"] = home
  assert.equal((await found(odd)).puts[0]?.path, join(home, ".local/lib/nebrio-host/1.0.0"))
  assert.equal((await odd.run("install-host.sh", ["--yes"])).code, 0)
})

test("release.manifest: the sample is read, with what it holds that nobody knows", LIMIT, async (t) => {
  for (const name of ["release.manifest", "release.manifest~unknown-extras"]) {
    const world = new World(t, { node: { version: "24.3.0" } })
    const folder = join(world.root, "work/downloaded")
    mkdirSync(folder)
    writeFileSync(join(folder, "nebrio-release.json"), sampleText(name))
    assert.equal((await world.run("install-host.sh", ["--look", "--lies-in", folder])).code, 0)
    // The archive the sample names isn't there, so it goes no further than that.
    assert.match((await world.run("install-host.sh", ["--yes", "--lies-in", folder])).err, /nebrio-host-1\.0\.0\.tar\.gz isn't in/)
  }
  const world = new World(t)
  strictly(readReleaseManifest, JSON.parse(world.manifest("1.0.0", world.release({ desktop: true }))))
})
