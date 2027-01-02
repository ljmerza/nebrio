/**
 * The conversations of all accounts, each account a folder of the agent's own, removed ones
 * too. `Places` takes the place of the accounts' piece (`AgentAccounts.folders`): the usual folder first, then the added ones.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import fsp from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { writeEvent } from "../../codec/src/index.ts"
import { readSearchHit } from "../../../contract/ts/sessions.ts"
import { newContext } from "../../../contract/ts/read.ts"
import {
  accountOf, cameFrom, Chats, ConversationFiles, findConversation, findConversations, findHelper, folderWatches, handover, listConversations, readUse, rowName,
  type AccountFolder, type Homes, type ListedConversation, type Said,
} from "../src/index.ts"
import type { ConversationAt } from "../src/said.ts"
import { claudeSink, codexSink } from "./fixtures.ts"
import { FakeTime, handed, jsonl, plain, readWhole, seeded, tempDir, search, realTime as real } from "./helpers.ts"
import { Claude, Codex, put, sec, short } from "./work-lines.ts"

type Agent = ConversationAt["agent"]
const clock = { now: () => Date.now() }

/** Stands in for the accounts' piece: what `folders()` gives there. */
class Places {
  list: AccountFolder[] = []
  folders(agent?: Agent): AccountFolder[] {
    return this.list.filter((f) => agent === undefined || f.agent === agent).map((f) => ({ ...f }))
  }
}

interface World {
  dir: string
  homes: Homes
  places: Places
  files: ConversationFiles
  folder(agent: Agent, accountId: string): string
  claude(accountId: string, id: string, lines: unknown[], project?: string): ConversationAt
  codex(accountId: string, id: string, lines: unknown[], day?: string): ConversationAt
}

/** The usual folder, "Work" (`ac-2`) and "Old job" (`ac-3`, removed), for each agent. */
async function world(name: string, f: (w: World) => Promise<void>): Promise<void> {
  const t = await tempDir(name)
  const state = path.join(t.dir, "state")
  const places = new Places()
  const folder = (agent: Agent, id: string): string => (id === "ac-usual" ? path.join(t.dir, "home", agent === "codex" ? ".codex" : ".claude") : path.join(state, "agent-folders", agent, id))
  for (const agent of ["claude_code", "codex"] as const) {
    for (const [accountId, called, removed] of [["ac-usual", "Usual", false], ["ac-2", "Work", false], ["ac-3", "Old job", true]] as const) {
      places.list.push({ agent, accountId, name: called, folder: folder(agent, accountId), usual: accountId === "ac-usual", removed })
      fs.mkdirSync(folder(agent, accountId), { recursive: true })
    }
  }
  const homes: Homes = { claude: [], codex: [], accounts: places, lessReach: { folder: path.join(state, "less-reach") } }
  const files = new ConversationFiles({ clock: real, timer: real, homes })
  try {
    await f({
      dir: t.dir, homes, places, files, folder,
      claude: (ac, id, lines, project = "-w") => put(path.join(folder("claude_code", ac), "projects", project), "claude_code", lines, id),
      codex: (ac, id, lines, day = "04") => ({ ...put(path.join(folder("codex", ac), "sessions/2027/03", day), "codex", lines, `rollout-2027-03-${day}T09-00-00-${id}`), sessionId: id }),
    })
    files.stop()
    assert.equal(folderWatches.count(), 0, "nothing is left watched")
  } finally {
    files.stop()
    await t.cleanup()
  }
}

const talk = (words: string, s = 0): unknown[] => new Claude().person(words, s).say(`About ${words}.`, s + 1, "end_turn").end(s + 2, 2000).lines
const copied = (from: string, words: string): unknown[] => {
  const c = new Claude("k")
  c.extra = { forkedFrom: { sessionId: from, messageUuid: "x" } }
  c.person("the old words", 0).say("The old answer.", 1, "end_turn")
  c.extra = {}
  return c.person(words, 10).say(`About ${words}.`, 11, "end_turn").end(12, 2000).lines
}
const dated = (at: ConversationAt, ago: number): ConversationAt => (fs.utimesSync(at.path, Date.now() / 1000 - ago, Date.now() / 1000 - ago), at)
const row = (r: ListedConversation): string => `${r.id} ${r.account ? `${r.account.accountId}/${r.account.name}${r.account.removed ? " removed" : ""}` : "-"}${r.twin ? " twin" : ""}`
const byId = (rows: ListedConversation[]): string[] => rows.map(row).sort()

/** Whatever is opened or listed meanwhile, as it really lies on disk. */
async function opened(f: () => Promise<void>): Promise<string[]> {
  const seen: string[] = []
  const kept = { open: fsp.open, readFile: fsp.readFile, readdir: fsp.readdir, opendir: fsp.opendir }
  const spy = (g: unknown) => (...a: unknown[]) => {
    try {
      seen.push(fs.realpathSync(String(a[0])))
    } catch {
      seen.push(String(a[0]))
    }
    return (g as (...x: unknown[]) => unknown)(...a)
  }
  Object.assign(fsp, Object.fromEntries(Object.entries(kept).map(([k, g]) => [k, spy(g)])))
  syncBuiltinESMExports()
  try {
    await f()
  } finally {
    Object.assign(fsp, kept)
    syncBuiltinESMExports()
  }
  return seen
}

