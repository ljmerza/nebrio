/** Accounts in the whole server: the isolated sessions' own sign-in, uninstall, a phone's sign-in, sessions of an added account (T-3.5; SAFETY TS-94, TS-95). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import WebSocket from "ws"
import { runCli } from "../src/cli.ts"
import { added, terminalWith, withAccounts } from "./kit/accounts.ts"
import { fakeIo, inAgent } from "./kit/cli-io.ts"
import { madeUpComputer } from "./kit/computer.ts"
import type { Paired } from "./kit/device.ts"
import { askYes, pairThroughOwner, stateOf, until } from "./kit/flow.ts"
import { WORK, type World } from "./kit/scratch.ts"
import { withSealed, type SealedWorld } from "./kit/sealed.ts"
import { BOX } from "./kit/docker.ts"

const nb = async (x: SealedWorld, args: string[], more: Parameters<typeof fakeIo>[1] = {}) => {
  const io = fakeIo(x.w, more)
  const code = await runCli(args, io.io)
  return { code, out: io.out(), err: io.err() }
}
const boxKind = (x: SealedWorld): string => x.s.accounts.agentAccounts.box("claude_code").kind

// ---- the isolated sessions' own sign-in ----------------------------------------------------------------------------------------------

test("T-3.5: `accounts sign-in --isolated` runs the agent's own sign-in in the closed box, here; signed in already it is asked about first; an agent can't: 77", () =>
  withSealed({}, async (x) => {
    const ran: any[] = []
    const asked: string[] = []
    const refused = await nb(x, ["accounts", "sign-in", "--isolated"], { ...terminalWith("p@orchard.example", ran), ...inAgent })
    assert.deepEqual([refused.code, ran.length], [77, 0], refused.err)
    const no = await nb(x, ["accounts", "sign-in", "--isolated"], { ...terminalWith("p@orchard.example", ran), ask: async (q) => (asked.push(q), false) })
    assert.deepEqual([no.code, asked.length, ran.length], [64, 1, 0], no.err)
    const r = await nb(x, ["accounts", "sign-in", "--isolated"], terminalWith("p@orchard.example", ran))
    assert.equal(r.code, 0, r.err)
    assert.equal(ran.length, 1)
    assert.equal(ran[0].run.program, x.d.program, "Docker's program, with the box")
    assert.ok(ran[0].run.args.some((a: string) => a.includes(BOX)))
    assert.match(ran[0].shown, /paste the code here/, "the page is shown in this terminal")
    assert.match(r.out, /^nebrio: Claude Code is signed in for isolated sessions\.$/m)
    assert.match((await nb(x, ["accounts"])).out, /Isolated sessions sign in by themselves: signed in/)
    assert.equal(boxKind(x), "signed_in")
  }))

test("TS-148: two servers on one Docker: a sign-in for the one's isolated sessions is none for the other's, and its uninstall leaves the other's volume", () =>
  withSealed({}, async (x) => {
    const others = "nebrio-box-signin-claude-srv-another"
    x.d.signedIn(others, "srv-another")
    // The one every world begins with goes, and the server asks once more, whatever it saw of it while it started.
    x.d.noBox()
    await x.s.accounts.agentAccounts.look("claude_code", true)
    assert.equal((await nb(x, ["accounts", "--json"])).code, 0)
    assert.equal(boxKind(x), "not_made")
    assert.equal((await nb(x, ["accounts", "sign-in", "--isolated"], terminalWith("p@orchard.example"))).code, 0)
    assert.equal(boxKind(x), "signed_in")
    const was = x.d.volumes()[others]
    assert.equal((await nb(x, ["uninstall", "--forget-everything"], { host: madeUpComputer(x.w).host })).code, 0)
    assert.deepEqual([x.d.volumes()[BOX], x.d.volumes()[others]], [undefined, was])
    assert.ok(!x.d.calls.some((c) => (c[1] === "rm" || c[0] === "run") && c.some((a: string) => a.includes(others))), "nothing of it was even asked for")
  }))

/** As on a computer where nothing is set outside, so that accounts can be added. */
const USUAL = { before: (w: World): void => void (delete w.env.CLAUDE_CONFIG_DIR, delete w.env.CODEX_HOME) }

// ---- uninstall -----------------------------------------------------------------------------------------------------------------------

/** A computer with an added account, a signed-in box, and something an isolated session with less reach said. */
async function full(x: SealedWorld): Promise<{ account: string; said: string }> {
  const add = await nb(x, ["accounts", "add", "Work", "--share", "none"], terminalWith("w@choir.example"))
  assert.equal(add.code, 0, add.err)
  const id = fs.readdirSync(path.join(x.w.state, "agent-folders", "claude_code"))[0]!
  const account = path.join(x.w.state, "agent-folders", "claude_code", id)
  assert.equal((await nb(x, ["accounts", "sign-in", "--isolated"], terminalWith("p@orchard.example"))).code, 0)
  const said = path.join(x.w.state, "less-reach", "11111111-2222-4333-8444-555555555555", "agent", "projects", "a.jsonl")
  fs.mkdirSync(path.dirname(said), { recursive: true })
  fs.writeFileSync(said, "{}\n")
  return { account, said }
}

