/**
 * Caution → Codex's sandbox, approvals and reviewer, never giving more than chosen: what Codex says it took is
 * checked, skip-asking is refused as root, a caution changed on the way is sent, and picking up never skips asking.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { Caution } from "../../codec/src/index.ts"
import { toCodex, widerThanChosen } from "../src/codex/caution.ts"
import { CodexRefused } from "../src/codex/codex.ts"
import { LIMIT, rig, sent, until, type Rig } from "./kit.ts"
import { many } from "./many.ts"

const rigs: Rig[] = []
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<Rig> {
  const r = await rig(tag, o)
  rigs.push(r)
  return r
}
after(async () => {
  for (const r of rigs) await r.close()
})

const ALL: Caution[] = ["accept_edits", "ask", "own_judgement", "plan_first", "read_only", "refuse_unasked", "skip_asking"]

test("the table: each caution's sandbox, approval policy and reviewer", () => {
  const got = Object.fromEntries(ALL.map((c) => [c, (({ sandbox, approvalPolicy, approvalsReviewer, plan }) => [sandbox, approvalPolicy, approvalsReviewer, plan])(toCodex(c))]))
  assert.deepEqual(got, {
    accept_edits: ["workspace-write", "on-request", "user", false],
    ask: ["read-only", "on-request", "user", false],
    own_judgement: ["workspace-write", "on-request", "auto_review", false],
    plan_first: ["read-only", "on-request", "user", true],
    read_only: ["read-only", "on-request", "user", false],
    refuse_unasked: ["read-only", "never", "user", false],
    skip_asking: ["danger-full-access", "never", "user", false],
  })
})

test("an unknown caution word is never wider: read-only, and Codex asks", () => {
  const c = toCodex("a_kite" as Caution)
  assert.equal(c.sandbox, "read-only")
  assert.equal(c.approvalPolicy, "on-request")
  assert.equal(c.approvalsReviewer, "user")
})

test("only skip_asking gives danger-full-access; only it and refuse_unasked never ask (Codex can't ask then)", () => {
  for (const c of ALL) {
    const m = toCodex(c)
    assert.equal(m.sandbox === "danger-full-access", c === "skip_asking", c)
    assert.equal(m.approvalPolicy === "never", c === "skip_asking" || c === "refuse_unasked", c)
  }
})

test("what Codex says it took is checked: a wider sandbox, a policy that doesn't ask, another reviewer, an unknown sandbox are all wider", () => {
  const ask = toCodex("ask")
  const answer = (o: Record<string, unknown>) => ({ sandbox: ask.sandboxPolicy, approvalPolicy: "on-request", approvalsReviewer: "user", ...o })
  assert.equal(widerThanChosen(ask, answer({})), false)
  assert.equal(widerThanChosen(ask, answer({ sandbox: { type: "readOnly" } })), false)
  assert.equal(widerThanChosen(ask, answer({ sandbox: { type: "dangerFullAccess" } })), true)
  assert.equal(widerThanChosen(ask, answer({ sandbox: { type: "externalSandbox", networkAccess: "enabled" } })), true)
  assert.equal(widerThanChosen(ask, answer({ sandbox: { type: "somethingNew" } })), true)
  // Not asking in a sandbox that can write is wider; not asking in read-only only refuses (refuse_unasked, narrower than ask).
  assert.equal(widerThanChosen(ask, answer({ approvalPolicy: "never", sandbox: { type: "workspaceWrite" } })), true)
  assert.equal(widerThanChosen(toCodex("accept_edits"), { sandbox: toCodex("accept_edits").sandboxPolicy, approvalPolicy: "never", approvalsReviewer: "user" }), true)
  assert.equal(widerThanChosen(ask, answer({ approvalPolicy: "never" })), false)
  assert.equal(widerThanChosen(ask, answer({ approvalsReviewer: "auto_review" })), true)
  // Network access where the chosen sandbox had none.
  assert.equal(widerThanChosen(ask, answer({ sandbox: { ...ask.sandboxPolicy, networkAccess: true } })), true)
})

test("what a sandbox lets write and what else it lets reach are looked at apart: writing less than chosen never makes up for the network or for another folder", () => {
  const edits = toCodex("accept_edits")
  const answer = (sandbox: unknown) => ({ sandbox, approvalPolicy: "on-request", approvalsReviewer: "user" })
  assert.equal(widerThanChosen(edits, answer({ type: "readOnly", networkAccess: false })), false)
  assert.equal(widerThanChosen(edits, answer({ type: "readOnly", networkAccess: true })), true)
  assert.equal(widerThanChosen(edits, answer({ ...edits.sandboxPolicy, networkAccess: true })), true)
  assert.equal(widerThanChosen(edits, answer({ ...edits.sandboxPolicy, networkAccess: "enabled" })), true)
  assert.equal(widerThanChosen(edits, answer({ ...edits.sandboxPolicy, writableRoots: ["/w/another-orchard"] })), true)
  const all = toCodex("skip_asking")
  for (const s of [edits.sandboxPolicy, { ...edits.sandboxPolicy, networkAccess: true }, { type: "readOnly", networkAccess: true }, all.sandboxPolicy, "danger-full-access"]) assert.equal(widerThanChosen(all, answer(s)), false)
})

test("a policy of a word nobody knows counts as wider, one that only asks more or refuses more doesn't", () => {
  const ask = toCodex("ask")
  const answer = (approvalPolicy: unknown) => ({ sandbox: ask.sandboxPolicy, approvalPolicy, approvalsReviewer: "user" })
  for (const p of ["on-request", "on-failure", "untrusted", { granular: { rules: false } }, undefined, null]) assert.equal(widerThanChosen(ask, answer(p)), false, JSON.stringify(p))
  for (const p of ["at-harvest", { somethingNew: {} }]) assert.equal(widerThanChosen(ask, answer(p)), true, JSON.stringify(p))
})

test("start sends the caution's sandbox, policy and reviewer, and Codex holds them", LIMIT, async () => {
  const r = await make("start")
  for (const c of ["ask", "read_only", "refuse_unasked", "own_judgement"] as Caution[]) {
    const { sessionId } = await r.codex.start({ folder: r.folder, caution: c, showInTerminal: false })
    const m = toCodex(c)
    const p = sent(r.world.server, "thread/start").at(-1)!
    assert.deepEqual([p.sandbox, p.approvalPolicy, p.approvalsReviewer], [m.sandbox, m.approvalPolicy, m.approvalsReviewer], c)
    const t = r.world.server.store.threads.get(sessionId)!
    assert.deepEqual(t.sandboxPolicy, m.sandboxPolicy)
  }
})

test("plan_first: read-only, and Codex's plan mode with the first turn", LIMIT, async () => {
  const r = await make("plan")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "plan_first", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  const t = r.world.server.store.threads.get(sessionId)!
  assert.equal(t.collaborationMode?.mode, "plan")
  assert.equal(t.sandboxPolicy.type, "readOnly")
  // Changing to ask leaves plan mode.
  assert.deepEqual(await r.codex.setCaution(sessionId, "ask"), { outcome: "done" })
  assert.equal(t.collaborationMode?.mode, "default")
  assert.equal(t.sandboxPolicy.type, "readOnly")
})

test("an older Codex without its own reviewer: own_judgement falls back to asking the person, never to not asking", LIMIT, async () => {
  const r = await make("review", { world: { standIn: { features: { autoReview: false } } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "own_judgement", showInTerminal: false })
  const t = r.world.server.store.threads.get(sessionId)!
  assert.equal(t.approvalsReviewer, "user")
  assert.equal(t.approvalPolicy, "on-request")
})

test("CS: a Codex that takes a wider sandbox than chosen: nothing is started, and the thread is let go", LIMIT, async () => {
  const r = await make("widen", { world: { standIn: { widen: true } } })
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "refused",
  )
  await until(() => sent(r.world.server, "thread/unsubscribe").length === 1)
  assert.ok(r.problems.some((p) => p.kind === "codex_caution_wider"))
  assert.equal(r.watcher.heard.length, 0)
})

test("VS-8 skip_asking is refused when this server runs as root (forbidden), both starting and changing to it", LIMIT, async () => {
  const r = await make("root", { codex: { isRoot: () => true } })
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "skip_asking", showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "forbidden",
  )
  assert.equal(sent(r.world.server, "thread/start").length, 0)
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const out = await r.codex.setCaution(sessionId, "skip_asking")
  assert.equal(out.outcome, "not_done")
  assert.equal(r.world.server.store.threads.get(sessionId)!.sandboxPolicy.type, "readOnly")
})

test("setCaution: thread/settings/update with the new sandbox and policy; on an older Codex, with the next turn/start", LIMIT, async () => {
  const r = await make("setc")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.deepEqual(await r.codex.setCaution(sessionId, "read_only"), { outcome: "done" })
  const u = sent(r.world.server, "thread/settings/update").at(-1)!
  assert.deepEqual([u.sandboxPolicy, u.approvalPolicy], [toCodex("read_only").sandboxPolicy, "on-request"])
  const r2 = await make("setc2", { world: { standIn: { features: { settingsUpdate: false } } } })
  const s2 = await r2.codex.start({ folder: r2.folder, caution: "ask", showInTerminal: false })
  await r2.codex.setCaution(s2.sessionId, "refuse_unasked")
  await r2.codex.send(s2.sessionId, "hello", [])
  const ts = sent(r2.world.server, "turn/start")[0]!
  assert.deepEqual([ts.sandboxPolicy, ts.approvalPolicy], [toCodex("refuse_unasked").sandboxPolicy, "never"])
})

test("V-22 a session that skipped asking, picked up with ask: Codex asks before acting (the pick-up's caution is sent, not the old one)", LIMIT, async () => {
  const r = await make("v22")
  const first = await r.codex.start({ folder: r.folder, caution: "skip_asking", showInTerminal: false })
  await r.codex.send(first.sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  await r.codex.end(first.sessionId)
  // Picked up again (VS-8 restores `ask`).
  const again = await r.codex.start({ folder: r.folder, caution: "ask", pickUp: first.sessionId, showInTerminal: false })
  assert.equal(again.sessionId, first.sessionId)
  const p = sent(r.world.server, "thread/resume").at(-1)!
  assert.deepEqual([p.sandbox, p.approvalPolicy], ["read-only", "on-request"])
  const t = r.world.server.store.threads.get(first.sessionId)!
  assert.equal(t.approvalPolicy, "on-request")
  const before = r.desk.asks.length
  await r.codex.send(first.sessionId, "pick fruit", [])
  const a = await r.desk.next(before)
  assert.equal(a.ask.kind, "run")
  a.answer({ kind: "refuse" })
})

// ---- `ask` is read-only + on-request, so Codex asks before any write ----

/**
 * A thread let go for being wider stays let go: after the connection drops and comes back, the sweep of the shared server's
 * loaded threads doesn't join it again as somebody else's (which would drive it with Codex's wider settings).
 */
