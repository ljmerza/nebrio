/** Keeping the three programs current: what is installed, what is newest, one owner for button and switch, and what is there afterwards. */
import assert from "node:assert/strict"
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { AGENT_LOOK_BY_HAND_MS, DAY, MINUTE, OWN_UPDATER_REST_MS, QUIET_LOOK_MS, QUIET_MS, START_WAITS_MS, UPDATER_MOST_MS } from "../src/numbers.ts"
import { sessionsIn, type Program } from "../src/ports.ts"
import { install, updating, UPDATES, type Updating } from "./agent-kit.ts"
import { FakeApp, holding, sample, tempDir } from "./kit.ts"

const LIMIT = { timeout: 60_000 }
const confirmation = (name: string) => sample(name).refused.confirmation
const latest = (w: Updating, p: Program = "claude_code") => w.u.state(p).history[0]

/** Claude Code 2.1.340 by npm, with 2.1.342 published. */
async function claude(t: { after(fn: () => void): void }, o: { updater?: string; at?: string } = {}, extra = {}) {
  const root = tempDir(t, "agents")
  const fake = install(root, "claude_code", { version: "2.1.340", ...o })
  fake.next("2.1.342")
  const w = await updating(t, root, extra)
  w.newest.claude_code = "2.1.342"
  return { w, fake, root }
}
async function switchOn(w: Updating, agent: Program = "claude_code") {
  const { first, second } = await w.app.askConfirmed("agent.update.switch", { agent, on: true })
  assert.deepEqual(second.ok, { done: true, already: false })
  return first
}

test("AS-24, T-17.4: a tap is asked about in the sample's words, runs the agent's own updater, and is judged by the version found afterwards", LIMIT, async (t) => {
  const { w, fake } = await claude(t, { updater: `echo "token sk-ant-api03-abcdefghijklmnopqrstu used"; ${UPDATES}` })
  w.sessions.running = 3
  const { first, second } = await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  const { id: _i, expiresAt: _e, ...asked } = first.refused.confirmation
  const { id: _si, expiresAt: _se, ...want } = confirmation("agent.update.start.answer~needs-confirmation")
  assert.deepEqual(asked, want)
  assert.equal(first.refused.says, sample("agent.update.start.answer~needs-confirmation").refused.says)
  assert.deepEqual(second.ok, { done: true, already: false })
  await w.finish("claude_code")
  assert.deepEqual(latest(w), { from: "2.1.340", to: "2.1.342", at: latest(w)!.at, how: "tap", result: "changed" })
  assert.deepEqual([w.u.version("claude_code"), w.u.state("claude_code").standing], ["2.1.342", "current"])
  assert.deepEqual(fake.ran().filter((r) => r !== "--version"), ["update"], "nothing but the one word")
  // AS-11: its words are masked, and their file is gone with the update.
  const out = (await w.app.ask("agent.update.output", { agent: "claude_code" })).ok
  assert.equal(out.ended, true)
  assert.ok(out.lines.includes("Successfully updated"))
  assert.doesNotMatch(out.lines.join("\n"), /sk-ant-api03-abc|nebrio-host/)
  assert.deepEqual(readdirSync(w.storage.folder.abs("agent-update")), [])
  assert.deepEqual(w.notices, [{ kind: "program_update_ended", program: "claude_code", from: "2.1.340", to: "2.1.342", result: "changed" }])
})

test("TS-120: an updater that says it is done and changed nothing: unchanged", LIMIT, async (t) => {
  const { w } = await claude(t, { updater: `echo "Successfully updated"` })
  await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  await w.finish("claude_code")
  assert.deepEqual([latest(w)!.from, latest(w)!.to, latest(w)!.result], ["2.1.340", "2.1.340", "unchanged"])
})

