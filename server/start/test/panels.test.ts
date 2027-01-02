import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { watched } from "./kit/outside.ts"
import { refused, sample } from "./kit/samples.ts"
import { begin, card, endIt, refusal, talked, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const SERVERS = JSON.stringify([
  { name: "github", mark: "✔", rest: "connected · 31 tools", heading: "User MCPs" }, { name: "db", mark: "⚠", rest: "needs sign-in", heading: "Project MCPs" },
  { name: "slow", mark: "✔", heading: "Project MCPs", reconnect: "silent" }, { name: "broken", mark: "✘", rest: "failed", heading: "Project MCPs", reconnect: "fail" },
  { name: "locked", mark: "⚠", rest: "needs sign-in", heading: "Project MCPs", reconnect: "sign_in" },
])
const side = (w: Bench, sessionId: string, questionId: string, text: string) => w.app.ask("session.side_question", { sessionId, questionId, text })

test("a side question is typed as one line, its answer told as it comes, and its panel closed; one at a time", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_BTW_MS: "-1" } })
  const s = await talked(w, await begin(w), "Hello")
  assert.deepEqual((await side(w, s.id, "q-1", "Why does it file\n2 a.m. there?")).ok, sample("session.side_question.answer").ok)
  assert.deepEqual(w.control.heard("btw").map((e) => e.btw), ["Why does it file 2 a.m. there?"])
  const second = refusal(await side(w, s.id, "q-2", "And 3 a.m.?"))
  assert.deepEqual([second.cause, second.says], ["busy", SAYS.sideOne])
  w.control.tell(s.pid, { do: "btw_answer", text: "Because the day begins at four." })
  const told = await until(() => w.app.news("side_answer").find((e) => e.state === "answered"), "the answer")
  assert.equal(told.questionId, "q-1")
  assert.match(told.text.text ?? told.text, /the day begins at four/)
  assert.equal((await w.control.waitFor("btwClosed")).btwClosed, "space", "Esc might stop the running turn")
  assert.deepEqual(w.app.news("side_answer").map((e) => e.state), ["answering", "answered"])
})

test("a side question whose panel is closed at the computer, or that gets no answer, is told so", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_BTW_MS: "-1" }, options: { timing: { sideAnswerMs: 900 } } })
  const s = await talked(w, await begin(w), "Hello")
  await side(w, s.id, "q-1", "One?")
  w.control.tell(s.pid, { do: "close" })
  await until(() => w.app.news("side_answer").some((e) => e.questionId === "q-1" && e.state === "answered_elsewhere"), "it to be told")
  await until(async () => (await side(w, s.id, "q-2", "Two?")).ok, "the next one")
  await until(() => w.app.news("side_answer").some((e) => e.questionId === "q-2" && e.state === "failed"), "it to be told")
})

test("session.side_question: every no", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  assert.equal(refusal(await side(w, s.id, "q", "  ")).says, SAYS.sideEmpty)
  const codex = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  assert.deepEqual([refusal(await side(w, codex, "q", "x")).cause, refusal(await side(w, codex, "q", "x")).says], ["feature_off", SAYS.sideCodex])
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  assert.equal(refusal(await side(w, s.id, "q", "x")).says, SAYS.answerFirst)
  await endIt(w, s)
  assert.equal(refusal(await side(w, s.id, "q", "x")).says, SAYS.notRunning)
  assert.equal(w.control.heard("btw").length, 0)
})

test("session.tool_servers: read from its own list, which is left again", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: SERVERS } })
  const s = await talked(w, await begin(w), "Hello")
  const { ok } = await w.app.ask("session.tool_servers", { sessionId: s.id })
  const [github, db] = sample("session.tool_servers.answer").ok.servers
  assert.deepEqual(ok.servers.slice(0, 2), [github, db])
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "box", "the list to be left")
  await endIt(w, s)
  const r = refusal(await w.app.ask("session.tool_servers", { sessionId: s.id }))
  assert.deepEqual([r.cause, r.says], ["not_controllable", SAYS.notRunning])
})

test("a session's MCP servers can't be read or connected again where it is only watched, at work or asks something; each no has its cause", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: SERVERS } })
  const list = (sessionId: string) => w.app.ask("session.tool_servers", { sessionId })
  const connect = (sessionId: string) => w.app.ask("session.tool_server.reconnect", { sessionId, name: "github" })
  const no = (a: any): unknown[] => [a.refused?.cause, a.refused?.says, a.refused?.retry, a.refused?.howAtTerminal]
  const like = (name: string): unknown[] => no({ refused: refused(`session.tool_servers.answer~${name}`) })
  const id = await watched(w)
  assert.deepEqual(no(await list(id)), like("not-controllable"))
  assert.deepEqual(no(await connect(id)), ["not_controllable", SAYS.watched, "no", "Type /mcp reconnect github in its terminal."])
  const codex = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  assert.deepEqual(no(await list(codex)), ["not_controllable", SAYS.serversNotHere, "no", undefined])
  const s = await talked(w, await begin(w), "Hello")
  w.control.tell(s.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
  assert.deepEqual(no(await list(s.id)), like("busy"))
  assert.deepEqual(no(await connect(s.id)), ["busy", SAYS.serversAtWork, "later", undefined])
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  for (const ask of [list, connect]) assert.deepEqual(no(await ask(s.id)), ["busy", SAYS.answerFirst, "later", undefined])
  assert.equal(w.control.heard("command").length, 0)
})

