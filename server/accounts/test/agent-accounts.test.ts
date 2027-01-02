/**
 * Several accounts over the wire (PROTOCOL §11.5, T-3.1 to T-3.4), with the real live core, storage and
 * terminals and a made-up Claude Code that keeps a sign-in with a marked word in every folder.
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { LIMIT, baseSummary, conversationPath, sleep, tempDir, until, writeLines, type Frame, type World, type WorldOptions } from "./kit/world.ts"
import { standinCodex } from "./kit/codex.ts"
import { FileAgent, USAGE, add, claude, finish, manyWorld, named, otherPhone, putSignIn, signOutThere, treeOf, use } from "./kit/many.ts"

const asked = (w: World, name = "Usual") => until(() => named(w, name)?.askedAt !== undefined, 30_000, "asked")
/** The programs of the sign-ins so far, and whether one still runs. */
const programs = (w: World): number[] => w.calls().filter((c) => c.args?.[1] === "login").map((c) => c.pid)
const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
const refusal = (a: Frame) => ({ cause: a.refused?.cause, says: a.refused?.says })

test("T-3.1: adding makes an empty folder of its own, the agent signs in there itself, and every device sees the steps", LIMIT, async () => {
  const w = await manyWorld()
  const other = await otherPhone(w)
  try {
    await asked(w)
    assert.deepEqual([claude(w).accounts.length, named(w, "Usual").whose, named(w, "Usual").inUse, named(w, "Usual").main], [1, "p…a@orchard.example", true, true])
    const before = treeOf(w.configDir)
    const work = await add(w)
    assert.equal(path.dirname(work.folder), path.join(w.dir, "state", "agent-folders", "claude_code"))
    assert.equal(fs.statSync(work.folder).mode & 0o777, 0o700)
    assert.equal(named(w, "Work").whose, "p…a@choir.example")
    assert.equal(named(w, "Work").inUse, false, "adding doesn't change which one is in use")
    const login = w.calls().find((c) => c.args?.[1] === "login")!
    assert.deepEqual(login.args, ["auth", "login"], "the agent's own program, nothing added")
    assert.equal(login.env.CLAUDE_CONFIG_DIR, work.folder)
    assert.deepEqual(treeOf(w.configDir), before, "the usual folder is as it was")
    const steps = new Set(w.app.events("accounts_changed").flatMap((e) => e.accounts[0].accounts).map((a: Frame) => a.signingIn?.step.kind))
    for (const s of ["checking", "done", "in_terminal", "starting"]) assert.ok(steps.has(s), s)
    // How it ended is shown a minute more.
    await w.time.advance(61_000)
    assert.equal(named(w, "Work").signingIn, undefined)
    w.app.assertValid()
  } finally {
    other.close()
    await w.close()
  }
})

