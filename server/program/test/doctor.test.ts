/** `nebrio doctor` (PROTOCOL §10.7 `cli.doctor`), on a made-up computer: what it finds, what mends it, that it changes nothing and shows no secret. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { writeCli } from "../../codec/src/index.ts"
import { HOOK_PATH } from "../../asks/src/index.ts"
import { lookAtProcesses } from "../../upkeep/src/processes.ts"
import { doctorExit, versionAt } from "../src/doctor.ts"
import { askReleases } from "../src/host.ts"
import { everything, madeUpComputer, olderHook, type Computer } from "./kit/computer.ts"
import { pairThroughOwner } from "./kit/flow.ts"
import { sample, withOwner } from "./kit/owner.ts"
import { claudeStandIn, makeWorld, nothingLookedFor, type World } from "./kit/scratch.ts"
import { MARK_END } from "./kit/shell-marks.ts"

type Check = { id: string; state: string; says: string; why?: string; fix?: string }
type Report = { version: string; serverRunning: boolean; exitCode: number; checks: Check[] }
/** A key in the form of a real one, made up. */
const KEY = `sk-ant-api03-${"Ab3dEf9h".repeat(11)}-AA`
const ROW = JSON.stringify({ format: 1, ports: { apps: 6327, webLinks: 6328, hooks: 6329 }, chosenAt: 1 })

async function on(f: (w: World, c: Computer) => Promise<void>, o: Parameters<typeof madeUpComputer>[1] = {}, agent = true): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w, { ...o, server: { ...(agent ? { programs: { claude: claudeStandIn(w), codex: null } } : {}), ...o.server } })
  try {
    await f(w, c)
  } finally {
    await c.stop()
    w.done()
  }
}
async function look(c: Computer, host: Partial<Computer["host"]> = {}, env = {}): Promise<{ code: number; report: Report; by: Record<string, Check> }> {
  const r = await c.run(["doctor", "--json"], { host: { ...c.host, ...host }, env: { ...c.env, ...env } })
  const report = JSON.parse(r.out) as Report
  writeCli("cli.doctor", report as never)
  assert.equal(report.exitCode, r.code)
  return { code: r.code, report, by: Object.fromEntries(report.checks.map((x) => [x.id, x])) }
}
const samples = [...sample("cli.doctor").checks, ...sample("cli.doctor~not-running").checks, ...sample("cli.doctor~part-three").checks] as Check[]
const like = (id: string, state?: string): Check => samples.find((x) => x.id === id && (state === undefined || x.state === state))!

test("a server set up right: every check of the contract's list, nothing wrong, 0; nothing changed on the disk", () =>
  on(async (w, c) => {
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    await pairThroughOwner(c.server()!)
    const skip = (r: string): boolean => /^st\/nebrio-host\/log|^nebrio-host/.test(r)
    const before = everything(w.dir, skip)
    const { code, report } = await look(c)
    assert.deepEqual(report.checks.map((x) => x.id), ["service", "ports", "addresses", "certificate", "key_permissions", "state_folder", "agents", "hooks", "shell_line", "docker", "disk", "clock", "newest_version", "older_program", "accounts", "speech", "processes"])
    assert.deepEqual(report.checks.filter((x) => x.state !== "fine"), [])
    assert.deepEqual([code, report.serverRunning, report.version], [0, true, "1.0.0"])
    assert.deepEqual(everything(w.dir, skip), before)
    assert.match((await c.run(["doctor"])).out, /\n\nNothing needs doing on this computer\.\n$/)
  }))

test("cli.doctor~not-running: with the server stopped it looks at all it can from the files, in the sample's words, and changes nothing; 2; words it doesn't have are 3", () =>
  on(async (w, c) => {
    const none = await look(c)
    assert.equal(none.code, 2, "nothing is set up at all")
    assert.ok(!fs.existsSync(c.state), "it doesn't even make the state folder")
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    await c.stop()
    fs.writeFileSync(path.join(c.state, "program.json"), ROW)
    const before = everything(w.dir)
    const { code, report, by } = await look(c)
    assert.deepEqual([code, report.serverRunning], [2, false])
    assert.deepEqual(report.checks.filter((x) => x.state === "wrong"), [like("service", "wrong")])
    assert.deepEqual(by.speech, like("speech"))
    assert.deepEqual(everything(w.dir), before)
    const r = await c.run(["doctor", "now", "--json"])
    assert.equal(r.code, 3)
  }))