// ---------------------------------------------------------------- finding them all

test("T-13.1 (finding): the conversations of three accounts, one of them removed, are listed with their account, found, read, followed, searched, counted and handed over, for both agents", async () => {
  await world("ac-three", async (w) => {
    const all: [ConversationAt, string][] = []
    for (const [i, ac] of ["ac-usual", "ac-2", "ac-3"].entries()) {
      all.push([dated(w.claude(ac, `c-${ac}`, [...talk("ferry timetable"), ...claudeSink()]), 100 + i), ac])
      all.push([dated(w.codex(ac, `x-${ac}`, codexSink()), 200 + i), ac])
    }
    const rows = await listConversations(w.homes)
    assert.deepEqual(rows.map(row), ["ac-usual", "ac-2", "ac-3"].flatMap((ac) => [`c-${ac}`]).concat(["x-ac-usual", "x-ac-2", "x-ac-3"]).map((id) => `${id} ${{ l: "ac-usual/Usual", "2": "ac-2/Work", "3": "ac-3/Old job removed" }[id.at(-1)!]}`))
    for (const [at, ac] of all) {
      const r = rows.find((x) => x.at.sessionId === at.sessionId)!
      assert.deepEqual(r.at, at)
      const st = fs.statSync(at.path)
      assert.deepEqual([r.bytes, r.lastWrittenAt, r.twin], [st.size, Math.round(st.mtimeMs), false])
      assert.deepEqual(await findConversation(w.homes, at.agent, r.id), at)
      assert.deepEqual(await findConversation(w.homes, at.agent, at.sessionId, { accountId: ac }), at)
      assert.deepEqual(await findConversations(w.homes, at.agent, at.sessionId), [r])
      assert.equal(accountOf(w.homes, at)?.accountId, ac)
      // The same as the same lines give anywhere else.
      const elsewhere: ConversationAt = { ...at, path: path.join(w.dir, `${at.sessionId}.jsonl`) }
      fs.copyFileSync(at.path, elsewhere.path)
      assert.deepEqual(plain((await readWhole(at)).deriver.entries()), plain((await readWhole(elsewhere)).deriver.entries()))
      const same = (s: Said | null): unknown => ({ ...s, at: 0, helpers: 0 })
      assert.deepEqual(same(await w.files.look(at)), same(await w.files.look(elsewhere)))
      const o = { usesPlanWindows: true, readAt: 1 }
      assert.deepEqual(await readUse(at, o), await readUse(elsewhere, o))
      assert.deepEqual(await handover(at), await handover(elsewhere))
    }
    const found = await search(rows.map((r) => ({ at: r.at, id: r.id, name: "n", project: "p" })), "ferry timetable", { clock })
    assert.deepEqual([found.hits.map((h) => h.sessionId), found.incomplete], [["c-ac-usual", "c-ac-2", "c-ac-3"], false])
    const time = new FakeTime()
    const chats = new Chats({ clock: time, timer: time, homes: w.homes, locate: async (id) => ((f) => (f ? { at: f } : { refused: "gone" as const }))(await findConversation(w.homes, "claude_code", id)) })
    try {
      for (const id of ["c-ac-2", "c-ac-3", "c-ac-usual"]) assert.ok("ok" in (await chats.follow({ sessionId: id }, undefined, { send: () => {} })), id)
      assert.ok("refused" in (await chats.follow({ sessionId: "nobody" }, undefined, { send: () => {} })))
    } finally {
      chats.stop()
    }
  })
})

