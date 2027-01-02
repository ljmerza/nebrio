/**
 * May the agent work, and if not, why? Installed, signed in, in trouble, and what is left of the allowance as the
 * agent's own screens show it. The live core is the real one from end to end; Claude Code and Codex are played.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { baseSummary, LIMIT, makeWorld, until, type World, sample } from "./kit/world.ts"
import { standinCodex } from "./kit/codex.ts"

const SECRET_WORDS = /(rowan|hazel)@|Choir of Quaver|org-4c9e/

function allText(w: World): string {
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && !e.name.endsWith(".sock")) files.push(p)
    }
  }
  walk(path.join(w.dir, "state"))
  return JSON.stringify(w.app.frames) + JSON.stringify(w.problems) + files.map((f) => fs.readFileSync(f, "utf8")).join("\n")
}

function checkFrames(w: World): void {
  w.app.assertValid()
}

test("AS-7: signed in on a plan; the e-mail and the organisation never leave the server and are kept nowhere", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" } } })
  try {
    const a = await w.app.ask("account.check", { agent: "claude_code" })
    assert.equal(a.ok.agent, "claude_code")
    assert.equal(a.ok.version, "2.1.345")
    assert.deepEqual(a.ok.readiness, { ready: true })
    assert.deepEqual(a.ok.account, { state: "fine", via: "plan", plan: "Max" })
    assert.equal(a.ok.usualCaution, "ask")
    await until(() => w.app.agent("claude_code")?.account?.state === "fine", 3000, "agent_changed")
    assert.doesNotMatch(allText(w), SECRET_WORDS)
    checkFrames(w)
  } finally {
    await w.close()
  }
})

test("account.check asks an agent again only when its last look is a minute old; before that, the last look is the answer", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const looks = (): number => w.calls().filter((c) => c.args?.[0] === "auth").length
    // Two each time: the card's own look, and whose account it is for the list of accounts. The second runs beside the answer. The one of the start
    // has to be over, not only begun: whoever asks meanwhile is given that one.
    await until(() => looks() >= 2, 30_000, "both looks of the start")
    await w.accounts.agentAccounts.look("claude_code")
    await w.app.ask("account.check", { agent: "claude_code" })
    await w.app.ask("account.check", { agent: "claude_code" })
    assert.equal(looks(), 2, "checked at start moments ago: no new look")
    await w.time.advance(60_001)
    await w.app.ask("account.check", { agent: "claude_code" })
    await until(() => looks() >= 4, 30_000, "both looks a minute later")
    await w.app.ask("account.check", { agent: "claude_code" })
    assert.equal(looks(), 4, "and no more than these")
  } finally {
    await w.close()
  }
})

test("the sign-in's reported end and the earliest it may stop (three days before)", LIMIT, async () => {
  const end = Date.UTC(2027, 5, 21, 9, 0)
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "pro", expiresAt: new Date(end).toISOString() } } })
  try {
    const a = await w.app.ask("account.check", { agent: "claude_code" })
    assert.deepEqual(a.ok.signInEnds, { reported: end, earliest: end - 3 * 86_400_000 })
  } finally {
    await w.close()
  }
})

test("AS-32 / AS-33: signed out: readiness says so with the command, the allowance isn't measurable, never fine", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: false } } })
  try {
    const a = await w.app.ask("account.check", { agent: "claude_code" })
    assert.equal(a.ok.readiness.ready, false)
    assert.equal(a.ok.readiness.why, "signed_out")
    assert.equal(a.ok.readiness.command, "claude auth login")
    assert.equal(a.ok.account.state, "stopped")
    assert.equal(a.ok.account.trouble.kind, "sign_in")
    assert.deepEqual(a.ok.allowance, { state: "not_measurable", why: "signed_out" })
    const r = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.deepEqual(r.ok, { state: "not_measurable", why: "signed_out" })
    // Nothing was started to find that out.
    assert.equal(w.calls().filter((c) => c.args?.includes("--session-id")).length, 0)
  } finally {
    await w.close()
  }
})

test("only Codex installed: Claude Code reads not installed, Codex shows its allowance", LIMIT, async () => {
  const codex = standinCodex()
  const w = await makeWorld({ claude: false, codex })
  try {
    const c = await w.app.ask("account.check", { agent: "claude_code" })
    assert.equal(c.ok.readiness.why, "not_installed")
    assert.equal(c.ok.account.state, "unknown")
    assert.equal(c.ok.allowance.state, "nothing_yet")
    const x = await w.app.ask("account.check", { agent: "codex" })
    assert.deepEqual(x.ok.readiness, { ready: true })
    assert.deepEqual(x.ok.account, { state: "fine", via: "plan", plan: "Pro" })
    assert.equal(x.ok.allowance.state, "read")
    assert.deepEqual(x.ok.allowance.windows.map((w: { which: string; lengthMinutes: number }) => [w.which, w.lengthMinutes]), [["short", 300], ["week", 10080]])
    assert.doesNotMatch(allText(w), SECRET_WORDS)
  } finally {
    await w.close()
  }
})

test("Codex installed but signed out, Claude Code fine: Codex greyed with the command to copy", LIMIT, async () => {
  const codex = standinCodex({ account: { account: null, requiresOpenaiAuth: true } })
  const w = await makeWorld({ codex })
  try {
    const x = await w.app.ask("account.check", { agent: "codex" })
    assert.equal(x.ok.readiness.ready, false)
    assert.equal(x.ok.readiness.why, "signed_out")
    assert.equal(x.ok.readiness.command, "codex login")
    assert.deepEqual(x.ok.allowance, { state: "not_measurable", why: "signed_out" })
    const c = await w.app.ask("account.check", { agent: "claude_code" })
    assert.deepEqual(c.ok.readiness, { ready: true })
    assert.equal(c.ok.account.state, "fine")
  } finally {
    await w.close()
  }
})

test("AS-30: Codex's week used up: agent_changed for Codex only; Claude Code untouched", LIMIT, async () => {
  const codex = standinCodex()
  const w = await makeWorld({ codex })
  try {
    await w.app.ask("account.check", { agent: "claude_code" })
    const claudeBefore = w.app.events("agent_changed").filter((f) => f.agent.agent === "claude_code").length
    codex.state.limits = { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 2 * 86400 }, rateLimitReachedType: "rate_limit_reached" } }
    const r = await w.app.ask("allowance.refresh", { agent: "codex" })
    assert.equal(r.ok.windows[1].atLimit, true)
    await until(() => w.app.agent("codex")?.account?.state === "stopped", 3000, "codex stopped")
    const t = w.app.agent("codex")!.account.trouble
    assert.equal(t.kind, "wait")
    assert.equal(t.window, "week")
    assert.equal(w.app.events("agent_changed").filter((f) => f.agent.agent === "claude_code").length, claudeBefore)
    assert.equal(w.app.agent("claude_code")!.account.state, "fine")
  } finally {
    await w.close()
  }
})

test("Codex turned off on the server: its requests are refused feature_off", LIMIT, async () => {
  const w = await makeWorld({ codex: standinCodex(), settings: { withCodex: false } })
  try {
    assert.equal((await w.app.ask("account.check", { agent: "codex" })).refused.cause, "feature_off")
    assert.equal((await w.app.ask("allowance.refresh", { agent: "codex" })).refused.cause, "feature_off")
    assert.equal((await w.app.ask("models.list", { agent: "codex" })).refused.cause, "feature_off")
  } finally {
    await w.close()
  }
})

const USAGE = {
  session: { pct: 27, resets: "11:15pm (UTC)" },
  week: { pct: 43, resets: "Dec 18, 10am (UTC)" },
  models: [{ name: "Opus", pct: 100, resets: "Dec 18, 10am (UTC)" }, { name: "Sonnet", pct: 20, resets: "Dec 18, 10am (UTC)" }],
}

test("AS-20 / AS-26 / AS-34: the allowance is read from /usage in a hidden look-up that spends nothing, starts nothing unapproved and leaves nothing", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, trust: true, usage: USAGE } })
  try {
    const before = w.app.frames.length
    const r = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.equal(r.ok.state, "read")
    assert.equal(r.ok.trust, "fresh")
    const short = r.ok.windows.find((x: { which: string }) => x.which === "short")
    const week = r.ok.windows.find((x: { which: string }) => x.which === "week")
    assert.equal(short.usedPercent, 27)
    assert.equal(short.lengthMinutes, 300)
    assert.equal(week.usedPercent, 43)
    assert.equal(week.lengthMinutes, 10080)
    // The elapsed share can be worked out; no run-out guess is sent.
    assert.equal(typeof week.resetsAt, "number")
    assert.equal(JSON.stringify(r.ok).includes("runOut"), false)
    assert.equal(r.ok.perModel.state, "read")
    assert.deepEqual(r.ok.perModel.models.map((m: { model: { id: string }; atLimit: boolean }) => [m.model.id, m.atLimit]), [["opus", true], ["sonnet", false]])
    await until(() => w.app.frames.slice(before).some((f) => f.type === "agent_changed" && f.agent.allowance?.state === "read"), 3000, "agent_changed")
    assert.deepEqual(w.app.agent("claude_code")!.modelsOut.map((m: { model: { id: string } }) => m.model.id), ["opus"])
    // The look-up: no MCP server, no hook, no prompt; only /usage typed; its conversation removed.
    const starts = w.calls().filter((c) => c.args?.includes("--session-id"))
    assert.equal(starts.length, 1)
    assert.ok(starts[0].args.includes("--strict-mcp-config"))
    const own = JSON.parse(starts[0].args[starts[0].args.indexOf("--settings") + 1])
    assert.equal(own.disableAllHooks, true)
    assert.equal(own.env.ANTHROPIC_BASE_URL, "https://api.anthropic.com", "it goes with what every session goes with")
    assert.equal(w.calls().filter((c) => c.prompt).length, 0)
    assert.deepEqual(w.calls().filter((c) => c.command).map((c) => c.command), ["/usage"])
    const projects = path.join(w.configDir, "projects")
    const left = fs.existsSync(projects) ? fs.readdirSync(projects) : []
    assert.deepEqual(left, [], "the look-up left no conversation (AS-34)")
    // Its folder is ours and is hidden from the watcher.
    assert.ok(w.accounts.hiddenFolders.some((f) => starts[0].cwd === f))
    await until(() => w.terminals.list().every((h) => h.ended) || w.terminals.list().length === 0, 5000, "the look-up's terminal ended")
  } finally {
    await w.close()
  }
})

test("a page that comes in pieces is read whole: the models' own weeks are drawn a blink after the week of all", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, usage: { ...USAGE, modelsLaterMs: 60 } } })
  try {
    const r = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.deepEqual(r.ok.perModel.models.map((m: { model: { id: string } }) => m.model.id), ["opus", "sonnet"])
  } finally {
    await w.close()
  }
})

test("AS-34: a look-up removes only its own conversation, never another one in that folder", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, usage: USAGE } })
  try {
    const own = path.join(w.configDir, "projects", w.accounts.hiddenFolders[0]!.replace(/[^A-Za-z0-9]/g, "-"))
    fs.mkdirSync(own, { recursive: true })
    fs.writeFileSync(path.join(own, "someone-elses.jsonl"), "{}\n")
    await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.deepEqual(fs.readdirSync(own), ["someone-elses.jsonl"])
  } finally {
    await w.close()
  }
})

test("a plan with no short window: none is sent", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, usage: { week: USAGE.week, perModelUnavailable: true } } })
  try {
    const r = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.deepEqual(r.ok.windows.map((x: { which: string }) => x.which), ["week"])
    assert.deepEqual(r.ok.perModel, { state: "missing" })
  } finally {
    await w.close()
  }
})

test("allowance.refresh: several asking share one reading; a figure a little lower for the same window is a rounding and never lowers it, one far lower is a window emptied early", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, usage: { ...USAGE, loadingMs: 600 } } })
  try {
    const [a, b, c] = await Promise.all([w.app.ask("allowance.refresh", { agent: "claude_code" }), w.app.ask("allowance.refresh", { agent: "claude_code" }), w.app.ask("allowance.refresh", { agent: "claude_code" })])
    assert.deepEqual(a.ok, b.ok)
    assert.deepEqual(b.ok, c.ok)
    assert.equal(w.calls().filter((x) => x.args?.includes("--session-id")).length, 1)
    w.setStandin({ ...w.standinState(), usage: { ...USAGE, session: { pct: 18, resets: "11:15pm (UTC)" } } })
    const d = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.equal(d.ok.windows.find((x: { which: string }) => x.which === "short").usedPercent, 27)
    // Emptied before its end: it is the maker's to say, and the meter doesn't stick at what was used before.
    w.setStandin({ ...w.standinState(), usage: { ...USAGE, session: { pct: 2, resets: "11:15pm (UTC)" } } })
    const e = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.equal(e.ok.windows.find((x: { which: string }) => x.which === "short").usedPercent, 2)
  } finally {
    await w.close()
  }
})

test("AS-32: a reading that fails is said, and the card shows the last one marked as old", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, usage: USAGE }, waits: { lookUpRead: 1500 } })
  try {
    assert.equal((await w.app.ask("allowance.refresh", { agent: "claude_code" })).ok.trust, "fresh")
    w.setStandin({ ...w.standinState(), usage: { loadingMs: 60_000 } })
    const r = await w.app.ask("allowance.refresh", { agent: "claude_code" })
    assert.deepEqual(r.refused, sample("allowance.refresh.answer~no-answer").refused)
    const shown = w.app.agent("claude_code")!.allowance
    assert.equal(shown.state, "read")
    assert.equal(shown.trust, "old")
    assert.ok(w.problems.some((p) => (p as { kind: string }).kind === "lookup_failed"))
  } finally {
    await w.close()
  }
})

test("what others wrote into an agent's entry stays: its updates, its own report and the version just installed; jobs behind are told when their number changes", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" } } })
  try {
    await w.app.ask("account.check", { agent: "claude_code" })
    const now = w.core.picture.view().agents.find((a) => a.agent === "claude_code")!
    const update = { ...now.update, standing: "current" as const, newest: "2.1.350" }
    const health = { readAt: w.time.now(), canReport: true, problems: 2 }
    w.core.picture.setAgent({ ...now, version: "2.1.350", update, health })
    // The accounts' part has something of its own to say meanwhile.
    w.accounts.standing.publish("claude_code")
    const after = w.core.picture.view().agents.find((a) => a.agent === "claude_code")!
    assert.equal(after.version, "2.1.350")
    assert.deepEqual(after.update, update)
    assert.deepEqual(after.health, health)
    // What it reads itself later counts again.
    await w.time.advance(60_001)
    assert.equal((await w.app.ask("account.check", { agent: "claude_code" })).ok.version, "2.1.345")

    const job = baseSummary("s-job", { place: "background_job", agentBehind: true })
    w.sessions.add({ id: "s-job", at: null, summary: job })
    await until(() => w.app.agent("claude_code")?.jobsBehind === 1, 3000, "the job behind told")
    w.sessions.add({ id: "s-job", at: null, summary: { ...job, agentBehind: false } })
    await until(() => w.app.agent("claude_code")?.jobsBehind === 0, 3000, "none behind any more")
    checkFrames(w)
  } finally {
    await w.close()
  }
})
