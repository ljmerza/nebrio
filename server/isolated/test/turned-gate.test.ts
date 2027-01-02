/** What becomes of an agent's call for a helper: the six cases in their order, who may use a ticket, and that nothing here lets a plain helper run. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { holdsBack } from "../src/turned.ts"
import { markerOf, onlyReads, workflowSaid } from "../src/turned-gate.ts"
import { SAYS } from "../../box/src/words.ts"
import { TURNED_CALLS, TURNED_MOST } from "../../storage/src/index.ts"
import { FOLLOW_ROUND_MS, TICKET_LETTERS } from "../../box/src/values.ts"
import { refused, running } from "./helpers/commands.ts"
import { call, goBetween, goes, standsFor, its, listTypes, record, stored, ticketOf, turning, TYPES } from "./helpers/turned.ts"
import { ASKER, ASKER2, by, COMPUTER, sample, SESSION, settle, until, World } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const MINUTE = 60_000
const nothing = (w: World): void => assert.deepEqual([w.starts, w.docker.names(), stored(w).filter((c) => c.usedAt !== undefined)], [[], [], []])

test("TS-126: the marker counts whole, in the first line, with one of four words; anything else is turned", TIMEOUT, async (t) => {
  const w = await turning(t)
  for (const [word, need] of [["docker", "docker"], ["real-folder", "real_folder"], ["home-network", "home_network"], ["sign-in", "sign_in"]]) {
    const task = `NOT-ISOLATED(${word}): the tests start containers\nRun them.`
    const d = await w.sealed.turned.decide(call(w, { input: { prompt: task, subagent_type: "builder" } }))
    assert.deepEqual(d, { kind: "outside", what: "helper", need, reason: "the tests start containers", helperType: "builder", task }, "the person is asked, and reads the whole task")
  }
  for (const prompt of [
    "Bind the book.\nNOT-ISOLATED(docker): the press is a container", "NOT-ISOLATED(speed): it is quicker", "NOT-ISOLATED(docker)", "NOT-ISOLATED(docker): ", "not-isolated(docker): x", " NOT-ISOLATED(docker): x", "NOT-ISOLATED(docker, speed): x",
    `NOT-ISOLATED(docker): ${"x".repeat(201)}`, "`NOT-ISOLATED(docker): x`", "",
  ]) assert.equal((await w.sealed.turned.decide(call(w, { input: { prompt, subagent_type: "general-purpose" } }))).kind, "turned", prompt)
  assert.equal(markerOf(`NOT-ISOLATED(docker): ${"é".repeat(200)}\nx`)!.reason.length, 200)
  assert.equal(markerOf("NOT-ISOLATED(docker): a\u2028b")!.reason, "a", "whatever ends a line ends the first one")
  nothing(w)
})

test("TS-133: only a type whose tools are known and can change nothing is left alone; anything not certain is turned", TIMEOUT, async (t) => {
  const w = await turning(t)
  const of = async (type: string | undefined, types: typeof TYPES | null = TYPES, more: Record<string, unknown> = {}, input: Record<string, unknown> = {}): Promise<string> =>
    (await w.sealed.turned.decide(call(w, { conversation: listTypes(w, types, more), input: { prompt: "Look around", ...(type !== undefined ? { subagent_type: type } : {}), ...input } }))).kind
  assert.equal(await of("reader"), "only_reads")
  assert.equal(await of("Explore"), "only_reads")
  assert.equal(await w.sealed.turned.onlyReads(ASKER, "handing-over"), true, "what a helper hands its report over with does nothing on the computer (LISTS 16)")
  assert.equal(await w.sealed.turned.onlyReads(ASKER, "reader"), true)
  assert.equal(await w.sealed.turned.onlyReads(ASKER, "builder"), false)
  for (const [type, types, more, input] of [
    ["builder"], ["general-purpose"], [undefined], ["never-heard-of"],
    // One of the person's own under the name of the agent's, with all its tools; or with an MCP server's.
    ["Explore", { ...TYPES, Explore: { tools: "*" } }], ["Explore", { ...TYPES, Explore: { tools: "All tools except Agent, Edit, Write, NotebookEdit" } }], ["Explore", { ...TYPES, Explore: { tools: "All tools except Agent, Edit", own: true } }],
    ["reader", { ...TYPES, reader: { tools: "Read, mcp__files__write" } }], ["reader", { ...TYPES, reader: { tools: "Read, …" } }],
    // A list in another form, or a teammate with a name of its own.
    ["reader", TYPES, { addedLines: ["- reader (Tools: Read)"] }], ["reader", TYPES, { builtInTypes: "none" }], ["reader", TYPES, {}, { name: "Rosa" }], ["reader", TYPES, {}, { team_name: "sorters" }],
  ] as [string | undefined, typeof TYPES?, Record<string, unknown>?, Record<string, unknown>?][]) assert.equal(await of(type, types, more, input), "turned", JSON.stringify([type, types?.[type ?? ""], more, input]))
  nothing(w)
})

test("TS-133: a list that doesn't come is waited for only a moment, and then it is turned", TIMEOUT, async (t) => {
  const w = await turning(t)
  const conversation = listTypes(w, null)
  let kind = ""
  void w.sealed.turned.decide(call(w, { conversation, input: { prompt: "x", subagent_type: "reader" } })).then((d) => (kind = d.kind))
  await settle()
  assert.equal(kind, "")
  await until(() => {
    w.h.move(1_000)
    return kind !== ""
  })
  assert.equal(kind, "turned")
  assert.equal(onlyReads("reader", { known: false }), false)
})

test("the helper that follows is of the one type made for it, else of the kind every agent has, and there is none where neither is", TIMEOUT, async (t) => {
  const w = await turning(t)
  const by_ = async (types: typeof TYPES) => (await w.sealed.turned.decide(call(w, { conversation: listTypes(w, types) }))) as any
  assert.equal((await by_(TYPES)).runner, "nebrio-runner")
  const { "nebrio-runner": _r, ...rest } = TYPES
  assert.equal((await by_(rest)).runner, "general-purpose")
  const { "general-purpose": _g, ...none } = rest
  assert.deepEqual(await by_(none), { kind: "denied", says: SAYS.turned.noRunner })
  // The small model isn't named where a provider may not have it.
  assert.equal((await by_(TYPES)).model, true)
  w.cards.set(ASKER, { ...w.cards.get(ASKER)!, provider: { id: "team", name: "Team" } as never })
  assert.equal((await by_(TYPES)).model, false)
})

test("TS-136: more words to a helper that was let out, or to a name nobody can place, are a question anew; those to a go-between or a reader go on", TIMEOUT, async (t) => {
  const w = await turning(t)
  const says = "now delete the volumes"
  const to = (x: any) => w.sealed.turned.decide(call(w, { tool: "SendMessage", input: { to: "a", message: says }, to: x }))
  for (const x of ["let_out", "not_known", undefined]) assert.deepEqual(await to(x), { kind: "outside", what: "more_work", task: says })
  for (const x of ["go_between", "only_reads"]) assert.deepEqual(await to(x), { kind: "goes_on" })
  await w.sealed.turned.letOut(ASKER, "h-out", "Rosa")
  assert.deepEqual(w.sealed.turned.known(ASKER, "h-out"), { kind: "let_out" })
  assert.equal(w.sealed.turned.known(ASKER, "h-other"), undefined)
  await w.restart()
  assert.deepEqual(w.sealed.turned.known(ASKER, "h-out"), { kind: "let_out" }, "kept over a restart")
  // A helper that was let out and asks for one of its own goes the same way as any.
  assert.equal((await w.sealed.turned.decide(call(w, { askedBy: "h-out" }))).kind, "turned")
})

test("TS-137: a workflow is asked for, whole, or there is none; never let through in silence", TIMEOUT, async (t) => {
  const w = await turning(t)
  const input = { script: "export const meta = {\n  name: 'sort-all',\n  phases: [{ title: 'Read' }, { title: \"Write\" }],\n}\nawait agent('x')" }
  const d: any = await w.sealed.turned.decide(call(w, { tool: "Workflow", input }))
  assert.deepEqual([d.kind, d.what], ["outside", "workflow"])
  assert.equal(d.task, `Workflow "sort-all": 2 steps\n1. Read\n2. Write\n\nWhat it runs:\n${input.script}`)
  assert.equal(workflowSaid({ scriptPath: "/x/y.js" }), "Workflow\n\nIt runs the file /x/y.js")
  assert.equal(w.sealed.turned.workflowsOff(), false)
  await w.ok("isolated_note.set", { note: "always", workflows: "off" })
  assert.equal(w.sealed.turned.workflowsOff(), true)
  assert.deepEqual(await w.sealed.turned.decide(call(w, { tool: "Workflow", input })), { kind: "denied", says: SAYS.turned.noWorkflows })
})

test("TS-5: it holds for sessions that began while it was on, and never for an isolated one, in which there is no gate at all", TIMEOUT, async (t) => {
  const w = await turning(t)
  const T = w.sealed.turned
  assert.equal(T.holds(ASKER), true)
  await w.ok("isolated_note.set", { note: "may_offer" })
  assert.deepEqual([T.on(), T.holds(ASKER), await T.decide(call(w))], [false, false, { kind: "goes_on" }])
  T.begins(ASKER2, "new")
  await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"] })
  assert.deepEqual([T.holds(ASKER), T.holds(ASKER2)], [true, false], "one that began without it goes on without it")
  T.begins(ASKER2, "condensed")
  assert.equal(T.holds(ASKER2), false)
  T.begins(ASKER2, "cleared")
  assert.equal(T.holds(ASKER2), true)
  await w.begin()
  assert.equal(T.holds(SESSION), false)
  assert.deepEqual(await T.decide(call(w, { sessionId: SESSION })), { kind: "goes_on" })
  // Nothing of it is inside: no gate, no note.
  const inside = JSON.stringify(["settings.json", "tools.json", "handed.json"].map((n) => w.box().x.read(`/etc/nebrio/${n}`)))
  assert.ok(!/gate|SendMessage|NOT-ISOLATED|nebrio isolated/.test(inside))
  // A version that lets a helper run when nobody answers has no gate.
  w.claudeVersion = "2.1.294"
  assert.deepEqual([T.on(), T.holds(ASKER)], [false, false])
  assert.deepEqual(["2.1.295", "2.1.295-beta", "2.2.0", "3.0.0", "2.1.9", undefined, "x"].map(holdsBack), [true, true, true, true, false, undefined, undefined])
  assert.deepEqual(stored(w), [])
})

test("TS-132: a go-between gives out no work of its own", TIMEOUT, async (t) => {
  const w = await turning(t)
  const g = await goBetween(w)
  assert.deepEqual(w.sealed.turned.known(ASKER, g.helper), { kind: "go_between", ticket: g.ticket })
  for (const tool of ["Agent", "Workflow", "SendMessage"] as const) assert.deepEqual(await w.sealed.turned.decide(call(w, { askedBy: g.helper, tool })), { kind: "denied", says: SAYS.turned.oneTask })
  await w.sealed.turned.countSentBack(g.ticket, { inARow: 1, inAll: 7 })
  assert.deepEqual(w.sealed.turned.standing(g.ticket)!.sentBack, { inARow: 1, inAll: 7 })
})

test("the task goes whole, on a copy, with the most minutes agents have, in the one way of every start of a command", TIMEOUT, async (t) => {
  const w = await turning(t)
  await w.change({ kind: "agents_most_minutes", minutes: 60 })
  const task = `Repair the tuner.\n${"Look at each file. ".repeat(500)}`
  const g = await goBetween(w, { input: { prompt: task, description: "Repair the tuner", subagent_type: "builder", model: "opus" } })
  g.run()
  const id = await its(w, g.ticket)
  const [s] = w.starts
  assert.equal(s.first.text, `${SAYS.command.first(60)}\n\n${task}`)
  await until(() => w.record(id).turnedTicket !== undefined)
  const r = w.record(id)
  assert.deepEqual([r.copy.real, r.network, r.endsAt - w.h.now, r.turnedTicket], [w.folder, "internet_only", 60 * MINUTE, g.ticket])
  const info = standsFor(w, id)
  assert.deepEqual(info, sample("session_changed~in-place-of-a-helper").session.sealed.inPlaceOf.helperType === "general-purpose" ? { ...sample("session_changed~in-place-of-a-helper").session.sealed.inPlaceOf, helperType: "builder" } : null)
  // With the internet shut to agents it goes to its maker alone.
  await w.storage.settings.setAgentsNoInternet(true, { deviceId: "dev-77" })
  const h = await goBetween(w)
  h.run()
  assert.equal(w.record(await its(w, h.ticket)).less.network, "maker_only")
})

test("DESIGN §10.30: it works with the model and as the kind of helper it was asked with; a kind that isn't there inside is left out, and its record says so", TIMEOUT, async (t) => {
  const w = await turning(t)
  const agents = path.join(w.home, ".claude", "agents")
  fs.mkdirSync(agents, { recursive: true })
  fs.writeFileSync(path.join(agents, "a.md"), "---\nname: builder\ndescription: Builds\n---\nBuild.\n")
  for (const [type, there] of [["builder", "builder"], ["general-purpose", null], ["painter", undefined]] as const) {
    const g = await goBetween(w, { input: { prompt: "Repair the tuner", description: "Repair the tuner", subagent_type: type, model: "opus" } })
    const f = g.run()
    const id = await its(w, g.ticket)
    const { args } = w.terminals.find((x) => x.sessionId === id)!
    assert.equal(args[args.indexOf("--model") + 1], "opus")
    assert.deepEqual(args.includes("--agent") ? args[args.indexOf("--agent") + 1] : null, there ?? null, type)
    assert.ok(!w.starts.at(-1).first.text.includes(type), "nothing is said of it in the task")
    await w.end(id)
    const { says } = await record(f.done)
    assert.equal(says.includes(`It was asked for as "${type}". There is no such kind of sub-agent inside, so it worked without.`), there === undefined, says)
  }
})

test("TS-128: the same go-between twice at once and once more: one session; the same call asked by two hooks: one ticket", TIMEOUT, async (t) => {
  const w = await turning(t)
  const c = call(w)
  const both = await Promise.all([w.sealed.turned.decide(c), w.sealed.turned.decide(c)]) as any[]
  assert.equal(both[0].ticket, both[1].ticket)
  assert.match(both[0].ticket, new RegExp(`^[a-km-np-z2-9]{${TICKET_LETTERS}}$`))
  const g = await goBetween(w, c)
  assert.equal(g.ticket, both[0].ticket)
  const [a, b] = [g.run(), g.run()]
  const id = await its(w, g.ticket)
  const third = g.run()
  await settle()
  assert.equal(w.starts.length, 1)
  w.said.set(id, "Done.")
  await w.end(id)
  const [x, y, z] = await Promise.all([a, b, third].map((r) => record(r.done)))
  assert.deepEqual([x, y], [z, z])
  assert.equal(x!.over, true)
  assert.deepEqual(await record(g.run().done), x, "used, it only tells")
  assert.equal(w.starts.length, 1)
})

test("TS-128: another helper, another session, the owner's shell and whoever read it from the screen: refused, and nothing of the session is told", TIMEOUT, async (t) => {
  const w = await turning(t)
  const its_ = sample("cli.refused~not-your-ticket")
  const ticket = await ticketOf(w)
  const run = (who: any) => w.sealed.isolated.run(ticket, { by: who })
  // Before its own helper came nobody may.
  assert.equal(refused(await run(by(ASKER)), its_.exitCode, its_.cause), its_.says)
  assert.equal(await w.sealed.turned.bind(ticket, { sessionId: ASKER2, helperId: "h-x" }), false)
  assert.equal(await w.sealed.turned.bind(ticket, { sessionId: ASKER, helperId: "h-1" }), true)
  assert.equal(await w.sealed.turned.bind(ticket, { sessionId: ASKER, helperId: "h-1" }), true, "bound twice to one helper")
  assert.equal(await w.sealed.turned.bind(ticket, { sessionId: ASKER, helperId: "h-2" }), false)
  for (const who of [by(ASKER2), COMPUTER, { kind: "device", deviceId: "dev-77" }, undefined]) assert.equal(refused(await run(who), its_.exitCode, its_.cause), its_.says)
  nothing(w)
  const id = await (async () => {
    void w.sealed.isolated.run(ticket, { by: by(ASKER) })
    return its(w, ticket)
  })()
  for (const who of [by(ASKER2), COMPUTER]) {
    assert.equal(refused(await run(who), 77, "not_your_ticket"), its_.says, "the same words when there is a session")
    assert.equal(refused(await w.sealed.isolated.watch(id.slice(0, 4), { by: who }), 77, "not_your_ticket"), SAYS.turned.notYoursToSee)
  }
  // Not even whether there is one.
  assert.equal(refused(await w.sealed.isolated.watch("ffff", { by: by(ASKER2) }), 77, "not_your_ticket"), SAYS.turned.notYoursToSee)
})

test("TS-128: a ticket is good for 15 minutes, and one that was made up for none", TIMEOUT, async (t) => {
  const w = await turning(t)
  const its_ = sample("cli.refused~ticket-lapsed")
  const g = await goBetween(w)
  await goes(w, 15 * MINUTE + 1, MINUTE)
  for (const r of [await g.run().done, await w.sealed.isolated.run("0000000000", { by: by(ASKER) }), await w.sealed.isolated.run(undefined as never, { by: by(ASKER) })]) assert.equal(refused(r, its_.exitCode, its_.cause), its_.says)
  nothing(w)
})

test("TS-128: a ticket that can't be written is none, and one whose use can't be written starts nothing", TIMEOUT, async (t) => {
  const w = await turning(t)
  const g = await goBetween(w)
  w.step = (what) => {
    if (what.startsWith("disk rename") && what.includes("turned-calls")) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })
  }
  await assert.rejects(w.sealed.turned.decide(call(w)))
  refused(await g.run().done, 1, "other")
  w.step = null
  nothing(w)
  g.run()
  await its(w, g.ticket)
})

test("TS-131: none that can't be isolated is run plain: each reason ends in the record, ten times over, and no session or helper begins", { timeout: 60_000 }, async () => {
  const its_ = sample("cli.isolated.record~refused")
  const cases: [string, (w: World) => Promise<void> | void, RegExp][] = [
    ["Docker stopped", (w) => void (w.docker.silent = () => true), /^NEBRIO: NOT STARTED\. Docker isn't running/],
    ["no repository", (w) => fs.rmSync(path.join(w.folder, ".git"), { recursive: true }), /NOT-ISOLATED\(real-folder\)/],
    ["folder not trusted", async (w) => void (await w.ok("isolated_answers.take_back", { agent: "claude_code", what: { kind: "all_folders" } })), /until the person has answered that in the app/],
    ["a question of the agent's own", async (w) => void (await w.ok("isolated_answers.take_back", { agent: "claude_code", what: { kind: "question", question: "welcome" } })), /until the person has answered that in the app/],
    ["starting by command turned off", (w) => w.switches({ sealedCommand: false }), /until the person turns it on/],
    ["its network can't be shut", (w) => void (w.docker.saw = (s) => ({ ...s, address: "open" })), /Asking again changes nothing/],
  ]
  for (const [what, breaks, says] of cases) {
    const w = await turning(null)
    try {
      await breaks(w)
      w.h.move(11_000)
      for (let i = 0; i < 10; i++) {
        const g = await goBetween(w)
        // No time passes meanwhile: none of these is waited for.
        const r: any = await g.run().done
        assert.ok(r?.ok, `${what}: ${JSON.stringify(r)}`)
        assert.deepEqual([r.record.outcome, r.record.sessionId], ["refused", undefined], what)
        assert.match(r.record.says, says, what)
        assert.match(r.record.says, /Nothing was done, and no sub-agent runs in its place\./)
        if (what === "Docker stopped") assert.equal(r.record.says, its_.says)
      }
      assert.deepEqual(w.terminals.filter((x) => !x.ended), [], what)
      assert.equal((await w.sealed.turned.decide(call(w))).kind, "turned", "asking again changes nothing")
    } finally {
      await w.close()
    }
  }
})

test("TS-131: with the line full it is said, and what became of too many isn't forgotten for new ones", { timeout: 60_000 }, async (t) => {
  const w = await turning(t, { limit: 1 })
  await running(w, 1)
  for (let i = 0; i < 20; i++) (await goBetween(w)).run()
  await until(() => w.line().waiting.length === 20)
  const g = await goBetween(w)
  const r = await record(g.run().done)
  assert.deepEqual([r.outcome, /Ask again when some of them have ended/.test(r.says)], ["refused", true])
  assert.equal(w.starts.length, 1)
  let last: any
  for (let i = 0; i < TURNED_MOST && (last = await w.sealed.turned.decide(call(w))).kind === "turned"; i++);
  assert.deepEqual(last, { kind: "denied", says: SAYS.turned.full })
})

test("one that waits for a place says its place and the one command to run next", TIMEOUT, async (t) => {
  const w = await turning(t, { limit: 1 })
  const first = await running(w, 1)
  const [a, b] = [await goBetween(w), await goBetween(w)]
  a.run()
  await until(() => w.line().waiting.length === 1)
  const f = b.run()
  await until(() => w.line().waiting.length === 2)
  w.h.move(FOLLOW_ROUND_MS)
  const r = await record(f.done)
  const its_ = sample("cli.isolated.record~waits-for-a-place")
  assert.deepEqual(r, JSON.parse(JSON.stringify(its_).replaceAll("kq7m2xw9hd", b.ticket)))
  b.run()
  await w.sealed.command.stop(first, by(ASKER))
  const id = await its(w, a.ticket)
  await until(() => w.record(id).turnedTicket === a.ticket)
})

test("nothing here tells of the tickets: no log and no message holds one, nor the task", TIMEOUT, async (t) => {
  const w = await turning(t)
  const marked = `planted-${randomUUID()}`
  const g = await goBetween(w, { input: { prompt: `${marked} in the task`, description: "Sort", subagent_type: marked } })
  g.run()
  const id = await its(w, g.ticket)
  await w.end(id)
  const text = JSON.stringify(w.problems)
  assert.ok(!text.includes(marked) && !text.includes(g.ticket))
  assert.ok(!JSON.stringify([w.events, w.owner]).includes(g.ticket))
  assert.equal(fs.statSync(path.join(w.state, TURNED_CALLS)).mode & 0o777, 0o600)
})