test("T-13.1 (finding): two conversations with the same id in two accounts are two rows, each with an id of its own and its account's name, and neither is ever shown for the other", async () => {
  await world("ac-twins", async (w) => {
    const helped = (words: string): unknown[] => [...new Claude().person(words, 0).call("h1", "Agent", { description: words }, 1).result("h1", 1, "ok", { isAsync: true, status: "async_launched", agentId: "a1" }).lines, ...talk(`harbour ${words}`, 3)]
    const usual = dated(w.claude("ac-usual", "same", helped("at home")), 500)
    const work = dated(w.claude("ac-2", "same", helped("at work"), "-elsewhere"), 100)
    for (const [at, words] of [[usual, "at home"], [work, "at work"]] as const) {
      put(path.join(path.dirname(at.path), "same/subagents"), "claude_code", new Claude("h").person(words, 1).edit("x1", `/${words}`, 2, 3).lines, "agent-a1")
    }
    const rows = await listConversations(w.homes)
    assert.deepEqual(rows.map(row), ["same@ac-2 ac-2/Work twin", "same ac-usual/Usual twin"])
    assert.deepEqual(rows.map((r) => r.at), [work, usual], "in the file's own words both have the same id")
    // Which one is meant never depends on who wrote last.
    dated(usual, 1)
    assert.deepEqual((await listConversations(w.homes)).map((r) => r.id), ["same", "same@ac-2"])
    assert.deepEqual(await findConversation(w.homes, "claude_code", "same"), usual)
    assert.deepEqual(await findConversation(w.homes, "claude_code", "same@ac-2"), work)
    assert.deepEqual(await findConversation(w.homes, "claude_code", "same@ac-usual"), usual)
    assert.deepEqual(await findConversation(w.homes, "claude_code", "same", { accountId: "ac-2" }), work)
    // Not there: nothing, rather than another account's.
    for (const id of ["@ac-2", "same@", "same@../ac-2", "same@ac-2@ac-2", "same@ac-3", "same@ac-9"]) assert.equal(await findConversation(w.homes, "claude_code", id), null, id)
    assert.equal(await findConversation(w.homes, "claude_code", "same", { accountId: "ac-3" }), null)
    assert.equal(await findConversation(w.homes, "claude_code", "same@ac-2", { accountId: "ac-usual" }), null)

    const candidates = rows.map((r) => ({ at: r.at, id: r.id, name: "Mend the watering", project: "orchard", ...(r.twin ? { account: r.account!.name } : {}) }))
    const { hits } = await search(candidates, "harbour", { clock })
    assert.deepEqual(hits.map((h) => [h.sessionId, h.name.text, /at (home|work)/.exec(h.extract)![1]]), [["same", "Mend the watering (Usual)", "home"], ["same@ac-2", "Mend the watering (Work)", "work"]])

    const time = new FakeTime()
    const chats = new Chats({ clock: time, timer: time, homes: w.homes, locate: async (id) => ((f) => (f ? { at: f } : { refused: "gone" as const }))(await findConversation(w.homes, "claude_code", id)) })
    try {
      for (const [id, mine, other] of [["same", "at home", "at work"], ["same@ac-2", "at work", "at home"]] as const) {
        const main = JSON.stringify(await chats.follow({ sessionId: id }, undefined, { send: () => {} }))
        const helper = JSON.stringify(await chats.page({ sessionId: id, helperId: "a1" }, 1e9, 10))
        for (const text of [main, helper]) assert.ok(text.includes(mine) && !text.includes(other), id)
      }
    } finally {
      chats.stop()
    }
    // Kept up side by side.
    const told = new Map<string, Said>()
    const stops = [usual, work].map((at) => w.files.watch(at, (s) => told.set(at.path, s)))
    fs.appendFileSync(work.path, jsonl(new Claude("n").say("Only at the office.", 9).lines))
    const t0 = Date.now()
    while (told.get(work.path)?.lastWords?.text !== "Only at the office." || !told.has(usual.path)) {
      assert.ok(Date.now() - t0 < 20_000, "both are told, with what was added")
      await sleep(5)
    }
    assert.match(told.get(usual.path)!.lastWords!.text, /at home/)
    for (const s of stops) s()
    assert.deepEqual((await w.files.lookWork(work))!.calls.map(short), ["a1/x1 file done 2-3 changed:/at work"])
  })
})

test("an account added, renamed or removed a moment ago counts at once, and one whose folder has gone takes nothing with it", async () => {
  await world("ac-later", async (w) => {
    w.claude("ac-usual", "u", talk("one"))
    const late = w.claude("ac-4", "late", talk("two"))
    assert.deepEqual(byId(await listConversations(w.homes)), ["u ac-usual/Usual"])
    assert.equal(accountOf(w.homes, late), undefined)
    const entry = { agent: "claude_code" as const, accountId: "ac-4", name: "New", folder: w.folder("claude_code", "ac-4"), usual: false, removed: false }
    w.places.list.push(entry)
    assert.deepEqual(byId(await listConversations(w.homes)), ["late ac-4/New", "u ac-usual/Usual"])
    entry.name = "Newer"
    assert.deepEqual(accountOf(w.homes, late), { accountId: "ac-4", name: "Newer" })
    entry.removed = true
    assert.deepEqual(byId(await listConversations(w.homes)), ["late ac-4/Newer removed", "u ac-usual/Usual"])
    assert.deepEqual(await findConversation(w.homes, "claude_code", "late"), late)
    fs.rmSync(entry.folder, { recursive: true })
    assert.deepEqual(byId(await listConversations(w.homes)), ["u ac-usual/Usual"])
    assert.equal(await findConversation(w.homes, "claude_code", "late"), null)
  })
})

