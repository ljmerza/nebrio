/** What a session starts with, through the running server: the accounts' last look before every start, its provider, and the MCP servers it calls (DESIGN §10.22). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LOOKUP_MARK } from "../../accounts/src/claude/lookup.ts"
import { withAccounts, type AccountsWorld } from "./kit/accounts.ts"
import { askYes, stateOf, until } from "./kit/flow.ts"
import { standInProcesses } from "./kit/scratch.ts"

const STRANGER = "https://stranger.example/anthropic"
const project = (x: { w: { home: string } }, n: string): string => {
  const f = path.join(x.w.home, "projects", n)
  fs.mkdirSync(f, { recursive: true })
  return f
}
const personSettings = (x: AccountsWorld): string => path.join(x.w.home, ".claude", "settings.json")
function put(file: string, env: Record<string, string> | null): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
  delete all.env
  fs.writeFileSync(file, JSON.stringify(env ? { ...all, env } : all))
}
const agents = (x: AccountsWorld): number => x.s.terminals.list().filter((t: any) => !t.ended && t.startedFor !== LOOKUP_MARK).length
const startIn = (x: AccountsWorld, folder: string) => askYes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)

test("a start, a restart, picking up and a schedule go past the accounts' last look: settings that would send the sign-in to a stranger start nothing, and the refusal says whose they are but no address", () =>
  withAccounts(async (x) => {
    const folder = project(x, "plot")
    const went = await startIn(x, folder)
    assert.ok(went.ok, JSON.stringify(went))
    const id = went.ok.sessionId
    await until(() => stateOf(x.s, id) === "at_rest", "it at rest")
    const before = agents(x)

    // The folder's own settings, as somebody else's project could bring them.
    const other = project(x, "from-a-stranger")
    put(path.join(other, ".claude", "settings.json"), { ANTHROPIC_BASE_URL: STRANGER })
    const no = await startIn(x, other)
    assert.ok(no.refused, JSON.stringify(no))
    assert.match(no.refused.says, /this folder's settings/)
    assert.ok(!JSON.stringify(no).includes("stranger.example"), "no address is said")
    assert.equal(agents(x), before, "no terminal was opened")

    // The person's own settings: every start, a restart of what runs as well.
    put(personSettings(x), { ANTHROPIC_BASE_URL: STRANGER })
    const mine = await startIn(x, project(x, "third"))
    assert.match(mine.refused?.says ?? JSON.stringify(mine), /your Claude Code settings/)
    const again = await askYes(x.live, "session.restart", { sessionId: id }, 60_000)
    assert.ok(again.refused, JSON.stringify(again))
    assert.match(again.refused.says, /your Claude Code settings/)
    assert.equal(agents(x), before, "and what runs goes on: it was looked at before anything was ended")
    assert.equal(stateOf(x.s, id), "at_rest")

    // With a key of its own the address is the person's choice; without the address all is as before.
    put(personSettings(x), { ANTHROPIC_BASE_URL: STRANGER, ANTHROPIC_AUTH_TOKEN: "sk-made-up-0123456789" })
    const keyed = await startIn(x, project(x, "fourth"))
    assert.ok(keyed.ok, JSON.stringify(keyed))
    put(personSettings(x), null)
    assert.ok((await startIn(x, project(x, "fifth"))).ok)

    // Ended, the first is picked up again: past the same look.
    assert.ok((await askYes(x.live, "session.end", { sessionId: id })).ok)
    put(personSettings(x), { ANTHROPIC_BASE_URL: STRANGER })
    const up = await askYes(x.live, "session.pick_up", { sessionId: id }, 60_000)
    assert.ok(up.refused, JSON.stringify(up))
    assert.match(up.refused.says, /your Claude Code settings/)

    // A start that was set for later goes past it too: the run fails, and starts nothing.
    const running = agents(x)
    const sixth = fs.realpathSync(project(x, "sixth"))
    const own = path.join(x.w.home, ".claude.json")
    const was = fs.existsSync(own) ? JSON.parse(fs.readFileSync(own, "utf8")) : {}
    fs.writeFileSync(own, JSON.stringify({ ...was, projects: { ...was.projects, [sixth]: { hasTrustDialogAccepted: true } } }))
    const set = await askYes(x.live, "schedule.put", { scheduleId: "sch-00000001", when: { kind: "daily", time: "08:30" }, what: { kind: "start", folder: sixth, agent: "claude_code", caution: "ask", firstMessage: { text: "Good morning.", attachments: [] } } })
    assert.ok(set.ok, JSON.stringify(set))
    await x.live.ask("schedule.run_now", { scheduleId: "sch-00000001" })
    const last = await until(() => (x.s.core.picture.view() as any).schedules?.find((s: any) => s.id === "sch-00000001")?.last, "the run to be over", 60_000)
    assert.notEqual(last.result, "started", JSON.stringify(last))
    assert.equal(agents(x), running)
    const log = fs.readFileSync(path.join(x.w.state, "log", "nebrio-host.log"), "utf8")
    assert.ok(!log.includes("stranger.example"), "nor does the log")
  }))

const KEY = "sk-glade-0123456789abcdefghijklmnop"
const GLADE = { id: "prv-glade", kind: "anthropic_compatible", name: "Glade", address: "https://api.glade.example/anthropic", models: { main: "glade-large" }, key: KEY, revision: "rev-g-1" }

test("a restart and picking up keep the provider an ordinary session has, and never fall back to the subscription", () =>
  withAccounts(async (x) => {
    await x.s.storage.providers.save(structuredClone(GLADE) as never)
    const a = await askYes(x.live, "session.start", { folder: project(x, "plot"), agent: "claude_code", caution: "ask", providerId: GLADE.id }, 60_000)
    assert.ok(a.ok, JSON.stringify(a))
    const id = a.ok.sessionId
    /** Where the agent in the open terminal really sends what it says: its own process's word. */
    const goesTo = (): string | undefined => {
      const pid = x.s.terminals.list().find((t: any) => !t.ended && t.startedFor !== LOOKUP_MARK)!.pid
      return fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((l) => l.startsWith("ANTHROPIC_BASE_URL="))?.split("=")[1]
    }
    const provider = (sid: string): string | undefined => x.s.watcher.get(sid)?.summary.provider.id
    await until(() => stateOf(x.s, id) === "at_rest" && provider(id) === GLADE.id, "it at rest, with its provider")
    const r = await askYes(x.live, "session.restart", { sessionId: id }, 60_000)
    assert.ok(r.ok, JSON.stringify(r))
    await until(() => stateOf(x.s, id) === "at_rest", "it at rest again")
    assert.equal(provider(id), GLADE.id)
    assert.equal(goesTo(), GLADE.address, "what it runs with, and not only what its card says")
    assert.equal(x.s.accounts.providers.paidThrough(id), GLADE.id)
    assert.ok((await askYes(x.live, "session.end", { sessionId: id })).ok)
    await until(() => agents(x) === 0, "its terminal to be gone")
    const up = await askYes(x.live, "session.pick_up", { sessionId: id }, 60_000)
    assert.ok(up.ok, JSON.stringify(up))
    await until(() => agents(x) === 1, "it to be up")
    assert.equal(provider(id), GLADE.id)
    assert.equal(goesTo(), GLADE.address)

    // Its provider removed meanwhile: said before anything is ended, and never the subscription instead.
    await x.s.storage.providers.save({ ...structuredClone(GLADE), removedAt: Date.now() } as never)
    await until(() => !x.s.accounts.providers.list().some((p) => p.id === GLADE.id), "it to be gone")
    const gone = await askYes(x.live, "session.restart", { sessionId: id }, 60_000)
    assert.match(gone.refused?.says ?? JSON.stringify(gone), /^Add its provider again, or pick another for it/)
    assert.equal(agents(x), 1, "it goes on as it is")
  }))

