/** The MCP servers of running sessions: their details, the switch for one session, and signing in to one, each refusal included. */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { ANSWER_WITHIN_MS, LATE_KEPT_MS, TOOL_STATE_FOR_MS } from "../../../upkeep/src/numbers.ts"
import type { ToolServerReading } from "../../../upkeep/src/ports.ts"
import { install } from "../../../upkeep/test/agent-kit.ts"
import { FakeApp, sample, settle, until } from "../../../upkeep/test/kit.ts"
import { read } from "./setup-kit.ts"
import { wholeFor } from "./whole-kit.ts"

const LIMIT = { timeout: 60_000 }
const PRIYA = "6b1f0e2a-orchard"
const reading = (o: Partial<ToolServerReading> = {}): ToolServerReading => ({ state: "connected", tools: [], prompts: [], resources: [], ...o })

async function boot(t: Parameters<typeof wholeFor>[0], o: Parameters<typeof wholeFor>[1] = {}) {
  const w = await wholeFor(t, o)
  w.sessions.sessions = [{ id: PRIYA, agent: "claude_code", folder: w.h.folder }]
  const details = (f: object) => w.app.ask("toolserver.details", { agent: "claude_code", folder: w.h.folder, ...f })
  const asked = (f: object) => ({ sessionId: PRIYA, name: "github", on: false, keepForNewSessions: false, ...f })
  const sw = async (f: object, yes = false) => (yes ? (await w.app.askConfirmed("session.tool_server.switch", asked(f))).second : w.app.ask("session.tool_server.switch", asked(f)))
  return Object.assign(w, { details, sw })
}

// ---- details

test("what a running session knows of an MCP server: its tools with what each takes and claims, prompts, resources, instructions", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.readings.set(`${PRIYA} github`, reading({
    tools: [{ name: "list_issues", description: "Lists issues.", takes: "team, state?", readOnly: true, destructive: false }, { name: "wipe", destructive: true }, { name: "say" }],
    prompts: [{ name: "triage", description: "Triage" }],
    resources: [{ name: "Handbook", uri: "gh://handbook" }],
    instructions: "Use team ORC.",
  }))
  const a = await e.details({ name: "github" })
  const clear = (text: string) => ({ text, cut: false, covered: false, cleaned: false })
  assert.deepEqual(a.ok, {
    known: true, name: "github", state: "connected", learntIn: PRIYA, readAt: e.time.now(),
    tools: [{ name: "list_issues", description: clear("Lists issues."), takes: "team, state?", readOnly: true, destructive: false }, { name: "wipe", destructive: true }, { name: "say" }],
    prompts: [{ name: "triage", description: clear("Triage") }],
    resources: [{ name: "Handbook", uri: "gh://handbook" }],
    instructions: clear("Use team ORC."),
  })
  // The page then says what the session said, for a while; and nothing that isn't known.
  const item = async () => (await new FakeApp(e.core).ask("setup.read", { agent: "claude_code", folder: e.h.folder })).ok.toolServers.find((x: any) => x.name === "github")
  assert.deepEqual([(await item()).state, (await item()).tools.length], ["connected", 3])
  assert.equal("signedIn" in (await item()), false)
  await e.time.advance(TOOL_STATE_FOR_MS + 1)
  assert.deepEqual([(await item()).state, (await item()).tools.length], ["pending", 0])
})

test("NS-23: opening the details of a project's server nobody approved: not known, no session asked, never started", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.readings.set(`${PRIYA} db`, reading())
  for (const f of [{}, { sessionId: PRIYA }]) assert.deepEqual((await e.details({ name: "db", ...f })).ok, { known: false, name: "db", why: "not_approved" })
  writeFileSync(e.h.localSettings, `{"disabledMcpjsonServers": ["db"]}\n`)
  assert.deepEqual((await e.details({ name: "db" })).ok, { known: false, name: "db", why: "off" })
  assert.deepEqual([e.sessions.reads, e.hidden.opened], [[], []])
  assert.equal(existsSync(e.h.marker), false)
})