test("TS-120, G-5: one that fails after changing: changed, and both are said; one that fails before: failed", LIMIT, async (t) => {
  const a = await claude(t, { updater: `${UPDATES}; exit 3` })
  await a.w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  await a.w.finish("claude_code")
  assert.deepEqual([latest(a.w)!.result, latest(a.w)!.says], ["changed", "Its updater said that it failed, and yet 2.1.342 is what runs now."])
  const b = await claude(t, { updater: "exit 1" })
  await b.w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  await b.w.finish("claude_code")
  assert.deepEqual([latest(b.w)!.result, latest(b.w)!.says], ["failed", "Its updater said that it failed; 2.1.340 is still what runs."])
})

test("TS-120: another program left in its place is never run; the switch is off, and no session starts on it", LIMIT, async (t) => {
  const root = tempDir(t, "agents")
  const mark = join(root, "MARK")
  const other = join(root, "other")
  writeFileSync(other, `#!/bin/sh\necho "$*" >> '${mark}'\necho "2.1.342 (Claude Code)"\n`, { mode: 0o755 })
  const fake = install(root, "claude_code", { version: "2.1.340", updater: `rm "$P"; ln -s '${other}' "$P"; echo done` })
  const w = await updating(t, root)
  w.newest.claude_code = "2.1.342"
  await switchOn(w)
  await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  await w.finish("claude_code")
  assert.equal(latest(w)!.result, "failed")
  assert.match(latest(w)!.says!, /^After the update what lies at \S+ is a script, not known to be Claude Code, so Nebrio doesn't run it\.$/)
  assert.equal(w.storage.settings.upkeep("claude_code"), false)
  assert.equal(w.u.beforeStart("claude_code").kind, "no")
  assert.deepEqual(w.u.state("claude_code").fromPhone.possible, false)
  await w.u.look()
  assert.throws(() => readFileSync(mark), "it was never run")
  assert.deepEqual(w.notices.map((n) => (n as { switchedOff?: boolean }).switchedOff), [true])
  assert.equal(fake.ran().at(-1), "update")
})

test("an updater that never ends is ended after its time, and what is there is judged", LIMIT, async (t) => {
  const { w } = await claude(t, { updater: "sleep 60" })
  await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  const { pid } = w.storage.upkeep.of("claude_code")!.running!
  await w.time.advance(UPDATER_MOST_MS)
  await w.finish("claude_code")
  assert.deepEqual([latest(w)!.result, latest(w)!.says], ["failed", "Its updater was stopped after 15 minutes; 2.1.340 is still what runs."])
  assert.throws(() => process.kill(pid!, 0))
})

test("the server restarted during an update: the updater goes on, and the next server judges it", LIMIT, async (t) => {
  const { w, root } = await claude(t, { updater: `while [ ! -e "$D/go" ]; do sleep 0.02; done; ${UPDATES}` })
  await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  const next = await w.again()
  assert.equal(next.u.state("claude_code").running?.from, "2.1.340")
  writeFileSync(join(root, "says-claude_code/go"), "")
  await next.finish("claude_code")
  assert.deepEqual([latest(next)!.to, latest(next)!.result], ["2.1.342", "changed"])
  assert.equal(w.notices.length, 0)
})

test("TS-116, T-17.1: the switch is off until a person says yes to the sample's words, and goes off with the device that turned it on", LIMIT, async (t) => {
  const { w } = await claude(t)
  assert.deepEqual(w.u.state("claude_code").switch, { possible: true, on: false })
  const first = await switchOn(w)
  const want = confirmation("agent.update.switch.answer~needs-confirmation")
  assert.deepEqual([first.refused.confirmation.kind, first.refused.confirmation.says, first.refused.confirmation.command], [want.kind, want.says, undefined])
  assert.deepEqual((await w.app.ask("agent.update.switch", { agent: "claude_code", on: true })).ok, { done: true, already: true })
  await w.u.deviceRemoved("dev-another")
  // The core's device is no paired one here: a switch whose device has no name on this server names none.
  assert.deepEqual(w.u.state("claude_code").switch, { possible: true, on: true })
  w.changed.length = 0
  await w.u.deviceRemoved(w.app.deviceId)
  assert.deepEqual([w.storage.settings.upkeep("claude_code"), w.changed.includes("claude_code")], [false, true])
  await w.time.advance(QUIET_MS)
  await w.u.look()
  assert.equal(w.u.state("claude_code").waiting, undefined)
  assert.equal((await w.app.ask("agent.update.switch", { agent: "claude_code", on: false })).ok.already, true, "off needs no yes")
})

test("TS-118: while it is on, the switch says which device turned it on, by the name it has now and with nothing hidden in it", LIMIT, async (t) => {
  const { w } = await claude(t)
  const named = sample("agent_changed~update-waiting").agent.update.switch
  await w.storage.devices.add({ deviceId: w.app.deviceId, appMark: "app-0123456789abcdef", name: named.onBy, model: "Larkspur L2", platform: "android", pairedAt: w.time.now(), keySha256: "0".repeat(64), certificate: { fingerprint: "1".repeat(64), serial: "01", notAfter: w.time.now() + 1e10 } })
  assert.equal("onBy" in w.u.state("claude_code").switch!, false, "off: nobody")
  await switchOn(w)
  assert.deepEqual(w.u.state("claude_code").switch, named)
  await w.storage.devices.rename(w.app.deviceId, "Pi\u202Exel")
  assert.equal((w.u.state("claude_code").switch as { onBy?: string }).onBy, "Pi⟨U+202E⟩xel")
  await w.app.ask("agent.update.switch", { agent: "claude_code", on: false })
  assert.deepEqual(w.u.state("claude_code").switch, { possible: true, on: false })
})

test("TS-117: a session that waits for what it set going isn't quiet, one at rest is, though something it doesn't wait for still runs", LIMIT, () => {
  const quiet = (name: string) => sessionsIn({ view: () => ({ sessions: [sample(name).session] }) } as never).quiet("claude_code")
  assert.deepEqual(["waits-for-a-dozen", "waits-for-several", "at-rest-still-runs"].map((x) => quiet(`session_changed~${x}`)), [false, false, true])
})

test("TS-117, T-17.3: the switch waits for five quiet minutes, looks again right before, and says once after three days that none came", LIMIT, async (t) => {
  const { w, fake } = await claude(t)
  await switchOn(w)
  w.sessions.quiet = false
  await w.pass(QUIET_LOOK_MS)
  await w.u.look()
  const since = w.u.state("claude_code").waiting!.since
  await w.pass(3 * DAY)
  assert.ok(!fake.ran().includes("update"))
  assert.deepEqual(w.notices, [{ kind: "program_update_waits", program: "claude_code", newest: "2.1.342" }])
  await w.pass(DAY)
  assert.equal(w.notices.length, 1)
  assert.equal(w.u.state("claude_code").waiting!.since, since)
  w.sessions.quiet = true
  await w.pass(QUIET_MS - 2 * MINUTE)
  assert.ok(!fake.ran().includes("update"))
  await w.pass(3 * MINUTE)
  await w.finish("claude_code")
  assert.deepEqual([latest(w)!.how, latest(w)!.result, w.u.state("claude_code").waiting], ["switch", "changed", undefined])
})

test("TS-117: the button on two phones and the switch at the same moment run the updater once", LIMIT, async (t) => {
  const { w, fake } = await claude(t)
  await switchOn(w)
  await w.pass(QUIET_MS + MINUTE)
  await w.u.look()
  assert.ok(w.u.state("claude_code").waiting, "the switch is about to")
  const two = new FakeApp(w.core, "dev-44a0b1")
  const ids = await Promise.all([w.app, two].map(async (a) => (await a.ask("agent.update.start", { agent: "claude_code" })).refused.confirmation.id))
  const [a, b] = await Promise.all([w.app.ask("agent.update.start", { agent: "claude_code" }, { confirmed: [ids[0]!] }), two.ask("agent.update.start", { agent: "claude_code" }, { confirmed: [ids[1]!] }), w.time.advance(QUIET_LOOK_MS)])
  assert.deepEqual([a.ok.done, b.ok.done], [true, true])
  assert.equal([a, b].some((x) => x.ok.already), true)
  await w.finish("claude_code")
  await w.time.advance(QUIET_LOOK_MS)
  assert.equal(fake.ran().filter((r) => r === "update").length, 1)
})

test("TS-117: the agent's own updater at work, or a change of the last ten minutes, makes it stand back", LIMIT, async (t) => {
  const root = tempDir(t, "agents")
  const versions = "share/claude/versions"
  const fake = install(root, "claude_code", { version: "2.1.340", at: `${versions}/2.1.340` })
  fake.next("2.1.342")
  const w = await updating(t, root)
  w.newest.claude_code = "2.1.342"
  const at = (ago: number) => new Date(w.time.now() - ago)
  const lock = join(root, versions, "2.1.342.lock")
  const settle = () => { for (const f of [fake.file, join(root, versions)]) utimesSync(f, at(DAY), at(DAY)) }
  writeFileSync(lock, "")
  utimesSync(lock, at(MINUTE), at(MINUTE))
  settle()
  const ask = async () => (await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })).second
  assert.deepEqual([(await ask()).refused.cause, (await ask()).refused.says], ["busy", "Claude Code's own updater is at work right now. Try again in a few minutes."])
  rmSync(lock)
  settle()
  utimesSync(fake.file, at(OWN_UPDATER_REST_MS - MINUTE), at(OWN_UPDATER_REST_MS - MINUTE))
  assert.equal((await ask()).refused.says, "Claude Code's installation changed in the last 10 minutes, perhaps by its own updater. Try again in a few minutes.")
  assert.ok(!fake.ran().includes("update"))
  settle()
  assert.deepEqual((await ask()).ok, { done: true, already: false })
  await w.finish("claude_code")
})

