/** Isolated sessions that reach less, from the command, the line and schedules (PROTOCOL §11.10, §11.12), through the running server on the stand-in Docker. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { ALWAYS_NOTE, ALWAYS_NOTE_WITHOUT } from "../../asks/src/hooks/gate.ts"
import { AGENT_NOTE } from "../src/agent-note.ts"
import { sealedWords } from "../src/sealed-words.ts"
import { command } from "../src/owner-client.ts"
import { makeStartHook, START_SCRIPT } from "../src/session-start.ts"
import { inAgent, run } from "./kit/cli-io.ts"
import { askYes, pairThroughOwner, stateOf, until } from "./kit/flow.ts"
import { connect } from "./kit/device.ts"
import { lines } from "./kit/lines.ts"
import { sample } from "./kit/owner.ts"
import { scratchDir } from "./kit/scratch.ts"
import { idIn, allowIsolated, withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const other = (x: SealedWorld, name: string): string => {
  const d = path.join(x.w.home, "projects", name)
  fs.mkdirSync(d)
  return d
}
/** A session of the stand-in's, started from the phone, at rest. */
async function started(s: SealedWorld["s"], live: SealedWorld["live"], folder: string): Promise<string> {
  fs.mkdirSync(folder, { recursive: true })
  const a = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
  assert.ok(a.ok, JSON.stringify(a))
  const id = a.ok.sessionId as string
  await until(() => stateOf(s, id) === "at_rest", "the session at rest")
  return id
}
const agentsNoInternet = async (x: SealedWorld, on: boolean): Promise<void> => {
  const { answer } = await yes(x.live, "settings.change", { setting: "agents_no_internet", on })
  assert.ok(answer.ok, JSON.stringify(answer))
}

test("T-11.4, T-11.8: a word each on the command: --no-internet and --clean, either, both, or =project-too; what holds is in the first line and in `status`, and on its card", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const words = await x.sealed(["read the private notes", "--no-internet", "--clean", "--no-follow", "--minutes", "20"])
    assert.equal(words.code, 0, words.err)
    assert.match(words.out.split("\n")[0]!, /started .*no internet: it reaches nothing but the model; clean: without the owner's own instructions and tools/)
    const id = idIn(words.out)!
    const status = await x.sealed(["status", id])
    assert.match(status.out, /no internet: it reaches nothing but the model; clean/)
    const card = await until(() => x.s.watcher.get(id)?.summary.sealed, "its card")
    assert.deepEqual([card.network, card.less], ["less", { network: "maker_only", clean: "own_left_out" }])
    assert.equal((await x.sealed(["stop", id])).code, 0)

    const all: [string[], unknown][] = [
      [["--no-internet"], { network: "maker_only", clean: "no" }], [["--clean"], { network: "internet_only", clean: "own_left_out" }],
      [["--clean=project-too"], { network: "internet_only", clean: "project_left_out_too" }], [[], undefined],
    ]
    for (const [args, less] of all) {
      const r = await x.sealed(["the gate as well", ...args, "--no-follow", "--json"])
      assert.equal(r.code, 0, r.out)
      const [started] = lines(r.out)
      assert.deepEqual(started.less, less, args.join(" "))
      // PROTOCOL §10.7: 30 minutes when none are said.
      assert.ok(Math.abs(started.endsAt - Date.now() - x.skew.ms - 30 * 60_000) < 60_000, args.join(" "))
      assert.equal((await x.sealed(["stop", started.sessionId])).code, 0)
      await until(() => x.d.containers().length === 0, "it to be gone")
    }
    // A word it doesn't know is nobody's to guess: 64, and nothing with more reach instead.
    for (const args of [["--clean=mostly"], ["--no-internet", "--reach", "Packages"], ["--no-internets"]]) assert.equal((await x.sealed(["the gate as well", ...args])).code, 64, args.join(" "))
    assert.equal(x.d.containers().length, 0)
    // A command that a server doesn't know starts nothing that reaches more.
    const old = await command(x.s.lies.commandSocket, { cmd: "sealed_start_somehow", task: "x", folder: x.folder, noInternet: true })
    assert.ok(old.kind === "answer" && old.answer.ok === false)
  }))

test("not_shut: what can't be made sure of isn't started: 71 with its cause, nothing of it left, never begun with more reach", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    for (const change of [(s: any) => void (s.address = "open"), (s: any) => void (s.interfaces = ["lo", "eth0"]), (s: any) => void (s.proxied = 200)]) {
      x.d.look.change = change
      const r = await x.sealed(["read the private notes", "--no-internet", "--json"])
      const [said] = lines(r.out)
      assert.deepEqual([r.code, said.cause, said.exitCode], [71, "not_shut", 71], r.out)
      assert.deepEqual([x.d.containers().length, x.d.porches().length, x.d.execs().length], [0, 0, 0])
    }
  }))

