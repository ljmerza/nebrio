/** The pieces joined in the running server: what a person does at one end and sees at another. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import * as pty from "node-pty"
import { listHeld } from "../../terminals/src/index.ts"
import { runCli } from "../src/cli.ts"
import { SEALED_GUIDE } from "../src/agent-note.ts"
import { findConversation, listLessReach } from "../../conversations/src/index.ts"
import { keptWithOf, toolServersOfSessions } from "../src/joins.ts"
import { startServer, type RunningServer, type ServerOptions } from "../src/server.ts"
import { sourcedFile } from "../src/shell-line.ts"
import { fakeIo, run } from "./kit/cli-io.ts"
import { madeUpComputer } from "./kit/computer.ts"
import { connect } from "./kit/device.ts"
import { askYes, pairedAndLive, stateOf, until } from "./kit/flow.ts"
import { claudeStandIn, endAllTerminals, makeWorld, scratchDir, serverOptions, standInProcesses, WORK, type World } from "./kit/scratch.ts"
import { SIZE_START } from "../../terminals/src/numbers.ts"

async function running(f: (s: RunningServer, w: World) => Promise<void>, more: Partial<ServerOptions> | ((w: World) => Partial<ServerOptions>) = {}): Promise<void> {
  const w = makeWorld()
  try {
    const r = await startServer(full(w, typeof more === "function" ? more(w) : more))
    assert.ok(r.ok, r.ok ? "" : r.says)
    try {
      await f(r.server, w)
    } finally {
      await r.server.stop()
    }
  } finally {
    await endAllTerminals(w.state)
    w.done()
  }
}
const full = (w: World, more: Partial<ServerOptions> = {}): ServerOptions => serverOptions(w, { programs: { claude: claudeStandIn(w), codex: null }, computer: standInProcesses(w), ...more })

/** The starts' own stand-in, which draws the agent's lists too. */
function startsStandIn(w: World, env: Record<string, string>): { command: string } {
  const command = path.join(w.dir, "bin", "fake-cc-with-lists")
  fs.mkdirSync(path.dirname(command), { recursive: true })
  // Its process has to look like Claude Code's to the watcher.
  const cli = path.join(w.dir, "claude-code", "cli.ts")
  fs.mkdirSync(path.dirname(cli), { recursive: true })
  fs.symlinkSync(path.join(WORK, "..", "start", "test", "kit", "claude-standin.ts"), cli)
  const usual = path.join(WORK, "test", "kit", "claude-code", "cli.ts")
  const sets = Object.entries(env).map(([k, v]) => `${k}='${v}'`).join(" ")
  fs.writeFileSync(command, `#!/bin/sh\ncase "$1" in --version|auth) exec "${process.execPath}" "${usual}" "$@";; esac\nexport ${sets}\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 })
  return { command }
}

/** A session of the stand-in's, started from the phone, at rest. */
async function started(s: RunningServer, live: Awaited<ReturnType<typeof connect>>, folder: string): Promise<string> {
  fs.mkdirSync(folder, { recursive: true })
  const a = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
  assert.ok(a.ok, JSON.stringify(a))
  const id = a.ok.sessionId as string
  // Whoever is given its id opens it at once, whether or not the agent has written a line yet.
  assert.ok((await live.ask("chat.follow", { conversation: { sessionId: id } })).ok, "its chat can be opened")
  await until(() => stateOf(s, id) === "at_rest", "the session at rest")
  return id
}

test("hooks on twice puts each of them in once, the command at a session's start too, and hooks off leaves none and the owner's own as they were", () =>
  running(async (s, w) => {
    const file = path.join(w.claudeConfigDir, "settings.json")
    fs.writeFileSync(file, `{ "hooks": { "SessionStart": [ { "hooks": [ { "type": "command", "command": "echo mine" } ] } ] } }\n`)
    const run = async (...args: string[]): Promise<void> => {
      const io = fakeIo(w)
      assert.equal(await runCli(args, io.io), 0, io.text())
    }
    await run("hooks", "on", "--yes")
    const once = JSON.parse(fs.readFileSync(file, "utf8"))
    assert.equal(once.hooks.SessionStart.length, 2)
    await run("hooks", "on", "--yes")
    const twice = JSON.parse(fs.readFileSync(file, "utf8"))
    for (const [event, list] of Object.entries(twice.hooks)) assert.equal((list as unknown[]).length, (once.hooks[event] as unknown[]).length, event)
    await run("hooks", "off")
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo mine" }] }] } })
    assert.ok(s.status().hooksPort)
  }))

test("NS-6, NS-7: claude typed in the owner's own bash is held by the server: the phone can write to it, it is `from your shell`, attach needs a terminal; with the server stopped it starts plainly", async () => {
  const w = makeWorld()
  const cc = claudeStandIn(w)
  const c = madeUpComputer(w)
  // Nothing on the shell's PATH: only what the shell line names by its whole path can start.
  const env = { HOME: w.home, PATH: path.join(w.dir, "nowhere"), TERM: "xterm-256color", CLAUDE_CONFIG_DIR: w.claudeConfigDir, PS1: "ready> " }
  const host = { ...c.host, agents: () => ({ claude: { found: true as const, path: cc.command, looked: [], how: "path" as const }, codex: { found: false as const, looked: [], how: "searched" as const } }) }
  const folder = path.join(w.home, "projects", "mine")
  fs.mkdirSync(folder)
  const shells: pty.IPty[] = []
  let stop = async (): Promise<void> => {}
  const shell = (): { type(t: string): void; seen(): string } => {
    let seen = ""
    const p = pty.spawn("/bin/bash", ["--noprofile", "-i"], { cwd: folder, env, ...SIZE_START })
    shells.push(p)
    p.onData((d) => void (seen += d))
    return { type: (t) => p.write(t), seen: () => seen }
  }
  try {
    const r = await startServer(full(w, { programs: { claude: cc, codex: null } }))
    assert.ok(r.ok)
    const s = r.server
    stop = () => s.stop() as Promise<void>
    const { live } = await pairedAndLive(s)
    fs.writeFileSync(path.join(w.home, ".bashrc"), "PS1='ready> '\n")
    assert.equal((await c.run(["shell", "on"], { host })).code, 0)
    assert.equal(fs.statSync(s.lies.berthSocket).mode & 0o077, 0, "the door is the owner's alone")

    const sh = shell()
    await until(() => sh.seen().includes("ready> "), "the shell")
    sh.type("claude\r")
    const id = await until(() => s.watcher.list().find((k) => k.summary.project.folder === folder)?.id, `the session: ${sh.seen()}`, 30_000)
    await until(() => stateOf(s, id) === "at_rest", "it at rest")
    const card = s.watcher.get(id)!.summary
    assert.deepEqual([card.place, card.control], ["own_terminal", "types"], "written to from the phone, not only watched")
    await until(() => s.watcher.get(id)?.summary.startedBy !== undefined, "who started it")
    assert.deepEqual(s.watcher.get(id)!.summary.startedBy, { kind: "computer" })
    // (The server's own look-up of the account's use may be held beside it.)
    const held = (await listHeld(s.lies.terminals)).filter((h) => h.folder === folder)
    assert.deepEqual(held.map((h) => h.origin), ["owner_shell"])
    assert.equal(fs.statSync(path.join(s.lies.terminals, `${held[0]!.id}.sock`)).mode & 0o077, 0)

    const sent = await live.ask("message.send", { sessionId: id, messageId: "m-own-1", text: "hello from the phone", attachments: [] })
    assert.equal(sent.ok?.delivered, "typed", JSON.stringify(sent))
    await until(() => sh.seen().includes("hello from the phone"), "the same words on the owner's screen")
    const listed = await c.run(["agents"], { host })
    assert.match(listed.out, new RegExp(`^${held[0]!.id}  Claude Code  .*mine.*from your shell  on a screen here now$`, "m"))
    const attached: string[] = []
    assert.equal((await c.run(["attach", held[0]!.id], { host, tty: true, attach: async (dir, x) => (attached.push(dir, x), 7) })).code, 7, "the agent's own exit code")
    assert.deepEqual(attached, [s.lies.terminals, held[0]!.id])
    assert.equal((await c.run(["attach", "t-ffffffffffff"], { host, tty: true, attach: async () => 0 })).code, 1)
    live.close()
    await s.stop()

    // Without a server: the agent starts all the same, and nobody holds it.
    const plain = shell()
    await until(() => plain.seen().includes("ready> "), "a second shell")
    const before = plain.seen().length
    plain.type("claude\r")
    await until(() => plain.seen().length > before + 200, "the agent's own screen")
    assert.equal((await listHeld(s.lies.terminals)).filter((h) => h.folder === folder).length, 1, "only the one from before")
  } finally {
    for (const p of shells) p.kill()
    await stop()
    await c.stop()
    await endAllTerminals(w.state)
    w.done()
  }
})

test("NS-15, NS-18: a repeating message set by a phone is in every snapshot and is still there after a restart; removing that phone stops it, said why", async () => {
  const w = makeWorld()
  try {
    const one = await startServer(full(w))
    assert.ok(one.ok)
    const s = one.server
    const { phone, live } = await pairedAndLive(s, "Setter")
    const other = await pairedAndLive(s, "Other")
    const id = await started(s, live, path.join(w.home, "projects", "plan"))
    const put = await askYes(live, "schedule.put", { scheduleId: "sch-standup-0001", what: { kind: "message", sessionId: id, text: "Good morning.", attachments: [] }, when: { kind: "daily", time: "08:30" } })
    assert.ok(put.ok, JSON.stringify(put))
    const seen = await other.live.wait((f) => f.type === "schedules_changed" && f.schedules.length === 1, 10_000, true)
    assert.equal(seen.schedules[0].setBy.deviceName, "Setter")
    const now = await live.ask("schedule.run_now", { scheduleId: "sch-standup-0001" })
    assert.ok(now.ok, JSON.stringify(now))
    await until(() => fs.readdirSync(path.join(w.claudeConfigDir, "projects"), { recursive: true }).some((f) => String(f).endsWith(".jsonl") && fs.readFileSync(path.join(w.claudeConfigDir, "projects", String(f)), "utf8").includes("Good morning.")), "the message to be sent")
    live.close()
    other.live.close()
    await s.stop()

    const two = await startServer(full(w))
    assert.ok(two.ok)
    try {
      const port = (two.server.wayIn.status() as { port: number }).port
      const again = await connect({ ...other.phone, port })
      assert.equal(again.snapshot.schedules.length, 1)
      const io = fakeIo(w)
      assert.equal(await runCli(["devices", "remove", phone.deviceId, "--yes"], io.io), 0, io.text())
      const stopped = await again.wait((f) => f.type === "schedules_changed" && f.schedules[0]?.state.kind === "stopped", 10_000, true)
      assert.equal(stopped.schedules[0].state.why.kind ?? stopped.schedules[0].state.why, "setter_removed")
      again.close()
    } finally {
      await two.server.stop()
    }
  } finally {
    await endAllTerminals(w.state)
    w.done()
  }
})

test("what a session changed is followed through the running server, and ends with the connection", () =>
  running(async (s, w) => {
    const { live } = await pairedAndLive(s)
    const id = await started(s, live, path.join(w.home, "projects", "edits"))
    const a = await live.ask("changes.follow", { target: { kind: "session", sessionId: id } })
    assert.ok(a.ok ?? a.refused, JSON.stringify(a))
    assert.notEqual(a.refused?.cause, "server_too_old")
    assert.notEqual(a.refused?.cause, "server_broke")
    live.close()
  }))

test("NS-27: the real command, its input a pipe that says nothing: `uninstall` asks nothing, ends at once and keeps the state folder; `sealed guide` and `shell` work with no server", async () => {
  const w = makeWorld()
  try {
    fs.mkdirSync(path.join(w.state, "identity"), { recursive: true, mode: 0o700 })
    const env = { ...w.env, PATH: path.join(w.dir, "nowhere"), NEBRIO_CLAUDE: "none", NEBRIO_CODEX: "none" }
    const run = (args: string[]): Promise<{ code: number | null; out: string }> =>
      new Promise((resolve) => {
        const p = spawn(process.execPath, [path.join(WORK, "src", "main.ts"), ...args], { env, stdio: ["pipe", "pipe", "pipe"] })
        let out = ""
        p.stdout.on("data", (d) => (out += d))
        p.stderr.on("data", (d) => (out += d))
        const late = setTimeout(() => p.kill("SIGKILL"), 20_000)
        p.on("close", (code) => (clearTimeout(late), resolve({ code, out })))
        // Its input stays open and silent: a command that waited for a yes would hang.
      })
    const un = await run(["uninstall"])
    assert.equal(un.code, 0, un.out)
    assert.ok(fs.existsSync(path.join(w.state, "identity")) && un.out.includes(w.state))
    assert.deepEqual(await run(["sealed", "guide"]), { code: 0, out: SEALED_GUIDE })
    assert.equal((await run(["shell"])).code, 0)
    assert.equal((await run(["sealed", "do", "it"])).code, 70)
    assert.ok(!fs.existsSync(sourcedFile(w.state)))
  } finally {
    w.done()
  }
})

test("T-19.3, TS-144: a script that announced itself and was killed is told as ended without saying how, never as done; one that said its end is done", () => {
  let later = 0
  return running(async (s, w) => {
    const { live } = await pairedAndLive(s)
    const id = await started(s, live, path.join(w.home, "projects", "one"))
    const script = spawn("/bin/sleep", ["300"])
    try {
      const pid = await until(() => s.watcher.get(id)?.pid, "its process")
      const below = { parentPid: () => pid }
      const said = async (...args: string[]): Promise<string> => {
        const r = await run(w, ["work", ...args], below)
        assert.equal(r.code, 0, r.out + r.err)
        return r.out.trim()
      }
      await said("begin", "Build the harp part", "--pid", String(script.pid))
      await said("end", await said("begin", "Tune the piano"), "done")
      const things = async (): Promise<any[]> => (await live.ask("session.awaited", { sessionId: id })).ok.things.filter((t: any) => t.kind === "announced")
      const state = async (name: string): Promise<string | undefined> => (await things()).find((t) => t.name.text === name)?.state
      await until(async () => (await state("Build the harp part")) === "running", "the script to be listed")
      assert.equal(await state("Tune the piano"), "succeeded")
      script.kill("SIGKILL")
      await new Promise((ok) => script.once("exit", ok))
      // Ten minutes without a word, by the server's clock, from when it is seen to be gone.
      await until(async () => {
        later += 60_000
        return (await state("Build the harp part")) !== "running"
      }, "it to be given up", 40_000)
      const gone = (await things()).find((t) => t.name.text === "Build the harp part")
      assert.deepEqual([gone.state, gone.counts], ["ended_unknown", false])
      assert.ok(later >= 10 * 60_000, `${later}`)
    } finally {
      script.kill("SIGKILL")
      live.close()
    }
  }, { clock: { now: () => Date.now() + later } })
})

test("a running session's MCP servers are asked of the session itself, each agent by its own way; Codex has no switch for one session", async () => {
  const known = (id: string, control: string, stirredAt: number, agent = "claude_code") => ({ id, summary: { agent, control, stirredAt, project: { folder: `/p/${id}` } } })
  const all = [known("one", "types", 1), known("two", "types", 2), known("seen", "watches", 3), known("codex", "types", 4, "codex")]
  const asked: unknown[] = []
  const s = toolServersOfSessions({ get: (id: string) => all.find((k) => k.id === id), list: () => all, movedTo: () => null } as never, {
    claude_code: () => ({
      read: async (id, name) => (asked.push([id, name]), name === "notes" ? { state: "connected", tools: [{ name: "add" }] } : null),
      switch: async (...a) => (asked.push(a), { done: true, already: false }),
    }),
    codex: () => ({ toolServer: async (id, name) => (asked.push([id, name, "codex"]), { state: "off", tools: [] }) }),
  })
  assert.deepEqual(s.where("one"), { kind: "here", id: "one", agent: "claude_code", folder: "/p/one" })
  assert.deepEqual([s.where("seen").kind, s.where("nobody").kind], ["watched", "gone"])
  assert.deepEqual(s.running("claude_code").map((r) => r.id), ["two", "one"], "the last used first")
  assert.deepEqual(await s.read("one", "notes"), { state: "connected", tools: [{ name: "add" }], prompts: [], resources: [] })
  assert.equal(await s.read("one", "others"), null)
  assert.deepEqual(await s.read("codex", "notes"), { state: "off", tools: [], prompts: [], resources: [] })
  assert.deepEqual(await s.switch("one", "notes", false), { done: true, already: false })
  assert.deepEqual(await s.switch("codex", "notes", false), { not: "Codex can't turn an MCP server on or off for one session.", later: false })
  assert.deepEqual(asked, [["one", "notes"], ["one", "others"], ["codex", "notes", "codex"], ["one", "notes", false]])
})

test("after /clear an isolated session's conversation is found in the folder of the one it began as; a record that can't be read still keeps it from the agent's own folder", async () => {
  const s = scratchDir()
  try {
    const [first, second, damaged, plain] = ["a", "b", "c", "d"].map((c) => `${c.repeat(8)}-0000-4000-8000-000000000001`) as [string, string, string, string]
    const at = path.join(s.dir, "less-reach", first, "agent", "projects", "-work")
    const own = path.join(s.dir, "own", "projects", "-work")
    for (const d of [at, own, path.join(s.dir, "sealed")]) fs.mkdirSync(d, { recursive: true })
    for (const [d, id] of [[at, first], [at, second], [own, damaged], [own, plain]] as const) fs.writeFileSync(path.join(d, `${id}.jsonl`), "{}\n")
    fs.writeFileSync(path.join(s.dir, "sealed", `${first}.json`), JSON.stringify({ sessionId: first }))
    fs.writeFileSync(path.join(s.dir, "sealed", `${second}.json`), JSON.stringify({ sessionId: second, keptWith: first }))
    fs.writeFileSync(path.join(s.dir, "sealed", `${damaged}.json`), "{")
    const lessReach = { folder: path.join(s.dir, "less-reach"), record: (id: string) => keptWithOf(s.dir, id) }
    const homes = { claude: [path.join(s.dir, "own")], codex: [], lessReach }
    assert.equal((await findConversation(homes, "claude_code", second))?.path, path.join(at, `${second}.jsonl`))
    assert.deepEqual((await listLessReach(lessReach)).map((c) => c.at.sessionId).sort(), [first, second])
    assert.equal(await findConversation(homes, "claude_code", damaged), null)
    assert.equal((await findConversation(homes, "claude_code", plain))?.path, path.join(own, `${plain}.jsonl`))
    assert.equal(keptWithOf(s.dir, "../devices"), undefined)
  } finally {
    s.done()
  }
})

test("the MCP servers of a session that runs, from the phone: what one has is read from the agent's own list, and one is switched off and on for that session alone", () => {
  const list = JSON.stringify([{ name: "notes", mark: "✔", rest: "2 tools", heading: "User MCPs", tools: [["add"], ["find"]] }, { name: "maps", mark: "◯", rest: "off", heading: "User MCPs" }])
  return running(async (s, w) => {
    const { live } = await pairedAndLive(s)
    const folder = path.join(w.home, "projects", "orchard")
    const id = await started(s, live, folder)
    const shown = await live.ask("session.tool_servers", { sessionId: id }, 60_000)
    assert.deepEqual(shown.ok?.servers.map((x: any) => x.name), ["notes", "maps"], JSON.stringify(shown))
    const details = await live.ask("toolserver.details", { agent: "claude_code", name: "notes", sessionId: id }, 60_000)
    assert.equal(details.ok?.known, true, JSON.stringify(details))
    assert.deepEqual(details.ok.tools.map((t: any) => t.name.text ?? t.name), ["add", "find"])
    const off = await askYes(live, "session.tool_server.switch", { sessionId: id, name: "notes", on: false, keepForNewSessions: false }, 60_000)
    assert.deepEqual(off.ok, { done: true, already: false }, JSON.stringify(off))
    const after = await live.ask("session.tool_servers", { sessionId: id }, 60_000)
    assert.notEqual(after.ok?.servers[0].state, shown.ok.servers[0].state, JSON.stringify(after))
    live.close()
  }, (w) => ({ programs: { claude: startsStandIn(w, { STANDIN_SERVERS: list }), codex: null } }))
})

test("made-up texts that once stood the masker still: a reply full of them is followed at once, and the server answers meanwhile", () =>
  running(async (s, w) => {
    const { live } = await pairedAndLive(s)
    const id = await started(s, live, path.join(w.home, "projects", "orchard"))
    const file = path.join(w.claudeConfigDir, "projects", path.join(w.home, "projects", "orchard").replace(/[^A-Za-z0-9]/g, "-"), `${id}.jsonl`)
    const key = `ghp_${"a1B2".repeat(10)}`
    const bits = ["a-", "a.", "a@", "eyJa.", "password", "Ab1", "key=", "://a:"]
    const cpu = process.cpuUsage()
    for (const [i, bit] of bits.entries()) {
      const text = `${key} ${bit.repeat(Math.floor(150_000 / bit.length))} row ${i}`
      fs.appendFileSync(file, JSON.stringify({ type: "assistant", uuid: `long-${i}`, sessionId: id, timestamp: new Date().toISOString(), message: { id: `m-long-${i}`, role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text }], stop_reason: "end_turn" } }) + "\n")
    }
    const said = await until(async () => {
      const chat = await live.ask("chat.page", { conversation: { sessionId: id }, before: 1_000_000_000, limit: 60 }, 60_000)
      const all = JSON.stringify(chat.ok?.entries ?? [])
      return all.includes(`row ${bits.length - 1}`) ? all : undefined
    }, "the replies", 60_000)
    assert.ok(said.length > 1_000_000, "whole, in the conversation")
    const hits = JSON.stringify((await live.ask("search.history", { query: "row 3" }, 60_000)).ok)
    assert.ok(hits.includes("row 3") && !hits.includes(key), "found, and the key is hidden wherever only a piece is shown")
    // The processor's time and not the clock's: another program's work doesn't count. The old way took minutes.
    const used = process.cpuUsage(cpu)
    assert.ok(used.user + used.system < 20_000_000, `${(used.user + used.system) / 1e6} s of work`)
    live.close()
  }))
