/**
 * What goes on without a question because the person agreed to it beforehand (PROTOCOL §6.4, SAFETY VS-1, VS-10): looking into one folder until the
 * session ends, and a file they sent along. Where a look-up leads is another part's judgement; here stands a stand-in for it.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { LOOKING_TOOLS } from "../src/lists.ts"
import { LOOKS_IN_MAX, MAY_LOOK_MS } from "../src/numbers.ts"
import type { Folders, LookPlace } from "../src/ports.ts"
import { hook, type Event } from "./helpers/hook-events.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, refusal, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const LIMITS = { timeout: 60_000 }
const HERE = "/w/orchard"
const told = (folder: string) => `The person lets this session look into ${folder} and what lies beneath it, until the session ends. That covers looking alone.`
const ATTACHED = "The person sent you this file along with a message, so you may read it without asking. That goes for this file alone."

/** What has an ending is a file and the rest a folder; `.env` is a secret, one lies in `/w/den`, and home is `/w/home`. */
class FakeFolders implements Folders {
  readonly asked: { path: string; folder?: string; reads: boolean }[] = []
  next: ((path: string) => Promise<LookPlace | null>) | undefined
  looksInto(_sessionId: string, look: { path: string; folder?: string; reads: boolean }): Promise<LookPlace | null> {
    this.asked.push(look)
    if (this.next) return this.next(look.path)
    const within = /\.[a-z]+$/.test(look.path) ? path.dirname(look.path) : look.path
    const closed = look.path.endsWith("/.env") || (look.reads && look.path === "/w/den")
    return Promise.resolve(closed ? null : { within, tooWide: "/w/home".startsWith(within) })
  }
}

let n = 0
const before = (rig: Rig, tool: string, more: Event = {}) => rig.claude.send(hook("PreToolUse", SID, tool, { tool_use_id: `toolu_${n++}`, ...more })).then((r) => r.json.hookSpecificOutput ?? {})
const asks = (rig: Rig): any[] => rig.sessions.get(SID)!.summary.asks

/** An ask of the agent's for this call, open. */
async function open(rig: Rig, tool: string, more: Event = {}) {
  const before = asks(rig).map((a) => a.id)
  const call = rig.claude.call(hook("PermissionRequest", SID, tool, more))
  await until(() => asks(rig).length === before.length + 1)
  const ask = asks(rig).find((a) => !before.includes(a.id))
  return { call, ask }
}
const answer = (rig: Rig, ask: any, reply: object) => rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply, via: "app" })

async function world(run: (rig: Rig, folders: FakeFolders) => Promise<void>, more: object = {}): Promise<void> {
  const folders = new FakeFolders()
  const rig = await makeRig({ manual: true, folders, ...more })
  rig.sessions.add(SID)
  try {
    await run(rig, folders)
  } finally {
    await rig.close()
  }
}
async function agreed(rig: Rig, file_path = `${HERE}/a.txt`): Promise<void> {
  const { ask } = await open(rig, "Read", { tool_input: { file_path } })
  const { reply } = loadSample("ask.answer.request~allow-lookups").value as any
  assert.equal((await answer(rig, ask, reply)).ok?.settled.outcome, "allowed_lookups")
}
/** As every device is told it. */
const inForce = async (rig: Rig) => (await rig.appOn(DEVICES.pixel).request("session.rules", { sessionId: SID })).ok.looksAllowedIn
const goesOn = (a: any, folder = HERE) => assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["allow", told(folder)])
const reads = (rig: Rig, file_path: string) => before(rig, "Read", { tool_input: { file_path } })
const asksAgain = (a: any) => assert.deepEqual(a, {})

