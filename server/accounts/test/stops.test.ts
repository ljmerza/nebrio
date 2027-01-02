/**
 * Going on after a limit, a sign-in or a provider's trouble (PROTOCOL §6.10; SAFETY AS-25, AS-27 to AS-29, TS-20): what is typed, when, to whom, and
 * when nothing is. The sessions run a made-up agent in terminals the server really holds; the clock is the test's.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { LIMIT, appendLines, baseSummary, makeWorld, sample, sleep, startProvider, until, type Frame, type World } from "./kit/world.ts"
import { standinCodex } from "./kit/codex.ts"
import { DAY, HOUR, MIN, boxEmpty, askToGoOn, failed, goesOn, limited, notice, offered, person, reply, sent, session, setState, refusedSignIn, stopOf, typeThere, waits, wordsIn, type Stopped } from "./kit/stopped.ts"
import type { IsolatedAgain } from "../src/index.ts"
import { TAKEN_WAIT } from "../src/limits.ts"
import { GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN, OFFERED, UNARRANGED } from "../src/says.ts"

const KEY = "sk-or-good-key-0001"

async function world(run: (w: World) => Promise<void>, o: Parameters<typeof makeWorld>[0] = {}): Promise<void> {
  const w = await makeWorld(o)
  try {
    await run(w)
    w.app.assertValid()
  } finally {
    await w.close()
  }
}
const inOrder = async <T>(n: number, make: (i: number) => Promise<T>): Promise<T[]> => {
  const out: T[] = []
  for (let i = 1; i <= n; i++) out.push(await make(i))
  return out
}
const to = (w: World, at: number): Promise<void> => w.time.advance(Math.max(0, at - w.time.now()))

test("AS-29: three sessions at one limit: one card; each goes on once, a minute after the end and twenty seconds apart; a corrected end moves the time only", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const end = now + 2 * HOUR
  const ts = await inOrder(3, (i) => session(w, `s-${i}`, [limited(now - i * 1_000, end)]))
  await until(() => ts.every((t) => goesOn(w, t)), 30_000, "three arranged")
  assert.deepEqual(ts.map((t) => stopOf(w, t.id)!.whatNext.at - end).sort((a, b) => a - b), [MIN, MIN + 20_000, MIN + 40_000])
  const cards = () => new Set(w.app.events("agent_changed").filter((f) => f.agent.account.state === "stopped").map((f) => f.agent.account.occurrence))
  assert.equal(cards().size, 1)
  appendLines(ts[0]!.file, [limited(now + 1_000, end + MIN)])
  w.sessions.change("s-1", () => {})
  await until(() => w.app.agent("claude_code")!.account.trouble?.endsAt === end + MIN, 30_000, "the corrected end")
  assert.equal(cards().size, 1, "nobody is told of it a second time")
  await to(w, end + 90_000)
  assert.deepEqual(ts.map(sent), [[], [], []], "nothing before a minute after the end")
  for (let i = 0; i < 6; i++) await to(w, w.time.now() + 20_000).then(() => sleep(150))
  await until(() => ts.every((t) => sent(t).length === 1), 15_000, () => `each went on (${JSON.stringify(ts.map((t) => [sent(t), stopOf(w, t.id)]))})`)
  await until(() => w.app.agent("claude_code")!.account.state !== "stopped", 30_000, "the card went")
  for (let i = 0; i < 4; i++) await w.time.advance(21_000)
  assert.deepEqual(ts.map(sent), [[GO_ON_AFTER_LIMIT], [GO_ON_AFTER_LIMIT], [GO_ON_AFTER_LIMIT]], "once each, however long one waits")
}))

test("AS-29: a stop is claimed on disk before anything is typed: what is claimed already, or can't be written down, isn't typed", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const end = now + HOUR
  const t = await session(w, "s-1", [limited(now - 1_000, end)])
  await until(() => goesOn(w, t), 30_000, "arranged")
  w.storage.continuations.claim = async () => false
  await to(w, end + 2 * MIN)
  await until(() => offered(w, "s-1") === "cleared", 30_000, "offered")
  assert.deepEqual(sent(t), [])
}))

test("leave_it: said on two devices it stays so, without an error; after the end when_clear sends it on", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const end = now + HOUR
  const t = await session(w, "s-1", [limited(now - 1_000, end)])
  await until(() => goesOn(w, t), 30_000, "arranged")
  assert.deepEqual((await askToGoOn(w, "s-1", "leave_it")).ok, sample("session.go_on.answer").ok)
  assert.deepEqual((await askToGoOn(w, "s-1", "leave_it", await w.device(1))).ok, sample("session.go_on.answer").ok)
  assert.equal(w.app.session("s-1")!.goOnSwitch, false)
  await to(w, end + 5 * MIN)
  assert.deepEqual(sent(t), [])
  const go = await askToGoOn(w, "s-1", "when_clear")
  assert.equal(go.ok.whatNext.kind, "by_itself", JSON.stringify(go))
  assert.equal(w.app.session("s-1")!.goOnSwitch, true)
  await w.time.advance(1_000)
  await until(() => sent(t).length === 1, 30_000, "sent on")
}))

test("when_clear is the person's word however far off the end is; the answer is as the sample has it; now is refused until the way is clear", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const end = now + 3 * DAY + 11 * HOUR
  const t = await session(w, "s-1", [limited(now - 1_000, end, "seven_day", "You've hit your weekly limit")])
  await until(() => offered(w, "s-1") === "if_arranged", 30_000, "too far off")
  const early = await askToGoOn(w, "s-1", "now")
  assert.deepEqual([early.refused.cause, early.refused.says], ["busy", "What stopped it isn't over, so nothing was sent."])
  const { whatNext: want } = sample("session.go_on.answer~arranged").ok
  assert.deepEqual((await askToGoOn(w, "s-1", "when_clear")).ok.whatNext, { ...want, at: end + MIN })
  w.time.jump(end - now)
  await to(w, end + 2 * MIN)
  await until(() => sent(t).length === 1, 30_000, "sent on")
}))

test("a wall nobody knows the end of: with the person's word it goes on once the way is found clear", LIMIT, () => world(async (w) => {
  const t = await session(w, "s-1", [failed(w.time.now() - 1_000, "API Error: 529 Overloaded", { status: 529 })])
  await until(() => offered(w, "s-1") === "if_arranged", 30_000, "end not known")
  assert.deepEqual((await askToGoOn(w, "s-1", "when_clear")).ok.whatNext, { kind: "by_itself", after: "limit" })
  await w.time.advance(31 * MIN)
  // Its moment is the one at which the way is found clear: the look at its file may end after the clock has been moved.
  await until(async () => {
    await w.time.advance(1_000)
    return sent(t).length === 1
  }, 10_000, "sent on")
}))

test("AS-28: half a sentence in the terminal is never wiped, overwritten or sent: going on is offered, and refused while the words stand there", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const end = now + HOUR
  const t = await session(w, "s-1", [limited(now - 1_000, end)])
  await until(() => goesOn(w, t), 30_000, "arranged")
  typeThere(w, t, "and then the bl")
  await until(() => wordsIn(w, t) === "and then the bl", 30_000, "the words in the box")
  await to(w, end + 2 * MIN)
  await until(() => offered(w, "s-1") === "box_taken", 30_000, "words typed")
  assert.equal(stopOf(w, "s-1")!.whatNext.lapsesAt - w.time.now() <= 2 * DAY, true)
  const go = await askToGoOn(w, "s-1", "now")
  assert.deepEqual([go.refused.cause, go.refused.says], ["busy", OFFERED.box_taken])
  assert.equal(wordsIn(w, t), "and then the bl")
  assert.deepEqual(sent(t), [])
  typeThere(w, t, "\x15")
  await until(() => boxEmpty(w, t), 30_000, "the box is empty")
  assert.ok((await askToGoOn(w, "s-1", "now")).ok)
  await until(() => sent(t).length === 1, 30_000, "sent on")
}))

test("the computer slept past the moment: up to eight hours late it still goes on, later the person is asked", LIMIT, async () => {
  for (const [late, goes] of [[7 * HOUR, true], [9 * HOUR, false]] as const) {
    await world(async (w) => {
      const now = w.time.now()
      const end = now + HOUR
      // A slow disk: what is shown as arranged must be planned already.
      const store = w.storage.continuations
      const arrange = store.arrange.bind(store)
      store.arrange = async (a) => {
        await sleep(300)
        return arrange(a)
      }
      const t = await session(w, "s-1", [limited(now - 1_000, end)])
      await until(() => goesOn(w, t), 30_000, "arranged")
      w.time.jump(end - now + MIN + late)
      await w.time.advance(10)
      if (goes) return until(() => sent(t).length === 1, 30_000, "sent on")
      await until(() => offered(w, "s-1") === "cleared", 30_000, "slept through")
      assert.deepEqual(sent(t), [])
    })
  }
})

test("AS-29: stopped again soon after each of three times it went on: the fourth is the person's to say", LIMIT, () => world(async (w) => {
  const t = await session(w, "s-1", [])
  for (let round = 1; round <= 3; round++) {
    const end = w.time.now() + 5 * MIN
    appendLines(t.file, [limited(w.time.now(), end)])
    setState(w, "s-1", "at_rest")
    await until(() => goesOn(w, t), 30_000, `arranged ${round}`)
    await to(w, end + MIN)
    await until(() => sent(t).length === round, 30_000, `sent on ${round}`)
    setState(w, "s-1", "under_way")
    await until(() => !stopOf(w, "s-1") && boxEmpty(w, t), 30_000, "at work again")
    await w.time.advance(MIN)
  }
  const end = w.time.now() + 5 * MIN
  appendLines(t.file, [limited(w.time.now(), end)])
  setState(w, "s-1", "at_rest")
  await until(() => offered(w, "s-1") === "circling", 5_000, () => `going round ${JSON.stringify(stopOf(w, "s-1"))}`)
  await to(w, end + 2 * MIN)
  assert.equal(sent(t).length, 3)
}))

async function signIn(w: World): Promise<void> {
  w.setStandin({ ...w.standinState(), auth: { loggedIn: false } })
  const { answer } = await w.app.askConfirmed("signin.start", { kind: "plan" })
  assert.ok(answer.ok, JSON.stringify(answer))
  await until(() => w.app.picture.signIn?.step?.at === "page", 30_000, "the page")
  const { attemptId, step } = w.app.picture.signIn
  const done = await w.app.ask("signin.code", { attemptId, code: `goodcode0001#${new URL(step.address).searchParams.get("state")}` })
  assert.ok(done.ok, JSON.stringify(done))
}

test("a sign-in that had ended: when somebody has signed in, the sessions go on one after another; the one somebody wrote to is only offered", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const ts = await inOrder(3, (i) => session(w, `s-${i}`, [refusedSignIn(now - i * 1_000)]))
  await until(() => ts.every((t) => goesOn(w, t)), 30_000, "all wait for the sign-in")
  assert.deepEqual(stopOf(w, "s-1")!.whatNext, { kind: "by_itself", after: "sign_in" })
  assert.equal(w.app.agent("claude_code")!.account.trouble.kind, "sign_in")
  appendLines(ts[2]!.file, [person(now + 1_000, "never mind, stop")])
  w.time.jump(2_000)
  await signIn(w)
  await until(() => [0, 1].every((i) => stopOf(w, ts[i]!.id)?.whatNext?.at !== undefined), 30_000, "two have their moment")
  const [a, b] = [0, 1].map((i) => stopOf(w, ts[i]!.id)!.whatNext.at as number).sort((x, y) => x - y)
  assert.equal(b! - a!, 20_000)
  await until(() => offered(w, "s-3") === "cleared", 30_000, "the one written to is offered")
  await w.time.advance(1_000)
  await until(() => sent(ts[1]!).length + sent(ts[0]!).length === 1, 30_000, "the first")
  await w.time.advance(21_000)
  await until(() => sent(ts[0]!).length === 1 && sent(ts[1]!).length === 1, 30_000, "the other one")
  assert.deepEqual([sent(ts[0]!), sent(ts[2]!)], [[GO_ON_AFTER_SIGN_IN], []])
}))

test("a look between two sessions being arranged after a sign-in doesn't lose the later one", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const ts = await inOrder(2, (i) => session(w, `s-${i}`, [refusedSignIn(now - (3 - i) * 1_000)]))
  await until(() => ts.every((t) => goesOn(w, t)), 30_000, "both wait for the sign-in")
  const store = w.storage.continuations
  const arrange = store.arrange.bind(store)
  let looked = false
  store.arrange = async (a) => {
    if (!looked && a.sessionId === "s-1") {
      looked = true
      await w.accounts.stops.look("s-2")
    }
    return arrange(a)
  }
  await w.accounts.stops.afterSignIn("sign-in 1")
  assert.ok(looked)
  await w.time.advance(1_000)
  await until(() => sent(ts[0]!).length === 1, 30_000, "the first")
  await w.time.advance(21_000)
  await until(() => sent(ts[1]!).length === 1, 30_000, "the other one")
}))

test("the sign-in lost again six minutes after it came back: what went on after it now waits for the person", LIMIT, () => world(async (w) => {
  const t = await session(w, "s-1", [refusedSignIn(w.time.now() - 1_000)])
  await until(() => goesOn(w, t), 30_000, "waits for the sign-in")
  await signIn(w)
  await until(() => stopOf(w, "s-1")?.whatNext?.at !== undefined, 30_000, "its moment")
  await w.time.advance(1_000)
  await until(() => sent(t).length === 1, 30_000, "sent on")
  setState(w, "s-1", "under_way")
  await until(() => !stopOf(w, "s-1"), 30_000, "at work")
  await w.time.advance(6 * MIN)
  appendLines(t.file, [refusedSignIn(w.time.now())])
  setState(w, "s-1", "at_rest")
  await until(() => stopOf(w, "s-1")?.whatNext?.first === "sign_in", 30_000, "sign in first")
  await signIn(w)
  await until(() => offered(w, "s-1") === "cleared", 30_000, "offered")
  await w.time.advance(5 * MIN)
  assert.equal(sent(t).length, 1)
}))

test("AS-27: credit ran out: once it is there again both sessions are offered, and neither ever starts by itself; a tap sends it on", LIMIT, async () => {
  const p = await startProvider()
  try {
    await world(async (w) => {
      const saved = await w.app.ask("provider.save", { kind: "openrouter", name: "Basalt relay", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: {} })
      const provider = { id: saved.ok.provider.id, name: "Basalt relay" }
      p.mode = "no_credit"
      const ts = await inOrder(2, (i) => session(w, `s-${i}`, [failed(w.time.now() - i * 1_000, "API Error: 402 Insufficient credits", { status: 402 })], { over: { provider } }))
      await until(() => ts.every((t) => stopOf(w, t.id)?.whatNext?.first === "pay"), 30_000, "waiting for money")
      const refused = await askToGoOn(w, "s-1", "now")
      assert.deepEqual([refused.refused.cause, refused.refused.says], ["busy", "It needs money or credit first."])
      await until(() => w.app.picture.providers.find((x: Frame) => x.id === provider.id)?.trouble?.sessionsWaiting === 2, 30_000, "two waiting")
      p.mode = "works"
      await w.time.advance(5 * MIN + 100)
      await until(() => ts.every((t) => offered(w, t.id) === "cleared"), 30_000, "offered")
      await w.time.advance(HOUR)
      assert.deepEqual(ts.map(sent), [[], []])
      assert.ok((await askToGoOn(w, "s-1", "now")).ok)
      await until(() => sent(ts[0]!).length === 1, 30_000, "sent on by the tap")
      assert.deepEqual(ts.map(sent), [[GO_ON_AFTER_PROVIDER], []])
    })
  } finally {
    await p.close()
  }
})

test("a provider that asked for a pause: its sessions go on a minute after it", LIMIT, async () => {
  const p = await startProvider()
  try {
    await world(async (w) => {
      const saved = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Basalt relay", address: p.url, key: { kind: "set", key: KEY }, models: {} })
      const end = Math.floor(w.time.now() / 1_000) * 1_000 + 10 * MIN
      const t = await session(w, "s-1", [failed(w.time.now() - 1_000, "API Error: 429 rate limit exceeded", { status: 429, limit: { resetsAt: end / 1_000 } })], { over: { provider: { id: saved.ok.provider.id, name: "Basalt relay" } } })
      await until(() => goesOn(w, t), 30_000, "arranged")
      assert.deepEqual(stopOf(w, "s-1")!.whatNext, { kind: "by_itself", after: "provider", at: end + MIN })
      await to(w, end + 2 * MIN)
      await until(() => sent(t).length === 1, 30_000, "went on")
      assert.deepEqual(sent(t), [GO_ON_AFTER_PROVIDER])
      assert.equal(w.app.agent("claude_code")!.account.state, "fine")
    })
  } finally {
    await p.close()
  }
})

test("what was offered lapses after two days, and as soon as somebody writes in the session", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const ts = await inOrder(2, (i) => session(w, `s-${i}`, [failed(now - i * 1_000, "Insufficient credits.", { status: 402 })], { terminal: "not_running" }))
  await until(() => ts.every((t) => stopOf(w, t.id)?.whatNext?.first === "pay"), 30_000, "waiting for money")
  await w.accounts.standing.ended("claude_code")
  await until(() => ts.every((t) => offered(w, t.id) === "cleared"), 30_000, "offered")
  appendLines(ts[0]!.file, [person(now + 5_000, "something else")])
  w.sessions.change("s-1", () => {})
  await until(() => stopOf(w, "s-1") === undefined, 30_000, "written to")
  w.time.jump(2 * DAY - MIN)
  await w.time.advance(1_000)
  assert.equal(offered(w, "s-2"), "cleared")
  await w.time.advance(2 * MIN)
  await until(() => stopOf(w, "s-2") === undefined, 30_000, "lapsed")
}))

test("a question still open is answered first", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  await session(w, "s-1", [limited(now - 1_000, now + HOUR)], { terminal: "not_running", over: { state: { kind: "asks_you", by: "ask" } } as never })
  await until(() => stopOf(w, "s-1")?.whatNext?.first === "answer", 30_000, "answer first")
  for (const action of ["now", "when_clear"] as const) assert.equal((await askToGoOn(w, "s-1", action)).refused.says, "Answer what it asks, and it can go on.")
}))

test("its own turn is over and what it set going runs on: it goes on at its moment all the same; only a turn of its own ends the stop", LIMIT, () => world(async (w) => {
  const end = w.time.now() + HOUR
  const t = await session(w, "s-1", [limited(w.time.now() - 1_000, end)], { over: { state: { kind: "under_way", because: "helpers" } } })
  await until(() => goesOn(w, t), 30_000, "arranged beside its helpers")
  for (const because of ["isolated", "set_going", "watching"] as const) {
    waits(w, "s-1", because)
    await w.accounts.stops.look("s-1")
    assert.equal(stopOf(w, "s-1")?.whatNext?.at, end + MIN, because)
  }
  await to(w, end + MIN)
  await until(() => sent(t).length === 1, 30_000, "sent on while they run")
  await until(() => stopOf(w, "s-1")?.whatNext?.at >= end + MIN, 30_000, "shown as sent on")
  setState(w, "s-1", "under_way")
  await until(() => stopOf(w, "s-1") === undefined, 30_000, "at work itself")
  assert.deepEqual(sent(t), [GO_ON_AFTER_LIMIT])
}))

test("a tap sends on one that waits for what it set going, and what comes of it is still looked for", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const t = await session(w, "s-1", [limited(now - 11 * HOUR, now - 9 * HOUR)], { over: { state: { kind: "under_way", because: "set_going" } } })
  await until(() => offered(w, "s-1") === "cleared", 30_000, "offered")
  assert.equal((await askToGoOn(w, "s-1", "now")).ok?.whatNext?.kind, "by_itself")
  await until(() => sent(t).length === 1, 30_000, "sent on")
  await until(() => goesOn(w, t), 30_000, "shown")
  // Nothing came of it: it is the person's again.
  await w.time.advance(TAKEN_WAIT + 1_000)
  await until(() => offered(w, "s-1") === "cleared", 30_000, "offered once more")
}))

test("each refusal of session.go_on: only watched, not stopped, gone, moved", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  await session(w, "s-1", [limited(now - 1_000, now + HOUR)], { terminal: "only_watched" })
  await until(() => stopOf(w, "s-1") !== undefined, 30_000, "stopped")
  assert.deepEqual(stopOf(w, "s-1")!.whatNext, { kind: "not_from_here" })
  assert.equal(w.app.session("s-1")!.goOnSwitch, undefined, "no switch where nothing can type")
  assert.deepEqual((await askToGoOn(w, "s-1", "when_clear")).refused, sample("session.go_on.answer~not-controllable").refused)
  await session(w, "s-2", [], { terminal: "not_running" })
  const no = async (id: string) => {
    const { cause, says } = (await askToGoOn(w, id, "now")).refused
    return [cause, says]
  }
  assert.deepEqual(await no("s-2"), ["busy", "This session isn't stopped."])
  assert.deepEqual(await no("s-none"), ["gone", "This session isn't there any more."])
  w.sessions.moves.set("s-old", { to: "s-2" })
  assert.deepEqual(await no("s-old"), ["moved", "This one was left for a newer session. Start that."])
}))

test("going on after a sign-in is switched off: that holds from the first look on, before the server has announced that it can", LIMIT, () => world(async (w) => {
  await session(w, "s-1", [refusedSignIn(w.time.now() - 1_000)], { terminal: "not_running" })
  await w.accounts.stops.look("s-1")
  assert.deepEqual(stopOf(w, "s-1")?.whatNext, { kind: "if_arranged", says: UNARRANGED })
}, { start: false, settings: { continueAfterSignIn: false } }))

/** An isolated session whose container is over, and who starts it again. `shut`: it can be held to its reach. */
async function overAlready(w: World, box: { can: boolean; shut: boolean; started: string[] }, ended: number): Promise<Stopped> {
  const t = await session(w, "s-1", [limited(ended - HOUR, ended)])
  const { terminalId } = t
  const put = (on: boolean): void => {
    const known = w.sessions.known.get("s-1")!
    if (on) known.terminalId = terminalId!
    else delete known.terminalId
    w.sessions.change("s-1", (s) => void Object.assign(s, { control: on ? "types" : "watches", sealed: { network: "less", setAside: [], signIn: "box", less: { network: "maker_only", clean: "no" } } }))
  }
  put(false)
  isolatedAgain.canStartAgain = () => box.can
  isolatedAgain.startAgain = async (id) => {
    box.started.push(id)
    if (!box.shut) return { ok: false, says: NOT_SHUT }
    put(true)
    return { ok: true }
  }
  return t
}
const NOT_SHUT = "It couldn't be made sure that it reaches only what it may."
const isolatedAgain: IsolatedAgain = { canStartAgain: () => false, startAgain: async () => ({ ok: false, says: NOT_SHUT }) }

