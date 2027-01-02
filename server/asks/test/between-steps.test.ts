/**
 * The server ends between any two steps of a message's way: after that nothing of it does anything more, what it had written stays on the disk, what it
 * had typed stays in the terminal. Another one starts on the same folder, and the app, which sends again what it has no answer to, comes back. A message
 * is then with the agent once, or it stands with the session as one that may have arrived; never twice, and never gone without a word.
 *
 * Every scene is gone through once whole, which counts its steps, and then once for each step at which it ends; for some the second server ends too.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import type { QueuedMessage, SendResult } from "../../codec/src/index.ts"
import { wordsDigest, type HeldTerminal, type Outcome, type TypeRequest, type Typist } from "../../terminals/src/index.ts"
import { createDesk, type DeskServer } from "../src/desk.ts"
import { BOX_DRAWN_MS, RETURN_AFTER_MS, STOP_WAITS_MS } from "../src/numbers.ts"
import type { Codex } from "../src/ports.ts"
import { DEVICES, FakeSessions, flush, ManualTime, openStorage, removeDir, tempDir, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const NEXT = "7c2a1f3b-orchard"
const T = "t-orchard"
const WORDS = "Prune the old pear tree."
const never = (): Promise<never> => new Promise(() => {})

/** What goes on when a server ends: the agent, its terminal's box, its conversation. */
class Agent {
  box = ""
  readonly said: string[] = []
  readonly codexHas: string[] = []
  /** Somebody at the terminal empties the box before the next server starts. */
  enter(): void {
    if (this.box !== "") this.said.push(this.box)
    this.box = ""
  }
}

/** One server's life. Every step asks it whether it still lives; the `endsAt`th finds that it doesn't, and then none goes on. */
class Life {
  steps = 0
  ended = false
  readonly names: string[] = []
  readonly endsAt: number
  constructor(endsAt: number) {
    this.endsAt = endsAt
  }
  async step(name: string): Promise<void> {
    if (this.ended) return never()
    this.names.push(name)
    if (this.steps++ === this.endsAt) {
      this.ended = true
      return never()
    }
  }
  /** A store whose every write has a step before and one after it. */
  around<S extends object>(store: S, writes: readonly string[]): S {
    return new Proxy(store, {
      get: (target, key) => {
        const v = Reflect.get(target, key) as unknown
        if (typeof v !== "function") return v
        if (!writes.includes(String(key))) return v.bind(target)
        return async (...a: unknown[]) => {
          await this.step(`before ${String(key)}`)
          const r = await (v as (...a: unknown[]) => Promise<unknown>).apply(target, a)
          await this.step(`after ${String(key)}`)
          return r
        }
      },
    })
  }
}

const typistOf = (life: Life, agent: Agent): Typist => {
  const not = async (): Promise<Outcome> => ({ outcome: "not_done", why: "stale" })
  return {
    type: not, stop: not, press: not, point: not, mode: not,
    async say(_id: string, req: TypeRequest): Promise<Outcome> {
      await life.step("look")
      if (agent.box !== "") return { outcome: "not_done", why: "terminal_has_words", terminalWords: { text: agent.box, digest: wordsDigest(agent.box) } }
      await req.step?.("keys")
      await life.step("before the words")
      agent.box = req.text
      await life.step("after the words")
      await req.step?.("enter")
      await life.step("before Enter")
      agent.enter()
      await life.step("after Enter")
      return { outcome: "done" }
    },
    async send(_id: string, digest: string): Promise<Outcome> {
      await life.step("look at the words")
      if (agent.box === "" || wordsDigest(agent.box) !== digest) return { outcome: "not_done", why: "stale" }
      agent.enter()
      await life.step("after the later Enter")
      return { outcome: "done" }
    },
  }
}

interface Server { desk: DeskServer; time: ManualTime; kept(): { sessionId: string; queued: QueuedMessage; returnAt?: number }[]; shown(): QueuedMessage[]; told: { type: string; [k: string]: unknown }[]; idle(): Promise<void>; first(): Promise<unknown> }

