/** Claude Code's report about itself (PROTOCOL §6.8 `health.read`): when it is read anew, and that "no problems" is never said without knowing. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Health, type HealthOptions } from "../src/health.ts"
import type { Rows } from "../src/claude/screens.ts"
import { FakeTime, LIMIT, makeWorld, until, type World } from "./kit/world.ts"

const MIN = 60_000
const PAGE: Rows = ["  Settings  Status  Config  Usage", "", "  Version: 2.1.345", "  Model: opus", "", "  System Diagnostics", "  ⚠ ~/.claude/skills/pdf/SKILL.md: Invalid frontmatter: missing name", "  … +2 problems"]

/** Its readings wait until they are let go, each with what the page then shows. */
function reader(more: Partial<HealthOptions> = {}) {
  const clock = new FakeTime()
  const waiting: ((rows: Rows | null) => void)[] = []
  let begun = 0
  const told: { readAt: number; canReport: boolean; problems: number }[] = []
  const health = new Health({
    clock, report: () => {}, claudeFolder: () => "/nowhere/.claude", managedSettings: [],
    standing: { version: () => undefined, setHealth: (_agent, h) => void told.push(h) },
    lookups: {
      look: (_page, read) => {
        begun++
        return new Promise((done) => waiting.push((rows) => {
          const value = rows && read(rows)
          done(value ? { kind: "read", value } : { kind: "not_read", why: "timed_out" })
        }))
      },
    },
    ...more,
  })
  /** Asks, lets the reading that begins (if one does) go, and gives the answer. */
  const ask = async (anew: boolean, rows: Rows | null = PAGE) => {
    const answer = health.read(anew)
    waiting.shift()?.(rows)
    return answer
  }
  return { clock, health, ask, told, let: (rows: Rows | null = PAGE) => waiting.shift()!(rows), begun: () => begun }
}

test("opening the page gives the last report while it is younger than 10 minutes; the person's tap reads anew whatever its age, but not twice within 1 minute", LIMIT, async () => {
  const r = reader()
  const first = (await r.ask(false))!
  assert.equal(r.begun(), 1, "there was none")
  await r.clock.advance(MIN - 1)
  assert.equal(await r.ask(true), first, "tapped again at once")
  await r.clock.advance(1)
  const second = (await r.ask(true))!
  assert.equal(second.readAt, first.readAt + MIN)
  await r.clock.advance(10 * MIN - 1)
  assert.equal(await r.ask(false), second)
  assert.equal(r.begun(), 2)
  await r.clock.advance(1)
  assert.equal((await r.ask(false))!.readAt, second.readAt + 10 * MIN)
  assert.equal(r.begun(), 3)
})

test("whoever asks while one is read shares it; one that fails gives the last with its age", LIMIT, async () => {
  const r = reader()
  const both = [r.health.read(true), r.health.read(false)]
  r.let()
  const [a, b] = await Promise.all(both)
  assert.equal(a, b)
  assert.equal(r.begun(), 1)
  await r.clock.advance(20 * MIN)
  assert.equal(await r.ask(true, null), a)
  assert.equal(r.begun(), 2)
  assert.equal(await reader().ask(true, null), undefined, "and there is none from before")
})

test("after a sign-in it is read anew by itself, also when it was just read, and after a reading that had begun before", LIMIT, async () => {
  const r = reader()
  const before = await r.ask(true)
  const again = r.health.signedIn()
  assert.equal(r.begun(), 2, "whatever its age")
  r.let()
  await again
  assert.notEqual(await r.ask(false), before)
  assert.equal(r.begun(), 2)

  const s = reader()
  const old = s.health.read(true)
  const after = s.health.signedIn()
  assert.equal(s.begun(), 1)
  s.let()
  await old
  await until(() => s.begun() === 2, 1_000, "one of its own")
  s.let(null)
  await after
  await s.ask(false)
  assert.equal(s.begun(), 3, "that one failed: what was read before the sign-in isn't given as new")
})

test("AS-32: nobody has recorded the page yet, so no version can report problems; once one is known, it and the newer ones can", LIMIT, async () => {
  const none = (await reader().ask(true))!
  assert.deepEqual([none.canReport, none.problems, none.moreProblems, none.version, none.model], [false, [], 0, "2.1.345", "opus"])
  const from = async (recordedFrom: string) => {
    const r = reader({ recordedFrom })
    const report = (await r.ask(true))!
    return [report.canReport, report.problems, report.moreProblems, r.told.at(-1)!.problems]
  }
  assert.deepEqual(await from("2.1.345"), [true, [{ file: "~/.claude/skills/pdf/SKILL.md", says: "Invalid frontmatter: missing name" }], 2, 3])
  assert.deepEqual(await from("2.1.346"), [false, [], 0, 0])
})

const looks = (w: World): number => w.calls().filter((c) => c.command === "/status").length

test("AS-7 / AS-20: read from Claude Code's own page in a hidden look-up, without whose sign-in it is; its card says that problems aren't known", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, status: { signIn: "Claude Max account (rowan@orchard.example)", model: "opus", problems: ["~/.claude/skills/pdf/SKILL.md: Invalid frontmatter: missing name"], more: 2 } } })
  try {
    const r = (await w.accounts.health.read(true))!
    assert.deepEqual([r.canReport, r.problems, r.version, r.model], [false, [], "2.1.345", "opus"])
    assert.doesNotMatch(JSON.stringify(r), /rowan@/)
    await until(() => w.app.agent("claude_code")?.health !== undefined, 30_000, "on its card")
    assert.deepEqual(w.app.agent("claude_code")!.health, { readAt: r.readAt, canReport: false, problems: 0 })
    assert.equal(looks(w), 1)
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("signed in from the phone: the report is read anew without anybody asking", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: false }, status: { model: "opus" } } })
  try {
    assert.equal(looks(w), 0)
    assert.ok((await w.app.ask("signin.start", { kind: "plan" })).ok)
    await until(() => w.app.picture.signIn?.step?.at === "page", 30_000, "the page")
    const { attemptId, step } = w.app.picture.signIn
    const state = new URL(step.address).searchParams.get("state")
    assert.deepEqual((await w.app.ask("signin.code", { attemptId, code: `goodcode0001#${state}` })).ok, { kind: "taken" })
    await until(() => w.app.agent("claude_code")?.health !== undefined, 30_000, "read")
    assert.equal(looks(w), 1)
  } finally {
    await w.close()
  }
})