test("TS-45: an isolated session that has to be started again and can't be held to its reach: not_shut, nothing is typed, and it stays the person's to say", LIMIT, () => world(async (w) => {
  const box = { can: true, shut: false, started: [] as string[] }
  const end = w.time.now() + HOUR
  const t = await overAlready(w, box, end)
  await until(() => stopOf(w, "s-1")?.whatNext?.kind === "by_itself", 5_000, () => JSON.stringify(stopOf(w, "s-1")))
  assert.equal((await askToGoOn(w, "s-1", "now")).refused.cause, "busy", "not before the way is clear")
  assert.deepEqual(box.started, [])
  await to(w, end + 2 * MIN)
  await until(() => offered(w, "s-1") === "cleared", 30_000, "by itself it came to nothing: offered")
  assert.deepEqual(box.started, ["s-1"])
  const { refused } = await askToGoOn(w, "s-1", "now")
  assert.deepEqual([refused.cause, refused.says, refused.retry], ["not_shut", NOT_SHUT, "no"])
  assert.equal(offered(w, "s-1"), "cleared")
  assert.deepEqual(sent(t), [])
  box.shut = true
  assert.ok((await askToGoOn(w, "s-1", "now")).ok)
  await until(() => sent(t).length === 1, 30_000, "sent on")
  assert.deepEqual([sent(t), box.started.length], [[GO_ON_AFTER_LIMIT], 3])
}, { joined: { isolatedAgain } }))