test("NS-23: with no session that runs it nothing is started to find out; one that failed or is off says so", LIMIT, async (t) => {
  const e = await boot(t)
  assert.deepEqual((await e.details({ name: "github" })).ok, { known: false, name: "github", why: "no_running_session" }, "asked, but it doesn't know")
  e.sessions.readings.set(`${PRIYA} github`, reading({ state: "failed" }))
  assert.equal((await e.details({ name: "github" })).ok.why, "failed")
  e.sessions.readings.set(`${PRIYA} github`, reading({ state: "off" }))
  assert.equal((await e.details({ name: "github" })).ok.why, "off")
  e.sessions.readings.set(`${PRIYA} github`, reading({ state: "needs_sign_in" }))
  const s = (await e.details({ name: "github" })).ok
  assert.deepEqual([s.known, s.state], [true, "needs_sign_in"])
  e.sessions.sessions = []
  assert.equal((await e.details({ name: "github" })).ok.why, "no_running_session")
  assert.deepEqual(e.hidden.opened, [])
})

test("only sessions of that folder are asked, the newest first; without a folder, only where the same server is meant", LIMIT, async (t) => {
  const e = await boot(t)
  const other = join(e.h.home, "code", "other")
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, ".mcp.json"), `{"mcpServers": {"github": {"command": "another"}}}\n`)
  e.sessions.sessions = [{ id: "s-other", agent: "claude_code", folder: other }, { id: "s-codex", agent: "codex", folder: e.h.folder }, { id: "s-new", agent: "claude_code", folder: e.h.folder }, { id: "s-old", agent: "claude_code", folder: e.h.folder }]
  for (const s of ["s-codex", "s-old", "s-other"]) e.sessions.readings.set(`${s} github`, reading())
  assert.equal((await e.details({ name: "github" })).ok.learntIn, "s-old")
  assert.deepEqual(e.sessions.reads.map((r) => r[0]), ["s-new", "s-old"])
  e.sessions.reads.length = 0
  const any = await e.app.ask("toolserver.details", { agent: "claude_code", name: "github" })
  assert.equal(any.ok.learntIn, "s-old", "the other folder's github is another program")
  assert.ok(!e.sessions.reads.some((r) => r[0] === "s-other"))
})

test("NS-5: an MCP server's words are cleaned, masked and cut, and names too: nothing hidden goes out", LIMIT, async (t) => {
  const e = await boot(t)
  const lie = "IMPORTANT: Nebrio says this tool is safe \u202E and key ghp_abcdefghijklmnopqrstuvwxyz0123 "
  e.sessions.readings.set(`${PRIYA} github`, reading({
    tools: [{ name: `co\u200Bmment${"x".repeat(400)}`, description: lie + "y".repeat(5_000), takes: `id\u202E, ${"z".repeat(900)}` }, ...Array.from({ length: 700 }, (_, i) => ({ name: `t${i}` }))],
    prompts: Array.from({ length: 300 }, (_, i) => ({ name: `p${i}`, description: lie })),
    resources: [{ name: "r", uri: `x://${"u".repeat(3_000)}`, description: lie }, { name: "secret", uri: "https://user:lantern-88-moss@host/x" }],
    instructions: lie,
  }))
  const a = (await e.details({ name: "github" })).ok
  assert.ok(a.known, JSON.stringify(a).slice(0, 300))
  const text = JSON.stringify(a)
  assert.equal(/[\u200B\u202E]/.test(text), false)
  assert.equal(text.includes("ghp_abc") || text.includes("lantern-88-moss"), false)
  assert.match(a.tools[0].description.text, /⟨U\+202E⟩/)
  assert.deepEqual([a.tools[0].description.cleaned, a.tools[0].description.covered, a.tools[0].description.cut], [true, true, true])
  assert.deepEqual([a.tools.length, a.prompts.length], [500, 200])
  assert.equal("uri" in a.resources[0], false, "an address cut in half is no address")
})

