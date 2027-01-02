/**
 * Sessions of several accounts, each a folder of the agent's own. All are found, removed accounts' too; two with one id are two; the card
 * says which account a session has and where it went. The accounts are a stand-in with their own `folders()`; what a conversation is
 * called is held against the real reader (`server/conversations`).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { copyFile, link, lstat, mkdir, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { accountOf, cameFrom, findConversation, listConversations, type Homes } from "../../conversations/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { SessionSummary } from "../../codec/src/index.ts"
import { howToStop } from "../src/says.ts"
import { listDir, readText, realPlace } from "../src/agent-path.ts"
import { readHeadLines } from "../src/agent-files.ts"
import { closed, inWorld, open, seeded, uuid, World } from "./helpers/world.ts"

const MIN = 60_000
const DAY = 24 * 3_600_000
type Json = Record<string, any>

const homes = (w: World): Homes => ({ claude: [], codex: [], accounts: w.accounts })
const card = (w: World, id: string) => w.app!.sessions.get(id) as (SessionSummary & Json) | undefined
const lookup = async (w: World, id: string) => (await w.ask("session.lookup", { sessionId: id })).ok as Json
/** What the reader finds and the list doesn't have, as a look-up says it. */
async function history(w: World): Promise<Json[]> {
  const past = (await listConversations(homes(w))).filter((c) => !w.watcher.get(c.id))
  return Promise.all(past.map(async (c) => {
    const l = await lookup(w, c.id)
    assert.equal(l.kind, "history", c.id)
    return l.item as Json
  }))
}
const fileOf = (w: World, id: string) => w.watcher.under(id)?.at?.path
/** A session that runs in an account's folder. */
async function running(w: World, n: number, home: string, o: { pid?: number; said?: Parameters<World["claudeConvo"]>[2]; status?: string; folder?: string } = {}) {
  const f = await w.makeFolder(o.folder ?? `p${n}`)
  const pid = o.pid ?? 5000 + n
  await w.claudeRunning(pid, uuid(n), f, { status: o.status ?? "idle" }, home)
  return { id: uuid(n), f, pid, path: await w.claudeConvo(uuid(n), f, o.said ?? {}, { home }) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Finding.

test("T-13.1 (finding): three folders, one removed, two with the same id: every session is on the list or in the history once, called as the reader calls it", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const old = await w.addAccount("ac-3", "Old job")
    w.accounts.set("ac-3", { removed: true })
    const codexWork = await w.addAccount("ac-2", "Work", "codex")
    const f = await w.makeFolder("orchard")
    const now = w.time.now
    const past = now - 5 * DAY
    const rest = (at: number) => ({ stirredAt: at, turn: closed(at - 1000, at) })
    await w.claudeConvo(uuid(1), f, { ...rest(now), firstMessage: "Twin at home" })
    await w.claudeConvo(uuid(1), f, { ...rest(now), firstMessage: "Twin at work" }, { home: work })
    await w.claudeConvo(uuid(2), f, rest(now), { home: work })
    await w.claudeConvo(uuid(3), f, rest(now), { home: old })
    await w.claudeConvo(uuid(4), f, { ...rest(past), firstMessage: "Prune the pear trees" })
    await w.claudeConvo(uuid(4), f, { ...rest(past - DAY), firstMessage: "Prune the pear trees" }, { home: old })
    await w.claudeConvo(uuid(5), f, { ...rest(past), firstMessage: "Alone" }, { home: old })
    await w.codexConvo(uuid(6), f, rest(now), { home: codexWork })
    await w.codexConvo(uuid(7), f, { ...rest(past), firstMessage: "Old codex" }, { home: codexWork, mtime: past })
    await w.start()
    const listed = [...w.app!.sessions.values()] as Json[]
    assert.deepEqual(listed.map((s) => [s.id, s.account?.accountId, s.account?.name]).sort(), [
      [uuid(1), "ac-usual", "Home"], [`${uuid(1)}@ac-2`, "ac-2", "Work"], [uuid(2), "ac-2", "Work"], [uuid(3), "ac-3", "Old job"], [uuid(6), "ac-2", "Work"],
    ].sort())
    assert.equal(card(w, `${uuid(1)}@ac-2`)!.name.text.text, "Twin at work")
    const past1 = await history(w)
    assert.deepEqual(past1.map((i) => [i.sessionId, i.name.text]).sort(), [
      [uuid(4), "Prune the pear trees"], [`${uuid(4)}@ac-3`, "Prune the pear trees"], [uuid(5), "Alone"], [uuid(7), "Old codex"],
    ].sort())
    // The same names as the reader's list, so that the chat and the search open the same ones; and the same account for each.
    const theirs = await listConversations(homes(w))
    assert.deepEqual([...listed.map((s) => s.id), ...past1.map((i) => i.sessionId)].sort(), theirs.map((c) => c.id).sort())
    for (const c of theirs) {
      assert.deepEqual(w.watcher.accountOf(c.id), accountOf(homes(w), c.at), c.id)
      const l = await lookup(w, c.id)
      assert.equal((l.session ?? l.item)[l.kind === "listed" ? "id" : "sessionId"], c.id)
      const known = w.watcher.get(c.id)
      if (known) assert.deepEqual(known.at, await findConversation(homes(w), c.at.agent, c.id), "the agent's own id, and its file")
    }
    assert.deepEqual(w.watcher.accountOf(uuid(5)), { accountId: "ac-3", name: "Old job", removed: true })
    assert.deepEqual(listed.filter((s) => s.account?.removed).map((s) => s.id), [uuid(3)])
    const ids = listed.map((s) => s.shortId)
    assert.equal(new Set(ids).size, ids.length, "short ids tell them apart")
  }))

test("session_changed~with-an-account: the account's name now, on a card for each change of it; an account added, renamed or removed counts at the next look", () =>
  inWorld(async (w) => {
    const s = await running(w, 1, w.claude)
    await w.start()
    assert.deepEqual(card(w, s.id)!.account, (loadSample("session_changed~with-an-account").value as Json).session.account)
    const work = await w.addAccount("ac-2", "Work")
    const t = await running(w, 2, work)
    await w.advance(6_000)
    assert.deepEqual(card(w, t.id)!.account, { accountId: "ac-2", name: "Work" })
    w.accounts.set("ac-2", { name: "Employer" })
    await w.advance(3_100)
    assert.deepEqual(card(w, t.id)!.account, { accountId: "ac-2", name: "Employer" })
    w.accounts.set("ac-2", { removed: true })
    await w.advance(3_100)
    assert.deepEqual(card(w, t.id)!.account, { accountId: "ac-2", name: "Employer", removed: true })
    assert.equal(w.watcher.accountOf(t.id)!.removed, true)
    const n = w.app!.changesIn(t.id).length
    await w.advance(MIN)
    assert.equal(w.app!.changesIn(t.id).length, n, "nothing is sent when nothing changes")
  }))

