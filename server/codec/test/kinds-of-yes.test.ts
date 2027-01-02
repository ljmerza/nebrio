/**
 * Each request asks with its own kind of yes, always says for what, and only where there is something to say yes to
 * (PROTOCOL.md §4.4, §11; SAFETY.md TS-1, TS-5, TS-10, TS-65, TS-69, TS-81).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  writeAnswer, mayAskFor, requestMayAskFor, CHANGE_CONFIRMATION, REQUEST_CONFIRMATION, REQUEST_TYPES, WriteError,
  type AnswerOut, type RequestType,
} from "../src/index.ts"
import { listSamples } from "../src/testing/index.ts"
import { answered, request, sample } from "./helpers.ts"

type Obj = Record<string, any>

test("each request that needs a yes is refused with its own kind; no other kind, and never without one", () => {
  for (const [t, kind] of Object.entries(REQUEST_CONFIRMATION) as [RequestType, string][]) {
    const a = listSamples(`${t}.answer`).map((s) => sample(s.name)).find((v) => v.refused?.cause === "needs_confirmation") as Obj
    assert.equal(a.refused.confirmation.kind, kind, t)
    const write = (v: Obj) => writeAnswer(v as AnswerOut<RequestType>)
    assert.ok(write(a))
    for (const other of ["end_job", ...Object.values(REQUEST_CONFIRMATION).filter((k) => k !== kind)]) {
      const b = structuredClone(a)
      b.refused.confirmation.kind = other
      assert.throws(() => write(b), (e) => e instanceof WriteError && e.path === "$.refused.confirmation.kind", `${t} ${other}`)
    }
    delete a.refused.confirmation
    assert.throws(() => write(a), (e) => e instanceof WriteError && e.path === "$.refused.confirmation", t)
  }
})

test("§4.4: making things stricter never asks: a switch only when it is turned on, the note only for \"always\"", () => {
  const may = (v: Obj) => requestMayAskFor(request(v), REQUEST_CONFIRMATION[v.type as keyof typeof REQUEST_CONFIRMATION])
  assert.equal(may({ ...sample("agent.update.switch.request"), on: true }), true)
  assert.equal(may({ ...sample("agent.update.switch.request"), on: false }), false)
  // Its own updater is a setting of the agent's: changed only after the exact change was shown, either way.
  for (const on of [true, false]) assert.equal(may({ ...sample("agent.update.own.request"), on }), true)
  for (const [note, yes] of [["always", true], ["may_offer", false], ["not_told", false]] as const) assert.equal(may({ type: "isolated_note.set", requestId: "r", note }), yes, note)
})

describe("TS-65, TS-69, TS-81: a yes is the request's own, and only where there is something to say yes to", () => {
  const yes = (kind: string) => ({ refused: { cause: "needs_confirmation", says: "x", retry: "no", confirmation: { id: "cf", kind, says: "x", expiresAt: 1 } } })
  const asks = async (v: Obj, kind: string) => {
    const may = requestMayAskFor(request(v), kind)
    const { reply, problems } = await answered(v, yes(kind))
    // What the type alone forbids never leaves, whatever the handler thinks.
    assert.equal(reply.refused.cause, mayAskFor(v.type, kind) ? "needs_confirmation" : "server_broke")
    assert.deepEqual(problems.map((p) => (p as Obj).path), mayAskFor(v.type, kind) ? [] : ["$.refused.confirmation.kind"])
    assert.ok(!may || mayAskFor(v.type, kind))
    return may
  }
  const change = (c: Obj) => ({ type: "isolated_choices.change", requestId: "r", basedOn: "ch-7", change: c })

  test("push_work and discard_copies", async () => {
    assert.equal(REQUEST_CONFIRMATION["sealed.work.push"], "push_work")
    assert.equal(REQUEST_CONFIRMATION["sealed.kept.discard"], "discard_copies")
    assert.equal(await asks(sample("sealed.work.push.request"), "push_work"), true)
    for (const other of ["bring_work", "discard_copies", "discard_work", "sealed_start"]) assert.equal(await asks(sample("sealed.work.push.request"), other), false, other)
    assert.equal(await asks(sample("sealed.kept.discard.request"), "discard_copies"), true)
    assert.equal(await asks(sample("sealed.kept.discard.request"), "discard_work"), false)
    // "Packages need no yes: they are fetched again."
    assert.equal(await asks(sample("sealed.kept.discard.request~packages"), "discard_copies"), false)
  })
  test("isolated_internet_on: only for turning that switch on, and it for no other kind", async () => {
    const to = (setting: string, on: boolean) => ({ type: "settings.change", requestId: "r", setting, on })
    assert.equal(await asks(to("isolated_internet", true), "isolated_internet_on"), true)
    assert.equal(await asks(to("isolated_internet", false), "isolated_internet_on"), false)
    assert.equal(await asks(to("sealed", true), "isolated_internet_on"), false)
    assert.equal(await asks(to("isolated_internet", true), "sealed_on"), false)
    assert.equal(await asks(sample("session.start.request~no-internet"), "isolated_internet_on"), false)
  })
  test("a change of the choices asks as its kind does; what gives agents nothing never asks (§4.4)", async () => {
    const what = { network: "internet_only", readFolders: [] }
    const table: [Obj, string | undefined][] = [
      [{ kind: "put_preset", presetId: "p", name: "P", what, agentsMay: true }, "isolated_wider"],
      [{ kind: "put_preset", presetId: "p", name: "P", what, agentsMay: false }, undefined],
      [{ kind: "remove_preset", presetId: "p" }, undefined],
      [{ kind: "put_list", listId: "l", name: "L", places: [], agentsMay: true }, "isolated_wider"],
      // Not for agents itself, but a preset of theirs may name it.
      [{ kind: "put_list", listId: "l", name: "L", places: ["docs.python.org"], agentsMay: false }, "isolated_wider"],
      [{ kind: "remove_list", listId: "packages" }, "isolated_wider"],
      [{ kind: "agents_most_minutes", minutes: 60 }, "isolated_wider"],
      [{ kind: "old_copies", days: 14 }, "discard_copies"],
      [{ kind: "old_copies" }, undefined],
    ]
    for (const [c, own] of table) for (const kind of ["isolated_wider", "discard_copies"]) assert.equal(await asks(change(c), kind), kind === own, `${JSON.stringify(c)} ${kind}`)
    assert.deepEqual(new Set(table.map(([c]) => c.kind)), new Set(Object.keys(CHANGE_CONFIRMATION)))
  })
  test("sealed_places: only for a start that names a place by itself", async () => {
    for (const [name, of] of [["session.start.request~places", (v: Obj) => v.sealed], ["schedule.put.request~start-places", (v: Obj) => v.what.sealed]] as const) {
      const v = sample(name)
      of(v).less.places = { lists: ["packages"], names: ["docs.python.org"] }
      assert.equal(await asks(v, "sealed_places"), true, name)
      assert.equal(await asks(v, "sealed_start"), true, name)
      of(v).less.places.names = []
      assert.equal(await asks(v, "sealed_places"), false, name)
      assert.equal(await asks(v, "sealed_start"), true, name)
    }
    assert.equal(await asks(sample("session.start.request~sealed"), "sealed_places"), false)
    assert.equal(await asks(sample("schedule.put.request"), "sealed_places"), false)
  })
  test("§10.2: a schedule started again asks for what schedule.put asks for; one that is paused asks for nothing", async () => {
    const again = sample("schedule.pause.request~with-yes")
    for (const kind of ["sealed_home_network", "sealed_places", "sealed_start", "sealed_write_folder"]) {
      assert.equal(await asks(again, kind), true, kind)
      assert.equal(await asks({ ...again, paused: true }, kind), false, kind)
    }
  })
  test("no other request asks for one of these", () => {
    const where = (kind: string) => REQUEST_TYPES.filter((t) => mayAskFor(t, kind)).sort()
    assert.deepEqual(where("sealed_places"), ["schedule.pause", "schedule.put", "session.start"])
    assert.deepEqual(where("isolated_wider"), ["isolated_choices.change"])
    assert.deepEqual(where("push_work"), ["sealed.work.push"])
    assert.deepEqual(where("discard_copies"), ["isolated_choices.change", "sealed.kept.discard"])
    for (const kind of ["discard_copies", "isolated_wider", "push_work", "sealed_places"]) {
      const a = sample("accounts.use.answer~needs-confirmation")
      a.refused.confirmation.kind = kind
      for (const to of ["sealed.work.bring", "session.end", "session.pick_up"]) {
        assert.throws(() => writeAnswer({ ...a, to } as unknown as AnswerOut<RequestType>), (e) => e instanceof WriteError && e.path === "$.refused.confirmation.kind", `${to} ${kind}`)
      }
    }
  })
  test("needs_confirmation always says for what", async () => {
    const { reply } = await answered(sample("isolated_choices.change.request"), { refused: { cause: "needs_confirmation", says: "x", retry: "no" } })
    assert.equal(reply.refused.cause, "server_broke")
  })
})

