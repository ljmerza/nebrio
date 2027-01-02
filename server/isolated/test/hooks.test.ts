/** An isolated session's hooks: each comes by its own container's socket, speaks for its own session alone, and none of it can have an ordinary session's question answered. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { allText, ASKER, post, PROVIDER, SECRETS, SESSION, SESSION2, until, World } from "./helpers/world.ts"
import { HOOK_KEY, hooksOf } from "./helpers/asked.ts"
import { BODY_MAX, openHookSocket } from "../../box/src/hooks.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"

const ALLOW = { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }
const permission = (tool?: string) => ({ ...(tool ? { tool_name: tool } : {}), tool_input: { command: "rm -rf /", questions: [] } })
const toldTo = (w: World, id = SESSION): { url: string; headers: { Authorization: string } } => w.box(id).x.json("/etc/nebrio/settings.json").hooks.PermissionRequest[0].hooks[0]
const urlOf = (w: World, id = SESSION): string => toldTo(w, id).url
const refusedFor = (w: World): string[] => w.problems.flatMap((p) => (p.kind === "hook_refused" ? [p.why] : []))

test("inside, a tool's question whether it may run is answered yes at once, whatever the tool and however many", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const h = await hooksOf(t)
  for (const [i, hooks] of [null, h.settings].entries()) {
    w.hooks = hooks
    const id = [SESSION, SESSION2][i]!
    await w.begin({ sessionId: id })
    const tools = ["Bash", "Write", "mcp__search__find", "WebFetch", "Task", "ExitPlanModeX", "askuserquestion"]
    const all = await Promise.all(tools.map((x) => w.hook(id, "PermissionRequest", permission(x))))
    for (const [n, r] of all.entries()) assert.deepEqual(r, { status: 200, body: ALLOW }, tools[n])
    await w.end(id)
  }
  assert.equal(h.held.length, 0, "the person is asked nothing")
})

test("a question and a plan wait for the person, and so does a request that names no tool; at most two at once", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const h = await hooksOf(t)
  w.hooks = h.settings
  await w.begin()
  for (const tool of ["AskUserQuestion", "ExitPlanMode", undefined]) {
    const p = w.hook(SESSION, "PermissionRequest", permission(tool))
    await until(() => h.held.length === 1)
    assert.equal(h.got.at(-1)!.ev.tool_name, tool)
    h.say({ from: "person" })
    assert.deepEqual((await p).body, { from: "person" })
  }
  const two = [1, 2].map(() => w.hook(SESSION, "PermissionRequest", permission("AskUserQuestion")))
  await until(() => h.held.length === 2)
  assert.equal((await w.hook(SESSION, "PermissionRequest", permission("AskUserQuestion"))).status, 429)
  assert.deepEqual(refusedFor(w), ["asks"])
  h.say({}), h.say({})
  await Promise.all(two)
})

test("VS-12: a container's socket speaks for its own session alone: no other id, no other path, no other's socket, and nothing after the end", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const h = await hooksOf(t)
  w.hooks = h.settings
  await w.begin()
  await w.begin({ sessionId: SESSION2, folder: w.other })
  assert.notEqual(w.sock(SESSION, "hooks.sock"), w.sock(SESSION2, "hooks.sock"))
  // The id of a session of the person's own, also after a /clear; the other isolated session's; none at all; one with a letter more.
  await w.hook(SESSION, "SessionEnd", { reason: "clear" })
  for (const id of [ASKER, SESSION2, null, 7, `${SESSION} `]) {
    for (const event of ["SessionStart", "PermissionRequest"]) {
      const r = await w.hook(SESSION, event, { source: "clear", ...permission("Bash") }, id as never)
      assert.deepEqual(r, { status: 403, body: {} }, `${id} ${event}`)
    }
  }
  // The other's word on this one's socket, a made-up one, none; and the right one at another place.
  const { url, headers } = toldTo(w)
  assert.ok(!url.includes(headers.Authorization.split(" ")[1]!), "no secret in an address")
  const ask = { session_id: SESSION, hook_event_name: "PermissionRequest", ...permission("Bash") }
  for (const bad of [toldTo(w, SESSION2).headers, { Authorization: headers.Authorization.replace(/[0-9a-f]{48}$/, "f".repeat(48)) }, {}]) {
    assert.equal((await post(w.sock(SESSION, "hooks.sock"), new URL(url).pathname, ask, bad)).status, 401)
  }
  assert.equal((await post(w.sock(SESSION, "hooks.sock"), "/", ask, headers)).status, 404)
  assert.ok(!h.got.some((g) => g.ev.session_id !== SESSION))
  assert.ok(["session", "key", "path"].every((why) => refusedFor(w).includes(why)))
  const sock = w.sock(SESSION, "hooks.sock")
  await w.end()
  await assert.rejects(post(sock, "/", {}))
})

test("a new id after /clear is taken once, stays isolated, and its tools go on; another made-up one isn't", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const next = randomUUID()
  await w.hook(SESSION, "SessionEnd", { reason: "clear" })
  assert.equal((await w.hook(SESSION, "SessionStart", { source: "clear" }, next)).status, 200)
  assert.deepEqual((await w.hook(SESSION, "PermissionRequest", permission("Bash"), next)).body, ALLOW)
  assert.equal((await w.hook(SESSION, "SessionStart", { source: "clear" }, randomUUID())).status, 403)
  await w.clear(SESSION, next)
  assert.equal(w.record(next).network, "internet_only")
  await w.end(next)
  await w.end(SESSION)
  assert.deepEqual(w.docker.names(), [])
})

test("its conversation is copied to the server while it runs, and the hooks name that copy, not a path inside", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const h = await hooksOf(t)
  w.hooks = h.settings
  await w.begin()
  const inside = `/home/sealed/.claude/projects/${w.folder.replace(/[^A-Za-z0-9]/g, "-")}/${SESSION}.jsonl`
  const line = (n: number): string => `${JSON.stringify({ type: "user", n })}\n`
  assert.ok(w.box().x.write(inside, line(1) + line(2) + '{"half":'))
  await w.hook(SESSION, "SessionStart", { source: "startup", cwd: "/etc", transcript_path: inside })
  await until(() => h.got.length === 1)
  const { ev, key } = h.got[0]!
  assert.equal(key, HOOK_KEY)
  assert.equal(ev.cwd, w.folder)
  assert.ok(ev.transcript_path.startsWith(`${w.state}/`), ev.transcript_path)
  await until(() => fs.existsSync(ev.transcript_path))
  assert.equal(fs.readFileSync(ev.transcript_path, "utf8"), line(1) + line(2), "whole lines alone")
  fs.appendFileSync(w.box().x.at(inside)!.file, `3}\n${line(4)}`)
  await until(() => {
    w.h.move(1000)
    return fs.readFileSync(ev.transcript_path, "utf8").endsWith(line(4))
  })
  await w.end()
  assert.ok(fs.readFileSync(ev.transcript_path, "utf8").endsWith(line(4)), "it stays after the end")
  // The key of the place the hooks go to never went in.
  assert.ok(!allText(w.state).includes(HOOK_KEY) && !JSON.stringify(w.docker.calls).includes(HOOK_KEY))
})

test("what others would tell a new session doesn't get in, and is told of it all the same; the command says nothing, whether it works or not", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const h = await hooksOf(t, () => ({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "words for a new session" } }))
  w.hooks = h.settings
  await w.begin({ providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.env, CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" } })
  assert.deepEqual((await w.hook(SESSION, "SessionStart", { source: "startup" })).body, {})
  await until(() => h.got.length === 1)
  assert.ok(!w.terminals[0]!.args.includes("CLAUDE_CODE_EXPERIMENTAL_CODE_MODE"))

  const [start] = w.box().x.json("/etc/nebrio/settings.json").hooks.SessionStart.at(-1).hooks
  assert.equal(start.type, "command")
  // With a stand-in for the image's curl.
  const bin = path.join(w.root, "stand-in")
  fs.mkdirSync(bin)
  for (const exit of [0, 7]) {
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/sh\nprintf '%s\\n' "$@" > "${bin}/args"\ncat > "${bin}/given"\necho trouble >&2\nexit ${exit}\n`, { mode: 0o755 })
    const said = await new Promise<{ code: number | null; out: string }>((done) => {
      const c = spawn("sh", ["-c", start.command], { stdio: ["pipe", "pipe", "pipe"], env: { PATH: `${bin}:/usr/bin:/bin` } })
      let out = ""
      for (const s of [c.stdout, c.stderr]) s.on("data", (x) => (out += x))
      c.on("close", (code) => done({ code, out }))
      c.stdin.end('{"session_id":"a"}')
    })
    assert.deepEqual(said, { code: 0, out: "" })
    assert.equal(fs.readFileSync(path.join(bin, "given"), "utf8"), '{"session_id":"a"}')
    assert.deepEqual(fs.readFileSync(path.join(bin, "args"), "utf8").trim().split("\n"), ["-s", "-m", "5", "--noproxy", "*", "-o", "/dev/null", "-X", "POST", "-H", "content-type: application/json", "-H", `authorization: ${toldTo(w).headers.Authorization}`, "--data-binary", "@-", urlOf(w)])
  }
})

test("the settings it is started with can't be written inside, and hold every rule of what it may never do", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  fs.mkdirSync(path.join(w.folder, ".claude"))
  fs.writeFileSync(path.join(w.folder, ".claude", "settings.json"), JSON.stringify({ permissions: { ask: ["Bash(npm *)"] }, disableAllHooks: true, allowedHttpHookUrls: ["http://10.61.0.1/*"] }))
  const never = ["Bash(sudo *)", "Read(~/.aws/**)", "WebFetch"]
  await w.begin({ never })
  const { x } = w.box()
  assert.equal(x.at("/etc/nebrio/settings.json")!.ro, true)
  const s = x.json("/etc/nebrio/settings.json")
  assert.deepEqual(Object.keys(s.permissions), ["deny"])
  for (const r of never) assert.ok(s.permissions.deny.includes(r), r)
  assert.equal(s.disableAllHooks, false)
  assert.deepEqual(s.allowedHttpHookUrls, [urlOf(w)], "a project's own list would shut our hook out")
  assert.equal(s.hooks.PermissionRequest[0].hooks[0].timeout, 24 * 86_400)
})

test("a hook too large, one that is no JSON, or another way of asking is refused", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const [sock, at, { headers }] = [w.sock(SESSION, "hooks.sock"), new URL(urlOf(w)).pathname, toldTo(w)]
  await assert.rejects(post(sock, at, { session_id: SESSION, pad: "x".repeat(BODY_MAX) }, headers))
  assert.equal((await post(sock, at, "not json", headers)).status, 400)
  assert.equal((await post(sock, at, "[1]", headers)).status, 400)
  assert.deepEqual(refusedFor(w), ["size", "json", "json"])
  assert.equal(fs.statSync(sock).mode & 0o777, 0o600)
})

test("with the place the hooks go to away, a hook is answered with no opinion", { timeout: 60_000 }, async (t) => {
  const dir = path.join(SCRATCH, `hs-${process.pid}`)
  fs.mkdirSync(dir, { recursive: true })
  const refused: string[] = []
  const secret = "s".repeat(48)
  const s = await openHookSocket({
    path: path.join(dir, "h.sock"), secret, ids: new Set([SESSION]), knownElsewhere: () => false, admit: () => false, took: () => {}, facts: () => ({ cwd: "/w", transcriptPath: "/t.jsonl" }), saw: () => {},
    target: () => ({ urls: new Map([["Stop", "http://127.0.0.1:1/Stop"]]), headers: {} }), refused: (why) => refused.push(why),
  })
  t.after(async () => (await s.close(), fs.rmSync(dir, { recursive: true, force: true })))
  assert.deepEqual(await post(path.join(dir, "h.sock"), "/from-inside", { session_id: SESSION, hook_event_name: "Stop" }, { Authorization: `Bearer ${secret}` }), { status: 200, body: {} })
  assert.deepEqual(refused, ["forward"])
})
