/**
 * Codex's asks, every kind: handed to the Desk as AgentAsk, the person's reply passed back exactly as Codex wants it,
 * gone when Codex stops waiting or the turn ends, never by a clock, never allowed when not understood.
 */
import { test, after } from "node:test"
import net from "node:net"
import { WebSocket } from "ws"
import assert from "node:assert/strict"
import type { AgentReply } from "../src/ports.ts"
import { LIMIT, rig, sent, until, type Rig } from "./kit.ts"
import { MADE, request, substitute } from "./stand-in/talk.ts"

const rigs: Rig[] = []
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<Rig> {
  const r = await rig(tag, o)
  rigs.push(r)
  return r
}
after(async () => {
  for (const r of rigs) await r.close()
})

/** Starts a session, sends the words, waits for the first ask. */
async function asking(r: Rig, words: string, caution: "plan_first" | "ask" = "ask") {
  const { sessionId } = await r.codex.start({ folder: r.folder, caution, showInTerminal: false })
  const before = r.desk.asks.length
  await r.codex.send(sessionId, words, [])
  const a = await r.desk.next(before)
  return { sessionId, a }
}

/** The result the server got for its last request. */
function lastAnswer(r: Rig): unknown {
  return r.world.server.answers.at(-1)?.result
}

async function answered(r: Rig, n = 1): Promise<unknown> {
  await until(() => r.world.server.answers.length >= n, 30_000, "the answer to reach Codex")
  return lastAnswer(r)
}

test("a command to run: kind run, with command, folder and reason; allow is accept", LIMIT, async () => {
  const r = await make("cmd")
  const { sessionId, a } = await asking(r, "pick fruit")
  assert.equal(a.ask.kind, "run")
  assert.equal(a.ask.agent, "codex")
  assert.equal(a.ask.sessionId, sessionId)
  assert.equal(a.ask.callId, "call_2")
  if (a.ask.kind !== "run") throw new Error()
  assert.equal(a.ask.command, "/bin/bash -lc 'rm notes.txt'")
  assert.equal(a.ask.folder, r.folder)
  assert.equal(a.ask.reason, "Do you want to remove the old notes?")
  // `at` is when Codex says it began asking.
  assert.ok(Math.abs(a.ask.at - Date.now()) < 5_000)
  a.answer({ kind: "allow" })
  assert.deepEqual(await answered(r), { decision: "accept" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "step", "turn_ended:done"])
  // Answered from here: the desk isn't told it is gone.
  assert.equal(a.gone, undefined)
})

test("refuse is decline; the person's words go into the running turn as their own message", LIMIT, async () => {
  const r = await make("refuse")
  const { a } = await asking(r, "pick fruit")
  a.answer({ kind: "refuse", words: "Keep the notes, please." })
  assert.deepEqual(await answered(r), { decision: "decline" })
  await until(() => sent(r.world.server, "turn/steer").length === 1)
  assert.deepEqual(sent(r.world.server, "turn/steer")[0]!.input, [{ type: "text", text: "Keep the notes, please.", text_elements: [] }])
})

test("VS-9 allow_always is passed to Codex's own answer: the rule Codex offers (no acceptForSession offered), never written by the server", LIMIT, async () => {
  const r = await make("always")
  const { a } = await asking(r, "pick fruit")
  a.answer({ kind: "allow_always" })
  assert.deepEqual(await answered(r), { decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["rm", "notes.txt"] } } })
})

test("cancel is cancel, and the turn is stopped too", LIMIT, async () => {
  const r = await make("cancel")
  const { sessionId, a } = await asking(r, "pick fruit")
  a.answer({ kind: "cancel" })
  assert.deepEqual(await answered(r), { decision: "cancel" })
  await until(() => sent(r.world.server, "turn/interrupt").length === 1)
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:stopped:person")
})

test("an edit: the files from the fileChange item; allow is accept, allow_always acceptForSession", LIMIT, async () => {
  const r = await make("edit")
  const { a } = await asking(r, "plant tree")
  assert.equal(a.ask.kind, "edit")
  if (a.ask.kind !== "edit") throw new Error()
  assert.deepEqual(a.ask.changes, [{ path: `${r.folder}/README.md`, diff: "@@ -1 +1 @@\n-# Orchard\n+# Orchard and trees\n" }])
  a.answer({ kind: "allow" })
  assert.deepEqual(await answered(r), { decision: "accept" })
  const r2 = await make("edit2")
  const b = await asking(r2, "plant tree")
  b.a.answer({ kind: "allow_always" })
  assert.deepEqual(await answered(r2), { decision: "acceptForSession" })
})

