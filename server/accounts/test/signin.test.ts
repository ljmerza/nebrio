/**
 * Signing in from the phone, through the real live core and a held terminal running the stand-in's `auth login`:
 * every kind of code, an old page, a refusal, two phones at once, the server restarted half-way.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { AccountsOptions } from "../src/index.ts"
import { LIMIT, FakeApp, makeWorld, opener, ranPrograms, sleep, until, type Frame, type World } from "./kit/world.ts"

function stateOf(url: string): string {
  return new URL(url).searchParams.get("state")!
}

async function openPage(w: World, app = w.app, fields: Record<string, unknown> = { kind: "plan" }): Promise<Frame> {
  const a = await app.ask("signin.start", fields)
  assert.ok(a.ok, JSON.stringify(a))
  await until(() => app.picture.signIn?.step?.at === "page", 30_000, "the page")
  return app.picture.signIn
}

function signedOutWorld(more: Record<string, unknown> = {}, waits: AccountsOptions["waits"] = {}) {
  return makeWorld({ standin: { auth: { loggedIn: false }, ...more }, waits })
}

/**
 * Nothing of a code, a page's address or its state is in the owner's log or any file of the state folder — except the
 * live core's remembered answers (PROTOCOL §4.2, 0600), which hold an answer while its page is still of use.
 * The code itself is nowhere at all: only a request's hash is remembered.
 */
function noSecretsLeft(w: World, secrets: string[], codes: string[] = []): void {
  const stateDir = path.join(w.dir, "state")
  const logs = JSON.stringify(w.problems)
  const texts: { file: string; text: string }[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) texts.push({ file: e.name, text: fs.readFileSync(p, "utf8") })
    }
  }
  walk(stateDir)
  for (const s of [...secrets, ...codes]) {
    assert.equal(logs.includes(s), false, "written to the log (AS-6)")
    for (const t of texts) if (t.file !== "remembered.json" || codes.includes(s)) assert.equal(t.text.includes(s), false, `written down in ${t.file} (AS-6)`)
  }
}

test("AS-33: the page comes from Claude Code's own sign-in, and it is signed in only once Claude Code says so; a code cut while copying is incomplete, and the page stays good", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    assert.equal(si.kind, "plan")
    assert.equal(si.replacing, false)
    assert.match(si.step.address, /^https:\/\/claude\.ai\/oauth\/authorize\?/)
    assert.ok(si.step.address.length > 200, "a long address, wrapped over rows, read whole")
    const st = stateOf(si.step.address)
    const r1 = await w.app.ask("signin.code", { attemptId: si.attemptId, code: "abcdefghijklmnop" })
    assert.deepEqual(r1.ok, { kind: "incomplete" })
    const r2 = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `abc#${st}` })
    assert.deepEqual(r2.ok, { kind: "incomplete" }, "too short")
    assert.deepEqual(w.app.picture.signIn.step, si.step)
    // Nothing reached Claude Code.
    assert.equal(w.calls().filter((c) => c.codeReceived).length, 0)
    const done = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `goodcode0001#${st}` })
    assert.deepEqual(done.ok, { kind: "taken" })
    await until(() => w.app.picture.signIn?.step?.at === "done", 3000, "done shown")
    // Signed in only because Claude Code said so; the account is checked again.
    await until(() => w.app.agent("claude_code")?.account?.state === "fine", 5000, "fine")
    noSecretsLeft(w, [st, si.step.address], [`goodcode0001#${st}`])
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("a code of an earlier page is told at once and today's page is still good", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const r = await w.app.ask("signin.code", { attemptId: si.attemptId, code: "goodcode0001#yesterdaysstate0000" })
    assert.deepEqual(r.ok, { kind: "old_page" })
    assert.equal(w.calls().filter((c) => c.codeReceived).length, 0, "not tried")
    assert.equal(w.app.picture.signIn.step.at, "page")
    const done = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `goodcode0001#${stateOf(si.step.address)}` })
    assert.deepEqual(done.ok, { kind: "taken" })
  } finally {
    await w.close()
  }
})