async function staysLetGo(r: Rig, id: string): Promise<void> {
  const lists = sent(r.world.server, "thread/loaded/list").length
  const began = r.watcher.count(id, "began")
  r.world.server.dropConnections()
  await until(() => sent(r.world.server, "thread/loaded/list").length > lists, 30_000, "the sweep after rejoining")
  await new Promise((res) => setTimeout(res, 200))
  assert.equal(r.codex.drives(id), false)
  assert.equal(r.watcher.count(id, "began"), began)
}

/** What a Codex reports for a thread that writes in its folder: workspace-write, nothing more. */
const WORKSPACE_WRITE = { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }

test("ask is read-only with on-request (Codex asks before any write); accept_edits stays workspace-write", () => {
  const ask = toCodex("ask")
  assert.deepEqual([ask.sandbox, ask.approvalPolicy, ask.approvalsReviewer, ask.plan], ["read-only", "on-request", "user", false])
  assert.deepEqual(ask.sandboxPolicy, { type: "readOnly", networkAccess: false })
  const edits = toCodex("accept_edits")
  assert.deepEqual([edits.sandbox, edits.approvalPolicy, edits.approvalsReviewer, edits.plan], ["workspace-write", "on-request", "user", false])
  assert.deepEqual(edits.sandboxPolicy, WORKSPACE_WRITE)
})