test("T-3.1: a name that is taken, the eleventh, one being signed in to, an organisation's rule, a variable set for the server: refused in words, and nothing is made", LIMIT, async () => {
  const w = await manyWorld({ login: "hangs" }, { managedSettings: [] })
  try {
    const ask = (name: string, shares: string[] = []) => w.app.ask("accounts.add", { agent: "claude_code", name, shares })
    assert.deepEqual(refusal(await ask("  usual ")), { cause: "invalid", says: 'There is an account called "Usual" already.' })
    const first = await ask("A1")
    assert.ok(first.ok)
    assert.deepEqual(refusal(await ask("A2")), { cause: "busy", says: "Claude Code is being signed in to already. Finish that, or stop it." })
    for (let i = 1; ; i++) {
      const running = w.accounts.agentAccounts.signings.running("claude_code")!
      assert.deepEqual((await w.app.ask("accounts.signin.stop", { attemptId: running.attemptId })).ok, { done: true, already: false })
      assert.deepEqual((await w.app.ask("accounts.signin.stop", { attemptId: running.attemptId })).ok, { done: true, already: true })
      if (i === 9) break
      assert.ok((await ask(`A${i + 1}`)).ok)
    }
    const full = await ask("One more")
    assert.deepEqual([full.refused.cause, full.refused.says, full.refused.limit, full.refused.size, full.refused.limitUnit], ["too_large", "There are ten accounts for Claude Code, and more aren't kept.", 10, 10, "accounts"])
    assert.equal(claude(w).accounts.length, 10)
    assert.equal(fs.readdirSync(path.join(w.dir, "state", "agent-folders", "claude_code")).length, 9)
    w.app.assertValid()
  } finally {
    await w.close()
  }
  const dir = tempDir("mng")
  const managed = path.join(dir, "managed-settings.json")
  fs.writeFileSync(managed, JSON.stringify({ forceLoginOrgUUID: "x" }))
  for (const [more, why, says] of [
    [{ managedSettings: [managed] }, "managed", "Your organisation decides which account Claude Code uses here."],
    [{ joined: { startedWith: { CLAUDE_CONFIG_DIR: "/x" } } }, "set_outside", "The server was started with CLAUDE_CONFIG_DIR set, so a choice here wouldn't count."],
    [{ joined: { startedWith: { CLAUDE_CODE_OAUTH_TOKEN: "x" } } }, "set_outside", "The server was started with CLAUDE_CODE_OAUTH_TOKEN set, so a choice here wouldn't count."],
    [{ machine: "mac" }, "managed", undefined],
  ] as [Partial<WorldOptions>, string, string | undefined][]) {
    const v = await manyWorld({}, more)
    try {
      await until(() => claude(v)?.canAdd.possible === false, 15_000, why)
      assert.equal(claude(v).canAdd.why, why)
      const a = await v.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: [] })
      assert.equal(a.refused.cause, "machine_cannot")
      if (says) assert.equal(a.refused.says, says)
      assert.ok(!fs.existsSync(path.join(v.dir, "state", "agent-folders")))
    } finally {
      await v.close()
    }
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

test("T-3.1: what is shared is put in before the agent first runs there, and said ever after with what was left out", LIMIT, async () => {
  const w = await manyWorld({ login: "dies" }, { claudeSettings: { theme: "dark", apiKeyHelper: "/bin/key" } })
  try {
    fs.mkdirSync(path.join(w.configDir, "skills", "tidy"), { recursive: true })
    const a = await w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: ["skills", "settings"] })
    assert.ok(a.ok, JSON.stringify(a))
    await until(() => named(w, "Work")?.signingIn?.step.kind === "failed", 30_000, "its end")
    assert.deepEqual(named(w, "Work").signingIn.step, { kind: "failed", why: "closed", says: "The sign-in was closed before it was done." })
    assert.equal(named(w, "Work").state, "signed_out", "the account stays, signed out")
    assert.deepEqual(named(w, "Work").shares, [{ part: "skills", how: "follows" }, { part: "settings", how: "copied_once", leftOut: ["apiKeyHelper"] }])
    // Signing in to it later, with the same request asked twice while it runs.
    w.setStandin({ ...w.standinState(), login: undefined })
    const req = { agent: "claude_code", where: { kind: "account", accountId: a.ok.accountId } }
    const s1 = await w.app.ask("accounts.signin", req)
    const s2 = await w.app.ask("accounts.signin", req)
    assert.ok(s1.ok, JSON.stringify(s1))
    assert.equal(s1.ok.attemptId, s2.ok.attemptId)
    await finish(w, s1.ok.attemptId)
    assert.equal(named(w, "Work").state, "signed_in")
    // Again: that would replace it, so it is asked first, with whose it is.
    const again = await w.app.ask("accounts.signin", req)
    assert.deepEqual([again.refused.confirmation.kind, again.refused.confirmation.says], ["replace_account", '"Work" is signed in as p…a@choir.example already. Signing in again replaces that.'])
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("T-3.2 / TS-17: choosing one says how many stay behind, asks the agent, and is what new starts and the agent's card go by", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const work = await add(w)
    w.sessions.add({ id: "s-home", at: null, pid: 1, summary: baseSummary("s-home", { provider: { id: "subscription", name: "Claude subscription" } } as never) })
    const { first, answer } = await use(w, "Work")
    assert.equal(first.refused.confirmation.kind, "use_account")
    assert.equal(first.refused.confirmation.says, 'New sessions start with "Work" from now on, in its own folder. 1 session runs with "Usual"; it stays there until it is restarted.')
    assert.deepEqual(answer.ok, { done: true, already: false, running: 1 })
    assert.equal(named(w, "Work").inUse, true)
    assert.deepEqual(w.accounts.agentAccounts.startWith("claude_code"), { agent: "claude_code", accountId: work.accountId, name: "Work", folder: work.folder, usual: false, removed: false, follows: [], env: { CLAUDE_CONFIG_DIR: work.folder } })
    const usualId = named(w, "Usual").accountId
    assert.deepEqual(w.accounts.agentAccounts.startWith("claude_code", usualId)!.env, {}, "the usual folder is meant by not setting the variable")
    // The agent's own card is about this one.
    await until(() => w.app.agent("claude_code")?.account.plan === "Team", 30_000, "its plan")
    assert.deepEqual((await w.app.ask("accounts.use", { agent: "claude_code", accountId: work.accountId, basedOn: "ac-old" })).ok, { done: true, already: true, running: 1 })
    // It holds over a restart.
    const v = await w.restart()
    try {
      assert.equal(v.accounts.agentAccounts.inUseId("claude_code"), work.accountId)
    } finally {
      await v.close()
    }
  } finally {
    await w.close()
  }
})