test("T-17.3: what the switch couldn't bring in once it leaves alone, until a newer one is out", LIMIT, async (t) => {
  const { w, fake } = await claude(t, { updater: `[ -e "$D/works" ] && { ${UPDATES}; }; exit 1` })
  await switchOn(w)
  const quietly = async () => {
    await w.u.look()
    await w.pass(QUIET_MS + MINUTE)
    await w.finish("claude_code")
  }
  await quietly()
  assert.deepEqual([w.u.state("claude_code").gaveUpOn, w.notices.length], ["2.1.342", 1])
  await quietly()
  assert.equal(fake.ran().filter((r) => r === "update").length, 1)
  w.newest.claude_code = "2.1.343"
  writeFileSync(join(fake.dir, "works"), "")
  fake.next("2.1.343")
  await quietly()
  assert.deepEqual([latest(w)!.to, latest(w)!.result, w.u.state("claude_code").gaveUpOn], ["2.1.343", "changed", undefined])
})

test("a start waits for an update of the switch, two minutes at the most", LIMIT, async (t) => {
  const { w, root } = await claude(t, { updater: `while [ ! -e "$D/go" ]; do sleep 0.02; done; ${UPDATES}` })
  assert.deepEqual(w.u.beforeStart("claude_code"), { kind: "go" })
  await switchOn(w)
  await w.u.look()
  await w.pass(QUIET_MS + MINUTE)
  const b = w.u.beforeStart("claude_code") as { kind: "wait"; says: string; over: Promise<void> }
  assert.deepEqual([b.kind, b.says], ["wait", "Claude Code is being updated. The session starts when that has ended, in 2 minutes at the latest."])
  let over = false
  void b.over.then(() => (over = true))
  await w.time.advance(START_WAITS_MS - 1)
  assert.equal(over, false)
  await w.time.advance(1)
  assert.equal(over, true)
  writeFileSync(join(root, "says-claude_code/go"), "")
  await w.finish("claude_code")
})