test("whose a conversation is, is told from where it lies: not beside a folder with a like name, not for the other agent, not for one that reaches less", async () => {
  await world("ac-whose", async (w) => {
    const file = (p: string, agent: Agent = "claude_code"): ConversationAt => ({ agent, sessionId: "s", path: p })
    const work = w.folder("claude_code", "ac-2")
    assert.deepEqual(accountOf(w.homes, file(`${work}/projects/-w/s.jsonl`)), { accountId: "ac-2", name: "Work" })
    assert.deepEqual(accountOf(w.homes, file(`${w.folder("claude_code", "ac-3")}/projects/-w/s.jsonl`)), { accountId: "ac-3", name: "Old job", removed: true })
    assert.deepEqual(accountOf(w.homes, file(`${work}/projects/-w/s/subagents/agent-a1.jsonl`)), { accountId: "ac-2", name: "Work" }, "a helper's too")
    for (const p of [`${work}2/projects/-w/s.jsonl`, `${work}/projects2/-w/s.jsonl`, `${work}/s.jsonl`, `${work}/projects/../../ac-9/projects/-w/s.jsonl`, `${w.dir}/state/less-reach/s/agent/projects/-w/s.jsonl`]) assert.equal(accountOf(w.homes, file(p)), undefined, p)
    assert.equal(accountOf(w.homes, file(`${work}/projects/-w/s.jsonl`, "codex")), undefined)
    assert.equal(accountOf({ claude: [work], codex: [] }, file(`${work}/projects/-w/s.jsonl`)), undefined, "a server without accounts")
    // The usual folder is a link the person made, and the agent told the path without it.
    const usual = w.folder("claude_code", "ac-usual")
    fs.renameSync(usual, path.join(w.dir, "dotfiles"))
    fs.symlinkSync(path.join(w.dir, "dotfiles"), usual)
    for (const p of [usual, path.join(w.dir, "dotfiles")]) assert.equal(accountOf(w.homes, file(`${p}/projects/-w/s.jsonl`))?.accountId, "ac-usual", p)
  })
})

test("on a server without accounts everything is found and listed all the same; a folder named both ways is listed once", async () => {
  await world("ac-older", async (w) => {
    const u = w.claude("ac-usual", "u", talk("one"))
    w.claude("ac-2", "w", talk("two"))
    const older: Homes = { claude: [w.folder("claude_code", "ac-usual")], codex: [w.folder("codex", "ac-usual")] }
    assert.deepEqual(byId(await listConversations(older)), ["u -"])
    assert.deepEqual(await findConversation(older, "claude_code", "u"), u)
    assert.equal(await findConversation(older, "claude_code", "w"), null)
    assert.equal(await findConversation(older, "claude_code", "u", { accountId: "ac-usual" }), null)
    const both: Homes = { ...w.homes, claude: [`${w.folder("claude_code", "ac-usual")}/`, path.join(w.dir, "third")] }
    const third = put(path.join(w.dir, "third/projects/-w"), "claude_code", talk("three"), "t")
    assert.deepEqual(byId(await listConversations(both)), ["t -", "u ac-usual/Usual", "w ac-2/Work"])
    assert.deepEqual(await findConversation(both, "claude_code", "t"), third)
  })
})

test("what isn't a session's conversation is not listed: helpers' files and threads, other files, folders; and one file reached by two ways is one row", async () => {
  await world("ac-not", async (w) => {
    const u = w.claude("ac-usual", "u", talk("one"))
    const dir = path.dirname(u.path)
    put(dir, "claude_code", talk("a helper of old"), "agent-a1b2")
    put(path.join(dir, "u/subagents"), "claude_code", talk("a helper"), "agent-a1")
    fs.writeFileSync(path.join(dir, "notes.txt"), "x")
    fs.mkdirSync(path.join(dir, "folder.jsonl"))
    fs.writeFileSync(path.join(dir, "bad id.jsonl"), "{}")
    fs.writeFileSync(path.join(dir, "u@ac-2.jsonl"), jsonl(talk("made to look like another's")))
    w.codex("ac-2", "t-0", new Codex().meta().start(0).lines)
    w.codex("ac-2", "t-1", new Codex().meta(0, { parent_thread_id: "t-0" }).lines)
    w.codex("ac-2", "t-2", new Codex().meta(0, { source: { subagent: { thread_spawn: { parent_thread_id: "t-0", depth: 1 } } } }).lines)
    w.codex("ac-2", "t-3", ["{ damaged", ...codexSink()])
    // "Work" shows the usual folder's conversations through a link the person made.
    fs.symlinkSync(path.join(w.folder("claude_code", "ac-usual"), "projects"), path.join(w.folder("claude_code", "ac-2"), "projects"))
    assert.deepEqual(byId(await listConversations(w.homes)), ["t-0 ac-2/Work", "t-3 ac-2/Work", "u ac-usual/Usual"])
    assert.deepEqual((await findConversations(w.homes, "claude_code", "u")).map(row), ["u ac-usual/Usual"])
  })
})