test("an isolated session that is over for good is only read: nothing starts it", LIMIT, () => world(async (w) => {
  const box = { can: false, shut: true, started: [] as string[] }
  await overAlready(w, box, w.time.now() + HOUR)
  await until(() => stopOf(w, "s-1")?.whatNext?.kind === "not_from_here", 30_000, "not from here")
  assert.equal((await askToGoOn(w, "s-1", "now")).refused.cause, "not_controllable")
  assert.deepEqual(box.started, [])
}, { joined: { isolatedAgain } }))

test("PROTOCOL §11.1: an isolated session that has ended has no stop: what was arranged is over, nothing starts it again, and it isn't stopped for session.go_on", LIMIT, () => world(async (w) => {
  const box = { can: true, shut: true, started: [] as string[] }
  const end = w.time.now() + HOUR
  const t = await overAlready(w, box, end)
  await until(() => stopOf(w, "s-1")?.whatNext?.kind === "by_itself", 30_000, "arranged")
  const { state, sealed } = sample("session_changed~no-internet-broke").session
  w.sessions.change("s-1", (s) => void Object.assign(s, { state, sealed }))
  await until(() => w.sessions.parts.get("s-1")?.stop == null, 30_000, "no stop any more")
  assert.equal(w.app.session("s-1")!.goOnSwitch, undefined, "nothing to switch")
  // Written down a moment after it is shown.
  await until(() => w.storage.continuations.get("s-1") === undefined, 30_000, "nothing kept of it")
  const { cause, says } = (await askToGoOn(w, "s-1", "now")).refused
  assert.deepEqual([cause, says], ["busy", "This session isn't stopped."])
  await to(w, end + 2 * MIN)
  assert.deepEqual([box.started, sent(t)], [[], []])
}, { joined: { isolatedAgain } }))