test("TS-119, T-17.2: its own updating is switched off only by a yes to exactly that line in its settings; the rest of the file stays", LIMIT, async (t) => {
  const { w, root } = await claude(t)
  const file = join(root, "home/.claude/settings.json")
  writeFileSync(file, `{\n  // mine\n  "model": "opus"\n}\n`)
  assert.equal(w.u.state("claude_code").itself, "yes")
  const first = await w.app.ask("agent.update.own", { agent: "claude_code", on: false })
  const { id, expiresAt: _e, ...asked } = first.refused.confirmation
  const { id: _i, expiresAt: _x, ...want } = confirmation("agent.update.own.answer~needs-confirmation")
  assert.deepEqual(asked, want)
  // Changed between question and yes: nothing is written.
  const theirs = `{\n  // mine\n  "model": "sonnet"\n}\n`
  writeFileSync(file, theirs)
  const stale = await w.app.ask("agent.update.own", { agent: "claude_code", on: false }, { confirmed: [id] })
  assert.deepEqual(stale.refused, sample("agent.update.own.answer~stale").refused)
  assert.equal(readFileSync(file, "utf8"), theirs)
  assert.deepEqual((await w.app.askConfirmed("agent.update.own", { agent: "claude_code", on: false })).second.ok, { done: true, already: false })
  const now = readFileSync(file, "utf8")
  assert.match(now, /\/\/ mine/)
  assert.match(now, /"DISABLE_AUTOUPDATER":\s*"1"/)
  assert.equal(w.u.state("claude_code").itself, "no")
  assert.equal((await w.app.ask("agent.update.own", { agent: "claude_code", on: false })).ok.already, true)
  await w.app.askConfirmed("agent.update.own", { agent: "claude_code", on: true })
  assert.doesNotMatch(readFileSync(file, "utf8"), /AUTOUPDATER/)
})

