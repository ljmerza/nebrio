/**
 * Finding Codex, its version, and its server: the shared one (asked for, started, joined over a socket whose path has a
 * space) or a private one on stdin/stdout; an old Codex never driven, a newer one tolerated; never anything named claude.
 * The real-process tests run the made-up `codex` (test/stand-in/fake-codex.ts) through node, never a real one.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { WayToCodex, NotReady, WORDS, type WhatWentWrong } from "../src/codex/link.ts"
import { CodexServer } from "../src/codex/codex.ts"
import { allowedProgram, codexCandidates, onlyJsonObject, NotAllowed, realRunner, type CodexProgram, type Ran, type Runner } from "../src/codex/run.ts"
import { compareVersions, parseCliVersion, parseVersion, standing } from "../src/codex/version.ts"
import { LIMIT, CODEX_STAND_IN, PROGRAM, removeDir, sleep, StandInDesk, StandInWatcher, tempDir, until, World } from "./kit.ts"
import { TEXTS } from "./texts.ts"

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const c of cleanups.reverse()) await c()
})

function world(tag: string, o: ConstructorParameters<typeof World>[1]) {
  const dir = tempDir(tag)
  const w = new World(dir, o)
  cleanups.push(async () => {
    await w.close()
    removeDir(dir)
  })
  return w.init()
}

function link(w: World, o: Partial<ConstructorParameters<typeof WayToCodex>[0]> = {}) {
  const problems: WhatWentWrong[] = []
  const l = new WayToCodex({ program: PROGRAM, runner: w, pollMs: 10, daemonStartWaitMs: 1_000, retryMs: { first: 20, max: 50 }, report: (p) => problems.push(p), ...o })
  cleanups.push(() => l.close())
  return { l, problems }
}

test("versions: Codex's words read, compared, and placed", () => {
  assert.equal(parseCliVersion("codex-cli 0.169.0\n")?.text, "0.169.0")
  assert.equal(parseCliVersion("WARNING: something\ncodex-cli 0.171.6-beta.3\n")?.text, "0.171.6-beta.3")
  assert.equal(parseCliVersion("Error: no"), undefined)
  assert.equal(parseVersion("codex_cli_rs/0.169.0 (Linux)")?.text, "0.169.0")
  assert.equal(compareVersions("0.169.0", "0.164.0") > 0, true)
  assert.equal(compareVersions("0.171.0-alpha.1", "0.171.0") < 0, true)
  assert.equal(standing(parseVersion("0.163.0")!), "too_old", "seen in single tries only")
  assert.equal(standing(parseVersion("0.164.0")!), "known", "the lowest with a source one can read")
  assert.equal(standing(parseVersion("0.169.0")!), "known")
  assert.equal(standing(parseVersion("0.181.0")!), "newer")
})

test("what daemon version printed (0.180.0): one line of JSON; anything else is no answer", () => {
  const printed = '{"status":"notRunning","managedCodexPath":"/srv/orchard/.codex/packages/app-server-daemon/current/bin/codex","managedCodexVersion":null,"socketPath":"/srv/orchard/.codex/app-server-control/app-server-control.sock","cliVersion":"0.180.0"}\n'
  const read = onlyJsonObject(printed)!
  assert.equal(read.status, "notRunning")
  assert.equal(read.socketPath, "/srv/orchard/.codex/app-server-control/app-server-control.sock")
  for (const other of ["", "not running\n", "[]", "null", '"running"', printed.slice(0, 80), printed + printed]) assert.equal(onlyJsonObject(other), undefined, other)
})

test("a running server whose path isn't a whole one from / isn't joined", LIMIT, async () => {
  const w = await world("shortpath", { sharedRunning: true, saysPath: "~/.codex/s.sock" })
  const { l } = link(w)
  assert.equal((await l.ensure()).mode, "private")
})

test("the shared server running: joined over its socket (a path with a space), after reading the version first", LIMIT, async () => {
  const w = await world("shared", { sharedRunning: true })
  const { l } = link(w)
  const c = await l.ensure()
  assert.equal(c.mode, "shared")
  assert.match(c.socketPath!, / /)
  assert.equal(c.serverVersion?.text, "0.169.0")
  assert.deepEqual(w.runs[0], ["--version"])
  assert.deepEqual(w.runs[1], ["app-server", "daemon", "version"])
  // The handshake as Codex wants it.
  await until(() => w.shared!.allConns[0]!.received.length >= 2)
  const init = w.shared!.allConns[0]!.received
  assert.equal(init[0]!.method, "initialize")
  assert.deepEqual((init[0]!.params as Record<string, unknown>).capabilities, { experimentalApi: true })
  assert.equal(init[1]!.method, "initialized")
  assert.equal("id" in init[1]!, false)
})

test("the shared server not running: started (daemon start), then asked again until it runs", LIMIT, async () => {
  const w = await world("start", {})
  const { l } = link(w)
  const c = await l.ensure()
  assert.equal(c.mode, "shared")
  assert.ok(w.runs.some((r) => r.join(" ") === "app-server daemon start"))
})

test("a Codex without the shared server: a private server on stdin/stdout", LIMIT, async () => {
  const w = await world("nodaem", { daemon: false })
  const { l, problems } = link(w)
  const c = await l.ensure()
  assert.equal(c.mode, "private")
  assert.equal(c.socketPath, undefined)
  assert.ok(problems.some((p) => p.kind === "codex_shared_unavailable"))
})

test("share private: never asks for the shared server", LIMIT, async () => {
  const w = await world("priv", { sharedRunning: true })
  const { l } = link(w, { share: "private" })
  const c = await l.ensure()
  assert.equal(c.mode, "private")
  assert.ok(!w.runs.some((r) => r.includes("daemon")))
})

test("an old shared server (started before Codex was updated) isn't driven: a private one instead", LIMIT, async () => {
  const w = await world("oldsrv", { sharedRunning: true, serverVersion: "0.163.0" })
  const { l, problems } = link(w)
  const c = await l.ensure()
  assert.equal(c.mode, "private")
  assert.ok(problems.some((p) => p.kind === "codex_shared_unavailable" && p.why === "server_too_old"))
})

test("an old Codex: not ready, in plain words; nothing but --version is ever run (it would take a subcommand for a prompt)", LIMIT, async () => {
  const w = await world("old", { cliVersion: "0.163.0", sharedRunning: true })
  const { l, problems } = link(w)
  await assert.rejects(() => l.ensure(), (e: unknown) => e instanceof NotReady && e.says === WORDS.olderThanNeeded("0.163.0"))
  assert.deepEqual(w.runs, [["--version"]])
  assert.deepEqual(problems, [{ kind: "codex_too_old" }])
})

test("a newer Codex than any known: driven all the same", LIMIT, async () => {
  const w = await world("newer", { cliVersion: "0.190.0", sharedRunning: true })
  const { l } = link(w)
  const c = await l.ensure()
  assert.equal(c.cliVersion.text, "0.190.0")
})

test("a version that can't be read, and a Codex that isn't there: not ready, in plain words", LIMIT, async () => {
  const w = await world("unread", { versionOut: "a teapot, short and stout\n" })
  const { l } = link(w)
  await assert.rejects(() => l.ensure(), (e: unknown) => e instanceof NotReady && e.says === WORDS.versionUnreadable)
  const w2 = await world("missing", { missing: true })
  const { l: l2 } = link(w2)
  await assert.rejects(() => l2.ensure(), (e: unknown) => e instanceof NotReady && e.says === WORDS.notInstalled)
  const { l: l3 } = link(w2, { program: undefined, candidates: () => [] })
  await assert.rejects(() => l3.ensure(), (e: unknown) => e instanceof NotReady && e.says === WORDS.notInstalled)
})

test("among several installed, the newest is used", LIMIT, async () => {
  const versions: Record<string, string> = { "/a/codex": "0.164.0", "/b/codex": "0.169.0", "/c/codex": "0.148.0" }
  const used: string[] = []
  const runner: Runner = {
    async run(p: CodexProgram, args: string[]): Promise<Ran> {
      used.push(`${p.command} ${args.join(" ")}`)
      return { end: "done", said: `codex-cli ${versions[p.command]}\n` }
    },
    spawn() {
      throw new Error("not here")
    },
  }
  const l = new WayToCodex({ candidates: () => Object.keys(versions), runner })
  const p = await l.program()
  assert.equal(p.p.command, "/b/codex")
  assert.ok(used.every((u) => u.endsWith("--version")))
})

test("SPEC safety: nothing named claude is ever run, as the program or its first word, and none is offered as a candidate", LIMIT, async () => {
  assert.throws(() => allowedProgram({ command: "/opt/claude" }), NotAllowed)
  assert.throws(() => allowedProgram({ command: "/usr/bin/node", args: ["/x/claude.js"] }), NotAllowed)
  assert.throws(() => allowedProgram({ command: "/x/Claude" }), NotAllowed)
  assert.doesNotThrow(() => allowedProgram({ command: "/usr/local/bin/codex" }))
  // The real runner refuses before starting anything (the path doesn't exist either, to be sure).
  const cl = tempDir("cl")
  cleanups.push(() => removeDir(cl))
  await assert.rejects(() => realRunner.run({ command: path.join(cl, "claude") }, ["--version"]), NotAllowed)
  assert.throws(() => realRunner.spawn({ command: "/no/such/claude" }, ["app-server"]), NotAllowed)
  // A CodexServer given such a program says Codex isn't ready, and runs nothing.
  const codex = new CodexServer({ texts: TEXTS, program: { command: "/no/such/claude" }, desk: new StandInDesk() })
  const r = await codex.ready()
  assert.equal(r.ready, false)
  codex.close()
  // Candidates: only files named exactly codex, never one that is a claude underneath.
  const dir = tempDir("cand")
  cleanups.push(() => removeDir(dir))
  const a = path.join(dir, "a")
  const b = path.join(dir, "b")
  fs.mkdirSync(a)
  fs.mkdirSync(b)
  fs.writeFileSync(path.join(a, "codex"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  fs.writeFileSync(path.join(b, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 })
  fs.symlinkSync(path.join(b, "claude"), path.join(b, "codex"))
  const found = codexCandidates({ home: dir, pathVar: `${a}:${b}` })
  assert.ok(found.includes(path.join(a, "codex")))
  assert.ok(!found.includes(path.join(b, "codex")))
})

test("joining again after the connection drops, with a growing wait; told when up again", LIMIT, async () => {
  const w = await world("again", { sharedRunning: true })
  const { l, problems } = link(w)
  let ups = 0
  l.onUp(() => ups++)
  await l.ensure()
  w.shared!.dropConnections()
  await until(() => ups === 2, 30_000, "joined again")
  assert.equal(l.current?.round, 2)
  assert.ok(problems.some((p) => p.kind === "codex_connection_lost"))
  // The server gone for a while: tries again until it is back.
  await w.killShared()
  await sleep(150)
  await until(() => ups === 3, 30_000, "joined the new server")
})

// ---- The real-process tests: the made-up codex program, run through node. ----

function fakeProgram(dir: string, env: Record<string, string> = {}): CodexProgram {
  return { command: process.execPath, args: [CODEX_STAND_IN], env: { FAKE_CODEX_DIR: dir, ...env } }
}

function killDaemon(dir: string): void {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(dir, "daemon.json"), "utf8")) as { pid: number }
    process.kill(d.pid, "SIGKILL")
  } catch {
    /* none */
  }
}

