/**
 * `nebrio setup` where the older Nebrio is (DESIGN §10.11, PROTOCOL §11.10; T-9.1, T-9.2; SAFETY TS-33). The older one is made up
 * after what is known of it, in a throwaway home; its service, its own command and Docker are the test's.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { writeCli } from "../../codec/src/index.ts"
import type { OlderProgramFile } from "../../../contract/ts/storage.ts"
import { readInstalled } from "../src/installed.ts"
import { parseSessions } from "../src/older-program.ts"
import { servicePath } from "../src/service.ts"
import { setup } from "../src/setup.ts"
import { everything, madeUpComputer, olderBlock, olderHook, olderStart, OWN_STATUS, putOlder, socketsOf, type Computer, type Shape } from "./kit/computer.ts"
import { sample } from "./kit/owner.ts"
import { makeWorld, type World } from "./kit/scratch.ts"

const OPEN = "NAME  FOLDER  AGENT\nPrint the alto parts  ~/code/choirbook  claude\n"
const NONE_LEFT = ["setup", "--yes", "--leave-older-sessions"]
/** The home without this program's own folder, which stays when a setup fails; the rest is the person's. */
const home = (w: World): Record<string, string> => everything(w.home, (r) => r === ".local/lib" || r === "Library/Application Support/nebrio-host" || r === "Library/Caches")
const readKept = (c: Computer): OlderProgramFile => JSON.parse(fs.readFileSync(path.join(c.state, "older-program.json"), "utf8"))
const itsFile = (c: Computer): string => servicePath(c.host.service([]))

async function on(f: (w: World, c: Computer) => Promise<void>, o: Parameters<typeof madeUpComputer>[1] = {}): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w, o)
  try {
    await f(w, c)
  } finally {
    c.fails.when = undefined
    await c.stop()
    w.done()
  }
}

/** The older program is as it was in every file, and runs; nothing of this one's is in the home. */
function untouched(w: World, c: Computer, before: Record<string, string>, why: string): void {
  assert.deepEqual(home(w), before, why)
  assert.deepEqual([c.older.running, c.older.enabled], [true, true], `${why}: the older one runs`)
  assert.equal(c.server(), null, `${why}: this one doesn't`)
  assert.ok(!fs.existsSync(path.join(c.state, "older-program.json")), `${why}: nothing was taken out, so nothing is written down`)
}