test("TS-17: signed out at the computer between question and yes: invalid; one added meanwhile: stale; no answer: not known, and nothing is said about whose", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const work = await add(w)
    const req = { agent: "claude_code", accountId: work.accountId, basedOn: claude(w).revision }
    const q1 = await w.app.ask("accounts.use", req)
    signOutThere(work.folder)
    const a1 = await w.app.ask("accounts.use", req, { confirmed: [q1.refused.confirmation.id] })
    assert.deepEqual(refusal(a1), { cause: "invalid", says: 'Claude Code isn\'t signed in to "Work". Sign in first.' })
    putSignIn(work.folder, { email: "pascha@choir.example", plan: "team" })
    const q2 = await w.app.ask("accounts.use", req)
    w.setStandin({ ...w.standinState(), login: "dies" })
    assert.ok((await w.app.ask("accounts.add", { agent: "claude_code", name: "Third", shares: [] })).ok)
    const a2 = await w.app.ask("accounts.use", req, { confirmed: [q2.refused.confirmation.id] })
    assert.deepEqual([a2.refused.cause, a2.refused.retry], ["stale", "now"])
    assert.equal(w.accounts.agentAccounts.inUseId("claude_code"), named(w, "Usual").accountId)
  } finally {
    await w.close()
  }
  const v = await manyWorld({}, { waits: { answer: 2_000 } })
  try {
    await asked(v)
    v.setStandin({ ...v.standinState(), hangFor: [v.configDir] })
    await v.accounts.agentAccounts.look("claude_code", true)
    const u = named(v, "Usual")
    assert.deepEqual([u.state, u.says, u.whose, u.plan], ["not_known", "Claude Code didn't answer within 2 seconds.", undefined, undefined])
    v.app.assertValid()
  } finally {
    await v.close()
  }
})

