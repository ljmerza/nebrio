/** What stands in a session's way, read from its own conversation, and what is said of going on (PROTOCOL §6.10; SAFETY AS-9, AS-27, AS-30). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { LIMIT, FakeTime, appendLines, makeWorld, sample, startProvider, until, type Frame, type World } from "./kit/world.ts"
import { DAY, HOUR, MIN, failed, limited, notice, person, reply, session, refusedSignIn, stopOf } from "./kit/stopped.ts"
import type { SessionSummary } from "../../codec/src/index.ts"
import { claudeGoOn, judge, tailIn, type SeenError } from "../src/claude/walls.ts"
import { readMoment } from "../src/when.ts"

/** The moment of the contract's samples, and when their sessions stopped. */
const NOW = 1797238800000
const SINCE = 1797238200000
const atSamples = (): FakeTime => new FakeTime(NOW)

/** One session that could be typed to, stopped at the samples' moment by these lines. No terminal runs: nothing is typed here. */
async function stopped(lines: Record<string, unknown>[], o: { standin?: Record<string, unknown>; before?: (w: World) => Promise<unknown> } = {}, over: Partial<SessionSummary> = {}): Promise<World> {
  const w = await makeWorld({ time: atSamples(), zone: "UTC", ...(o.standin ? { standin: o.standin } : {}) })
  try {
    await o.before?.(w)
    await session(w, "s-1", lines, { terminal: "not_running", over })
    await until(() => stopOf(w, "s-1") !== undefined, 30_000, "a stop")
  } catch (e) {
    await w.close()
    throw e
  }
  return w
}

/** Each of the contract's samples of a stop of the account's, with the lines that lead to it. Model names in an error have no number. */
const OPUS = { id: "opus", label: "Opus" }
const CASES: Record<string, { lines: Record<string, unknown>[]; standin?: Record<string, unknown>; before?: (w: World) => Promise<unknown>; model?: true; over?: (want: Frame) => Partial<SessionSummary>; after?: (w: World) => Promise<unknown> }> = {
  "stopped-limit-goes-on": { lines: [limited(SINCE, 1797246000000)] },
  "stopped-limit-agent-goes-on": { lines: [limited(SINCE, 1797246000000), notice(SINCE + 1_000, "Usage limit reached · continuing automatically at 11:00am (UTC) · esc to cancel")] },
  "stopped-week-too-far": { lines: [limited(SINCE, 1797584400000, "seven_day", "You've hit your weekly limit · resets Dec 18, 9am (UTC)")] },
  "stopped-model": { lines: [limited(SINCE, 1797498000000, "of_one_model", "You've hit your Opus limit · resets Dec 17, 9am (UTC)")], model: true },
  "stopped-model-credits": { lines: [failed(SINCE, "Opus needs usage credits.", { apiError: "model_requires_usage_credits" })], model: true },
  "stopped-model-not-in-plan": { lines: [failed(SINCE, "Opus is not available on your plan.")], model: true },
  "stopped-service": { lines: [failed(SINCE, "API Error: 529 Overloaded", { error: "overloaded", status: 529 })] },
  "stopped-held": { lines: [failed(SINCE, "Your organisation has turned Claude Code off.", { apiError: "oauth_org_not_allowed" })] },
  "stopped-pay": { lines: [failed(SINCE, "Insufficient credits: https://console.example.com/billing.", { error: "billing_error" })], standin: { auth: { loggedIn: true, authMethod: "console" } } },
  "stopped-mended": { lines: [failed(SINCE, "Insufficient credits: https://console.example.com/billing.", { error: "billing_error" })], standin: { auth: { loggedIn: true, authMethod: "console" } }, after: (w) => w.accounts.standing.ended("claude_code") },
  "stopped-other": { lines: [failed(SINCE, "The service has mislaid your session, code 7.", { status: 418 })] },
  "stopped-sign-in": { lines: [refusedSignIn(SINCE)] },
  "stopped-sign-in-refused": { lines: [refusedSignIn(SINCE, "refused")] },
  "stopped-switched-off": { lines: [limited(SINCE, 1797246000000)], before: (w) => w.storage.sessionsState.setGoOnSwitch("s-1", false) },
  "stopped-slept-through": { lines: [limited(SINCE, 1797206400000)] },
  "stopped-question-open": { lines: [limited(SINCE, 1797238740000)], after: async (w) => w.sessions.change("s-1", (s) => void (s.state = { kind: "asks_you", by: "menu" })) },
  // Its turn was cut off while agents it started run on: the stop stands beside what it waits for.
  "waits-at-the-limit": {
    lines: [limited(SINCE, 1797246000000), notice(SINCE + 1_000, "Usage limit reached · continuing automatically at 11:00am (UTC) · esc to cancel")],
    over: ({ state, awaited }) => ({ state, awaited }),
  },
  "stopped-going-round": {
    lines: [limited(SINCE, 1797238740000)],
    before: (w) => w.storage.continuations.arrange({ sessionId: "s-1", stopId: "earlier", wall: { kind: "other", says: "x" }, whatNext: { kind: "ready", says: "Nothing is in its way any more.", lapsesAt: NOW }, continuedAt: [45, 30, 15].map((m) => NOW - m * MIN), keepUntil: NOW + DAY } as never),
  },
}