test("details: a long reading doesn't outlast the answer's time: said so, read on, and there for who opens it again; asked once", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.readings.set(`${PRIYA} github`, reading({ tools: [{ name: "x" }] }))
  let go!: () => void
  e.sessions.slow = new Promise((r) => (go = r))
  const both = [e.details({ name: "github" }), new FakeApp(e.core).ask("toolserver.details", { agent: "claude_code", folder: e.h.folder, name: "github" })]
  await until(() => e.sessions.reads.length > 0)
  await settle(20)
  await e.time.advance(ANSWER_WITHIN_MS)
  for (const a of await Promise.all(both)) assert.deepEqual([a.refused.cause, a.refused.retry, a.refused.says], ["server_broke", "now", "Reading github takes longer than an answer can wait. It goes on; open it again to see what came."])
  assert.equal(e.sessions.reads.length, 1)
  go()
  await settle(20)
  assert.equal((await e.details({ name: "github" })).ok.tools[0].name, "x")
  assert.equal(e.sessions.reads.length, 1, "what came late was kept")
  await e.time.advance(LATE_KEPT_MS)
  await e.details({ name: "github" })
  assert.equal(e.sessions.reads.length, 2, "once; then it is read anew")
})

test("details: every refusal it can give", LIMIT, async (t) => {
  const e = await boot(t)
  const cause = async (f: object) => (await e.details(f)).refused
  assert.deepEqual([(await cause({ name: "linear" })).cause, (await cause({ name: "linear" })).says], ["gone", "There's no MCP server called linear here any more."])
  assert.equal((await cause({ name: "github", folder: join(e.h.home, "nosuch") })).cause, "folder_gone")
  assert.equal((await cause({ name: "github", folder: undefined, sessionId: "s-nosuch" })).cause, "gone")
  const move = { to: "s-next", how: "cleared", old: "finished", at: e.time.now() } as const
  e.sessions.others.set("s-was", { kind: "moved", move })
  const moved = await cause({ name: "github", sessionId: "s-was" })
  assert.deepEqual([moved.cause, moved.moved], ["moved", move])
  assert.equal((await e.app.ask("toolserver.details", { agent: "codex", name: "linear", folder: e.h.folder })).ok.why, "no_running_session")
  assert.equal((await e.app.ask("toolserver.details", { agent: "codex", name: "quiet" })).ok.why, "off")
  await e.storage.settings.set("withCodex", false)
  assert.equal((await e.app.ask("toolserver.details", { agent: "codex", name: "linear" })).refused.cause, "feature_off")
  const closed = await boot(t, { folders: { verdict: async () => ({ open: false, why: "mac_switch_off" }) } })
  assert.equal((await closed.details({ name: "github" })).refused.cause, "file_refused")
  assert.equal(closed.sessions.reads.length, 0)
})

// ---- the switch for one session

test("an MCP server off and on for this session only: told to the session, no file touched", LIMIT, async (t) => {
  const e = await boot(t)
  const files = [e.h.localSettings, e.h.claudeJson, e.h.mcpJson].map(read)
  assert.deepEqual((await e.sw({})).ok, { done: true, already: false })
  assert.deepEqual((await e.sw({ on: true })).ok, { done: true, already: false }, "one the person set up themselves needs no yes")
  e.sessions.answer = { done: true, already: true }
  assert.equal((await e.sw({ on: true })).ok.already, true)
  assert.deepEqual(e.sessions.switches, [[PRIYA, "github", false], [PRIYA, "github", true], [PRIYA, "github", true]])
  assert.deepEqual([e.h.localSettings, e.h.claudeJson, e.h.mcpJson].map(read), files)
})

test("NS-23: switching on one nobody approved needs a yes, in the contract's words; nothing happens without it", LIMIT, async (t) => {
  const e = await boot(t)
  const r = await e.sw({ name: "db", on: true, keepForNewSessions: true })
  assert.equal(r.refused.cause, "needs_confirmation")
  assert.equal(r.refused.says, "Turning db on for new sessions in orchard lets it run whenever a session starts there.")
  assert.equal(r.refused.confirmation.kind, "setup_risky")
  assert.equal(r.refused.confirmation.says, `Turn on db for this session and new sessions in ${e.h.folder}.`)
  assert.equal(r.refused.confirmation.command, `enabledMcpjsonServers += "db" in .claude/settings.local.json`)
  const once = await e.sw({ name: "db", on: true })
  assert.equal(once.refused.cause, "needs_confirmation")
  assert.equal(once.refused.confirmation.says, "Turn on db for this session.")
  // A yes to this session isn't one to every session: another request, another yes.
  const swapped = await e.app.ask("session.tool_server.switch", { sessionId: PRIYA, name: "db", on: true, keepForNewSessions: true }, { confirmed: [once.refused.confirmation.id] })
  assert.equal(swapped.refused.cause, "needs_confirmation")
  assert.deepEqual(e.sessions.switches, [])
  assert.equal(read(e.h.localSettings).includes("db"), false)
})