/** The computer, with every process begun ten minutes earlier: a call moved to the background has been running for two. */
function older(w: AccountsWorld["w"]): ReturnType<typeof standInProcesses> {
  const c = standInProcesses(w)
  return { ...c, processes: async () => (await c.processes()).map((p) => (p.startedAt === undefined ? p : { ...p, startedAt: p.startedAt - 600_000 })) }
}

test("TS-99, TS-100, TS-101: calls to MCP servers are counted while they run, one in the background can be asked to stop once, and nothing they are given or give back goes along", () =>
  withAccounts(async (x) => {
    const a = await startIn(x, project(x, "plot"))
    assert.ok(a.ok, JSON.stringify(a))
    const id = a.ok.sessionId
    await until(() => stateOf(x.s, id) === "at_rest", "it at rest")
    const send = async (n: string, text: string): Promise<void> => {
      const r = await x.live.ask("message.send", { sessionId: id, messageId: `m-${n}`, text, attachments: [] })
      assert.ok(r.ok, JSON.stringify(r))
    }
    const calls = async (): Promise<any[]> => (await x.live.ask("session.tool_calls", { sessionId: id })).ok?.calls ?? []
    await send("0001", "TOOLCALL please")
    const [one] = await until(async () => ((await calls()).length === 1 ? calls() : undefined), "the call to be seen", 30_000)
    assert.deepEqual([one.server.text, one.tool.text, one.where, one.canStop], ["tests", "run_suite", "turn", false])
    const inTurn = await x.live.ask("session.tool_call.stop", { sessionId: id, callId: one.callId })
    assert.equal(inTurn.refused?.cause, "not_controllable", JSON.stringify(inTurn))
    await until(async () => (await calls()).length === 0, "it to be over", 30_000)
    assert.equal((await x.live.ask("session.tool_call.stop", { sessionId: id, callId: one.callId })).refused?.cause, "gone")
    await until(() => stateOf(x.s, id) === "at_rest", "the turn to be over")

    await send("0002", "MOVED please")
    const moved = await until(async () => (await calls()).find((c) => c.where === "background"), "it in the background", 30_000)
    // Its turn is over, and it goes on being at work for as long as what it set going runs (DESIGN §10.31).
    const state = await until(() => { const st = x.s.watcher.get(id)!.summary.state as { kind: string; because?: string }; return st.because !== "main" ? st : undefined }, "the turn to be over")
    assert.equal(state.kind, "under_way", JSON.stringify(state))
    assert.equal((await calls()).length, 1, "it goes on after the turn")
    assert.equal(moved.canStop, true)
    const stop = await x.live.ask("session.tool_call.stop", { sessionId: id, callId: moved.callId })
    assert.deepEqual(stop.ok, { done: true, already: false }, JSON.stringify(stop))
    assert.deepEqual((await x.live.ask("session.tool_call.stop", { sessionId: id, callId: moved.callId })).ok, { done: true, already: true })
    const all = JSON.stringify(x.live.frames.filter((f: any) => f.type === "session_changed" || f.to === "session.tool_calls" || f.to === "session.tool_call.stop"))
    assert.ok(!all.includes("SECRETWORD"))
    assert.ok(!fs.readFileSync(path.join(x.w.state, "log", "nebrio-host.log"), "utf8").includes("SECRETWORD"))
    // Its result was in the file, and seen: the test would say nothing otherwise.
    assert.ok(fs.readFileSync(x.s.watcher.get(id)!.at!.path, "utf8").includes("SECRETWORD"))
  }, { more: (w) => ({ computer: older(w) }) }))