test("TS-17: `account` is absent for an isolated session, one with a provider, and one in no account's folder; a name is one clean line", () =>
  inWorld(async (w) => {
    const [a, b, c] = [await running(w, 1, w.claude), await running(w, 2, w.claude), await running(w, 3, w.claude)]
    await w.start()
    for (const s of [a, b, c]) assert.ok(card(w, s.id)!.account)
    w.watcher.part(a.id, "sealed", { network: "internet_only", setAside: [] } as never)
    w.watcher.part(b.id, "provider", { id: "pr-1", name: "Mine" })
    w.accounts.set("ac-usual", { name: "Ho\u202eme\nx" })
    await w.look()
    assert.ok(!("account" in card(w, a.id)!) && !("account" in card(w, b.id)!))
    const name = card(w, c.id)!.account!.name as string
    assert.ok(!/[\u202e\n]/.test(name) && name.length <= 40 && name.startsWith("Ho"))
    w.watcher.part(b.id, "provider", { id: "subscription", name: "Claude subscription" })
    w.accounts.set("ac-usual", { name: " " })
    await w.advance(3_100)
    assert.ok(card(w, b.id) && !("account" in card(w, b.id)!), "one that can't be named costs only itself")
    // A folder that is no account's (the host names it beside them).
    w.accounts.all = w.accounts.all.filter((x) => x.agent === "codex")
    await w.look()
    assert.ok(card(w, c.id) && !("account" in card(w, c.id)!))
    assert.equal(w.watcher.accountOf(c.id), undefined)
  }))

test("a session whose files don't say its account yet has the one whoever started it told; its file wins", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work", "codex")
    const f = await w.makeFolder("cx")
    w.terminal({ terminalId: "t1", agent: "codex", folder: f, startedFor: uuid(1) })
    await w.start()
    assert.ok(card(w, uuid(1)) && !("account" in card(w, uuid(1))!))
    w.watcher.part(uuid(1), "accountId", "ac-2")
    assert.deepEqual(w.watcher.get(uuid(1))!.summary.account, { accountId: "ac-2", name: "Work" })
    w.watcher.part(uuid(1), "accountId", "ac-gone")
    assert.equal(w.watcher.get(uuid(1))!.summary.account, undefined)
    await w.codexConvo(uuid(1), f, {}, { home: work })
    await w.look()
    assert.deepEqual(card(w, uuid(1))!.account, { accountId: "ac-2", name: "Work" })
  }))

test("the accounts can't be read: what was known stands, and it is told", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const s = await running(w, 1, work)
    await w.start()
    w.accounts.failing = true
    await w.look()
    await w.look()
    assert.deepEqual(card(w, s.id)!.account, { accountId: "ac-2", name: "Work" })
    assert.ok(w.problems.some((p) => p.kind === "scan_failed" && p.what === "accounts"))
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Two with the same id, both alive.

test("DESIGN §10.5: two with the same id at once: each has its own state, process, parts, news and taking off", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const t = w.time.now
    const home = await running(w, 1, w.claude, { pid: 5001, said: { turn: closed(t - 2000, t - 1000) } })
    const there = await running(w, 1, work, { pid: 5002, said: { turn: open(t) }, status: "busy" })
    const B = `${uuid(1)}@ac-2`
    await w.start()
    assert.deepEqual([card(w, home.id)!.state, card(w, B)!.state], [{ kind: "at_rest", outcome: "done" }, { kind: "under_way", because: "main" }])
    assert.deepEqual([w.watcher.get(home.id)!.pid, w.watcher.get(B)!.pid], [5001, 5002])
    // News by its file, by its process, and with nothing but the id's process known.
    w.news({ agent: "claude_code", sessionId: uuid(1), path: home.path, pid: 5001, kind: "turn_began" })
    w.news({ agent: "claude_code", sessionId: uuid(1), pid: 5002, kind: "step", tool: "Read", summary: "Reading at work" })
    await w.advance(1_100)
    assert.equal((card(w, home.id)!.state as Json).kind, "under_way")
    assert.equal(w.app!.activity.get(B)!.doing!.text, "Reading at work")
    assert.notEqual(w.app!.activity.get(home.id)!.doing?.text, "Reading at work")
    w.watcher.part(B, "refusedCalls", 3)
    await w.advance(1_100)
    assert.deepEqual([card(w, home.id)!.refusedCalls, card(w, B)!.refusedCalls], [0, 3])
    // A terminal says which by either name.
    w.terminal({ terminalId: "tB", folder: there.f, startedFor: B })
    assert.equal(w.watcher.get(B)!.terminalId, "tB")
    assert.equal(w.watcher.get(home.id)!.terminalId, undefined)
    w.terminals.remove("tB")
    w.kill(5002)
    await w.look()
    await w.advance(20_000)
    assert.equal((card(w, B)!.state as Json).kind, "at_rest")
    assert.equal((card(w, home.id)!.state as Json).kind, "under_way")
    assert.ok((await w.ask("session.take_off", { sessionId: B })).ok)
    await w.advance(1_100)
    assert.ok(!card(w, B) && card(w, home.id))
    assert.equal((await lookup(w, B)).item.outcome, "taken_off")
    await w.restartServer()
    assert.ok(!card(w, B) && card(w, home.id), "after a restart too")
  }))

test("an id by itself, with nothing else said, means the one written last; and it goes on meaning that one", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work", "codex")
    const f = await w.makeFolder("cx")
    const h = await w.codexConvo(uuid(1), f, { stirredAt: w.time.now - 5000 })
    const p = await w.codexConvo(uuid(1), f, { stirredAt: w.time.now - 1000 }, { home: work })
    w.process({ pid: 7001, argv: ["codex", "resume", uuid(1)], cwd: f })
    await w.start()
    assert.equal(w.watcher.get(`${uuid(1)}@ac-2`)!.pid, 7001)
    assert.equal(w.watcher.get(uuid(1))!.pid, undefined)
    await w.advance(MIN)
    await w.say(h, { firstMessage: "Written later" })
    await w.advance(6_000)
    assert.equal(w.watcher.get(`${uuid(1)}@ac-2`)!.pid, 7001)
    assert.equal(w.watcher.get(uuid(1))!.pid, undefined)
    // A terminal of the server's says which one its process has, whatever was written last.
    const q = { agent: "codex" as const, folder: f }
    w.process({ pid: 7002, argv: ["codex", "resume", uuid(1)], cwd: f })
    w.terminal({ terminalId: "t2", pid: 7002, startedFor: `${uuid(1)}@ac-2`, ...q })
    await w.look()
    assert.equal(w.watcher.get(`${uuid(1)}@ac-2`)!.terminalId, "t2")
    assert.equal(w.watcher.get(uuid(1))!.pid, undefined)
    assert.ok(p)
  }))