test("what isn't taken by the terminal is refused as the sample says, and nothing is arranged", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const t = await session(w, "s-1", [limited(now - 10 * HOUR, now - 8 * HOUR - 5 * MIN)], { terminal: "not_running" })
  await until(() => offered(w, t.id) === "cleared", 30_000, "offered")
  const { cause, says, retry } = (await askToGoOn(w, "s-1", "now")).refused
  assert.deepEqual({ cause, says, retry }, sample("session.go_on.answer~busy").refused)
  assert.equal(offered(w, t.id), "cleared", "still the person's to say")
}))

test("what Claude Code has promised itself is only shown and never typed too; leave_it presses Esc and waits for its word", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  const at = Math.ceil((now + HOUR) / HOUR) * HOUR
  const hour = new Date(at).getUTCHours()
  const promised = `Usage limit reached · continuing automatically at ${hour % 12 === 0 ? 12 : hour % 12}:00${hour < 12 ? "am" : "pm"} (UTC) · esc to cancel`
  const ts = await inOrder(2, (i) => session(w, `s-${i}`, [limited(now - 2_000, at), notice(now - 1_000, promised)]))
  await until(() => ts.every((t) => goesOn(w, t)), 30_000, "promised")
  assert.deepEqual(stopOf(w, "s-1")!.whatNext, { kind: "by_itself", after: "limit", at })
  const confirms = (async () => {
    await until(() => sent(ts[0]!).includes("esc"), 30_000, "Esc")
    appendLines(ts[0]!.file, [notice(w.time.now(), "Automatic continue cancelled")])
  })()
  assert.equal((await askToGoOn(w, "s-1", "leave_it")).ok?.whatNext?.says, UNARRANGED)
  await confirms
  await to(w, at + 2 * MIN)
  assert.deepEqual([sent(ts[0]!), sent(ts[1]!)], [["esc"], []])
  // Three minutes after its moment it hasn't kept the promise: the person is asked.
  await to(w, at + 4 * MIN)
  await until(() => offered(w, "s-2") === "cleared", 30_000, "offered")
  assert.deepEqual(sent(ts[1]!), [])
}))

