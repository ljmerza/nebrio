/** Which provider each session is on (STORAGE `session-providers.json`, SAFETY AS-3, AS-25): said at its start, read from its process, kept over a new start of the server, and dropped with the session. */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { SessionSummary } from "../../codec/src/index.ts"
import { realDisk } from "../../storage/src/index.ts"
import { LIMIT, baseSummary, makeWorld, startProvider, until, type FakeSessions, type World } from "./kit/world.ts"

const KEY = "sk-or-good-key-0001"
const HOUR = 3_600_000

async function saveProvider(w: World, url: string, name = "Medlarhub"): Promise<string> {
  const a = await w.app.ask("provider.save", { kind: "anthropic_compatible", name, address: url, key: { kind: "set", key: KEY }, models: {} })
  assert.equal(a.ok?.check?.result, "works", JSON.stringify(a))
  return a.ok.provider.id
}
const FILE = "session-providers.json"
const fileOf = (w: World): string => path.join(w.dir, "state", FILE)
const rows = (w: World): Record<string, string> => Object.fromEntries((fs.existsSync(fileOf(w)) ? JSON.parse(fs.readFileSync(fileOf(w), "utf8")).sessions : []).map((r: { sessionId: string; providerId: string }) => [r.sessionId, r.providerId]))
const resting = { kind: "at_rest", outcome: "done" } as SessionSummary["state"]
const sealed = (signIn: "box" | "key_outside") => ({ sealed: { network: "internet_only", setAside: [], signIn } }) as unknown as Partial<SessionSummary>
/** As the watcher shows it before anybody says more: on the subscription. */
function show(w: World, id: string, over: Partial<SessionSummary> = {}, pid?: number): void {
  w.sessions.add({ id, at: null, summary: baseSummary(id, { state: resting, provider: { id: "subscription", name: "Claude subscription" }, ...over }), ...(pid ? { pid } : {}) })
}
const moves = (s: FakeSessions, from: string, to: string, how: string): void => {
  const was = s.movedTo.bind(s)
  s.movedTo = (id: string) => (id === from ? ({ to, how, old: "gone", at: 1 } as never) : was(id))
}

test("which provider an isolated session uses is known after a new start of the server, before accounts.start(), and its key can be put on again; the file holds no key", LIMIT, async () => {
  const p = await startProvider()
  let w = await makeWorld()
  try {
    const id = await saveProvider(w, p.url)
    await w.accounts.providers.setSessionProvider("sess-iso-1", id)
    w = await w.restart({ start: false })
    assert.equal(w.accounts.providers.paidThrough("sess-iso-1"), id)
    assert.equal(w.accounts.forStarts.accounts.inside(w.accounts.providers.paidThrough("sess-iso-1")!)!.ANTHROPIC_AUTH_TOKEN, KEY)
    assert.deepEqual(rows(w), { "sess-iso-1": id }, "on disk once it is said")
    const raw = fs.readFileSync(fileOf(w), "utf8")
    assert.ok(!raw.includes(KEY) && !raw.includes(p.url))
    assert.equal(fs.statSync(fileOf(w)).mode & 0o777, 0o600)
  } finally {
    await w.close()
    await p.close()
  }
})

test("the card of an isolated session says the provider it was started with, never what the process outside its container was started with", LIMIT, async () => {
  const p = await startProvider()
  let w = await makeWorld({ addressOf: async () => "" })
  try {
    const id = await saveProvider(w, p.url)
    void w.accounts.providers.setSessionProvider("sess-iso-2", id)
    show(w, "sess-iso-2", sealed("key_outside"), 4242)
    await until(() => w.app.session("sess-iso-2")?.provider?.id === id, 30_000, "the provider on the card")
    assert.equal(w.app.session("sess-iso-2")!.provider.name, "Medlarhub")
    assert.equal(w.accounts.providers.list().find((x) => x.id === id)!.sessionsUsing, 1)
    // Told only after it was shown, and shown before it was known to be isolated: what was read from its process is dropped.
    show(w, "sess-iso-3", {}, 4243)
    await until(() => w.accounts.providers.paidThrough("sess-iso-3") === "subscription", 30_000, "read from the process")
    w.sessions.change("sess-iso-3", (s) => Object.assign(s, sealed("key_outside")))
    await until(() => w.accounts.providers.paidThrough("sess-iso-3") === undefined, 30_000, "the guess is dropped")
    await w.accounts.providers.setSessionProvider("sess-iso-3", id)
    await until(() => w.app.session("sess-iso-3")?.provider?.id === id, 30_000, "at once, without another change")
    await w.storage.idle()
    w = await w.restart()
    show(w, "sess-iso-2", sealed("key_outside"), 4242)
    await until(() => w.app.session("sess-iso-2")?.provider?.id === id, 30_000, "after a new start too")
    w.app.assertValid()
  } finally {
    await w.close()
    await p.close()
  }
})

