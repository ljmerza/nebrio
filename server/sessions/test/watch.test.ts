/** What the watcher watches, each part alone: processes, the agents' folders, jobs, terminals. No sessions, no list, no server. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, unlink, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { readJobText } from "../src/agent-files.ts"
import type { WatchProblem } from "../src/ports.ts"
import { Folders } from "../src/watch/folders.ts"
import { Jobs, jobFailed, jobRuns, jobSays } from "../src/watch/jobs.ts"
import { Processes } from "../src/watch/processes.ts"
import { HeldTerminals, type Moment } from "../src/watch/terminals.ts"
import { FakeAccounts, FakeComputer, FakeBerths, FakeTerminals, SCRATCH, uuid } from "./helpers/world.ts"
import { SIZE_START } from "../../terminals/src/numbers.ts"

const MIN = 60_000

async function inFolder(fn: (root: string) => Promise<void>): Promise<void> {
  await mkdir(SCRATCH, { recursive: true })
  const root = await mkdtemp(join(SCRATCH, "watch-"))
  try {
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
async function put(path: string, o: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof o === "string" ? o : JSON.stringify(o))
}

// ---- Processes

function processes() {
  const computer = new FakeComputer()
  const problems: WatchProblem[] = []
  const add = (pid: number, argv: string[], ppid = 1) => computer.procs.set(pid, { pid, ppid, argv, start: String(pid * 7), startedAt: pid })
  return { computer, problems, add, all: new Processes(computer, (p) => void problems.push(p)) }
}

test("processes: a person's sessions are told from a launcher, a run for a program, and one an agent started", async () => {
  const p = processes()
  p.add(10, ["claude"])
  p.add(20, ["node", "/usr/lib/codex.js", "--model", "x"])
  p.add(21, ["/opt/codex", "--model", "x"], 20)
  p.add(30, ["claude", "-p", "Sort these"])
  p.add(40, ["bash"], 10)
  p.add(41, ["codex"], 40)
  p.add(50, ["vim", "claude"])
  await p.all.read([])
  assert.deepEqual([...p.all.sessions.keys()].sort(), [10, 21])
  assert.deepEqual([...p.all.otherUses].sort(), [30, 41])
  assert.deepEqual(p.problems, [])
})

test("processes: the same number with another beginning is another process; unreadable, nobody is said to be gone", async () => {
  const p = processes()
  p.add(10, ["claude"])
  await p.all.read([])
  assert.deepEqual([p.all.alive(10, "70"), p.all.alive(10, "71"), p.all.alive(11)], [true, false, false])
  p.computer.failing = true
  await p.all.read([])
  assert.equal(p.all.alive(11), undefined)
  assert.deepEqual([...p.all.sessions.keys()], [10], "what was known stands")
  assert.deepEqual(p.problems, [{ kind: "scan_failed", what: "processes", errorName: "Error" }])
})

test("processes: what Claude Code wrote of one counts only while that very process runs", () =>
  inFolder(async (root) => {
    const p = processes()
    p.add(10, ["claude"])
    await put(join(root, "sessions", "10.json"), { pid: 10, sessionId: uuid(1).toUpperCase(), procStart: "70", status: "busy" })
    await put(join(root, "sessions", "11.json"), { pid: 11, sessionId: uuid(2), procStart: "77" })
    await put(join(root, "sessions", "12.json"), "{ half")
    await p.all.read([root])
    assert.deepEqual([p.all.fileOf(10)?.sessionId, p.all.fileOf(10)?.status, p.all.fileOf(11), p.all.fileOf(12)], [uuid(1), "busy", undefined, undefined])
    p.computer.procs.set(10, { pid: 10, ppid: 1, argv: ["claude"], start: "99", startedAt: 99 })
    await p.all.read([root])
    assert.equal(p.all.fileOf(10), undefined, "another took the number")
  }))

// ---- Folders

test("folders: conversations that come and go are told by their id, each agent's in its own place; nothing twice", () =>
  inFolder(async (root) => {
    const [claude, codex] = [join(root, "claude"), join(root, "codex")]
    const all = new Folders({ claude: [claude], codex: [codex] }, undefined, () => {})
    const a = join(claude, "projects", "-w-choirbook", `${uuid(1)}.jsonl`)
    const b = join(codex, "sessions", "2026", "12", "14", `rollout-2026-12-14T09-00-00-${uuid(2)}.jsonl`)
    await put(a, "{}\n")
    await put(b, "{}\n")
    await put(join(claude, "projects", "-w-choirbook", uuid(1), "subagents", `agent-${uuid(3)}.jsonl`), "{}\n")
    await put(join(claude, "projects", "-w-choirbook", "notes.txt"), "x")
    assert.deepEqual([...(await all.read())!].sort(), [uuid(1), uuid(2)])
    assert.deepEqual([...(await all.read())!], [])
    assert.deepEqual([all.of(uuid(1)).map((e) => [e.agent, e.path]), all.of(uuid(2)).map((e) => [e.agent, e.path])], [[["claude_code", a]], [["codex", b]]])
    await unlink(a)
    await utimes(dirname(a), 1, 2)
    assert.deepEqual([...(await all.read())!], [uuid(1)])
    assert.deepEqual(all.of(uuid(1)), [])
  }))

test("folders: two accounts with one id: the first keeps the plain name; accounts that can't be read leave what was known, told once", () =>
  inFolder(async (root) => {
    const problems: WatchProblem[] = []
    const accounts = new FakeAccounts()
    const add = (accountId: string) => accounts.all.push({ agent: "claude_code", accountId, name: accountId, folder: join(root, accountId), usual: accountId === "ac-a", removed: false })
    add("ac-a")
    add("ac-b")
    const all = new Folders({ claude: [], codex: [] }, accounts, (p) => void problems.push(p))
    for (const id of ["ac-a", "ac-b"]) await put(join(root, id, "projects", "-w", `${uuid(1)}.jsonl`), "{}\n")
    all.readAccounts()
    await all.read()
    const names = async () => (await all.named(uuid(1), new Set())).map((n) => [n.id, all.idOfFile(n.file)]).sort()
    assert.deepEqual(await names(), [[uuid(1), "ac-a"], [`${uuid(1)}@ac-b`, "ac-b"]])
    accounts.failing = true
    assert.deepEqual([all.readAccounts(), all.readAccounts()], [false, false])
    assert.equal(all.accountById("claude_code", "ac-b")?.folder, join(root, "ac-b"))
    assert.equal(problems.length, 1)
  }))

// ---- Jobs

test("jobs: each word of a job says what its turn does, an unknown one nothing; a failed one has its own words", () =>
  inFolder(async (root) => {
    const states = ["working", "blocked", "done", "stopped", "failed", "crashed", "tuning_up"]
    for (const s of states) await put(join(root, "jobs", s, "state.json"), { state: s, sessionId: uuid(1), ...(s === "crashed" ? { detail: "Out of memory" } : {}) })
    const jobs = new Jobs(() => {})
    await jobs.read([root], 0)
    const said = Object.fromEntries(jobs.all.map((j) => [j.jobId, jobSays(j)]))
    assert.deepEqual(said, {
      working: { kind: "open" }, blocked: { kind: "waiting" }, done: { kind: "rest", how: "done" }, stopped: { kind: "rest", how: "stopped" },
      failed: { kind: "rest", how: "failed", failure: "The job stopped with an error." }, crashed: { kind: "rest", how: "failed", failure: "Out of memory" }, tuning_up: undefined,
    })
    assert.deepEqual(jobs.all.filter(jobRuns).map((j) => j.jobId).sort(), ["blocked", "working"])
    assert.deepEqual(jobs.all.filter((j) => jobFailed(j) !== undefined).length, 2)
  }))

test("jobs: a blocked one waits for the person only when what it needs is an answer of theirs", () => {
  const says = (needs?: string) => jobSays(readJobText("j", "/x", JSON.stringify({ state: "blocked", sessionId: uuid(1), ...(needs === undefined ? {} : { needs }) }), 0)!)
  for (const needs of [undefined, "", "approve Bash: ls orchard", "answer: Which tree first?", "awaiting input…", "Which tree first?", "approve 2 new project MCP servers (alpha, bravo) — attach to respond", "PermissionRequest hook failed: socket hang up · approve Edit"]) {
    assert.deepEqual(says(needs), { kind: "waiting" }, String(needs))
  }
  assert.deepEqual(says("send a prompt to start"), { kind: "rest" })
  assert.equal(says("login required — run /login · API Error: 401"), undefined)
})

test("jobs: pull requests: open ones count once, those that wait for the person with why, looked at again only now and then", () =>
  inFolder(async (root) => {
    const url = (n: number) => `https://github.com/priya/choirbook/pull/${n}`
    const child = (n: number) => ({ kind: "pr", href: url(n) })
    await put(join(root, "jobs", "j1", "state.json"), { state: "done", children: [child(1), child(1), child(2), child(3), child(4)], selfWake: true })
    await put(join(root, "jobs", "j2", "state.json"), { state: "done", children: [child(3)] })
    const cache = (o: object) => put(join(root, "gh-pr-status-cache.json"), o)
    await cache({ [url(1)]: { state: "OPEN", checks: { failed: 2 }, review: "CHANGES_REQUESTED" }, [url(2)]: { state: "OPEN", review: "REVIEW_REQUIRED" }, [url(3)]: { state: "MERGED" } })
    const jobs = new Jobs(() => {})
    await jobs.read([root], 0)
    const of = (id: string) => jobs.pullRequestsOf(jobs.all.find((j) => j.jobId === id)!)
    assert.deepEqual(of("j1"), { count: 3, needingYou: 2, why: ["failing_check", "changes_asked", "review_not_given"], tendsThemItself: true })
    assert.equal(of("j2"), undefined)
    await cache({ [url(1)]: { state: "CLOSED" }, [url(2)]: { state: "CLOSED" }, [url(3)]: { state: "MERGED" } })
    await jobs.read([root], 1)
    assert.equal(of("j1")!.count, 3)
    await jobs.read([root], 10 * MIN)
    assert.deepEqual(of("j1"), { count: 1, needingYou: 0, why: [], tendsThemItself: true }, "one nobody knows the standing of still counts")
  }))

// ---- Terminals

const held = (terminalId: string, o: object = {}) => ({ terminalId, agent: "claude_code" as const, folder: "/w", startedAt: 0, ...SIZE_START, screen: { kind: "box" as const, working: false }, ...o })
function terminals() {
  const source = new FakeTerminals()
  const berths = new FakeBerths()
  let n = 0
  const at = (now: number): Moment => ({ now, era: 0, seq: () => ++n })
  return { source, berths, at, all: new HeldTerminals(source, berths) }
}

test("terminals: since when a screen is as it is, and whether it was at work before; another menu is another moment", () => {
  const t = terminals()
  t.source.set(held("t1", { screen: { kind: "box", working: true } }))
  const stop = t.all.start(() => {})
  const look = (now: number) => t.all.screenFor(t.all.get("t1")!, t.at(now))
  assert.deepEqual([look(5).since, look(9).since, look(9).working], [5, 5, true])
  t.source.set(held("t1"))
  assert.deepEqual([look(20).since, look(30).since, look(30).fromWorking], [20, 20, true])
  t.source.set(held("t1", { screen: { kind: "menu", which: "other", menu: { kind: "unreadable", showingId: "a" } } }))
  assert.equal(look(40).since, 40)
  t.source.set(held("t1", { screen: { kind: "menu", which: "other", menu: { kind: "unreadable", showingId: "b" } } }))
  assert.equal(look(50).since, 50)
  stop()
  assert.equal(t.source.listeners(), 0)
})

test("terminals: which session one shows is told to its berth and to who has its screen open; gone, it is forgotten", () => {
  const t = terminals()
  t.source.set(held("t1", { startedFor: uuid(1) }))
  const seen: string[] = []
  const changes: [string | undefined, string | undefined][] = []
  t.all.start((before, now) => changes.push([before?.terminalId, now?.terminalId]))
  assert.equal(t.all.startedFor(t.all.get("t1")!, (id) => id), uuid(1))
  t.all.shows("t1", uuid(1))
  const leave = t.all.onOtherSession("t1", (id) => seen.push(id))
  t.all.shows("t1", uuid(1))
  t.all.shows("t1", uuid(2))
  t.all.renamed(new Map([[uuid(2), `${uuid(2)}@ac-b`]]))
  assert.deepEqual(seen, [uuid(2), `${uuid(2)}@ac-b`])
  assert.equal(t.berths.shown.get("t1"), `${uuid(2)}@ac-b`)
  leave()
  t.all.shows("t1", undefined)
  assert.deepEqual([seen.length, t.berths.shown.get("t1")], [2, null])
  t.source.remove("t1")
  assert.deepEqual([changes, t.all.all(), t.all.shown("t1")], [[["t1", undefined]], [], undefined])
})

test("VS-23: who types for a session is told before each key when its terminal shows another, ended, or is gone", () => {
  const t = terminals()
  t.source.set(held("t1"))
  t.all.start(() => {})
  t.all.shows("t1", uuid(1))
  const [one, two] = [t.all.means("t1", uuid(1)), t.all.means("t1", uuid(1))]
  assert.equal(t.all.stillShows("t1"), true)
  one()
  t.all.shows("t1", uuid(2))
  assert.equal(t.all.stillShows("t1"), false, "the other still types")
  two()
  assert.equal(t.all.stillShows("t1"), true, "nobody means anything")
  t.source.set(held("t1", { ended: { at: 5 } }))
  assert.equal(t.all.stillShows("t1"), false)
  t.source.remove("t1")
  assert.equal(t.all.stillShows("t1"), false)
})
