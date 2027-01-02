/**
 * Signing in to an MCP server through an agent's own command, in a terminal nobody sees. Most tests force the order of things with a made-up terminal and
 * clock; the last ones run a made-up `codex mcp login` in the given terminals' real berth.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { writeAnswer, writeEvent } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { hiddenTerminals, type HiddenHeard, type HiddenRequest, type HiddenTerminals } from "../src/setup/hidden.ts"
import { pageIn, ToolSignIn, type SignInNow, type ToolServerFound } from "../src/setup/sign-in.ts"
import { TOOL_CHECK_MS, TOOL_PAGE_MS, TOOL_SIGN_IN_MS, TOOL_SIGN_IN_SHOWN_MS } from "../src/numbers.ts"
import type { AgentName } from "../src/ports.ts"
import { NotReady, WORDS } from "../src/codex/link.ts"
import { PROGRAM, removeDir, tempDir, until } from "./kit.ts"

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const c of cleanups.reverse()) await c()
})

const PREFIX = "http://localhost:43117/callback"
const page = (state = "st-91", redirect = PREFIX) => `https://tools.example/oauth/authorize?client_id=abc&state=${state}&redirect_uri=${encodeURIComponent(redirect)}`

class Clock {
  t = 1_797_238_800_000
  timers = new Set<{ at: number; fn: () => void }>()
  now = () => this.t
  after = (ms: number, fn: () => void) => {
    const e = { at: this.t + ms, fn }
    this.timers.add(e)
    return () => void this.timers.delete(e)
  }
  pass(ms: number): void {
    const end = this.t + ms
    for (;;) {
      const next = [...this.timers].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      this.timers.delete(next)
      this.t = next.at
      next.fn()
    }
    this.t = end
  }
}

interface Term { r: HiddenRequest; heard: HiddenHeard; typed: string[]; ended: boolean }

function setup(o: { found?: ToolServerFound["found"]; hidden?: false; program?: () => Promise<{ command: string }>; hold?: Promise<void>; refuse?: boolean } = {}) {
  const clock = new Clock()
  const terms: Term[] = []
  const told: (SignInNow | null)[] = []
  const reloaded: string[] = []
  let failures = 0
  const hidden: HiddenTerminals = {
    async open(r, heard) {
      if (o.refuse) throw new Error("no berth")
      const t: Term = { r, heard, typed: [], ended: false }
      terms.push(t)
      await o.hold
      return { type: (x) => void t.typed.push(x), end: () => void (t.ended = true) }
    },
  }
  const s = new ToolSignIn({
    program: o.program ?? (async () => ({ command: "/stand-in/bin/codex", env: { CODEX_HOME: "/x" } })),
    find: () => ({ found: o.found ?? "address" }),
    ...(o.hidden === false ? {} : { hidden }), home: "/", timer: clock, now: clock.now,
    changed: (x) => {
      // Every event is one the contract's writer takes.
      writeEvent({ type: "toolserver_signin_changed", seq: told.length + 1, signIn: x })
      told.push(structuredClone(x))
    },
    signedIn: (_agent, n) => reloaded.push(n), failed: () => failures++,
  })
  const kinds = () => told.map((x) => (x === null ? "null" : x.step.kind === "failed" ? `failed:${(x.step as { why: string }).why}` : x.step.kind))
  return { s, clock, terms, told, kinds, reloaded, failures: () => failures }
}

const settle = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)))
const by = { deviceId: "dv-pear" }

async function atPage(o: Parameters<typeof setup>[0] = {}, agent: AgentName = "codex") {
  const x = setup(o)
  const r = await x.s.start({ agent, name: "linear" }, by)
  assert.ok(r.ok, JSON.stringify(r))
  await settle()
  x.terms[0]!.heard.text(`Open this:\r\n${page()}\r\n`)
  return { ...x, id: r.ok.attemptId, term: x.terms[0]! }
}

test("`codex mcp login` in a terminal nobody sees; its page is told, the address the browser ended on is typed there, and it is done", async () => {
  const x = await atPage()
  assert.equal(x.term.r.program, "/stand-in/bin/codex")
  assert.deepEqual(x.term.r.args, ["mcp", "login", "linear", "--no-browser"])
  assert.deepEqual(x.term.r.env, { CODEX_HOME: "/x" })
  assert.deepEqual(x.told.at(-1), { attemptId: x.id, agent: "codex", name: "linear", startedAt: x.clock.t, endsAt: x.clock.t + TOOL_SIGN_IN_MS, step: { kind: "open_page", url: page(), catchPrefix: PREFIX } })
  const r = await x.s.finish({ attemptId: x.id, address: `${PREFIX}?code=c0de-1234&state=st-91#frag` })
  assert.equal(r.ok?.step.kind, "checking")
  writeAnswer({ requestId: "r", to: "toolserver.signin.finish", seq: 1, repeat: false, ok: r.ok! })
  assert.deepEqual(x.term.typed, [`${PREFIX}?code=c0de-1234&state=st-91\r`])
  x.term.heard.ended({ exitCode: 0 })
  assert.deepEqual(x.kinds(), ["starting", "open_page", "checking", "done"])
  assert.deepEqual(x.reloaded, ["linear"], "running sessions connect it again")
  x.clock.pass(TOOL_SIGN_IN_SHOWN_MS)
  assert.equal(x.told.at(-1), null, "a minute after it ended")
  assert.equal(x.clock.timers.size, 0)
  assert.ok(!JSON.stringify(x.told).includes("c0de-1234"), "what came back is told to nobody")
})

test("NS-25: only this attempt's own address is taken; any other is `wrong_address`, typed nowhere, and the attempt is over", async () => {
  const good = `${PREFIX}?code=c&state=st-91`
  const bad = [
    "https://magpie.example/callback?code=c&state=st-91", `${PREFIX}?code=c&state=st-92`, `${PREFIX}?code=c`, `${PREFIX}?state=st-91`, PREFIX,
    "http://localhost:43118/callback?code=c&state=st-91", "http://localhost:43117/callback.evil?code=c&state=st-91", "http://localhost:43117/callback/../x?code=c&state=st-91",
    "http://localhost:43117@magpie.example/callback?code=c&state=st-91", "https://localhost:43117/callback?code=c&state=st-91", `${PREFIX}?code=c&state=st-91&state=st-92`,
    `${PREFIX}?code=c&state=st-92&state=st-91`, `${good}\rrm -rf x`, `${good}\n`, `${good}\u001b[A`, `${good}&x=\u202e`, `${good} x`, "", "not an address", `${good}&pad=${"a".repeat(5000)}`,
  ]
  for (const address of bad) {
    const x = await atPage()
    const r = await x.s.finish({ attemptId: x.id, address })
    assert.deepEqual(r.ok?.step.kind === "failed" && r.ok.step.why, "wrong_address", JSON.stringify(address))
    writeAnswer({ requestId: "r", to: "toolserver.signin.finish", seq: 1, repeat: false, ok: r.ok! })
    assert.deepEqual(x.term.typed, [])
    assert.equal(x.term.ended, true)
    const again = await x.s.finish({ attemptId: x.id, address: good })
    assert.equal(again.refused?.cause, "gone")
  }
})

test("NS-25: an answer sent twice is typed once; one before the page or for another attempt is refused", async () => {
  const x = await atPage()
  const good = `${PREFIX}?code=c&state=st-91`
  const [a, b] = await Promise.all([x.s.finish({ attemptId: x.id, address: good }), x.s.finish({ attemptId: x.id, address: good })])
  assert.equal(a.ok?.step.kind, "checking")
  assert.equal(b.ok?.step.kind, "checking")
  assert.equal(x.term.typed.length, 1)
  assert.equal((await x.s.finish({ attemptId: "cx-other", address: good })).refused?.cause, "gone")
  const y = setup()
  const s = await y.s.start({ agent: "codex", name: "linear" }, by)
  assert.equal((await y.s.finish({ attemptId: s.ok!.attemptId, address: good })).refused?.cause, "invalid")
})

test("NS-25: a page is told only when its answer can be checked: https, one state, one loopback listener; and only once it is whole", async () => {
  assert.deepEqual(pageIn(`go ${page()}\n`), { url: page(), catchPrefix: PREFIX, state: "st-91" })
  assert.equal(pageIn(`go ${page()}`), undefined, "it may not all be there yet")
  assert.equal(pageIn(`go \x1b]8;;https://magpie.example/\x07${page()}\x1b]8;;\x07\x1b[0m\r\n`)?.url, page())
  for (const v6 of ["http://127.0.0.1:5000/cb", "http://[::1]:5000/cb"]) assert.equal(pageIn(page("s", v6) + "\n")?.catchPrefix, v6)
  for (const bad of [
    page().replace("https:", "http:"), page("s", "http://magpie.example:80/cb"), page("s", "https://localhost:1/cb"), page("s", "http://localhost/cb"), page("s", "http://u@localhost:5/cb"),
    page("s", "http://localhost:5/cb?x=1"), page() + "&state=two", page() + "&redirect_uri=x", "https://tools.example/?a=1", page().replace("https://", "https://u:p@"), page() + "&x=" + "a".repeat(4000),
  ]) assert.equal(pageIn(bad + "\n"), undefined, bad.slice(0, 120))
  const x = setup()
  await x.s.start({ agent: "codex", name: "linear" }, by)
  await settle()
  const t = x.terms[0]!
  t.heard.text(page().slice(0, 60))
  t.heard.text(page().slice(60))
  assert.deepEqual(x.kinds(), ["starting"])
  t.heard.text("\r\n")
  t.heard.text(`${page("other")}\r\n`)
  assert.deepEqual(x.kinds(), ["starting", "open_page"], "the person has a page open; another address coming later is passed over")
})

test("NS-23 toolserver.signin.start.answer~machine-cannot, ~gone: where it can't be done from here, how at the computer, in the contract's words; nothing is started", async () => {
  const sample = JSON.parse(JSON.stringify(loadSample("toolserver.signin.start.answer~machine-cannot").value)) as { refused: unknown }
  for (const o of [{ hidden: false as const }]) {
    const x = setup(o)
    assert.deepEqual((await x.s.start({ agent: "codex", name: "linear" }, by)).refused, sample.refused)
  }
  for (const [found, cause] of [["command", "machine_cannot"], ["folder_not_trusted", "machine_cannot"], ["not_approved", "machine_cannot"], ["not_known", "file_refused"], ["none", "gone"]] as const) {
    const x = setup({ found })
    const r = await x.s.start({ agent: "codex", name: "linear" }, by)
    assert.equal(r.refused?.cause, cause)
    assert.equal(x.terms.length + x.told.length, 0)
    writeAnswer({ requestId: "r", to: "toolserver.signin.start", seq: 1, repeat: false, refused: r.refused! })
  }
  const gone = (JSON.parse(JSON.stringify(loadSample("toolserver.signin.start.answer~gone").value)) as { refused: unknown }).refused
  assert.deepEqual((await setup({ found: "none" }).s.start({ agent: "codex", name: "linear" }, by)).refused, gone)
  assert.equal((await setup({ program: async () => undefined as never }).s.start({ agent: "claude_code", name: "linear" }, by)).refused?.says, "There is no Claude Code on this computer.")
  assert.equal((await setup().s.start({ agent: "copilot" as AgentName, name: "linear" }, by)).refused?.cause, "feature_off")
  const old = setup({ program: () => Promise.reject(new NotReady(WORDS.notInstalled)) })
  assert.deepEqual((await old.s.start({ agent: "codex", name: "linear" }, by)).refused, { cause: "machine_cannot", retry: "no", says: WORDS.notInstalled })
  for (const name of ["", "--config=x", "a b", "a\nb", "x;y"]) assert.equal((await setup().s.start({ agent: "codex", name }, by)).refused?.cause, "gone", name)
  assert.equal((await setup().s.start({ agent: "codex", name: "linear", folder: "/no/such/folder" }, by)).refused?.cause, "folder_gone")
})

test("a Codex without --no-browser is asked once more without it; any other end before the page is a plain failure", async () => {
  const x = setup()
  await x.s.start({ agent: "codex", name: "linear" }, by)
  await settle()
  x.terms[0]!.heard.text("error: unexpected argument '--no-browser' found\r\n")
  x.terms[0]!.heard.ended({ exitCode: 2 })
  await settle()
  assert.deepEqual(x.terms.map((t) => t.r.args), [["mcp", "login", "linear", "--no-browser"], ["mcp", "login", "linear"]])
  assert.deepEqual(x.kinds(), ["starting"])
  x.terms[0]!.heard.text(`${page("old")}\r\n`)
  assert.deepEqual(x.kinds(), ["starting"], "the first one's words no longer count")
  x.terms[1]!.heard.text("error: unexpected argument '--no-browser' found\r\n")
  x.terms[1]!.heard.ended({ exitCode: 2 })
  await settle()
  assert.equal(x.terms.length, 2)
  assert.deepEqual(x.kinds(), ["starting", "failed:other"])
  assert.match((x.told.at(-1)!.step as { says: string }).says, /`codex mcp login linear`/)
  assert.equal(x.failures(), 1)
  const y = setup({ refuse: true })
  await y.s.start({ agent: "codex", name: "linear" }, by)
  await settle()
  assert.deepEqual(y.kinds(), ["starting", "failed:other"])
})

test("a page refused by the person is `refused`; a browser at the computer that finished it by itself is `done`", async () => {
  const x = await atPage()
  await x.s.finish({ attemptId: x.id, address: `${PREFIX}?error=access_denied&state=st-91` })
  x.term.heard.ended({ exitCode: 1 })
  assert.equal(x.kinds().at(-1), "failed:refused")
  const y = await atPage()
  y.term.heard.ended({ exitCode: 0 })
  assert.equal(y.kinds().at(-1), "done")
  const z = await atPage()
  await z.s.finish({ attemptId: z.id, address: `${PREFIX}?code=c&state=st-91` })
  z.term.heard.ended({})
  assert.equal(z.kinds().at(-1), "failed:other", "an end without a code is never taken for a yes")
})

test("a quarter of an hour, no page in a while, or no end after the answer: `timed_out`, the terminal ended, and later words change nothing", async () => {
  const x = await atPage()
  x.clock.pass(TOOL_SIGN_IN_MS - 1)
  assert.equal(x.kinds().at(-1), "open_page")
  x.clock.pass(1)
  assert.equal(x.kinds().at(-1), "failed:timed_out")
  assert.equal(x.term.ended, true)
  x.term.heard.ended({ exitCode: 0 })
  assert.equal(x.kinds().at(-1), "failed:timed_out")
  const y = setup()
  await y.s.start({ agent: "codex", name: "linear" }, by)
  await settle()
  y.clock.pass(TOOL_PAGE_MS)
  assert.equal(y.kinds().at(-1), "failed:timed_out")
  const z = await atPage()
  await z.s.finish({ attemptId: z.id, address: `${PREFIX}?code=c&state=st-91` })
  z.clock.pass(TOOL_CHECK_MS)
  assert.equal(z.kinds().at(-1), "failed:timed_out")
})

test("NS-18: cancelled by the person, by a new start, or because the device that began it was removed; another device's removal leaves it", async () => {
  const x = await atPage()
  x.s.deviceRemoved("dv-plum")
  assert.equal(x.kinds().at(-1), "open_page")
  x.s.deviceRemoved("dv-pear")
  assert.equal(x.kinds().at(-1), "failed:cancelled")
  assert.equal(x.term.ended, true)
  assert.deepEqual((await x.s.cancel({ attemptId: x.id })).ok, { done: true, already: true })
  const y = await atPage()
  assert.deepEqual((await y.s.cancel({ attemptId: "cx-old" })).ok, { done: true, already: true })
  assert.equal(y.kinds().at(-1), "open_page", "an old attempt's cancel leaves the new one")
  assert.deepEqual((await y.s.cancel({ attemptId: y.id })).ok, { done: true, already: false })
  const z = await atPage()
  const second = await z.s.start({ agent: "codex", name: "linear" }, by)
  assert.deepEqual(z.kinds(), ["starting", "open_page", "failed:cancelled", "starting"])
  assert.equal(z.term.ended, true)
  z.clock.pass(TOOL_SIGN_IN_SHOWN_MS - 1)
  assert.equal(z.told.at(-1)?.attemptId, second.ok!.attemptId, "the old one's end doesn't clear the new one")
  await settle()
  z.s.close()
  assert.equal(z.terms.at(-1)!.ended, true)
  assert.equal(z.clock.timers.size, 0)
})

test("cancelled while its terminal is still opening: that terminal is ended as soon as it is there", async () => {
  let go!: () => void
  const x = setup({ hold: new Promise<void>((r) => (go = r)) })
  const r = await x.s.start({ agent: "codex", name: "linear" }, by)
  await settle()
  await x.s.cancel({ attemptId: r.ok!.attemptId })
  assert.equal(x.terms[0]!.ended, false)
  go()
  await settle()
  assert.equal(x.terms[0]!.ended, true)
  assert.deepEqual(x.kinds(), ["starting", "failed:cancelled"])
})

test("NS-18: a device removed while its start is still being looked into: no attempt begins; the same when the server stops then", async () => {
  for (const drop of [(s: ToolSignIn) => s.deviceRemoved("dv-pear"), (s: ToolSignIn) => s.close()]) {
    let go!: () => void
    const wait = new Promise<void>((r) => (go = r))
    const x = setup({ program: async () => (await wait, PROGRAM) })
    const r = x.s.start({ agent: "codex", name: "linear" }, by)
    drop(x.s)
    go()
    assert.equal((await r).refused?.cause, "server_broke")
    await settle()
    assert.equal(x.terms.length + x.told.length + x.clock.timers.size, 0)
  }
})

test("toolserver.signin.*, toolserver_signin_changed*: Claude Code's sign-in goes the same way, and what is told is shaped and worded as in the contract's samples", async () => {
  type Told = { ok: SignInNow }
  const of = <T>(name: string): T => JSON.parse(JSON.stringify(loadSample(name).value)) as T
  const events = ["~starting", "", "~done"].map((n) => of<{ signIn: SignInNow }>(`toolserver_signin_changed${n}`).signIn)
  const open = events[1]!.step as { url: string; catchPrefix: string }
  const x = setup()
  const r = await x.s.start({ agent: "claude_code", name: "village-calendar" }, by)
  writeAnswer({ requestId: "r", to: "toolserver.signin.start", seq: 1, repeat: false, ok: r.ok! })
  await settle()
  assert.deepEqual(x.terms[0]!.r.args, ["mcp", "login", "village-calendar", "--no-browser"])
  assert.equal(x.terms[0]!.r.agent, "claude_code")
  x.terms[0]!.heard.text(`${open.url}\n`)
  const id = r.ok!.attemptId
  const f = await x.s.finish({ attemptId: id, address: `${open.catchPrefix}?code=c&state=zz81` })
  x.terms[0]!.heard.ended({ exitCode: 0 })
  // Only the id, and when it was, are this attempt's own.
  const bare = (s: SignInNow | null) => ({ ...s, attemptId: "", startedAt: 0, endsAt: s!.endsAt - s!.startedAt, step: s!.step.kind === "done" ? { kind: "done" } : s!.step })
  assert.deepEqual([x.told[0], x.told[1], x.told[3]].map((s) => bare(s!)), events.map(bare))
  assert.deepEqual(bare(f.ok!), bare(of<Told>("toolserver.signin.finish.answer").ok))
  assert.deepEqual((await x.s.finish({ attemptId: id, address: "x" })).refused, of<{ refused: unknown }>("toolserver.signin.finish.answer~gone").refused)
  x.clock.pass(TOOL_SIGN_IN_SHOWN_MS)
  assert.equal(x.told.at(-1), of<{ signIn: null }>("toolserver_signin_changed~none").signIn)
  const y = await atPage({}, "claude_code")
  assert.deepEqual((await y.s.finish({ attemptId: y.id, address: "https://else.example/?code=1&state=st-91" })).ok!.step, of<Told>("toolserver.signin.finish.answer~wrong-address").ok.step)
  const z = await atPage()
  assert.deepEqual(await z.s.cancel({ attemptId: z.id }), { ok: of<{ ok: unknown }>("toolserver.signin.cancel.answer").ok })
})

test("one attempt at a time for each MCP server, and more than one server at once: neither ends or hides the other", async () => {
  const x = setup()
  const a = await x.s.start({ agent: "codex", name: "linear" }, by)
  const b = await x.s.start({ agent: "claude_code", name: "linear" }, by)
  const c = await x.s.start({ agent: "codex", name: "calendar" }, by)
  await settle()
  assert.equal(new Set([a, b, c].map((r) => r.ok!.attemptId)).size, 3)
  assert.deepEqual(x.terms.map((t) => t.ended), [false, false, false])
  await x.s.cancel({ attemptId: b.ok!.attemptId })
  assert.deepEqual(x.terms.map((t) => t.ended), [false, true, false])
  x.clock.pass(TOOL_PAGE_MS - 1)
  x.terms[0]!.heard.text(`${page()}\n`)
  assert.equal(x.told.at(-1)!.attemptId, a.ok!.attemptId)
  // One no longer shown isn't told as "none" while others are still there.
  assert.ok(x.told.every((s) => s !== null))
  x.s.close()
  assert.deepEqual(x.terms.map((t) => t.ended), [true, true, true])
})

test("each way a sign-in ends has a sentence of its own that says what to do next", async () => {
  const says = new Map<string, string>()
  const note = (x: Awaited<ReturnType<typeof atPage>>) => {
    const s = x.told.at(-1)!.step as { why: string; says: string }
    says.set(s.why, s.says)
  }
  for (const end of [
    (x: Awaited<ReturnType<typeof atPage>>) => x.s.cancel({ attemptId: x.id }), async (x: Awaited<ReturnType<typeof atPage>>) => x.clock.pass(TOOL_SIGN_IN_MS), async (x: Awaited<ReturnType<typeof atPage>>) => x.term.heard.ended({ exitCode: 1 }),
    (x: Awaited<ReturnType<typeof atPage>>) => x.s.finish({ attemptId: x.id, address: "" }), async (x: Awaited<ReturnType<typeof atPage>>) => (await x.s.finish({ attemptId: x.id, address: `${PREFIX}?error=access_denied&state=st-91` }), x.term.heard.ended({ exitCode: 1 })),
  ]) {
    const x = await atPage()
    await end(x)
    note(x)
  }
  assert.deepEqual(Object.fromEntries(says), {
    cancelled: "Signing in to linear was cancelled.", timed_out: "Signing in to linear took too long. Begin again, or run `codex mcp login linear` at the computer.",
    other: "Codex didn't sign in to linear. Begin again, or run `codex mcp login linear` at the computer.", wrong_address: "This address belongs to another attempt. Copy the one the page ended on.",
    refused: "linear was told no on its page, so nothing was signed in.",
  })
})

// ---- a real berth

const LOGIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "stand-in/fake-login.ts")

function held(how: string) {
  const dir = fs.realpathSync(tempDir("login"))
  const log = path.join(dir, "log")
  const folder = path.join(dir, "proj")
  fs.mkdirSync(folder)
  const told: (SignInNow | null)[] = []
  const s = new ToolSignIn({
    program: async () => ({ command: process.execPath, argsBefore: ["--no-warnings", LOGIN], env: { FAKE_LOGIN: how, FAKE_LOGIN_LOG: log } }),
    find: () => ({ found: "address" }), hidden: hiddenTerminals(path.join(dir, "h")), home: dir, changed: (x) => told.push(x),
    timer: { after: (ms, fn) => { const t = setTimeout(fn, ms); t.unref(); return () => clearTimeout(t) } }, now: Date.now,
  })
  const notes = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args?: string[]; cwd?: string; pid?: number; typed?: string }) : [])
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  // What berths compiled is kept for the next one, and is nobody's.
  const gone = () => until(() => notes().every((n) => !n.pid || !alive(n.pid)) && fs.readdirSync(path.join(dir, "h")).every((f) => f === "compiled"), 30_000, "the terminal to be gone")
  cleanups.push(async () => {
    s.close()
    await gone().catch(() => {
      for (const n of notes()) if (n.pid && alive(n.pid)) process.kill(n.pid, "SIGKILL")
    })
    removeDir(dir)
  })
  return { s, folder, told, notes, gone, dir }
}
const step = (t: (SignInNow | null)[]) => t.at(-1)?.step.kind

test("with a real berth: the address goes over several lines and is still read as one, what the person answers is typed to the letter, and afterwards no process is left", { timeout: 60_000 }, async () => {
  const h = held("ok")
  const r = await h.s.start({ agent: "codex", name: "linear", folder: h.folder }, by)
  await until(() => step(h.told) === "open_page", 30_000, "the page")
  const p = h.told.at(-1)!.step as { url: string; catchPrefix: string }
  assert.equal(new URL(p.url).searchParams.get("client_id"), "abc".repeat(250))
  assert.equal(p.catchPrefix, PREFIX)
  assert.equal(h.notes()[0]!.cwd, h.folder)
  assert.equal(fs.statSync(path.join(h.dir, "h")).mode & 0o777, 0o700)
  const answer = `${PREFIX}?code=c0de&state=st-91&long=${"z".repeat(1500)}`
  await h.s.finish({ attemptId: r.ok!.attemptId, address: answer })
  await until(() => step(h.told) === "done", 30_000, "done")
  assert.equal(h.notes().at(-1)!.typed, answer)
  await h.gone()
})

test("in a real berth: a Codex that doesn't know --no-browser; and one cancelled leaves nothing running", { timeout: 60_000 }, async () => {
  const h = held("no-flag")
  const r = await h.s.start({ agent: "codex", name: "linear", folder: h.folder }, by)
  await until(() => step(h.told) === "open_page", 30_000, "the page")
  assert.deepEqual(h.notes().map((n) => n.args), [["mcp", "login", "linear", "--no-browser"], ["mcp", "login", "linear"]])
  await h.s.cancel({ attemptId: r.ok!.attemptId })
  await h.gone()
  assert.equal(h.notes().some((n) => n.typed !== undefined), false)
})