test("switched off in Claude Code's own settings: nothing goes on unasked", LIMIT, () => world(async (w) => {
  const now = w.time.now()
  await session(w, "s-1", [limited(now - 1_000, now + HOUR)], { terminal: "not_running" })
  await until(() => offered(w, "s-1") === "if_arranged", 30_000, "switched off")
}, { claudeSettings: { autoContinueAtUsageLimit: false } }))

test("what was arranged outlives a restart of the server, and goes on once", LIMIT, async () => {
  let w = await makeWorld()
  try {
    const end = w.time.now() + HOUR
    const t: Stopped = await session(w, "s-1", [limited(w.time.now() - 1_000, end)])
    await until(() => goesOn(w, t), 30_000, "arranged")
    const { at } = w.sessions.get("s-1")!
    w = await w.restart()
    w.sessions.add({ id: "s-1", at, summary: baseSummary("s-1"), terminalId: t.terminalId! })
    await until(() => stopOf(w, "s-1")?.whatNext?.at === end + MIN, 30_000, "the same moment")
    await to(w, end + 2 * MIN)
    await until(() => sent(t).length === 1, 30_000, "went on")
    appendLines(t.file, [person(w.time.now(), GO_ON_AFTER_LIMIT), reply(w.time.now() + 1_000)])
    for (let i = 0; i < 4; i++) await w.time.advance(21_000)
    // The look at its file is under way still when the clock has been moved.
    await until(() => stopOf(w, "s-1") === undefined, 30_000, "at work again")
    assert.equal(sent(t).length, 1)
  } finally {
    await w.close()
  }
})

