/**
 * "Ask again for exactly the same and it goes through" (`hooks/gate.ts`), with the fake agent: two helpers of different kinds from one answer, while
 * their own files say nothing yet. What the refusal promises is what then happens, with another call in between too.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { setUp, ID, results } from "../../../test/agents/claude/set-up.ts"
import type { Step } from "../../../test/agents/play.ts"
import { NOT_PLACED } from "../src/hooks/gate.ts"
import type { Decided, HeldCall } from "../src/ports.ts"
import { HOOK_KEY, makeRig } from "./helpers/rig.ts"
import { FakeTurned } from "./helpers/turned.ts"
import { until } from "./helpers/world.ts"

const TICKET = "k3v9q2m7xa"
const command = (what: string): Step => ({ tool: "Bash", input: { command: what, description: "Look" }, output: `ran: ${what}` })
/** Both decided before either starts, as when an agent asks for two helpers in one breath. */
const both = (all: Record<string, Decided>) => {
  const open: (() => void)[] = []
  return (c: HeldCall) => new Promise<Decided>((done) => {
    open.push(() => done(all[String(c.input.prompt)]!))
    if (open.length === Object.keys(all).length) for (const go of open) go()
  })
}

test("the fake agent's helper is refused once for each thing it asks for, and gets it when it asks for the same again", { timeout: 60_000 }, async (t) => {
  const turned = new FakeTurned()
  turned.held.add(ID)
  turned.stands(TICKET, { over: true, record: "It is done." })
  turned.next = both({ "Read the ledger.": { kind: "only_reads" }, "Mend the gate.": { kind: "turned", ticket: TICKET, runner: "general-purpose", model: false } })
  const rig = await makeRig({ turned: { port: turned, program: () => "/bin/true" }, hooks: { key: HOOK_KEY, claudeVersion: () => "2.1.345" } })
  t.after(() => rig.close())
  rig.sessions.add(ID)
  const asks = ["ls ledger", "ls barn", "ls ledger", "ls barn", "ls ledger"]
  const s = await setUp(t, {
    helperFilesLate: "files", goBetweenWaits: "mends",
    turns: [{ steps: [{ atOnce: [
      [{ helper: { description: "Read", prompt: "Read the ledger.", steps: [{ until: "both-there" }, ...asks.map(command), { until: "read" }, { say: "Read." }] } }],
      [{ helper: { description: "Mend", prompt: "Mend the gate.", steps: [{ say: "Mended." }] } }],
    ] }, { say: "Both are through." }] }],
  })
  fs.writeFileSync(path.join(s.config, "settings.json"), JSON.stringify(rig.server.desk.claudeSettings()))
  const run = s.cli(["-p", "--session-id", ID, "go"])
  await s.agent.reached("mends")
  await until(() => s.helpers().length === 2)
  s.agent.open("both-there")
  await s.agent.reached("read")
  s.agent.open("files")
  const reader = () => s.helpers().find((h) => h.meta.description === "Read")!.lines
  const heard = () => results(reader(), "Bash").map((l) => l?.message.content[0].content)
  // The file is written line by line: whole once each call has its answer.
  await until(() => heard().length === asks.length && heard().every((r) => r !== undefined))
  const got = heard()
  assert.deepEqual(got, [NOT_PLACED, NOT_PLACED, "ran: ls ledger", "ran: ls barn", "ran: ls ledger"])
  for (const gate of ["read", "mends"]) s.agent.open(gate)
  assert.match((await run).stdout, /Both are through\./)
})