async function start(dir: string, life: Life, agent: Agent, sessions: FakeSessions, time: ManualTime): Promise<Server> {
  const storage = await openStorage(path.join(dir, "state"), time)
  sessions.forgetParts()
  const told: Server["told"] = []
  const terminals = {
    list: () => [{ terminalId: T, screen: { kind: "box", working: false, ...(agent.box !== "" ? { words: agent.box } : {}) } }] as unknown as HeldTerminal[],
    onChange: () => () => {},
    tracker: () => undefined,
  }
  const codex: Codex = {
    drives: (sid) => sessions.get(sid)?.summary.agent === "codex",
    async send(_sid, words) {
      await life.step("before Codex")
      agent.codexHas.push(words)
      await life.step("after Codex")
      return { outcome: "done" }
    },
    stop: async () => ({ outcome: "done" }),
  }
  // Of a server that ended nobody hears anything more, and it hears of nobody.
  const seen = new Proxy(sessions, {
    get: (target, key) => {
      const v = Reflect.get(target, key) as unknown
      if (key === "onChange") return (fn: (id: string, k: never) => void) => target.onChange((id, k) => void (life.ended || fn(id, k as never)))
      if (key === "part") return (...a: Parameters<FakeSessions["part"]>) => (life.ended ? undefined : target.part(...a))
      return typeof v === "function" ? v.bind(target) : v
    },
  })
  const desk = createDesk({
    sessions: seen, terminals: terminals as never, codex, typist: () => typistOf(life, agent),
    stores: {
      kept: life.around(storage.kept, ["keep", "change", "setOnItsWay", "move", "take", "setReturnAt"]), refusedCalls: storage.refusedCalls,
      remembered: life.around(storage.remembered, ["rememberMessage"]), waiting: storage.waiting,
    },
    timesSaid: async (_sid, words) => [...agent.said, ...agent.codexHas].filter((s) => s === words).length,
    tell: (n) => void told.push(n as never), deviceName: () => "Priya's phone", computerName: () => "attic-box", ruleFiles: () => ({}), managedFolder: path.join(dir, "managed"),
    hooks: { key: "testkeytestkeytestkeytestkey2345" }, clock: time, timer: time,
  })
  return {
    desk, time, told,
    kept: () => storage.kept.list() as never,
    shown: () => [...sessions.known.values()].flatMap((k) => k.summary.queue),
    idle: () => storage.idle(),
    first: () => storage.kept.keep({ sessionId: SID, deviceId: DEVICES.pixel, queued: { messageId: "m-1", text: WORDS, attachments: [], writtenAt: time.now(), where: "kept_by_server", changeable: true } }),
  }
}

/** Waits until nothing goes on any more: a slow disk may keep a server at one step for longer than any number of turns of the loop. */
async function quiet(life: Life, s: Server): Promise<void> {
  for (let before = -1; before !== life.steps; ) {
    before = life.steps
    await flush(2)
    await s.idle()
  }
}

interface Scene {
  name: string
  words?: string
  codex?: true
  /** What the app does besides sending: before it, in the first life. */
  before?(s: Server, sessions: FakeSessions): void | Promise<void>
  after?(s: Server, sessions: FakeSessions): void | Promise<void>
  more?: Record<string, unknown>
  /** Not sent by the app: put on the disk by who started the session, which then says that it may go. */
  started?: true
  /** What happens at the terminal between the two servers. */
  between?(agent: Agent): void
}