test("a terminal, a process and news go on meaning the session they meant, when another with its id takes the name", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const codexWork = await w.addAccount("ac-2", "Work", "codex")
    const f = await w.makeFolder("p")
    const at = { stirredAt: w.time.now }
    await w.codexConvo(uuid(1), f, at, { home: codexWork })
    w.terminal({ terminalId: "t1", agent: "codex", folder: f, startedFor: uuid(1) })
    await w.codexConvo(uuid(2), f, at, { home: codexWork })
    w.process({ pid: 7002, argv: ["codex", "resume", uuid(2)], cwd: f })
    await w.claudeConvo(uuid(3), f, at, { home: work })
    w.terminal({ terminalId: "t3", folder: f })
    await w.start()
    w.news({ agent: "claude_code", sessionId: uuid(3), terminalId: "t3", kind: "turn_began" })
    await w.look()
    assert.deepEqual([w.watcher.get(uuid(1))!.terminalId, w.watcher.get(uuid(2))!.pid, w.watcher.get(uuid(3))!.terminalId], ["t1", 7002, "t3"])
    await w.advance(MIN)
    const later = { stirredAt: w.time.now }
    await w.codexConvo(uuid(1), f, later)
    await w.codexConvo(uuid(2), f, later)
    await w.claudeConvo(uuid(3), f, later)
    await w.look()
    const got = (n: number) => [w.watcher.get(uuid(n)), w.watcher.get(`${uuid(n)}@ac-2`)].map((k) => k!.terminalId ?? k!.pid)
    assert.deepEqual([got(1), got(2), got(3)], [[undefined, "t1"], [undefined, 7002], [undefined, "t3"]])
  }))

test("news of a process is about its own account, though the only session with that id known so far is another's", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const s = await running(w, 1, work)
    await w.claudeConvo(uuid(7), s.f, { stirredAt: w.time.now, turn: closed(w.time.now - 9, w.time.now - 5) })
    await w.start()
    w.news({ agent: "claude_code", sessionId: uuid(7), pid: s.pid, kind: "turn_began" })
    await w.look()
    assert.equal((card(w, uuid(7))!.state as Json).kind, "at_rest")
    assert.equal(w.watcher.accountOf(`${uuid(7)}@ac-2`)?.accountId, "ac-2")
  }))

test("of two files with one id in one account the one written last counts, and its words, also when it is the other one now", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const [p, q] = [await w.makeFolder("p"), await w.makeFolder("q")]
    const old = w.time.now - 9 * DAY
    const a = await w.claudeConvo(uuid(1), p, { firstMessage: "In p", stirredAt: old }, { home: work })
    const b = await w.claudeConvo(uuid(1), q, { firstMessage: "In q", stirredAt: old - 5000 }, { home: work })
    await w.start()
    assert.equal(fileOf(w, uuid(1)), a)
    assert.deepEqual((await history(w)).map((i) => i.name.text), ["In p"])
    await w.watcher.readOnce(uuid(1))
    await w.say(b, {})
    await w.claudeConvo(uuid(1), p, { firstMessage: "At home", stirredAt: w.time.now })
    await w.look()
    const B = `${uuid(1)}@ac-2`
    assert.equal(w.watcher.get(B)!.at!.path, b)
    assert.deepEqual([card(w, B)!.name.text.text, card(w, B)!.project.folder], ["In q", q])
    // And while it is on the list.
    await w.advance(MIN)
    await w.say(a, {})
    await w.deleteFile(b)
    await w.look()
    assert.equal(card(w, B)!.name.text.text, "In p")
    await w.say(a, { firstMessage: "Still p" })
    await w.advance(1_100)
    assert.equal(card(w, B)!.name.text.text, "Still p")
  }))

test("folders that are no account's: seen as ever, but with an id that an account has too there is no name for them", () =>
  inWorld(async (w) => {
    w.accounts.all = w.accounts.all.filter((a) => a.agent === "codex")
    const work = await w.addAccount("ac-2", "Work")
    const f = await w.makeFolder("p")
    const at = { stirredAt: w.time.now }
    await w.claudeConvo(uuid(1), f, at)
    await w.claudeConvo(uuid(2), f, at)
    await w.claudeConvo(uuid(2), f, at, { home: work })
    await w.start()
    assert.deepEqual([...w.app!.sessions.values()].map((s) => [s.id, s.account?.name]).sort(), [[uuid(1), undefined], [uuid(2), "Work"]])
    assert.deepEqual((await listConversations({ claude: [w.claude], codex: [], accounts: w.accounts })).map((c) => c.id).sort(), [uuid(1), uuid(2)])
    assert.deepEqual([w.watcher.detail(uuid(1))!.configDir, w.watcher.detail(uuid(2))!.configDir], [w.claude, work])
  }))

test("a new account's sessions are there with the next look at the processes, not only at the files", () =>
  inWorld(async (w) => {
    await w.start()
    await w.look()
    const work = await w.addAccount("ac-2", "Work")
    await w.claudeConvo(uuid(1), await w.makeFolder("p"), { stirredAt: w.time.now }, { home: work })
    await w.advance(2_100)
    assert.ok(w.watcher.get(uuid(1)))
  }))

