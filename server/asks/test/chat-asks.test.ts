/**
 * What the chat learns from the asks (PROTOCOL §3.4): who settled one, which is still open on the agent's own screen, and the entries of the asks
 * that aren't in the agent's files. The given conversations' reader and chat over a made-up conversation, through the live core.
 */
import { test } from "node:test"
import { createHash } from "node:crypto"
import assert from "node:assert/strict"
import { appendFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { assertSameMeaning, loadSample } from "../../codec/src/testing/index.ts"
import type { ChatEntry } from "../../codec/src/index.ts"
import type { Channel, Handlers, RequestContext } from "../../live/src/core.ts"
import { Chats, conversationHandlers } from "../../conversations/src/index.ts"
import { ChatAsks, type OwnAsk } from "../src/chat-asks.ts"
import { CHAT_SETTLED_MAX, HOOK_HELD_DAYS } from "../src/numbers.ts"
import { FakeTurned } from "./helpers/turned.ts"
import { makeRig, type Rig, type RigOptions } from "./helpers/rig.ts"
import { DEVICES, removeDir, tempDir, until } from "./helpers/world.ts"
import { hook, permissionOf } from "./helpers/hook-events.ts"

const SID = "df24ed20-e9f7-4f9d-a8b7-08d11a310d80"
const CALL = hook("PreToolUse", SID, "AskUserQuestion")
const ID = CALL.tool_use_id as string
const START = 1_797_238_700_000

/** One line of a conversation file (recorded). */
let lines = 0
const line = (type: "assistant" | "user", content: unknown, more: object = {}, at = START + 1_000 * lines) =>
  JSON.stringify({
    parentUuid: null, isSidechain: false, type, uuid: `u${++lines}`, timestamp: new Date(at).toISOString(), sessionId: SID, cwd: "/w/orchard", version: "2.1.357", userType: "external",
    message: type === "user" ? { role: "user", content } : { id: `msg_${lines}`, role: "assistant", model: "claude-opus-5-5", type: "message", stop_reason: "tool_use", content }, ...more,
  }) + "\n"
const ASKED = line("user", "Which fruit shall the page show?") + line("assistant", [{ type: "tool_use", id: ID, name: "AskUserQuestion", input: CALL.tool_input }])
const ANSWERED = line("user", [{ type: "tool_result", tool_use_id: ID, content: "The person answered." }], { toolUseResult: { questions: CALL.tool_input.questions, answers: { "Which fruit should the page show?": "Pears" } } })

interface World {
  rig: Rig
  file: string
  follow(app?: Rig["app"], cursor?: { epoch: string; revision: number; lastOrder: number }): Promise<any>
  updates(app?: Rig["app"]): any[]
}
async function world(run: (w: World) => Promise<void>, o: RigOptions = {}): Promise<void> {
  const dir = tempDir("chat")
  const file = path.join(dir, `${SID}.jsonl`)
  writeFileSync(file, ASKED)
  const rig = await makeRig(o)
  rig.sessions.add(SID, { pid: 7 })
  const chats = new Chats({
    clock: rig.clock, timer: { after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) } }, locate: async () => ({ at: { agent: "claude_code", sessionId: SID, path: file } }),
    settledBy: rig.server.chat.settledBy,
  } as never)
  const all = conversationHandlers({ chats, files: {}, finder: {}, sessions: {}, clock: rig.clock } as never) as unknown as Handlers
  const chat = rig.server.chat.withAsks({ "chat.follow": all["chat.follow"], "chat.unfollow": all["chat.unfollow"], "chat.page": all["chat.page"] } as Handlers)
  rig.core.serve(chat)
  try {
    await run({
      rig, file,
      follow: async (app = rig.app, cursor) => {
        const a = await app.request("chat.follow", { conversation: { sessionId: SID }, ...(cursor ? { cursor } : {}) })
        assert.ok(a.ok, JSON.stringify(a))
        return a.ok
      },
      updates: (app = rig.app) => app.frames.filter((f) => f.type === "chat_update"),
    })
  } finally {
    await rig.close()
    chats.stop()
    removeDir(dir)
  }
}
const theAsk = (entries: any[]) => entries.findLast((e) => e.kind === "ask" && e.askId === `call-${ID}`)
const open = (rig: Rig) => rig.sessions.get(SID)!.summary.asks as any[]

