/**
 * Somebody signs in to Codex anew in the usual folder while sessions run: what runs stays under the sign-in it began with, what begins is under the new
 * one, and Codex's shared server is used again once it has it too.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { WebSocket } from "ws"
import { createSetup, type HiddenHeard } from "../src/index.ts"
import { LIMIT, rig, sent, sleep, until, type Rig, type WorldOptions } from "./kit.ts"
import type { CodexOptions } from "../src/codex/codex.ts"
import { COVERS_NOTHING, FINE, Kept } from "./setup-stand-ins.ts"
import { TEXTS } from "./texts.ts"
import { HOME, many, type Many } from "./many.ts"

const NEW = "rosa@grove.example"
const PRIVATE: WorldOptions = { sharedRunning: false, daemon: false }

const rigs: { close(): Promise<void> }[] = []
after(async () => {
  for (const r of rigs) await r.close()
})

async function make(tag: string, world: WorldOptions = PRIVATE, codex: Partial<CodexOptions> = {}): Promise<Rig> {
  const r = await rig(tag, { world: { ...world, sharedRunning: false }, codex: { ...(world.daemon === false ? { share: "private" as const } : {}), ...codex } })
  rigs.push(r)
  if (world.sharedRunning !== false) await r.world.startShared()
  return r
}
async function anew(tag: string, o: Parameters<typeof many>[1] = {}): Promise<Many> {
  const m = await many(tag, o)
  rigs.push(m)
  return m
}
/** Somebody signs in anew in the usual folder, and the accounts piece asks how it stands. */
async function signIn(m: Many, who: string | null): Promise<void> {
  m.computer.usual.account = who
  await m.accounts.look()
}
type Either = Pick<Rig, "codex" | "folder" | "watcher">
const begin = (r: Either, o: Partial<Parameters<Rig["codex"]["start"]>[0]> = {}) => r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false, ...o }).then((s) => s.sessionId)
async function say(r: Either, id: string, words = "hello"): Promise<void> {
  const n = r.watcher.count(id, "turn_ended")
  assert.equal((await r.codex.send(id, words, [])).outcome, "done")
  await until(() => r.watcher.count(id, "turn_ended") === n + 1, 30_000, "turn end")
}
const under = (m: Many, id: string) => m.computer.usual.store.threads.get(id)!.ranUnder

async function elsewhere(r: Rig): Promise<(method: string, params: object) => Promise<Record<string, any>>> {
  const ws = new WebSocket("ws://localhost/rpc", { createConnection: () => net.createConnection({ path: r.world.socketPath }) })
  await new Promise((res, rej) => (ws.once("open", res), ws.once("error", rej)))
  let n = 0
  const waits = new Map<string, (v: Record<string, any>) => void>()
  ws.on("message", (d) => {
    const m = JSON.parse(String(d))
    if (m.method === undefined) waits.get(m.id)?.(m.result ?? {})
  })
  const call = (method: string, params: object) => new Promise<Record<string, any>>((res) => (waits.set(`t-${++n}`, res), ws.send(JSON.stringify({ id: `t-${n}`, method, params }))))
  await call("initialize", { clientInfo: { name: "codex-tui", version: "1" } })
  return call
}

test("where nobody keeps accounts, Codex isn't asked whose it is", LIMIT, async () => {
  const r = await rig("swnone", { world: PRIVATE })
  rigs.push(r)
  await say(r, await begin(r))
  assert.equal(sent(r.world.server, "account/read").length, 0)
})

test("something happens in a quiet thread just as it is let go: it is kept, or joined again", LIMIT, async () => {
  const r = await make("swsweep", {}, { idleLetGoMs: 150 })
  await r.codex.open()
  const call = await elsewhere(r)
  const id = (await call("thread/start", { cwd: r.folder })).thread.id as string
  await call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await until(() => r.codex.drives(id) && r.watcher.count(id, "turn_ended") <= 1)
  const s = r.world.shared!
  s.o.delayMs = 60
  await until(() => sent(s, "thread/unsubscribe").length === 1, 30_000, "being let go")
  s.o.delayMs = 0
  for (const c of s.conns) c.send({ method: "turn/started", params: { threadId: id, turn: { id: "just-1", status: "inProgress" } } })
  await sleep(100)
  assert.equal(r.codex.drives(id), true)
  assert.equal(sent(s, "thread/resume").filter((p) => p.threadId === id).length, 2)
})

test("no Codex to be had at all: said once, not tried a second time for the sign-in's sake", LIMIT, async () => {
  const r = await make("swnone", { ...PRIVATE, missing: true })
  assert.equal((await r.codex.ready()).ready, false)
  assert.deepEqual(r.problems, [{ kind: "codex_not_found" }])
})