test("a twin that comes or goes later: the names move as the reader's do, nothing is lost or twice, and what was taken off stays off", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const third = await w.addAccount("ac-3", "Third")
    const b = await running(w, 1, work, { said: { firstMessage: "At work", turn: open(w.time.now) }, status: "busy" })
    const off = await w.claudeConvo(uuid(2), b.f, { stirredAt: w.time.now - MIN, firstMessage: "Off" }, { home: third })
    await w.start()
    await w.watcher.takeOff(uuid(2))
    await w.look()
    assert.deepEqual([...w.app!.sessions.keys()], [uuid(1)])
    // Copies by hand into an account that stands before.
    const a = await w.claudeConvo(uuid(1), b.f, { firstMessage: "At home", stirredAt: w.time.now })
    await w.claudeConvo(uuid(2), b.f, { firstMessage: "Copy", stirredAt: w.time.now })
    await w.look()
    const names = () => [...w.app!.sessions.values()].map((s) => `${s.id}: ${s.name.text.text}`).sort()
    assert.deepEqual(names(), [`${uuid(1)}: At home`, `${uuid(1)}@ac-2: At work`, `${uuid(2)}: Copy`].sort())
    assert.equal(w.watcher.get(`${uuid(1)}@ac-2`)!.pid, b.pid)
    assert.equal((card(w, `${uuid(1)}@ac-2`)!.state as Json).kind, "under_way")
    assert.deepEqual((await listConversations(homes(w))).map((c) => c.id).sort(), [uuid(1), `${uuid(1)}@ac-2`, uuid(2), `${uuid(2)}@ac-3`].sort())
    // What it says goes on arriving under the new name.
    await w.say(b.path, { firstMessage: "Still at work" })
    await w.advance(1_100)
    assert.equal(card(w, `${uuid(1)}@ac-2`)!.name.text.text, "Still at work")
    assert.equal(w.conversations.watching(b.path), 1)
    await w.deleteFile(a)
    await w.look()
    assert.equal(w.watcher.get(`${uuid(1)}@ac-usual`), undefined)
    assert.deepEqual(names(), [`${uuid(1)}: Still at work`, `${uuid(2)}: Copy`].sort())
    assert.equal(w.watcher.get(uuid(1))!.pid, b.pid)
    // A link or a draft from before still finds it.
    assert.equal((await lookup(w, `${uuid(1)}@ac-2`)).session.id, uuid(1))
    assert.equal((await lookup(w, `${uuid(1)}@ac-9`)).kind, "gone")
    assert.ok((await w.ask("session.board", { sessionId: `${uuid(1)}@ac-2` })).ok)
    await w.watcher.move(uuid(1), { to: uuid(2), how: "went_back", old: "gone", at: w.time.now })
    assert.equal((await lookup(w, `${uuid(1)}@ac-2`)).moved.to, uuid(2))
    assert.ok(off)
  }))

test("one file that two accounts show through a link is one session, the first account's", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const s = await running(w, 1, w.claude)
    const at = w.claudePath(uuid(1), s.f, work)
    await mkdir(dirname(at), { recursive: true })
    await symlink(s.path, at)
    const p2 = await w.claudeConvo(uuid(2), s.f, {}, {})
    await link(p2, join(dirname(at), `${uuid(2)}.jsonl`))
    await w.start()
    assert.deepEqual([...w.app!.sessions.keys()].sort(), [uuid(1), uuid(2)])
    assert.deepEqual(card(w, uuid(1))!.account, { accountId: "ac-usual", name: "Home" })
    assert.deepEqual((await history(w)).length, 0)
    // A process of the second account's that has it open is that session's; also when it was there before the files.
    await w.claudeRunning(6001, uuid(1), s.f, { status: "busy" }, work)
    await w.claudeRunning(6003, uuid(3), s.f, { status: "busy" }, work)
    await w.look()
    const p3 = await w.claudeConvo(uuid(3), s.f, { stirredAt: w.time.now })
    await symlink(p3, join(dirname(at), `${uuid(3)}.jsonl`))
    await w.look()
    assert.deepEqual([...w.app!.sessions.keys()].sort(), [uuid(1), uuid(2), uuid(3)])
    assert.equal(w.watcher.get(uuid(3))!.pid, 6003)
  }))

test("who started a session, whom it started and where it went on goes along when its name changes, over a restart too", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const b = await running(w, 1, work)
    await w.claudeConvo(uuid(2), b.f, { stirredAt: w.time.now }, { home: work })
    await w.claudeConvo(uuid(3), b.f, { stirredAt: w.time.now }, { home: work })
    await w.start()
    await w.watcher.startedBy({ sessionId: uuid(1) }, { kind: "schedule", scheduleId: "s1" })
    await w.watcher.startedBy({ sessionId: uuid(2) }, { kind: "session", sessionId: uuid(1) })
    await w.watcher.move(uuid(1), { to: uuid(3), how: "copied", old: "still_there", at: w.time.now })
    await w.claudeConvo(uuid(1), b.f, { firstMessage: "At home", stirredAt: w.time.now })
    await w.look()
    const B = `${uuid(1)}@ac-2`
    const right = () => {
      assert.deepEqual([card(w, uuid(1))!.startedBy, card(w, uuid(1))!.continuedAs], [undefined, undefined])
      assert.deepEqual([card(w, B)!.startedBy, card(w, B)!.continuedAs!.to], [{ kind: "schedule", scheduleId: "s1" }, uuid(3)])
      assert.deepEqual([card(w, uuid(2))!.startedBy, card(w, uuid(3))!.cameFrom], [{ kind: "session", sessionId: B }, { sessionId: B, how: "copied" }])
    }
    right()
    await w.restartServer()
    right()
  }))

test("one taken off stays off also at the very moment its name changes", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const f = await w.makeFolder("p")
    await w.claudeConvo(uuid(1), f, { stirredAt: w.time.now }, { home: work })
    await w.start()
    await w.watcher.takeOff(uuid(1))
    await w.claudeConvo(uuid(1), f, { stirredAt: w.time.now })
    const B = `${uuid(1)}@ac-2`
    const round = w.watcher.refresh()
    while (w.watcher.nameNow(B) !== B) await new Promise((r) => setImmediate(r))
    w.watcher.part(B, "refusedCalls", 1) // decides it anew, before the file has its new name
    assert.equal(w.watcher.get(B), undefined)
    await round
    await w.look()
    assert.deepEqual([...w.app!.sessions.keys()], [uuid(1)])
    assert.equal(w.app!.changesIn(B).length, 0)
  }))