for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: what the contract's sample shows`, LIMIT, async () => {
    const want = sample(`session_changed~${name}`).session
    const wall = c.model ? { ...want.stop.wall, model: OPUS } : want.stop.wall
    const w = await stopped(c.lines, c, c.over?.(want))
    try {
      await c.after?.(w)
      const wanted = { ...want.stop, wall }
      const got = (): Frame | undefined => stopOf(w, "s-1")
      await until(() => JSON.stringify(got()?.whatNext) === JSON.stringify(wanted.whatNext), 3_000).catch(() => {})
      assert.deepEqual(got(), wanted)
      if (name === "stopped-switched-off") assert.equal(w.app.session("s-1")!.goOnSwitch, want.goOnSwitch)
      w.app.assertValid()
    } finally {
      await w.close()
    }
  })
}

test("AS-27: a provider's trouble, each with what is to be put right first; none is the account's (AS-30)", LIMIT, async () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["stopped-provider-address", failed(SINCE, "API Error: 404 Not Found", { status: 404 }), "address_wrong"],
    ["stopped-provider-cap", failed(SINCE, "API Error: 403 Key limit exceeded", { status: 403 }), "cap_reached"],
    ["stopped-provider-empty", failed(SINCE, "API Error: 402 Insufficient balance.", { status: 402 }), "empty"],
    ["stopped-provider-key", failed(SINCE, "API Error: 401 No such key.", { status: 401 }), "key_refused"],
    ["stopped-provider-other", failed(SINCE, "API Error: 503 Upstream is being repainted.", { status: 503 }), "other"],
    ["stopped-provider-silent", failed(SINCE, "Connection error: ECONNREFUSED"), "silent"],
    ["stopped-provider-paused", failed(SINCE, "API Error: 429 rate limit", { status: 429, limit: { resetsAt: 1797239040 } }), "paused"],
  ]
  for (const [name, line, trouble] of cases) {
    const p = await startProvider()
    const w = await makeWorld({ time: atSamples() })
    try {
      const saved = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Basalt relay", address: p.url, key: { kind: "set", key: "sk-or-good-key-0001" }, models: {} })
      const { id } = saved.ok.provider
      await session(w, "s-1", [line], { terminal: "not_running", over: { provider: { id, name: "Basalt relay" } } })
      await until(() => stopOf(w, "s-1") !== undefined, 5_000, name)
      const want = sample(`session_changed~${name}`).session.stop
      const got = stopOf(w, "s-1")!
      assert.deepEqual([got.wall.kind, got.wall.name, got.wall.trouble.kind, got.wall.trouble.until], ["provider", "Basalt relay", trouble, want.wall.trouble.until], name)
      assert.deepEqual(got.whatNext, want.whatNext, name)
      assert.equal(w.app.agent("claude_code")!.account.state, "fine", "the account is untouched")
      w.app.assertValid()
    } finally {
      await w.close()
      await p.close()
    }
  }
})