test("each thing that is wrong is named with what mends it, in the samples' words: a key others can read, a clock off, a new version, a full disk, hooks gone, a shell line changed, a port taken", () =>
  on(async (w, c) => {
    for (const a of [["setup", "--yes"], ["hooks", "on", "--yes"], ["shell", "on"]]) assert.equal((await c.run(a)).code, 0)
    assert.equal((await look(c)).code, 0)
    const old = await look(c, { newest: async () => ({ kind: "version", version: "1.1.0" }), clock: async () => ({ offMs: 41_000 }) })
    assert.deepEqual([old.code, old.by.newest_version!.fix], [1, "nebrio self-update on"])
    assert.deepEqual(old.by.clock, like("clock"))
    const hidden = await look(c, { processes: () => lookAtProcesses({ platform: "linux", proc: path.join(w.dir, "no-proc") }) })
    assert.deepEqual([hidden.code, hidden.by.agents!.state, hidden.by.processes!.state], [1, "fine", "warning"])
    assert.equal(hidden.by.processes!.says, "What runs below a session can't be seen on this computer.")
    const offline = await look(c, { newest: async () => ({ kind: "not_reached" }), clock: async () => null, docker: async () => ({ state: "no_answer" }) })
    assert.deepEqual([offline.code, offline.by.newest_version!.state, offline.by.clock!.state], [3, "not_checked", "not_checked"], "not looked at is never fine")
    assert.deepEqual(offline.by.docker, like("docker"))
    assert.equal((await look(c, { freeBytes: () => 1024 })).by.disk!.state, "warning")

    const key = path.join(c.state, "identity", "server.key")
    fs.chmodSync(key, 0o640)
    const open = await look(c)
    assert.equal(open.code, 2)
    const want = like("key_permissions")
    assert.deepEqual([open.by.key_permissions!.says, open.by.key_permissions!.fix], [want.says, `chmod 600 ${key}`])
    assert.equal(fs.statSync(key).mode & 0o777, 0o640, "it mends nothing itself")
    fs.chmodSync(key, 0o600)

    const rc = path.join(w.home, ".bashrc")
    fs.writeFileSync(rc, fs.readFileSync(rc, "utf8").replace(MARK_END, `echo mine\n${MARK_END}`))
    fs.writeFileSync(path.join(w.claudeConfigDir, "settings.json"), "{}\n")
    const gone = await look(c)
    assert.deepEqual([gone.code, gone.by.shell_line!.state, gone.by.hooks!.state, gone.by.hooks!.fix], [1, "warning", "warning", "nebrio hooks on"])

    await c.stop()
    fs.writeFileSync(path.join(c.state, "program.json"), ROW)
    const busy = await look(c, { portFree: async (p) => p !== 6328 })
    assert.equal(busy.by.ports!.state, "wrong")
    assert.ok(busy.by.ports!.says.includes("6328 (web links)"), busy.by.ports!.says)
  }))

test("2 something wrong, else 1 a warning, else 3 something not looked at, else 0", () => {
  const code = (...states: string[]): number => doctorExit(states.map((state) => ({ state })) as never)
  assert.deepEqual([code("fine"), code("fine", "warning"), code("warning", "not_checked"), code("not_checked", "wrong", "warning"), code("not_checked", "fine")], [0, 1, 1, 2, 3])
})

