import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { folder } from "../../folder.ts"
import { installCodex } from "../fake-agent.ts"
import { Gates } from "../gates.ts"
import { RealWindow } from "../berth.ts"
import type { Play } from "../play.ts"
import { alive, below, until } from "../processes.ts"
import { CodexClient } from "./client.ts"
import { readToml, setInToml } from "./config.ts"
import { Rollout, uuid7 } from "./rollout.ts"
import { CodexServer } from "./server.ts"

const run = promisify(execFile)
const T = { timeout: 60_000 }

/** Inside the test: no process at all. */
async function inside(t: TestContext, play: Play = {}) {
  const at = folder(t)
  const home = join(at, "codex home") // a socket's path may hold a space
  const cwd = join(at, "kite")
  mkdirSync(cwd, { recursive: true })
  mkdirSync(home)
  const gates = new Gates(join(at, "gates"))
  const server = new CodexServer({ home, play, gates })
  t.after(() => server.stop())
  const client = async () => {
    const c = CodexClient.inside(server)
    await c.hello()
    return c
  }
  return { at, home, cwd, gates, server, client }
}
/** As programs: a window, the shared server, whatever a server under test would run. */
function installed(t: TestContext, play: Play = {}) {
  const at = folder(t)
  const home = join(at, "home")
  const cwd = join(at, "kite")
  mkdirSync(cwd, { recursive: true })
  mkdirSync(home)
  const agent = installCodex(at, play)
  const env = { HOME: home, TMPDIR: at }
  const cli = (...args: string[]) => run(agent.path, args, { cwd, env: { PATH: "/usr/bin:/bin", ...env }, timeout: 60_000 })
  const window = (...args: string[]) => {
    const w = new RealWindow(agent.path, args, { cwd, env })
    t.after(() => w.end("SIGKILL"))
    return w
  }
  const daemon = async () => JSON.parse((await cli("app-server", "daemon", "version")).stdout)
  const socket = join(home, ".codex", "app-server-control", "app-server-control.sock")
  return { at, home, cwd, agent, env, cli, window, daemon, socket }
}
const words = (text: string) => ({ input: [{ type: "text", text, text_elements: [] }] })


test("a large file is written in pieces, and one can grow while it is read", T, (t) => {
  const r = new Rollout({ home: folder(t), cwd: "/srv/kite" })
  const turns = r.many(9_000_000)
  assert.ok(statSync(r.file).size >= 9_000_000 && turns > 1000)
  r.raw('{"timestamp":"2026-01-05T10')
  assert.equal(readFileSync(r.file, "utf8").endsWith('T10'), true)
})

test("the order of a plain turn, and who is told what", T, async (t) => {
  const { cwd, client } = await inside(t, { turns: [{ steps: [{ say: "Looking at the pears now." }] }] })
  const [a, b] = [await client(), await client()]
  const { thread, model, reasoningEffort } = await a.ask("thread/start", { cwd, sandbox: "read-only", approvalPolicy: "on-request" })
  assert.deepEqual([thread.path, thread.status, typeof model, typeof reasoningEffort], [null, { type: "idle" }, "string", "string"])
  assert.match(thread.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/)
  await assert.rejects(b.ask("thread/resume", { threadId: thread.id }), { code: -32600, message: `no rollout found for thread id ${thread.id}` })
  const { turn } = await a.ask("turn/start", { threadId: thread.id, clientUserMessageId: "mine-42", ...words("Look at the pears") })
  await a.next("turn/completed")
  await new Promise((d) => setImmediate(d))
  const short = a.told.map((m) => (m.params.item ? `${m.method} ${m.params.item.type}` : m.params.status ? `${m.method} ${m.params.status.type}` : m.method)).filter((m, i, all) => m !== all[i - 1])
  assert.deepEqual(short, ["thread/started", "thread/status/changed active", "turn/started", "item/started userMessage", "item/completed userMessage", "item/started agentMessage", "item/agentMessage/delta", "item/completed agentMessage", "thread/tokenUsage/updated", "thread/status/changed idle", "turn/completed", "thread/tokenUsage/updated"])
  assert.equal(a.told.filter((m) => m.method === "item/agentMessage/delta").map((m) => m.params.delta).join(""), "Looking at the pears now.")
  assert.equal((await a.next("item/completed")).params.item.clientId, "mine-42")
  assert.deepEqual([...new Set(b.told.map((m) => m.method))], ["thread/status/changed"], "who didn't join hears only how it stands")
  const read = await b.ask("thread/read", { threadId: thread.id, includeTurns: true })
  assert.deepEqual([read.thread.turns[0].id, read.thread.turns[0].status, read.thread.turns[0].items.length], [turn.id, "completed", 2])
})