test("AS-25: a session whose provider was removed stays where it is and says so", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld({ time: atSamples() })
  try {
    const saved = await w.app.ask("provider.save", { kind: "anthropic_compatible", name: "Basalt relay", address: p.url, key: { kind: "set", key: "sk-or-good-key-0001" }, models: {} })
    const { id } = saved.ok.provider
    await session(w, "s-1", [], { terminal: "not_running", over: { provider: { id, name: "Basalt relay" } } })
    await w.app.askConfirmed("provider.remove", { providerId: id })
    await until(() => stopOf(w, "s-1")?.wall?.kind === "provider_gone", 30_000, "the wall says that the provider was removed")
    const want = sample("session_changed~stopped-provider-gone").session.stop
    assert.deepEqual([stopOf(w, "s-1")!.wall.name, stopOf(w, "s-1")!.whatNext], [want.wall.name, want.whatNext])
  } finally {
    await w.close()
    await p.close()
  }
})

test("AS-30: a copy's inherited errors say nothing about today, nor does an error the agent still tries again after", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const now = w.time.now()
    await session(w, "s-1", [{ ...limited(now - 3 * HOUR, now + HOUR), forkedFrom: { sessionId: "old", messageUuid: "x" } }], { terminal: "only_watched" })
    const t = await session(w, "s-2", [failed(now - 1_000, "API Error: 529 Overloaded · Retrying in 8 seconds… (attempt 3/10)", { error: "overloaded", status: 529, transient: true })], { terminal: "only_watched" })
    await w.time.advance(21_000)
    assert.deepEqual([stopOf(w, "s-1"), stopOf(w, "s-2")], [undefined, undefined])
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
    appendLines(t.file, [failed(now, "API Error: 529 Overloaded", { error: "overloaded", status: 529 })])
    w.sessions.change("s-2", () => {})
    await until(() => stopOf(w, "s-2")?.wall?.trouble?.window === "service", 30_000, "it gave up")
  } finally {
    await w.close()
  }
})

test("AS-30: a session whose provider isn't known: its errors are laid on neither the account nor a provider", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const over = { provider: { id: "subscription", name: "Claude subscription" }, sealed: { network: "internet_only", setAside: [], signIn: "key_outside" } }
    await session(w, "s-1", [failed(w.time.now(), "Invalid API key · Fix external API key", { error: "authentication_failed" })], { terminal: "only_watched", over: over as never })
    await until(() => stopOf(w, "s-1") !== undefined, 30_000, "its stop")
    assert.deepEqual([w.app.session("s-1")!.provider.id, stopOf(w, "s-1")!.wall], ["not_known", { kind: "other", says: "Invalid API key · Fix external API key" }])
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("one model's week leaves the account fine and shows on the card which model is out", LIMIT, async () => {
  const w = await stopped([limited(SINCE, 1797498000000, "of_one_model", "You've hit your Opus limit")])
  try {
    await until(() => w.app.agent("claude_code")!.modelsOut?.length === 1, 30_000, "on the card")
    assert.deepEqual(w.app.agent("claude_code")!.modelsOut, [{ model: OPUS, endsAt: 1797498000000 }])
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
  } finally {
    await w.close()
  }
})

test("paid extra use took over: nothing is stopped, and the card says until when it costs money", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const end = w.time.now() + 3 * HOUR
    await session(w, "s-1", [reply(w.time.now() - 1_000, { rateLimitType: "five_hour", isUsingOverage: true, overageResetsAt: end / 1_000 })], { terminal: "only_watched" })
    await until(() => w.app.agent("claude_code")?.account?.paidExtra !== undefined, 30_000, "paid extra shown")
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
    assert.equal(stopOf(w, "s-1"), undefined)
  } finally {
    await w.close()
  }
})