test("VS-10: a yes to looking covers the tools that only look, in that one folder and beneath it, for the agent and its helpers; nothing else", LIMITS, () => world(async (rig) => {
  asksAgain(await before(rig, "Read"))
  await agreed(rig)
  assert.deepEqual(await inForce(rig), [HERE])
  for (const tool of ["Glob", "Grep", "Read"]) for (const who of [{}, { agent_id: "h1" }]) goesOn(await before(rig, tool, who))
  goesOn(await before(rig, "NotebookRead", { tool_input: { notebook_path: `${HERE}/a.ipynb` } }))
  goesOn(await reads(rig, `${HERE}/rows/north/a.txt`))
  for (const tool of ["Bash", "Edit", "LSP", "mcp__shed__read", "WebFetch", "WebSearch", "Write"]) asksAgain(await before(rig, tool, tool === "Bash" ? { tool_input: { command: "ls" } } : {}))
  for (const file of ["/w/plums/a.txt", "/w/a.txt", "/w/orchard-old/a.txt", `${HERE}/.env`]) asksAgain(await reads(rig, file))
  // Another session has nothing of it.
  rig.sessions.add("plums")
  asksAgain((await rig.claude.send(hook("PreToolUse", "plums", "Read"))).json)
  assert.deepEqual([...LOOKING_TOOLS], ["Glob", "Grep", "NotebookRead", "Read"])
}))

test("VS-10: each folder has a yes of its own, and `session.rules` names them by the alphabet; after fifty no further one is offered", LIMITS, () => world(async (rig) => {
  await agreed(rig, "/w/plums/a.txt")
  await agreed(rig)
  assert.deepEqual(await inForce(rig), [HERE, "/w/plums"])
  goesOn(await reads(rig, "/w/plums/b.txt"), "/w/plums")
  goesOn(await reads(rig, `${HERE}/b.txt`))
  for (let i = 2; i < LOOKS_IN_MAX; i++) await agreed(rig, `/w/bed-${i}/a.txt`)
  assert.equal((await inForce(rig)).length, LOOKS_IN_MAX)
  const { ask } = await open(rig, "Read", { tool_input: { file_path: "/w/one-more/a.txt" } })
  assert.deepEqual([ask.looksIn, ask.answers.includes("allow_lookups")], [undefined, false])
}))

test("VS-10: it is only offered where it would hold, never for home or what home lies in, and a yes to it for anything else is invalid", LIMITS, () => world(async (rig) => {
  const looks = (path: string) => ({ tool_input: { path, pattern: "pear" } })
  const cases: [string, Event, string | undefined][] = [
    ["Read", {}, HERE], ["Read", { tool_input: { file_path: "/w/plums/a.txt" } }, "/w/plums"], ["Grep", {}, HERE], ["Grep", looks("/w/den"), undefined], ["Glob", looks("/w/den"), "/w/den"],
    ["Read", { tool_input: { file_path: `${HERE}/.env` } }, undefined], ["Grep", looks("/w/home"), undefined], ["Glob", looks("/w"), undefined], ["Glob", looks("/"), undefined],
    ["Bash", { tool_input: { command: "ls" } }, undefined], ["Edit", {}, undefined], ["WebFetch", {}, undefined],
  ]
  for (const [tool, more, folder] of cases) {
    const { call, ask } = await open(rig, tool, more)
    assert.deepEqual([ask.looksIn, ask.answers.includes("allow_lookups")], [folder, folder !== undefined], `${tool} ${JSON.stringify(more)}`)
    if (folder === undefined) assert.equal(refusal(await answer(rig, ask, { kind: "allow_lookups" })).cause, "invalid", tool)
    await answer(rig, ask, { kind: "refuse" })
    await call.answer
  }
}))

test("VS-10: asks already open that the yes covers go with it, the helpers' too, each settled as what it is; the others stay", LIMITS, () => world(async (rig) => {
  const look = await open(rig, "Grep", { agent_id: "h1" })
  const edit = await open(rig, "Edit")
  const far = await open(rig, "Read", { tool_input: { file_path: "/w/plums/a.txt" } })
  await agreed(rig)
  await until(() => asks(rig).length === 2)
  assert.equal((await look.call.answer).json.hookSpecificOutput.decision.behavior, "allow")
  assert.deepEqual(asks(rig).map((a) => a.id).sort(), [edit.ask.id, far.ask.id].sort())
  const settled = rig.app.events("ask_settled").map((e: any) => [e.askId, e.settled.outcome, e.settled.by])
  assert.deepEqual(settled.find(([id]) => id === look.ask.id), [look.ask.id, "allowed_lookups", "other_device"])
}))