for (const shape of ["linux", "mac"] as Shape[]) {
  test(`T-9.1, TS-33 (${shape}): setup takes the older one's place in one go, each piece kept whole; the person's own lines stay byte for byte; its data is never opened`, () =>
    on(async (w, c) => {
      const it = putOlder(w, c)
      const data = everything(it.data)
      const was = { service: fs.readFileSync(it.service, "utf8"), rc: fs.readFileSync(it.rc, "utf8") }
      // Every way a file or a folder is opened through `fs`, watched for the older one's data.
      const opened: string[] = []
      const f = fs as unknown as Record<string, (...a: unknown[]) => unknown>
      const watched = ["readFileSync", "openSync", "readdirSync", "opendirSync", "createReadStream", "writeFileSync", "cpSync"]
      const real = Object.fromEntries(watched.map((n) => [n, f[n]!]))
      for (const n of watched) f[n] = (p, ...more) => {
        if (`${String(p)}/`.startsWith(`${it.data}/`)) opened.push(`${n} ${String(p)}`)
        return real[n]!(p, ...more)
      }
      let r: Awaited<ReturnType<Computer["run"]>>
      try {
        r = await c.run(NONE_LEFT)
      } finally {
        for (const n of watched) f[n] = real[n]!
      }
      assert.equal(r.code, 0, r.out + r.err)
      assert.deepEqual(opened, [])
      assert.deepEqual(everything(it.data), data)
      assert.ok(c.server())
      assert.deepEqual([c.older.running, c.older.enabled, fs.existsSync(it.service)], [false, false, false])
      const text = fs.readFileSync(it.settings, "utf8")
      const s = JSON.parse(text)
      assert.deepEqual(s, {
        model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "~/bin/my-own-check" }] }] },
        statusLine: { type: "command", command: OWN_STATUS, padding: 0 }, env: { MINE: "1" },
      })
      assert.ok(text.startsWith('{\n    "model": "opus",') && text.includes('"env":   {"MINE": "1"}'), "the rest isn't written anew")
      assert.equal(fs.readFileSync(it.rc, "utf8"), was.rc.replace(olderBlock(it.data), ""))
      assert.equal(fs.statSync(it.rc).mode & 0o777, 0o600)
      for (const n of ["nebrio", "nb"]) assert.match(fs.readlinkSync(path.join(it.bin, n)), /nebrio-host\/(program\/)?current\/nebrio$/)

      const kept = readKept(c)
      assert.deepEqual([kept.version, kept.dataFolder, kept.leftBehind], ["2.9.4", it.data, []])
      assert.deepEqual(kept.tookOut.filter((t) => t.path === it.service).map((t) => t.text), [was.service])
      assert.deepEqual(kept.tookOut.filter((t) => t.kind === "shell_line").map((t) => [t.path, t.text]), [[it.rc, olderBlock(it.data)]])
      assert.deepEqual(kept.tookOut.filter((t) => t.kind === "hook" && !t.text.includes("statusLine")).map((t) => JSON.parse(t.text)), [
        { hooks: { PreToolUse: [olderHook()] } }, { hooks: { Stop: [olderHook()] } }, { hooks: { SessionStart: [olderStart(it.data)] } },
      ])
      assert.equal(fs.statSync(path.join(c.state, "older-program.json")).mode & 0o777, 0o600)

      // Again: nothing of it is there any more; only its data, which stays.
      const before = [home(w), readKept(c)]
      const again = await c.run(["setup", "--yes"])
      assert.equal(again.code, 0, again.err)
      assert.doesNotMatch(again.out, /older Nebrio is out/)
      assert.deepEqual([home(w), readKept(c)], before)
    }, { shape }))
}

test("T-9.2, T-9.3, T-9.5: `--look` says beforehand what goes and from where, what isn't read, what to write down and what is open, changes nothing, and is the contract's record; so do the questions at a terminal", () =>
  on(async (w, c) => {
    const none = await c.run(["setup", "--look", "--json"])
    assert.deepEqual([none.code, JSON.parse(none.out)], [0, sample("cli.setup.older~none")])
    const it = putOlder(w, c, { sessions: OPEN })
    c.older.containers = ["nebrio-older-box"]
    c.older.volumes = ["nebrio-older-copy"]
    const before = home(w)
    const r = await c.run(["setup", "--look", "--json"])
    assert.equal(r.code, 0)
    const o = JSON.parse(r.out)
    writeCli("cli.setup.older", o)
    const like = sample("cli.setup.older")
    const says = (kind: string): string => like.takesOut.find((t: any) => t.kind === kind).says
    assert.deepEqual([o.found, o.version, o.running, o.dataFolder, o.openSessionsUnknown], [true, "2.9.4", true, it.data, false])
    assert.deepEqual(o.takesOut.map((t: any) => [t.kind, t.path]), [
      ["service", it.service], ["hook", it.settings], ["hook", it.settings], ["shell_line", it.rc],
      ["command", path.join(it.bin, "nebrio")], ["command", path.join(it.bin, "nb")], ["container", "nebrio-older-box"],
    ])
    for (const kind of ["container", "service", "shell_line"]) assert.equal(o.takesOut.find((t: any) => t.kind === kind).says, says(kind))
    assert.deepEqual(o.notRead.map((n: any) => n.what), like.notRead.map((n: any) => n.what))
    assert.ok(o.notRead.every((n: any) => n.writeDown && n.count === undefined), "how many would have to be read")
    assert.deepEqual(o.openSessions, [{ ...like.openSessions[0], folder: path.join(w.home, "code/choirbook") }])
    const words = (await c.run(["setup", "--look"])).out
    for (const x of ["~/.config/systemd/user/nebrio.service", "~/.claude/settings.json", "~/.bashrc", "~/.local/share/nebrio", '"Print the alto parts"', "nebrio-older-copy", "pairs again", "take the older app off", ...o.notRead.map((n: any) => n.writeDown)]) assert.ok(words.includes(x), x)
    untouched(w, c, before, "--look")
    assert.ok(!fs.existsSync(c.state))
    assert.ok(!c.told.some((t) => /\b(stop|disable|enable|rm|down)\b/.test(t)), "things were only asked")

    for (const answers of [[false], [true, false]]) {
      const no = await c.run(["setup"], { answers })
      assert.deepEqual([no.code, no.asked.length], [1, answers.length])
      assert.ok(no.out.includes("pairs again") && no.out.includes('"Print the alto parts"'))
      assert.match(no.err, /Everything is as it was/)
      untouched(w, c, before, `answered ${answers}`)
      assert.ok(!fs.existsSync(c.state))
    }
    assert.equal((await c.run(NONE_LEFT)).code, 0)
    assert.deepEqual(readKept(c).leftBehind, [{ name: "Print the alto parts", folder: path.join(w.home, "code/choirbook") }])
    assert.ok(c.told.includes("docker stop nebrio-older-box"))
  }))

