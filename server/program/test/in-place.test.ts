/**
 * "Always" through the running server (DESIGN §10.30): a call for a helper as Claude Code's hooks tell of it, the go-between's own commands typed below
 * its session, and the isolated session that does the work. The hooks are asked as Claude Code asks them, at the addresses its settings name.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { whatToLaunch, whereabouts, PROGRAM_FOLDER, programVersion } from "../src/whereabouts.ts"
import { run, type More } from "./kit/cli-io.ts"
import { askYes, stateOf, until } from "./kit/flow.ts"
import { sample } from "./kit/owner.ts"
import { hookFor } from "./kit/helper-call.ts"
import { makeRepo } from "./kit/repo.ts"
import type { World } from "./kit/scratch.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const OWN = whatToLaunch(PROGRAM_FOLDER, programVersion())

/** An agent's session of the phone's, begun while "always" holds. */
async function asker(x: SealedWorld, name: string): Promise<{ id: string; below: More }> {
  const folder = path.join(x.w.home, "projects", name)
  makeRepo(folder, { "a.txt": "one\n" })
  const a = await askYes(x.live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
  assert.ok(a.ok, JSON.stringify(a))
  const id = a.ok.sessionId as string
  const pid = await until(() => stateOf(x.s, id) === "at_rest" ? x.s.watcher.get(id)?.pid : undefined, "the session")
  return { id, below: { cwd: () => folder, parents: async () => [{ pid: 9_400_002, argv: ["bash"], marked: false }, { pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] } }
}
async function always(x: SealedWorld): Promise<void> {
  const { answer } = await yes(x.live, "isolated_note.set", { note: "always" })
  assert.ok(answer.ok, JSON.stringify(answer))
}
/** The server's state lies where only its own words say. The path is short: an isolated session's sockets lie in it, with 107 bytes at most. */
function elsewhere(w: World): void {
  w.state = path.join(w.dir, "own")
  w.env.NEBRIO_STATE = w.state
  w.runtime = whereabouts(w.state, { platform: "linux", home: w.home, env: w.env }).runtime
}

function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const said = JSON.stringify(body)
    const q = http.request(url, { method: "POST", headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(said)), ...headers } }, (r) => {
      let text = ""
      r.setEncoding("utf8").on("data", (d: string) => (text += d)).on("end", () => done({ status: r.statusCode!, text }))
    })
    q.on("error", fail)
    q.end(said)
  })
}
async function hook(x: SealedWorld, way: "gate" | "hooks", sessionId: string, event: string, fields: Record<string, unknown>): Promise<any> {
  const { url, headers } = hookFor(x, event, way === "gate")
  const r = await post(url, { session_id: sessionId, cwd: x.s.watcher.get(sessionId)!.summary.project.folder, permission_mode: "default", hook_event_name: event, ...fields }, headers)
  assert.equal(r.status, 200, r.text)
  return r.text ? (JSON.parse(r.text).hookSpecificOutput ?? {}) : {}
}
/** A call for a helper, turned; the ticket in the go-between's task. */
async function turned(x: SealedWorld, sessionId: string, callId: string, prompt: string): Promise<string> {
  const a = await hook(x, "gate", sessionId, "PreToolUse", { tool_name: "Agent", tool_use_id: callId, tool_input: { description: "count the tests", prompt, subagent_type: "general-purpose" } })
  assert.equal(a.permissionDecision, "allow", JSON.stringify(a))
  const ticket = /^Run this and follow it until it ends: nebrio isolated run --ticket (\S+)$/.exec(a.updatedInput.prompt)?.[1]
  assert.ok(ticket, a.updatedInput.prompt)
  assert.ok(!JSON.stringify(a).includes(prompt), "the task stays with the server")
  assert.deepEqual([a.updatedInput.model, a.updatedInput.effort], ["haiku", "low"], "the go-between is the smallest there is")
  return ticket
}
const bash = (x: SealedWorld, sessionId: string, helper: string, command: string): Promise<any> =>
  hook(x, "hooks", sessionId, "PreToolUse", { tool_name: "Bash", tool_use_id: `u-${helper}-${command.length}`, tool_input: { command }, agent_id: helper, agent_type: "general-purpose" })
