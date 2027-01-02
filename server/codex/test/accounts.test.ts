/**
 * Codex's accounts, each a folder of Codex's own, and one place for each folder's servers. The accounts are a stand-in; Codex is made up, one for each
 * folder.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { CodexAccounts, CodexRefused, createSetup, startRefusal, type AccountsPort, type StartOrder } from "../src/index.ts"
import { accountSaid } from "../src/codex/accounts.ts"
import { realRunner } from "../src/codex/run.ts"
import { writeRefusedAnswer } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { LIMIT, PROGRAM, removeDir, rig, sent, sleep, tempDir, until } from "./kit.ts"
import { COVERS_NOTHING, FINE, Kept } from "./setup-stand-ins.ts"
import { TEXTS } from "./texts.ts"
import { HOME, many, WORK, type Many } from "./many.ts"

const closing: (() => Promise<void>)[] = []
after(async () => {
  for (const c of closing.reverse()) await c()
})
async function make(...a: Parameters<typeof many>): Promise<Many> {
  const m = await many(...a)
  closing.push(() => m.close())
  return m
}
const SHARED = { world: { daemon: true } }
const begin = (m: Many, o: Partial<StartOrder> = {}) => m.codex.start({ folder: m.folder, caution: "ask", showInTerminal: false, ...o }).then((s) => s.sessionId)
const under = (m: Many, id: string) => m.computer.all().flatMap((w) => w.store.threads.get(id)?.ranUnder ?? [])
async function say(m: Many, id: string, words = "hello"): Promise<void> {
  const n = m.watcher.count(id, "turn_ended")
  assert.equal((await m.codex.send(id, words, [])).outcome, "done")
  await until(() => m.watcher.count(id, "turn_ended") === n + 1, 30_000, "turn end")
}
const running = (m: Many, folder: string) => m.computer.at(folder).privates.filter((p) => !p.child.killed).length
const refused = (why: CodexRefused["why"]) => (e: unknown) => e instanceof CodexRefused && e.why === why

test("T-3.1 T-13.1 for Codex: a new session runs with the account in use, in its own folder; the usual one is meant by not naming a folder", LIMIT, async () => {
  const m = await make("acnew")
  const first = await begin(m)
  const work = await m.add("Work", WORK)
  const still = await begin(m)
  m.accounts.use(work)
  const next = await begin(m)
  for (const id of [first, still, next]) await say(m, id)
  assert.deepEqual([under(m, first), under(m, still), under(m, next)], [[HOME], [HOME], [WORK]])
  assert.deepEqual([m.codex.accountOf(first), m.codex.accountOf(next)], ["ac-usual", work])
  assert.ok(m.computer.usual.envs.every((e) => !("CODEX_HOME" in e)))
  assert.ok(m.computer.at(m.folderOf(work)).envs.every((e) => e.CODEX_HOME === m.folderOf(work)))
  assert.equal(m.codex.servesFolder(), m.folderOf(work))
  m.accounts.use("ac-usual")
  assert.equal(m.codex.servesFolder(), undefined)
})

test("T-3.2 T-13.1 for Codex: using another account moves nobody: a waiting session, one at work and an open ask stay with theirs until their end", LIMIT, async () => {
  const m = await make("acstay")
  const [idle, busy, asking] = [await begin(m), await begin(m), await begin(m)]
  await say(m, idle)
  await m.codex.send(busy, "count slowly", [])
  await m.codex.send(asking, "pick fruit", [])
  const ask = await m.desk.next(0)
  const work = await m.add("Work", WORK)
  m.accounts.use(work)
  await say(m, await begin(m))
  const usual = m.computer.usual.privates[0]!
  assert.deepEqual([usual.child.killed, sent(usual.s, "thread/unsubscribe").length, sent(usual.s, "turn/interrupt").length], [false, 0, 0])
  ask.answer({ kind: "allow" })
  assert.deepEqual(await m.codex.send(busy, "that's enough", []), { outcome: "done", queued: true })
  await until(() => m.watcher.count(asking, "turn_ended") === 1 && m.watcher.count(busy, "turn_ended") === 1)
  for (const id of [idle, busy, asking]) await say(m, id)
  assert.deepEqual([under(m, idle), under(m, busy), under(m, asking)], [[HOME, HOME], [HOME, HOME], [HOME, HOME]])
  assert.equal(m.desk.asks.length, 1)
  // With the last of them gone, nothing is left running for an account nobody uses.
  for (const id of [idle, busy, asking]) await m.codex.end(id)
  await until(() => running(m, path.join(m.dir, "home/.codex")) === 0, 30_000, "the old server ended")
  assert.equal(running(m, m.folderOf(work)), 1)
})

test("a session restarted or picked up goes on with its own account, though another is in use; a copy stays there too; from a record without one it is the usual", LIMIT, async () => {
  const m = await make("acback")
  const work = await m.add("Work", WORK)
  const id = await begin(m, { accountId: work })
  await say(m, id)
  assert.equal(await begin(m, { pickUp: id, accountId: work }), id)
  await m.codex.end(id)
  assert.equal(await begin(m, { pickUp: id }), id)
  const copy = await begin(m, { branchOf: { sessionId: id } })
  await say(m, copy)
  await say(m, id)
  assert.deepEqual([under(m, id), under(m, copy), m.codex.accountOf(copy)], [[WORK, WORK], [WORK], work])

  const old = await begin(m)
  await say(m, old)
  m.accounts.use(work)
  // Another life of the server knows nothing but what the record says.
  const usual = m.computer.usual.store.threads.get(old)!
  await m.codex.end(old)
  const n = await make("acback2")
  n.computer.usual.store.threads.set(old, usual)
  n.accounts.use(await n.add("Work", WORK))
  await begin(n, { pickUp: old })
  assert.equal(n.codex.accountOf(old), "ac-usual")
})

test("a copy of a session that runs stays with its account, though nobody names it and another is in use", LIMIT, async () => {
  const m = await make("accopy")
  const work = await m.add("Work", WORK)
  const id = await begin(m, { accountId: work })
  await say(m, id)
  const copy = await begin(m, { branchOf: { sessionId: id } })
  await say(m, copy)
  assert.deepEqual([m.codex.accountOf(copy), under(m, copy)], [work, [WORK]])
})

test("a session just being begun with an account that isn't in use isn't cut off when another one ends meanwhile", LIMIT, async () => {
  const m = await make("acbegin")
  const work = await m.add("Work", WORK)
  const other = await begin(m)
  const id = await begin(m, { accountId: work })
  const w = m.computer.at(m.folderOf(work))
  const s = w.privates.at(-1)!.s
  await m.codex.end(id)
  await until(() => running(m, m.folderOf(work)) === 0)
  w.o.standIn = { ...w.o.standIn, delayMs: 80 }
  const beginning = begin(m, { accountId: work })
  await until(() => w.privates.at(-1)!.s !== s && sent(w.privates.at(-1)!.s, "thread/start").length === 1)
  await m.codex.end(other)
  await say(m, await beginning)
})

test("TS-18: a session is never opened again under another account than its own: that is refused, held or not, and nothing is asked of either Codex", LIMIT, async () => {
  const m = await make("acother")
  const work = await m.add("Work", WORK)
  const id = await begin(m)
  await say(m, id)
  await assert.rejects(begin(m, { pickUp: id, accountId: work }), refused("refused"))
  await m.codex.end(id)
  await assert.rejects(begin(m, { pickUp: id, accountId: work }), refused("refused"))
  await assert.rejects(begin(m, { branchOf: { sessionId: id }, accountId: work }), refused("refused"))
  assert.ok(m.computer.at(m.folderOf(work)).privates.every((p) => sent(p.s, "thread/resume").length === 0 && sent(p.s, "thread/fork").length === 0))
})

test("`session.pick_up.answer~account-gone`: a removed account is refused in the contract's words, and no other is taken for it", LIMIT, async () => {
  const m = await make("acgone")
  const work = await m.add("Work", WORK)
  await m.accounts.remove(work)
  assert.deepEqual(m.computer.at(m.folderOf(work)).runs.filter((w) => w[0] === "logout"), [["logout"]])
  const e = await begin(m, { pickUp: "01a275e4-9999-7000-8000-00000000beef", accountId: work }).then(() => undefined, (x: CodexRefused) => x)
  const sample = loadSample("session.pick_up.answer~account-gone").value as Parameters<typeof writeRefusedAnswer>[0]
  assert.deepEqual(startRefusal(e!), sample.refused)
  assert.deepEqual(JSON.parse(writeRefusedAnswer({ ...sample, refused: startRefusal(e!)! })), sample)
  assert.equal(m.computer.usual.privates.filter((p) => sent(p.s, "thread/resume").length).length, 0)
})

test("TS-18: signing out is Codex's own command with the account's folder; whether it worked is what Codex says afterwards", LIMIT, async () => {
  const m = await make("acout")
  const work = await m.add("Work", WORK)
  const env = { CODEX_HOME: m.folderOf(work) }
  const w = m.computer.at(m.folderOf(work))
  w.staysSignedIn = true
  await m.words.signOut(env, 2_000)
  assert.equal((await m.words.ask(env, 2_000)).kind, "signed_in")
  w.staysSignedIn = false
  await m.words.signOut(env, 2_000)
  assert.equal((await m.words.ask(env, 2_000)).kind, "signed_out")
  assert.deepEqual([m.computer.usual.account, m.computer.usual.runs.filter((r) => r[0] === "logout").length], [HOME, 0])
})

test("going on with another account is a new session there, from the old one's file; the old one stays as it is, where it is", LIMIT, async () => {
  const m = await make("acgoon")
  const work = await m.add("Work", WORK)
  const id = await begin(m)
  await say(m, id)
  const old = m.computer.usual.store.threads.get(id)!
  const before = structuredClone(old)
  const { sessionId: next } = await m.codex.proceedWith({ folder: m.folder, caution: "ask", showInTerminal: false, accountId: work, from: { sessionId: id, file: old.path } })
  assert.notEqual(next, id)
  await say(m, next)
  assert.deepEqual([under(m, next), m.codex.accountOf(next), m.codex.accountOf(id)], [[WORK], work, "ac-usual"])
  assert.deepEqual(old, before)
  const [fork] = sent(m.computer.at(m.folderOf(work)).privates.at(-1)!.s, "thread/fork")
  assert.deepEqual([fork!.path, fork!.sandbox], [old.path, "read-only"])
  await say(m, id)
  assert.deepEqual(under(m, id), [HOME, HOME])
})

test("a Codex that can't go on from a file, or that opens the old conversation itself, says hand over, and nothing goes on", LIMIT, async () => {
  const m = await make("acgoon2", { forkByPath: false })
  const work = await m.add("Work", WORK)
  const id = await begin(m)
  await say(m, id)
  const file = m.computer.usual.store.threads.get(id)!.path
  const go = (from: { sessionId: string; file: string }) => m.codex.proceedWith({ folder: m.folder, caution: "ask", showInTerminal: false, accountId: work, from })
  await assert.rejects(go({ sessionId: id, file }), refused("hand_over"))
  assert.equal(m.watcher.heard.filter((n) => n.kind === "began").length, 1)

  const q = await make("acgoon3")
  const w2 = await q.add("Work", WORK)
  const same = await begin(q)
  await say(q, same)
  const t = q.computer.usual.store.threads.get(same)!
  // A Codex that takes it for picking up, and would write into the old file.
  const w = q.computer.at(q.folderOf(w2))
  // Only a conversation's file is ever named to Codex.
  for (const file of [path.join(q.dir, "home/.codex/auth.json"), "sessions/x.jsonl", ""]) await assert.rejects(q.codex.proceedWith({ folder: q.folder, caution: "ask", showInTerminal: false, accountId: w2, from: { sessionId: same, file } }), refused("hand_over"))
  assert.equal(w.privates.flatMap((p) => sent(p.s, "thread/fork")).length, 0)
  w.o.standIn = { ...w.o.standIn, forkKeepsFile: true }
  await assert.rejects(q.codex.proceedWith({ folder: q.folder, caution: "ask", showInTerminal: false, accountId: w2, from: { sessionId: same, file: t.path } }), refused("hand_over"))
  assert.equal(sent(w.privates.at(-1)!.s, "thread/unsubscribe").length, 1)
  assert.equal(q.watcher.heard.filter((n) => n.kind === "began").length, 1)
})

test("TS-20 T-13.4: a limit, a sign-in that has ended and a start at a set time leave the account in use as it is, and nobody is moved", LIMIT, async () => {
  const m = await make("aclimit")
  const work = await m.add("Work", WORK)
  const id = await begin(m)
  await m.codex.send(id, "hit wall", [])
  await until(() => m.watcher.count(id, "turn_ended") === 1)
  assert.equal(m.watcher.kinds(id).at(-1), "turn_ended:wall")
  await m.accounts.look()
  assert.equal(m.accounts.inUse(), "ac-usual")
  m.computer.usual.account = null
  await m.accounts.look()
  const next = await begin(m)
  fs.writeFileSync(path.join(m.dir, "home/.codex/config.toml"), `[projects."${m.folder}"]\ntrust_level = "trusted"\n`)
  const timed = (await m.codex.startUnattended({ folder: m.folder, caution: "ask", showInTerminal: false })).sessionId
  assert.deepEqual([m.codex.accountOf(id), m.codex.accountOf(next), m.codex.accountOf(timed)], ["ac-usual", "ac-usual", "ac-usual"])
  assert.equal(m.computer.at(m.folderOf(work)).privates.flatMap((p) => sent(p.s, "thread/start")).length, 0)
  const asked = m.computer.all().flatMap((w) => w.privates).flatMap((p) => p.s.allConns).flatMap((c) => c.received).map((x) => String(x.method))
  assert.deepEqual(asked.filter((x) => /^account|login|logout/i.test(x) && x !== "account/read"), [])
})

test("a start at a set time takes the account in use at that moment for all of it, its trust too, though another is used while it begins", LIMIT, async () => {
  const m = await make("actimed")
  const work = await m.add("Work", WORK)
  const trust = `[projects."${m.folder}"]\ntrust_level = "trusted"\n`
  fs.writeFileSync(path.join(m.folderOf(work), "config.toml"), trust)
  const o = { folder: m.folder, caution: "ask" as const, showInTerminal: false }
  // The usual folder doesn't trust it, whatever the other does.
  await assert.rejects(m.codex.startUnattended(o), refused("would_ask"))
  m.accounts.use(work)
  assert.equal(m.codex.wouldAsk(m.folder), null)
  m.computer.at(m.folderOf(work)).o.standIn = { ...m.computer.at(m.folderOf(work)).o.standIn, delayMs: 40 }
  const starting = m.codex.startUnattended(o)
  m.accounts.use("ac-usual")
  assert.equal(m.codex.accountOf((await starting).sessionId), work)
})

test("TS-17 TS-15: whose it is is what Codex answers, the address covered in half where it is read; no answer is not known, never signed out", LIMIT, async () => {
  const m = await make("acask")
  assert.deepEqual(await m.words.ask({}, 2_000), { kind: "signed_in", whose: "p…a@orchard.example", plan: "Plus" })
  m.computer.usual.account = null
  assert.deepEqual(await m.words.ask({}, 2_000), { kind: "signed_out" })
  m.computer.usual.o.standIn = { ...m.computer.usual.o.standIn, accountIs: { type: "apiKey" } }
  assert.deepEqual(await m.words.ask({}, 2_000), { kind: "signed_in" })
  m.computer.usual.o.standIn = { ...m.computer.usual.o.standIn, delayMs: 5_000 }
  const t = Date.now()
  assert.deepEqual(await m.words.ask({}, 1_000), { kind: "not_known", says: "Codex didn't answer in 1 second." })
  assert.ok(Date.now() - t < 3_000)
  // Each was asked of a Codex of its own, and none is left. Never asked to renew.
  await until(() => m.computer.usual.privates.every((p) => p.child.killed))
  for (const p of m.computer.usual.privates) for (const x of sent(p.s, "account/read")) assert.deepEqual(x, {})
  for (const odd of [undefined, null, 7, {}, { account: 3 }, { account: {} }]) assert.equal(accountSaid(odd), undefined)
  assert.deepEqual(accountSaid({ account: { type: "chatgpt", email: "x", planType: "<b>" } }), { answer: { kind: "signed_in" } })
})

test("a Codex that isn't there, is too old, can't be asked or keeps its sign-in elsewhere: no account can be added, in the contract's words", LIMIT, async () => {
  const m = await make("accannot")
  const words = (o: object) => new CodexAccounts({ texts: TEXTS, program: PROGRAM, runner: m.computer, codexHome: path.join(m.dir, "home/.codex"), platform: "linux", ...o })
  assert.equal(await words({}).cannot(), undefined)
  const says = (name: string) => (loadSample(name).value as { accounts: { agent: string; canAdd: { why: string; says: string } }[] }).accounts.find((a) => a.agent === "codex")!.canAdd
  const w = m.computer.usual
  const same = async (sample: string) => {
    const c = await words({}).cannot()
    const { why, says: s } = says(sample)
    assert.deepEqual(c, { why, says: s })
  }
  w.o.missing = true
  await same("accounts_changed~not-installed")
  w.o.missing = false
  w.o.cliVersion = "0.148.0"
  await same("accounts_changed~too-old")
  w.o.cliVersion = undefined
  w.o.versionOut = "hello\n"
  assert.equal((await words({}).cannot())?.why, "too_old")
  w.o.versionOut = undefined
  w.o.standIn = { ...w.o.standIn, features: { accountRead: false } }
  const mute = words({})
  assert.equal((await mute.ask({}, 2_000)).kind, "not_known")
  assert.equal((await mute.cannot())?.why, "too_old")
  assert.equal((await words({ platform: "darwin" }).cannot())?.why, "managed")
  const config = path.join(m.dir, "home/.codex/config.toml")
  for (const [text, why] of [['cli_auth_credentials_store = "file"\n', undefined], ['cli_auth_credentials_store = "keyring"\n', "managed"], ['cli_auth_credentials_store = "auto"\n', "managed"], ["= broken", "managed"]] as const) {
    fs.writeFileSync(config, text)
    assert.equal((await words({}).cannot())?.why, why, text)
  }
})

test("TS-95 T-3.1: signing in is Codex's own command as it ships, in the account's folder, and only its maker's own page is named as one to open", LIMIT, async () => {
  const m = await make("acpage")
  const id = await m.add("Work", WORK)
  const { program, args, env } = m.terminals.started[0]!
  assert.deepEqual([program, args, env], [{ command: PROGRAM.command }, ["login"], { CODEX_HOME: m.folderOf(id) }])
  assert.deepEqual(m.words.signIn()!.hosts, ["auth.openai.com"])
})

test("somebody signs in anew in the same folder: what runs stays where it is, new work goes to a Codex under the new sign-in, once started and then kept", LIMIT, async () => {
  const m = await make("acanew")
  const id = await begin(m)
  await say(m, id)
  m.computer.usual.account = "rosa@grove.example"
  assert.deepEqual((await m.accounts.look())["ac-usual"], { kind: "signed_in", whose: "r…a@grove.example", plan: "Plus" })
  const [a, b] = [await begin(m), await begin(m)]
  for (const x of [id, a, b]) await say(m, x)
  assert.deepEqual([under(m, id), under(m, a), under(m, b)], [[HOME, HOME], ["rosa@grove.example"], ["rosa@grove.example"]])
  assert.equal(running(m, path.join(m.dir, "home/.codex")), 2)
  assert.deepEqual(m.problems.filter((p) => p.kind === "codex_account"), [{ kind: "codex_account", what: "new_server" }])
  await m.codex.end(id)
  await until(() => running(m, path.join(m.dir, "home/.codex")) === 1, 30_000, "the old one ended")
  assert.equal(m.computer.usual.privates[0]!.child.killed, true)
  // Restarted, it goes on in its folder as that is signed in now.
  await begin(m, { pickUp: id })
  await say(m, id)
  assert.equal(under(m, id).at(-1), "rosa@grove.example")
})

test("a Codex that notices the new sign-in by itself is used on, and no other is left running", LIMIT, async () => {
  const m = await make("acnotice")
  m.computer.usual.notices = true
  await begin(m)
  await m.accounts.look()
  m.computer.usual.account = "rosa@grove.example"
  // It was asked before the change; the running server already says otherwise.
  const id = await begin(m)
  await say(m, id)
  assert.deepEqual(under(m, id), ["rosa@grove.example"])
  await until(() => running(m, path.join(m.dir, "home/.codex")) === 1)
  assert.deepEqual(m.problems.filter((p) => p.kind === "codex_account"), [])
})

test("the shared server is the person's as well: never stopped, though another account is used; a folder's own shared server is asked for with that folder", LIMIT, async () => {
  const m = await make("acshared", SHARED)
  const id = await begin(m)
  await say(m, id)
  const work = await m.add("Work", WORK)
  m.accounts.use(work)
  const next = await begin(m)
  await say(m, next)
  const w = m.computer.at(m.folderOf(work))
  assert.ok(m.computer.usual.shared && w.shared)
  assert.deepEqual([sent(m.computer.usual.shared, "thread/start").length, sent(w.shared, "thread/start").length], [1, 1])
  await m.codex.end(id)
  await sleep(30)
  assert.equal(m.computer.usual.shared.conns.size, 1)
  assert.ok(m.computer.all().every((x) => x.runs.every((r) => !/stop|kill|restart/.test(r.join(" ")))))
})

test("a shared server that runs with another folder than the account's isn't used, and a private one that does is refused: work never goes to another account", LIMIT, async () => {
  const m = await make("acwrong", SHARED)
  const work = await m.add("Work", WORK)
  const w = m.computer.at(m.folderOf(work))
  await w.startShared()
  w.shared!.o.home = path.join(m.dir, "home/.codex")
  const id = await begin(m, { accountId: work })
  assert.equal(sent(w.shared!, "thread/start").length, 0)
  assert.ok(m.problems.some((p) => p.kind === "codex_account" && p.what === "other_folder"))
  await say(m, id)

  const q = await make("acwrong2")
  const w2 = await q.add("Work", WORK)
  q.computer.at(q.folderOf(w2)).o.standIn = { home: "/somewhere/else" }
  await assert.rejects(begin(q, { accountId: w2 }), (e) => e instanceof CodexRefused && e.why === "not_ready" && e.says === "Codex didn't start with the account chosen, so nothing was started.")
  assert.equal((await q.words.ask({ CODEX_HOME: q.folderOf(w2) }, 2_000)).kind, "not_known")
})

test("this server starts anew: what runs on the shared servers of the other accounts is seen, and none is started for it", LIMIT, async () => {
  const m = await make("acopen", SHARED)
  const [work, idle] = [await m.add("Work", WORK), await m.add("Third", "rosa@grove.example")]
  const id = await begin(m, { accountId: work })
  await m.codex.send(id, "count slowly", [])
  await until(() => m.watcher.count(id, "turn_began") === 1)
  m.codex.close()
  const { CodexServer } = await import("../src/index.ts")
  const again = new CodexServer({ texts: TEXTS, program: PROGRAM, runner: m.computer, codexHome: path.join(m.dir, "home/.codex"), desk: m.desk, pollMs: 10, daemonStartWaitMs: 500 })
  closing.push(async () => again.close())
  again.useAccounts(m.accounts)
  await again.open()
  await until(() => again.drives(id), 30_000, "seen")
  assert.equal(again.accountOf(id), work)
  assert.ok(!m.computer.at(m.folderOf(idle)).runs.some((r) => r.join(" ") === "app-server daemon start"))
})

test("the terminal at the computer is given the session's own folder, and Codex's settings are read and changed in the folder in use", LIMIT, async () => {
  const started: { env?: Record<string, string> }[] = []
  const terminals = { start: async (r: { env?: Record<string, string> }) => (started.push(r), { terminalId: `t-${started.length}` }), end: () => true }
  const m = await make("acterm", { ...SHARED, codex: { terminals } })
  const work = await m.add("Work", WORK)
  await say(m, (await m.codex.start({ folder: m.folder, caution: "ask", showInTerminal: true, accountId: work })).sessionId)
  await say(m, (await m.codex.start({ folder: m.folder, caution: "ask", showInTerminal: true })).sessionId)
  await until(() => started.length === 2)
  assert.deepEqual(started.map((s) => s.env?.CODEX_HOME), [m.folderOf(work), undefined])

  fs.writeFileSync(path.join(m.folderOf(work), "config.toml"), `[mcp_servers.linear]\ncommand = "x"\n`)
  const { signIn, writers } = createSetup({
    codex: m.codex, claudePlaces: () => ({ folder: path.join(m.dir, "home/.claude"), state: path.join(m.dir, "home/.claude.json") }), texts: TEXTS, reading: COVERS_NOTHING, judge: FINE, history: new Kept(),
    changed: () => {}, runner: m.computer, home: m.dir, hidden: { open: async () => ({ type: () => {}, end: () => {} }) },
  })
  closing.push(async () => signIn.close())
  assert.equal((await signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })).refused?.cause, "gone")
  m.accounts.use(work)
  assert.equal((await signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })).refused?.cause, "machine_cannot")
  await m.codex.ready()
  await writers.change({ agent: "codex", level: "codex_config", basedOn: writers.revision("codex", "codex_config")!, change: { kind: "marketplace_update" } }, { deviceId: "d", yes: true })
  const got = m.computer.at(m.folderOf(work)).shared!.allConns.flatMap((c) => c.received).map((x) => String(x.method))
  assert.ok(got.some((x) => x.startsWith("marketplace/")), JSON.stringify(got))
})

test("TS-139: this server started from inside a session: no Codex it starts is given that session's berth, key or other marks, so no script of Codex's can announce work there", LIMIT, async () => {
  const marks = ["NEBRIO_BERTH", "NEBRIO_SESSION_KEY", "NEBRIO_SOMETHING_NEWER", "CLAUDE_CODE_SESSION_ID", "TMUX"]
  const before = marks.map((k) => process.env[k])
  for (const k of marks) process.env[k] = "marked-word"
  process.env.OF_THE_PERSON = "stays"
  try {
    const p = { command: process.execPath, args: ["-e", "process.stdout.write(JSON.stringify(process.env))"] }
    const env = JSON.parse((await realRunner.run(p, [])).said) as Record<string, string>
    assert.deepEqual([marks.filter((k) => k in env), env.OF_THE_PERSON], [[], "stays"])
  } finally {
    marks.forEach((k, i) => (before[i] === undefined ? delete process.env[k] : (process.env[k] = before[i])))
    delete process.env.OF_THE_PERSON
  }
})

test("DESIGN §10.5, TS-95: a sign-in token in the server's own environment is dropped by name from every Codex it starts; nothing else is added than the one documented variable", LIMIT, async () => {
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "marked-word"
  try {
    const code = "process.stdout.write(JSON.stringify(process.env))"
    const p = { command: process.execPath, args: ["-e", code], env: { CODEX_HOME: "/x" } }
    const env = JSON.parse((await realRunner.run(p, [])).said) as Record<string, string>
    assert.equal(env.CODEX_HOME, "/x")
    assert.ok(!("CLAUDE_CODE_OAUTH_TOKEN" in env))
    const child = realRunner.spawn(p, [])
    let out = ""
    child.stdout.on("data", (d) => (out += String(d)))
    await new Promise((r) => child.once("close", r))
    assert.ok(out.length > 2 && !out.includes("marked-word"))
  } finally {
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN
  }
  const m = await make("acenv")
  const work = await m.add("Work", WORK)
  await say(m, await begin(m, { accountId: work }))
  for (const w of m.computer.all()) {
    for (const e of w.envs) assert.deepEqual(Object.keys(e).filter((k) => k !== "CODEX_HOME"), [])
    for (const r of w.runs) assert.ok(["--version", "app-server", "app-server daemon start", "app-server daemon version", "logout"].includes(r.join(" ")), r.join(" "))
  }
})

test("no Codex to be had for an account: its start is refused, the sessions of the others go on; without any accounts there is the usual folder alone", LIMIT, async () => {
  const m = await make("acnone")
  const id = await begin(m)
  const work = await m.add("Work", WORK)
  m.computer.at(m.folderOf(work)).o.missing = true
  await assert.rejects(begin(m, { accountId: work }), refused("not_ready"))
  await say(m, id)
  const port: AccountsPort = m.accounts
  assert.ok(port)
  const r = await rig("acplain", { world: { sharedRunning: false, daemon: false } })
  closing.push(() => r.close())
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.deepEqual([r.codex.accountOf(sessionId), sent(r.world.server, "account/read").length, r.world.envs.every((e) => !e.CODEX_HOME)], [undefined, 0, true])
})

test("closed in the middle of a start and of a question: no Codex is left running", LIMIT, async () => {
  const m = await make("acclose", { world: { standIn: { delayMs: 60 } } })
  const starting = begin(m).then(() => "began", () => "refused")
  const asking = m.words.ask({}, 300)
  await until(() => m.computer.usual.privates.length === 2)
  m.codex.close()
  assert.equal(await starting, "refused")
  await asking
  await until(() => m.computer.usual.privates.every((p) => p.child.killed), 30_000, "all ended")
})

const STRACE = "/usr/bin/strace"
test("TS-15: watched from outside through adding, signing in, using, starting and removing, no process but Codex's own sign-in and sign-out touches a sign-in file, and its word is in nothing told or kept", { skip: !fs.existsSync(STRACE) && "no strace here", timeout: 100_000 }, async () => {
  const dir = fs.realpathSync(tempDir("life"))
  closing.push(async () => removeDir(dir))
  const log = path.join(dir, "calls")
  const word = "marked-sign-in-5150"
  const life = path.join(import.meta.dirname, "stand-in/one-life.ts")
  const run = await new Promise<{ code: number | null; out: string }>((resolve) => {
    execFile(STRACE, ["-f", "-qq", "-s", "300", "-o", log, "-e", "trace=openat,open,openat2,execve,rename,renameat,renameat2,link,linkat,symlink,symlinkat,unlink", process.execPath, life, dir],
      { env: { PATH: process.env.PATH, HOME: dir, FAKE_SIGN_IN: word, FAKE_CODEX_DIR: dir }, timeout: 90_000, maxBuffer: 1 << 24 }, (e, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : -1) : 0, out: `${out}${err}` }))
  })
  assert.equal(run.code, 0, run.out.slice(0, 2_000))
  const calls = fs.readFileSync(log, "utf8").split("\n")
  // Which process is which: Codex's own login and logout may touch it, and nobody else.
  const own = new Set(calls.filter((l) => /execve\(.*fake-codex\.ts", "log(in|out)"\]/.test(l)).map((l) => l.split(" ")[0]))
  const touching = calls.filter((l) => l.includes("auth.json"))
  assert.ok(own.size === 4 && touching.length >= 4, `${own.size} ${touching.length}`)
  const main = calls[0]!.split(" ")[0]!
  assert.ok(!own.has(main))
  // A process's own threads have numbers of their own: whoever opened it must have been started by one of the four.
  const others = touching.filter((l) => !own.has(l.split(" ")[0]))
  assert.deepEqual(others, [])
  assert.ok(!run.out.includes(word))
  assert.ok(!run.out.includes("pia@orchard"), "an address in what is told")
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []))
  const holding = walk(dir).filter((f) => f !== log && fs.readFileSync(f, "utf8").includes(word)).map((f) => path.basename(f))
  assert.deepEqual(holding, ["auth.json", "auth.json"])
})