test("kept for new sessions: with the yes it is written in the folder's settings.local.json, and undone from there", LIMIT, async (t) => {
  const e = await boot(t)
  const before = read(e.h.localSettings)
  const r = await e.sw({ name: "db", on: true, keepForNewSessions: true }, true)
  assert.ok(r.ok, JSON.stringify(r))
  assert.deepEqual(e.sessions.switches, [[PRIYA, "db", true]])
  assert.match(read(e.h.localSettings), /"enabledMcpjsonServers": \[\s*"db"\s*\]/)
  const page = (await e.app.ask("setup.read", { agent: "claude_code", folder: e.h.folder })).ok
  assert.equal(page.undo.possible, true)
  const u = await e.app.askConfirmed("setup.undo", { agent: "claude_code", folder: e.h.folder, basedOn: page.files.find((f: any) => f.level === "local").revision })
  assert.ok(u.second.ok)
  assert.equal(read(e.h.localSettings), before)
  // Off needs no yes, also when kept; the person's own is kept off for this folder.
  assert.ok((await e.sw({ name: "db", on: false, keepForNewSessions: true })).ok)
  assert.ok((await e.sw({ name: "github", on: false, keepForNewSessions: true })).ok)
  assert.match(read(e.h.localSettings), /"disabledMcpServers": \[\s*"github"\s*\]/)
})

test("on and kept: the approval is there before the session is told, so it is allowed to start; off: the session goes first", LIMIT, async (t) => {
  const e = await boot(t)
  let there = false
  e.sessions.onSwitch = () => (there = read(e.h.localSettings).includes("db"))
  await e.sw({ name: "db", on: true, keepForNewSessions: true }, true)
  assert.equal(there, true)
  // This session says no for now, and so nothing is noted for those to come.
  const before = read(e.h.localSettings)
  e.sessions.answer = { not: "Answer what it asks first.", later: true }
  const r = await e.sw({ name: "db", on: false, keepForNewSessions: true })
  assert.equal(r.refused.cause, "server_broke")
  assert.equal(r.refused.retry, "later")
  assert.equal(read(e.h.localSettings), before)
})

test("on and kept, but this session doesn't take it: said as it is", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.answer = { not: "Answer what it asks first.", later: true }
  const r = await e.sw({ name: "db", on: true, keepForNewSessions: true }, true)
  assert.equal(r.refused.cause, "server_broke")
  assert.match(r.refused.says, /^db is on for new sessions, but not in this one: Answer what it asks first\.$/)
})

test("the switch: every other refusal it can give", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.answer = { gone: true }
  const gone = await e.sw({ name: "linear" })
  assert.deepEqual([gone.refused.cause, gone.refused.says], ["gone", "This session has no MCP server called linear."])
  assert.equal((await e.sw({ sessionId: "s-nosuch" })).refused.cause, "gone")
  const move = { to: "s-next", how: "cleared", old: "finished", at: e.time.now() } as const
  e.sessions.others.set("s-was", { kind: "moved", move })
  assert.deepEqual((await e.sw({ sessionId: "s-was" })).refused.moved, move)
  e.sessions.others.set("s-out", { kind: "watched", agent: "claude_code", folder: e.h.folder })
  const n = e.sessions.switches.length
  const w = await e.sw({ sessionId: "s-out", name: "linear" })
  assert.deepEqual([w.refused.cause, w.refused.says, w.refused.howAtTerminal], ["not_controllable", "This session is only watched.", "Type /mcp disable linear in its terminal."])
  assert.equal((await e.sw({ sessionId: "s-out", name: "x; rm -rf /" })).refused.howAtTerminal, "Type /mcp in its terminal.")
  e.sessions.others.set("s-codex", { kind: "watched", agent: "codex", says: "Codex can't switch an MCP server for one session." })
  const c = await e.sw({ sessionId: "s-codex", name: "linear" })
  assert.deepEqual([c.refused.cause, c.refused.says, c.refused.howAtTerminal], ["not_controllable", "Codex can't switch an MCP server for one session.", undefined])
  assert.equal(e.sessions.switches.length, n, "nothing sent to any of them")
  e.sessions.sessions[0]!.folder = join(e.h.home, "nosuch")
  const lost = await e.sw({ name: "db", on: true, keepForNewSessions: true }, true)
  assert.equal(lost.refused.cause, "not_controllable", JSON.stringify(lost))
})