test("one ask in front of two clients: whoever answers first settles it for both, and the waiting flag is off, then on with the next", T, async (t) => {
  const { cwd, client } = await inside(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "make" }, ask: {}, output: "made" }, { tool: "Bash", input: { command: "make" }, ask: {}, output: "again" }, { say: "Done." }] }] })
  const a = await client()
  const { thread } = await a.ask("thread/start", { cwd })
  await a.ask("turn/start", { threadId: thread.id, ...words("go") })
  const ask = await a.next("item/commandExecution/requestApproval")
  assert.deepEqual((await a.next("thread/status/changed", (p) => p.status.activeFlags?.length)).params.status.activeFlags, ["waitingOnApproval"])
  // One that joins now gets the waiting request too, with the same id, and what isn't finished.
  const b = await client()
  await b.ask("thread/resume", { threadId: thread.id, excludeTurns: true })
  assert.equal((await b.next("item/commandExecution/requestApproval")).id, ask.id)
  await b.next("item/started", (p) => p.item.type === "commandExecution")
  b.answer(ask.id!, { decision: "acceptForSession" })
  a.answer(ask.id!, { decision: "decline" })
  assert.equal((await a.next("serverRequest/resolved")).params.requestId, ask.id)
  await b.next("serverRequest/resolved")
  await b.next("turn/completed")
  const ran = b.told.filter((m) => m.method === "item/completed" && m.params.item.type === "commandExecution")
  assert.deepEqual(ran.map((m) => m.params.item.status), ["completed", "completed"])
  assert.equal(b.told.filter((m) => m.method.endsWith("requestApproval")).length, 1, "for the session: not asked again")
})

test("no: the turn goes on; cancel: it ends; under `never` nobody is asked", T, async (t) => {
  const steps = [{ tool: "Bash", input: { command: "make" }, ask: {}, output: "made" }, { say: "Then not." }]
  const { cwd, client } = await inside(t, { turns: [{ steps }, { steps }, { steps }] })
  const c = await client()
  const { thread } = await c.ask("thread/start", { cwd })
  for (const [decision, status, item] of [["decline", "completed", "declined"], ["cancel", "interrupted", "declined"]] as const) {
    const from = c.told.length
    await c.ask("turn/start", { threadId: thread.id, ...words("go") })
    c.answer((await c.next("item/commandExecution/requestApproval", undefined, from)).id!, { decision })
    assert.equal((await c.next("turn/completed", undefined, from)).params.turn.status, status)
    assert.equal((await c.next("item/completed", (p) => p.item.type === "commandExecution", from)).params.item.status, item)
  }
  const from = c.told.length
  await c.ask("turn/start", { threadId: thread.id, ...words("go"), approvalPolicy: "never" })
  await c.next("turn/completed", undefined, from)
  assert.equal(c.told.slice(from).some((m) => m.id !== undefined), false)
})

test("a stopped turn: a tool call may stay without its end, open asks go with it", T, async (t) => {
  const { cwd, client, gates, server } = await inside(t, { turns: [{ steps: [{ tool: "mcp__weather__today", input: {}, output: "", until: "slow" }] }, { steps: [{ tool: "Bash", input: { command: "x" }, ask: {}, output: "" }] }] })
  const c = await client()
  const { thread } = await c.ask("thread/start", { cwd })
  const { turn } = await c.ask("turn/start", { threadId: thread.id, ...words("go") })
  await gates.reached("slow")
  await assert.rejects(c.ask("turn/interrupt", { threadId: thread.id, turnId: "another" }), { code: -32600 })
  assert.deepEqual(await c.ask("turn/interrupt", { threadId: thread.id, turnId: turn.id }), {})
  assert.deepEqual([(await c.next("turn/completed")).params.turn.status, (await c.next("turn/completed")).params.turn.error], ["interrupted", null])
  assert.equal(c.told.some((m) => m.method === "item/completed" && m.params.item.type === "mcpToolCall"), false)
  const from = c.told.length
  const second = await c.ask("turn/start", { threadId: thread.id, ...words("go") })
  const ask = await c.next("item/commandExecution/requestApproval", undefined, from)
  await c.ask("turn/interrupt", { threadId: thread.id, turnId: second.turn.id })
  assert.equal((await c.next("serverRequest/resolved", undefined, from)).params.requestId, ask.id)
  await c.next("turn/completed", undefined, from)
  assert.match(readFileSync(server.threads.get(thread.id)!.rollout!.file, "utf8"), /"turn_aborted","reason":"interrupted"/)
})