test("AS-9: a key or an address in the agent's words is covered before they reach a device, and never in the owner's log", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const secret = "sk-ant-api03-Zx9qL2mN8vB4cX7kJ1hG5fD3sA6pO0iU9yT2rE8wQ"
    await session(w, "s-1", [failed(w.time.now() - 1_000, `Request failed for priya@quaver.example with key ${secret}: unexpected account state`, { status: 403 })], { terminal: "only_watched" })
    await until(() => stopOf(w, "s-1")?.wall !== undefined, 30_000, "a stop")
    const frames = JSON.stringify(w.app.frames)
    for (const s of [secret, secret.slice(0, 24), "priya@quaver.example"]) assert.equal(frames.includes(s), false, s)
    assert.match(JSON.stringify(stopOf(w, "s-1")), /unexpected account state/)
    assert.equal(JSON.stringify(w.problems).includes("unexpected account state"), false)
  } finally {
    await w.close()
  }
})

// ---- the words themselves

const seen = (text: string, more: Partial<SeenError> = {}): SeenError => ({ lineId: "l", at: NOW, text, notices: [], ...more })

test("an account's troubles by the agent's fields, and by its words where no field says it", LIMIT, () => {
  const cases: [SeenError, unknown][] = [
    [seen("x", { rateLimit: { type: "five_hour", resetsAt: 5 } }), { kind: "wait", window: "short", endsAt: 5 }],
    [seen("x", { rateLimit: { type: "spend_limit" } }), { kind: "pay", errand: "own_cap" }],
    [seen("You're out of extra usage."), { kind: "pay", errand: "extra_use" }],
    [seen("You've reached the spending limit of your extra usage."), { kind: "pay", errand: "own_cap" }],
    // A kind of limit no paper names tells nothing: the sentence does, and the time beside it stands.
    [seen("You've hit your weekly limit", { error: "rate_limit", rateLimit: { type: "from_another_day", resetsAt: 7 } }), { kind: "wait", window: "week", endsAt: 7 }],
    [seen("x", { apiError: "credits_required" }), { kind: "pay", errand: "prepaid" }],
    [seen("You've hit your weekly limit · resets Dec 18, 9am (UTC)"), { kind: "wait", window: "week", endsAt: Date.UTC(2026, 11, 18, 9) }],
    [seen("You've reached your usage limit."), { kind: "wait", window: "short" }],
    [seen("Write to them: https://claude.example/hold.", { apiError: "account_on_hold" }), { kind: "held", by: "maker", page: "https://claude.example/hold" }],
    [seen("Your subscription has expired."), { kind: "held", by: "plan_over" }],
    [seen("Your spending cap was reached."), { kind: "pay", errand: "own_cap" }],
    [seen("API Error: 402 Insufficient credits", { error: "unknown" }), { kind: "pay", errand: "prepaid" }],
    [seen("x", { error: "billing_error" }), { kind: "pay", errand: "prepaid" }],
    [seen("Not logged in · Please run /login"), { kind: "sign_in", why: "ended" }],
    [seen("x", { status: 401 }), { kind: "sign_in", why: "refused", planMayBeOver: true }],
    [seen("API Error: 500"), undefined],
    [seen("x", { status: 500 }), { kind: "wait", window: "service" }],
  ]
  for (const [e, trouble] of cases) {
    const j = judge(e, NOW, { onProvider: false, via: "plan" })
    assert.deepEqual(j, trouble === undefined ? { kind: "other" } : { kind: "account", trouble }, e.text)
  }
})