test("TS-119, TS-106: turning the server's switch on or off changes no byte of the agent's settings; what an organisation decided stays", LIMIT, async (t) => {
  const { w, root } = await claude(t)
  const file = join(root, "home/.claude/settings.json")
  writeFileSync(file, `{"model": "opus"}`)
  await switchOn(w)
  await w.app.ask("agent.update.switch", { agent: "claude_code", on: false })
  assert.equal(readFileSync(file, "utf8"), `{"model": "opus"}`)
  mkdirSync(join(root, "etc"))
  const managed = join(root, "etc/managed-settings.json")
  writeFileSync(managed, `{"env": {"DISABLE_AUTOUPDATER": "1"}}`)
  const r = await w.app.ask("agent.update.own", { agent: "claude_code", on: true })
  assert.deepEqual(r.refused, sample("agent.update.own.answer~machine-cannot").refused)
  assert.equal(readFileSync(managed, "utf8"), `{"env": {"DISABLE_AUTOUPDATER": "1"}}`)
})

test("where the shell or a stop of every update decides, that is said", LIMIT, async (t) => {
  const { w } = await claude(t)
  w.shell = { ...w.shell!, DISABLE_AUTOUPDATER: "1" }
  await w.u.look()
  assert.equal(w.u.state("claude_code").itself, "no")
  const r = await w.app.ask("agent.update.own", { agent: "claude_code", on: true })
  assert.equal(r.refused.says, "DISABLE_AUTOUPDATER in your shell's own files decides this. Change it there.")
  w.shell = { ...w.shell!, DISABLE_UPDATES: "1" }
  await w.u.look()
  const s = await w.app.ask("agent.update.start", { agent: "claude_code" })
  assert.deepEqual([s.refused.cause, s.refused.says], ["machine_cannot", "A setting stops every update of Claude Code (DISABLE_UPDATES)."])
})