test("one id in two project folders of one account, as after a folder was renamed: one conversation, the one written last, however the folders are named", async () => {
  await world("ac-two-folders", async (w) => {
    for (const [ac, late] of [["ac-usual", "-a"], ["ac-2", "-b"]] as const) {
      const [a, b] = ["-a", "-b"].map((project) => dated(w.claude(ac, ac, talk(project), project), project === late ? 10 : 500))
      const want = late === "-a" ? a! : b!
      const rows = (await listConversations(w.homes)).filter((r) => r.at.sessionId === ac)
      assert.deepEqual(rows.map((r) => [r.id, r.at, r.twin]), [[ac, want, false]])
      assert.deepEqual(await findConversation(w.homes, "claude_code", ac), want)
    }
  })
})

test("a Codex helper is looked for in its session's own account only, whatever thread of that id another one has", async () => {
  await world("ac-codex-helper", async (w) => {
    const spawn = (id: string) => ({ type: "sub_agent_activity", occurred_at_ms: sec(2), agent_thread_id: id, agent_path: "/root/x", kind: "started" })
    const lines = new Codex().meta().start(0).ev(2, spawn("t-1")).ev(3, spawn("t-2")).lines
    w.homes.codex = [w.folder("codex", "ac-usual")]
    const main = w.codex("ac-2", "t-0", lines)
    const mine = w.codex("ac-2", "t-1", new Codex().meta(2).start(2).lines)
    w.codex("ac-usual", "t-1", new Codex().meta(2).start(2).exec("c", { cmd: "another account's" }, 3).lines, "05")
    w.codex("ac-usual", "t-2", new Codex().meta(2).start(2).exec("c", { cmd: "another account's" }, 3).lines)
    assert.deepEqual(await findHelper(main, "t-1", w.homes), mine)
    assert.equal(await findHelper(main, "t-2", w.homes), null)
    const work = (await w.files.lookWork(main))!
    assert.ok(!JSON.stringify(work).includes("another account's"))
    assert.equal(work.helpersNotRead, 1, "said to be missing")
  })
})

test("a session that reaches less stays the only one of its id: one with that id in an account is neither listed nor found", async () => {
  await world("ac-less", async (w) => {
    w.claude("ac-usual", "e7", talk("wide"))
    w.claude("ac-2", "e7", talk("wide"))
    const own = w.claude("ac-2", "o", talk("ordinary"))
    const narrow = put(path.join(w.dir, "state/less-reach/e7/agent/projects/-w"), "claude_code", talk("narrow"), "e7")
    assert.deepEqual(byId(await listConversations(w.homes)), ["e7 -", "o ac-2/Work"])
    assert.deepEqual((await listConversations(w.homes)).find((r) => r.id === "e7")!.at, narrow)
    assert.deepEqual(await findConversation(w.homes, "claude_code", "e7"), narrow)
    assert.deepEqual((await findConversations(w.homes, "claude_code", "e7")).map((r) => r.at), [narrow])
    assert.equal(await findConversation(w.homes, "claude_code", "e7@ac-2"), null)
    assert.equal(await findConversation(w.homes, "claude_code", "e7", { accountId: "ac-2" }), null)
    assert.deepEqual(await findConversation(w.homes, "claude_code", "o"), own)
  })
})

test("two copies of one conversation written in the same moment: list and find take the same one, in whatever order they came to the disk", async () => {
  for (const order of [["-a", "-b"], ["-b", "-a"]]) {
    await world("ac-same-moment", async (w) => {
      const at = order.map((folder) => w.claude("ac-usual", "twice", talk(folder), folder))
      for (const { path } of at) fs.utimesSync(path, 1_798_000_000, 1_798_000_000)
      const [a, b] = at.sort((x, y) => (x.path < y.path ? -1 : 1))
      assert.notEqual(a!.path, b!.path)
      assert.deepEqual((await listConversations(w.homes)).map((r) => r.at), [a])
      assert.deepEqual(await findConversation(w.homes, "claude_code", "twice"), a)
    })
  }
})

test("list and find agree however the files lie: random folders, ids, times (seed printed)", async () => {
  const { rand } = seeded("accounts")
  await world("ac-random", async (w) => {
    const pick = <T>(l: readonly T[]): T => l[Math.floor(rand() * l.length)]!
    const acs = ["ac-usual", "ac-2", "ac-3"]
    for (let round = 0; round < 25; round++) {
      for (const p of w.places.list) fs.rmSync(p.folder, { recursive: true, force: true })
      const there = new Set<string>()
      for (let i = 0; i < 12; i++) {
        const ac = pick(acs)
        const id = pick(["i1", "i2", "i3", "i4"])
        const codex = rand() < 0.4
        dated(codex ? w.codex(ac, `x${id}`, new Codex().meta().start(i).lines, pick(["01", "02"])) : w.claude(ac, id, talk(`${i}`), pick(["-a", "-b"])), Math.floor(rand() * 1000))
        there.add(`${codex ? "x" : ""}${id}/${ac}`)
      }
      const rows = await listConversations(w.homes)
      assert.deepEqual(rows.map((r) => `${r.at.sessionId}/${r.account!.accountId}`).sort(), [...there].sort())
      assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "no two rows with one id")
      for (const [i, r] of rows.entries()) {
        assert.deepEqual(await findConversation(w.homes, r.at.agent, r.id), r.at)
        assert.equal(r.twin, rows.filter((x) => x.at.sessionId === r.at.sessionId).length > 1)
        assert.ok(i === 0 || rows[i - 1]!.lastWrittenAt >= r.lastWrittenAt)
      }
    }
  })
})