test("T-3.3: renaming moves nothing; the main one comes first; removing signs out by the agent's own command and leaves the folder with its conversations", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const work = await add(w)
    const it = { agent: "claude_code", accountId: work.accountId }
    writeLines(conversationPath(work.folder, "/x", "c1"), [{ type: "user" }])
    writeLines(conversationPath(work.folder, "/x", "c2"), [{ type: "user" }])
    assert.deepEqual(refusal(await w.app.ask("accounts.rename", { ...it, name: "USUAL" })), { cause: "invalid", says: 'There is an account called "Usual" already.' })
    assert.deepEqual((await w.app.ask("accounts.rename", { ...it, name: "Press" })).ok, { done: true, already: false })
    assert.equal(named(w, "Press").folder, work.folder)
    assert.deepEqual((await w.app.ask("accounts.rename", { agent: "claude_code", accountId: named(w, "Usual").accountId, name: "Home" })).ok, { done: true, already: false })
    assert.deepEqual((await w.app.ask("accounts.set_main", it)).ok, { done: true, already: false })
    assert.deepEqual(claude(w).accounts.map((a: Frame) => [a.name, a.main, a.inUse]), [["Press", true, false], ["Home", false, true]])
    assert.equal((await w.app.ask("accounts.remove", { agent: "claude_code", accountId: named(w, "Home").accountId })).refused.cause, "forbidden")
    // While a session runs with it, or it is in use: not removed.
    w.sessions.add({ id: "s-1", at: null, pid: 1, summary: baseSummary("s-1", { provider: { id: "subscription", name: "Claude subscription" }, account: { accountId: work.accountId, name: "Press" } } as never) })
    assert.deepEqual(refusal(await w.app.ask("accounts.remove", it)), { cause: "busy", says: '"Press" is in use, or a session runs with it. Use another first.' })
    w.sessions.remove("s-1")
    const { first, answer } = await w.app.askConfirmed("accounts.remove", it)
    assert.equal(first.refused.confirmation.says, 'Claude Code signs out of "Press" on this computer, and it leaves the list. The account itself stays, and so do its 2 conversations here.')
    assert.deepEqual(answer.ok, { done: true, already: false })
    assert.deepEqual((await w.app.ask("accounts.remove", it)).ok, { done: true, already: true })
    assert.deepEqual(claude(w).accounts.map((a: Frame) => [a.name, a.main]), [["Home", true]])
    assert.deepEqual(Object.keys(treeOf(work.folder)).sort(), ["projects/-x/c1.jsonl", "projects/-x/c2.jsonl"])
    assert.ok(fs.existsSync(path.join(w.configDir, ".credentials.json")), "the usual one is still signed in")
    for (const m of ["accounts.rename", "accounts.set_main", "accounts.signin", "accounts.use"]) {
      const a = await w.app.ask(m, { ...it, ...(m === "accounts.rename" ? { name: "X" } : m === "accounts.use" ? { basedOn: "x" } : m === "accounts.signin" ? { where: { kind: "account", accountId: it.accountId }, accountId: undefined } : {}) })
      assert.deepEqual(refusal(a), { cause: "gone", says: m === "accounts.signin" ? "This account isn't there any more." : "That account was removed." }, m)
    }
    // Its conversations are still found, and the name is free again.
    assert.ok(w.accounts.agentAccounts.folders("claude_code").some((f) => f.removed && f.folder === work.folder))
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("TS-18: the agent doesn't sign out: the account is still listed and still signed in; signing out one that takes the usual one with it is said", LIMIT, async () => {
  const w = await manyWorld({ logoutFails: true })
  try {
    await asked(w)
    const work = await add(w)
    const it = { agent: "claude_code", accountId: work.accountId }
    const before = treeOf(work.folder)
    const { answer } = await w.app.askConfirmed("accounts.remove", it)
    assert.deepEqual([answer.refused.cause, answer.refused.says, answer.refused.retry], ["server_broke", 'Claude Code couldn\'t sign out of "Work", so it stays on the list.', "now"])
    assert.equal(named(w, "Work").state, "signed_in")
    assert.deepEqual(treeOf(work.folder), before)
    // Signing out here signs the usual folder out too: not measured, the worse of the two.
    w.setStandin({ ...w.standinState(), logoutFails: false, logoutTakesAll: true, usualDir: w.configDir })
    assert.ok((await w.app.askConfirmed("accounts.remove", it)).answer.ok)
    assert.deepEqual([named(w, "Usual").state, named(w, "Usual").says], ["signed_out", 'Claude Code signed out here too when it signed out of "Work".'])
    assert.ok(w.problems.some((p: any) => p.kind === "agent_account" && p.what === "usual_signed_out_too"))
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("T-13.4 / TS-20: at a limit, with two accounts, sign-ins ended and hours gone by, the one in use stays; a session's limit is its own account's", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const work = await add(w)
    const usual = named(w, "Usual").accountId
    const now = w.time.now()
    await w.accounts.standing.heard("claude_code", { kind: "wait", window: "week", endsAt: now + 3_600_000 }, { at: now })
    signOutThere(w.configDir)
    await w.time.advance(2 * 3_600_000)
    await until(() => named(w, "Usual").state === "signed_out", 30_000, "seen signed out")
    assert.equal(w.accounts.agentAccounts.inUseId("claude_code"), usual)
    assert.equal(w.accounts.agentAccounts.startWith("claude_code")!.accountId, usual, "not for a start either: it waits or says so")
    // A session of the other account at its limit: a wall of its own, and nothing about the one in use.
    await w.accounts.standing.ended("claude_code")
    const file = conversationPath(work.folder, "/x", "s-w")
    const at = new Date(w.time.now()).toISOString()
    writeLines(file, [{ type: "assistant", uuid: "l1", timestamp: at, isApiErrorMessage: true, error: "rate_limit", message: { role: "assistant", content: [{ type: "text", text: "You've hit your weekly limit · resets Dec 30 at 3pm (UTC)" }] } }])
    w.sessions.add({ id: "s-w", at: { path: file } as never, summary: baseSummary("s-w", { provider: { id: "subscription", name: "Claude subscription" }, account: { accountId: work.accountId, name: "Work" } } as never) })
    await until(() => w.sessions.stopOf("s-w") !== undefined, 30_000, "its wall")
    assert.equal((w.sessions.stopOf("s-w")!.wall as Frame).kind, "account")
    assert.notEqual(w.accounts.standing.trouble("claude_code")?.trouble.kind, "wait", "the one in use isn't at a limit")
    assert.ok(!/"Work"|account called|accounts/i.test(JSON.stringify(w.sessions.stopOf("s-w"))), "nothing about a limit names accounts")
  } finally {
    await w.close()
  }
})

test("TS-97: a page of another site, or one whose letters pass for others, isn't offered; the terminal is still there for the person", LIMIT, async () => {
  for (const login of ["other_site", "lookalike"]) {
    const w = await manyWorld({ login })
    try {
      const a = await w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: [] })
      await until(() => w.calls().some((c) => c.login), 30_000, "the page is printed")
      await sleep(1_200)
      assert.deepEqual(named(w, "Work").signingIn.step, { kind: "in_terminal" }, login)
      assert.ok(w.signInTerminals.get(a.ok.attemptId))
      assert.ok(!JSON.stringify(w.app.frames).includes("ude.ai"))
    } finally {
      await w.close()
    }
  }
})