test("AS-24: what its own updater doesn't look after gets the person's command, and is never run for it", LIMIT, async (t) => {
  const cases: [string, string][] = [
    ["Caskroom/claude-code/2.1.340/claude", "brew upgrade --cask claude-code"],
    ["Caskroom/claude-code@latest/2.1.340/claude", "brew upgrade --cask claude-code@latest"],
  ]
  for (const [at, command] of cases) {
    const { w, fake } = await claude(t, { at })
    const r = await w.app.ask("agent.update.start", { agent: "claude_code" })
    assert.deepEqual([r.refused.cause, r.refused.howAtTerminal], ["machine_cannot", command])
    assert.deepEqual(w.u.state("claude_code").fromPhone, { possible: false, says: "Claude Code was installed in a way its own updater doesn't look after. Run this at the computer.", command })
    assert.ok(!fake.ran().includes("update"))
  }
  const root = tempDir(t, "agents")
  install(root, "claude_code", { version: "2.1.340", at: "opt/claude" })
  const w = await updating(t, root, { packages: { owner: async () => ({ by: "apt", name: "claude-code" }) } })
  assert.equal((w.u.state("claude_code").fromPhone as { command: string }).command, "sudo apt update && sudo apt install --only-upgrade claude-code")
})

test("Codex: a bare file is known by its contents and asked its own doctor; one too old to know the words is given neither", LIMIT, async (t) => {
  // Without a script's first line: what a shell runs all the same.
  const head = ": codex-cli check_for_update_on_startup"
  const doctor = (action: string) => `WARNING: something odd\n{"checks":{"updates.status":{"details":{"update action":"${action}"}}}}`
  const root = tempDir(t, "agents")
  const fake = install(root, "codex", { version: "0.164.0", at: "bare/codex", head, doctor: doctor("standalone installer") })
  fake.next("0.171.0")
  const w = await updating(t, root)
  w.newest.codex = "0.171.0"
  const { first } = await w.app.askConfirmed("agent.update.start", { agent: "codex" })
  assert.match(first.refused.confirmation.says, /^Codex 0\.164\.0 → 0\.171\.0 with its own updater\. No session of it is running\. Codex 0\.171\.0 is newer than any that Nebrio was tried with\.$/)
  assert.equal(first.refused.confirmation.command, "codex update")
  await w.finish("codex")
  assert.equal(latest(w, "codex")!.to, "0.171.0")
  assert.equal((await w.app.ask("agent.update.own", { agent: "codex", on: false })).refused.says, "Codex has no documented setting for this.")

  const byHand = install(tempDir(t, "agents"), "codex", { version: "0.164.0", at: "bare/codex", head, doctor: doctor("manual") })
  const m = await updating(t, join(byHand.dir, ".."))
  assert.equal((m.u.state("codex").fromPhone as { command: string }).command, "codex update")

  const old = install(tempDir(t, "agents"), "codex", { version: "0.39.0" })
  const o = await updating(t, join(old.dir, ".."))
  assert.equal((o.u.state("codex").fromPhone as { command: string }).command, "npm install -g @openai/codex")
  assert.deepEqual(old.ran(), ["--version"], "it would have taken them for a prompt")
})

test("G-5, T-17.4: up to date only when the newest was learned; by hand the makers are asked once a minute at most", LIMIT, async (t) => {
  const { w } = await claude(t)
  w.newest.claude_code = null
  const check = async () => (await w.app.ask("agent.update.check", { agent: "claude_code" })).ok
  assert.equal((await check()).standing, "cannot_tell")
  w.newest.claude_code = "2.1.340"
  assert.equal((await check()).standing, "cannot_tell")
  assert.equal(w.asked.length, 1)
  await w.time.advance(AGENT_LOOK_BY_HAND_MS)
  assert.equal((await check()).standing, "current")
  w.newest.claude_code = null
  await w.time.advance(AGENT_LOOK_BY_HAND_MS)
  const s = await check()
  assert.deepEqual([s.standing, s.newest], ["cannot_tell", undefined])
})

test("G-1: Claude Code told to stay with the stable channel is compared with that", LIMIT, async (t) => {
  const { w, root } = await claude(t)
  await w.u.look()
  writeFileSync(join(root, "home/.claude/settings.json"), `{"autoUpdatesChannel": "stable"}`)
  await w.u.look()
  assert.deepEqual(w.asked.map((a) => a.stable), [false, true])
})