test("uninstall from an agent's session leaves the isolated sessions' own sign-in, and says how to end it", () =>
  withSealed(USUAL, async (x) => {
    await full(x)
    const r = await nb(x, ["uninstall"], { host: madeUpComputer(x.w).host, ...inAgent })
    assert.ok((r.out + r.err).includes(`docker volume rm ${BOX} `), r.out + r.err)
    assert.deepEqual([x.d.volumes()[BOX]?.signedIn, boxKind(x)], [true, "signed_in"])
  }))

test("uninstall --forget-everything in the owner's shell asks nothing: the isolated sessions are signed out by the agent itself and their volume is gone; the accounts' folders and what they said stay, and are named", () =>
  withSealed(USUAL, async (x) => {
    const { account, said } = await full(x)
    const r = await nb(x, ["uninstall", "--forget-everything"], { host: madeUpComputer(x.w).host, ask: async (q) => assert.fail(`asked: ${q}`) })
    assert.equal(r.code, 0, r.err + r.out)
    assert.deepEqual(x.d.volumes()[BOX], undefined)
    const out = x.d.calls.findIndex((c) => c.includes("logout"))
    assert.ok(out > 0 && out < x.d.calls.findIndex((c) => c[0] === "volume" && c[1] === "rm"), "signed out, then deleted")
    assert.ok(fs.existsSync(account) && fs.existsSync(said))
    assert.ok(r.out.includes(account) && r.out.includes(x.w.state))
    for (const f of ["devices.json", "settings.json"]) assert.ok(!fs.existsSync(path.join(x.w.state, f)), f)
  }))

// ---- a phone's sign-in ---------------------------------------------------------------------------------------------------------------

function channel(d: Paired, attemptId: string): Promise<{ ws: WebSocket; text: () => string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${d.port}/v1/terminal?signin=${encodeURIComponent(attemptId)}`, { rejectUnauthorized: false, key: d.keyPem, cert: d.certificateText })
    let seen = ""
    ws.on("message", (m) => void (seen += String(m)))
    ws.once("open", () => resolve({ ws, text: () => seen }))
    ws.once("error", reject)
    ws.once("unexpected-response", (_q, res) => reject(new Error(`refused ${res.statusCode}`)))
  })
}

test("a phone signs in through the attempt's own terminal: the page is on its screen and the account is signed in; every device can look on, and over, there is nothing to open", () =>
  withAccounts(async (x) => {
    const id = path.basename(await added(x, "Work"))
    const a = await askYes(x.live, "accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: id } })
    assert.ok(a.ok, JSON.stringify(a))
    const { attemptId } = a.ok
    const second = (await pairThroughOwner(x.s, "Second Phone")).phone
    const c = await until(() => channel(x.phone, attemptId).catch(() => null), "its terminal")
    await until(() => /paste/.test(c.text()), `the page on the phone: ${c.text().slice(0, 300)}`)
    const other = await channel(second, attemptId)
    await until(() => /paste/.test(other.text()), "the page on the second phone")
    await assert.rejects(channel(x.phone, "no-such-sign-in"), /refused 404/)
    c.ws.send(JSON.stringify({ type: "terminal.input", data: "phone@choir.example\r" }))
    await until(() => JSON.stringify(x.s.accounts.agentAccounts.list()).includes("p…e@choir.example"), "it to be signed in")
    for (const w of [c.ws, other.ws]) w.close()
    await until(() => !x.s.accounts.agentAccounts.signings.running("claude_code"), "its end")
    await assert.rejects(channel(x.phone, attemptId), /refused 404/)
  }))

// ---- TS-94, TS-95 --------------------------------------------------------------------------------------------------------------------

async function session(x: { live: any; s: any; w: { home: string } }, project = "orchard"): Promise<string> {
  const folder = path.join(x.w.home, "projects", project)
  fs.mkdirSync(folder, { recursive: true })
  const a = await askYes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
  assert.ok(a.ok, JSON.stringify(a))
  await until(() => stateOf(x.s, a.ok.sessionId) === "at_rest", "the session at rest")
  return a.ok.sessionId
}

test("TS-94 (changing_question): a session at its account's limit can't be started again with another account: `forbidden`; and not when the limit comes between the question and the yes", () =>
  withAccounts(async (x) => {
    const accountId = path.basename(await added(x, "Work"))
    const id = await session(x)
    const wall = { wall: { kind: "account", trouble: { kind: "pay", errand: "balance" } }, since: Date.now(), whatNext: { kind: "wont", why: "no_end_known", canArrange: false } }
    const q = await x.live.ask("session.restart", { sessionId: id, accountId })
    assert.equal(q.refused?.cause, "needs_confirmation", JSON.stringify(q))
    x.s.watcher.part(id, "stop", wall as never)
    const late = await x.live.ask("session.restart", { sessionId: id, accountId, confirmed: [q.refused.confirmation.id] })
    assert.deepEqual([late.refused?.cause, late.refused?.field], ["forbidden", "accountId"], JSON.stringify(late))
    const again = await x.live.ask("session.restart", { sessionId: id, accountId })
    assert.deepEqual([again.refused?.cause, again.refused?.field], ["forbidden", "accountId"])
  }))

test("a session stopped by its account's limit goes on at the person's word: the conversation says that it did, and never that they wrote it", () =>
  withAccounts(async (x) => {
    const id = await session(x)
    assert.ok((await x.live.ask("message.send", { sessionId: id, messageId: "m-wall", text: "WALLED please", attachments: [] })).ok)
    await until(() => x.s.watcher.get(id)?.summary.stop, "the session to be stopped")
    // Until the limit is over it is refused.
    await until(async () => (await x.live.ask("session.go_on", { sessionId: id, action: "now" })).ok, "it to go on")
    const entries = await until(async () => {
      const chat = await x.live.ask("chat.page", { conversation: { sessionId: id }, before: 1_000_000_000, limit: 50 })
      return chat.ok?.entries.some((e: any) => e.what === "started_again") ? chat.ok.entries : undefined
    }, "the conversation to say it")
    assert.deepEqual(entries.filter((e: any) => e.kind === "person").map((e: any) => e.text), ["WALLED please"])
  }))

/** The stand-in's launcher, that writes down each word and the names of the variables it was given. */
const logging = (w: World): { programs: { claude: { command: string }; codex: null } } => {
  const p = path.join(w.dir, "bin", "fake-cc")
  const log = path.join(w.dir, "ran.log")
  const cli = path.join(WORK, "test", "kit", "claude-code", "cli.ts")
  fs.writeFileSync(p, `#!/bin/sh\nfor a in "$@"; do printf 'word %s\\n' "$a" >> "${log}"; done\nenv | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/name \\1/p' >> "${log}"\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 })
  return { programs: { claude: { command: p }, codex: null } }
}