test("TS-130: the gate and \"always\" have to be of one mind, and the agent new enough: each that isn't is wrong, with what mends it", async () => {
  let always = true
  let saysVersion = "2.1.346"
  await withOwner((cmd) => {
    if (cmd.at === "way_in") return { ok: true, devices: 1, addresses: ["192.168.214.10"], wayIn: { kind: "on" } }
    return cmd.cmd === "for_doctor" ? { ok: true, always, claudeVersion: saysVersion, isolated: true, outside: { elsewhere: [], usual: [] }, speech: "ready", unlisted: null } : { ok: true, status: { startedAt: 0, hooksPort: 6329, agents: { claude: {} } } }
  }, async (x) => {
    const c = madeUpComputer(x.w)
    const file = path.join(x.w.claudeConfigDir, "settings.json")
    const settings = (gate: boolean): void => fs.writeFileSync(file, JSON.stringify({ hooks: {
      Stop: [{ hooks: [{ type: "http", url: `http://127.0.0.1:6329${HOOK_PATH}/Stop` }] }],
      ...(gate ? { PreToolUse: [{ matcher: "Agent", hooks: [{ type: "http", url: `http://127.0.0.1:6329${HOOK_PATH}/PreToolUse/gate` }] }] } : {}),
    } }))
    const hooks = async (): Promise<Check> => (await look(c)).by.hooks!
    settings(true)
    assert.equal((await hooks()).state, "fine")
    saysVersion = "2.1.294"
    const old = await hooks()
    assert.equal(old.state, "wrong")
    assert.match(old.says, /needs Claude Code 2\.1\.295; this is 2\.1\.294/)
    saysVersion = "2.1.295"
    assert.equal((await hooks()).state, "fine")
    settings(false)
    assert.deepEqual([(await hooks()).state, (await hooks()).fix], ["wrong", "nebrio hooks on"])
    settings(true)
    always = false
    assert.deepEqual([(await hooks()).state, (await hooks()).fix], ["wrong", "nebrio sealed note may-offer"])
  })
  // The gate, and no server: no helper starts anywhere.
  await on(async (w2, c) => {
    fs.writeFileSync(path.join(w2.claudeConfigDir, "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Agent", hooks: [{ type: "http", url: `http://127.0.0.1:6329${HOOK_PATH}/PreToolUse/gate` }] }] } }))
    const { by } = await look(c)
    assert.deepEqual([by.hooks!.state, by.hooks!.fix], ["wrong", "nebrio setup"])
  })
})

test("cli.doctor~part-three: what is left of the older one, a sign-in set outside, by its name and never its value, and an account's folder others can open", () =>
  on(async (w, c) => {
    const settings = path.join(w.claudeConfigDir, "settings.json")
    fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [olderHook()] } }))
    assert.deepEqual((await look(c)).by.older_program, like("older_program"))
    assert.equal((await c.run(["setup", "--yes", "--leave-older-sessions"])).code, 0)
    const { by } = await look(c)
    assert.deepEqual([by.older_program!.state, by.accounts!.state], ["fine", "fine"], "what mends it mends it")

    const here = await look(c, {}, { CLAUDE_CODE_OAUTH_TOKEN: KEY })
    assert.equal(here.by.accounts!.state, "warning")
    assert.match(here.by.accounts!.says, /^CLAUDE_CODE_OAUTH_TOKEN is set in this shell's environment/)
    assert.ok(!JSON.stringify(here.report).includes("Ab3dEf9h"))
    await c.stop()

    const one = path.join(c.state, "agent-folders", "claude_code", "ac-2")
    fs.mkdirSync(one, { recursive: true, mode: 0o700 })
    // Nobody may open it, not even the owner: it isn't.
    fs.writeFileSync(path.join(one, "made-up"), "made up", { mode: 0o000 })
    assert.match((await look(c)).by.accounts!.says, /^1 added account has a folder of its own, which only you can open/)
    fs.chmodSync(one, 0o755)
    const bad = (await look(c)).by.accounts!
    assert.deepEqual([bad.state, bad.fix], ["wrong", `chmod 700 ${one}`])
  }))

test("cli.doctor~part-three: set in the server's own environment it is said as the sample says it", async () => {
  const w = makeWorld()
  const env = { CLAUDE_CODE_OAUTH_TOKEN: KEY }
  const c = madeUpComputer(w, { server: { programs: { claude: claudeStandIn(w), codex: null }, env: { ...w.env, ...env }, test: { upkeep: nothingLookedFor(w) } } })
  try {
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    const { by, report } = await look(c)
    const want = like("accounts")
    assert.deepEqual([by.accounts!.state, by.accounts!.why], [want.state, want.why])
    assert.ok(by.accounts!.says.startsWith(want.says), by.accounts!.says)
    assert.ok(!JSON.stringify(report).includes("Ab3dEf9h"))
  } finally {
    await c.stop()
    w.done()
  }
})