test("VS-1: a question the agent put back on its own screen is still open in the chat, told as it happens, numbered without a gap, and for whoever comes later", { timeout: 60_000 }, () => world(async ({ rig, follow, updates }) => {
  await rig.claude.send(CALL)
  const call = rig.claude.call(permissionOf(CALL))
  await until(() => open(rig).length === 1)
  await rig.time!.leap(HOOK_HELD_DAYS * 86_400_000)
  const phone = rig.appOn(DEVICES.pixel)
  const first = await follow(phone)
  assert.equal(theAsk(first.entries).stillOpen, false, "open as usual: it stands in the session itself")
  // Claude Code itself lets go of its hook.
  call.cut()
  await until(async () => (await rig.time!.advance(1_000), updates(phone).length > 0))
  const u = updates(phone)[0]
  assert.deepEqual([u.epoch, u.revision, u.removed, u.appends, u.upserts.length], [first.epoch, first.revision + 1, [], [], 1])
  assert.deepEqual({ ...theAsk(u.upserts), stillOpen: false }, theAsk(first.entries), "the same entry in its place")
  assert.equal(theAsk(u.upserts).stillOpen, true)
  const other = rig.appOn(DEVICES.laptop)
  assert.equal(theAsk((await follow(other)).entries).stillOpen, true)
  assert.equal(theAsk((await other.request("chat.page", { conversation: { sessionId: SID }, before: 1e9, limit: 50 })).ok.entries).stillOpen, true)
}, { manual: true }))

test("once a question is answered it is open no more, and the chat says by which device: every follower, in every place", { timeout: 60_000 }, () => world(async ({ rig, file, follow, updates }) => {
  await rig.claude.send(CALL)
  const first = await follow()
  const call = rig.claude.call(permissionOf(CALL))
  await until(() => open(rig).length === 1)
  const ask = open(rig)[0]
  const reply = { kind: "answer", answers: ask.questions.map((q: any) => ({ questionId: q.id, chosen: [0] })) }
  assert.ok((await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, via: "app", reply })).ok)
  await call.answer
  appendFileSync(file, ANSWERED)
  await until(() => theAsk(updates().flatMap((u) => u.upserts))?.settled)
  const e = theAsk(updates().flatMap((u) => u.upserts))
  assert.equal(e.settled.by, "other_device")
  assert.equal(e.settled.deviceName, "Priya's phone")
  assert.equal(e.stillOpen, false)
  assert.deepEqual(updates().map((u) => u.revision), updates().map((_u, i) => first.revision + 1 + i))
}))

test("a question whose settling nobody here saw: the chat says what the file does, and nothing is made up", { timeout: 60_000 }, () => world(async ({ rig, file, follow }) => {
  assert.equal(rig.server.chat.settledBy(`call-${ID}`), undefined)
  appendFileSync(file, ANSWERED)
  assert.equal(theAsk((await follow()).entries).settled.by, "computer")
}))

test("an ask about a tool stands in the chat where it was asked, and folds to its outcome: for who looks, for who comes later, and page by page", { timeout: 60_000 }, () => world(async ({ rig, file, follow, updates }) => {
  const first = await follow()
  const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
  await until(() => updates().length === 1)
  const ask = open(rig)[0]
  const sample = (loadSample("chat.follow.answer").value as any).ok.entries.find((e: any) => e.askKind === "tool")
  const entry = updates()[0].upserts[0]
  assert.deepEqual([entry.askId, entry.askKind, entry.short.text, entry.settled, entry.stillOpen], [ask.id, "tool", "rm notes.txt", undefined, false])
  assert.ok(entry.order > first.entries.at(-1).order)
  await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, via: "app", reply: { kind: "allow_once" } })
  await call.answer
  const folded = updates().at(-1).upserts[0]
  assert.deepEqual({ ...folded, settled: { ...folded.settled, at: 0, deviceName: "" } }, { ...entry, settled: { ...sample.settled, at: 0, deviceName: "" } }, "settled as in the sample")
  appendFileSync(file, line("assistant", [{ type: "text", text: "The notes are gone." }], {}, Date.now() + 1_000))
  await until(() => updates().flatMap((u) => u.upserts).some((e: any) => e.kind === "reply"))
  assert.deepEqual(updates().map((u) => u.revision), updates().map((_u, i) => first.revision + 1 + i))
  const later = await follow(rig.appOn(DEVICES.laptop))
  assert.deepEqual(later.entries.map((e: any) => e.kind).slice(-3), ["ask", "ask", "reply"])
  assert.deepEqual(later.entries.find((e: any) => e.askId === ask.id), folded)
  const page = async (before: number, limit: number) => (await rig.app.request("chat.page", { conversation: { sessionId: SID }, before, limit })).ok
  const newest = await page(1e9, 2)
  assert.deepEqual(newest.entries.map((e: any) => e.id), later.entries.slice(-2).map((e: any) => e.id))
  assert.equal(newest.reachedStart, false)
  assert.deepEqual((await page(newest.entries[0].order, 50)).entries.map((e: any) => e.id), later.entries.slice(0, -2).map((e: any) => e.id))
}))

