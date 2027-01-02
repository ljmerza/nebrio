/** `nebrio setup` and `nebrio uninstall` (PROTOCOL §10.7, §11.10; DESIGN §11.1, §11.4), each in a throwaway home with a made-up service manager. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { NOT_THE_MAKERS } from "../../way-in/src/index.ts"
import { installedPath, readInstalled } from "../src/installed.ts"
import { systemdUnitPath } from "../src/service.ts"
import { MARK_BEGIN, sourcedFile } from "./kit/shell-marks.ts"
import { setup } from "../src/setup.ts"
import { everything, madeUpComputer, socketsOf, unpackedRelease, type Computer } from "./kit/computer.ts"
import { pair } from "./kit/device.ts"
import { until, wayInPort } from "./kit/flow.ts"
import { freePort, makeWorld, TREE, type World } from "./kit/scratch.ts"

const root = (w: World): string => path.join(w.home, ".local", "lib", "nebrio-host")
const link = (w: World, name = "nebrio"): string => path.join(w.home, ".local", "bin", name)
const RC = "# my own\nalias ll='ls -l'\nexport EDITOR=vi\n"
const LINK = /(nebrio:\/\/\S+|https?:\/\/\S+#\S+)/
/** What a running server writes by itself, whoever asks what. */
const serversOwn = (rel: string): boolean => (rel.startsWith("st/nebrio-host/") && !/^st\/nebrio-host\/((installed|setup-notes)\.json|shell(\/.*)?)$/.test(rel)) || /^nebrio-host(\/|$)/.test(rel)

async function on(f: (w: World, c: Computer) => Promise<void>, o: Parameters<typeof madeUpComputer>[1] = {}): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w, o)
  try {
    await f(w, c)
  } finally {
    await c.stop()
    w.done()
  }
}
/** At a terminal, with these answers, and a phone that takes the code it shows. */
async function setUp(c: Computer, answers: boolean[], name?: string): Promise<{ out: string; asked: string[]; deviceId: string }> {
  const b = c.begin(["setup"], { answers })
  const code = await until(() => LINK.exec(b.io.out())?.[1], "the pairing code, shown without another command")
  const phone = await pair(wayInPort(c.server()!), code, name)
  assert.equal(await b.done, 0, b.io.text())
  return { out: b.io.out(), asked: b.io.asked, deviceId: phone.deviceId }
}

test("T-9.1, T-13.5, TS-96 (command): setup takes an unpacked release to a running, paired server in one go; whose program this isn't stands before all else; what it put in is written down", () =>
  on(async (w, c) => {
    fs.writeFileSync(path.join(w.home, ".bashrc"), RC)
    const { out, asked } = await setUp(c, [true, false], "Choir Phone")
    assert.ok(out.startsWith(`nebrio: ${NOT_THE_MAKERS}\n`), out.slice(0, 200))
    assert.match(out, /paired: Choir Phone/i)
    assert.match(out, /Nebrio is set up\.\n$/)
    assert.equal(asked.length, 2, "the shell line and the hooks, once each")
    assert.match(asked[0]!, /your own shell[\s\S]*\[y\/N\]/)

    assert.equal(fs.readlinkSync(path.join(root(w), "current")), "1.0.0")
    assert.equal(fs.readlinkSync(path.join(root(w), "current", "linked")), "src", "links are kept as they are")
    for (const n of ["nebrio", "nb"]) assert.equal(fs.readlinkSync(link(w, n)), path.join(root(w), "current", "nebrio"))
    assert.ok(fs.readFileSync(systemdUnitPath(w.home), "utf8").includes(`ExecStart=${path.join(root(w), "current", "nebrio")} run\n`), "through `current`, so that an update is followed")
    assert.equal(fs.statSync(c.state).mode & 0o777, 0o700)
    const got = readInstalled(c.state)
    assert.ok(got.state === "ok")
    assert.deepEqual([...new Set(got.items.map((i) => i.kind))].sort(), ["file", "folder", "path_link", "service", "shell_line"])
    assert.equal(fs.statSync(installedPath(c.state)).mode & 0o777, 0o600)
  }))