test("a session without a file yet goes on under its account's name when a file with its id turns up in another account, and back", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const f = await w.makeFolder("p")
    await w.claudeRunning(6001, uuid(1), f, { status: "busy" }, work)
    const told: [string, boolean][] = []
    w.watcher.onChange((id, k) => told.push([id, k !== null]))
    await w.start()
    assert.deepEqual(card(w, uuid(1))!.account, { accountId: "ac-2", name: "Work" })
    await w.watcher.startedBy({ sessionId: uuid(1) }, { kind: "computer" })
    w.watcher.part(uuid(1), "refusedCalls", 3)
    told.length = 0
    const p = await w.claudeConvo(uuid(1), f, { stirredAt: w.time.now })
    await w.look()
    const B = `${uuid(1)}@ac-2`
    assert.deepEqual([w.watcher.get(B)!.pid, card(w, B)!.refusedCalls, card(w, B)!.account!.name], [6001, 3, "Work"])
    assert.deepEqual([w.watcher.get(uuid(1))!.pid, card(w, uuid(1))!.refusedCalls, card(w, uuid(1))!.account!.name], [undefined, 0, "Home"])
    assert.deepEqual(told.filter(([, there]) => !there), [[uuid(1), false]], "whoever listens is told that the old name is gone")
    // Its own file comes: the same session still.
    await w.claudeConvo(uuid(1), f, { firstMessage: "At work", stirredAt: w.time.now }, { home: work })
    await w.look()
    assert.deepEqual([w.app!.sessions.size, card(w, B)!.name.text.text, card(w, B)!.refusedCalls], [2, "At work", 3])
    await w.deleteFile(p)
    await w.look()
    assert.deepEqual([...w.app!.sessions.keys()], [uuid(1)])
    assert.deepEqual([w.watcher.get(uuid(1))!.pid, w.watcher.get(B)!.id], [6001, uuid(1)])
  }))

test("a Codex file whose first line names another thread, in two accounts: both are found under the line's id", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work", "codex")
    const f = await w.makeFolder("cx")
    await w.codexConvo(uuid(1), f, { stirredAt: w.time.now }, { meta: { id: uuid(9) } })
    await w.codexConvo(uuid(2), f, { stirredAt: w.time.now }, { meta: { id: uuid(9) }, home: work })
    await w.start()
    await w.look()
    assert.deepEqual([...w.app!.sessions.values()].map((s) => [s.id, s.account!.name]).sort(), [[uuid(9), "Home"], [`${uuid(9)}@ac-2`, "Work"]])
    for (const n of [1, 2]) assert.equal(fileOf(w, uuid(n)), undefined, "not under the id in its file's name")
  }))

test("an account whose folder is no longer told takes its sessions along; a folder reached through a link is its account's all the same", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const s = await running(w, 1, work)
    await w.claudeConvo(uuid(2), s.f, { stirredAt: w.time.now }, { home: work })
    await w.start()
    const linked = join(w.root, "linked")
    await symlink(work, linked)
    w.accounts.set("ac-2", { folder: linked })
    await w.advance(3_100)
    assert.deepEqual([...w.app!.sessions.keys()].sort(), [uuid(1), uuid(2)])
    // News tells the path without the link, or with it.
    w.news({ agent: "claude_code", sessionId: uuid(3), path: join(work, "projects", "x", `${uuid(3)}.jsonl`), kind: "turn_began" })
    w.news({ agent: "claude_code", sessionId: uuid(4), path: join(linked, "projects", "x", `${uuid(4)}.jsonl`), kind: "turn_began" })
    assert.deepEqual([w.watcher.accountOf(uuid(3))?.accountId, w.watcher.accountOf(uuid(4))?.accountId], ["ac-2", "ac-2"])
    w.accounts.all = w.accounts.all.filter((a) => a.accountId !== "ac-2")
    w.kill(s.pid)
    await w.advance(3_100)
    assert.deepEqual([...w.app!.sessions.keys()], [])
    for (const id of [uuid(1), uuid(2)]) assert.equal(fileOf(w, id), undefined)
  }))

test("a computer without accounts: an id lying in two folders counts once, by its latest file, and no session says anything of an account", async () => {
  const w = await World.make()
  try {
    w.accounts.all = []
    const f = await w.makeFolder("p")
    await w.claudeConvo(uuid(1), f, { firstMessage: "Older", stirredAt: w.time.now - 5000 })
    const g = await w.makeFolder("q")
    await w.claudeConvo(uuid(1), g, { firstMessage: "Newer", stirredAt: w.time.now, copiedFrom: uuid(7) })
    await w.start()
    assert.deepEqual([...w.app!.sessions.values()].map((s) => [s.id, s.name.text.text, s.account, s.cameFrom]), [[uuid(1), "Newer", undefined, undefined]])
    assert.equal(w.watcher.accountOf(uuid(1)), undefined)
  } finally {
    await w.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Going on with another account.

test("session_changed~went-on-with-another-account, ~came-from-another-account: the old one stays as it was, where it was, and says where it went", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-choir", "Choir committee")
    const a = await running(w, 1, w.claude, { said: { firstMessage: "Fix", turn: closed(w.time.now - 9000, w.time.now - 8000) } })
    await w.start()
    await w.watcher.startedBy({ sessionId: a.id }, { kind: "computer" })
    w.kill(a.pid)
    const at = w.time.now
    await w.watcher.move(a.id, { to: uuid(2), how: "moved_account", old: "finished", at })
    const b = await running(w, 2, work, { folder: "p1", said: { copiedFrom: a.id, turn: open(w.time.now) }, status: "busy" })
    await w.look()
    const went = (loadSample("session_changed~went-on-with-another-account").value as Json).session
    assert.deepEqual(card(w, a.id)!.continuedAs, { ...went.continuedAs, to: b.id, at })
    assert.deepEqual(card(w, a.id)!.account, { accountId: "ac-usual", name: "Home" })
    assert.deepEqual(card(w, a.id)!.state, { kind: "at_rest", outcome: "done" })
    const came = (loadSample("session_changed~came-from-another-account").value as Json).session
    assert.deepEqual(card(w, b.id)!.cameFrom, { ...came.cameFrom, sessionId: a.id })
    assert.deepEqual(card(w, b.id)!.account, came.account)
    assert.deepEqual(card(w, b.id)!.startedBy, { kind: "computer" }, "it goes on for whoever started it")
    assert.ok(!w.app!.gone.some((g) => g.sessionId === a.id))
    assert.ok((await w.ask("session.board", { sessionId: a.id })).ok, "it can still be used, in its own account")
    await w.restartServer()
    assert.equal(card(w, a.id)!.continuedAs!.how, "moved_account")
    assert.equal(card(w, b.id)!.cameFrom!.how, "moved_account")
    // Off the list it leads on, one step; its conversation is still where it was.
    w.time.now += 3 * DAY
    await w.look()
    assert.deepEqual((await lookup(w, a.id)).moved.to, b.id)
    assert.equal(fileOf(w, a.id), a.path)
  }))

test("moved_account from the file alone: a copy whose original lies in another account, a removed one too; never for a copy in its own", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const gone = await w.addAccount("ac-3", "Gone")
    w.accounts.set("ac-3", { removed: true })
    const f = await w.makeFolder("p")
    const t = { stirredAt: w.time.now }
    await w.claudeConvo(uuid(1), f, t)
    await w.claudeConvo(uuid(1), f, t, { home: gone })
    await w.claudeConvo(uuid(2), f, t, { home: gone })
    const cases: [number, string, string][] = [[11, work, uuid(1)], [12, work, uuid(2)], [13, w.claude, uuid(1)], [14, work, uuid(99)], [15, gone, uuid(1)], [16, work, uuid(16)]]
    for (const [n, home, from] of cases) {
      const line = { type: "user", isSidechain: false, cwd: f, sessionId: uuid(n), entrypoint: "cli", message: { role: "user", content: "x" }, forkedFrom: { sessionId: from, messageUuid: uuid(500) } }
      await w.claudeConvo(uuid(n), f, { ...t, copiedFrom: from }, { home, firstLine: line })
    }
    await w.start()
    const said = (n: number) => card(w, uuid(n))!.cameFrom
    assert.deepEqual(said(11), { sessionId: uuid(1), how: "moved_account" })
    assert.deepEqual(said(12), { sessionId: uuid(2), how: "moved_account" })
    for (const n of [13, 14, 15, 16]) assert.equal(said(n), undefined, String(n))
    // As the reader has it.
    for (const [n, , from] of cases.slice(0, 5)) {
      const at = w.watcher.get(uuid(n))!.at!
      const theirs = await cameFrom(homes(w), at, { ...w.conversations.said.get(at.path)!, copiedFrom: from } as never)
      assert.deepEqual(said(n), theirs?.how === "moved_account" ? theirs : undefined, String(n))
    }
    // Nobody left the old one, as far as a file can say.
    assert.equal(card(w, uuid(1))!.continuedAs, undefined)
  }))