test("a version that came without this server is noticed and stands in the history", LIMIT, async (t) => {
  const { w, fake } = await claude(t)
  writeFileSync(join(fake.dir, "version"), "2.1.341 (Claude Code)")
  await w.u.look()
  assert.deepEqual([latest(w)!.from, latest(w)!.to, latest(w)!.how], ["2.1.340", "2.1.341", "itself"])
})

test("in a container nothing is updated and a rebuild is named, in the sample's words", LIMIT, async (t) => {
  const { w, fake } = await claude(t, {}, { container: true })
  const r = await w.app.ask("agent.update.switch", { agent: "claude_code", on: true })
  assert.deepEqual(r.refused, sample("agent.update.switch.answer~machine-cannot").refused)
  assert.equal((await w.app.ask("agent.update.start", { agent: "claude_code" })).refused.cause, "machine_cannot")
  assert.ok(!fake.ran().includes("update"))
  const { fromPhone, switch: switched } = sample("agent_changed~cannot-update-here").agent.update!
  assert.deepEqual([w.u.state("claude_code").fromPhone, w.u.state("claude_code").switch], [fromPhone, switched])
})

test("G-7: a login shell that says nothing means that nothing is claimed", LIMIT, async (t) => {
  const root = tempDir(t, "agents")
  const fake = install(root, "claude_code", { version: "2.1.340" })
  const w = await updating(t, root, { shell: async () => null })
  assert.deepEqual(w.u.state("claude_code").fromPhone, { possible: false, says: "Your login shell didn't say where Claude Code is, so Nebrio leaves it alone." })
  assert.deepEqual([w.u.companions(), fake.ran()], [[], []])
})

// ---- Copilot

/** The file of Copilot's own installer, with both marks its maker's build has. */
const COPILOT_HEAD = ": NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2 COPILOT_CACHE_HOME"

test("G-1, G-2: Copilot is shown with its version and the newest, and updated by its own updater after a yes that says what is known to go wrong", LIMIT, async (t) => {
  const root = tempDir(t, "agents")
  const fake = install(root, "copilot", { version: "1.1.4", at: "bare/copilot", head: COPILOT_HEAD })
  fake.next("1.2.0")
  const w = await updating(t, root)
  w.newest.copilot = "1.2.0"
  await w.u.look()
  const [c] = w.u.companions()
  const [want] = sample("companions_changed").companions
  assert.deepEqual([c!.program, c!.version, c!.update.standing, c!.update.newest, c!.update.fromPhone, c!.update.switch, c!.update.itself], [want.program, want.version, want.update.standing, want.update.newest, want.update.fromPhone, want.update.switch, want.update.itself])
  const { first } = await w.app.askConfirmed("agent.update.start", { agent: "copilot" })
  assert.deepEqual([first.refused.confirmation.says, first.refused.confirmation.command], ["Copilot 1.1.4 → 1.2.0 with its own updater. Nebrio can't see its sessions: one that is open keeps the version it began with, and one at work may be disturbed.", "copilot update"])
  await w.finish("copilot")
  assert.equal(w.u.companions()[0]!.version, "1.2.0")
  assert.deepEqual([...new Set(fake.ran())], ["--version", "update"], "no word that could be a prompt")
})