const started = (x: SealedWorld): number => x.d.containers().length
const record = (r: { out: string; code: number }): any => {
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.out)
}

test("T-18.1, T-18.2, T-18.7, TS-128, TS-132, TS-134: a helper's work becomes one isolated session; its ticket is good for its own go-between alone, which can run nothing else; what the session says is marked as its own", () =>
  withSealed({}, async (x) => {
    x.hold.finish = 10
    await always(x)
    const a = await asker(x, "one")
    const b = await asker(x, "two")
    const ticket = await turned(x, a.id, "toolu_pear", "LOOKALIKE count the tests")
    // Asked again about the same call, it is the same answer and no second ticket.
    assert.equal(await turned(x, a.id, "toolu_pear", "LOOKALIKE count the tests"), ticket)
    const typed = `nebrio isolated run --ticket ${ticket}`

    // Before its helper has come with it, it is nobody's.
    const early = await run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below)
    assert.deepEqual([early.code, JSON.parse(early.out)], [77, sample("cli.refused~not-your-ticket")])

    // The go-between: its own command, by this program's whole path; nothing beside it, no other tool, no helper of its own.
    await hook(x, "hooks", a.id, "SubagentStart", { agent_id: "h-1", agent_type: "general-purpose" })
    for (const more of [`${typed}; touch x`, `PATH=. ${typed}`, `${typed} | cat`, `${typed}\ntouch x`, "touch x"]) assert.equal((await bash(x, a.id, "h-1", more)).permissionDecision, "deny", more)
    const own = await bash(x, a.id, "h-1", typed)
    assert.equal(own.permissionDecision, "allow", JSON.stringify(own))
    assert.equal(own.updatedInput.command.replaceAll("'", ""), `${OWN} isolated run --ticket ${ticket}`)
    assert.ok(fs.existsSync(OWN))
    const edit = await hook(x, "hooks", a.id, "PreToolUse", { tool_name: "Edit", tool_use_id: "u-e", tool_input: { file_path: "/x" }, agent_id: "h-1", agent_type: "general-purpose" })
    assert.equal(edit.permissionDecision, "deny")
    const another = await hook(x, "gate", a.id, "PreToolUse", { tool_name: "Agent", tool_use_id: "u-a", tool_input: { prompt: "help" }, agent_id: "h-1", agent_type: "general-purpose" })
    assert.equal(another.permissionDecision, "deny")

    // Another helper, another session, the owner's shell: nothing, and nothing said of it.
    assert.equal((await bash(x, a.id, "h-2", typed)).permissionDecision, "deny")
    for (const who of [b.below, {}]) assert.equal((await run(x.w, ["isolated", "run", "--ticket", ticket], who)).code, 77)
    assert.equal(started(x), 0)

    // Twice at once, and once more after a restart of the server: one session.
    const both = await Promise.all([1, 2].map(() => run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below)))
    const [r1, r2] = both.map(record)
    assert.equal(r1.outcome, "finished", JSON.stringify(r1))
    assert.ok(r1.sessionId)
    assert.equal(r1.sessionId, r2.sessionId)
    const says = (r1.says as string).split("\n")
    assert.match(says[0]!, /^NEBRIO ISOLATED SESSION \S+: FINISHED/)
    const theirs = says.filter((l) => /nebrio: |Seen to: LOOKALIKE/.test(l))
    assert.ok(theirs.length >= 2, r1.says)
    for (const l of theirs) assert.ok(l.startsWith("│ "), l)
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(r1.says, /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e]/)
    await x.restart()
    const again = record(await run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below))
    assert.equal(again.sessionId, r1.sessionId)
    assert.equal(x.s.storage.turnedCalls.list().length, 1)
  }))

