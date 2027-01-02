/** What it asks, and what counts as a yes. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { World } from "./world.ts"

const LIMIT = { timeout: 180_000 }
/** What a look may run: nothing of it changes anything. */
const LOOKS = /^(uname|id|df|dpkg-query|ps|curl -q --silent (?!.*--output)|systemctl --user (show --property=Version|is-active)|loginctl show-user|sw_vers|sysctl|launchctl print|defaults read)/

test("after --look the person knows what is here and what would be done, and the computer is untouched: nothing written, nothing fetched, no rights asked for", LIMIT, async (t) => {
  for (const system of ["linux", "mac"] as const) {
    const world = new World(t, { system, compiler: false })
    world.release({ desktop: true })
    const before = world.picture()
    for (const name of ["install-host.sh", "install-desktop.sh"] as const) {
      const result = await world.run(name, ["--look", "--yes"])
      assert.equal(result.code, 0, result.all)
      assert.match(result.out, /What goes where:/)
      assert.equal(result.err, "")
    }
    assert.deepEqual(world.picture(), before)
    for (const mark of world.marks) assert.match(mark, LOOKS)
    assert.ok(!world.asked.some((address) => !/latest$|nebrio-release\.json$/.test(address)))
  }
})

test("in a terminal it asks for the whole, and for each use of administrator rights by itself with its reason", LIMIT, async (t) => {
  const world = new World(t, { compiler: false, node: { version: "24.3.0" } })
  world.release()
  const result = await world.runInTerminal("install-host.sh", [], [
    ["Go on? [y/N]", "y\n"],
    ["sudo apt-get update && sudo apt-get install -y build-essential python3\nSo that the part that runs terminals".replaceAll("\n", "\r\n"), ""],
    ["Run it when its turn comes? [y/N]", "y\n"],
    ["sudo loginctl enable-linger priya\r\nSo that Nebrio goes on when you sign out.", ""],
    ["Run it when its turn comes? [y/N]", "y\n"],
  ])
  assert.equal(result.code, 0, result.all)
  assert.deepEqual(world.marks.filter((mark) => mark.startsWith("sudo")), ["sudo apt-get update", "sudo apt-get install -y build-essential python3", "sudo loginctl enable-linger priya"])
  // Setup asks its own questions, on the terminal and not on the script.
  assert.deepEqual([world.nebrio.at(-1)?.words, world.nebrio.at(-1)?.input], ["setup", "terminal"])
})

test("a no, or only the return key, ends it with nothing changed and nothing fetched", LIMIT, async (t) => {
  const world = new World(t, { compiler: false, node: { version: "24.3.0" } })
  world.release()
  const before = world.picture()
  for (const answers of [[["Go on?", "\n"]], [["Go on?", "yep\n"]], [["Go on?", "y\n"], ["turn comes?", "n\n"]]] as [string, string][][]) {
    const result = await world.runInTerminal("install-host.sh", [], answers)
    assert.equal(result.code, 1)
    assert.match(result.out, /Everything is as it was\.\n$/)
  }
  assert.deepEqual(world.picture(), before)
  assert.ok(!world.marks.some((mark) => /^(sudo|apt-get)/.test(mark)))
  assert.ok(!world.asked.some((address) => address.endsWith(".gz")))
})

test("a no to lingering installs all the same, and says what that means", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release()
  const result = await world.runInTerminal("install-host.sh", [], [["Go on?", "y\n"], ["turn comes?", "n\n"]])
  assert.equal(result.code, 0, result.all)
  assert.match(result.out, /Nebrio ends when you sign out/)
  assert.ok(!world.marks.some((mark) => mark.startsWith("sudo")))
})

test("no terminal and no --yes: 64, says how, and nothing was changed; words after the script aren't answers", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.release({ desktop: true })
  const before = world.picture()
  for (const name of ["install-host.sh", "install-desktop.sh"] as const) {
    const result = await world.runText(`${world.scripts()[name]}yes\ny\n`)
    // The shell goes on to "yes" only after a script that came to its end; this one ends the shell.
    assert.equal(result.code, 64)
    assert.match(result.err, /^Run this in a terminal, where it can ask you, or say yes beforehand with --yes\. It got as far as its first question, and so far nothing was done\.\n$/)
  }
  assert.deepEqual(world.picture(), before)
})

test("an administrator who can't be asked for a password isn't waited for", LIMIT, async (t) => {
  const world = new World(t, { compiler: false, node: { version: "24.3.0" } })
  world.release()
  world.flag("no-rights")
  const before = world.picture()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 1)
  assert.match(result.err, /The compiler couldn't be installed\. Run this yourself and then this installer again: sudo apt-get update/)
  assert.ok(world.marks.some((mark) => mark.startsWith("sudo -n ")))
  assert.deepEqual(world.picture(), before)
})

test("a word it doesn't know, and words that don't go together, end with 64 before anything is looked at", LIMIT, async (t) => {
  const world = new World(t)
  for (const words of [["--force"], ["--json"], ["--lies-in"], ["--lies-in", "/not/there"], ["\u001b[31m"]]) {
    const result = await world.run("install-host.sh", words)
    assert.equal(result.code, 64)
    assert.doesNotMatch(result.err, /\u001b/)
  }
  assert.equal((await world.run("install-desktop.sh", ["--leave-older-sessions"])).code, 64)
  assert.deepEqual(world.marks, [])
  const help = await world.run("install-host.sh", ["--help"])
  assert.equal(help.code, 0)
  assert.match(help.out, /https:\/\/github\.com\/quaver\/nebrio-made-up\/releases\/latest\/download\/install-host\.sh \| sh/)
})

test("only wget there: the same places are asked, and a download led elsewhere is refused as well", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.remove("curl")
  world.release()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
  world.fault(world.manifestAddress, "leads-to", "https://example.org/x")
  assert.match((await world.run("install-host.sh", ["--again", "--yes"])).err, /sent on to example\.org/)
  assert.ok(!world.asked.includes("https://example.org/x"))
  world.remove("wget")
  assert.match((await world.run("install-host.sh", ["--yes"])).err, /Neither curl nor wget is here/)
})

test("only wget there: where nothing was changed, wget's own list of hosts isn't in the home either", LIMIT, async (t) => {
  for (const [name, options] of [["install-host.sh", { node: { version: "24.3.0" } }], ["install-desktop.sh", {}]] as const) {
    const world = new World(t, options)
    world.remove("curl")
    const files = world.release({ desktop: true })
    const before = world.picture()
    assert.equal((await world.run(name)).code, 64)
    assert.ok(world.asked.length > 0)
    assert.deepEqual(world.picture(), before)
    // Every archive is another than the release says.
    for (const [file, bytes] of files) {
      const bad = Buffer.from(bytes)
      bad[bad.length - 1] = (bad.at(-1) ?? 0) ^ 1
      world.serve(`https://release-assets.githubusercontent.com/made-up/1.0.0/${file}`, bad)
    }
    const spoiled = await world.run(name, ["--yes"])
    assert.equal(spoiled.code, 1, spoiled.all)
    assert.match(spoiled.err, /isn't the one of release/)
    assert.deepEqual(world.picture(), before)
  }
})

test("a wget that doesn't know --no-hsts isn't given it, and fetches all the same", LIMIT, async (t) => {
  const world = new World(t, { node: { version: "24.3.0" } })
  world.remove("curl")
  world.flag("other-wget")
  world.release()
  const result = await world.run("install-host.sh", ["--yes"])
  assert.equal(result.code, 0, result.all)
})