test("what one MCP server of a running session offers is read from its page, to the end of a long list, and every page is left again; nothing there is pressed but View tools", LIMIT, async (t) => {
  const many = Array.from({ length: 12 }, (_, i) => [`tool_${i + 1}`, i === 0 ? "read-only" : i === 11 ? "destructive" : undefined])
  const all = [
    { name: "none", mark: "✔", rest: "0 tools", heading: "User MCPs" }, { name: "shut", mark: "◯", rest: "off", heading: "User MCPs", tools: [["x"]] },
    { name: "trees", mark: "✔", rest: "12 tools", heading: "User MCPs", tools: many }, { name: "twin", mark: "✔", rest: "1 tool", heading: "Project MCPs", tools: [["x"]] }, { name: "twin", mark: "✔", rest: "1 tool", heading: "Local MCPs", tools: [["x"]] },
  ]
  const w = await world(t, { env: { STANDIN_SERVERS: JSON.stringify(all) } })
  const s = await talked(w, await begin(w), "Hello")
  const read = async (name: string) => {
    const r = await w.piece.toolServers.read(s.id, name)
    await until(() => w.terminals.get(s.terminalId)!.screen.kind === "box", "the pages to be left")
    return r
  }
  assert.deepEqual(await read("trees"), { state: "connected", tools: many.map(([name, says]) => ({ name, ...(says === "read-only" ? { readOnly: true } : says ? { destructive: true } : {}) })) })
  assert.deepEqual([await read("none"), await read("shut"), await read("twin"), await read("nobody")], [{ state: "connected", tools: [] }, { state: "off", tools: [] }, null, null])
  assert.deepEqual(w.control.heard("mcpChosen").map((e) => e.mcpChosen), ["View tools"])
  await endIt(w, s)
  assert.equal(await w.piece.toolServers.read(s.id, "trees"), null)
})

test("an MCP server of a running session is switched by the agent's own command, and what it answers is told", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: SERVERS }, options: { timing: { commandMs: 2_000 } } })
  const s = await talked(w, await begin(w), "Hello")
  const to = (name: string, on: boolean) => w.piece.toolServers.switch(s.id, name, on)
  assert.deepEqual([await to("github", false), await to("github", false), await to("github", true)], [{ done: true, already: false }, { done: true, already: true }, { done: true, already: false }])
  assert.deepEqual([await to("nobody", true), await to("a; b", true)], [{ gone: true }, { gone: true }])
  assert.deepEqual(w.control.heard("mcpSwitch").map((e) => e.mcpSwitch), ["/mcp disable github", "/mcp disable github", "/mcp enable github", "/mcp enable nobody"])
  w.control.tell(s.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
  assert.deepEqual(await to("github", false), { not: SAYS.serversSwitchRest, later: true })
  assert.deepEqual(await w.piece.toolServers.switch(await watched(w), "github", false), { not: SAYS.watched, later: false, howAtTerminal: "Type /mcp disable github in its terminal." })
})

test("a list of MCP servers that doesn't come in time is said, and none is made up", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: "silent" }, options: { timing: { commandMs: 700 } } })
  const s = await talked(w, await begin(w), "Hello")
  const r = refusal(await w.app.ask("session.tool_servers", { sessionId: s.id }))
  assert.deepEqual([r.cause, r.says], ["server_broke", SAYS.serversUnread])
})

test("session.tool_server.reconnect: what Claude Code answers, in words; no name can be a second command", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SERVERS: SERVERS }, options: { timing: { commandMs: 900 } } })
  const s = await talked(w, await begin(w), "Hello")
  const to = (name: string) => w.app.ask("session.tool_server.reconnect", { sessionId: s.id, name })
  assert.deepEqual((await to("github")).ok, sample("session.tool_server.reconnect.answer").ok)
  assert.equal(refusal(await to("broken")).says, SAYS.notReconnected("broken"))
  assert.deepEqual([refusal(await to("nobody")).cause, refusal(await to("nobody")).says], ["gone", SAYS.noSuchServer("nobody")])
  assert.equal(refusal(await to("slow")).says, SAYS.reconnecting)
  const signIn = refusal(await to("locked"))
  assert.deepEqual([signIn.cause, signIn.says], ["not_controllable", SAYS.serverNeedsYou("locked")])
  const n = w.control.heard("command").length
  assert.equal(refusal(await to("a; b")).says, SAYS.notAServerName)
  assert.equal(w.control.heard("command").length, n)
})