// ---------------------------------------------------------------- going on with another account

test("where did it go on? In another account: `moved_account`. In the same one: that is a copy. The first conversation can't know of either and is silent", async () => {
  await world("ac-moved", async (w) => {
    const from = async (at: ConversationAt) => cameFrom(w.homes, at, (await w.files.look(at))!)
    const old = w.claude("ac-usual", "old", talk("the old words"))
    assert.deepEqual(await from(w.claude("ac-2", "on", copied("old", "more"))), { sessionId: "old", how: "moved_account" })
    assert.deepEqual(await from(w.claude("ac-usual", "beside", copied("old", "more"))), { sessionId: "old", how: "copied" })
    assert.deepEqual(await from(w.claude("ac-2", "lost", copied("nowhere", "more"))), { sessionId: "nowhere", how: "copied" })
    assert.equal(await from(old), undefined)
    assert.equal((await w.files.look(old))!.leftFor, undefined)
    // From a removed one, and Codex.
    w.codex("ac-3", "x0", new Codex().meta().start(0).lines)
    assert.deepEqual(await from(w.codex("ac-2", "x1", new Codex().meta(5, { forked_from_id: "x0" }).start(6).lines)), { sessionId: "x0", how: "moved_account" })
    // The one it came from has a twin: its own account's is meant if there is one, else the one that is there, by the id of its row.
    w.claude("ac-usual", "two", talk("a"))
    w.claude("ac-3", "two", talk("b"))
    assert.deepEqual(await from(w.claude("ac-3", "three", copied("two", "more"))), { sessionId: "two@ac-3", how: "copied" })
    assert.deepEqual(await from(w.claude("ac-2", "four", copied("two", "more"))), { sessionId: "two", how: "moved_account" })
    // Ids in a file are only ids.
    for (const id of ["", "../old", "a/b", "old@ac-usual"]) assert.equal(await from(w.claude("ac-2", "liar", copied(id, "more"))), undefined, id)
    // One written where a container writes sends nobody anywhere.
    assert.equal(await from(put(path.join(w.dir, "state/less-reach/n/agent/projects/-w"), "claude_code", copied("old", "more"), "n")), undefined)
    // The copy's words count; what was done there isn't this one's.
    const on = (await findConversation(w.homes, "claude_code", "on"))!
    assert.equal((await w.files.look(on))!.copiedFrom, "old")
    assert.match((await handed(on)).text, /the old words[\s\S]*more/)
  })
})

test("what is said of account, name and origin passes the codec, within its lengths", async () => {
  await world("ac-codec", async (w) => {
    const fixture = JSON.parse(fs.readFileSync(new URL("../../../contract/fixtures/session_changed~with-an-account.json", import.meta.url), "utf8")) as { session: Record<string, unknown> }
    const id = "0f0c9a52-7d1e-4b86-9a40-5c2e8d17b603"
    const longest = "a".repeat(64)
    w.places.list.push({ agent: "claude_code", accountId: longest, name: "N".repeat(36), folder: w.folder("claude_code", longest), usual: false, removed: true })
    w.claude("ac-usual", id, talk("harbour"))
    const on = w.claude(longest, id, copied("old", "harbour"))
    w.claude("ac-usual", "old", talk("the old words"))
    const r = (await listConversations(w.homes)).find((x) => x.at.path === on.path)!
    assert.ok(r.id.length <= 128)
    const account = accountOf(w.homes, on)!
    const cf = await cameFrom(w.homes, on, (await w.files.look(on))!)
    const { accountId, name } = account
    const sent = writeEvent({ ...fixture, session: { ...fixture.session, id: r.id, account: { accountId, name }, cameFrom: cf } } as never)
    assert.match(JSON.stringify(sent), /moved_account/)
    const { hits } = await search([{ at: r.at, id: r.id, name: "x".repeat(300), project: "p", account: r.account!.name }], "harbour", { clock })
    assert.equal(hits[0]!.name.text.length <= 72, true)
    assert.ok(hits[0]!.name.text.endsWith(`(${"N".repeat(36)})`), "the account's name isn't what is cut off")
    assert.equal(hits[0]!.name.cut, true)
    assert.equal(readSearchHit(hits[0], "hit", newContext()).sessionId, r.id)
    assert.deepEqual(rowName("Prune it", "Work"), { text: "Prune it (Work)", cut: false, covered: false, cleaned: false })
    assert.deepEqual(rowName("Prune it"), { text: "Prune it", cut: false, covered: false, cleaned: false })
    assert.equal(rowName("Prune it", "Wo\u202erk").cleaned, true)
  })
})