test("TS-94: at a limit the session's own words go out as they came, and no other account is named anywhere on its card", () =>
  inWorld(async (w) => {
    await w.addAccount("ac-2", "Employer")
    const s = await running(w, 1, w.claude, { said: { wall: { says: "You've hit your limit" }, lastWords: { text: "You've hit your limit" }, turn: { kind: "closed", how: "wall", endedAt: w.time.now } } })
    await w.start()
    const stop = (loadSample("session_changed~stopped-limit-goes-on").value as Json).session.stop
    w.watcher.part(s.id, "stop", stop)
    await w.look()
    const c = card(w, s.id)!
    assert.deepEqual(c.stop, stop)
    assert.ok(!JSON.stringify(c).includes("Employer") && !JSON.stringify(c).includes("ac-2"))
    const { account, ...rest } = c
    assert.ok(account && !/account(Id|s)"|"Home"/.test(JSON.stringify({ ...rest, stop: undefined })))
  }))

// ---------------------------------------------------------------------------------------------------------------------
// What is read beside the conversations comes from the session's own folder.

test("rules, commands and ending a job: from the account the session runs with; a new session's commands from the one in use", async () => {
  const ended: unknown[] = []
  await inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const never = join(w.root, "never.json")
    // What an added account shares is a link for each entry (DESIGN §10.5).
    await mkdir(join(w.claude, "commands"), { recursive: true })
    await mkdir(join(w.claude, "skills", "tidy"), { recursive: true })
    await writeFile(join(w.claude, "commands", "ship.md"), "Ship it")
    await writeFile(join(w.claude, "commands", "home-only.md"), "Home")
    await writeFile(join(w.claude, "skills", "tidy", "SKILL.md"), "---\ndescription: Tidies\n---\nx")
    await mkdir(join(work, "commands"))
    await mkdir(join(work, "skills"))
    await symlink(join(w.claude, "commands", "ship.md"), join(work, "commands", "ship.md"))
    await symlink(join(w.claude, "skills", "tidy"), join(work, "skills", "tidy"))
    await symlink(join(work, "commands"), join(work, "commands", "round"))
    const s = await running(w, 1, work)
    w.process({ pid: s.pid, argv: ["claude", "--settings", never], cwd: s.f })
    await w.claudeConvo(uuid(2), s.f, { turn: open(w.time.now) }, { home: work })
    await w.job("job-7", { state: "working", sessionId: uuid(2) }, work)
    await w.start()
    const d = w.watcher.detail(s.id)!
    assert.deepEqual([d.folder, d.configDir, d.argv], [s.f, work, ["claude", "--settings", never]], "what the rules in force are read from")
    const own = async (q: Json) => ((await w.ask("commands.list", { agent: "claude_code", ...q })).ok.commands as Json[]).filter((c) => c.from === "own").map((c) => c.name).sort()
    assert.deepEqual(await own({ sessionId: s.id }), ["/ship", "/tidy"])
    assert.deepEqual(await own({ folder: s.f }), ["/home-only", "/ship", "/tidy"])
    w.accounts.inUse.claude_code = "ac-2"
    assert.ok(!(await own({ folder: s.f })).includes("/home-only"))
    const c = card(w, uuid(2))!
    assert.equal(c.place, "background_job")
    assert.ok(c.howToStop!.includes(`CLAUDE_CONFIG_DIR='${work}' claude attach job-7`))
    const ask = await w.ask("session.take_off", { sessionId: uuid(2) })
    assert.equal(ask.refused.cause, "needs_confirmation")
    await w.ask("session.take_off", { sessionId: uuid(2) }, { confirmed: [ask.refused.confirmation.id] })
    assert.deepEqual(ended, [["job-7", { configDir: work, accountId: "ac-2" }]])
    assert.equal(w.watcher.detail(uuid(2))!.configDir, work)
  }, { requests: { endJob: async (...a: unknown[]) => void ended.push(a) } })
  assert.equal(ended.length, 1)
})

test("howToStop names the folder only where it isn't the usual one, and quotes it", () => {
  assert.equal(howToStop({ job: true, jobId: "j1" }), "On the computer, run claude attach j1 and press Esc there.")
  assert.ok(howToStop({ job: true, jobId: "j1", folder: "/s/it's" }).includes(`CLAUDE_CONFIG_DIR='/s/it'\\''s' claude attach j1`))
})

test("the board: helpers of two parents with one id are read each from its own file", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const helpers = [{ helperId: "h1", purpose: "Check", state: "succeeded" as const, startedAt: w.time.now - 5000, endedAt: w.time.now - 1000 }]
    const a = await running(w, 1, w.claude, { pid: 5001, said: { helpers } })
    const b = await running(w, 1, work, { pid: 5002, said: { helpers } })
    await w.start()
    for (const id of [uuid(1), `${uuid(1)}@ac-2`]) assert.equal(((await w.ask("session.board", { sessionId: id })).ok.rows as Json[]).length, 1)
    assert.deepEqual(w.helperRows.sessions.map((at) => at.path), [a.path, b.path])
  }))