test("TS-131: a server whose state folder isn't the usual one is found from inside its sessions: a helper is isolated there too, also below a shell that names no folder; where no server is found nothing starts, and no plain helper either", () =>
  withSealed({ before: elsewhere }, async (x) => {
    await always(x)
    const a = await asker(x, "one")
    const env = Object.fromEntries(fs.readFileSync(`/proc/${x.s.watcher.get(a.id)!.pid}/environ`, "utf8").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
    assert.equal(env.NEBRIO_STATE, x.w.state)
    const { NEBRIO_STATE: _none, ...unnamed } = env
    for (const [i, has] of [env, unnamed].entries()) {
      const ticket = await turned(x, a.id, `toolu_${i}`, `LOOKALIKE ${i}`)
      const own = await bash(x, a.id, `h-${i}`, `nebrio isolated run --ticket ${ticket}`)
      const words = (own.updatedInput.command as string).split(" ").map((s) => s.replaceAll("'", ""))
      assert.equal(words.shift(), OWN)
      assert.equal(record(await run(x.w, [...words, "--json"], { ...a.below, env: has })).outcome, "finished")
    }
    assert.equal((await run(x.w, ["sealed", "status"], { ...a.below, env })).code, 0, "and so is whatever else is typed there")
    // The server can't be found: said, and the helper's own tools stay closed to its go-between.
    const begun = x.d.execs().length
    const ticket = await turned(x, a.id, "toolu_9", "LOOKALIKE nine")
    await bash(x, a.id, "h-9", `nebrio isolated run --ticket ${ticket}`)
    assert.equal((await run(x.w, ["isolated", "run", "--ticket", ticket], { ...a.below, env: unnamed })).code, 70)
    for (const command of ["npm test", "claude -p nine"]) assert.equal((await bash(x, a.id, "h-9", command)).permissionDecision, "deny")
    assert.equal(x.d.execs().length, begun)
  }))

test("TS-127, TS-128: ended by the person while its agent is still starting: nothing begins in its place, the record says who ended it, and there is one card", () =>
  withSealed({}, async (x) => {
    await always(x)
    const a = await asker(x, "one")
    fs.writeFileSync(path.join(x.d.dir, "slow"), "")
    const ticket = await turned(x, a.id, "toolu_pear", "LOOKALIKE one")
    await bash(x, a.id, "h-1", `nebrio isolated run --ticket ${ticket}`)
    const following = run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below)
    const id = await until(() => x.s.storage.turnedCalls.list()[0]?.sessionId, "its session")
    await until(() => x.d.execs().length === 1 && x.s.watcher.get(id), "it to be on the list")
    const ended = await askYes(x.live, "session.end", { sessionId: id }, 60_000)
    assert.ok(ended.ok, JSON.stringify(ended))
    const r = record(await following)
    assert.deepEqual([r.outcome, r.sessionId], ["stopped", id], JSON.stringify(r))
    assert.match(r.says, /STOPPED by the person/)
    fs.rmSync(path.join(x.d.dir, "slow"))
    // Another call goes through the line after it: whatever would have been tried again went before that.
    const next = await turned(x, a.id, "toolu_plum", "LOOKALIKE two")
    await bash(x, a.id, "h-2", `nebrio isolated run --ticket ${next}`)
    assert.equal(record(await run(x.w, ["isolated", "run", "--ticket", next, "--json"], a.below)).outcome, "finished")
    assert.equal(x.d.execs().length, 2, "one of each call")
    const cards = x.s.core.picture.view().sessions.filter((s: any) => s.sealed)
    assert.equal(cards.length, 2)
    const card: any = cards.find((s: any) => s.id === id)
    assert.deepEqual([card?.sealed.overBecause, card?.startedBy?.kind], ["stopped", "session"], JSON.stringify(card))
  }))