/** The app's side: it sends, and sends again under the same id as long as it has no answer. */
async function gone(scene: Scene, ends: readonly number[]): Promise<{ agent: Agent; last: Server; steps: number[]; names: string[]; answers: SendResult[] }> {
  const dir = tempDir("steps")
  const agent = new Agent()
  const sessions = new FakeSessions()
  sessions.add(SID, scene.codex ? { agent: "codex", control: "types", place: "codex_server" as never } : { terminalId: T })
  const time = new ManualTime()
  sessions.clock = time
  let answer: SendResult | undefined
  const answers: SendResult[] = []
  const steps: number[] = []
  let names: string[] = []
  let last!: Server
  try {
    for (const [i, at] of [...ends, Number.POSITIVE_INFINITY].entries()) {
      const life = new Life(at)
      last = await start(dir, life, agent, sessions, time)
      if (i === 0) await scene.before?.(last, sessions)
      if (scene.started) {
        if (i === 0) await last.first()
        last.desk.desk.flush(SID)
      } else if (!answer) {
        const sent = Promise.resolve(last.desk.handlers["message.send"]!({ type: "message.send", requestId: "r-1", sessionId: SID, messageId: "m-1", text: scene.words ?? WORDS, attachments: [], ...scene.more } as never, { deviceId: DEVICES.pixel } as never))
        void sent.then((r) => {
          const ok = (r as { ok?: SendResult }).ok
          if (ok) answers.push(answer = ok)
        })
      }
      await quiet(life, last)
      await scene.after?.(last, sessions)
      for (let n = 0; n < 8 && !life.ended; n++) {
        await time.advance(5_000)
        await quiet(life, last)
      }
      steps.push(life.steps)
      if (i === 0) names = life.names
      await last.idle()
      // A server that ended does nothing more; one that lived is stopped in order.
      if (life.ended) scene.between?.(agent)
      else await last.desk.stop()
    }
    return { agent, last, steps, names, answers }
  } finally {
    removeDir(dir)
  }
}

/** Once with the agent, and nowhere else; or nowhere, and then the person is told. */
function judged(scene: Scene, r: Awaited<ReturnType<typeof gone>>, where: string): "arrived" | "may_have_arrived" {
  const has = [...r.agent.said, ...r.agent.codexHas].filter((s) => s === (scene.words ?? WORDS)).length
  assert.ok(has <= 1, `${where}: the agent has it ${has} times`)
  const left = r.last.kept()
  if (left.length === 0) {
    assert.equal(has, 1, `${where}: it is nowhere, and nobody was told`)
    assert.equal(r.agent.box, "", `${where}: something was left in the box`)
    return "arrived"
  }
  assert.deepEqual(left.map((m) => m.queued.messageId), ["m-1"], where)
  assert.deepEqual(r.last.shown().map((q) => [q.messageId, q.heldBecause, q.changeable]), [["m-1", "may_have_arrived", true]], where)
  return "may_have_arrived"
}

const menuOpen = (_s: Server, sessions: FakeSessions): void => sessions.set(SID, (_k, s) => (s.menu = { kind: "unreadable", showingId: "unreadable-6b1f" }))
const menuGone = (_s: Server, sessions: FakeSessions): void => {
  if (sessions.get(SID)!.summary.menu) sessions.set(SID, (_k, s) => delete s.menu)
}

const SCENES: Scene[] = [
  { name: "sent to a session at rest" },
  { name: "kept behind a menu, and sent once that is gone", before: menuOpen, after: menuGone },
  { name: "set for a moment", more: { later: { kind: "at", at: new ManualTime().now() + 5_000 } } },
  { name: "the first message of a session, which whoever started it put on the disk", started: true },
]

for (const scene of SCENES) {
  test(`whichever step the server ends at, the agent has it once: ${scene.name}`, { timeout: 240_000 }, async () => {
    const whole = await gone(scene, [])
    assert.equal(judged(scene, whole, "undisturbed"), "arrived")
    const n = whole.steps[0]!
    assert.ok(n >= 10, `only ${n} steps: ${whole.names.join(", ")}`)
    for (let at = 0; at < n; at++) {
      const r = await gone(scene, [at])
      // What is in the box still wants its Enter, and without an Enter nothing arrived: so here it can always be told.
      assert.equal(judged(scene, r, `ended at ${at}, ${whole.names[at]}`), "arrived", `ended at ${at}, ${whole.names[at]}`)
    }
  })
}

test("the second server ends as well, wherever", { timeout: 400_000 }, async () => {
  const scene = SCENES[1]!
  const n = (await gone(scene, [])).steps[0]!
  for (let at = 0; at < n; at++) {
    const m = (await gone(scene, [at])).steps[1]!
    for (let then = 0; then < m; then += 2) judged(scene, await gone(scene, [at, then]), `ended at ${at} and then at ${then}`)
  }
})

