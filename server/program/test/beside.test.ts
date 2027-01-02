/** `nebrio setup --beside` (PROTOCOL §11.10, SAFETY TS-33): a server next to a Nebrio that stays for now. It has places of its own, and the other one's are never touched. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { readRow, rowAt } from "../src/port-row.ts"
import { restartArgv, systemdUnitPath } from "../src/service.ts"
import { everything, madeUpComputer, putOlder, type Computer } from "./kit/computer.ts"
import { makeWorld, TREE, type World } from "./kit/scratch.ts"

const OWN = ["home/.config/systemd/user/nebrio-host-beside.service", "home/.local/bin/nebrio-beside", "home/.local/lib", "st/nebrio-host-beside"]
/** All but what is the new server's own, and what a server writes while it runs. */
const theOthers = (w: World): Record<string, string> => everything(w.dir, (rel) => OWN.some((o) => rel === o || rel.startsWith(`${o}/`)) || /^(nebrio-host-[0-9a-f]{8}|unpacked-)/.test(rel))

/** The names of what is another; the letters themselves would be a comparison of hours. */
const changed = (a: Record<string, string>, b: Record<string, string>): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort()

async function on(f: (w: World, beside: Computer) => Promise<void>, o: Parameters<typeof madeUpComputer>[1] = {}): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w, { beside: true, ...o })
  try {
    await f(w, c)
  } finally {
    await c.stop()
    w.done()
  }
}