test("TS-135: a question from inside is on the devices; the record says only that there is one, and the agent that asked can neither answer it nor write to it", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await always(x)
    const a = await asker(x, "one")
    const ticket = await turned(x, a.id, "toolu_pear", "QUESTION for whoever is there")
    await bash(x, a.id, "h-1", `nebrio isolated run --ticket ${ticket}`)
    const following = run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below)
    const id = await until(() => x.s.storage.turnedCalls.list()[0]?.sessionId, "its session")
    await until(() => JSON.stringify(x.live.frames).includes("Which verse first?"), "the question on the phone")
    // As long as a question is kept with its go-between, and past it: by the isolated sessions' clock.
    // It counts from when the sessions' part heard of the question, which may be a moment after the phone did: then the time goes by once more.
    let over = false
    void following.finally(() => (over = true)).catch(() => {})
    while (!over) {
      x.skew.ms += 15 * 60_000
      await Promise.race([following, new Promise((r) => setTimeout(r, 5_000))])
    }
    const r = record(await following)
    assert.equal(r.outcome, "asks", JSON.stringify(r))
    assert.doesNotMatch(JSON.stringify(r), /Which verse|Autumn|Winter/i)
    for (const args of [["answer", id, "1"], ["tell", id, "take", "winter"]]) assert.equal((await x.sealed(args, a.below)).code, 77, args[0])
    assert.ok(x.s.sealed.isolatedSessions.get(id))
    assert.equal(stateOf(x.s, id), "asks_you")
    assert.equal((await x.sealed(["answer", id, "1"])).code, 0, "the owner's own shell may")
  }))

test("T-18.6, TS-129: whoever waited has gone: the session ends at once and what it did is kept", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await always(x)
    const a = await asker(x, "one")
    const ticket = await turned(x, a.id, "toolu_pear", "a slow piece of work")
    await bash(x, a.id, "h-1", `nebrio isolated run --ticket ${ticket}`)
    const gone: { end?: () => void } = {}
    const following = run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], { ...a.below, onEnd: (f) => ((gone.end = f), () => undefined) })
    const id = await until(() => x.s.storage.turnedCalls.list()[0]?.sessionId, "its session")
    await until(() => stateOf(x.s, id), "its card")
    gone.end!()
    assert.notEqual(record(await following).outcome, "finished")
    const kept = await until(() => x.s.storage.turnedCalls.list()[0]!.record, "its record")
    assert.equal(kept.outcome, "nobody_waited")
    assert.match(kept.says, /because nothing waited for it any more\. The work isn't done\./)
    await until(() => x.d.containers().length === 0, "its container to go")
  }))

test("TS-128: a ticket nobody used for 15 minutes is gone: 75, in the sample's words, and nothing starts", () => {
  let later = 0
  return withSealed({ more: () => ({ clock: { now: () => Date.now() + later } }) }, async (x) => {
    await always(x)
    const a = await asker(x, "one")
    const ticket = await turned(x, a.id, "toolu_pear", "count what there is")
    await bash(x, a.id, "h-1", `nebrio isolated run --ticket ${ticket}`)
    later = 15 * 60_000 + 1000
    const r = await run(x.w, ["isolated", "run", "--ticket", ticket, "--json"], a.below)
    assert.deepEqual([r.code, JSON.parse(r.out)], [75, sample("cli.refused~ticket-lapsed")])
    assert.equal(started(x), 0)
  })
})

test("TS-138: without the hooks' key, from a web page or under a foreign name nothing is answered, and a wrong key is the same as none", () =>
  withSealed({}, async (x) => {
    await always(x)
    const a = await asker(x, "one")
    const body = { session_id: a.id, hook_event_name: "PreToolUse", tool_name: "Agent", tool_use_id: "t", tool_input: { prompt: "SECRETWORD" } }
    const { url: gate, headers } = hookFor(x, "PreToolUse", true)
    const [name, value] = Object.entries(headers).find(([k]) => k.toLowerCase() === "authorization")!
    const key = /^Bearer (\S+)$/.exec(value)![1]!
    assert.ok(key.length >= 32 && !gate.includes(key), "the key stands in the header alone")
    const none = await post(gate, body)
    const wrong = await post(gate, body, { [name]: `Bearer ${"x".repeat(key.length)}` })
    assert.deepEqual(wrong, none)
    assert.ok(none.status >= 400)
    for (const h of [{ origin: "https://quaver.example" }, { host: "quaver.example" }] as Record<string, string>[]) assert.ok((await post(gate, body, { ...headers, ...h })).status >= 400, JSON.stringify(h))
    assert.equal(new URL(gate).hostname, "127.0.0.1")
    assert.equal(x.s.storage.turnedCalls.list().length, 0)
  }))
