/** The older Nebrio on a made-up computer. */
import assert from "node:assert/strict"
import { mkdirSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { sampleText } from "./contract.ts"
import { World, type WorldOptions } from "./world.ts"
import type { TestContext } from "node:test"

const LIMIT = { timeout: 180_000 }
const CLEAR = '{"found":true,"version":"2.8.1","running":true,"ports":[],"takesOut":[],"notRead":[],"openSessions":[],"openSessionsUnknown":false}'

function withOlder(t: TestContext, older: string, options: WorldOptions = {}): World {
  const world = new World(t, { node: { version: "24.3.0" }, lingers: true, ...options })
  if (world.mac) world.put("Library/LaunchAgents/io.github.ljmerza.nebrio.daemon.plist", "<plist/>")
  else world.put(".config/systemd/user/nebrio.service", "[Service]\n")
  world.put(".local/share/nebrio/state.db", "its data")
  world.release({ older })
  return world
}

test("TS-33: it says beforehand what goes, what stays, what to write down, and what becomes of each app", LIMIT, async (t) => {
  const world = withOlder(t, CLEAR)
  world.flag("packages", "nebrio-server installed 2.8.1-1\nnebrio-client installed 2.8.1-1\n")
  mkdirSync(join(world.system, "opt/nebrio-client"), { recursive: true })
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--look"])
  assert.match(result.out, /^The older Nebrio 2\.8\.1 is taken out and 1\.0\.0 put in\. Its pairings aren't carried over\.$/m)
  for (const says of [
    /Its data stays where it is, and isn't read/,
    /Every device pairs again\.\n- On the phone, take the older app off before you install the new one/,
    /Write down the names of your accounts, when each schedule goes and\n.*what it says, and which folder your new projects are made in\./,
    /conversations with Claude Code and Codex are all there/,
    /server package stays installed beside this one, without running\. To remove it: sudo apt remove nebrio-server/,
    /Nebrio Client, stays beside the new one\. To remove it: sudo apt remove nebrio-client/,
  ]) assert.match(result.out, says)
  assert.deepEqual(world.picture(), before)
})

test("T-9.2: found by its service, its launch agent, its package or its command; what it only left behind isn't it", LIMIT, async (t) => {
  const looks = async (world: World): Promise<boolean> => {
    world.release()
    return (JSON.parse((await world.run("install-host.sh", ["--look", "--json"])).out) as { older: boolean }).older
  }
  const service = new World(t)
  service.env["XDG_CONFIG_HOME"] = join(service.home, "settings")
  service.put("settings/systemd/user/nebrio.service", "")
  assert.equal(await looks(service), true)
  const agent = new World(t, { system: "mac" })
  agent.put("Library/LaunchAgents/io.github.ljmerza.nebrio.daemon.plist", "")
  assert.equal(await looks(agent), true)
  const packaged = new World(t)
  packaged.flag("packages", "nebrio-server installed 2.8.1\n")
  assert.equal(await looks(packaged), true)
  const removed = new World(t)
  removed.flag("packages", "nebrio-server config-files 2.8.1\n")
  removed.put(".local/share/nebrio/state.db", "")
  assert.equal(await looks(removed), false)
  const command = new World(t)
  command.put(".local/bin/nebrio", "#!/bin/sh\n")
  assert.equal(await looks(command), true)
})

test("T-9.2: with nobody to answer and no yes beforehand nothing is changed, and it says what to do", LIMIT, async (t) => {
  const world = withOlder(t, CLEAR)
  const before = world.picture()
  const result = await world.run("install-host.sh")
  assert.equal(result.code, 64)
  assert.match(result.err, /say yes beforehand with --yes\. .*so far nothing was done\./)
  assert.deepEqual(world.picture(), before)
})

test("--beside: the older one isn't asked about or named as going, and everything put in has a name of its own", LIMIT, async (t) => {
  for (const system of ["linux", "mac"] as const) {
    const world = withOlder(t, CLEAR, { system })
    world.put(".local/bin/nebrio", "#!/bin/sh\n# the older one's\n")
    const before = world.picture()
    const look = JSON.parse((await world.run("install-host.sh", ["--beside", "--look", "--json"])).out) as { would: string; puts: { path: string }[]; older: boolean }
    assert.deepEqual([look.would, look.older, look.puts.filter((p) => !/nebrio([-.]host)?[-.]beside/.test(p.path))], ["install", false, []])
    const result = await world.run("install-host.sh", ["--beside", "--yes"])
    assert.equal(result.code, 0, result.err)
    assert.doesNotMatch(result.out, /The older Nebrio/)
    assert.match(result.out, /It stands beside any other Nebrio here, and leaves that one as it is\./)
    assert.match(result.out, /To take it off: nebrio-beside uninstall/)
    const after = world.picture()
    assert.deepEqual(Object.keys(before).filter((path) => after[path] !== before[path]), [])
    assert.deepEqual(world.nebrio.map((one) => one.words), ["setup --beside --yes"])
    // The next run brings that one up to date, not another.
    world.release({ version: "1.1.0" })
    assert.equal((await world.run("install-host.sh", ["--beside", "--yes"])).code, 0)
    assert.equal(world.nebrio.at(-1)?.words, "setup --beside --yes")
  }
  const wrong = new World(t)
  wrong.release()
  assert.equal((await wrong.run("install-host.sh", ["--beside", "--leave-older-sessions"])).code, 64)
  assert.equal((await wrong.run("install-desktop.sh", ["--beside"])).code, 64)
})

test("its data and its files aren't touched by the installer, which leaves taking them out to setup", LIMIT, async (t) => {
  const world = withOlder(t, CLEAR)
  const before = world.picture()
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
  const after = world.picture()
  for (const path of ["home/priya/.config/systemd/user/nebrio.service", "home/priya/.local/share/nebrio/state.db"]) assert.equal(after[path], before[path])
  assert.deepEqual(world.nebrio.map((one) => one.words), ["setup --look --json", "setup --yes"])
})

test("TS-33: --yes with a session open there stops with 64, names it, and nothing was changed", LIMIT, async (t) => {
  for (const system of ["linux", "mac"] as const) {
    const world = withOlder(t, sampleText("cli.setup.older"), { system })
    const before = world.picture()
    const result = await world.run("install-host.sh", ["--yes"])
    assert.equal(result.code, 64)
    assert.match(result.out, /^ {2}Print the alto parts \(Claude Code, in \/home\/priya\/code\/choirbook\)$/m)
    assert.match(result.err, /say with --leave-older-sessions that they may be\. Everything is as it was\./)
    assert.deepEqual(world.picture(), before)
    assert.deepEqual(world.nebrio.map((one) => one.words), ["setup --look --json"])
  }
})

test("sessions that couldn't be listed are never taken for none", LIMIT, async (t) => {
  for (const older of [sampleText("cli.setup.older~cannot-list"), "nebrio: something broke", '{"found":true}']) {
    const world = withOlder(t, older)
    const result = await world.run("install-host.sh", ["--yes"])
    assert.equal(result.code, 64, result.all)
    assert.match(result.out, /couldn't be found out/)
  }
})

test("--leave-older-sessions says so for the older program by name, and setup is told", LIMIT, async (t) => {
  const world = withOlder(t, sampleText("cli.setup.older"))
  const result = await world.run("install-host.sh", ["--yes", "--leave-older-sessions"])
  assert.equal(result.code, 0, result.all)
  assert.equal(world.nebrio.at(-1)?.words, "setup --yes --leave-older-sessions")
})

test("in a terminal the sessions have a question of their own, and a no changes nothing", LIMIT, async (t) => {
  const world = withOlder(t, sampleText("cli.setup.older"))
  const before = world.picture()
  const no = await world.runInTerminal("install-host.sh", [], [["Go on? [y/N]", "y\n"], ["Leave them behind?", "\n"]])
  assert.equal(no.code, 1)
  assert.match(no.out, /Everything is as it was\.\n$/)
  assert.deepEqual(world.picture(), before)
  const yes = await world.runInTerminal("install-host.sh", [], [["Go on? [y/N]", "y\n"], ["Leave them behind?", "yes\n"]])
  assert.equal(yes.code, 0, yes.all)
  assert.deepEqual([world.nebrio.at(-1)?.words, world.nebrio.at(-1)?.input], ["setup --leave-older-sessions", "terminal"])
})

test("one that only the program itself finds is told of before anything is put in place", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" }, lingers: true })
  world.release({ older: CLEAR })
  const before = world.picture()
  const no = await world.runInTerminal("install-host.sh", [], [["Go on? [y/N]", "y\n"], ["Take the older Nebrio out? [y/N]", "n\n"]])
  assert.equal(no.code, 1)
  assert.match(no.out, /Every device pairs again/)
  assert.deepEqual(world.picture(), before)
})

test("a session's name can't draw on the terminal", LIMIT, async (t) => {
  const world = withOlder(t, JSON.stringify({ ...(JSON.parse(CLEAR) as object), openSessions: [{ name: "Tidy\u001b[2J\u202Eup", folder: "/home/priya/a\nb", agent: "codex" }] }))
  const result = await world.run("install-host.sh", ["--yes"])
  assert.match(result.out, /^ {2}Tidy⟨U\+001B⟩\[2J⟨U\+202E⟩up \(Codex, in \/home\/priya\/a⟨U\+000A⟩b\)$/m)
})

test("a folder of ours that a link leads into its data: stopped and named, nothing written there", LIMIT, async (t) => {
  for (const [links, leads] of [[".local/lib", ".local/share/nebrio"], [".local/lib", ".local/state/nebrio/logs"]] as const) {
    const world = new World(t, { node: { version: "24.3.0" } })
    world.release()
    mkdirSync(join(world.home, leads), { recursive: true })
    symlinkSync(join(world.home, leads), join(world.home, links))
    const before = world.picture()
    const result = await world.run("install-host.sh", ["--yes"])
    assert.equal(result.code, 1)
    assert.match(result.err, /where the older Nebrio keeps its data\. Take that link away/)
    assert.deepEqual(world.picture(), before)
  }
  // A link of the person's own that leads elsewhere is theirs, and the folders above ours may be one.
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  mkdirSync(join(world.home, "big-disk"))
  mkdirSync(join(world.home, ".local"))
  symlinkSync("../big-disk", join(world.home, ".local/lib"))
  assert.equal((await world.run("install-host.sh", ["--yes"])).code, 0)
})