test("a provider's empty balance by the number, the type or the recorded words, and by no others", LIMIT, () => {
  const trouble = (e: SeenError): string => {
    const j = judge(e, NOW, { onProvider: true })
    return j.kind === "provider" ? j.trouble : j.kind
  }
  assert.equal(trouble(seen("x", { status: 402 })), "empty")
  assert.equal(trouble(seen("x", { error: "billing_error" })), "empty")
  assert.equal(trouble(seen("API Error: 402 Insufficient credits", { error: "unknown" })), "empty")
  assert.equal(trouble(seen('{"error":{"metadata":{"limit_source":"openrouter_credits"}}}')), "empty")
  assert.equal(trouble(seen("The till has nothing left in it.")), "other", "words nobody recorded stay the service's own")
})

test("only the last of the agent's own notices about going on is true", LIMIT, () => {
  const at = Date.UTC(2026, 11, 14, 11, 0)
  const armed = "Usage limit reached · continuing automatically at 11:00am (UTC) · esc to cancel"
  assert.deepEqual(claudeGoOn([{ at: NOW, text: armed }], NOW), { kind: "armed", at, says: "Usage limit reached · continuing automatically at 11:00am (UTC)" })
  const last = (text: string) => claudeGoOn([{ at: NOW, text: armed }, { at: NOW, text }], NOW)?.kind
  assert.equal(last("Automatic continue cancelled"), "off")
  assert.equal(last("Automatic continue cancelled · Claude Code exited"), undefined)
  assert.equal(last("Usage limit reset · continuing"), "going")
  assert.equal(last("Usage limit has reset. Press enter to go on"), "waits_for_person")
  assert.equal(claudeGoOn([], NOW), undefined)
})

test("the end of a conversation: an error is over once the model has answered again; a helper's lines and broken ones are passed over", LIMIT, () => {
  const text = (lines: Record<string, unknown>[]) => lines.map((l) => JSON.stringify(l)).join("\n")
  assert.equal(tailIn(text([limited(NOW, NOW + HOUR), reply(NOW + 1)])).error, null)
  assert.equal(tailIn(text([reply(NOW), { ...limited(NOW, NOW + HOUR), isSidechain: true }])).error, null)
  const t = tailIn(`{"type":"ass\n${text([limited(NOW, NOW + HOUR), person(NOW + 5)])}\n\n`)
  assert.equal(t.error?.rateLimit?.resetsAt, NOW + HOUR)
  assert.equal(t.lastPersonAt, NOW + 5)
})

test("a moment in words is read to the minute, and what isn't one is no moment", LIMIT, () => {
  // A Wednesday, eleven minutes past two in the afternoon.
  const now = Date.UTC(2027, 4, 19, 14, 11)
  assert.equal(readMoment("4pm (UTC)", now), Date.UTC(2027, 4, 19, 16))
  assert.equal(readMoment("12:20pm (UTC)", now), Date.UTC(2027, 4, 20, 12, 20), "past already: tomorrow's")
  assert.equal(readMoment("12am (UTC)", Date.UTC(2027, 4, 19, 0, 20)), Date.UTC(2027, 4, 20), "midnight is the day's beginning, and this one is over")
  assert.equal(readMoment("9pm (America/Halifax)", Date.UTC(2027, 10, 7, 0, 40)), Date.UTC(2027, 10, 8, 1), "over the night the clocks go back")
  assert.equal(readMoment("2:08pm (UTC)", now), Date.UTC(2027, 4, 19, 14, 8), "just past is meant so")
  assert.equal(readMoment("Apr 27, 3am (Australia/Perth)", now), Date.UTC(2028, 3, 26, 19), "a date without a year is the next such one")
  assert.equal(readMoment("Aug 31, 2027, 10:45pm (Asia/Kathmandu)", now), Date.UTC(2027, 7, 31, 17))
  for (const no of ["0pm", "14:60", "24:00", "noon", "11", "9am (Quince/Orchard)", "Sun 6, 4pm", "in 2 hours", ""]) assert.equal(readMoment(no, now), undefined, no)
})