test("words sent into a running turn become part of it", T, async (t) => {
  const { cwd, client, gates } = await inside(t, { turns: [{ steps: [{ until: "work" }, { say: "Both." }] }] })
  const c = await client()
  const { thread } = await c.ask("thread/start", { cwd })
  const one = await c.ask("turn/start", { threadId: thread.id, ...words("one") })
  await gates.reached("work")
  const two = await c.ask("turn/start", { threadId: thread.id, ...words("two") })
  assert.equal(two.turn.id, one.turn.id)
  gates.open("work")
  await c.next("turn/completed")
  assert.deepEqual(c.told.filter((m) => m.method === "item/completed" && m.params.item.type === "userMessage").map((m) => m.params.item.content[0].text), ["one", "two"])
  assert.equal(c.told.filter((m) => m.method === "turn/started").length, 1)
})

test("a thread let go is taken up again from its file; a text put in gives a new one a file", T, async (t) => {
  const { cwd, client, server } = await inside(t)
  const c = await client()
  const { thread } = await c.ask("thread/start", { cwd })
  await c.ask("thread/inject_items", { threadId: thread.id, items: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Background: the build uses Gradle." }] }] })
  const again = await c.ask("thread/resume", { threadId: thread.id })
  assert.ok(existsSync(again.thread.path))
  assert.deepEqual(again.thread.turns, [], "what was put in isn't among the turns")
  await c.ask("turn/start", { threadId: thread.id, ...words("hello") })
  await c.next("turn/completed")
  server.unload(thread.id)
  assert.equal((await c.next("thread/status/changed", (p) => p.status.type === "notLoaded")).params.threadId, thread.id)
  await assert.rejects(c.ask("turn/start", { threadId: thread.id, ...words("x") }), /thread not found/)
  const from = c.told.length
  const back = await c.ask("thread/resume", { threadId: thread.id })
  assert.deepEqual(back.thread.turns[0].items.map((i: any) => i.text ?? i.content[0].text), ["hello", "Done."])
  assert.equal((await c.next("thread/tokenUsage/updated", undefined, from)).params.tokenUsage.total.inputTokens, 4100, "the whole past, told again")
  assert.deepEqual((await c.ask("thread/list")).data.map((x: any) => x.id), [thread.id])
  await c.ask("thread/name/set", { threadId: thread.id, name: "Date helpers" })
  await c.next("thread/name/updated")
  assert.deepEqual(await c.ask("thread/delete", { threadId: thread.id }), {})
  await c.next("thread/deleted")
  assert.equal(existsSync(again.thread.path), false)
})

test("trust isn't given by nobody when that is forbidden", T, async (t) => {
  const { cwd, client, server } = await inside(t)
  mkdirSync(join(cwd, ".git"))
  const c = await client()
  await c.ask("thread/start", { cwd, sandbox: "workspace-write", disableImplicitProjectTrust: true })
  assert.equal(server.config.trusts(cwd), undefined)
  await c.ask("thread/start", { cwd, sandbox: "read-only" })
  assert.equal(server.config.trusts(cwd), undefined)
  await c.ask("thread/start", { cwd, sandbox: "workspace-write" })
  assert.equal(server.config.trusts(cwd), true)
})

test("refusals: no hello, an unknown method, one this version lacks, a removed setting, a broken thread", T, async (t) => {
  const { cwd, client, server, home } = await inside(t, { codex: { without: ["thread/name/set"], refusesTurn: "You are signed out." } })
  await assert.rejects(CodexClient.inside(server).ask("thread/start", { cwd }), { code: -32600 })
  const c = await client()
  await assert.rejects(c.ask("thread/graft"), { code: -32601 })
  await assert.rejects(c.ask("thread/name/set", {}), { code: -32601 })
  const { thread } = await c.ask("thread/start", { cwd })
  await assert.rejects(c.ask("turn/start", { threadId: thread.id, ...words("x") }), /You are signed out\./)
  await assert.rejects(c.ask("mcpServerStatus/list", { threadId: "none" }), /thread not found/)
  server.breaks(thread.id)
  await c.next("thread/status/changed", (p) => p.status.type === "systemError")
  writeFileSync(join(home, "config.toml"), 'approval_policy = "untrusted"\n')
  await assert.rejects(c.ask("thread/start", { cwd }), /no longer supported; remove this setting/)
})

test("the settings file: read, written with its comments kept, refused when it was changed meanwhile", T, async (t) => {
  const { client, home } = await inside(t)
  const file = join(home, "config.toml")
  writeFileSync(file, '# mine\nmodel = "gpt-example" # the usual\n\n[projects."/srv/a.b"]\ntrust_level = "trusted"\n\n[mcp_servers.weather]\ncommand = "node"\nargs = ["a", "b"]\nenv = { KEY = "x" }\n')
  const c = await client()
  const { config, layers } = await c.ask("config/read", { includeLayers: true })
  assert.deepEqual(config, { model: "gpt-example", projects: { "/srv/a.b": { trust_level: "trusted" } }, mcp_servers: { weather: { command: "node", args: ["a", "b"], env: { KEY: "x" } } } })
  assert.equal((await c.ask("config/value/write", { keyPath: 'projects."/srv/a.b".trust_level', value: "untrusted", mergeStrategy: "replace", expectedVersion: layers[0].version })).status, "ok")
  await assert.rejects(c.ask("config/value/write", { keyPath: "model", value: "x", mergeStrategy: "replace", expectedVersion: layers[0].version }), /modified/)
  const text = readFileSync(file, "utf8")
  assert.ok(text.startsWith("# mine\nmodel") && text.includes("# the usual") && text.includes('trust_level = "untrusted"'))
  assert.equal(setInToml("[a]\nx = 1 # old\ny = 2\n\n[b]\nx = 3\n", ["a", "x"], 4), "[a]\nx = 4\ny = 2\n\n[b]\nx = 3\n")
  assert.equal(setInToml("", ["a", "b c", "d"], 1), '[a."b c"]\nd = 1\n')
  assert.deepEqual(readToml("[[x]]\na = 1\n[[x]]\na = 2\n"), { x: [{ a: 1 }, { a: 2 }] })
  for (const bad of ["a = ", "a", "[a", "a = 1 b = 2", 'a = """x"""']) assert.throws(() => readToml(bad), /can't be read at line 1/, bad)
})

test("the shared server as a program: found, started once, spoken to at its path, its version kept", T, async (t) => {
  const { home, cli, daemon, agent, socket, cwd } = installed(t, { codex: { serverVersion: "0.162.0" } })
  // As recorded with 0.180.0, no server running.
  const said = { managedCodexPath: join(home, ".codex/packages/app-server-daemon/current/bin/codex"), managedCodexVersion: null, socketPath: socket, cliVersion: "0.169.0" }
  assert.deepEqual(await daemon(), { status: "notRunning", ...said })
  await cli("app-server", "daemon", "start")
  const now = await daemon()
  assert.deepEqual(now, { status: "running", ...said, appServerVersion: "0.162.0" })
  await cli("app-server", "daemon", "start")
  await assert.rejects(CodexClient.connect(socket, "/"), /404/)
  const c = await CodexClient.connect(socket)
  assert.equal(typeof (await c.hello()).userAgent, "string")
  const { thread } = await c.ask("thread/start", { cwd })
  await c.ask("turn/start", { threadId: thread.id, ...words("hello") })
  await c.next("turn/completed")
  assert.deepEqual(agent.heard.map((h) => h.message.method), ["initialize", "initialized", "thread/start", "turn/start"])
  assert.deepEqual(agent.marks.map((m) => m.args.join(" ")), ["app-server daemon version", "app-server daemon start", "app-server daemon version", "app-server daemon start"])
  c.close()
})

test("a server of one's own on standard input and output knows none of the shared one's threads", T, async (t) => {
  const { agent, cwd, env } = installed(t)
  const child = spawn(agent.path, ["app-server"], { cwd, env: { PATH: "/usr/bin:/bin", ...env }, stdio: ["pipe", "pipe", "inherit"] })
  t.after(() => child.kill())
  const said: any[] = []
  const lines = createInterface({ input: child.stdout })
  const next = () => new Promise<any>((d) => lines.once("line", (l) => (said.push(l), d(JSON.parse(l)))))
  child.stdin.write('{"id":1,"method":"initialize","params":{"clientInfo":{"name":"x","version":"1"}}}\n')
  assert.equal((await next()).id, 1)
  child.stdin.write('{"id":2,"method":"thread/loaded/list"}\n')
  assert.deepEqual((await next()).result.data, [])
  child.stdin.end()
  assert.equal(await new Promise((d) => child.on("close", d)), 0)
})

test("the window: trust first, its own threads, words live from both sides, an ask settled elsewhere", T, async (t) => {
  const { cli, window, socket, cwd, home, agent } = installed(t, { trust: "accessing", turns: [{ steps: [{ until: "work" }, { say: "Hello there." }] }, { steps: [{ tool: "Bash", input: { command: "make" }, ask: {}, output: "" }, { say: "Made." }] }] })
  await cli("app-server", "daemon", "start")
  const w = window("--remote", `unix://${socket}`, "--cd", cwd)
  const first = await w.until("› 1. Trust and continue")
  assert.equal(first.trimEnd(), `> You are in ${cwd}\n\n  Trust this folder?\n\n› 1. Trust and continue\n  2. Quit`)
  w.type("\r")
  await w.until("Codex (made up)")
  assert.match(readFileSync(join(home, ".codex", "config.toml"), "utf8"), /trust_level = "trusted"/)
  w.type("hello\r")
  await agent.reached("work")
  await w.until("Working")
  assert.match(w.title, /^[⠋⠙⠹⠸] kite$/)
  agent.open("work")
  await w.until((s) => s.includes("• Hello there.") && !s.includes("Working"))
  const ids = agent.heard.map((h) => h.message).filter((m) => m.method?.startsWith("thread/")).map((m) => `${m.method} ${m.id}`)
  assert.deepEqual(ids, ["thread/start temporary-1", "thread/unsubscribe temporary-2", "thread/start startup-thread-start-1"])
  const c = await CodexClient.connect(socket)
  await c.hello()
  const id = agent.heard.map((h) => h.message).find((m) => m.method === "turn/start").params.threadId
  await c.ask("thread/resume", { threadId: id })
  await c.ask("turn/start", { threadId: id, ...words("build it") })
  await w.until((s) => s.includes("› build it") && s.includes("› 1. Yes"))
  assert.equal(w.title, "Action required kite")
  c.answer((await c.next("item/commandExecution/requestApproval")).id!, { decision: "accept" })
  await w.until("• Made.")
  c.close()
  const second = window("resume", "--remote", `unix://${socket}`, "--cd", cwd, id)
  await second.until("• Made.")
  assert.deepEqual(agent.heard.map((h) => h.message).filter((m) => m.method === "thread/resume").length, 2)
})

test("a crash takes the server and its windows; what it wrote stays", T, async (t) => {
  const { cli, window, socket, cwd, daemon } = installed(t, { turns: [{ steps: [{ say: "First." }, { crash: true }] }] })
  await cli("app-server", "daemon", "start")
  const w = window("--remote", `unix://${socket}`, "--cd", cwd, "go")
  await w.exited
  assert.notEqual((await daemon()).status, "running")
})

test("its other commands: version, signing in, update, a scripted one; an old program takes a new word for a prompt", T, async (t) => {
  const { cli, window, agent } = installed(t, { account: { signedIn: false }, update: { to: "0.164.0", exitCode: 1 }, commands: [{ args: ["mcp", "login"], asks: "https://orchard-tools.example.com/authorize\n> ", says: "Signed in" }] })
  assert.equal((await cli("--version")).stdout, "codex-cli 0.169.0\n")
  await assert.rejects(cli("login", "status"))
  const w = window("login")
  await w.until("https://auth.openai.com/")
  w.type("right\r")
  assert.equal((await w.exited).exitCode, 0)
  assert.match((await cli("login", "status")).stdout, /Logged in/)
  await cli("logout")
  await assert.rejects(cli("login", "status"))
  await assert.rejects(cli("update"))
  assert.equal((await cli("--version")).stdout, "codex-cli 0.164.0\n")
  const m = window("mcp", "login", "weather")
  await m.until("authorize")
  m.type("http://localhost:1/callback?code=x\r")
  await m.exited
  assert.deepEqual(agent.given, [{ args: ["mcp", "login", "weather"], text: "http://localhost:1/callback?code=x" }])
  agent.play({ version: "0.39.0", codex: { old: true } })
  await assert.rejects(cli("app-server"), /No such device or address/)
})

test("ids are of version 7 and in the order of their time", T, () => {
  assert.ok(uuid7(1000) < uuid7(2000))
  assert.match(uuid7(), /^[0-9a-f-]{14}7[0-9a-f]{3}-[89ab]/)
})

test("`exec`: one prompt without a window, its last words printed, and a failed turn told by the exit code", T, async (t) => {
  const { cli, agent } = installed(t, { turns: [{ steps: [{ say: "Looking." }, { say: "Both are printed." }] }] })
  assert.equal((await cli("exec", "print the pages")).stdout, "Both are printed.\n")
  assert.deepEqual(agent.marks.map((m) => m.args), [["exec", "print the pages"]])
  agent.play({ turns: [{ steps: [{ fails: { text: "The service is down.", error: "server_error" } }] }] })
  await assert.rejects(cli("e", "again"), { code: 1, stderr: "The service is down.\n" })
})
test("a command that is really run: its output and exit code on the wire and in the file; an interrupted turn ends it", T, async (t) => {
  const { server, client, cwd } = await inside(t, { turns: [{ steps: [{ runs: "pwd; exit 3" }, { say: "a" }] }, { steps: [{ runs: "echo begun; echo $$ > pid; exec sleep 60" }] }] })
  const c = await client()
  const { thread } = await c.ask("thread/start", { cwd })
  await c.ask("turn/start", { threadId: thread.id, ...words("go") })
  const { item } = (await c.next("item/completed", (p) => p.item.type === "commandExecution")).params
  assert.deepEqual([item.status, item.exitCode, item.aggregatedOutput], ["failed", 3, `${realpathSync(cwd)}\n`])
  await c.next("turn/completed")
  assert.match(readFileSync(server.threads.get(thread.id)!.rollout!.file, "utf8"), /"function_call_output"[^\n]*kite/)
  const from = c.told.length
  const { turn } = await c.ask("turn/start", { threadId: thread.id, ...words("on") })
  const pid = Number(await until(() => existsSync(join(cwd, "pid")) && readFileSync(join(cwd, "pid"), "utf8").trim()))
  await c.ask("turn/interrupt", { threadId: thread.id, turnId: turn.id })
  assert.equal((await c.next("turn/completed", undefined, from)).params.turn.status, "interrupted")
  await until(() => !alive(pid))
})
test("the shared server ends what it runs when it is ended", T, async (t) => {
  const { cli, socket, cwd } = installed(t, { turns: [{ steps: [{ runs: "echo $$ > pid; exec sleep 60" }] }] })
  await cli("app-server", "daemon", "start")
  const server = Number(readFileSync(`${socket}.pid`, "utf8").split(" ")[0])
  const c = await CodexClient.connect(socket)
  await c.hello()
  const { thread } = await c.ask("thread/start", { cwd })
  await c.ask("turn/start", { threadId: thread.id, ...words("go") })
  const pid = Number(await until(() => existsSync(join(cwd, "pid")) && readFileSync(join(cwd, "pid"), "utf8").trim()))
  assert.ok(below(server).some((p) => p.pid === pid), "below the server, not below a window")
  process.kill(server, "SIGTERM")
  await until(() => !alive(pid) && !alive(server))
})