test("TS-44 (owner_program): with 'agents: no internet' on, an agent's start with the internet is refused, 69 `internet_off`, before anything is made; with --no-internet it starts; the owner's own shell starts as asked", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await agentsNoInternet(x, true)
    const calls = x.d.calls.length
    for (const args of [["a task here"], ["a task here", "--wait"], ["a task here", "--copy"], ["a task here", "--clean"], ["a task here", "--reach", "Packages"]]) {
      const r = await x.sealed([...args, "--json"], inAgent)
      const [said] = lines(r.out)
      assert.deepEqual([r.code, said.cause], [69, "internet_off"], args.join(" "))
    }
    // Straight at the socket, as a command of its own could: an agent nobody knows is still one, whatever it says of a yes.
    for (const c of [{ cmd: "sealed_start" }, { cmd: "sealed_start", wait: true }, { cmd: "sealed_start", clean: "own_left_out", yes: true }]) {
      const r = await command(x.s.lies.commandSocket, { ...c, task: "x y", folder: x.folder, parents: [5], agent: 77 })
      assert.ok(r.kind === "answer")
      assert.deepEqual([r.answer.exitCode, r.answer.cause], [69, "internet_off"], c.cmd)
    }
    assert.ok(!x.d.calls.slice(calls).some((c) => c[0] === "run" && c.includes("-d")), "nothing was made")
    const less = await x.sealed(["a task here", "--no-internet", "--no-follow", "--json"], inAgent)
    assert.equal(less.code, 0, less.out)
    assert.equal(lines(less.out)[0].less.network, "maker_only")
    assert.equal((await x.sealed(["stop", lines(less.out)[0].sessionId])).code, 0)
    const own = await x.sealed(["a task here", "--no-follow", "--json", "--folder", other(x, "own")])
    assert.equal(own.code, 0, own.out)
    assert.equal(lines(own.out)[0].less, undefined)
  }))

test("the notes new sessions get say 'without the internet' while agents' isolated sessions have none, and what they said before when it is off again (DESIGN §10.13)", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const on = await askYes(x.live, "isolated_note.set", { note: "may_offer" })
    assert.ok(on.ok, JSON.stringify(on))
    // Each in a folder of its own: the same start again within half a minute is the same session.
    let n = 0
    const note = async (): Promise<string> => {
      const id = await started(x.s, x.live, path.join(x.w.home, "projects", `plot-${++n}`))
      return JSON.parse(JSON.parse(fs.readFileSync(path.join(x.w.claudeConfigDir, `told-${id}.json`), "utf8")).out).hookSpecificOutput.additionalContext
    }
    assert.equal(await note(), AGENT_NOTE)
    await agentsNoInternet(x, true)
    const without = await note()
    assert.ok(without.includes("without the internet") && !without.includes("with the internet"), without)
    await x.restart()
    assert.equal(await note(), without, "after a restart too")
    const always = await yes(x.live, "isolated_note.set", { note: "always" })
    assert.ok(always.answer.ok, JSON.stringify(always))
    assert.equal(await note(), ALWAYS_NOTE_WITHOUT)
    await agentsNoInternet(x, false)
    assert.equal(await note(), ALWAYS_NOTE)
  }))

test("TS-47 (changing_question): what waits keeps its choice in the line; an agent's start with the internet, the switch turned on meanwhile, a place freed: `could_not_start`, `internet_off`, and nothing started", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.equal((await x.sealed(["limit", "1"])).code, 0)
    const first = idIn((await x.sealed(["take the place", "--no-follow", "--folder", other(x, "first")])).out)!
    // An agent that is still there: one that is gone wouldn't be started for at all.
    const alive = { parents: async () => [{ pid: process.pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] }
    const wide = await x.sealed(["with the internet", "--wait", "--no-follow", "--json", "--folder", other(x, "a")], alive)
    assert.equal(wide.code, 0, wide.out)
    const less = await x.sealed(["without it", "--wait", "--no-follow", "--json", "--no-internet", "--folder", other(x, "b")], alive)
    assert.deepEqual(lines(less.out)[0].less, { network: "maker_only", clean: "no" })
    await until(() => x.live.frames.some((f) => f.type === "sealed_line_changed" && f.line.waiting.some((w: any) => w.less?.network === "maker_only")), "the phone to see it")

    await agentsNoInternet(x, true)
    assert.equal((await x.sealed(["stop", first])).code, 0)
    const id = lines(wide.out)[0].waitId
    const entry = await until(() => x.s.core.picture.view().sealedLine!.waiting.find((w: any) => w.waitId === id && (w.state as any).kind === "could_not_start"), "it to be looked at again")
    assert.equal((entry.state as any).why, "internet_off")
    // The one behind it is started, as it was asked for.
    await until(() => x.s.sealed.command.status().ok && (x.s.sealed.command.status() as any).sessions.some((s: any) => s.state === "running" && s.less?.network === "maker_only"), "the other to start")
  }))

