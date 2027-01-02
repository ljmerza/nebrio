/**
 * Two clients on one thread: this server and a terminal it holds (the given terminals, 2T), running the made-up Codex
 * terminal joined to the same thread on the shared server. Both see the same; an ask is answered once, whoever is first.
 * Real processes: the made-up codex (test/stand-in/fake-codex.ts) as the shared server and as the terminal client.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createTerminals, type TerminalsServer } from "../../terminals/src/index.ts"
import { CodexServer } from "../src/codex/codex.ts"
import { LIMIT, CODEX_STAND_IN, removeDir, sleep, StandInDesk, StandInWatcher, tempDir, until } from "./kit.ts"
import { TEXTS } from "./texts.ts"

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const c of cleanups.reverse()) await c()
})

interface Setup {
  dir: string
  folder: string
  codex: CodexServer
  terminals: TerminalsServer
  desk: StandInDesk
  watcher: StandInWatcher
  /** What the terminal client got, in order. */
  tui(): Record<string, unknown>[]
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function setup(tag: string, tuiEnv: Record<string, string> = {}): Promise<Setup> {
  const dir = tempDir(tag)
  const folder = path.join(dir, "proj")
  fs.mkdirSync(folder)
  const termDir = path.join(dir, "t")
  fs.mkdirSync(termDir, { mode: 0o700 })
  const terminals = createTerminals({ dir: termDir, rescanMs: 60_000, mask: (text) => ({ text, covered: false }) })
  await terminals.ready()
  const desk = new StandInDesk()
  const watcher = new StandInWatcher()
  const codex = new CodexServer({ texts: TEXTS,
    program: { command: process.execPath, args: [CODEX_STAND_IN], env: { FAKE_CODEX_DIR: dir, ...tuiEnv } },
    desk,
    sessions: watcher,
    terminals,
    pollMs: 50,
    daemonStartWaitMs: 10_000,
    isRoot: () => false,
  })
  const pids: number[] = []
  cleanups.push(async () => {
    codex.close()
    for (const id of watcher.heard.map((n) => n.terminalId).filter((x): x is string => !!x)) {
      const t = terminals.get(id)
      if (t?.pid) pids.push(t.pid)
      terminals.end(id)
    }
    await until(() => pids.every((p) => !alive(p)), 5_000, "the terminal's program to end").catch(() => {
      for (const p of pids) {
        try {
          process.kill(p, "SIGKILL")
        } catch {
          /* gone */
        }
      }
    })
    await sleep(400) // the berth lingers a moment after its program, then ends
    terminals.stop()
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, "daemon.json"), "utf8")) as { pid: number }
      process.kill(d.pid, "SIGKILL")
    } catch {
      /* none */
    }
    removeDir(dir)
  })
  const tui = () => {
    const out: Record<string, unknown>[] = []
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith("tui-")) continue
      for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) if (line.trim()) out.push(JSON.parse(line))
    }
    return out
  }
  return { dir, folder, codex, terminals, desk, watcher, tui }
}

test("showInTerminal: a held terminal runs Codex joined to the same thread (resume --remote, --cd); news carries its terminal", LIMIT, async () => {
  const s = await setup("term1", { FAKE_TUI_ANSWER: "" })
  const { sessionId, terminalId } = await s.codex.start({ folder: s.folder, caution: "ask", showInTerminal: true })
  // A new thread can't be joined by another client before its first message: the terminal comes with it.
  assert.equal(terminalId, undefined)
  await s.codex.send(sessionId, "hello", [])
  await s.watcher.wait((h) => h.some((n) => n.terminalId !== undefined), 30_000, "the terminal")
  const withTerminal = s.watcher.of(sessionId).find((n) => n.terminalId)!
  assert.equal(withTerminal.kind === "began" && withTerminal.how, "picked_up")
  const held = s.terminals.get(withTerminal.terminalId!)!
  assert.equal(held.agent, "codex")
  assert.equal(held.startedFor, sessionId)
  await until(() => s.tui().some((m) => (m as { started?: unknown }).started !== undefined), 30_000, "the terminal client")
  const started = (s.tui()[0] as { started: { remote: string; cd: string; id: string } }).started
  assert.match(started.remote, /^unix:\/\/.*app server/)
  assert.equal(started.cd, s.folder)
  assert.equal(started.id, sessionId)
})