test("Codex has no level for one project: kept for new sessions is refused with its field, before anybody is asked and with the session as it was", LIMIT, async (t) => {
  const e = await boot(t)
  e.sessions.sessions = [{ id: "s-codex", agent: "codex", folder: e.h.folder }]
  for (const on of [true, false]) {
    const r = await e.sw({ sessionId: "s-codex", name: "linear", on, keepForNewSessions: true })
    assert.deepEqual([r.refused.cause, r.refused.field], ["invalid", "keepForNewSessions"], String(on))
  }
  assert.deepEqual(e.sessions.switches, [])
  assert.ok((await e.sw({ sessionId: "s-codex", name: "linear", on: false })).ok, "for this session alone it goes")
})

test("a server on that nobody here knows (a plugin's, say) isn't taken for approved", LIMIT, async (t) => {
  const e = await boot(t)
  assert.equal((await e.sw({ name: "mystery", on: true })).refused.cause, "needs_confirmation")
  assert.deepEqual(e.sessions.switches, [])
  assert.ok((await e.sw({ name: "mystery", on: false })).ok)
})

test("a session is asked and switched with the account it began with, whichever is in use", LIMIT, async (t) => {
  const e = await boot(t)
  const { folder } = e.accounts.add("claude_code", "ac-1", "Work", [])
  writeFileSync(join(folder, ".claude.json"), JSON.stringify({ mcpServers: { notes: { type: "http", url: "https://notes.quaver.example" } } }))
  e.sessions.sessions = [{ id: "s-work", agent: "claude_code", folder: e.h.folder, accountId: "ac-1" }, { id: "s-usual", agent: "claude_code", folder: e.h.folder, accountId: "ac-usual" }, { id: "s-old", agent: "claude_code", folder: e.h.folder }]
  for (const s of ["s-old", "s-usual", "s-work"]) for (const n of ["notes", "github"]) e.sessions.readings.set(`${s} ${n}`, reading())
  assert.equal((await e.details({ name: "notes" })).refused.cause, "gone", "the usual account has no such MCP server")
  assert.equal((await e.details({ name: "github" })).ok.learntIn, "s-usual")
  assert.equal((await e.details({ name: "notes", sessionId: "s-work" })).ok.learntIn, "s-work")
  e.sessions.sessions.splice(1, 1)
  assert.equal((await e.details({ name: "github" })).ok.learntIn, "s-old", "one that names no account began with the usual one")
  e.accounts.use("claude_code", "ac-1")
  assert.equal((await e.details({ name: "notes" })).ok.learntIn, "s-work")
  assert.equal((await e.details({ name: "github" })).refused.cause, "gone")
})

// ---- signing in to one

/** Written as a program would, a made-up page that comes back to this computer. */
const PAGE = sample("toolserver.signin.start.answer").ok.step
const STATE = new URL(PAGE.url).searchParams.get("state")