test("TS-97: a marked word typed as the code is nowhere on disk, in no frame and in no log", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await add(w, "Work", "MARKEDCODE0001")
    const code = "MARKEDCODE0001"
    assert.ok(!JSON.stringify([w.app.frames, w.problems, w.notices]).includes(code))
    for (const [f, text] of Object.entries(treeOf(w.dir))) assert.ok(!text.includes(code), f)
  } finally {
    await w.close()
  }
})

test("a sign-in left alone ends after 15 minutes; one still running when the server stops is ended, and nothing of it is left at the next start", LIMIT, async () => {
  const w = await manyWorld({ login: "hangs" })
  let v: World | undefined
  try {
    const a = await w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: [] })
    await until(() => named(w, "Work")?.signingIn?.step.kind === "in_terminal", 30_000, "its terminal")
    await until(() => programs(w).length === 1, 30_000, "its program")
    const first = programs(w)
    await w.time.advance(15 * 60_000 + 10)
    assert.deepEqual(named(w, "Work").signingIn.step, { kind: "failed", why: "timed_out" })
    await until(() => !runs(first[0]!) && !w.signInTerminals.get(a.ok.attemptId), 30_000, "ended")
    await w.app.ask("accounts.signin", { agent: "claude_code", where: { kind: "account", accountId: a.ok.accountId } })
    await until(() => named(w, "Work")?.signingIn?.step.kind === "in_terminal", 30_000, "its terminal")
    await until(() => programs(w).length === 2, 30_000, "its program")
    v = await w.restart()
    await until(() => !programs(w).some(runs), 30_000, "its program ended")
    assert.equal(named(v, "Work").signingIn, undefined)
    assert.equal(named(v, "Work").accountId, a.ok.accountId)
  } finally {
    await (v ?? w).close()
  }
})

test("TS-19: the device that began a sign-in is removed: its terminal closes and the attempt is over", LIMIT, async () => {
  const w = await manyWorld({ login: "hangs" })
  const other = await otherPhone(w)
  try {
    const a = await other.ask("accounts.add", { agent: "claude_code", name: "Work", shares: [] })
    await until(() => named(w, "Work")?.signingIn?.step.kind === "in_terminal", 30_000, "its terminal")
    await until(() => programs(w).length === 1, 30_000, "its program")
    w.core.forgetDevice(other.deviceId)
    await until(() => named(w, "Work").signingIn.step.kind === "failed", 30_000, "over")
    assert.equal(named(w, "Work").signingIn.step.why, "stopped")
    await until(() => !w.signInTerminals.get(a.ok.attemptId) && !programs(w).some(runs), 30_000, "ended")
  } finally {
    other.close()
    await w.close()
  }
})