test("NS-27: doctor shows no secret, wherever it got in, and nothing in it moves the cursor", () =>
  on(async (w, c) => {
    const oddly = path.join(w.dir, KEY)
    const agents: Computer["host"]["agents"] = () => ({ claude: { found: true, path: path.join(oddly, "\u001b[2Jcc"), looked: [], how: "path" }, codex: { found: false, looked: [oddly], how: "searched" } })
    for (const args of [["doctor"], ["doctor", "--json"]]) {
      const r = await c.run(args, { host: { ...c.host, agents }, env: { ...c.env, ANTHROPIC_API_KEY: KEY } })
      assert.ok(r.out.length > 0 && !(r.out + r.err).includes("Ab3dEf9h"), r.out)
      assert.ok(!/[\u001b\r]/.test(r.out))
    }
  }))

test("an agent's version is read from where it lies, and it is never run; the clock comes from the releases' answer, and no answer is no clock", async () => {
  const w = makeWorld()
  try {
    const versions = path.join(w.dir, "cc", "versions")
    fs.mkdirSync(versions, { recursive: true })
    const ran = path.join(w.dir, "ran")
    fs.writeFileSync(path.join(versions, "2.1.345"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 })
    fs.symlinkSync(path.join(versions, "2.1.345"), path.join(w.dir, "cc-link"))
    assert.equal(versionAt(path.join(w.dir, "cc-link")), "2.1.345")
    const pkg = path.join(w.dir, "node_modules", "codex")
    fs.mkdirSync(path.join(pkg, "bin"), { recursive: true })
    fs.writeFileSync(path.join(pkg, "package.json"), `{"version":"0.98.0"}`)
    fs.writeFileSync(path.join(pkg, "bin", "codex.js"), "")
    assert.equal(versionAt(path.join(pkg, "bin", "codex.js")), "0.98.0")
    assert.ok(!fs.existsSync(ran))
    const at = { repository: "made/up", number: 1 }
    const now = (): number => Date.parse("2026-12-24T10:00:00Z")
    const late = await askReleases(at, (async () => new Response("{}", { status: 404, headers: { date: "Thu, 24 Dec 2026 09:50:00 GMT" } })) as typeof fetch, now)
    assert.equal(late.offMs, 600_000)
    assert.equal((await askReleases(at, (async () => { throw new Error("offline") }) as typeof fetch, now)).offMs, undefined)
    assert.deepEqual(await askReleases(null, (async () => assert.fail("asked")) as never, now), { newest: { kind: "not_published" } })
  } finally {
    w.done()
  }
})

test("the certificate nears its end: from two years before, a missing successor is a finding until there is one; after the end it is a fault", () =>
  on(async (_w, c) => {
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    await c.stop()
    const YEAR = 365 * 24 * 3600_000
    const after = async (years: number): Promise<Check> => (await look(c, { now: () => Date.now() + years * YEAR })).by.certificate!
    assert.equal((await after(12.9)).state, "fine")
    assert.match((await after(13.5)).says, /its successor isn't made yet/)
    fs.writeFileSync(path.join(c.state, "identity", "next.crt"), "", { mode: 0o600 })
    assert.equal((await after(13.5)).state, "fine")
    assert.equal((await after(15.1)).state, "wrong")
  }))

test("with isolated sessions running it says what Nebrio's own parts take beside them, or that it can't be seen", async () => {
  let ownMemory: unknown = null
  await withOwner((cmd) => {
    if (cmd.at === "way_in") return { ok: true, devices: 1, addresses: ["192.168.214.10"], wayIn: { kind: "on" } }
    return cmd.cmd === "for_doctor" ? { ok: true, always: false, claudeVersion: "2.1.346", isolated: true, outside: { elsewhere: [], usual: [] }, speech: "ready", unlisted: null, ownMemory } : { ok: true, status: { startedAt: 0, hooksPort: 6329, agents: { claude: {} } } }
  }, async (x) => {
    const c = madeUpComputer(x.w)
    const says = async (): Promise<string> => (await look(c, { docker: async () => ({ state: "ok", version: "28.5.1" }) })).by.docker!.says
    assert.ok(!/own parts/.test(await says()))
    ownMemory = { sessions: 0, bytes: 0 }
    assert.ok(!/own parts/.test(await says()))
    ownMemory = { sessions: 12, bytes: 517 * 1024 ** 2 }
    assert.match(await says(), /; isolated sessions are on\. Nebrio's own parts take 517 MB beside the 12 that run\.$/)
    ownMemory = { sessions: 1, bytes: null }
    assert.match(await says(), /can't be seen from here\.$/)
  })
})
