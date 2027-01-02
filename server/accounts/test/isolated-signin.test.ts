/** The isolated sessions' own sign-in (PROTOCOL §10.3, §11.5), with a stand-in for the container it runs in; and the server's own token variable (DESIGN §10.5). */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { LIMIT, until, type Frame } from "./kit/world.ts"
import { PEOPLE, USAGE, boxWorld, claude, finish, manyWorld, otherPhone, putSignIn, treeOf, type StandinBox } from "./kit/many.ts"

const ISOLATED = { agent: "claude_code", where: { kind: "isolated" } }
const DAY = 86_400_000

test("TS-88: a yes that says what it means, the volume recorded with when it was said, and the state as the agent answers from inside; it is no account anybody can use elsewhere", LIMIT, async () => {
  const { w, box } = await boxWorld()
  try {
    await until(() => claude(w)?.isolated?.state === "not_made", 30_000, "not made")
    assert.deepEqual(w.accounts.agentAccounts.boxState("claude_code"), { state: "missing" })
    const own = treeOf(w.configDir)[".credentials.json"]
    let told = 0
    w.accounts.agentAccounts.onBox(() => told++)
    const { first, answer } = await w.app.askConfirmed("accounts.signin", ISOLATED)
    const sample = (loadSample("accounts.signin.answer~isolated-needs-confirmation").value as Frame).refused.confirmation
    assert.deepEqual([first.refused.confirmation.kind, first.refused.confirmation.says], [sample.kind, sample.says])
    // More than the sample's warning says: that it can be read, and where it could go.
    for (const said of [/can use this sign-in, read it/, /sign all isolated sessions out/, /act with it as you/, /whole internet it could also send it away/, /without internet the door stops that/, /chosen places it can go only there/]) assert.match(first.refused.confirmation.warning, said)
    assert.ok(answer.ok, JSON.stringify(answer))
    await finish(w, answer.ok.attemptId, "homecode0001")
    await until(() => claude(w).isolated.state === "signed_in", 30_000, "signed in")
    assert.equal(claude(w).isolated.whose, "p…a@orchard.example")
    assert.equal(claude(w).accounts.length, 1, "it isn't in the list of accounts")
    assert.equal(w.accounts.agentAccounts.startWith("claude_code")!.usual, true)
    assert.ok(told > 0)
    assert.deepEqual(w.accounts.agentAccounts.boxState("claude_code"), { state: "ready" })
    const index = JSON.parse(fs.readFileSync(path.join(w.dir, "state", "agent-folders", "index.json"), "utf8"))
    assert.deepEqual(index.agents[0].box, { volume: "nebrio-box-signin-claude-srv-7c1e", madeAt: w.time.now(), saidYesAt: w.time.now() })
    assert.ok(box.asked > 0)
    assert.equal(treeOf(w.configDir)[".credentials.json"], own, "the owner's own is untouched")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("one that has ended shows as signed out with when it ended, told in the moment it ends", LIMIT, async () => {
  const { w, box } = await boxWorld()
  try {
    await until(() => claude(w)?.isolated?.state === "not_made", 30_000, "not made")
    const endsAt = w.time.now() + 2 * DAY
    box.ask = async () => ({ kind: "signed_in", whose: "p…a@quaver.example", plan: "Max", endsAt })
    await w.accounts.agentAccounts.look("claude_code", true)
    assert.deepEqual([claude(w).isolated.state, claude(w).isolated.endsAt], ["signed_in", endsAt])
    assert.equal(w.accounts.agentAccounts.boxState("claude_code").state, "ends_soon")
    box.up = false
    // Nothing is asked again: the clock alone.
    w.accounts.agentAccounts.look = async () => undefined
    w.time.jump(2 * DAY - 1)
    await w.time.advance(2)
    const shown = claude(w).isolated
    assert.deepEqual([shown.state, shown.endsAt, shown.whose], ["signed_out", endsAt, undefined])
    assert.deepEqual(w.accounts.agentAccounts.boxState("claude_code"), { state: "expired", endsAt })
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("one sign-in of an agent at a time, also while a new account's folder is still being made or the container still being opened", LIMIT, async () => {
  const gate = () => {
    let open!: () => void, reached!: () => void
    const opened = new Promise<void>((r) => (open = r))
    const there = new Promise<void>((r) => (reached = r))
    return { open, there, wait: () => (reached(), opened) }
  }
  const { w, box } = await boxWorld()
  const other = await otherPhone(w)
  const logins = () => w.calls().filter((c) => c.args?.[1] === "login").length
  try {
    const parts = gate()
    const shares = w.accounts.agentAccounts.o.shares
    const putIn = shares.putIn.bind(shares)
    shares.putIn = async (o) => (await parts.wait(), putIn(o))
    const adding = w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: ["skills"] })
    await parts.there
    assert.equal((await other.ask("signin.start", { kind: "plan" })).refused.cause, "busy")
    assert.equal((await other.ask("accounts.signin", ISOLATED)).refused.cause, "busy")
    parts.open()
    const a = await adding
    assert.ok(a.ok, JSON.stringify(a))
    await until(() => logins() === 1, 30_000, "the one sign-in")
    await w.app.ask("accounts.signin.stop", { attemptId: a.ok.attemptId })

    const opening = gate()
    const signIn = box.signIn.bind(box)
    box.signIn = async () => (await opening.wait(), signIn())
    const inside = other.askConfirmed("accounts.signin", ISOLATED)
    await opening.there
    const second = w.app.ask("accounts.add", { agent: "claude_code", name: "Press", shares: [] })
    await new Promise((r) => setTimeout(r, 200))
    opening.open()
    const ends = [(await inside).answer, await second]
    assert.deepEqual(ends.map((e) => (e.ok ? "ok" : e.refused.cause)).sort(), ["busy", "ok"], JSON.stringify(ends))
  } finally {
    await w.close()
  }
})

test("refused in words, and nothing starts: no isolated sessions here, the container program away, or its volume not to be made", LIMIT, async () => {
  const none = await manyWorld()
  try {
    const a = await none.app.ask("accounts.signin", ISOLATED)
    assert.deepEqual([a.refused.cause, a.refused.says], ["machine_cannot", "attic-box has no isolated sessions with this agent."])
  } finally {
    await none.close()
  }
  const { w, box } = await boxWorld()
  try {
    box.signIn = async () => Promise.reject(new Error("no volume"))
    const { answer } = await w.app.askConfirmed("accounts.signin", ISOLATED)
    assert.deepEqual([answer.refused.cause, answer.refused.says], ["server_broke", "attic-box couldn't make the place where the isolated sessions keep their sign-in."])
    box.up = false
    const sample = (loadSample("accounts.signin.answer~machine-cannot").value as Frame).refused
    const down = (await w.app.ask("accounts.signin", ISOLATED)).refused
    assert.deepEqual([down.cause, down.says, down.retry], [sample.cause, sample.says, sample.retry])
    assert.ok(!w.calls().some((c) => c.args?.[1] === "login"))
  } finally {
    await w.close()
  }
})

test("DESIGN §10.5: a long-lived sign-in in the server's own environment reaches no agent this part starts, and is in no message, log or file", LIMIT, async () => {
  const MARK = "sk-ant-oat01-MARKEDWORD"
  const w = await manyWorld({ usage: USAGE }, { joined: { startedWith: { PATH: process.env.PATH, CLAUDE_CODE_OAUTH_TOKEN: MARK } } })
  try {
    assert.equal((await w.accounts.standing.refreshAllowance("claude_code"))?.state, "read")
    await w.app.askConfirmed("signin.start", { kind: "plan" })
    await until(() => w.calls().some((c) => c.args?.[1] === "login"), 30_000, "a sign-in")
    const starts = w.calls().filter((c) => c.env)
    assert.ok(starts.some((c) => c.args.includes("--session-id")) && starts.length > 3)
    assert.ok(starts.every((c) => c.env.CLAUDE_CODE_OAUTH_TOKEN === null))
    assert.ok(!JSON.stringify([w.app.frames, w.problems, w.notices, treeOf(path.join(w.dir, "state")), treeOf(path.join(w.dir, "own"))]).includes("MARKEDWORD"))
  } finally {
    await w.close()
  }
})

/** Signed in there by the agent itself, without the app: the server has no note of it. */
function signInBox(box: StandinBox): void {
  fs.mkdirSync(box.dir, { recursive: true })
  putSignIn(box.dir, PEOPLE.workcode0001)
}

test("before a start the container itself is asked, not the note of it: signed in there without the app it may go; signed out, not signed in and never made say so", LIMIT, async () => {
  const { w, box } = await boxWorld()
  const many = w.accounts.agentAccounts
  const NONE = { ok: false, says: "Claude Code isn't signed in for isolated sessions. Do that once, for all of them." }
  try {
    await until(() => claude(w)?.isolated?.state === "not_made", 30_000, "asked")
    assert.deepEqual(many.boxStands("claude_code"), NONE)
    signInBox(box)
    await w.time.advance(10_001)
    await many.boxNow("claude_code")
    assert.deepEqual(many.boxStands("claude_code"), { ok: true })
    // A yes holds for ten minutes.
    fs.rmSync(path.join(box.dir, ".credentials.json"))
    await w.time.advance(9 * 60_000)
    const asked = box.asked
    await many.boxNow("claude_code")
    assert.equal(box.asked, asked)
    await w.time.advance(2 * 60_000)
    await many.boxNow("claude_code")
    assert.deepEqual(many.boxStands("claude_code"), NONE)
  } finally {
    await w.close()
  }
})

test("one that has ended, or can't be asked after, starts nothing and says why", LIMIT, async () => {
  const { w, box } = await boxWorld()
  const many = w.accounts.agentAccounts
  try {
    await until(() => claude(w)?.isolated?.state === "not_made", 30_000, "asked")
    const says = async (): Promise<string> => {
      await w.time.advance(11 * 60_000)
      await many.boxNow("claude_code")
      return (many.boxStands("claude_code") as { says: string }).says
    }
    box.ask = async () => ({ kind: "signed_in", endsAt: w.time.now() - 1 })
    assert.equal(await says(), "Claude Code's sign-in for isolated sessions has ended. Sign in for them again.")
    box.ask = async () => ({ kind: "not_known", says: "Claude Code didn't answer within 10 seconds." })
    assert.equal(await says(), "Whether isolated sessions have a sign-in of Claude Code couldn't be looked up. Claude Code didn't answer within 10 seconds.")
    box.up = false
    assert.equal(await says(), "Whether isolated sessions have a sign-in of Claude Code couldn't be looked up. Docker isn't running on attic-box, and isolated sessions need it.")
    box.can = () => Promise.reject(new Error("no answer"))
    assert.equal(await says(), "Whether isolated sessions have a sign-in of Claude Code couldn't be looked up. The program for containers on attic-box didn't answer.")
  } finally {
    await w.close()
  }
})

test("an answer begun before a sign-in doesn't undo what was answered after it", LIMIT, async () => {
  const { w, box } = await boxWorld()
  const many = w.accounts.agentAccounts
  try {
    await until(() => claude(w)?.isolated?.state === "not_made", 30_000, "asked")
    const real = box.ask.bind(box)
    let release: (() => void) | undefined
    box.ask = async () => {
      const early = await real()
      await new Promise<void>((r) => (release = r))
      return early
    }
    const old = many.look("claude_code", true)
    await until(() => release !== undefined, 30_000, "the early question")
    box.ask = real
    signInBox(box)
    await w.time.advance(10_001)
    await many.boxNow("claude_code")
    release!()
    await old
    assert.equal(many.box("claude_code").kind, "signed_in")
  } finally {
    await w.close()
  }
})