test("an edit whose files aren't known: asked as rights to change unknown files, never shown as an empty edit", LIMIT, async () => {
  const r = await make("blind")
  const { a } = await asking(r, "blind edit")
  assert.equal(a.ask.kind, "rights")
  if (a.ask.kind !== "rights") throw new Error()
  assert.match(a.ask.what, /which ones isn't known/)
  a.answer({ kind: "refuse" })
  assert.deepEqual(await answered(r), { decision: "decline" })
})

test("a question (plan mode): options and own words; the answers go back as Codex wants them", LIMIT, async () => {
  const r = await make("quest")
  const { a } = await asking(r, "ask me", "plan_first")
  assert.equal(a.ask.kind, "question")
  if (a.ask.kind !== "question") throw new Error()
  assert.deepEqual(a.ask.questions, [
    {
      id: "colour",
      header: "Colour",
      question: "Which colour should the gate be?",
      options: [
        { label: "Green (Recommended)", description: "Blends in." },
        { label: "Red", description: "Stands out." },
      ],
      multiple: false,
      freeWords: true,
    },
  ])
  a.answer({ kind: "answers", answers: { colour: ["Red"], other: ["x"] } })
  assert.deepEqual(await answered(r), { answers: { colour: { answers: ["Red"] } } })
})

test("more rights (item/permissions/requestApproval): exactly what was asked, for the turn; refused is nothing", LIMIT, async () => {
  const r = await make("perm")
  const { a } = await asking(r, "fetch docs")
  assert.equal(a.ask.kind, "rights")
  if (a.ask.kind !== "rights") throw new Error()
  assert.equal(a.ask.what, "network access")
  assert.equal(a.ask.reason, "To fetch the docs")
  a.answer({ kind: "allow" })
  assert.deepEqual(await answered(r), { permissions: { network: { enabled: true } }, scope: "turn" })
  const r2 = await make("perm2")
  const b = await asking(r2, "fetch docs")
  b.a.answer({ kind: "refuse" })
  assert.deepEqual(await answered(r2), { permissions: {}, scope: "turn" })
})

test("a command that needs the network: asked as rights, naming the host and the command", LIMIT, async () => {
  const r = await make("net")
  const { a } = await asking(r, "net command")
  assert.equal(a.ask.kind, "rights")
  if (a.ask.kind !== "rights") throw new Error()
  assert.equal(a.ask.what, "network access to quaver.example (https), to run: /bin/bash -lc 'curl https://quaver.example/songs'")
  a.answer({ kind: "allow" })
  assert.deepEqual(await answered(r), { decision: "accept" })
})

test("an MCP server's form: its fields as questions; answers converted to the form's types", LIMIT, async () => {
  const r = await make("form")
  const { a } = await asking(r, "order trees")
  assert.equal(a.ask.kind, "question")
  if (a.ask.kind !== "question") throw new Error()
  assert.deepEqual(
    a.ask.questions.map((q) => q.id),
    ["kind", "roots", "staked", "trees"],
  )
  assert.equal(a.ask.questions[0]!.header, "nursery")
  a.answer({ kind: "answers", answers: { kind: ["Medlar"], roots: ["bare"], staked: ["Yes"], trees: ["3"] } })
  assert.deepEqual(await answered(r), { action: "accept", content: { kind: "Medlar", roots: "bare", staked: true, trees: 3 }, _meta: null })
})

test("a form answered badly is declined, never accepted with made-up content", LIMIT, async () => {
  const r = await make("form2")
  const { a } = await asking(r, "order trees")
  a.answer({ kind: "answers", answers: { kind: ["Medlar"], roots: ["in a hat"] } })
  assert.deepEqual(await answered(r), { action: "decline", content: null, _meta: null })
})

test("an MCP server's link to open: tool_server with the link; allow accepts, refuse declines", LIMIT, async () => {
  const r = await make("url")
  const { a } = await asking(r, "open portal")
  assert.deepEqual({ kind: a.ask.kind, server: a.ask.kind === "tool_server" && a.ask.server, message: a.ask.kind === "tool_server" && a.ask.message }, { kind: "tool_server", server: "portal", message: "Sign in to the portal.\nhttps://portal.example/sign-in" })
  a.answer({ kind: "allow" })
  assert.deepEqual(await answered(r), { action: "accept", content: null, _meta: null })
})

test("the older approval requests (execCommandApproval, applyPatchApproval): asked, answered in their own words", LIMIT, async () => {
  const r = await make("legacy")
  const { a } = await asking(r, "old approval")
  assert.equal(a.ask.kind, "run")
  if (a.ask.kind !== "run") throw new Error()
  assert.equal(a.ask.command, "rm 'old notes.txt'")
  a.answer({ kind: "refuse", words: "Not that one." })
  assert.deepEqual(await answered(r), { decision: { denied: { rejection: "Not that one." } } })
  const r2 = await make("legacy2")
  const b = await asking(r2, "old patch")
  assert.equal(b.a.ask.kind, "edit")
  if (b.a.ask.kind !== "edit") throw new Error()
  assert.deepEqual(b.a.ask.changes, [
    { path: `${r2.folder}/a.txt`, diff: "+hello" },
    { path: `${r2.folder}/b.txt`, diff: "@@ -1 +1 @@\n-a\n+b" },
  ])
  b.a.answer({ kind: "allow_always" })
  assert.deepEqual(await answered(r2), { decision: "approved_for_session" })
})

test("CS: an ask not understood is never shown and never allowed: on a private server it is refused at once", LIMIT, async () => {
  const r = await make("unk", { world: { sharedRunning: false, daemon: false } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "verify me", [])
  await until(() => r.world.server.answers.length === 1)
  const res = r.world.server.answers[0]!.result as { error?: { code: number } }
  assert.equal(res.error?.code, -32601)
  assert.equal(r.desk.asks.length, 0)
  assert.ok(r.problems.some((p) => p.kind === "codex_ask_not_understood"))
})

test("an ask not understood on the shared server is left for a client that understands it: it is answered by nobody here", LIMIT, async () => {
  const r = await make("unk2")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "verify me", [])
  await until(() => r.world.server.pending.size === 1)
  await new Promise((res) => setTimeout(res, 100))
  assert.equal(r.world.server.answers.length, 0)
  assert.equal(r.desk.asks.length, 0)
  assert.equal(r.world.server.pending.size, 1)
})

test("a dynamic tool call is never a person's ask: not shown; on a private server answered as not supported", LIMIT, async () => {
  const r = await make("dyn", { world: { sharedRunning: false, daemon: false } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "dynamic tool", [])
  await until(() => r.world.server.answers.length === 1)
  assert.equal(r.desk.asks.length, 0)
})

test("VS-1: thirty days after Codex asked it still waits: nothing was sent to it and no turn was stopped; the answer given then goes through", LIMIT, async () => {
  let ahead = 0
  const r = await make("thirty", { codex: { clock: { now: () => Date.now() + ahead } } })
  const { sessionId, a } = await asking(r, "pick fruit")
  const c = r.world.server.allConns[0]!
  const n = c.received.length
  for (let day = 1; day <= 30; day++) {
    ahead = day * 86_400_000
    await new Promise((res) => setTimeout(res, 10))
  }
  assert.equal(a.gone, undefined)
  assert.deepEqual(c.received.slice(n).filter((m) => !("method" in m) || m.method === "turn/interrupt"), [])
  assert.equal(r.watcher.count(sessionId, "turn_ended"), 0)
  a.answer({ kind: "allow" })
  await until(() => r.world.server.answers.length === 1)
  assert.deepEqual(r.world.server.answers[0]!.result, { decision: "accept" })
})

test("an ask is gone when the turn ends (stopped from elsewhere): the desk is told turn_ended", LIMIT, async () => {
  const r = await make("tend")
  const { sessionId, a } = await asking(r, "pick fruit")
  // Somebody else (another client) stops the turn.
  const l = r.world.server.live.get(sessionId)!
  const turnId = l.active!.turn.id
  await fetchInterrupt(r, sessionId, turnId)
  await until(() => a.gone !== undefined)
  assert.equal(a.gone, "turn_ended")
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:stopped")
})

test("an ask answered by another client (serverRequest/resolved): gone, agent; an answer from here afterwards is not sent", LIMIT, async () => {
  const r = await make("other")
  const { a } = await asking(r, "pick fruit")
  // Another client answers first.
  const s = r.world.server
  const rid = [...s.pending.keys()][0]!
  const other = await otherClient(r)
  other.send(JSON.stringify({ id: rid, result: { decision: "decline" } }))
  await until(() => a.gone !== undefined)
  assert.equal(a.gone, "agent")
  a.answer({ kind: "allow" })
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(s.answers.length, 1)
  assert.deepEqual(s.answers[0]!.result, { decision: "decline" })
  other.close()
})

test("answering twice sends one answer", LIMIT, async () => {
  const r = await make("twice")
  const { a } = await asking(r, "pick fruit")
  a.answer({ kind: "allow" })
  a.answer({ kind: "refuse" } as AgentReply)
  await answered(r)
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(r.world.server.answers.length, 1)
  assert.equal(r.world.server.lateAnswers.length, 0)
})

test("two asks of an MCP server in the same words, both open: each is asked and each gets its own answer, also after a new connection", LIMIT, async () => {
  const r = await make("twins")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const link = (id: number) => ({ ...request("mcpServer/elicitation/request", { serverName: "nursery", mode: "url", _meta: null, message: "Open the nursery's page.", url: "https://nursery.example/in", startedAtMs: Date.now() }), id })
  const say = (id: number) => r.world.server.inject(sessionId, substitute(link(id), new Map([[MADE.thread, sessionId]])))
  await r.codex.send(sessionId, "hello", [])
  await until(() => r.watcher.count(sessionId, "turn_ended") === 1)
  say(70)
  say(71)
  await until(() => r.desk.asks.length === 2)
  assert.notEqual(r.desk.asks[0]!.ask.callId, r.desk.asks[1]!.ask.callId)
  r.world.server.dropConnections()
  await until(() => r.world.server.allConns.length === 2 && sent(r.world.server, "thread/resume").length === 1)
  await until(() => [...r.world.server.live.get(sessionId)!.subscribers].length === 1)
  say(70)
  say(71)
  await new Promise((res) => setTimeout(res, 50))
  r.desk.asks[1]!.answer({ kind: "allow" })
  r.desk.asks[0]!.answer({ kind: "refuse" })
  const results = () => r.world.server.allConns.at(-1)!.received.filter((m) => !("method" in m)).map((m) => [m.id, (m.result as { action: string }).action])
  await until(() => results().length === 2)
  assert.deepEqual(results(), [[71, "accept"], [70, "decline"]])
  assert.equal(r.desk.asks.length, 2)
})

test("a question turned down with words: they go into the turn too, as Codex's answer has no room for them", LIMIT, async () => {
  const r = await make("noquest")
  const { a } = await asking(r, "ask me", "plan_first")
  a.answer({ kind: "refuse", words: "Ask me when the gate is built." })
  assert.deepEqual(await answered(r), { answers: {} })
  await until(() => sent(r.world.server, "turn/steer").length === 1)
  assert.deepEqual(sent(r.world.server, "turn/steer")[0]!.input, [{ type: "text", text: "Ask me when the gate is built.", text_elements: [] }])
})

/** Another client on the shared server (an editor, Codex's terminal), joined to every thread there. */
async function otherClient(r: Rig): Promise<WebSocket> {
  const ws = new WebSocket("ws://localhost/rpc", { createConnection: () => net.createConnection({ path: r.world.socketPath }) })
  await new Promise((res, rej) => {
    ws.once("open", res)
    ws.once("error", rej)
  })
  ws.send(JSON.stringify({ id: "o-1", method: "initialize", params: { clientInfo: { name: "other", version: "1" } } }))
  for (const id of r.world.store.threads.keys()) ws.send(JSON.stringify({ id: `o-r-${id}`, method: "thread/resume", params: { threadId: id } }))
  await until(() => r.world.server.allConns.some((c) => c.clientName === "other" && c.received.length >= 1 + r.world.store.threads.size))
  return ws
}

async function fetchInterrupt(r: Rig, threadId: string, turnId: string): Promise<void> {
  const ws = await otherClient(r)
  ws.send(JSON.stringify({ id: "o-i", method: "turn/interrupt", params: { threadId, turnId } }))
  await until(() => r.world.server.live.get(threadId)?.active === undefined)
  ws.close()
}