test("TS-121, G-3, G-6: Visual Studio Code's stand-in, a script of that name, a link to another tool and another maker's program are never run, and nothing is said", LIMIT, async (t) => {
  const layouts: [string, Parameters<typeof install>[2]][] = [
    ["Visual Studio Code's, by its place", { version: "1.1.4", at: "Code/User/globalStorage/github.copilot-chat/copilotCli/copilot", head: COPILOT_HEAD }],
    ["Visual Studio Code's launcher, by its mark", { version: "1.1.4", at: "bare/copilot", head: `${COPILOT_HEAD} VSCODE_COPILOT_RUST_SHIM_V1` }],
    ["a script of that name", { version: "1.1.4", at: "bare/copilot" }],
    ["another maker's", { version: "1.1.4", at: "bare/copilot", head: `${COPILOT_HEAD} aws/copilot-cli` }],
    ["one mark alone", { version: "1.1.4", at: "bare/copilot", head: ": COPILOT_CACHE_HOME" }],
    ["a package of another name", { version: "1.1.4", at: "npm/lib/node_modules/copilot/npm-loader.js" }],
  ]
  for (const [what, o] of layouts) {
    const root = tempDir(t, "agents")
    const fake = install(root, "copilot", o)
    const w = await updating(t, root)
    w.newest.copilot = "7.40.2"
    await w.u.look()
    assert.deepEqual([w.u.companions(), fake.ran(), w.asked], [sample("companions_changed~none").companions, [], []], what)
    const r = await w.app.ask("agent.update.start", { agent: "copilot" })
    assert.equal(r.refused.cause, "machine_cannot", what)
    assert.deepEqual(fake.ran(), [], what)
  }
})

test("TS-119, T-17.2, G-4: Copilot's own updating too is changed only by a yes to that line; no word else of its settings is told, and no look opens them", LIMIT, async (t) => {
  const root = tempDir(t, "agents")
  install(root, "copilot", { version: "1.1.4", at: "bare/copilot", head: COPILOT_HEAD })
  const w = await updating(t, root)
  const file = join(root, "home/.copilot/settings.json")
  mkdirSync(join(root, "home/.copilot"), { recursive: true })
  const before = `{\n  // mine\n  "zanzibar": true\n}\n`
  writeFileSync(file, before)
  const long = new Date(Date.UTC(2001, 0, 1))
  // A look that read it would move its time of access past that of its change.
  utimesSync(file, long, long)
  await w.u.look()
  assert.equal(statSync(file).atimeMs, long.getTime())
  const { first, second } = await w.app.askConfirmed("agent.update.own", { agent: "copilot", on: false })
  assert.equal(first.refused.confirmation.kind, "agent_own_updater")
  assert.equal(first.refused.confirmation.command, "~/.copilot/settings.json: autoUpdate = false")
  assert.deepEqual([second.ok, w.u.companions()[0]!.update.itself], [{ done: true, already: false }, "no"])
  const now = readFileSync(file, "utf8")
  assert.match(now, /\/\/ mine\n {2}"zanzibar": true/)
  assert.match(now, /"autoUpdate": false/)
  await w.app.askConfirmed("agent.update.own", { agent: "copilot", on: true })
  assert.doesNotMatch(readFileSync(file, "utf8"), /autoUpdate/)
  assert.doesNotMatch(JSON.stringify([w.app.frames, w.notices]), /zanzibar/)
})

test("T-17.5: a Copilot that went away meanwhile is said to be gone, in the sample's words", LIMIT, async (t) => {
  const w = await updating(t)
  const r = await w.app.ask("agent.update.switch", { agent: "copilot", on: true })
  assert.deepEqual(r.refused, sample("agent.update.switch.answer~gone").refused)
  assert.deepEqual((await w.app.ask("agent.update.own", { agent: "copilot", on: false })).refused, sample("agent.update.own.answer~gone").refused)
  assert.equal((await w.app.ask("agent.update.output", { agent: "copilot" })).refused.cause, "gone")
})

test("CS-58: no log holds a word of an updater, a path or a version of anybody's", LIMIT, async (t) => {
  const events: unknown[] = []
  const { w, root } = await claude(t, { updater: `echo zanzibar; ${UPDATES}` }, { log: (...e: unknown[]) => events.push(e) })
  await w.app.askConfirmed("agent.update.start", { agent: "claude_code" })
  await w.finish("claude_code")
  assert.ok(events.length > 0)
  assert.doesNotMatch(JSON.stringify(events), new RegExp(`zanzibar|${root}|2\\.1\\.34`))
  await w.storage.idle()
  assert.deepEqual(holding(join(root, "state"), ["zanzibar"]), [])
})
