/**
 * The JSON-RPC connection, steps in plain words, logs that hold nothing Codex sends (VS-19), and a helper's ask.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { RpcConnection, RpcError, meansNotThere } from "../src/codex/rpc.ts"
import type { Transport } from "../src/codex/transport.ts"
import { stepOf, unwrapCommand } from "../src/codex/words.ts"
import { command, COMMAND_ASKED, edit, NO_SUCH_METHOD, TURN_STARTED } from "./stand-in/talk.ts"
import { LIMIT, rig, sleep, until, type Rig } from "./kit.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const rigs: Rig[] = []
after(async () => {
  for (const r of rigs) await r.close()
})

/** A transport the test speaks through: what was sent, and a way to say things back. */
function pipe() {
  const sent: Record<string, unknown>[] = []
  let onMsg: (t: string) => void = () => {}
  let onClose: () => void = () => {}
  let open = true
  const t: Transport = {
    kind: "stdio",
    get isOpen() {
      return open
    },
    send(text) {
      if (!open) return false
      sent.push(JSON.parse(text))
      return true
    },
    close() {
      open = false
      onClose()
    },
    onMessage(cb) {
      onMsg = cb
    },
    onClose(cb) {
      onClose = cb
    },
  }
  return { t, sent, say: (o: unknown) => onMsg(typeof o === "string" ? o : JSON.stringify(o)), drop: () => t.close() }
}

test("rpc: requests numbered, answers matched, errors told apart (not there, refused), time limits, and a closed connection", LIMIT, async () => {
  const p = pipe()
  const c = new RpcConnection(p.t)
  const a = c.request("thread/start", { cwd: "/w" })
  assert.deepEqual(p.sent[0], { id: 1, method: "thread/start", params: { cwd: "/w" } })
  assert.equal("jsonrpc" in p.sent[0]!, false)
  p.say({ id: 1, result: { thread: { id: "t" } } })
  assert.deepEqual(await a, { thread: { id: "t" } })
  const b = c.request("thread/nonsense", {})
  p.say({ id: 2, error: NO_SUCH_METHOD })
  await assert.rejects(b, (e: unknown) => e instanceof RpcError && e.kind === "not_there")
  const d = c.request("turn/steer", {})
  p.say({ id: 3, error: { code: -32600, message: "no active turn to steer" } })
  await assert.rejects(d, (e: unknown) => e instanceof RpcError && e.kind === "refused" && e.says === "no active turn to steer")
  await assert.rejects(c.request("thread/read", {}, { timeoutMs: 20 }), (e: unknown) => e instanceof RpcError && e.kind === "timed_out")
  // A late answer to a request that timed out, an answer with a string id, and words that aren't JSON: ignored.
  p.say({ id: 4, result: {} })
  p.say({ id: "4", result: {} })
  p.say("not json {")
  const e = c.request("thread/read", {})
  p.drop()
  await assert.rejects(e, (x: unknown) => x instanceof RpcError && x.kind === "closed")
  await assert.rejects(c.request("x", {}), (x: unknown) => x instanceof RpcError && x.kind === "closed")
})

test("rpc: Codex's requests and notifications told apart; an answer goes back under the id as it came (number or string)", () => {
  const p = pipe()
  const c = new RpcConnection(p.t)
  const notes: string[] = []
  const reqs: unknown[] = []
  c.onNotification((n) => notes.push(`${n.method}@${n.emittedAtMs}`))
  c.onServerRequest((r) => reqs.push(r.id))
  p.say(TURN_STARTED)
  p.say(COMMAND_ASKED)
  p.say({ id: "abc", method: "item/tool/requestUserInput", params: {} })
  assert.deepEqual(notes, [`turn/started@${TURN_STARTED.emittedAtMs}`])
  assert.deepEqual(reqs, [0, "abc"])
  c.respond(0, { decision: "accept" })
  c.respond("abc", { answers: {} })
  assert.deepEqual(p.sent, [
    { id: 0, result: { decision: "accept" } },
    { id: "abc", result: { answers: {} } },
  ])
})

test("rpc: what means a method isn't there", () => {
  assert.equal(meansNotThere("turn/steer", -32601, "Method not found"), true)
  assert.equal(meansNotThere("thread/nonsense", -32600, "Invalid request: unknown variant `thread/nonsense`, expected one of …"), true)
  // An unknown word in a parameter is a refusal, not a missing method.
  assert.equal(meansNotThere("thread/start", -32600, "Invalid request: unknown variant `auto_review`, expected `user`"), false)
  assert.equal(meansNotThere("turn/steer", -32600, "no active turn to steer"), false)
})