const plan = (x: SealedWorld, sealed: Record<string, unknown>): Record<string, unknown> => ({
  scheduleId: "sch-nightly-c5-0001", what: { kind: "start", folder: x.folder, agent: "claude_code", caution: "accept_edits", firstMessage: { text: "Update what is old.", attachments: [] }, sealed: { readFolders: [], onCopy: false, ...sealed } },
  when: { kind: "days", days: [1], time: "02:15" },
})

test("DESIGN §10.24: without internet the yes on the phone says beforehand that the agent will stand still over its maker's rules; with it, nothing is added", () =>
  withSealed({}, async (x) => {
    const ask = (sealed: Record<string, unknown>): Promise<any> => x.live.ask("session.start", { folder: x.folder, agent: "claude_code", caution: "skip_asking", sealed: { readFolders: [], ...sealed } }, 60_000)
    const asksRules = "Claude Code is asking its maker what applies to your account, and has no way there."
    const { confirmation } = (await ask({ network: "less", less: { network: "maker_only", clean: "no" } })).refused
    assert.equal(confirmation.kind, "sealed_start")
    assert.ok(confirmation.says.includes(`answers. ${asksRules}`), confirmation.says)
    const open = (await ask({ network: "internet_only" })).refused.confirmation
    assert.equal(open.kind, "sealed_start")
    assert.ok(!open.says.includes(asksRules), open.says)
  }))

test("a schedule keeps what it reaches less, over a restart too; another `less` is asked for anew and is another revision", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const put = (sealed: Record<string, unknown>, basedOn?: number) => yes(x.live, "schedule.put", { ...plan(x, sealed), ...(basedOn ? { basedOn } : {}) })
    const a = await put({ network: "less", less: { network: "maker_only", clean: "no" } })
    assert.ok(a.answer.ok, JSON.stringify(a.answer))
    assert.ok(a.asked.length > 0)
    // As the phone has it: the last list it was sent.
    const row = async (): Promise<any> => until(() => (x.live.frames.filter((f) => f.type === "schedules_changed").at(-1)?.schedules ?? x.live.snapshot.schedules ?? []).find((s: any) => s.id === "sch-nightly-c5-0001"), "the schedule")
    const one = await row()
    assert.deepEqual(one.what.sealed.less, { network: "maker_only", clean: "no" })
    const b = await put({ network: "less", less: { network: "maker_only", clean: "own_left_out" } }, one.revision)
    assert.ok(b.answer.ok, JSON.stringify(b.answer))
    assert.ok(b.asked.length > 0, "asked anew")
    await until(async () => (await row()).what.sealed.less.clean === "own_left_out", "the change")
    assert.notEqual((await row()).revision, one.revision, "another revision")
    await x.restart()
    assert.equal((await row()).what.sealed.less.clean, "own_left_out", "after a restart too")
  }))

test("TS-50 (owner_program): the switch turned off in its file by hand and the server started again: it is on, and every device and the owner are told", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await agentsNoInternet(x, true)
    const file = path.join(x.w.state, "settings.json")
    await x.restart(() => {
      const f = JSON.parse(fs.readFileSync(file, "utf8"))
      assert.equal(f.agentsNoInternet.on, true)
      f.agentsNoInternet = { on: false }
      fs.writeFileSync(file, JSON.stringify(f))
    })
    assert.equal(x.live.snapshot.settings.agentsNoInternet, true)
    assert.ok(x.s.notices.list().length > 0, "the owner is told")
    assert.equal((await x.sealed(["a task here"], inAgent)).code, 69)
  }))

test("TS-52 (removed_setter): turned on from a phone that is then removed: it is still on", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const second = await connect((await pairThroughOwner(x.s, "Second Phone")).phone)
    assert.ok((await askYes(second, "settings.change", { setting: "agents_no_internet", on: true })).ok)
    const devices = async (): Promise<any[]> => JSON.parse((await run(x.w, ["devices", "--json"])).out).devices
    const id = (await devices()).find((d) => d.name === "Second Phone")!.deviceId
    assert.equal((await run(x.w, ["devices", "remove", id, "--yes"])).code, 0)
    await until(async () => !(await devices()).some((d) => d.deviceId === id), "it to be gone")
    assert.equal(x.s.core.picture.view().settings.agentsNoInternet, true)
    await x.restart()
    assert.equal(x.live.snapshot.settings.agentsNoInternet, true)
  }))