test("somebody empties the box before the next server starts: it can't be told, so it isn't typed again, and the person is told", { timeout: 120_000 }, async () => {
  const scene: Scene = { name: "emptied", between: (a) => void (a.box = "") }
  const { names } = await gone(scene, [])
  const at = (name: string): number => names.indexOf(name)
  // No Enter was pressed: it can't have arrived, and goes.
  assert.equal(judged(scene, await gone(scene, [at("after the words")]), "before the Enter was due"), "arrived")
  const r = await gone(scene, [at("before Enter")])
  assert.equal(judged(scene, r, "before Enter"), "may_have_arrived")
  assert.deepEqual(r.agent.said, [])
  // The app, which had no answer, hears that it stands with the session.
  assert.deepEqual(r.answers.map((a) => a.delivered), ["kept"])
})

test("Codex takes a message in one piece: whether it did, only its conversation tells", { timeout: 120_000 }, async () => {
  const scene: Scene = { name: "codex", codex: true }
  const whole = await gone(scene, [])
  assert.equal(judged(scene, whole, "undisturbed"), "arrived")
  for (let at = 0; at < whole.steps[0]!; at++) {
    const r = await gone(scene, [at])
    const unsure = ["after keep", "before Codex"].includes(whole.names[at]!)
    assert.equal(judged(scene, r, whole.names[at]!), unsure ? "may_have_arrived" : "arrived", whole.names[at])
  }
})

test("one that may have arrived holds up nothing behind it, goes when the person says so, comes back when they take it, and with the session's end", { timeout: 60_000 }, async () => {
  for (const wish of ["again", "back", "nothing", "late"] as const) {
    const dir = tempDir("unsure")
    const agent = new Agent()
    const sessions = new FakeSessions()
    sessions.add(SID, { terminalId: T })
    const time = new ManualTime()
    sessions.clock = time
    const ctx = { deviceId: DEVICES.pixel } as never
    const ask = (s: Server, type: string, more: Record<string, unknown>) => s.desk.handlers[type as "message.send"]!({ type, requestId: `r-${type}`, sessionId: SID, messageId: "m-1", ...more } as never, ctx) as Promise<any>
    try {
      const names = (await gone({ name: "count" }, [])).names
      const short = new Life(names.indexOf("before Enter"))
      const one = await start(dir, short, agent, sessions, time)
      void ask(one, "message.send", { text: WORDS, attachments: [] })
      while (!short.ended) await flush()
      await one.idle()
      agent.box = ""
      const long = new Life(Number.POSITIVE_INFINITY)
      const s = await start(dir, long, agent, sessions, time)
      await quiet(long, s)
      const pass = async (ms: number): Promise<void> => {
        await time.advance(ms)
        await quiet(long, s)
      }
      // While it is looked for, nobody can take it: the agent may have it.
      assert.equal((await ask(s, "queue.remove", {})).refused.cause, "busy")
      await pass(BOX_DRAWN_MS)
      assert.equal(s.shown()[0]!.heldBecause, "may_have_arrived")
      assert.equal((await ask(s, "message.send", { messageId: "m-2", text: "And the cherry.", attachments: [] })).ok.delivered, "typed")
      assert.deepEqual(agent.said, ["And the cherry."])
      if (wish === "again") {
        assert.ok((await ask(s, "queue.change", { text: WORDS })).ok)
        await pass(1_000)
        assert.deepEqual(agent.said, ["And the cherry.", WORDS])
      } else if (wish === "back") {
        assert.equal((await ask(s, "queue.remove", {})).ok.text, WORDS)
      } else if (wish === "nothing") {
        sessions.set(SID, (k) => {
          delete k.terminalId
          delete k.pid
        })
        // The hour counts from when that is on the disk.
        await until(async () => (await time.advance(1_000), s.kept().every((m) => m.returnAt !== undefined)))
        await pass(RETURN_AFTER_MS + 60_000)
        await until(() => s.told.some((n) => n.type === "message_returned"))
        const [news] = s.told.filter((n) => n.type === "message_returned")
        assert.deepEqual([news!.messageId, news!.text, news!.why], ["m-1", WORDS, "may_have_arrived"])
      } else {
        // The agent was slower than anybody waits: its conversation has it after all.
        agent.said.push(WORDS)
        sessions.set(SID, () => {})
        await pass(1_000)
      }
      await until(() => s.kept().length + s.shown().length === 0, 30_000, wish)
      assert.deepEqual([s.kept().length, s.shown().length], [0, 0], wish)
      await s.desk.stop()
      await s.idle()
    } finally {
      removeDir(dir)
    }
  }
})