test("a refused code: the attempt is over and says so in Claude Code's words, nothing begins again by itself, and asked for there is a new page", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const state = stateOf(si.step.address)
    const r = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `badcode00001#${state}` })
    assert.equal(r.ok.kind, "refused")
    assert.ok(r.ok.says.length > 0)
    await until(() => w.app.picture.signIn?.step?.at === "ended", 3000, "its end shown")
    assert.deepEqual(w.app.picture.signIn.step, { at: "ended", why: "code_refused", says: r.ok.says })
    await w.time.advance(5_000)
    await sleep(300)
    assert.equal(w.calls().filter((c) => c.login).length, 1, "nothing is begun unasked")
    const next = await openPage(w)
    assert.notEqual(next.attemptId, si.attemptId)
    assert.notEqual(next.step.address, si.step.address)
    // The page that is used up may still be open: its code is told, and costs nothing.
    assert.deepEqual((await w.app.ask("signin.code", { attemptId: next.attemptId, code: `goodcode0001#${state}` })).ok, { kind: "old_page" })
    assert.deepEqual((await w.app.ask("signin.code", { attemptId: si.attemptId, code: `goodcode0001#${state}` })).ok, { kind: "over" })
    assert.deepEqual((await w.app.ask("signin.code", { attemptId: next.attemptId, code: `goodcode0001#${stateOf(next.step.address)}` })).ok, { kind: "taken" })
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("an account not allowed in: not_allowed with Claude Code's own words, not retried", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const r = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `denycode0001#${stateOf(si.step.address)}` })
    assert.equal(r.ok.kind, "not_allowed")
    assert.match(r.ok.says, /does not allow/)
    await until(() => w.app.picture.signIn?.step?.why === "not_allowed", 3000, "failed not_allowed")
    assert.equal(w.calls().filter((c) => c.login).length, 1, "no new page")
  } finally {
    await w.close()
  }
})

test("two phones start a sign-in within seconds: the same page on both; a code from either finishes it on both", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const second = new FakeApp(w.core, w.app.deviceId)
    await until(() => second.frames.some((f) => f.type === "snapshot"), 3000, "second snapshot")
    const [a, b] = await Promise.all([w.app.ask("signin.start", { kind: "plan" }), second.ask("signin.start", { kind: "plan" })])
    assert.equal(a.ok.attemptId, b.ok.attemptId)
    await until(() => w.app.picture.signIn?.step?.at === "page" && second.picture.signIn?.step?.at === "page", 30_000, "both pages")
    assert.deepEqual(w.app.picture.signIn, second.picture.signIn)
    const si = second.picture.signIn
    const done = await second.ask("signin.code", { attemptId: si.attemptId, code: `goodcode0001#${stateOf(si.step.address)}` })
    assert.deepEqual(done.ok, { kind: "taken" })
    await until(() => w.app.picture.signIn?.step?.at === "done" && second.picture.signIn?.step?.at === "done", 3000, "done on both")
    assert.equal(w.calls().filter((c) => c.login).length, 1, "one sign-in only")
    second.close()
  } finally {
    await w.close()
  }
})

test("the server restarts in the middle of a sign-in: every phone is told that it has to be begun again, and no hidden sign-in is left behind", LIMIT, async () => {
  let w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const pid = w.calls().find((c) => c.login)!.pid as number
    w = await w.restart()
    const told = w.app.frames.find((f) => f.type === "snapshot")!.signIn
    assert.deepEqual([told.attemptId, told.step], [si.attemptId, { at: "ended", why: "server_restarted" }])
    await until(() => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    }, 8000, "the old sign-in ended")
    const r = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `goodcode0001#${stateOf(si.step.address)}` })
    assert.deepEqual(r.ok, { kind: "over" })
  } finally {
    await w.close()
  }
})