test("setup says what is so of signing out: the server goes on, ends, or it can't be told", async () => {
  for (const [is, says] of [["yes", /It goes on when you sign out\.$/m], ["no", /It ends when you sign out\. So that it goes on: loginctl enable-linger$/m], [null, /It ends when you sign out, unless your user may linger: loginctl enable-linger$/m]] as const) {
    await on(async (_w, c) => {
      c.lingers.is = is
      const r = await c.run(["setup", "--yes"])
      assert.equal(r.code, 0, r.out + r.err)
      assert.match(r.out, says)
      assert.ok(c.told.includes("loginctl show-user 1000 --property=Linger"))
    })
  }
})

test("a Mac: the program, the state and the launch agent stand where the contract puts them there", () =>
  on(async (w, c) => {
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 0, r.out + r.err)
    const own = path.join(w.home, "Library", "Application Support", "nebrio-host")
    assert.equal(fs.readlinkSync(path.join(own, "program", "current")), "1.0.0")
    assert.ok(fs.existsSync(path.join(own, "state", "settings.json")) || fs.readdirSync(path.join(own, "state")).length > 0)
    assert.ok(fs.existsSync(path.join(w.home, "Library", "LaunchAgents", "io.github.ljmerza.nebrio.host.plist")))
    assert.equal((await c.run(["uninstall"])).code, 0)
    assert.deepEqual([c.server(), fs.existsSync(path.join(own, "program")), fs.existsSync(path.join(own, "state"))], [null, false, true])
  }, { shape: "mac" }))

test("setup a second time changes nothing (no file, no word to the service manager) and asks nothing again; what went missing is put back, and only that", async () => {
  // The same port at both starts: it stands in the hooks' address.
  const hooks = await freePort()
  await on(async (w, c) => {
    fs.writeFileSync(path.join(w.home, ".bashrc"), RC)
    await setUp(c, [true, true])
    const before = everything(w.dir, serversOwn)
    const told = c.told.length
    const again = await c.run(["setup"], { answers: [] })
    assert.equal(again.code, 0, again.out + again.err)
    assert.deepEqual(everything(w.dir, serversOwn), before)
    assert.deepEqual(c.told.slice(told).filter((t) => !/ (show|is-active|is-enabled) ?/.test(`${t} `)), [])

    fs.rmSync(link(w))
    fs.rmSync(sourcedFile(c.state))
    await c.stop()
    const mended = await c.run(["setup"], { answers: [] })
    assert.equal(mended.code, 0, mended.out + mended.err)
    assert.ok(c.server(), "started again")
    assert.deepEqual(everything(w.dir, serversOwn), before)
  }, { server: { ports: { wayIn: 0, hooks, web: null } } })
})

test("PROTOCOL §10.7, after an update: a newer release becomes the current one, the server that runs is ended and that one started; an older one changes nothing and says so, 1", () =>
  on(async (w, c) => {
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    const newer = madeUpComputer(w, { version: "1.1.0", programFolder: unpackedRelease(w, "1.1.0"), host: { service: c.host.service } })
    const r = await newer.run(["setup", "--yes"])
    assert.equal(r.code, 0, r.err)
    assert.equal(fs.readlinkSync(path.join(root(w), "current")), "1.1.0")
    assert.ok(c.told.some((t) => t.includes("restart")), c.told.join("; "))
    assert.equal(c.server()!.status().version, "1.1.0")
    assert.match(r.out, /Nebrio 1\.1\.0 runs now, in place of 1\.0\.0\. Sessions went on\./)
    const before = everything(w.dir, serversOwn)
    const older = await c.run(["setup", "--yes"])
    assert.equal(older.code, 1, older.err)
    assert.match(older.err, /Nebrio 1\.1\.0 runs here and is newer than this 1\.0\.0\. Everything is as it was\./)
    assert.deepEqual(everything(w.dir, serversOwn), before)
    // With no server that runs, what is installed counts: it stays.
    await c.stop()
    const still = await c.run(["setup", "--yes"])
    assert.equal(still.code, 0, still.err)
    assert.match(still.out, /1\.1\.0 is installed already and is newer/)
    assert.equal(c.server()!.status().version, "1.1.0")
  }))