test("what follows to another conversation is never in both, and never in neither", { timeout: 120_000 }, async () => {
  for (let at = 0; ; at++) {
    const dir = tempDir("follow")
    const agent = new Agent()
    const sessions = new FakeSessions()
    sessions.add(SID, { terminalId: T, menu: { kind: "unreadable", showingId: "unreadable-6b1f" } })
    const time = new ManualTime()
    sessions.clock = time
    try {
      const first = await start(dir, new Life(Number.POSITIVE_INFINITY), agent, sessions, time)
      for (const id of ["m-1", "m-2"]) await first.desk.handlers["message.send"]!({ type: "message.send", requestId: id, sessionId: SID, messageId: id, text: `${WORDS} ${id}`, attachments: [] } as never, { deviceId: DEVICES.pixel } as never)
      await first.desk.stop()
      await first.idle()
      const life = new Life(at)
      const s = await start(dir, life, agent, sessions, time)
      s.desk.desk.follow(SID, NEXT)
      await quiet(life, s)
      const where = s.kept().map((m) => `${m.queued.messageId} ${m.sessionId === SID ? "old" : "new"}`).sort()
      assert.ok(["m-1 old,m-2 old", "m-1 new,m-2 new"].includes(where.join()), `ended at ${at}: ${where.join()}`)
      if (!life.ended) return assert.equal(where.join(), "m-1 new,m-2 new")
    } finally {
      removeDir(dir)
    }
  }
})

test("an orderly stop waits for a message in mid-typing, begins no other, and doesn't wait for ever", { timeout: 60_000 }, async () => {
  for (const hangs of [false, true]) {
    const dir = tempDir("stop")
    const agent = new Agent()
    const sessions = new FakeSessions()
    sessions.add(SID, { terminalId: T })
    const time = new ManualTime()
    sessions.clock = time
    try {
      const life = new Life(Number.POSITIVE_INFINITY)
      const plain = life.step.bind(life)
      let go!: () => void
      const held = new Promise<void>((r) => (go = r))
      let there = false
      life.step = async (name) => {
        if (name !== "before Enter") return plain(name)
        there = true
        return held
      }
      const s = await start(dir, life, agent, sessions, time)
      const send = (id: string) => s.desk.handlers["message.send"]!({ type: "message.send", requestId: id, sessionId: SID, messageId: id, text: `${WORDS} ${id}`, attachments: [] } as never, { deviceId: DEVICES.pixel } as never) as Promise<any>
      const first = send("m-1")
      while (!there) await flush()
      const began = Date.now()
      const stopped = s.desk.stop()
      const second = send("m-2")
      await flush()
      assert.deepEqual(agent.said, [], "it is in the middle of it")
      if (!hangs) go()
      await stopped
      const took = Date.now() - began
      if (hangs) {
        assert.ok(took >= STOP_WAITS_MS - 50 && took < 4 * STOP_WAITS_MS, `${took} ms`)
        assert.deepEqual(agent.said, [])
        assert.deepEqual(s.kept().map((m) => m.queued.messageId), ["m-1"], "it is on the disk, to be looked for")
      } else {
        assert.ok(took < STOP_WAITS_MS, `${took} ms`)
        assert.deepEqual([(await first).ok.delivered, (await second).ok.delivered], ["typed", "kept"])
        assert.deepEqual(agent.said, [`${WORDS} m-1`])
        assert.deepEqual(s.kept().map((m) => m.queued.messageId), ["m-2"])
      }
      await s.idle()
    } finally {
      removeDir(dir)
    }
  }
})