test("an ask that came and went while an app was away is there when it comes back with its cursor; one asked before anybody looked stands behind what was written then", { timeout: 60_000 }, () => world(async ({ rig, follow }) => {
  const settled = async (command: string) => {
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash", { tool_input: { command } }))
    await until(() => open(rig).length === 1)
    const ask = open(rig)[0]
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, via: "app", reply: { kind: "refuse" } })
    await call.answer
    return ask.id as string
  }
  const before = await settled("ls /w/shed")
  const first = await follow()
  assert.equal(first.entries.at(-1).askId, before)
  await rig.app.request("chat.unfollow", { conversation: { sessionId: SID } })
  const away = await settled("ls /w/barn")
  const back = await follow(rig.app, { epoch: first.epoch, revision: first.revision, lastOrder: first.entries.at(-1).order })
  assert.equal(back.reset, false)
  assert.deepEqual(back.entries.filter((e: any) => e.askKind === "tool").map((e: any) => [e.askId, e.settled.outcome]), [[away, "refused"]])
  assert.equal(back.revision, first.revision + 2)
}))

test("TS-126: work outside stands in the chat from the first moment, open on the agent's own screen, as in the sample", { timeout: 60_000 }, () => {
  const turned = new FakeTurned()
  turned.next = { kind: "outside", what: "helper", need: "docker", reason: "needs the images", helperType: "general-purpose", task: "Build the image." }
  return world(async ({ rig, follow, updates }) => {
    turned.held.add(SID)
    await follow()
    await rig.claude.gate(hook("PreToolUse", SID, "Agent"))
    await until(() => updates().length === 1)
    const sample = loadSample("chat_update~asked-to-run-outside").value as any
    const u = updates()[0]
    const [e] = u.upserts
    assert.equal(e.askId, open(rig)[0].id)
    const [like] = sample.upserts
    assertSameMeaning({ ...u, seq: sample.seq, conversation: sample.conversation, epoch: sample.epoch, revision: sample.revision, upserts: [{ ...e, id: like.id, order: like.order, at: like.at, askId: like.askId }] }, sample)
  }, { turned: { port: turned, program: () => "/w/bin/nebrio" } })
})

// ---------------------------------------------------------------------------------------------------------------------
// The numbering, by itself, in every order