for (const shape of ["linux", "mac", "no_manager"] as const) {
  test(`PROTOCOL §10.7: a newer server that shows no life is taken away again, and the one before is put back and runs, 1 (${shape})`, () =>
    on(async (w, c) => {
      assert.equal((await c.run(["setup", "--yes"])).code, 0)
      const at = shape === "mac" ? path.join(w.home, "Library", "Application Support", "nebrio-host", "program") : root(w)
      const newer = madeUpComputer(w, { version: "1.1.0", shape, programFolder: unpackedRelease(w, "1.1.0"), host: { service: c.host.service, startAlone: c.host.startAlone } })
      c.dead.add(path.join(at, "1.1.0"))
      const r = await setup({ home: w.home, env: c.env, platform: c.platform, lies: { ...socketsOf(c, w), terminals: path.join(c.state, "berths") }, host: newer.host, yes: true, waitMs: 1_500 })
      assert.deepEqual([r.ok, r.exitCode], [false, 1], JSON.stringify(r.steps))
      assert.match(r.steps.at(-1)!.says, /Nebrio 1\.1\.0 showed no life within 2 minutes\. Nebrio 1\.0\.0 is back and runs\./)
      assert.equal(c.server()!.status().version, "1.0.0")
      assert.equal(fs.readlinkSync(path.join(at, "current")), "1.0.0")
      // The same, once it does live.
      c.dead.clear()
      assert.equal((await newer.run(["setup", "--yes"])).code, 0)
      assert.equal(c.server()!.status().version, "1.1.0")
    }, { shape }))
}

test("PROTOCOL §10.7: with sudo nothing is done, 1; in a container root may", async () => {
  await on(async (w, c) => {
    const { service } = c.host
    c.host.service = (p) => ({ ...service(p), uid: 0 })
    const before = everything(w.dir)
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 1)
    assert.match(r.err, /^nebrio: Set up from your own account: root would get/)
    assert.deepEqual(everything(w.dir), before)
  })
  await on(async (_w, c) => {
    const { service } = c.host
    c.host.service = (p) => ({ ...service(p), uid: 0 })
    assert.doesNotMatch((await c.run(["setup", "--yes"])).err, /your own account/)
  }, { shape: "container" })
})

test("`installed.json` has the program's folder also when setup is run from there, so that uninstall takes it away", () =>
  on(async (w, c) => {
    const at = path.join(root(w), "1.0.0")
    fs.mkdirSync(root(w), { recursive: true })
    fs.renameSync(c.host.programFolder, at)
    fs.symlinkSync("1.0.0", path.join(root(w), "current"))
    c.host.programFolder = at
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    assert.equal((await c.run(["uninstall"])).code, 0)
    assert.ok(!fs.existsSync(root(w)))
  }))

test("setup says what it couldn't do and how to mend it, 1: in a container without the server; a service or a command of somebody else's in the place; 64 for words it doesn't have", async () => {
  await on(async (_w, c) => {
    const r = await c.run(["setup"])
    assert.equal(r.code, 1)
    assert.match(r.err, /Start it with `nebrio run`/)
  }, { shape: "container" })
  await on(async (w, c) => {
    fs.mkdirSync(path.dirname(systemdUnitPath(w.home)), { recursive: true })
    fs.writeFileSync(systemdUnitPath(w.home), "[Unit]\nDescription=Mine\n")
    fs.mkdirSync(path.dirname(link(w)), { recursive: true })
    fs.writeFileSync(link(w), "mine\n")
    const r = await c.run(["setup"])
    assert.equal(r.code, 1)
    assert.match(r.err, /isn't Nebrio's/)
    assert.equal((await c.run(["uninstall"])).code, 0)
    assert.equal(fs.readFileSync(link(w), "utf8"), "mine\n")
    assert.equal(fs.readFileSync(systemdUnitPath(w.home), "utf8"), "[Unit]\nDescription=Mine\n")
    for (const args of [["setup", "now"], ["setup", "--minutes", "3"], ["uninstall", "all"], ["uninstall", "--nonsense"]]) assert.equal((await c.run(args)).code, 64, args.join(" "))
  })
})

test("where nothing keeps services the server is started by itself, and uninstall stops it", () =>
  on(async (_w, c) => {
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(c.server())
    const u = await c.run(["uninstall"])
    assert.equal(u.code, 0, u.out + u.err)
    assert.match(u.out, /The server is stopped/)
  }, { shape: "no_manager" }))

