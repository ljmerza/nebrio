/** The installer with the server of this tree instead of a stand-in: what one hands on, the other has to take. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { test, type TestContext } from "node:test"
import { layServer, tree } from "./kit/tree.ts"
import { World } from "./world.ts"
import { PLACE } from "../../test/place.ts"

/** Four starts of a real server and three copies of its packages: 20 s alone, and ten times that on a crowded computer. */
const LIMIT = { timeout: 300_000 }

/** This tree as somebody has it unpacked, under another number. */
function checkout(world: World, version: string): string {
  const to = join(world.root, "work", `checkout-${version}`)
  layServer(to, version)
  // As deep as it lies here, so what it brings in is found there too.
  mkdirSync(join(to, "server/program/test"))
  copyFileSync(join(tree, "install/test/kit/real-main.ts"), join(to, "server/program/test/real-main.ts"))
  writeFileSync(join(to, "server/program/src/main.ts"), 'import "../test/real-main.ts"\n')
  return to
}

function madeUp(t: TestContext): { world: World; nebrio(...words: string[]): { code: number | null; out: string } } {
  // Before the folder goes, which `World` sees to: the server runs on by itself otherwise.
  const end: (() => void)[] = []
  t.after(() => end.forEach((f) => f()))
  // No service manager: setup starts the server by itself then, and no unit of this computer is near.
  const world = new World(t, { services: false })
  symlinkSync("/usr/bin/readlink", join(world.bin, "readlink"))
  world.ready = [`linux-${process.arch === "arm64" ? "arm64" : "x86_64"}`]
  // A short one, and not below this tree: the system allows a socket's whole path 107 bytes, and nobody knows how deep the tree lies.
  const sockets = mkdtempSync(join(PLACE, "s-"))
  t.after(() => rmSync(sockets, { recursive: true, force: true }))
  Object.assign(world.env, { XDG_RUNTIME_DIR: sockets, NEBRIO_CLAUDE: "none", NEBRIO_CODEX: "none" })
  world.publishNode()
  const nebrio = (...words: string[]) => {
    const r = spawnSync(join(world.home, ".local/bin/nebrio"), words, { env: world.env, cwd: world.home, encoding: "utf8", timeout: 30_000 })
    return { code: r.status, out: `${r.stdout}${r.stderr}` }
  }
  end.push(() => {
    if (!existsSync(join(world.home, ".local/bin/nebrio"))) return
    nebrio("stop")
  })
  return { world, nebrio }
}

test("put in, brought up to date, put in again and taken off, with the real setup, server and uninstall", LIMIT, async (t) => {
  const { world, nebrio } = madeUp(t)
  const install = (version: string, ...more: string[]) => world.run("install-host.sh", ["--lies-in", join(world.root, "work", `checkout-${version}`), ...more])
  checkout(world, "1.4.0")
  checkout(world, "1.4.1")

  const first = await install("1.4.0", "--yes")
  assert.equal(first.code, 0, first.all)
  assert.equal(readlinkSync(join(world.place, "current")), "1.4.0")
  const running = (): string => {
    const r = nebrio("status", "--json")
    assert.equal(r.code, 0, r.out)
    return (JSON.parse(r.out) as { server: { status: { version: string } } }).server.status.version
  }
  assert.equal(running(), "1.4.0")
  const who = readFileSync(join(world.state, "identity/server.key"))

  // The server that runs is of the new version once setup is through, and is still the same server.
  const next = await install("1.4.1", "--yes")
  assert.equal(next.code, 0, next.all)
  assert.match(next.out, /Nebrio 1\.4\.0 is replaced by 1\.4\.1/)
  assert.equal(running(), "1.4.1")
  assert.deepEqual(readFileSync(join(world.state, "identity/server.key")), who)

  const same = await install("1.4.1")
  assert.deepEqual([same.code, /is installed already/.test(same.out)], [0, true], same.all)

  // Everything the installer put there is named in `installed.json`, so the server's own command takes it off.
  const off = nebrio("uninstall", "--yes")
  assert.equal(off.code, 0, off.out)
  assert.ok(!existsSync(world.place), `left: ${JSON.stringify(Object.keys(world.picture()).filter((p) => p.includes("lib/nebrio-host")).slice(0, 5))}\n${off.out}`)
  for (const name of ["nebrio", "nb"]) assert.ok(!existsSync(join(world.home, ".local/bin", name)), name)
  assert.ok(existsSync(join(world.state, "identity/server.key")), "pairings stay")
})

test("the word for sessions left open is one the server's setup knows, and an older one isn't", LIMIT, async (t) => {
  const { world, nebrio } = madeUp(t)
  const from = checkout(world, "1.4.0")
  const done = await world.run("install-host.sh", ["--lies-in", from, "--yes", "--leave-older-sessions"])
  assert.equal(done.code, 0, done.all)
  assert.equal(nebrio("setup", "--yes", "--leave-sessions").code, 64)
  assert.equal(basename(readlinkSync(join(world.place, "current"))), "1.4.0")
})