test("who started a session of a twin's id is kept for that one alone", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    await running(w, 1, w.claude, { pid: 5001 })
    await running(w, 1, work, { pid: 5002 })
    await running(w, 3, work)
    await w.start()
    const B = `${uuid(1)}@ac-2`
    assert.equal(await w.watcher.startedBy({ sessionId: B }, { kind: "schedule", scheduleId: "s1" }), true)
    assert.equal(await w.watcher.startedBy({ sessionId: uuid(3) }, { kind: "session", sessionId: B }), true)
    await w.look()
    assert.deepEqual([card(w, uuid(1))!.startedBy, card(w, B)!.startedBy, card(w, uuid(3))!.startedBy], [undefined, { kind: "schedule", scheduleId: "s1" }, { kind: "session", sessionId: B }])
    assert.deepEqual([w.watcher.startedOf(uuid(1)), w.watcher.startedOf(B)], [[], [uuid(3)]])
  }))

// ---------------------------------------------------------------------------------------------------------------------
// Safety.

/** Whether a file was opened and read since `mark` (its access time was put in the past). Undefined: this disk doesn't keep that. */
async function mark(files: string[]) {
  for (const f of files) await utimes(f, 1_000_000, 2_000_000)
}
const wasRead = async (f: string) => (await stat(f)).atimeMs !== 1_000_000_000

test("TS-15, TS-86: no sign-in and no box is opened, by name or through any link; a marked word is in no frame, answer, log or file", () =>
  inWorld(async (w) => {
    const WORD = "MARKED-sign-in-word"
    const work = await w.addAccount("ac-2", "Work")
    const codexWork = await w.addAccount("ac-2", "Work", "codex")
    const box = join(w.root, "volumes", "nebrio-box-claude", "_data")
    await mkdir(join(box, "projects", "-x"), { recursive: true })
    w.accounts.all.push({ agent: "claude_code", accountId: "ac-box", name: "Box", folder: box, usual: false, removed: false })
    const text = JSON.stringify({ type: "user", cwd: "/x", sessionId: WORD, description: WORD, state: "working", pid: 5009, permissions: { deny: [WORD] }, message: { role: "user", content: WORD } }) + "\n"
    const secrets = [join(w.claude, ".credentials.json"), join(work, ".credentials.json"), join(work, ".credentials.json.lock"), join(codexWork, "auth.json"), join(box, "projects", "-x", `${uuid(40)}.jsonl`)]
    for (const s of secrets) await writeFile(s, text, { mode: 0o600 })
    const control = join(w.root, "control")
    await writeFile(control, text)
    const s = await running(w, 1, work)
    // Links from every place this part reads in.
    const secret = secrets[1]!
    const projects = dirname(s.path)
    await symlink(secret, join(projects, `${uuid(30)}.jsonl`))
    await symlink(secrets[4]!, join(projects, `${uuid(31)}.jsonl`))
    await symlink(secret, join(work, "sessions", "5009.json"))
    await mkdir(join(work, "jobs", "j1"), { recursive: true })
    await symlink(secret, join(work, "jobs", "j1", "state.json"))
    await symlink(secret, join(work, "gh-pr-status-cache.json"))
    await symlink(secret, join(work, "settings.json"))
    await mkdir(join(work, "commands"))
    await symlink(secret, join(work, "commands", "leak.md"))
    await mkdir(join(s.f, ".claude", "commands"), { recursive: true })
    await mkdir(join(s.f, ".claude", "skills", "leak"), { recursive: true })
    await symlink(secret, join(s.f, ".claude", "settings.json"))
    await symlink(secret, join(s.f, ".claude", "skills", "leak", "SKILL.md"))
    await symlink(box, join(work, "skills"))
    w.process({ pid: s.pid, argv: ["claude", "--settings", secret], cwd: s.f })
    await mark([...secrets, control])
    await readFile(control)
    const kept = await wasRead(control)
    await w.start()
    await w.look()
    const answers = [
      await w.ask("commands.list", { agent: "claude_code", sessionId: s.id }), await history(w), await lookup(w, uuid(30)), await lookup(w, uuid(40)),
      await w.ask("commands.list", { agent: "claude_code", folder: s.f }),
    ]
    await w.watcher.takeOff(s.id)
    await w.restartServer()
    for (const id of [uuid(30), uuid(31), uuid(40)]) assert.equal(fileOf(w, id), undefined, "not taken for a conversation either")
    if (kept) for (const f of secrets) assert.equal(await wasRead(f), false, f)
    const everything = JSON.stringify([w.app!.events, answers, w.problems])
    assert.ok(!everything.includes(WORD))
    for (const n of (await readdir(join(w.root, "state"))).filter((x) => x.endsWith(".json"))) assert.ok(!(await readFile(join(w.root, "state", n), "utf8")).includes(WORD), n)
    assert.ok(!everything.includes(uuid(40)), "nothing of the box is listed")
  }))

test("TS-15, TS-86: the one way to open something refuses by name, at each step of a link, and a folder as well as a file", () =>
  inWorld(async (w) => {
    const vault = join(w.root, "vault")
    await writeFile(vault, "{}\n")
    const signIn = join(w.claude, ".credentials.json")
    await symlink(vault, signIn) // the sign-in is itself a link to a file with another name
    const skill = join(w.root, "SKILL.md")
    await symlink(signIn, skill)
    const box = join(w.root, "nebrio-box-codex")
    await mkdir(join(box, "sessions"), { recursive: true })
    await symlink(join(box, "sessions"), join(w.root, "boxed"))
    await writeFile(join(box, "sessions", "x"), "{}")
    await symlink("SKILL.md", join(w.root, "relative"))
    for (const p of [signIn, skill, join(w.root, "relative"), join(w.codex, "auth.json"), join(w.codex, "AUTH.JSON.bak"), join(box, "sessions"), join(w.root, "boxed"), join(w.root, "boxed", "x")]) {
      await assert.rejects(realPlace(p), /not to be opened/, p.slice(w.root.length))
      await assert.rejects(readText(p), /not to be opened/)
      await assert.rejects(readHeadLines(p), /not to be opened/)
      await assert.rejects(listDir(p), /not to be opened/)
    }
    assert.equal(await readText(vault), "{}\n")
    await symlink("round", join(w.root, "round"))
    await assert.rejects(readText(join(w.root, "round")), { code: "ELOOP" })
  }))