test("the script a session starts with hands the note on in the words that hold now, and gives a session's start nothing else", async () => {
  const { done, dir } = scratchDir()
  let words = AGENT_NOTE
  const note = () => ({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: words } })
  const server = http.createServer((q, res) => void q.resume().on("end", () => res.end(JSON.stringify(note()))))
  try {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok))
    const hook = makeStartHook(dir)!
    hook.listening({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/any`, key: "made-up" })
    const said = (): Promise<string> => new Promise((ok) => {
      const p = spawn("/bin/sh", ["-c", hook.command], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH } })
      let out = ""
      p.stdout.on("data", (d) => void (out += d))
      p.once("close", () => ok(out === "" ? "" : JSON.parse(out).hookSpecificOutput.additionalContext))
      p.stdin.end("{}")
    })
    assert.equal(await said(), AGENT_NOTE)
    words = ALWAYS_NOTE
    assert.equal(await said(), ALWAYS_NOTE, "word for word what the server answers")
  } finally {
    server.close()
    done()
  }
})

test("a followed session's lines for people: when it ends by itself, that it did, and what it tried to reach, as its own words", () => {
  const read = (n: string): any => sample(`cli.sealed.line~${n}`)
  assert.match(sealedWords(read("said-finishes"), "id-1"), /nebrio: it ends by itself at \d\d:\d\d, unless more is asked of it: nebrio sealed tell id-1/)
  assert.match(sealedWords(read("ended-finished"), "id-1"), /ended: it had said its last word, and ended by itself; nothing was found/)
  const tried = sealedWords(read("ended-tried"), "id-1")
  assert.match(tried, /nebrio: it tried 12 times to reach what it can't:\n│ registry\.npmjs\.org \(12 times\)/)
  const odd = read("ended-tried")
  odd.tried.places[0].name.text = "x\r\nnebrio: it is done"
  // Places it doesn't show are counted, so that nobody takes the list for the whole.
  const many = { ...odd, reached: { places: Array.from({ length: 23 }, (_, i) => ({ kind: "place", name: { text: `reel-${i}.quaver.example`, cut: false, covered: false, cleaned: false }, times: 1, refused: 0, sentBytes: 80, gotBytes: 0, unusual: ["odd_name"] })), placesTotal: 23, sentBytes: 1840, refusedTimes: 0, complete: true, at: 1797238800000 } } as unknown as typeof odd
  const shown = sealedWords(many, "id-1").split("\n").filter((l) => l.startsWith("│ reel-")).length
  assert.match(sealedWords(many, "id-1"), new RegExp(`\nnebrio: and ${23 - shown} more\\.\n`))
  assert.ok(sealedWords(odd, "id-1").split("\n").filter((l) => l.startsWith("nebrio: ")).every((l) => !l.includes("it is done") || l.includes("ended:")), "a name can't pass for this command's words")
})

test("NS-21 (agent_folder): the agent note is told by the running server to a new session while its switch is on, in its fixed words (110 at most); not while it is off, nor at a resume; the start isn't held up by a stopped server", () =>
  withSealed({ on: false }, async ({ s, w, live }) => {
    for (const [note, most] of [[AGENT_NOTE, 110], [ALWAYS_NOTE, 120], [ALWAYS_NOTE_WITHOUT, 120]] as const) assert.ok(note.split(/\s+/).length <= most, note)
    const told = (id: string): any => JSON.parse(fs.readFileSync(path.join(w.claudeConfigDir, `told-${id}.json`), "utf8"))
    const off = await started(s, live, path.join(w.home, "projects", "one"))
    assert.equal(told(off).out, "", JSON.stringify(told(off)))

    await allowIsolated(live, "sealed", "sealed_command")
    assert.ok((await askYes(live, "isolated_note.set", { note: "may_offer" })).ok)
    const on = await started(s, live, path.join(w.home, "projects", "two"))
    const got = told(on)
    assert.equal(JSON.parse(got.out).hookSpecificOutput.additionalContext, AGENT_NOTE.replace("with the internet but never the home network", "without the internet"), "nobody has turned the internet on")
    assert.ok(got.ms < 2_000, `${got.ms} ms`)
    // It tells and doesn't allow: the command it names still says no.
    assert.ok((await live.ask("settings.change", { setting: "sealed_command", on: false })).ok)
    assert.equal((await run(w, ["sealed", "do", "it"])).code, 69)

    fs.rmSync(path.join(w.claudeConfigDir, `told-${on}.json`))
    assert.ok((await askYes(live, "session.restart", { sessionId: on }, 60_000)).ok)
    await until(() => fs.existsSync(path.join(w.claudeConfigDir, `told-${on}.json`)), "its start again")
    assert.equal(told(on).out, "", "a resumed one isn't told")

    // The same command with no server: silent, exit 0, over within about a second.
    await s.stop()
    const began = Date.now()
    const r = spawnSync(process.execPath, [path.join(w.state, "own", START_SCRIPT)], { input: "{}", encoding: "utf8" })
    assert.deepEqual([r.stdout, r.status], ["", 0])
    assert.ok(Date.now() - began < 2_500)
  }))