test("TS-20 / AS-25: Codex's limit is Codex's own; a session its server drives goes on through that server, in place", LIMIT, async () => {
  const codex = standinCodex()
  const end = Math.floor(Date.now() / 1_000) * 1_000 + HOUR
  codex.state.limits = { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: end / 1_000 }, secondary: null, credits: null, planType: "plus" } }
  await world(async (w) => {
    await w.app.ask("account.check", { agent: "codex" })
    await until(() => w.app.agent("codex")?.account?.state === "stopped", 30_000, "Codex stopped")
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
    codex.state.driven.add("s-1")
    const { inUseId } = w.accounts.forStarts.accounts
    const before = inUseId("codex")
    w.sessions.add({ id: "s-1", at: null, summary: baseSummary("s-1", { agent: "codex", stirredAt: w.time.now(), state: { kind: "at_rest", outcome: "failed" } } as never) })
    await until(() => stopOf(w, "s-1")?.whatNext?.kind === "by_itself", 5_000, () => `arranged ${JSON.stringify([w.accounts.standing.trouble("codex"), w.app.session("s-1"), w.problems, w.time.now()])}`)
    await to(w, end + 2 * MIN)
    await until(() => codex.state.sent.length === 1, 30_000, "sent on")
    assert.deepEqual(codex.state.sent, [{ sessionId: "s-1", words: GO_ON_AFTER_LIMIT }])
    assert.equal(inUseId("codex"), before, "a limit changes no account")
  }, { codex })
})