test("VS-10: it ends with the session, a pick-up, another caution and the server's own restart; not when the conversation is condensed", LIMITS, () => world(async (rig) => {
  const ends: [string, () => unknown][] = [
    ["ended", () => rig.claude.send(hook("SessionEnd", SID))],
    ["picked up", () => rig.claude.send(hook("SessionStart", SID, undefined, { source: "resume" }))],
    ["another caution", () => rig.sessions.set(SID, (_k, s) => (s.caution = s.caution === "plan_first" ? "ask" : "plan_first"))],
    ["gone", () => (rig.sessions.remove(SID), rig.sessions.add(SID))],
    ["restarted", () => rig.restart()],
  ]
  for (const [why, end] of ends) {
    await agreed(rig)
    await rig.claude.send(hook("SessionStart", SID, undefined, { source: "compact" }))
    goesOn(await before(rig, "Read"))
    await end()
    assert.deepEqual(await inForce(rig), [], why)
    asksAgain(await before(rig, "Read"))
  }
}))

test("VS-10: it follows the session when it is cleared, once and under the same caution, and goes on when it is gone back", LIMITS, () => world(async (rig) => {
  const NEXT = "5f0c9a52-7d1e-4b86-9a40-5c2e8d17b604"
  const cleared = async (to: string, then: () => unknown = () => {}) => {
    await rig.claude.send(hook("SessionEnd", SID, undefined, { reason: "clear" }))
    rig.sessions.add(to)
    await rig.claude.send(hook("SessionStart", to, undefined, { source: "clear" }))
    rig.sessions.moves.set(SID, { to, how: "cleared", old: "still_there", at: rig.sessions.clock.now() })
    await then()
  }
  const there = async (id: string) => (await rig.appOn(DEVICES.pixel).request("session.rules", { sessionId: id })).ok.looksAllowedIn
  await agreed(rig)
  await cleared(NEXT)
  assert.deepEqual([await there(NEXT), await there(SID)], [[HERE], []])
  goesOn((await rig.claude.send(hook("PreToolUse", NEXT, "Read", { tool_use_id: "toolu_next", tool_input: { file_path: `${HERE}/b.txt` } }))).json.hookSpecificOutput)
  // Gone back, it is the same session: nothing of what the agent tells then ends it.
  await rig.claude.send(hook("UserPromptSubmit", NEXT))
  assert.deepEqual(await there(NEXT), [HERE])
  await rig.claude.send(hook("SessionEnd", NEXT, undefined, { reason: "prompt_input_exit" }))
  assert.deepEqual(await there(NEXT), [])
  // The old conversation picked up later has nothing of it, and a second one that says it went on from there neither.
  rig.sessions.moves.set(SID, { to: "6f0c9a52-7d1e-4b86-9a40-5c2e8d17b605", how: "cleared", old: "still_there", at: rig.sessions.clock.now() })
  assert.deepEqual(await there("6f0c9a52-7d1e-4b86-9a40-5c2e8d17b605").catch(() => []), [])
  // Another caution before anybody looks: it is over.
  rig.sessions.moves.clear()
  await agreed(rig)
  const other = "7f0c9a52-7d1e-4b86-9a40-5c2e8d17b606"
  await cleared(other, () => rig.sessions.set(other, (_k, s) => (s.caution = "plan_first")))
  assert.deepEqual(await there(other), [])
}))