test("signin.start when already signed in asks replace_account; with the yes the attempt says it replaces", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" } } })
  try {
    await until(() => w.app.picture.accounts?.[0]?.accounts[0]?.whose !== undefined, 30_000, "whose it is")
    const first = await w.app.ask("signin.start", { kind: "plan" })
    assert.equal(first.refused.cause, "needs_confirmation")
    assert.equal(first.refused.confirmation.kind, "replace_account")
    const sample = loadSample("signin.start.answer~replaces").value as Frame
    assert.equal(first.refused.confirmation.says, sample.refused.confirmation.says.replace("p…a@quaver.example", "r…n@orchard.example"))
    const yes = await w.app.ask("signin.start", { kind: "plan" }, { confirmed: [first.refused.confirmation.id] })
    assert.equal(yes.ok.replacing, true)
    await w.app.ask("signin.cancel", { attemptId: yes.ok.attemptId })
  } finally {
    await w.close()
  }
})

test("signin.cancel: cancels, and is harmless when already over; API billing uses Claude Code's console sign-in", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w, w.app, { kind: "api_billing" })
    assert.match(si.step.address, /^https:\/\/platform\.claude\.com\//)
    assert.ok(w.calls().some((c) => c.login) && w.calls().some((c) => c.args?.includes("--console")))
    const a = await w.app.ask("signin.cancel", { attemptId: si.attemptId })
    assert.deepEqual(a.ok, { done: true, already: false })
    const b = await w.app.ask("signin.cancel", { attemptId: si.attemptId })
    assert.deepEqual(b.ok, { done: true, already: true })
    await until(() => w.app.picture.signIn?.step?.why === "cancelled", 3000, "cancelled")
  } finally {
    await w.close()
  }
})

test("a sign-in left alone ends by itself after fifteen minutes", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    assert.equal(si.endsAt - si.startedAt, 15 * 60_000)
    await w.time.advance(15 * 60_000 + 1)
    await until(() => w.app.picture.signIn?.step?.why === "out_of_time", 3000, "timed out")
    await w.time.advance(61_000)
    await until(() => w.app.picture.signIn === null, 3000, "gone from the picture")
  } finally {
    await w.close()
  }
})

test("signin.on_computer: machine_cannot away from a Mac; signin.start machine_cannot without Claude Code", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const r = await w.app.ask("signin.on_computer", { attemptId: si.attemptId })
    const sample = loadSample("signin.on_computer.answer~machine-cannot").value as Frame
    assert.deepEqual([r.refused.cause, r.refused.says], [sample.refused.cause, sample.refused.says])
    await w.app.ask("signin.cancel", { attemptId: si.attemptId })
  } finally {
    await w.close()
  }
  const n = await makeWorld({ claude: false })
  try {
    assert.equal((await n.app.ask("signin.start", { kind: "plan" })).refused.cause, "machine_cannot")
    assert.equal((await n.app.ask("agent.sign_out", { agent: "claude_code" })).refused.cause, "machine_cannot")
  } finally {
    await n.close()
  }
})

test("a Mac's keychain is locked: signin.start is refused as the sample says; noticed only after the code, the sign-in ends with the same words and opens no new page", LIMIT, async () => {
  const wanted = (loadSample("signin.start.answer~machine-cannot").value as Frame).refused
  const w = await makeWorld({ standin: { auth: { loggedIn: false }, login: "keychain" }, machine: "mac" })
  try {
    assert.deepEqual((await w.app.ask("signin.start", { kind: "plan" })).refused, wanted)
    assert.deepEqual(w.app.picture.signIn.step, { at: "ended", why: "agent_failed", says: wanted.says })
    w.setStandin({ ...w.standinState(), login: undefined })
    const si = await openPage(w)
    const late = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `lockedcode01#${stateOf(si.step.address)}` })
    assert.deepEqual(late.ok, { kind: "over" })
    assert.deepEqual(w.app.picture.signIn.step, { at: "ended", why: "agent_failed", says: wanted.says })
    assert.deepEqual(ranPrograms.filter((p) => /security/.test(p.command)), [], "the keychain itself is never asked")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("agent.sign_out asks sign_out_everywhere, then signs out with Claude Code's own command and checks it did", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" } } })
  try {
    const { first, answer } = await w.app.askConfirmed("agent.sign_out", { agent: "claude_code" })
    assert.equal(first.refused.confirmation.kind, "sign_out_everywhere")
    assert.equal(first.refused.confirmation.command, "claude auth logout")
    assert.deepEqual(answer.ok, { done: true, already: false })
    assert.equal(w.standinState().auth.loggedIn, false)
    await until(() => w.app.agent("claude_code")?.account?.trouble?.kind === "sign_in", 3000, "signed out shown")
    assert.equal(w.app.agent("claude_code")!.account.trouble.why, "ended")
    const again = await w.app.ask("agent.sign_out", { agent: "claude_code" })
    assert.deepEqual(again.ok, { done: true, already: true })
  } finally {
    await w.close()
  }
})