test("Codex at its limit: one that waits for its helpers keeps the stop it had; whether its turn was cut off isn't known of one first seen so", LIMIT, async () => {
  const codex = standinCodex()
  const end = Math.floor(Date.now() / 1_000) * 1_000 + HOUR
  codex.state.limits = { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: end / 1_000 }, secondary: null, credits: null, planType: "plus" } }
  await world(async (w) => {
    await w.app.ask("account.check", { agent: "codex" })
    await until(() => w.app.agent("codex")?.account?.state === "stopped", 30_000, "Codex stopped")
    for (const id of ["s-1", "s-2"]) codex.state.driven.add(id)
    const add = (id: string, state: object) => w.sessions.add({ id, at: null, summary: baseSummary(id, { agent: "codex", stirredAt: w.time.now(), state } as never) })
    add("s-1", { kind: "at_rest", outcome: "failed" })
    await until(() => stopOf(w, "s-1")?.whatNext?.kind === "by_itself", 30_000, "arranged")
    waits(w, "s-1", "helpers")
    add("s-2", { kind: "under_way", because: "helpers" })
    for (const id of ["s-1", "s-2"]) await w.accounts.stops.look(id)
    assert.deepEqual([stopOf(w, "s-1")?.whatNext?.kind, stopOf(w, "s-2")], ["by_itself", undefined])
    setState(w, "s-1", "under_way")
    await until(() => stopOf(w, "s-1") === undefined, 30_000, "at work itself")
  }, { codex })
})

test("the three texts say what the agent has to know: go on, that no person stopped it, what did, that it is over, and to look before repeating", LIMIT, () => {
  const texts = [GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN]
  assert.equal(new Set(texts).size, 3)
  for (const t of texts) {
    assert.match(t, /^Carry on with the answer you were giving\. Nobody stopped you: /)
    assert.match(t, /not at all: see which before you carry on, and repeat nothing that is done/)
    assert.doesNotMatch(t, /\n/, "one line: a line break would send its first half")
  }
  assert.match(GO_ON_AFTER_LIMIT, /limit or an outage.*is over/)
  assert.match(GO_ON_AFTER_PROVIDER, /provider fell silent.*answers again/)
  assert.match(GO_ON_AFTER_SIGN_IN, /sign-in ended.*a new one is in place.*sub-agents/)
})