test("widerThanChosen counts workspace-write as wider than an ask session's sandbox (word or object), not than accept_edits'", () => {
  const ask = toCodex("ask")
  const answer = (sandbox: unknown) => ({ sandbox, approvalPolicy: "on-request", approvalsReviewer: "user" })
  assert.equal(widerThanChosen(ask, answer(WORKSPACE_WRITE)), true)
  assert.equal(widerThanChosen(ask, answer("workspace-write")), true)
  assert.equal(widerThanChosen(ask, answer({ type: "readOnly", networkAccess: false })), false)
  assert.equal(widerThanChosen(ask, answer("read-only")), false)
  assert.equal(widerThanChosen(toCodex("accept_edits"), answer(WORKSPACE_WRITE)), false)
})

test("start with ask, Codex reports workspace-write: refused and the thread let go", LIMIT, async () => {
  const r = await make("c1-start", { world: { standIn: { widen: WORKSPACE_WRITE } }, codex: { retryMs: { first: 50, max: 100 } } })
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "refused",
  )
  assert.equal(sent(r.world.server, "thread/start").at(-1)!.sandbox, "read-only")
  await until(() => sent(r.world.server, "thread/unsubscribe").length === 1)
  assert.ok(r.problems.some((p) => p.kind === "codex_caution_wider" && p.method === "thread/start"))
  assert.equal(r.watcher.heard.length, 0)
  await staysLetGo(r, [...r.world.server.store.threads.keys()][0]!)
  // accept_edits with the same answer is what was chosen: started.
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "accept_edits", showInTerminal: false })
  assert.equal(r.codex.drives(sessionId), true)
})