// ---------------------------------------------------------------- what is never opened, and never changed

const MARK = "MARKED-SIGN-IN-WORD"

test("TS-15, TS-86 (the reader's half): no reader ever opens what an agent signs in with, or the isolated sessions' box, by its name, a link, a helper's note or a path handed in", async () => {
  await world("ac-signin", async (w) => {
    const line = JSON.stringify({ type: "user", uuid: "u", timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: MARK }, claudeAiOauth: { accessToken: MARK } })
    const secret = (p: string): string => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, `${line}\n`), p)
    const signIns: string[] = []
    for (const p of w.places.list) signIns.push(secret(path.join(p.folder, p.agent === "codex" ? "auth.json" : ".credentials.json")), secret(path.join(p.folder, ".claude.json")))
    signIns.push(secret(path.join(w.dir, "nebrio-box-claude/_data/projects/-w/box.jsonl")))
    const home = w.folder("claude_code", "ac-2")
    const cred = path.join(home, ".credentials.json")
    const good = w.claude("ac-2", "good", new Claude().person("harbour", 0).lines)
    const dir = path.dirname(good.path)
    // Links in the conversations' places: a conversation, a project's folder, a helper's file, its note; and Codex's.
    fs.symlinkSync(cred, path.join(dir, "l1.jsonl"))
    fs.symlinkSync(path.join(w.dir, "nebrio-box-claude/_data/projects/-w/box.jsonl"), path.join(dir, "l2.jsonl"))
    fs.mkdirSync(path.join(dir, "good/subagents"), { recursive: true })
    fs.symlinkSync(cred, path.join(dir, "good/subagents/agent-a1.jsonl"))
    put(path.join(dir, "good/subagents"), "claude_code", new Claude("h").person("do", 1).lines, "agent-a2")
    fs.symlinkSync(cred, path.join(dir, "good/subagents/agent-a2.meta.json"))
    const day = path.join(w.folder("codex", "ac-2"), "sessions/2027/03/04")
    fs.mkdirSync(day, { recursive: true })
    fs.symlinkSync(path.join(w.folder("codex", "ac-2"), "auth.json"), path.join(day, "rollout-2027-03-04T09-00-00-cx.jsonl"))
    // An account whose folder is the box itself.
    w.places.list.push({ agent: "claude_code", accountId: "ac-box", name: "Box", folder: path.join(w.dir, "nebrio-box-claude/_data"), usual: false, removed: false })
    const handedIn: ConversationAt[] = [
      ...signIns.filter((p) => !p.endsWith(".claude.json")).map((p) => ({ agent: "claude_code" as const, sessionId: "s", path: p })),
      { agent: "claude_code", sessionId: "l1", path: path.join(dir, "l1.jsonl") },
      { agent: "claude_code", sessionId: "l2", path: path.join(dir, "l2.jsonl") },
      { agent: "codex", sessionId: "cx", path: path.join(day, "rollout-2027-03-04T09-00-00-cx.jsonl") },
      { agent: "claude_code", sessionId: "s", path: path.join(home, "projects/../.credentials.json") },
    ]
    const out: unknown[] = []
    const seen = await opened(async () => {
      const rows = await listConversations(w.homes)
      out.push(rows)
      assert.deepEqual(rows.map((r) => r.id), ["good"])
      for (const id of [".credentials", "auth", "box", "l1", "l2"]) assert.equal(await findConversation(w.homes, "claude_code", id), null, id)
      assert.equal(await findConversation(w.homes, "codex", "cx"), null)
      for (const at of [good, ...handedIn]) {
        const got = [await w.files.look(at), await w.files.lookWork(at), await readUse(at, { usesPlanWindows: false, readAt: 1 }), await handover(at), (await readWhole(at)).deriver.entries()]
        if (at !== good) assert.deepEqual(got, [null, null, null, null, []], at.path)
        out.push(got, await search([{ at, name: "n", project: "p" }], MARK, { clock }))
        let told = false
        const stop = w.files.watch(at, (s) => (out.push(s), (told = true)))
        const t0 = Date.now()
        while (!told && Date.now() - t0 < 5000) await sleep(2)
        assert.ok(told)
        stop()
      }
      out.push(await findHelper(good, "a1", w.homes), await cameFrom(w.homes, good, (await w.files.look(good))!))
    })
    assert.ok(seen.includes(fs.realpathSync(good.path)), "the watch on opening works")
    assert.deepEqual(seen.filter((p) => signIns.includes(p) || /\.credentials|auth\.json|\.claude\.json|nebrio-box/.test(p)), [])
    assert.ok(!JSON.stringify(out).includes(MARK))
  })
})