test("where a look-up leads is not known, comes too late, fails, or is no place: the person is asked", LIMITS, () => world(async (rig, folders) => {
  await agreed(rig)
  folders.next = () => Promise.reject(new Error("/w/orchard/ledger.txt"))
  asksAgain(await before(rig, "Read"))
  folders.next = () => Promise.resolve("yes" as never)
  asksAgain(await before(rig, "Read"))
  folders.next = () => new Promise(() => {})
  const late = before(rig, "Read")
  await until(() => folders.asked.length >= 4)
  await rig.time!.advance(MAY_LOOK_MS)
  asksAgain(await late)
  assert.ok(!rig.log.text().includes("ledger"))
}))

test("order forced: the agreement ends while it is looked whether it holds: the person is asked", LIMITS, () => world(async (rig, folders) => {
  await agreed(rig)
  let say = (_place: LookPlace) => {}
  folders.next = () => new Promise((resolve) => (say = resolve))
  const n0 = folders.asked.length
  const waiting = before(rig, "Read")
  await until(() => folders.asked.length > n0)
  await rig.claude.send(hook("SessionEnd", SID))
  say({ within: HERE, tooWide: false })
  asksAgain(await waiting)
}))

test("order forced: a question told by a second hook while it is still looked where the first one's leads is one question, and both get its answer", LIMITS, () => world(async (rig, folders) => {
  const places: ((place: LookPlace) => void)[] = []
  folders.next = () => new Promise((resolve) => places.push(resolve))
  const said = hook("PermissionRequest", SID, "Read", { tool_input: { file_path: `${HERE}/a.txt` } })
  const [first, second] = [rig.claude.call(said), rig.claude.call(said)]
  await until(() => places.length >= 1)
  await new Promise((r) => setTimeout(r, 50))
  for (const say of places) say({ within: HERE, tooWide: false })
  await until(() => asks(rig).length > 0)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(asks(rig).length, 1)
  await answer(rig, asks(rig)[0], { kind: "allow_once" })
  for (const call of [first, second]) assert.equal((await call.answer).json.hookSpecificOutput.decision.behavior, "allow")
}))

test("VS-10: where nobody can say where a look-up leads, it is never offered", LIMITS, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const { ask } = await open(rig, "Read")
    assert.deepEqual([ask.looksIn, ask.answers.includes("allow_lookups")], [undefined, false])
  } finally {
    await rig.close()
  }
})

test("VS-1: a file the person sent along is read without a question, and the agent is told why; no other file, tool or session", LIMITS, () => {
  const typist = new FakeTypist()
  const file = "/w/state/uploads/pears.txt"
  return world(async (rig) => {
    rig.sessions.add(SID, { terminalId: "t-1" })
    const read = (file_path: string, tool = "Read") => before(rig, tool, { tool_input: { file_path } })
    asksAgain(await read(file))
    const r = await rig.app.request("message.send", { sessionId: SID, messageId: "m-1", text: "Look at this", attachments: [{ kind: "upload", uploadId: "up-1", name: "pears.txt", size: 5, picture: false }], via: "app" })
    assert.ok(r.ok, JSON.stringify(r))
    const a = await read(file)
    assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["allow", ATTACHED])
    asksAgain(await read("/w/state/uploads/plums.txt"))
    asksAgain(await read(file, "Edit"))
    rig.sessions.add("plums")
    asksAgain((await rig.claude.send(hook("PreToolUse", "plums", "Read", { tool_input: { file_path: file } }))).json)
  }, { typist, fileExists: async () => true, uploads: { state: () => ({ kind: "complete", path: file }) } })
})

test("a helper that asks before its task is known has its ask renamed once it is", LIMITS, () => world(async (rig) => {
  const { ask } = await open(rig, "Bash", { agent_id: "h1", agent_type: "gardener" })
  assert.equal(ask.helper?.purpose.text, "A sub-agent (gardener)")
  const purpose = { text: "Water the plums", cut: false, covered: false, cleaned: false }
  rig.sessions.set(SID, (k) => void ((k as any).activity = { helpers: [{ helperId: "h1", purpose }] }))
  await until(() => asks(rig)[0]?.helper?.purpose.text === "Water the plums")
  assert.equal(asks(rig)[0]!.digest, ask.digest, "what is decided is the same")
}))