test("nothing is written through a link: a program folder reached by one stops setup and is named", () =>
  on(async (w, c) => {
    const away = path.join(w.dir, "away")
    fs.mkdirSync(away)
    fs.mkdirSync(path.dirname(root(w)), { recursive: true })
    fs.symlinkSync(away, root(w))
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 1)
    assert.match(r.err, /nebrio-host is a link, and Nebrio writes through none/)
    assert.deepEqual(fs.readdirSync(away), [])
  }))

test("uninstall: the person reads what goes and what stays, then the files are to the byte as before setup, the pairings and settings are still there, and doing it again finds nothing", () =>
  on(async (w, c) => {
    fs.writeFileSync(path.join(w.home, ".bashrc"), RC, { mode: 0o640 })
    fs.writeFileSync(path.join(w.home, ".zshrc"), "setopt autocd\n\n\n")
    fs.writeFileSync(path.join(w.claudeConfigDir, "settings.json"), `{\n  "model": "opus",\n  "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "say done" } ] } ] }\n}\n`)
    fs.mkdirSync(path.join(w.claudeConfigDir, "projects", "p"), { recursive: true })
    fs.writeFileSync(path.join(w.claudeConfigDir, "projects", "p", "a.jsonl"), "{}\n")
    const before = everything(w.home)
    const { deviceId } = await setUp(c, [true, true])
    assert.notDeepEqual(everything(w.home), before)
    assert.ok(fs.readFileSync(path.join(w.home, ".zshrc"), "utf8").includes(MARK_BEGIN))

    const r = await c.run(["uninstall"], { answers: [] })
    assert.equal(r.code, 0, r.out + r.err)
    assert.equal(c.server(), null, "the service stopped it")
    const [goes, stays] = [r.out.indexOf("What goes:"), r.out.indexOf("What stays:")]
    assert.ok(goes >= 0 && stays > goes && r.out.indexOf("is gone") > stays, r.out)
    // Claude Code's settings hold what they held; how a list there was spaced is the upkeep's writer's.
    const settings = path.join(".claude", "settings.json")
    const now = everything(w.home)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.home, settings), "utf8")), { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } })
    before[settings] = now[settings]!
    assert.deepEqual(now, before)
    const left = readInstalled(c.state)
    assert.ok(left.state !== "ok" || left.items.length === 0)
    assert.ok(fs.readFileSync(path.join(c.state, "devices.json"), "utf8").includes(deviceId))
    assert.ok(r.out.includes(c.state) && r.out.includes("--forget-everything"), r.out)
    assert.equal((await c.run(["uninstall"])).code, 0)
    assert.deepEqual(everything(w.home), before)
  }))

test("without installed.json uninstall goes by Nebrio's marks alone and says what it couldn't be sure of; a block changed by hand is left and said", () =>
  on(async (w, c) => {
    fs.writeFileSync(path.join(w.home, ".bashrc"), RC)
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    assert.equal((await c.run(["shell", "on"])).code, 0)
    const block = fs.readFileSync(path.join(w.home, ".bashrc"), "utf8").slice(RC.length).trim().split("\n")
    fs.writeFileSync(path.join(w.home, ".zshrc"), `${block[0]}\nsomething of mine\n${block.at(-1)}\n`)
    fs.rmSync(installedPath(c.state))
    const r = await c.run(["uninstall"])
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /no list of what was put in/)
    assert.match(r.out, /nothing says that setup made it, so it stays/)
    assert.match(r.out, /\.zshrc was changed by hand, so it stays/)
    assert.equal(fs.readFileSync(path.join(w.home, ".bashrc"), "utf8"), RC)
    assert.match(fs.readFileSync(path.join(w.home, ".zshrc"), "utf8"), /something of mine/)
    assert.ok(!fs.existsSync(systemdUnitPath(w.home)) && !fs.existsSync(link(w)), "both carry marks only Nebrio's have")
    assert.ok(fs.existsSync(path.join(root(w), "1.0.0")))
  }))