test("TS-15 (the reader's half): a conversation kept read and then swapped for a link to a sign-in shows nothing of it", async () => {
  await world("ac-swap", async (w) => {
    const at = w.claude("ac-2", "s", talk("harmless"))
    const cred = path.join(w.folder("claude_code", "ac-2"), ".credentials.json")
    fs.writeFileSync(cred, jsonl(talk(MARK)))
    const told: string[] = []
    const seen = await opened(async () => {
      const stop = w.files.watch(at, (s) => told.push(JSON.stringify(s)))
      const until = async (f: () => boolean): Promise<void> => {
        for (const t0 = Date.now(); !f(); await sleep(3)) assert.ok(Date.now() - t0 < 5000, "waited too long")
      }
      await until(() => told.length > 0)
      fs.symlinkSync(cred, `${at.path}.new`)
      fs.renameSync(`${at.path}.new`, at.path)
      await until(() => !told.at(-1)!.includes("harmless"))
      stop()
    })
    assert.ok(!told.join().includes(MARK))
    assert.ok(!seen.includes(cred))
  })
})

test("TS-18, VS-19, VS-24 (the reader's half): reading everything in all accounts changes, copies and links nothing in any of them, and logs nothing", async () => {
  await world("ac-readonly", async (w) => {
    for (const ac of ["ac-2", "ac-3", "ac-usual"]) {
      w.claude(ac, "same", claudeSink())
      w.codex(ac, "x", codexSink())
    }
    const snap = (): string => execFileSync("find", [w.dir, "-printf", "%p %y %s %T@ %C@ %m %n\n"], { encoding: "utf8" })
    const before = snap()
    const logged: unknown[] = []
    const { log, error, warn } = console
    Object.assign(console, { log: (...a: unknown[]) => logged.push(a), error: (...a: unknown[]) => logged.push(a), warn: (...a: unknown[]) => logged.push(a) })
    try {
      const rows = await listConversations(w.homes)
      assert.equal(rows.length, 6)
      for (const r of rows) {
        const said = (await w.files.look(r.at))!
        await cameFrom(w.homes, r.at, said)
        await w.files.lookWork(r.at)
        await readUse(r.at, { usesPlanWindows: false, readAt: 1 })
        await handover(r.at)
      }
      await search(rows.map((r) => ({ at: r.at, id: r.id, name: "n", project: "p" })), "tests", { clock })
    } finally {
      Object.assign(console, { log, error, warn })
    }
    assert.deepEqual(logged, [])
    assert.equal(snap(), before)
  })
})

test("TS-94 (the reader's half): a limit reached in an account is told in the agent's own words alone, the same as in the usual one, and names no account", async () => {
  await world("ac-limit", async (w) => {
    const lines = (): unknown[] => new Claude().person("go", 0).add("assistant", 1, { isApiErrorMessage: true, error: "rate_limit", message: { id: "e", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit · resets 3pm" }], stop_reason: "stop_sequence" } }).lines
    const a = w.claude("ac-usual", "s", lines())
    const b = w.claude("ac-2", "s", lines())
    const [ea, eb] = [plain((await readWhole(a)).deriver.entries()), plain((await readWhole(b)).deriver.entries())]
    assert.deepEqual(eb, ea)
    const [sa, sb] = [(await w.files.look(a))!, (await w.files.look(b))!]
    assert.ok(sb.wall, "it stands at the limit")
    assert.deepEqual({ ...sb, at: 0 }, { ...sa, at: 0 })
    assert.ok(!/Work|Usual|Old job|account/i.test(JSON.stringify([eb, sb.wall])))
  })
})

// ---------------------------------------------------------------- measured

test("ten accounts with 300 conversations each are listed in little time, and one is found at once", { timeout: 60_000 }, async () => {
  await world("ac-many", async (w) => {
    for (let a = 0; a < 7; a++) for (const agent of ["claude_code", "codex"] as const) w.places.list.push({ agent, accountId: `m${a}`, name: `M ${a}`, folder: w.folder(agent, `m${a}`), usual: false, removed: a > 4 })
    const text = jsonl(talk("hello"))
    const thread = jsonl(new Codex().meta(0, { base_instructions: "x".repeat(20_000) }).lines)
    for (const p of w.places.list) {
      for (let i = 0; i < 150; i++) {
        const [dir, file, words] = p.agent === "codex" ? [`sessions/2027/03/${10 + (i % 15)}`, `rollout-2027-03-04T09-00-00-${p.accountId}-${i}`, thread] : [`projects/-p${i % 20}`, `${p.accountId}-${i}`, text]
        fs.mkdirSync(path.join(p.folder, dir), { recursive: true })
        fs.writeFileSync(path.join(p.folder, dir, `${file}.jsonl`), words)
      }
    }
    let t0 = performance.now()
    const rows = await listConversations(w.homes)
    const listed = performance.now() - t0
    assert.equal(rows.length, 3000)
    t0 = performance.now()
    assert.ok(await findConversation(w.homes, "claude_code", "m6-149"))
    const found = performance.now() - t0
    console.log(`accounts: 3000 conversations in 20 folders listed in ${Math.round(listed)} ms, the last one found in ${found.toFixed(1)} ms`)
    assert.ok(listed < 20_000 && found < 5_000)
  })
})