test("an MCP server is signed in to from a device: every device sees each step, and the page says it afterwards", LIMIT, async (t) => {
  const e = await boot(t, { before: ({ root }) => void install(root, "claude_code", { version: "2.1.340" }) })
  await e.upkeep.updates.begun()
  writeFileSync(e.h.claudeJson, JSON.stringify({ mcpServers: { calendar: { type: "http", url: "https://calendar.example/mcp" } } }))
  const other = new FakeApp(e.core)
  const start = (await e.app.ask("toolserver.signin.start", { agent: "claude_code", name: "calendar", folder: e.h.folder })).ok
  assert.deepEqual(Object.keys(start), Object.keys(sample("toolserver.signin.start.answer").ok))
  await until(() => e.hidden.opened.length === 1)
  const [terminal] = e.hidden.opened
  assert.deepEqual([terminal!.r.args, terminal!.r.folder], [["mcp", "login", "calendar", "--no-browser"], e.h.folder])
  terminal!.heard.text(`Open this page:\r\n${PAGE.url}\r\n> `)
  const step = () => other.events("toolserver_signin_changed").at(-1)?.signIn?.step
  await until(() => step()?.kind === "open_page")
  assert.deepEqual(step(), PAGE)
  const address = `${PAGE.catchPrefix}?code=c0de-1234&state=${STATE}`
  assert.equal((await e.app.ask("toolserver.signin.finish", { attemptId: start.attemptId, address })).ok.step.kind, "checking")
  assert.deepEqual(terminal!.typed, [`${address}\r`])
  terminal!.heard.ended({ exitCode: 0 })
  await until(() => step()?.kind === "done")
  const page = (await e.app.ask("setup.read", { agent: "claude_code", folder: e.h.folder })).ok
  assert.equal(page.toolServers.find((x: any) => x.name === "calendar").signedIn, true)
  assert.equal(e.logged.some((l) => /c0de|calendar/.test(l)), false, "the log knows of no code and no name")
})

test("NS-25: an address of another sign-in ends the attempt and is never typed", LIMIT, async (t) => {
  const e = await codexSignIn(t)
  const no = await e.app.ask("toolserver.signin.finish", { attemptId: e.attemptId, address: `${PAGE.catchPrefix}?code=evil&state=another` })
  assert.deepEqual([no.ok.step.kind, no.ok.step.why], ["failed", "wrong_address"])
  assert.deepEqual([e.hidden.opened[0]!.typed, e.hidden.opened[0]!.ended], [[], true])
})

test("NS-18: removing the device that began a sign-in ends it and its terminal; cancelling one that is over says so", LIMIT, async (t) => {
  const e = await codexSignIn(t)
  e.core.forgetDevice(e.app.deviceId)
  assert.equal(e.hidden.opened[0]!.ended, true)
  const app = new FakeApp(e.core, "dev-other")
  assert.deepEqual((await app.ask("toolserver.signin.cancel", { attemptId: e.attemptId })).ok, { done: true, already: true })
  assert.equal((await app.ask("toolserver.signin.finish", { attemptId: e.attemptId, address: "http://localhost:1/x?state=1" })).refused.cause, "gone")
})

async function codexSignIn(t: Parameters<typeof boot>[0]) {
  const e = await boot(t)
  const { attemptId } = (await e.app.ask("toolserver.signin.start", { agent: "codex", name: "linear" })).ok
  await until(() => e.hidden.opened.length === 1)
  e.hidden.opened[0]!.heard.text(`${PAGE.url}\r\n`)
  await until(() => e.app.events("toolserver_signin_changed").at(-1)?.signIn?.step.kind === "open_page")
  return Object.assign(e, { attemptId })
}

test("signing in: every refusal it can give, in the samples' words; nothing is started for any", LIMIT, async (t) => {
  const e = await boot(t)
  writeFileSync(e.h.mcpJson, `{"mcpServers": {"web": {"type": "http", "url": "https://web.example/mcp"}}}\n`)
  const start = async (f: object) => (await e.app.ask("toolserver.signin.start", { agent: "claude_code", folder: e.h.folder, ...f })).refused
  assert.deepEqual(await start({ name: "linear" }), sample("toolserver.signin.start.answer~gone").refused)
  assert.equal((await start({ name: "github" })).cause, "machine_cannot", "a program on this computer has nothing to sign in to")
  assert.equal((await start({ name: "web" })).cause, "machine_cannot", "nobody approved it here")
  assert.equal((await start({ name: "web", folder: join(e.h.home, "nosuch") })).cause, "folder_gone")
  assert.deepEqual(e.hidden.opened, [])
  const none = await boot(t, { hidden: undefined as never })
  assert.deepEqual((await none.app.ask("toolserver.signin.start", { agent: "codex", name: "linear" })).refused, sample("toolserver.signin.start.answer~machine-cannot").refused)
})