test("AS-6: the code, the page's address and the state are never logged", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    const si = await openPage(w)
    const code = `badcode00001#${stateOf(si.step.address)}`
    await w.app.ask("signin.code", { attemptId: si.attemptId, code })
    noSecretsLeft(w, [si.step.address, stateOf(si.step.address)], [code])
    for (const p of w.problems) assert.doesNotMatch(JSON.stringify(p), /https:|#/)
    await w.app.ask("signin.cancel", { attemptId: si.attemptId })
  } finally {
    await w.close()
  }
})

test("Claude Code ends by itself while its page is open: the attempt is over and says what happened", LIMIT, async () => {
  const w = await signedOutWorld()
  try {
    await openPage(w)
    process.kill(w.calls().find((c) => c.login)!.pid as number, "SIGKILL")
    await until(() => w.app.picture.signIn?.step?.at === "ended", 30_000, "its end")
    assert.deepEqual(w.app.picture.signIn.step, (loadSample("signin_changed~agent-failed").value as Frame).signIn.step)
    await sleep(300)
    assert.equal(w.calls().filter((c) => c.login).length, 1)
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("no page in time, and a code Claude Code never answers: the sign-in ends and says which", LIMIT, async () => {
  const w = await signedOutWorld({ login: "hangs" }, { signIn: { page: 700 } })
  try {
    await w.app.ask("signin.start", { kind: "plan" })
    await until(() => w.app.picture.signIn?.step?.at === "ended", 5000, "given up")
    assert.deepEqual(w.app.picture.signIn.step, { at: "ended", why: "agent_failed", says: "Claude Code showed no page to open within 30 seconds." })
  } finally {
    await w.close()
  }
  const v = await signedOutWorld({ loginDelayMs: 20_000 }, { signIn: { code: 700 } })
  try {
    const si = await openPage(v)
    const good = { attemptId: si.attemptId, code: `goodcode0001#${stateOf(si.step.address)}` }
    const first = v.app.ask("signin.code", good)
    await until(() => v.app.picture.signIn?.step?.at === "checking", 3000, "being checked")
    const second = await (await v.device(1)).ask("signin.code", good)
    assert.deepEqual([second.refused.cause, second.refused.says, second.refused.retry], ["busy", "A code is being checked already.", "later"])
    assert.deepEqual((await first).ok, { kind: "over" })
    assert.deepEqual(v.app.picture.signIn.step, { at: "ended", why: "agent_failed", says: "Claude Code didn't say whether the code worked." })
  } finally {
    await v.close()
  }
})

test("on a Mac the page can be opened in a window there; the address goes to the system's own opener and nowhere else", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: false } }, machine: "mac" })
  try {
    const si = await openPage(w)
    assert.equal(si.step.windowPossible, true)
    const open = async () => (await w.app.ask("signin.on_computer", { attemptId: si.attemptId }))
    assert.deepEqual((await open()).ok, { done: true, already: false })
    assert.deepEqual(ranPrograms.filter((p) => p.command === "/usr/bin/open").map((p) => p.args), [[si.step.address]])
    opener.end = "failed"
    assert.equal((await open()).refused.cause, "machine_cannot")
    opener.end = "done"
    await w.app.ask("signin.cancel", { attemptId: si.attemptId })
    assert.equal((await w.app.ask("signin.on_computer", { attemptId: si.attemptId })).refused.cause, "gone")
  } finally {
    await w.close()
  }
})