test("dropped with the session's record: gone from the list, but not while it is only taken off; one that went while the server was away goes within the hour", LIMIT, async () => {
  const p = await startProvider()
  let w = await makeWorld()
  try {
    const id = await saveProvider(w, p.url)
    for (const s of ["sess-a", "sess-b", "sess-c"]) {
      await w.accounts.providers.setSessionProvider(s, id)
      show(w, s, sealed("key_outside"))
    }
    w.sessions.remove("sess-a")
    assert.equal(w.accounts.providers.paidThrough("sess-a"), undefined)
    await until(() => !("sess-a" in rows(w)), 30_000, "off the disk")
    await w.storage.sessionsState.takeOff("sess-b", w.time.now())
    w.sessions.remove("sess-b")
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(rows(w), { "sess-b": id, "sess-c": id })
    w = await w.restart()
    await w.accounts.providers.setSessionProvider("sess-new", id)
    await w.time.advance(HOUR + 1_000)
    await until(() => !("sess-c" in rows(w)), 30_000, "one nobody lists any more")
    assert.deepEqual(rows(w), { "sess-b": id, "sess-new": id }, "taken off: kept; about to begin: kept")
  } finally {
    await w.close()
    await p.close()
  }
})

test("a session that goes on under a new id (cleared, copied) keeps its provider; one handed to Codex doesn't", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const id = await saveProvider(w, p.url)
    for (const s of ["on-pear", "on-plum", "on-fig"]) {
      await w.accounts.providers.setSessionProvider(s, id)
      show(w, s, sealed("key_outside"))
    }
    moves(w.sessions, "on-pear", "on-pearb", "cleared")
    w.sessions.remove("on-pear")
    show(w, "on-pearb", sealed("key_outside"))
    moves(w.sessions, "on-plum", "on-plumb", "copied")
    show(w, "on-plumb", sealed("key_outside"))
    moves(w.sessions, "on-fig", "on-figb", "moved_agent")
    w.sessions.remove("on-fig")
    await until(() => ["on-pearb", "on-plumb"].every((s) => w.app.session(s)?.provider?.id === id), 30_000, "both on it")
    await until(() => JSON.stringify(Object.keys(rows(w)).sort()) === JSON.stringify(["on-pearb", "on-plum", "on-plumb"]), 5_000, () => JSON.stringify(rows(w)))
  } finally {
    await w.close()
    await p.close()
  }
})

test("a session on this computer: after a new start its process still has the last word over the file, and the file is used where the process can't be read", LIMIT, async () => {
  const p = await startProvider()
  const addresses: Record<number, string> = { 1: p.url, 2: "" }
  let w = await makeWorld({ addressOf: async (pid) => addresses[pid] })
  try {
    await saveProvider(w, p.url, "Medlarhub")
    // A second provider at the same address: the process can't tell them apart, the file can.
    const second = await saveProvider(w, p.url, "Medlarhub work")
    for (const s of ["sess-dead", "sess-left", "sess-same"]) await w.accounts.providers.setSessionProvider(s, second)
    w = await w.restart()
    show(w, "sess-same", {}, 1)
    show(w, "sess-left", {}, 2)
    show(w, "sess-dead", {}, 3)
    await until(() => ["sess-same", "sess-dead"].every((s) => w.app.session(s)?.provider?.id === second), 30_000, "kept")
    await until(() => w.accounts.providers.paidThrough("sess-left") === "subscription", 30_000, "picked up at the computer on the subscription")
    assert.equal(w.app.session("sess-left")!.provider.id, "subscription")
    await until(() => !("sess-left" in rows(w)), 30_000, "and off the file")
  } finally {
    await w.close()
    await p.close()
  }
})

test("a damaged file is set aside and nothing is guessed; a disk that refuses keeps the server going and the owner's log says so", LIMIT, async () => {
  const p = await startProvider()
  let full = false
  const disk = Object.assign(Object.create(realDisk), { open: (f: string, flags: number, mode: number) => (full && f.includes(FILE) ? Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })) : realDisk.open(f, flags, mode)) }) as typeof realDisk
  let w = await makeWorld({ disk })
  try {
    const id = await saveProvider(w, p.url)
    await w.accounts.providers.setSessionProvider("sess-x", id)
    full = true
    await w.accounts.providers.setSessionProvider("sess-y", id)
    assert.equal(w.accounts.providers.paidThrough("sess-y"), id, "known while the server runs")
    assert.ok(w.problems.some((x) => (x as { kind: string; what?: string }).kind === "store_failed" && (x as { what?: string }).what === "session_provider"))
    full = false
    await w.accounts.providers.setSessionProvider("sess-z", id)
    assert.deepEqual(Object.keys(rows(w)).sort(), ["sess-x", "sess-y", "sess-z"], "what couldn't be written goes with the next write")
    fs.writeFileSync(fileOf(w), '{"format":1,"sessions":[{"sessionId":5}]}')
    w = await w.restart()
    assert.equal(w.accounts.providers.paidThrough("sess-x"), undefined)
    assert.ok(fs.readdirSync(path.join(w.dir, "state")).some((n) => n.startsWith(`${FILE}.damaged-`)))
  } finally {
    await w.close()
    await p.close()
  }
})