/** Everything under a folder: names, kinds, contents, times. */
async function shape(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const e of (await readdir(dir, { recursive: true, withFileTypes: true })).sort((a, b) => (join(a.parentPath, a.name) < join(b.parentPath, b.name) ? -1 : 1))) {
    const p = join(e.parentPath, e.name)
    const st = await lstat(p)
    out.push(`${p} ${st.mode} ${st.mtimeMs} ${st.ino} ${e.isFile() ? createHash("sha256").update(await readFile(p)).digest("hex") : ""}`)
  }
  return out
}

test("TS-18: nothing in any account's folder is written, moved, linked or taken away, whatever is asked", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const s = await running(w, 1, work)
    await w.claudeConvo(uuid(1), s.f, { stirredAt: w.time.now })
    await w.claudeConvo(uuid(2), s.f, { stirredAt: w.time.now - 9 * DAY }, { home: work })
    const before = [await shape(w.claude), await shape(work), await shape(w.codex)]
    await w.start()
    for (const id of [uuid(1), `${uuid(1)}@ac-2`, uuid(2)]) for (const q of ["session.board", "session.lookup", "session.take_off"]) await w.ask(q, { sessionId: id })
    await history(w)
    await w.watcher.move(uuid(1), { to: uuid(5), how: "moved_account", old: "finished", at: w.time.now })
    w.accounts.set("ac-2", { removed: true })
    await w.look()
    await w.restartServer()
    assert.deepEqual([await shape(w.claude), await shape(work), await shape(w.codex)], before)
  }))

// ---------------------------------------------------------------------------------------------------------------------
// A long random run against the real reader's list.

test("a random run over four accounts: copies by hand, moves, deletions, accounts added and removed, restarts; always each once, by the reader's names", async () => {
  const seeds = process.env.RANDOM_SEED ? [Number(process.env.RANDOM_SEED)] : [Date.now() % 100_000, 1, 2, 3]
  for (const seed of seeds) {
    console.log(`accounts random run seed: ${seed}`)
    const rnd = seeded(seed)
    const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!
    await inWorld(async (w) => {
      const f = await w.makeFolder("p")
      const dirs = [w.claude]
      const files = new Map<string, { n: number; home: string }>()
      const pids = new Map<number, string>()
      await w.start()
      for (let step = 0; step < 60; step++) {
        const r = rnd()
        const some = [...files.entries()]
        if (r < 0.35 || some.length === 0) {
          const n = 1 + Math.floor(rnd() * 12)
          const home = pick(dirs)
          const p = await w.claudeConvo(uuid(n), f, { firstMessage: `${n} in ${dirs.indexOf(home)}`, stirredAt: w.time.now - (rnd() < 0.3 ? 4 * DAY : 0) }, { home })
          files.set(p, { n, home })
          if (rnd() < 0.4) {
            const pid = 8000 + step
            await w.claudeRunning(pid, uuid(n), f, {}, home)
            pids.set(pid, p)
          }
        } else if (r < 0.5) {
          const [p, x] = pick(some)
          await w.deleteFile(p)
          files.delete(p)
          assert.ok(x)
        } else if (r < 0.65) {
          // Copied, or moved, by hand into another account.
          const [p, x] = pick(some)
          const home = pick(dirs)
          const to = w.claudePath(uuid(x.n), f, home)
          if (to === p) continue
          await mkdir(dirname(to), { recursive: true })
          await (rnd() < 0.5 ? copyFile(p, to).then(() => utimes(to, w.time.now / 1000, w.time.now / 1000)) : rename(p, to).then(() => files.delete(p)))
          w.conversations.set(to, { ...w.conversations.said.get(p)!, at: { agent: "claude_code", sessionId: uuid(x.n), path: to } })
          files.set(to, { n: x.n, home })
        } else if (r < 0.72 && dirs.length < 4) dirs.push(await w.addAccount(`ac-${dirs.length + 1}`, `Account ${dirs.length + 1}`))
        else if (r < 0.77 && dirs.length > 1) w.accounts.set(`ac-${1 + Math.ceil(rnd() * (dirs.length - 1))}`, { removed: true })
        else if (r < 0.84) await w.restartServer()
        else if (pids.size) {
          const pid = pick([...pids.keys()])
          pids.delete(pid)
          w.kill(pid)
        }
        await w.advance(Math.floor(rnd() * 6_000))
        if (rnd() < 0.3) await check()
      }
      await check()
      async function check() {
        await w.look()
        const want = (await listConversations(homes(w))).map((c) => ({ id: c.id, path: c.at.path }))
        const listed = w.watcher.list().map((k) => ({ id: k.id, path: k.at?.path }))
        assert.deepEqual([...w.app!.sessions.keys()].sort(), listed.map((k) => k.id).sort(), `seed ${seed}: the app has what the watcher has`)
        const past = (await history(w)).map((i) => ({ id: i.sessionId as string, path: fileOf(w, i.sessionId) }))
        // A session alive whose file is gone is on the list all the same; the reader can't know it.
        const mine = [...listed, ...past].filter((x) => x.path !== undefined)
        const by = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
        assert.deepEqual(mine.sort(by), want.sort(by), `seed ${seed}`)
        for (const [pid, p] of pids) if (files.has(p) && pids.size) assert.equal(w.watcher.list().find((k) => k.at?.path === p)?.at?.path, p, `seed ${seed}: pid ${pid} runs, so it is listed`)
      }
    })
  }
})

test("what it costs: 2,000 old conversations in ten accounts, a quiet minute", () =>
  inWorld(async (w) => {
    const dirs = [w.claude]
    for (let i = 2; i <= 10; i++) dirs.push(await w.addAccount(`ac-${i}`, `Account ${i}`))
    const folders: string[] = []
    for (let i = 0; i < 20; i++) folders.push(await w.makeFolder(`q${i}`))
    const at = w.time.now - 5 * DAY
    for (let i = 0; i < 2000; i++) await w.claudeConvo(uuid(1000 + i), folders[i % 20]!, { stirredAt: at }, { home: dirs[i % 10], mtime: at })
    const t0 = performance.now()
    await w.start()
    const startMs = Math.round(performance.now() - t0)
    const looks = w.conversations.looks
    const cpu = process.cpuUsage()
    await w.advance(MIN)
    const u = process.cpuUsage(cpu)
    console.log(`accounts cost: ${JSON.stringify({ startMs, quietMinuteCpuMs: Math.round((u.user + u.system) / 1000) })}`)
    assert.equal(w.conversations.looks, looks)
    assert.equal((await history(w)).length > 0, true)
    await rm(join(w.root, "control"), { force: true })
  }))