test("pick-up with ask, Codex reports workspace-write: refused and the thread let go", LIMIT, async () => {
  const r = await make("c1-pick", { codex: { retryMs: { first: 50, max: 100 } } })
  const first = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(first.sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  await r.codex.end(first.sessionId)
  const unsubscribed = sent(r.world.server, "thread/unsubscribe").length
  r.world.server.o.widen = WORKSPACE_WRITE
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", pickUp: first.sessionId, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "refused",
  )
  assert.equal(sent(r.world.server, "thread/resume").at(-1)!.sandbox, "read-only")
  await until(() => sent(r.world.server, "thread/unsubscribe").length === unsubscribed + 1)
  assert.ok(r.problems.some((p) => p.kind === "codex_caution_wider" && p.method === "thread/resume"))
  assert.equal(r.codex.drives(first.sessionId), false)
  await staysLetGo(r, first.sessionId)
})

test("copy (fork) with ask, Codex reports workspace-write: refused and the copy let go", LIMIT, async () => {
  const r = await make("c1-fork", { codex: { retryMs: { first: 50, max: 100 } } })
  const first = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(first.sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  const heard = r.watcher.heard.length
  r.world.server.o.widen = WORKSPACE_WRITE
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", branchOf: { sessionId: first.sessionId }, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "refused",
  )
  const fork = sent(r.world.server, "thread/fork").at(-1)!
  assert.deepEqual([fork.threadId, fork.sandbox], [first.sessionId, "read-only"])
  await until(() => sent(r.world.server, "thread/unsubscribe").some((u) => u.threadId !== first.sessionId))
  assert.ok(r.problems.some((p) => p.kind === "codex_caution_wider" && p.method === "thread/fork"))
  // No session began for the copy.
  assert.ok(!r.watcher.heard.slice(heard).some((n) => n.kind === "began"))
  const copy = [...r.world.server.store.threads.keys()].find((k) => k !== first.sessionId)!
  await staysLetGo(r, copy)
})

test("rejoin of an ask session, Codex now reports workspace-write: the session is let go (left)", LIMIT, async () => {
  const r = await make("c1-rejoin", { codex: { retryMs: { first: 50, max: 100 } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  r.world.server.o.widen = WORKSPACE_WRITE
  r.world.server.dropConnections()
  await r.watcher.wait((h) => h.some((n) => n.sessionId === sessionId && n.kind === "left"), 30_000, "let go")
  assert.ok(r.problems.some((p) => p.kind === "codex_caution_wider" && p.method === "thread/resume"))
  await until(() => sent(r.world.server, "thread/unsubscribe").some((u) => u.threadId === sessionId))
  // The rejoin asked for the ask caution; and the thread, still loaded on the shared server, is not joined again as
  // somebody else's (which would leave it driven in workspace-write).
  await until(() => sent(r.world.server, "thread/loaded/list").length >= 2, 30_000, "the sweep after rejoining")
  await new Promise((res) => setTimeout(res, 200))
  const resumes = sent(r.world.server, "thread/resume").filter((p) => p.threadId === sessionId)
  assert.deepEqual(resumes.map((p) => [p.sandbox, p.approvalPolicy]), [["read-only", "on-request"]])
  assert.equal(r.codex.drives(sessionId), false)
  assert.equal(r.watcher.count(sessionId, "left"), 1)
  assert.equal(r.watcher.heard.filter((n) => n.sessionId === sessionId).at(-1)!.kind, "left")
})

// ---- Trust is the person's to give ----------------------------------------------------------

test("NS-17 TS-105: a start never has Codex trust the folder by itself, whatever the caution; so a start at a set time there is still refused", LIMIT, async () => {
  const m = await many("notrust", { world: { standIn: { grantsTrust: true } } })
  after(() => m.close())
  for (const caution of ["accept_edits", "ask", "own_judgement", "plan_first", "skip_asking"] as const) await m.codex.start({ folder: m.folder, caution, showInTerminal: false })
  assert.equal(fs.existsSync(path.join(m.dir, "home/.codex/config.toml")), false)
  await assert.rejects(m.codex.startUnattended({ folder: m.folder, caution: "ask", showInTerminal: false }), (e: unknown) => e instanceof CodexRefused && e.why === "would_ask")
})