test("T-3.5 / TS-19: every device hears whose person added, renamed, chose, stopped or removed; what the agent, the clock or the command did names nobody", LIMIT, async () => {
  const w = await manyWorld()
  const { picture } = w.core
  picture.setDevices(picture.view().devices.map((d) => (d.deviceId === w.app.deviceId ? d : { ...d, name: "The tablet in the kitchen" })))
  const other = await otherPhone(w)
  try {
    await asked(w)
    const mine = picture.view().devices.find((d) => d.deviceId === w.app.deviceId)!.name
    const theirs = "The tablet in the kitchen"
    let from = other.events("accounts_changed").length
    /** The names of the changes the other device heard of since the last time. */
    const heard = (): (string | undefined)[] => {
      const all = other.events("accounts_changed")
      const names = all.slice(from).map((e) => e.changedBy)
      from = all.length
      return names
    }
    const { accountId } = await add(w)
    const adding = heard()
    assert.equal(adding.find((n) => n !== undefined), mine)
    assert.equal(adding.at(-1), undefined, "that it is signed in is the agent's word")
    await w.app.ask("accounts.rename", { agent: "claude_code", accountId, name: "Press" })
    assert.deepEqual(heard(), [mine])
    await other.ask("accounts.set_main", { agent: "claude_code", accountId })
    assert.deepEqual(heard(), [theirs])
    assert.equal((await use(w, "Press")).answer.ok.done, true)
    assert.equal(heard().filter((n) => n === mine).length, 1)
    const s = await w.app.askConfirmed("accounts.signin", { agent: "claude_code", where: { kind: "account", accountId } })
    heard()
    await other.ask("accounts.signin.stop", { attemptId: s.answer.ok.attemptId })
    assert.ok(heard().includes(theirs))
    await use(w, "Usual")
    await sleep(300)
    heard()
    assert.ok("ok" in (await w.accounts.agentAccounts.rename({ agent: "claude_code", accountId: named(w, "Usual").accountId, name: "Home" })))
    assert.deepEqual(heard(), [undefined])
    assert.ok((await w.app.askConfirmed("accounts.remove", { agent: "claude_code", accountId })).answer.ok)
    assert.ok(heard().includes(mine))
    await w.time.advance(61_000)
    assert.ok(heard().every((n) => n === undefined))
    w.app.assertValid()
    other.assertValid()
  } finally {
    await w.close()
  }
})

test("a name of blanks alone, or with a line break in it, is refused in words, for a new account and for one that is there", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const says = "An account's name has 1 to 36 characters on one line."
    for (const name of ["   ", "a\nb"]) {
      for (const a of [await w.app.ask("accounts.add", { agent: "claude_code", name, shares: [] }), await w.app.ask("accounts.rename", { agent: "claude_code", accountId: named(w, "Usual").accountId, name })]) {
        assert.deepEqual([a.refused.cause, a.refused.field], ["invalid", "name"])
      }
      // The command at the computer asks here directly.
      const there = await w.accounts.agentAccounts.rename({ agent: "claude_code", accountId: named(w, "Usual").accountId, name })
      assert.equal("refused" in there && there.says, says)
    }
    assert.equal(claude(w).accounts.length, 1)
  } finally {
    await w.close()
  }
})