test("--forget-everything takes pairings, settings and logs too; what isolated sessions said and made, an account's folder and an agent's own conversations stay; a folder that isn't Nebrio's is left", () =>
  on(async (w, c) => {
    const own = path.join(w.claudeConfigDir, "projects", "p", "a.jsonl")
    fs.mkdirSync(path.dirname(own), { recursive: true })
    fs.writeFileSync(own, "{}\n")
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    await c.stop()
    const stay = ["less-reach/s1/agent/b.jsonl", "copies/s1/work.ts", "sealed/s2.patch", "agent-folders/claude_code/ac-2/made-up"]
    for (const s of stay) {
      fs.mkdirSync(path.dirname(path.join(c.state, s)), { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(c.state, s), "{}\n")
    }
    const r = await c.run(["uninstall", "--forget-everything"])
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(Object.entries(everything(c.state)).filter(([, v]) => !v.startsWith("folder")).map(([k]) => k), [...stay].sort())
    assert.ok(fs.existsSync(own))
    assert.match(r.out, /What isolated sessions said and made and nobody took over stays in/)
    assert.match(r.out, /The accounts you added stay/)

    const other = path.join(w.home, "photos")
    fs.mkdirSync(other, { mode: 0o700 })
    fs.writeFileSync(path.join(other, "one.jpg"), "1")
    for (const at of [other, w.home]) {
      const bad = await c.run(["uninstall", "--forget-everything", "--state", at])
      assert.equal(bad.code, 1)
      assert.match(bad.err, /doesn't look like Nebrio's own folder/)
    }
    assert.ok(fs.existsSync(path.join(other, "one.jpg")) && fs.existsSync(own))
  }))

test("NS-27: with nobody there nothing asks and nothing waits: without a terminal, with --yes or --no-input each command ends by itself; inside an agent's session setup asks nothing and shows no code", () =>
  on(async (_w, c) => {
    const never = { ask: async (q: string): Promise<boolean> => assert.fail(`asked: ${q}`) }
    const ways: [string[], object][] = [[[], { tty: false }], [["--yes"], { tty: false }], [["--no-input"], { tty: false }], [["--no-input", "--json"], { tty: true }]]
    for (const [flags, io] of ways) {
      for (const cmd of [["setup"], ["doctor"], ["logs"], ["shell"], ["agents"], ["uninstall"]]) {
        const r = await c.run([...cmd, ...flags], { ...never, ...io })
        assert.ok(r.code <= 3, `${cmd.join(" ")} ${flags.join(" ")}: ${r.code} ${r.err}`)
        assert.doesNotMatch(r.out, LINK)
      }
    }
    const inside = await c.run(["setup"], { ...never, tty: true, parents: async () => [{ pid: 9_400_001, argv: ["/x/agent"], marked: true }] })
    assert.equal(inside.code, 0, inside.err)
    assert.doesNotMatch(inside.out, LINK)
    assert.equal((await c.run(["reset-pairing", "--no-input"], { ...never, tty: true })).code, 64)
  }))

test("the command finds its program through a link to it, however many, from any folder; as `nb` it is told so", async () => {
  const w = makeWorld()
  try {
    const dir = path.join(w.dir, "a b", "nebrio-host")
    fs.mkdirSync(path.join(dir, "server/program/src"), { recursive: true })
    fs.copyFileSync(path.join(TREE, "nebrio"), path.join(dir, "nebrio"))
    fs.writeFileSync(path.join(dir, "server/program/src/main.ts"), "console.log(process.argv.slice(2).join('|'))\n")
    fs.symlinkSync("nebrio-host", path.join(w.dir, "a b", "current"))
    fs.mkdirSync(path.join(w.home, "bin"))
    fs.symlinkSync(path.join("..", "..", "a b", "current", "nebrio"), path.join(w.home, "bin", "one"))
    fs.symlinkSync(path.join(w.home, "bin", "one"), path.join(w.home, "two"))
    fs.symlinkSync(path.join(w.home, "two"), path.join(w.home, "nb"))
    const go = (name: string) => spawnSync(path.join(w.home, name), ["sealed", "a task"], { cwd: "/", encoding: "utf8", env: { PATH: "/usr/bin:/bin", NEBRIO_NODE: process.execPath }, timeout: 20_000 })
    assert.equal(go("two").stdout, "sealed|a task\n")
    assert.equal(go("nb").stdout, "nb|sealed|a task\n")
  } finally {
    w.done()
  }
})