test("the shared server is still under the sign-in from before: its sessions stay on it and others' are still seen, new work goes to one of our own", LIMIT, async () => {
  const m = await anew("swshared", { world: { daemon: true } })
  const id = await begin(m)
  await say(m, id)
  const shared = m.computer.usual.shared!
  await signIn(m, NEW)
  const other = await begin(m)
  await say(m, other)
  await say(m, id)
  assert.deepEqual([under(m, id), under(m, other)], [[HOME, HOME], [NEW]])
  assert.deepEqual([m.computer.usual.shared === shared, sent(shared, "thread/unsubscribe").length], [true, 0])
  const call = await elsewhere({ world: m.computer.usual } as Rig)
  const theirs = (await call("thread/start", { cwd: m.folder })).thread.id as string
  await call("turn/start", { threadId: theirs, input: [{ type: "text", text: "hello" }] })
  await until(() => m.codex.drives(theirs), 30_000, "another's session seen")
  // Started anew by whoever it belongs to, it is under the new one, and new work is back on it.
  await m.codex.end(other)
  await m.computer.usual.killShared()
  await m.computer.usual.startShared()
  await until(() => m.computer.usual.shared!.conns.size === 1, 30_000, "joined again")
  await say(m, await begin(m))
  assert.equal(sent(m.computer.usual.shared!, "thread/start").length, 1)
  await until(() => m.computer.usual.privates.every((p) => p.child.killed), 30_000, "our own server ended")
})

test("a session somebody has open on the shared server, not joined here, is picked up there and not opened in a second server; one we ended goes on under the new sign-in", LIMIT, async () => {
  const m = await anew("swopen", { world: { daemon: true }, codex: { joinOthers: false } })
  await m.computer.usual.startShared()
  const call = await elsewhere({ world: m.computer.usual } as Rig)
  const theirs = (await call("thread/start", { cwd: m.folder })).thread.id as string
  await call("turn/start", { threadId: theirs, input: [{ type: "text", text: "hello" }] })
  const ours = await begin(m)
  await say(m, ours)
  await signIn(m, NEW)
  await begin(m)
  assert.equal(await begin(m, { pickUp: theirs }), theirs)
  assert.equal(sent(m.computer.usual.shared!, "thread/resume").filter((p) => p.threadId === theirs).length, 1)
  await m.codex.end(ours)
  await begin(m, { pickUp: ours })
  await say(m, ours)
  assert.deepEqual(under(m, ours), [HOME, NEW])
})

test("somebody signed out in the folder: new work doesn't go on under the sign-in a running Codex still has", LIMIT, async () => {
  const m = await anew("swout")
  const id = await begin(m)
  await say(m, id)
  await signIn(m, null)
  const next = await begin(m)
  await say(m, next)
  await say(m, id)
  assert.deepEqual([under(m, id), under(m, next)], [[HOME, HOME], [null]])
})

test("an open ask, a command in the background and the settings of a session on the server from before are left as they are", LIMIT, async () => {
  const m = await anew("swleave")
  const id = await begin(m, { model: "gpt-marten", effort: "high" })
  await m.codex.send(id, "pick fruit", [])
  const ask = await m.desk.next(0)
  const old = m.computer.usual.privates[0]!
  old.s.background.set(id, ["npm run stall"])
  await signIn(m, NEW)
  await say(m, await begin(m))
  assert.equal(ask.gone, undefined)
  ask.answer({ kind: "allow" })
  await until(() => m.watcher.count(id, "turn_ended") === 1)
  assert.deepEqual([old.child.killed, old.s.answers.map((x) => x.result)], [false, [{ decision: "accept" }]])
  assert.equal(sent(old.s, "thread/unsubscribe").length, 0)
})

test("the new server can't be had: what runs goes on where it is, a new start is refused, and later it works", LIMIT, async () => {
  const m = await anew("swlater")
  const id = await begin(m)
  await signIn(m, NEW)
  m.computer.usual.o.standIn = { ...m.computer.usual.o.standIn, delayMs: 2_700 }
  await assert.rejects(begin(m), /not_ready/)
  m.computer.usual.o.standIn = { ...m.computer.usual.o.standIn, delayMs: 0 }
  await say(m, id)
  const next = await begin(m)
  await say(m, next)
  assert.deepEqual([under(m, id), under(m, next)], [[HOME], [NEW]])
})

test("an MCP server signed in to while two servers run: both connect it again", LIMIT, async () => {
  const m = await anew("swtools")
  fs.writeFileSync(path.join(m.dir, "home/.codex/config.toml"), `[mcp_servers.linear]\nurl = "https://orchard-tools.example/x"\n`)
  await begin(m)
  await signIn(m, NEW)
  await begin(m)
  let heard: HiddenHeard | undefined
  let step = ""
  const s = createSetup({
    claudePlaces: () => ({ folder: path.join(m.dir, ".claude"), state: path.join(m.dir, ".claude.json") }), texts: TEXTS, reading: COVERS_NOTHING, judge: FINE, history: new Kept(),
    codex: m.codex, runner: m.computer, home: m.dir, changed: (x) => (step = x?.step.kind ?? ""),
    hidden: { open: async (_q, h) => ((heard = h), { type: () => {}, end: () => {} }) },
  })
  const back = "http://localhost:43117/callback"
  const a = await s.signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })
  await until(() => heard !== undefined)
  heard!.text(`https://x.example/a?state=s&redirect_uri=${encodeURIComponent(back)}\n`)
  await until(() => step === "open_page")
  await s.signIn.finish({ attemptId: a.ok!.attemptId, address: `${back}?code=c&state=s` })
  heard!.ended({ exitCode: 0 })
  const alive = () => m.computer.usual.privates.filter((p) => !p.child.killed)
  await until(() => alive().length === 2 && alive().every((p) => sent(p.s, "config/mcpServer/reload").length === 1), 30_000, "both told")
  s.signIn.close()
})