/** What Claude Code's own pages document of what this program gives it (FACTS, facts/). */
const WORDS = /^(--(session-id|settings|resume|fork-session|permission-mode|model|effort|add-dir|name|disallowedTools|allowedTools|append-system-prompt|append-system-prompt-file|version|json|mcp-config|strict-mcp-config|worktree|tools|agents|debug|debug-file)|-v|-n|auth|status|login|logout|agents|stop|mcp|plugin|list)$/

test("TS-95 (owner_program): through a start, an account's sign-in and a restart the agent's program is the very file it was, run by its own path, with documented words and no sign-in in its variables", () =>
  withAccounts(async (x) => {
    const program = path.join(x.w.dir, "bin", "fake-cc")
    const sum = (): string => createHash("sha256").update(fs.readFileSync(program)).digest("hex")
    const before = sum()
    await added(x, "Work")
    const id = await session(x)
    assert.ok((await askYes(x.live, "session.restart", { sessionId: id }, 60_000)).ok)
    const ran = fs.readFileSync(path.join(x.w.dir, "ran.log"), "utf8").split("\n").filter(Boolean)
    const words = ran.filter((l) => l.startsWith("word ")).map((l) => l.slice(5)).filter((l) => l.startsWith("-"))
    assert.ok(words.includes("--settings"), words.join(" "))
    assert.deepEqual(words.map((a) => a.split("=")[0]!).filter((a) => !WORDS.test(a)), [])
    const names = new Set(ran.filter((l) => l.startsWith("name ")).map((l) => l.slice(5)))
    for (const n of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "LD_PRELOAD", "NODE_OPTIONS"])
      // What stands where this test runs is the person's own and is handed on (LISTS §14); the server adds none of them.
      if (process.env[n] === undefined) assert.ok(!names.has(n), n)
    assert.equal(sum(), before)
    assert.deepEqual(fs.readdirSync(path.dirname(program)), ["fake-cc"], "nothing beside it")
  }, { more: logging }))

test("what the person never allows holds in an added account too: it is in the settings a session there starts with, read as it starts", () =>
  withAccounts(async (x) => {
    const accountId = path.basename(await added(x, "Work"))
    fs.mkdirSync(path.join(x.w.home, ".claude"), { recursive: true })
    fs.writeFileSync(path.join(x.w.home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Bash(git push:*)"], allow: ["Bash(ls:*)"] } }))
    const id = await session(x)
    const a = await askYes(x.live, "session.restart", { sessionId: id, accountId }, 60_000)
    assert.ok(a.ok, JSON.stringify(a))
    const ran = fs.readFileSync(path.join(x.w.dir, "ran.log"), "utf8").split("\n")
    // The last start's: a look-up of the server's own beside it has its settings in the line itself.
    const file = ran.filter((l, i) => ran[i - 1] === "word --settings" && l.startsWith("word /")).at(-1)!.slice(5)
    const settings = JSON.parse(fs.readFileSync(file, "utf8"))
    assert.deepEqual(settings.permissions, { deny: ["Bash(git push:*)"] }, "only what refuses")
    assert.ok(settings.hooks)
  }, { more: logging }))