test("the whole computer's sign-in (signin.*) goes to the folder in use, and never beside a sign-in of the accounts", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await asked(w)
    const work = await add(w)
    await use(w, "Work")
    // Under way there: the other kind is refused, both ways.
    const { answer } = await w.app.askConfirmed("signin.start", { kind: "plan" })
    assert.ok(answer.ok, JSON.stringify(answer))
    await until(() => w.app.picture.signIn?.step.at === "page", 30_000, "the page")
    assert.equal((await w.app.ask("accounts.add", { agent: "claude_code", name: "Third", shares: [] })).refused.cause, "busy")
    const usualWas = treeOf(w.configDir)[".credentials.json"]
    const si = w.app.picture.signIn
    const r = await w.app.ask("signin.code", { attemptId: si.attemptId, code: `homecode0001#${new URL(si.step.address).searchParams.get("state")}` })
    assert.equal(r.ok.kind, "taken", JSON.stringify(r))
    await until(() => w.app.picture.signIn?.step.at === "done", 30_000, "done")
    assert.match(treeOf(work.folder)[".credentials.json"]!, /priya@orchard/)
    assert.equal(treeOf(w.configDir)[".credentials.json"], usualWas, "the usual one's is as it was")
    w.setStandin({ ...w.standinState(), login: "hangs" })
    assert.ok((await w.app.ask("accounts.add", { agent: "claude_code", name: "Third", shares: [] })).ok)
    const busy = await w.app.ask("signin.start", { kind: "plan" })
    assert.deepEqual([busy.refused.cause, busy.refused.says, busy.refused.retry], ["busy", "Somebody is adding an account on another device.", "later"])
    // And agent.sign_out signs out of the one in use.
    const out = await w.app.askConfirmed("agent.sign_out", { agent: "claude_code" })
    assert.ok(out.answer.ok, JSON.stringify(out.answer))
    assert.equal(treeOf(work.folder)[".credentials.json"], undefined)
    assert.equal(treeOf(w.configDir)[".credentials.json"], usualWas)
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("both agents: Codex's accounts beside Claude Code's, each with its own variable, name and sign-in; turned off, it isn't there; not installed or too old, it says so", LIMIT, async () => {
  const dir = tempDir("codex")
  const codex = new FileAgent("codex", path.join(dir, "codex"))
  codex.put(codex.usualFolder, "priya@orchard.example")
  const w = await manyWorld({ login: "hangs" }, { joined: { codexAccounts: codex } })
  const cx = (): Frame => w.app.picture.accounts.find((a: Frame) => a.agent === "codex")
  try {
    await asked(w)
    await until(() => cx()?.accounts[0]?.whose === "p…a@orchard.example", 30_000, "Codex's")
    const a = await w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: [] })
    const b = await w.app.ask("accounts.add", { agent: "codex", name: "Work", shares: [] })
    assert.ok(a.ok && b.ok, "a name and a sign-in for each agent")
    assert.deepEqual(Object.keys(w.accounts.agentAccounts.startWith("codex", b.ok.accountId)!.env), ["CODEX_HOME"])
    codex.why = { why: "too_old", says: "This Codex can't say whose account it uses. Update it first." }
    await w.accounts.agentAccounts.look("codex", true)
    assert.deepEqual([cx().canAdd.why, cx().accounts.length], ["too_old", 2])
    codex.why = { why: "not_installed", says: "Codex isn't installed here." }
    await w.accounts.agentAccounts.look("codex", true)
    assert.deepEqual([cx().canAdd.why, cx().accounts], ["not_installed", []])
    w.app.assertValid()
  } finally {
    await w.close()
  }
  const off = await manyWorld({}, { settings: { withCodex: false }, joined: { codexAccounts: codex } })
  try {
    await asked(off)
    assert.deepEqual(off.app.picture.accounts.map((a: Frame) => a.agent), ["claude_code"])
    assert.equal((await off.app.ask("accounts.add", { agent: "codex", name: "Work", shares: [] })).refused.cause, "feature_off")
  } finally {
    await off.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("after choosing another: Codex's own server still in the old folder isn't taken for the new one's; an allowance read meanwhile is thrown away and read again", LIMIT, async () => {
  const dir = tempDir("serve")
  const codex = new FileAgent("codex", path.join(dir, "codex"))
  codex.put(codex.usualFolder, "priya@orchard.example")
  let serves: string | undefined
  const w = await manyWorld({}, { codex: { ...standinCodex(), servesFolder: () => serves }, joined: { codexAccounts: codex } })
  const cx = (): Frame => w.app.picture.accounts.find((a: Frame) => a.agent === "codex")
  try {
    await w.accounts.standing.refreshAllowance("codex")
    assert.equal(w.app.agent("codex")!.allowance.state, "read")
    const b = await w.app.ask("accounts.add", { agent: "codex", name: "Work", shares: [] })
    const folder = w.accounts.agentAccounts.startWith("codex", b.ok.accountId)!.folder
    codex.put(folder, "pascha@choir.example")
    const u = await w.app.askConfirmed("accounts.use", { agent: "codex", accountId: b.ok.accountId, basedOn: cx().revision })
    assert.ok(u.answer.ok, JSON.stringify(u.answer))
    await until(() => w.problems.some((p) => (p as Frame).why === "another_account"), 30_000, "its word seen for the old one's")
    await w.accounts.standing.refreshAllowance("codex")
    assert.equal(w.app.agent("codex")!.allowance.state, "nothing_yet")
    serves = folder
    await w.accounts.standing.refreshAllowance("codex")
    assert.equal(w.app.agent("codex")!.allowance.state, "read")
    // Claude Code's hidden look-up, cut across by a choice.
    let looks = 0
    const usage = (used: number) => ({ kind: "read", value: { rows: [{ which: "session", usedPercent: used, resetsAt: w.time.now() + 3_600_000 }], perModel: "unavailable", partial: false } })
    ;(w.accounts.standing.o.lookups as unknown as { look: () => Promise<unknown> }).look = async () => {
      if (++looks > 1) return usage(3)
      await w.accounts.standing.accountChanged("claude_code", "switched")
      return usage(97)
    }
    const a = await w.accounts.standing.refreshAllowance("claude_code")
    assert.equal((a as { windows: { usedPercent: number }[] }).windows[0]!.usedPercent, 3)
  } finally {
    await w.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("a hidden look-up runs in the folder in use, reads its settings, and leaves nothing in any folder", LIMIT, async () => {
  const w = await manyWorld({ usage: USAGE })
  try {
    await asked(w)
    const work = await add(w)
    fs.writeFileSync(path.join(work.folder, "settings.json"), JSON.stringify({ permissions: { defaultMode: "plan" } }))
    await use(w, "Work")
    await until(() => w.app.agent("claude_code")?.usualCaution === "plan_first", 30_000, "its settings")
    assert.equal((await w.accounts.standing.refreshAllowance("claude_code"))?.state, "read")
    const looked = w.calls().filter((c) => c.args?.includes("--session-id")).at(-1)!
    assert.equal(looked.env.CLAUDE_CONFIG_DIR, work.folder)
    for (const d of [work.folder, w.configDir]) assert.deepEqual(Object.keys(treeOf(d)).filter((f) => f.startsWith("projects")), [])
  } finally {
    await w.close()
  }
})

test("T-3.4 / T-13.1 / TS-15: through adding, signing in, using, a restart and removing, the server's process opens no sign-in file (strace), and the marked words are in no frame, log or file of its own", { skip: fs.existsSync("/usr/bin/strace") ? false : "no strace here" }, () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const dir = tempDir("trace")
  const out = path.join(dir, "trace.txt")
  try {
    const said = execFileSync("/usr/bin/strace", ["-f", "-s", "400", "-e", "trace=open,openat,openat2,clone,clone3,fork,vfork,execve,rename,renameat,renameat2,link,linkat", "-o", out, process.execPath, path.join(here, "kit", "one-life.ts")], { encoding: "utf8", timeout: 200_000, stdio: ["ignore", "pipe", "pipe"] })
    assert.match(said, /lived/)
    // Threads belong to the process that made them; a program it started is another.
    const owner = new Map<string, string>()
    const waiting = new Map<string, string>()
    let server = ""
    const opened: { by: string; line: string }[] = []
    for (const line of fs.readFileSync(out, "utf8").split("\n")) {
      const m = /^(\d+)\s+(.*)$/.exec(line)
      if (!m) continue
      const [, pid, rest] = m as unknown as [string, string, string]
      if (!server) owner.set((server = pid), pid)
      if (/^(clone3?|v?fork)\(/.test(rest) && /unfinished/.test(rest)) waiting.set(pid, rest)
      const made = /(?:^(?:clone3?|v?fork)\(|<\.\.\. (?:clone3?|v?fork) resumed>).*= (\d+)/.exec(rest)
      if (made) owner.set(made[1]!, /CLONE_THREAD/.test((waiting.get(pid) ?? "") + rest) ? (owner.get(pid) ?? pid) : made[1]!)
      if (/\.credentials|auth\.json/.test(rest)) opened.push({ by: pid, line: rest })
    }
    const who = (pid: string): string => owner.get(pid) ?? pid
    assert.ok(opened.some((o) => who(o.by) !== server), "the agent itself opens them: the watch sees such a thing")
    assert.deepEqual(opened.filter((o) => who(o.by) === server).map((o) => o.line), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