test("two clients, one thread: both see the same turn; V-5 the terminal answers first, so the phone's answer is not sent and the desk is told it went elsewhere", LIMIT, async () => {
  const s = await setup("term2", { FAKE_TUI_ANSWER: "decline", FAKE_TUI_DELAY: "0" })
  const { sessionId } = await s.codex.start({ folder: s.folder, caution: "ask", showInTerminal: true })
  await s.codex.send(sessionId, "hello", [])
  await s.watcher.wait((h) => h.some((n) => n.terminalId !== undefined), 30_000, "the terminal")
  // Wait for the terminal client to have joined the thread.
  await until(() => s.tui().some((m) => (m as { id?: unknown; result?: { thread?: unknown } }).result?.thread !== undefined), 30_000, "the terminal joined")
  await s.codex.send(sessionId, "pick fruit", [])
  const a = await s.desk.next(0, 10_000)
  await until(() => a.gone !== undefined, 30_000, "the ask to be settled elsewhere")
  assert.equal(a.gone, "agent")
  a.answer({ kind: "allow" })
  await s.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === 2, 30_000)
  // What the terminal was told is on its way for itself: it may have less of it than the phone at this moment.
  await until(() => ["item/completed", "turn/completed", "serverRequest/resolved"].every((k) => s.tui().some((m) => m.method === k)), 30_000, "the terminal to be told of the end")
  // The command was declined (the terminal's answer), not run.
  const t = s.tui()
  const done = t.find((m) => m.method === "item/completed" && ((m.params as { item: { type: string } }).item.type === "commandExecution")) as { params: { item: { status: string } } }
  assert.equal(done.params.item.status, "declined")
  // Both saw the same turns begin and end.
  const tuiTurns = t.filter((m) => m.method === "turn/completed").map((m) => ((m.params as { turn: { id: string; status: string } }).turn.status))
  assert.deepEqual(tuiTurns.slice(-1), ["completed"])
  assert.equal(s.watcher.kinds(sessionId).filter((k) => k.startsWith("turn_ended")).at(-1), "turn_ended:done")
  assert.equal(t.filter((m) => m.method === "serverRequest/resolved").length, 1)
})

test("two clients, one thread: the phone answers first; the terminal is told it's settled, and the command runs once", LIMIT, async () => {
  const s = await setup("term3", { FAKE_TUI_ANSWER: "" })
  const { sessionId } = await s.codex.start({ folder: s.folder, caution: "ask", showInTerminal: true })
  await s.codex.send(sessionId, "hello", [])
  await s.watcher.wait((h) => h.some((n) => n.terminalId !== undefined), 30_000, "the terminal")
  await until(() => s.tui().some((m) => (m as { result?: { thread?: unknown } }).result?.thread !== undefined), 30_000, "the terminal joined")
  await s.codex.send(sessionId, "pick fruit", [])
  const a = await s.desk.next(0, 10_000)
  // The terminal got the same request, under the same id.
  await until(() => s.tui().some((m) => m.method === "item/commandExecution/requestApproval"), 30_000)
  a.answer({ kind: "allow" })
  await s.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === 2, 30_000)
  const t = s.tui()
  assert.equal(t.filter((m) => m.method === "serverRequest/resolved").length, 1)
  const done = t.find((m) => m.method === "item/completed" && ((m.params as { item: { type: string } }).item.type === "commandExecution")) as { params: { item: { status: string } } }
  assert.equal(done.params.item.status, "completed")
  assert.equal(a.gone, undefined)
})