/** The chat as the reader has it: numbered updates, a log, pages. It knows nothing of what is still open. */
class Reader {
  epoch = "e1"
  revision = 0
  entries = new Map<string, ChatEntry>()
  log: { revision: number; ids: string[] }[] = []
  followers = new Set<(u: any) => void>()
  gate: Promise<void> | undefined
  put(id: string, more: Record<string, unknown>): void {
    const order = this.entries.get(id)?.order ?? this.entries.size * 1_000
    const e = { id, order, at: order, ...more } as ChatEntry
    this.entries.set(id, e)
    this.revision++
    this.log.push({ revision: this.revision, ids: [id] })
    for (const f of [...this.followers]) f(structuredClone({ type: "chat_update", conversation: { sessionId: "s" }, epoch: this.epoch, revision: this.revision, upserts: [e], removed: [], appends: [] }))
  }
  again(): void {
    this.epoch += "+"
    this.revision = 1
    this.log = []
    for (const f of [...this.followers]) f({ type: "chat_update", conversation: { sessionId: "s" }, epoch: this.epoch, revision: 1, upserts: [], removed: [], appends: [] })
  }
  handlers: any = {
    "chat.follow": async (req: any, ctx: RequestContext) => {
      const ch = ctx.follow("chat:s/")
      const send = (u: any) => ch.send(u)
      const c = req.cursor
      const same = c && c.epoch === this.epoch && c.revision <= this.revision
      const ids = same ? new Set(this.log.filter((l) => l.revision > c.revision).flatMap((l) => l.ids)) : undefined
      const answer = structuredClone({ epoch: this.epoch, revision: this.revision, reset: !same, entries: [...this.entries.values()].filter((e) => !ids || ids.has(e.id)), removed: [], reachedStart: true })
      this.followers.add(send)
      ch.onEnd(() => this.followers.delete(send))
      await this.gate
      return { ok: answer }
    },
    "chat.page": async () => ({ ok: { entries: structuredClone([...this.entries.values()]), reachedStart: true } }),
    "chat.unfollow": async () => ({ ok: { done: true, already: false } }),
  }
}
/** An app: applies what it gets, and follows again only when the epoch is another. A gap in the numbers is a fault. */
class App {
  entries = new Map<string, any>()
  cursor: { epoch: string; revision: number } | undefined
  again = false
  #ends: (() => void)[] = []
  #waiting: any[] | undefined
  open = false
  h: any
  constructor(h: any) {
    this.h = h
  }
  #apply(u: any): void {
    if (u.epoch !== this.cursor!.epoch) return void (this.again = true)
    assert.equal(u.revision, this.cursor!.revision + 1, "a gap")
    this.cursor!.revision = u.revision
    for (const e of u.upserts) this.entries.set(e.id, e)
  }
  async follow(): Promise<void> {
    this.leave()
    this.open = true
    this.#waiting = []
    this.again = false
    const app = this
    let on = true
    const ch = { key: "chat:s/", get open() { return on }, send: (u: any) => on && (app.#waiting ? app.#waiting.push(u) : app.#apply(u)), end: () => {}, onEnd: (fn: () => void) => this.#ends.push(fn) } as unknown as Channel
    this.#ends.push(() => (on = false))
    const r = await this.h["chat.follow"]({ conversation: { sessionId: "s" }, ...(this.cursor ? { cursor: { ...this.cursor } } : {}) }, { follow: () => ch })
    if (r.ok.reset) this.entries.clear()
    for (const e of r.ok.entries) this.entries.set(e.id, e)
    this.cursor = { epoch: r.ok.epoch, revision: r.ok.revision }
    const w = this.#waiting!
    this.#waiting = undefined
    for (const u of w) this.#apply(u)
  }
  leave(): void {
    this.open = false
    for (const f of this.#ends.splice(0)) f()
  }
}
class Open {
  readonly now = new Set<string>()
  #fns = new Set<(askId: string) => void>()
  stillOpen = (id: string) => this.now.has(id)
  readonly mine = new Map<string, OwnAsk>()
  own = (id: string) => this.mine.get(id)
  ownIn = () => [...this.mine.values()]
  put(a: OwnAsk): void {
    this.mine.set(a.askId, a)
    for (const f of this.#fns) f(a.askId)
  }
  onChange = (fn: (askId: string) => void) => (this.#fns.add(fn), () => this.#fns.delete(fn))
  set(id: string, on: boolean): void {
    if (on) this.now.add(id)
    else this.now.delete(id)
    for (const f of this.#fns) f(id)
  }
}

test("orders forced: apps that come, go and come back, a file read anew, and asks of both kinds in between, in 400 orders: no gap, and every app has what is", async () => {
  const { withAsks } = await import("../src/chat-asks.ts")
  for (let seed = 1; seed <= 400; seed++) {
    // Chance that comes again with the same seed: the nth draw is the beginning of the SHA-256 (FIPS 180-4) of the seed and n.
    let drawn = 0
    const pick = (n: number) => createHash("sha256").update(`${seed} ${drawn++}`).digest().readUInt32BE() % n
    const reader = new Reader()
    const asks = new Open()
    const h = withAsks(reader.handlers, asks)
    const apps = [new App(h), new App(h), new App(h)]
    const running: Promise<void>[] = []
    let go = () => {}
    for (let i = 0; i < 40; i++) {
      const id = `a${pick(3)}`
      const app = apps[pick(3)]!
      switch (pick(10)) {
        case 0: case 1: reader.put(id, { kind: "ask", askId: `call-${id}`, askKind: "question", stillOpen: false, ...(pick(4) === 0 ? { settled: { by: "computer" } } : {}) }); break
        case 2: reader.put(`w${pick(4)}`, { kind: "words", text: String(i) }); break
        case 3: case 4: asks.set(`call-${id}`, !asks.now.has(`call-${id}`)); break
        case 5: {
          // Held between the reader's answer and this: what comes meanwhile is after it.
          go()
          await Promise.all(running.splice(0))
          if (pick(2)) reader.gate = new Promise((r) => (go = r))
          running.push(app.follow())
          reader.gate = undefined
          await null
          break
        }
        case 8: asks.put({ askId: `o${i}`, sessionId: "s", kind: "tool", short: { text: `o${i}`, cut: false, covered: false, cleaned: false }, at: reader.entries.size * 1_000 }); break
        case 9: {
          const a = [...asks.mine.values()][pick(4)]
          if (a) asks.put({ ...a, settled: { outcome: "refused", by: "computer", at: i } })
          break
        }
        case 6: if (running.length === 0) app.leave(); break
        default: if (pick(4) === 0) reader.again(); else { go(); await Promise.all(running.splice(0)) }
      }
      go = pick(3) === 0 ? (go(), () => {}) : go
      if (running.length) { if (pick(2)) { go(); await Promise.all(running.splice(0)) } }
    }
    go()
    await Promise.all(running)
    for (const a of apps) if (!a.open || a.again) await a.follow()
    for (const a of apps) {
      const want = [...reader.entries.values()].map((e: any) => (e.kind === "ask" ? { ...e, stillOpen: !e.settled && asks.now.has(e.askId) } : e))
      const [mine, read] = [true, false].map((own) => [...a.entries.values()].filter((e) => asks.mine.has(e.id) === own).sort((p, q) => p.order - q.order)) as [any[], any[]]
      assert.deepEqual(read, want.sort((p: any, q: any) => p.order - q.order), `order ${seed}`)
      assert.deepEqual(mine.map(({ order: _o, id: _i, kind: _k, askKind: _a, ...e }) => e).sort((p, q) => p.askId.localeCompare(q.askId)),
        [...asks.mine.values()].map(({ sessionId: _s, kind: _k, ...e }) => ({ ...e, stillOpen: false })).sort((p, q) => p.askId.localeCompare(q.askId)), `own, order ${seed}`)
      assert.equal(new Set([...a.entries.values()].map((e) => e.order)).size, a.entries.size, "each in a place of its own")
      assert.deepEqual(mine.map((e) => [e.id, e.order]), [...apps[0]!.entries.values()].filter((e) => asks.mine.has(e.id)).sort((p, q) => p.order - q.order).map((e) => [e.id, e.order]), "the same place for every app")
    }
  }
})

test("who settled what is remembered to a bound, and only what somebody here saw", () => {
  const c = new ChatAsks()
  for (let i = 0; i < CHAT_SETTLED_MAX + 10; i++) c.settled(`call-t${i}`, { outcome: "answered", by: "this_device", deviceName: "Larkspur L2", at: 1 })
  assert.equal(c.settledBy("call-t0"), undefined)
  assert.deepEqual(c.settledBy(`call-t${CHAT_SETTLED_MAX}`), { by: "other_device", deviceName: "Larkspur L2" })
  c.settled("call-n", { outcome: "stopped_unanswered", by: "nobody", at: 1 })
  assert.deepEqual(c.settledBy("call-n"), { by: "nobody" })
  c.settled("call-g", { outcome: "gone", by: "computer", at: 1 })
  assert.equal(c.settledBy("call-g"), undefined, "the file knows better")
})