test("a real program: daemon version says that none runs, daemon start starts it, the socket with a space is joined; a whole turn runs", LIMIT, async () => {
  const dir = tempDir("real")
  cleanups.push(() => {
    killDaemon(dir)
    removeDir(dir)
  })
  const folder = path.join(dir, "proj")
  fs.mkdirSync(folder)
  const watcher = new StandInWatcher()
  const codex = new CodexServer({ texts: TEXTS, program: fakeProgram(dir), desk: new StandInDesk(), sessions: watcher, pollMs: 50, daemonStartWaitMs: 10_000, isRoot: () => false })
  cleanups.push(() => codex.close())
  const ready = await codex.ready()
  assert.deepEqual(ready, { ready: true, version: "0.169.0" })
  assert.equal(codex.link.current?.mode, "shared")
  assert.match(codex.link.current!.socketPath!, /app server/)
  const { sessionId } = await codex.start({ folder, caution: "ask", showInTerminal: false })
  await codex.send(sessionId, "hello", [])
  await watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000)
  assert.deepEqual(watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
})

test("a real program as a private server on stdin/stdout; closing ends it", LIMIT, async () => {
  const dir = tempDir("realp")
  cleanups.push(() => removeDir(dir))
  const folder = path.join(dir, "proj")
  fs.mkdirSync(folder)
  const watcher = new StandInWatcher()
  const codex = new CodexServer({ texts: TEXTS, program: fakeProgram(dir), share: "private", desk: new StandInDesk(), sessions: watcher, isRoot: () => false })
  const { sessionId } = await codex.start({ folder, caution: "ask", showInTerminal: false })
  await codex.send(sessionId, "hello", [])
  await watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000)
  assert.deepEqual(watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
  codex.close()
})

test("a real old program: too old, and only --version was run", LIMIT, async () => {
  const dir = tempDir("realo")
  cleanups.push(() => removeDir(dir))
  const codex = new CodexServer({ texts: TEXTS, program: fakeProgram(dir, { FAKE_CODEX_VERSION: "0.120.0" }), desk: new StandInDesk() })
  cleanups.push(() => codex.close())
  assert.deepEqual(await codex.ready(), { ready: false, says: WORDS.olderThanNeeded("0.120.0") })
  assert.equal(fs.existsSync(path.join(dir, "daemon.json")), false)
})