test("steps in plain words: commands without the shell wrapper, reading, listing, searching, edits, MCP servers, the web", () => {
  assert.equal(unwrapCommand("/bin/bash -lc 'rm notes.txt'"), "rm notes.txt")
  assert.equal(unwrapCommand("bash -c \"echo 'hi'\""), "echo 'hi'")
  assert.equal(unwrapCommand("ls -la"), "ls -la")
  assert.deepEqual(stepOf(command("inProgress")), { tool: "shell", summary: "Running rm notes.txt" })
  assert.deepEqual(stepOf({ type: "commandExecution", command: "x", commandActions: [{ type: "read", path: "README.md", command: "cat README.md" }] }), { tool: "shell", summary: "Reading README.md" })
  assert.deepEqual(stepOf({ type: "commandExecution", command: "x", commandActions: [{ type: "listFiles", path: "src" }] }), { tool: "shell", summary: "Listing src" })
  assert.deepEqual(stepOf({ type: "commandExecution", command: "x", commandActions: [{ type: "search", query: "graft", path: "src" }] }), { tool: "shell", summary: "Searching for graft in src" })
  assert.deepEqual(stepOf(edit("inProgress")), { tool: "edit", summary: "Changing /w/orchard/README.md" })
  assert.deepEqual(stepOf({ type: "fileChange", changes: [{ path: "a", kind: { type: "add" } }] }), { tool: "edit", summary: "Adding a" })
  assert.deepEqual(stepOf({ type: "mcpToolCall", server: "songs", tool: "next" }), { tool: "mcp:songs/next", summary: "Using next from songs" })
  assert.deepEqual(stepOf({ type: "webSearch", query: "tides" }), { tool: "web_search", summary: "Looks on the web for tides" })
  assert.equal(stepOf({ type: "agentMessage", text: "hi" }), undefined)
  assert.equal(stepOf({ type: "reasoning" }), undefined)
  assert.equal(stepOf({ type: "somethingNew" }), undefined)
  assert.equal(stepOf({ type: "commandExecution", command: "x".repeat(1000) })!.summary.length, 400)
})

test("VS-19 nothing Codex sends is logged: no console, no writing to output; the owner's log gets fixed words only", LIMIT, async () => {
  // The code: no console, no writing to stdout or stderr, anywhere in this part.
  const dir = path.join(HERE, "../src")
  for (const f of (fs.readdirSync(dir, { recursive: true }) as string[]).filter((x) => x.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(dir, f), "utf8")
    assert.doesNotMatch(text, /console\.|process\.(stdout|stderr)\.write/, f)
  }
  // A whole session with secret-looking words everywhere: nothing of them reaches any output or the owner's log.
  const SECRET = "marked-secret-quince"
  const out: string[] = []
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug }
  const grab = (...a: unknown[]) => {
    out.push(a.map(String).join(" "))
  }
  console.log = console.error = console.warn = console.info = console.debug = grab
  let r: Rig
  try {
    r = await rig("logs")
    rigs.push(r)
    const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false, background: SECRET })
    await r.codex.rename(sessionId, SECRET)
    await r.codex.send(sessionId, `pick fruit ${SECRET}`, [`/w/${SECRET}.png`])
    const a = await r.desk.next(0)
    a.answer({ kind: "refuse", words: SECRET })
    await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
    await r.codex.send(sessionId, `verify me ${SECRET}`, [])
    await until(() => r.problems.some((p) => p.kind === "codex_ask_not_understood"), 30_000)
    r.world.server.dropConnections()
    await until(() => r.problems.some((p) => p.kind === "codex_joined_again"))
    await r.codex.setModel(sessionId, SECRET, null)
  } finally {
    Object.assign(console, { log: saved.log, error: saved.error, warn: saved.warn, info: saved.info, debug: saved.debug })
  }
  assert.ok(!out.join("\n").includes("TOPSECRET"))
  const logged = JSON.stringify(r.problems)
  assert.ok(!logged.includes("TOPSECRET"), logged)
  assert.ok(!logged.includes("notes.txt"))
  // Every field of every problem is a fixed word.
  for (const p of r.problems) for (const v of Object.values(p)) assert.match(String(v), /^[a-z_/A-Z0-9]+$/)
})

test("V-4 a helper's ask carries the helper; settled at the keyboard first, the desk is told it went elsewhere", LIMIT, async () => {
  const r = await rig("v4")
  rigs.push(r)
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "helpers", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "step" && !!n.helperId))
  const helperId = (r.watcher.heard.find((n) => n.kind === "step" && n.helperId) as { helperId: string }).helperId
  // The helper asks to fetch a page (as Codex sends a helper thread's request to its parent's clients).
  const ask = structuredClone(COMMAND_ASKED)
  const p = ask.params as Record<string, unknown>
  p.threadId = helperId
  p.turnId = "helper-turn"
  p.itemId = "call_h1"
  p.command = "curl https://quaver.example"
  p.startedAtMs = Date.now()
  ask.id = 77
  r.world.server.inject(sessionId, ask)
  const a = await r.desk.next(0)
  assert.equal(a.ask.sessionId, sessionId)
  assert.equal(a.ask.helperId, helperId)
  // Four seconds later, at the keyboard: allowed there.
  r.world.server.inject(sessionId, { method: "serverRequest/resolved", params: { threadId: helperId, requestId: 77 } })
  await until(() => a.gone !== undefined)
  assert.equal(a.gone, "agent")
  a.answer({ kind: "refuse" })
  await sleep(30)
  assert.equal(r.world.server.lateAnswers.length, 0)
})