test("TS-33 (agent_folder): `--yes` never answers for its open sessions, nor for ones that can't be listed; with nobody there nothing goes without it: 64, `needs_yes`, nothing changed", () =>
  on(async (w, c) => {
    putOlder(w, c)
    const before = home(w)
    const cases: [string[], string | null, RegExp][] = [
      [["--yes"], OPEN, /"Print the alto parts"/], [["--yes"], null, /couldn't be listed/], [["--yes"], "something else entirely\n", /couldn't be listed/], [["--yes"], "", /couldn't be listed/],
      [[], OPEN, /older Nebrio is on this computer/], [["--leave-older-sessions"], OPEN, /older Nebrio is on this computer/], [["--no-input"], OPEN, /older Nebrio is on this computer/],
    ]
    for (const [args, sessions, says] of cases) {
      c.older.sessions = sessions
      const r = await c.run(["setup", ...args])
      assert.equal(r.code, 64, `${args} ${sessions}: ${r.out}${r.err}`)
      assert.match(r.err, says)
      const j = await c.run(["setup", ...args, "--json"])
      const o = JSON.parse(j.out)
      writeCli("cli.refused", o)
      assert.deepEqual([j.code, o.cause, o.exitCode], [64, "needs_yes", 64])
      assert.match(o.says, says)
      untouched(w, c, before, args.join(" "))
      assert.ok(!fs.existsSync(c.state))
    }
    c.older.sessions = null
    assert.deepEqual(JSON.parse((await c.run(["setup", "--look", "--json"])).out).openSessionsUnknown, sample("cli.setup.older~cannot-list").openSessionsUnknown)
  }))

test("TS-33 (agent_folder): a hook with one word changed, one beside the person's own, a start script that runs more, a block that isn't whole: left and named, by doctor too; the rest goes", () =>
  on(async (w, c) => {
    const it = putOlder(w, c)
    const changed = { hooks: [{ type: "http", url: "http://localhost:47321/hooks", timeout: 10 }] }
    const shared = { hooks: [olderHook().hooks as any, { type: "command", command: "~/bin/mine" }].flat() }
    const joined = { hooks: [{ type: "command", command: `"${it.data}/bin/nebrio-session-start.sh" && ~/bin/mine` }] }
    const s0 = JSON.parse(fs.readFileSync(it.settings, "utf8"))
    s0.hooks = { PreToolUse: [changed, olderHook(), shared], SessionStart: [joined, olderStart(it.data)] }
    fs.writeFileSync(it.settings, JSON.stringify(s0, null, 2))
    const rc = fs.readFileSync(it.rc, "utf8").replace("# <<< nebrio shared terminals <<<\n", "")
    fs.writeFileSync(it.rc, rc)
    const r = await c.run(NONE_LEFT)
    assert.equal(r.code, 0, r.err)
    assert.equal((r.out.match(/A hook of the older Nebrio in ~\/\.claude\/settings\.json \((PreToolUse|SessionStart)\) isn't as it writes them, so it stays/g) ?? []).length >= 3, true, r.out)
    assert.match(r.out, /block of the older Nebrio in ~\/\.bashrc isn't whole/)
    assert.deepEqual(JSON.parse(fs.readFileSync(it.settings, "utf8")).hooks, { PreToolUse: [changed, shared], SessionStart: [joined] })
    assert.equal(fs.readFileSync(it.rc, "utf8"), rc)
    const d = JSON.parse((await c.run(["doctor", "--json"])).out).checks.find((x: any) => x.id === "older_program")
    assert.equal(d.state, "warning")
    assert.match(d.says, /stays|isn't/)
  }))

test("TS-33: a service, a link, a script or a status line that only has the name is the person's", () =>
  on(async (w, c) => {
    const unit = path.join(w.home, ".config", "systemd", "user", "nebrio.service")
    fs.mkdirSync(path.dirname(unit), { recursive: true })
    fs.writeFileSync(unit, "[Service]\nExecStart=/opt/lamps/on\n")
    const bin = path.join(w.home, ".local", "bin")
    fs.mkdirSync(bin, { recursive: true })
    fs.writeFileSync(path.join(bin, "nb"), "#!/bin/sh\n# my notebook\n", { mode: 0o755 })
    fs.writeFileSync(path.join(w.claudeConfigDir, "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "~/.local/share/nebrio-colours/line" } }))
    const before = home(w)
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 0, r.err)
    const after = home(w)
    for (const k of Object.keys(before)) assert.equal(after[k], before[k], k)
    assert.match(r.out, /nebrio\.service has the name of the older Nebrio's service and isn't one, so it stays/)
    assert.match(r.out, /\.local\/bin\/nb is something else already, so it stays/)
    assert.ok(!c.told.some((t) => / nebrio\.service/.test(t)), "its service isn't even asked about")
  }))

test("TS-33 (agent_folder): nothing is written through a link: settings, a start file, a service or the commands' folder that is one stays and is named, and what it leads to is as it was", () =>
  on(async (w, c) => {
    const it = putOlder(w, c)
    const away = path.join(w.dir, "away")
    fs.mkdirSync(away)
    const moved = [it.settings, it.rc, it.service, it.bin]
    for (const p of moved) {
      fs.renameSync(p, path.join(away, path.basename(p)))
      fs.symlinkSync(path.join(away, path.basename(p)), p)
    }
    const before = everything(away)
    const l = await c.run(["setup", "--look"])
    for (const x of [".bashrc", "nebrio.service", "settings.json"]) assert.match(l.out, new RegExp(`${x.replace(".", "\\.")}[^\\n]*link`), x)
    await c.run(NONE_LEFT)
    assert.deepEqual(everything(away), before)
    for (const p of moved) assert.ok(fs.lstatSync(p).isSymbolicLink(), p)
  }))

test("TS-33: links that lead into its data are told of and stay", () =>
  on(async (w, c) => {
    const it = putOlder(w, c)
    const beside = path.join(path.dirname(it.data), "orchard")
    fs.symlinkSync("nebrio", beside)
    const r = await c.run(NONE_LEFT)
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /The link ~\/\.local\/share\/orchard leads into ~\/\.local\/share\/nebrio; it stays/)
    assert.equal(fs.readlinkSync(beside), "nebrio")
  }))

test("TS-33: settings that can't be read are left and that is said", () =>
  on(async (w, c) => {
    const it = putOlder(w, c)
    fs.writeFileSync(it.settings, "{ broken")
    const r = await c.run(NONE_LEFT)
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /settings\.json can't be read as settings; if hooks/)
    assert.equal(fs.readFileSync(it.settings, "utf8"), "{ broken")
    assert.ok(!fs.existsSync(it.service))
  }))

test("in a container and where nothing keeps services: its hooks and block go, and nothing is asked of a service manager for it", async () => {
  for (const shape of ["container", "no_manager"] as Shape[]) {
    await on(async (w, c) => {
      const it = putOlder(w, c)
      if (shape === "container") c.host.startAlone([])
      if (shape === "container") for (let i = 0; i < 100 && !c.server(); i++) await new Promise((r) => setTimeout(r, 50))
      const r = await c.run(NONE_LEFT)
      assert.equal(r.code, 0, `${shape}: ${r.out}${r.err}`)
      assert.ok(!fs.readFileSync(it.settings, "utf8").includes("47321"))
      assert.ok(!fs.readFileSync(it.rc, "utf8").includes("nebrio shared terminals"))
      assert.ok(!c.told.some((t) => / nebrio\.service/.test(t)), c.told.join("\n"))
    }, { shape })
  }
})

test("TS-33 (agent_folder): whatever command to the service manager or Docker fails, the older one runs again and every file is byte for byte what it was", () =>
  on(async (w, c) => {
    putOlder(w, c)
    c.older.containers = ["nebrio-older-box"]
    const before = home(w)
    for (const which of ["disable nebrio.service", "docker stop nebrio-older-box", "enable --now nebrio-host.service", "stop nebrio.service"]) {
      c.fails.when = (t) => t.endsWith(which)
      const r = await c.run(NONE_LEFT)
      assert.equal(r.code, 1, which)
      assert.match(r.out + r.err, /back as it was, and it runs/, which)
      untouched(w, c, before, which)
      assert.ok(!fs.existsSync(itsFile(c)))
      const items = readInstalled(c.state)
      assert.ok(items.state !== "ok" || items.items.every((i) => (i.kind === "folder" || i.path === path.join(c.state, "program.json")) && fs.existsSync(i.path)), "nothing that is gone stays written down")
    }
    // Reading the services anew fails: after the older one's was taken out, and after this one's was put in.
    for (const nth of [1, 2]) {
      let n = 0
      c.fails.when = (t) => t.endsWith("daemon-reload") && ++n === nth
      assert.equal((await c.run(NONE_LEFT)).code, 1)
      untouched(w, c, before, `daemon-reload ${nth}`)
    }
    c.fails.when = undefined
    assert.equal((await c.run(NONE_LEFT)).code, 0)
    assert.ok(c.server() && !c.older.running)
  }))

test("TS-33: a server that is started and never answers: the older one is back", () =>
  on(async (w, c) => {
    putOlder(w, c)
    const before = home(w)
    const real = c.host.service
    const host = { ...c.host, service: (p: string[]) => ({ ...real(p), run: async (prog: string, args: string[]) => (args.includes("nebrio-host.service") ? { code: 0, out: "" } : real(p).run(prog, args)) }) }
    const r = await setup({ home: w.home, env: c.env, platform: "linux", lies: socketsOf(c, w), host, yes: true, leaveOlderSessions: true, waitMs: 300 })
    assert.equal(r.ok, false)
    assert.ok(r.steps.some((s) => s.what === "server" && s.did === "failed"))
    untouched(w, c, before, "no answer")
  }))

test("TS-33 (agent_folder): the disk refuses at every single step in turn: either this program runs and the older one is out, or that one runs and every file is as it was; never neither, never half", async () => {
  const names = ["writeFileSync", "renameSync", "rmSync", "symlinkSync", "mkdirSync", "chmodSync", "cpSync"] as const
  const f = fs as unknown as Record<string, (...a: unknown[]) => unknown>
  let back = 0
  let steps = 0
  for (let k = 1; ; k++) {
    assert.ok(k < 200, "it ends")
    let hit = ""
    await on(async (w, c) => {
      putOlder(w, c)
      const before = home(w)
      const real = Object.fromEntries(names.map((n) => [n, f[n]!]))
      let n = 0
      // What setup itself does in the home and to its own notes; the server's own writing is another test's.
      const its = (p: string): boolean => p.startsWith(w.home) || /\/(installed|setup-notes|older-program)\.json/.test(p)
      for (const name of names) f[name] = (...a) => {
        if (!hit && its(String(a[name === "symlinkSync" ? 1 : 0])) && ++n === k) {
          hit = `${name} ${path.relative(w.dir, String(a[0]))}`
          throw Object.assign(new Error("no room"), { code: "ENOSPC" })
        }
        return real[name]!(...a)
      }
      let r: Awaited<ReturnType<Computer["run"]>>
      try {
        r = await c.run(NONE_LEFT)
      } finally {
        for (const name of names) f[name] = real[name]!
      }
      if (c.server()) {
        assert.ok(!c.older.running && !c.older.enabled, `${hit}: not both`)
        assert.equal(readKept(c).tookOut.length, 8, hit)
        assert.ok(!home(w)[".config/systemd/user/nebrio.service"], hit)
        assert.ok(!fs.readFileSync(path.join(w.claudeConfigDir, "settings.json"), "utf8").includes("47321"), hit)
      } else {
        back++
        assert.equal(r.code, 1, hit)
        untouched(w, c, before, hit)
      }
    })
    if (!hit) break
    steps++
  }
  assert.ok(steps > 15 && back > 10, `${steps} steps, ${back} of them put it back`)
})

test("TS-33: a file somebody else changes in the middle is never written over: what was taken out of it stays kept, and that is said", () =>
  on(async (w, c) => {
    const it = putOlder(w, c)
    c.fails.when = (t) => {
      if (!t.includes("enable --now nebrio-host.service")) return false
      fs.appendFileSync(it.rc, "\nexport NEWER=1\n")
      return true
    }
    const r = await c.run(NONE_LEFT)
    assert.equal(r.code, 1)
    assert.match(fs.readFileSync(it.rc, "utf8"), /export NEWER=1\n$/)
    assert.match(r.out + r.err, /\.bashrc was changed meanwhile/)
    assert.equal(c.older.running, true)
    assert.ok(readKept(c).tookOut.some((t) => t.kind === "shell_line" && t.text === olderBlock(it.data)))
  }))

test("T-9.7: its packages and its desktop app are the system's: told of, with the command that takes them away, and never run", () =>
  on(async (w, c) => {
    putOlder(w, c)
    fs.mkdirSync(path.join(c.host.older.root!, "usr", "lib", "nebrio-server"), { recursive: true })
    const r = await c.run(["setup", "--look"])
    assert.match(r.out, /sudo apt remove nebrio-server/)
    assert.ok(!c.told.some((t) => t.includes("apt")))
  }))

test("T-9.2: what `nb ls` prints is read carefully: a line each with its folder, a heading; anything else isn't known, never 'none'", () => {
  assert.deepEqual(parseSessions("NAME  FOLDER  AGENT\nA b\t/x/y\tcodex\n~/z  Pump\n", "/h"), [{ name: "A b", folder: "/x/y", agent: "codex" }, { name: "Pump", folder: "/h/z", agent: "unknown" }])
  for (const odd of ["", "\n\n", "error: no server", "No sessions.\n", "plum fig pear"]) assert.equal(parseSessions(odd, "/h"), null, JSON.stringify(odd))
  assert.ok(!/\u001b/.test(JSON.stringify(parseSessions("x\u001b[2J  /a\n", "/h"))))
})