test("TS-33: beside the older Nebrio: it runs on, not a letter of it or of the agents' settings is another, and nobody is asked for a yes; uninstall takes just its own away", () =>
  on(async (w, c) => {
    const older = putOlder(w, c)
    fs.mkdirSync(path.join(w.home, ".local", "lib"))
    const before = theOthers(w)
    const look = await c.run(["setup", "--beside", "--look"])
    assert.equal(look.code, 0, look.err)
    assert.deepEqual([changed(theOthers(w), before), fs.existsSync(c.state)], [[], false], "looking changes nothing")
    const r = await c.run(["setup", "--beside", "--yes"])
    assert.equal(r.code, 0, r.out + r.err)
    assert.deepEqual(r.asked, [])
    for (const out of [look.out, r.out]) {
      assert.match(out, /The older Nebrio.* keeps running as it does: nothing of it is changed or read\./)
      assert.match(out, /ports 6327 \(apps\), 6328 \(web links\) and 6329/)
    }
    assert.deepEqual(changed(theOthers(w), before), [])
    assert.deepEqual([c.older.running, c.older.enabled], [true, true])
    assert.ok(!c.told.some((t) => /\bnebrio\.service\b.*|\b(disable|stop)\b/.test(t) && !/ (show|is-active|is-enabled) /.test(t)), c.told.join("; "))

    const root = path.join(w.home, ".local", "lib", "nebrio-host-beside")
    assert.equal(fs.readlinkSync(path.join(w.home, ".local", "bin", "nebrio-beside")), path.join(root, "current", "nebrio"))
    const unit = fs.readFileSync(systemdUnitPath(w.home, { beside: true }), "utf8")
    assert.ok(unit.includes(`ExecStart=${path.join(root, "current", "nebrio")} run\n`) && unit.includes(`NEBRIO_STATE=${c.state}`), unit)
    assert.ok(c.server()!.lies.beside)

    // What is to be typed names its own command: `nebrio` is the older one's here.
    assert.match(r.out, /`nebrio-beside pair` shows a code/)
    assert.doesNotMatch(r.out + (await c.run(["doctor", "--beside"])).out + (await c.run(["help", "setup", "--beside"])).out, /\bnebrio (setup|pair|hooks|shell|status|doctor)\b/)
    const status = await c.run(["status", "--beside"])
    assert.equal(status.code, 0)
    for (const name of ["Claude Code", "Codex"]) assert.match(status.out, new RegExp(`^nebrio: ${name}: (?!.*${name}).+$`, "m"), "the agent is named once in its line")
    assert.equal((await c.run(["status"])).code, 70, "without the word it is the usual server that is meant")

    for (const args of [["hooks", "on"], ["hooks", "show"], ["shell", "on"]]) {
      const no = await c.run([...args, "--beside"])
      assert.deepEqual([no.code, /beside another Nebrio/.test(no.err)], [1, true], args.join(" "))
    }
    assert.match((await c.run(["hooks", "status", "--beside"])).out, /aren't in/)
    assert.equal((await c.run(["hooks", "off", "--beside"])).code, 0)
    assert.deepEqual(changed(theOthers(w), before), [])

    const off = await c.run(["uninstall", "--beside", "--forget-everything"])
    assert.equal(off.code, 0, off.out + off.err)
    assert.match(off.out, /the other Nebrio, which/)
    assert.deepEqual(changed(theOthers(w), before), [])
    assert.deepEqual([c.server() === null, fs.existsSync(root), fs.existsSync(c.state), fs.existsSync(systemdUnitPath(w.home, { beside: true })), fs.readdirSync(older.bin)], [true, false, false, false, ["nb", "nebrio"]])
  }))

test("TS-33: beside a server of this very program: another row though that one is stopped, its hooks stay as they are over the other's start and end, and each uninstall leaves the other", async () => {
  const w = makeWorld()
  const one = madeUpComputer(w)
  const two = madeUpComputer(w, { beside: true, programFolder: one.host.programFolder })
  try {
    assert.equal((await one.run(["setup", "--yes"])).code, 0)
    assert.equal((await one.run(["hooks", "on", "--yes"])).code, 0)
    assert.equal((await one.run(["shell", "on"])).code, 0)
    await one.stop()
    const settings = path.join(w.claudeConfigDir, "settings.json")
    const mine = () => [settings, path.join(w.home, ".bashrc")].map((f) => fs.readFileSync(f, "utf8"))
    const before = mine()
    assert.match(before[0]!, /127\.0\.0\.1/)
    const r = await two.run(["setup", "--beside", "--yes"])
    assert.equal(r.code, 0, r.out + r.err)
    assert.deepEqual(r.asked, [])
    const row = readRow(two.state)
    assert.deepEqual(row.state === "ok" && row.row, rowAt(6330))
    const no = await two.run(["setup", "--beside", "--yes", "--port", "6325"])
    assert.deepEqual([no.code, /Port 6327 is your other Nebrio's/.test(no.err)], [1, true], no.err)
    assert.deepEqual(mine(), before)
    // The program out of the one's folder has a copy of its own.
    assert.ok(fs.existsSync(path.join(w.home, ".local", "lib", "nebrio-host-beside", "1.0.0", "nebrio")))
    assert.equal((await two.run(["uninstall", "--beside"])).code, 0)
    assert.deepEqual(mine(), before)
    assert.ok(fs.existsSync(path.join(w.home, ".local", "bin", "nebrio")) && fs.existsSync(systemdUnitPath(w.home)))
    assert.equal((await two.run(["setup", "--beside", "--yes"])).code, 0)
    assert.equal((await one.run(["uninstall"])).code, 0)
    assert.equal((await two.run(["status", "--beside"])).code, 0)
    assert.ok(fs.existsSync(path.join(w.home, ".local", "bin", "nebrio-beside")))
  } finally {
    await two.stop()
    await one.stop()
    w.done()
  }
})

test("a Mac and a computer that keeps no services: the same, each with its own names", async () => {
  await on(async (w, c) => {
    assert.equal((await c.run(["setup", "--beside", "--yes"])).code, 0)
    const own = path.join(w.home, "Library", "Application Support", "nebrio-host-beside")
    assert.equal(fs.readlinkSync(path.join(own, "program", "current")), "1.0.0")
    assert.match(fs.readFileSync(path.join(w.home, "Library", "LaunchAgents", "io.github.ljmerza.nebrio.host.beside.plist"), "utf8"), /<string>io\.github\.ljmerza\.nebrio\.host\.beside<\/string>/)
    assert.equal((await c.run(["uninstall", "--beside"])).code, 0)
  }, { shape: "mac" })
  await on(async (_w, c) => {
    const r = await c.run(["setup", "--beside", "--yes"])
    assert.equal(r.code, 0, r.err)
    assert.ok(c.server())
  }, { shape: "no_manager" })
  assert.deepEqual(restartArgv("linux", 7, { beside: true }).at(-1), "nebrio-host-beside.service")
  assert.deepEqual(restartArgv("darwin", 7, { beside: true }).at(-1), "gui/7/io.github.ljmerza.nebrio.host.beside")
})

test("words that don't go together are 64 before anything is looked at; the command's own name says for which server it is", () =>
  on(async (w, c) => {
    for (const args of [["setup", "--beside", "--leave-older-sessions"], ["status", "--beside", "--state", w.dir]]) assert.equal((await c.run(args)).code, 64, args.join(" "))
    // The launcher itself, with a stand-in for Node that says what it was given.
    const bin = path.join(w.dir, "called")
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, "node"), "#!/bin/sh\nshift\necho \"$*\"\n", { mode: 0o755 })
    fs.symlinkSync(path.join(TREE, "nebrio"), path.join(bin, "nebrio-beside"))
    assert.equal(spawnSync(path.join(bin, "nebrio-beside"), ["pair", "--light"], { env: { PATH: "/usr/bin:/bin", NEBRIO_NODE: path.join(bin, "node") }, encoding: "utf8" }).stdout, "--beside pair --light\n")
  }))
