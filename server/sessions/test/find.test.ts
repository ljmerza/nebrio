/**
 * Finding sessions of both agents, wherever they run, each once; nothing listed that isn't a person's session.
 * Every test goes end to end: made-up computer → watcher → live core → the app's picture.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { inWorld, uuid } from "./helpers/world.ts"

test("a session in a terminal the server holds: own terminal, typed to", () =>
  inWorld(async (w) => {
    const id = uuid(1)
    const f = await w.makeFolder("orchard")
    await w.claudeRunning(5001, id, f)
    await w.claudeConvo(id, f, { firstMessage: "Prune the pear trees" })
    w.terminal({ terminalId: "t1", pid: 5001, folder: f })
    await w.start()
    const s = w.app!.sessions.get(id)!
    assert.equal(s.place, "own_terminal")
    assert.equal(s.control, "types")
    assert.equal(s.canStop, true)
    assert.equal(s.howToStop, undefined)
    assert.equal(w.watcher.get(id)!.terminalId, "t1")
  }))

test("a session in an outside terminal: watched, with how to stop it there", () =>
  inWorld(async (w) => {
    const id = uuid(2)
    const f = await w.makeFolder("songbook")
    await w.claudeRunning(5002, id, f)
    await w.claudeConvo(id, f)
    await w.start()
    const s = w.app!.sessions.get(id)!
    assert.equal(s.place, "outside_terminal")
    assert.equal(s.control, "watches")
    assert.equal(s.canStop, false)
    assert.ok(s.howToStop)
    assert.equal(w.watcher.get(id)!.pid, 5002)
  }))

test("a background job: its place, its job id, and how to stop it", () =>
  inWorld(async (w) => {
    const id = uuid(3)
    const f = await w.makeFolder("jobs")
    await w.claudeRunning(5003, id, f, { kind: "bg", jobId: "job-7", status: "busy" })
    await w.job("job-7", { state: "working", sessionId: id })
    await w.claudeConvo(id, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.start()
    const s = w.app!.sessions.get(id)!
    assert.equal(s.place, "background_job")
    assert.match(s.howToStop!, /job-7/)
    assert.deepEqual(s.state, { kind: "under_way", because: "main" })
    assert.equal(w.watcher.get(id)!.jobId, "job-7")
  }))

test("a session the server runs itself: place server, it runs it", () =>
  inWorld(async (w) => {
    const id = uuid(4)
    const f = await w.makeFolder("srv")
    const path = await w.claudeConvo(id, f)
    w.watcher.runByServer(id, "claude_code")
    await w.start()
    w.news({ agent: "claude_code", sessionId: id, kind: "began", how: "new", path })
    await w.advance(1_100)
    const s = w.app!.sessions.get(id)!
    assert.equal(s.place, "server")
    assert.equal(s.control, "runs")
  }))

test("a Codex session in an outside terminal, matched to its process by folder and time", () =>
  inWorld(async (w) => {
    const id = uuid(5)
    const f = await w.makeFolder("cx")
    w.process({ pid: 6001, argv: ["codex"], cwd: f })
    await w.codexConvo(id, f, { firstMessage: "Tidy the tests", turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.start()
    const s = w.app!.sessions.get(id)!
    assert.equal(s.agent, "codex")
    assert.equal(s.place, "outside_terminal")
    assert.deepEqual(s.state, { kind: "under_way", because: "main" })
    assert.equal(s.provider.name, "ChatGPT subscription")
    // The process ends: the session rests (stopped mid-turn), it isn't at work for ever.
    w.kill(6001)
    await w.look()
    assert.deepEqual(w.appState(id), { kind: "at_rest", outcome: "stopped" })
  }))

test("one session seen many ways (terminal, process, process file, news, file) is listed once", () =>
  inWorld(async (w) => {
    const id = uuid(6)
    const f = await w.makeFolder("many")
    await w.claudeRunning(5006, id, f)
    const path = await w.claudeConvo(id, f)
    w.terminal({ terminalId: "t6", pid: 5006, folder: f, startedFor: id })
    await w.start()
    w.news({ agent: "claude_code", sessionId: id, kind: "began", how: "new", pid: 5006, terminalId: "t6", path, folder: f })
    w.news({ agent: "claude_code", sessionId: id.toUpperCase(), kind: "turn_began", pid: 5006 })
    await w.look()
    assert.equal(w.watcher.list().length, 1)
    assert.equal(w.app!.sessions.size, 1)
    const snap = w.app!.events.find((e) => e.type === "snapshot")
    assert.equal(snap.sessions.filter((s: { id: string }) => s.id === id).length, 1)
  }))

test("AS-34: nothing listed that isn't a person's session: helpers' files, programs' runs, hidden look-ups, sessions started inside another", () =>
  inWorld(
    async (w) => {
      const f = await w.makeFolder("app")
      const hidden = await w.makeFolder("hidden-lookups")
      // A helper's conversation (sidechain), a program's run (SDK), Claude Code's own daemon.
      await w.claudeConvo(uuid(10), f, {}, { firstLine: { type: "user", isSidechain: true, cwd: f } })
      await w.claudeConvo(uuid(11), f, {}, { firstLine: { type: "user", isSidechain: false, entrypoint: "sdk-ts", cwd: f } })
      await w.claudeConvo(uuid(12), f, {}, { firstLine: { type: "user", sessionKind: "daemon", cwd: f } })
      // The server's own hidden look-up.
      await w.claudeConvo(uuid(13), hidden, {}, { firstLine: { type: "user", cwd: hidden, entrypoint: "cli" } })
      // Codex: a program's run (exec) and a helper (subagent).
      await w.codexConvo(uuid(14), f, {}, { source: "exec" })
      await w.codexConvo(uuid(15), f, {}, { source: { subagent: "review" } })
      // `claude -p` running with a process file.
      w.process({ pid: 7001, argv: ["claude", "-p", "summarise"], cwd: f })
      await w.processFile(7001, { sessionId: uuid(16), cwd: f, kind: "interactive", entrypoint: "cli", status: "busy", procStart: "49007" })
      // A session started from inside another session (by its tool).
      w.process({ pid: 7002, argv: ["claude"], cwd: f })
      w.process({ pid: 7003, ppid: 7002, argv: ["claude", "--resume", uuid(17)], cwd: f })
      await w.processFile(7002, { sessionId: uuid(18), cwd: f, kind: "interactive", entrypoint: "cli", status: "idle", procStart: "49014" })
      await w.processFile(7003, { sessionId: uuid(17), cwd: f, kind: "interactive", entrypoint: "cli", status: "busy", procStart: "49021" })
      await w.claudeConvo(uuid(18), f)
      await w.claudeConvo(uuid(17), f)
      // A spare background process waiting to take a job.
      w.process({ pid: 7004, argv: ["claude"], cwd: f })
      await w.processFile(7004, { sessionId: uuid(19), kind: "bg", status: "idle", procStart: "49028" })
      // And one real session.
      await w.claudeConvo(uuid(20), f)
      await w.start()
      const listed = [...w.app!.sessions.keys()].sort()
      assert.deepEqual(listed, [uuid(18), uuid(20)].sort())

    },
    { hiddenProjects: ["hidden-lookups"] },
  ))

test("V-1: two sessions named alike are told apart by their project", () =>
  inWorld(async (w) => {
    const a = await w.makeFolder("organ-loft")
    const b = await w.makeFolder("organ-bench")
    await w.claudeConvo(uuid(21), a, { title: { text: "Tune the organ", source: "agent" } })
    await w.claudeConvo(uuid(22), b, { title: { text: "Tune the organ", source: "agent" } })
    await w.start()
    const s1 = w.app!.sessions.get(uuid(21))!
    const s2 = w.app!.sessions.get(uuid(22))!
    assert.equal(s1.name.text.text, s2.name.text.text)
    assert.notEqual(s1.project.name, s2.project.name)
    assert.equal(s1.project.name, "organ-loft")
    assert.notEqual(s1.shortId, s2.shortId)
  }))
