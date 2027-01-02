/**
 * Every request of Codex's by itself, without a server: what the person is asked, and what Codex is told for each thing they can say.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mapRequest, type MappedAsk } from "../src/codex/asks.ts"
import type { AgentReply } from "../src/ports.ts"

const NONE = { item: () => undefined }
const read = (method: string, params: Record<string, unknown>, item?: Record<string, unknown>): MappedAsk | undefined => mapRequest({ id: 7, method, params: { threadId: "t", ...params } }, item ? { item: () => item } : NONE)
/** The answers to: yes, always, no with words, no, stop, and answers to questions. */
function all(m: MappedAsk | undefined): unknown[] {
  const replies: AgentReply[] = [{ kind: "allow" }, { kind: "allow_always" }, { kind: "refuse", words: "Not yet." }, { kind: "refuse" }, { kind: "cancel" }, { kind: "answers", answers: { x: ["y"] } }]
  return replies.map((r) => m!.answer(r))
}
const decided = (...words: unknown[]) => words.map((decision) => ({ decision }))

test("a command: what Codex is told for each reply, and how a lasting yes is worded from what it offers", () => {
  const ask = (o: Record<string, unknown> = {}) => read("item/commandExecution/requestApproval", { itemId: "c1", command: "prune oak", cwd: "/w/orchard", ...o })
  assert.deepEqual(ask()!.body, { kind: "run", command: "prune oak", folder: "/w/orchard" })
  assert.deepEqual(all(ask()), decided("accept", "acceptForSession", "decline", "decline", "cancel", "decline"))
  const always = (o: Record<string, unknown>) => (ask(o)!.answer({ kind: "allow_always" }) as { decision: unknown }).decision
  const rule = (...w: string[]) => ({ acceptWithExecpolicyAmendment: { execpolicy_amendment: w } })
  assert.deepEqual(always({ availableDecisions: ["accept", "acceptForSession", rule("prune")] }), "acceptForSession")
  assert.deepEqual(always({ availableDecisions: ["accept", rule("prune")], proposedExecpolicyAmendment: ["saw"] }), rule("prune"))
  assert.deepEqual(always({ availableDecisions: ["accept"], proposedExecpolicyAmendment: ["saw"] }), rule("saw"))
  for (const odd of [undefined, [], ["saw", 1], "saw"]) assert.equal(always({ availableDecisions: ["accept"], proposedExecpolicyAmendment: odd }), "accept")
  assert.equal(ask()!.wordsAfterRefusal({ kind: "refuse", words: "Not yet." }), "Not yet.")
  assert.equal(ask()!.wordsAfterRefusal({ kind: "refuse", words: " " }), undefined)
  assert.equal(ask({ approvalId: "a2" })!.callId, "c1/a2")
  assert.deepEqual(read("item/commandExecution/requestApproval", { itemId: "c1" }, { command: "from its item" })!.body, { kind: "run", command: "from its item" })
  assert.equal(ask({ kind: "somethingNewer" }), undefined)
  assert.equal(ask({ command: "" }), undefined)
})

test("more rights are told whole or not asked at all", () => {
  const perm = (permissions: unknown) => read("item/permissions/requestApproval", { itemId: "p1", permissions })
  const wide = { network: { enabled: true }, fileSystem: { read: ["/w/a"], write: ["/w/b", "/w/c"], entries: [{ access: "deny", path: { path: "/w/d" } }, { access: "write", path: "/w/e" }] } }
  assert.deepEqual(perm(wide)!.body, { kind: "rights", what: "network access; reading /w/a; writing /w/b, /w/c; deny /w/d; write /w/e" })
  const none = { permissions: {}, scope: "turn" }
  assert.deepEqual(all(perm(wide)), [{ permissions: wide, scope: "turn" }, { permissions: wide, scope: "session" }, none, none, none, none])
  for (const odd of [undefined, {}, { network: { enabled: false } }, { fileSystem: { entries: [{ access: "write" }] } }, { fileSystem: { read: ["/w/a"], entries: ["/"] } }, { somethingNewer: true }]) assert.equal(perm(odd), undefined, JSON.stringify(odd))
  const run = (additionalPermissions: unknown) => read("item/commandExecution/requestApproval", { itemId: "c", command: "graft", additionalPermissions })
  assert.deepEqual(run({ network: { enabled: true } })!.body, { kind: "rights", what: "network access, to run: graft" })
  assert.equal(run({ somethingNewer: 1 }), undefined)
})

test("a change of files: moved, removed, and a whole folder opened for writing", () => {
  const ask = (o: Record<string, unknown>, changes: unknown) => read("item/fileChange/requestApproval", { itemId: "e", ...o }, { changes })!
  const changes = [{ path: "a", kind: { type: "update", move_path: "b" }, diff: "-x\n+y" }, { path: "c", kind: { type: "delete" } }, 5]
  assert.deepEqual(ask({ reason: "Tidy" }, changes).body, { kind: "edit", changes: [{ path: "a", diff: "(moved to b)\n-x\n+y" }, { path: "c", diff: "(the file is removed)" }], reason: "Tidy" })
  assert.deepEqual(ask({ grantRoot: "/w" }, changes).body, { kind: "rights", what: "writing under /w, starting with a, c" })
  assert.deepEqual(all(ask({}, changes)), decided("accept", "acceptForSession", "decline", "decline", "cancel", "decline"))
})

test("the older requests take the person's words with the no", () => {
  const old = read("execCommandApproval", { threadId: undefined, conversationId: "t", callId: "o", command: ["echo", "it's", "ripe"], cwd: "/w" })
  assert.deepEqual(old!.body, { kind: "run", command: `echo 'it'\\''s' ripe`, folder: "/w" })
  const denied = (rejection: string) => ({ denied: { rejection } })
  assert.deepEqual(all(old), decided("approved", "approved_for_session", denied("Not yet."), denied("The person said no."), "abort", denied("The person said no.")))
  assert.equal(old!.wordsAfterRefusal({ kind: "refuse", words: "Not yet." }), undefined)
  const patch = (fileChanges: unknown) => read("applyPatchApproval", { callId: "o", fileChanges })
  assert.deepEqual(patch({ a: { type: "delete", content: "x\ny" }, b: { type: "update", unified_diff: "-1", move_path: "c" } })!.body, { kind: "edit", changes: [{ path: "a", diff: "-x\n-y" }, { path: "b", diff: "(moved to c)\n-1" }] })
  assert.equal(patch({ a: { type: "somethingNewer" } }), undefined)
})

const form = (properties: Record<string, unknown>, required: string[] = []) => read("mcpServer/elicitation/request", { serverName: "nursery", mode: "form", message: "Order trees", requestedSchema: { type: "object", properties, required } })
const filled = (m: MappedAsk | undefined, answers: Record<string, string[]>) => m!.answer({ kind: "answers", answers }) as { action: string; content: unknown }

test("an MCP server's form: every type of field there is, asked and read", () => {
  const m = form({
    colours: { type: "array", items: { type: "string", enum: ["red", "gold"] } },
    count: { type: "integer", title: "How many" },
    height: { type: "number" },
    kind: { type: "string", enum: ["mal", "pyr"], enumNames: ["Apple", "Pear"] },
    label: { type: "string", description: "What stands on the label" },
    paid: { type: "boolean" },
    planted: { type: "string", oneOf: [{ const: "s", title: "Spring" }, { const: "a", title: "Autumn" }] },
    token: { type: "string" },
    where: { type: "array", items: { anyOf: [{ const: "n", title: "North" }, { const: "w", title: "West" }] } },
  }, ["count"])
  assert.ok(m?.body.kind === "question")
  const picks = (...labels: string[]) => ({ options: labels.map((label) => ({ label })) })
  assert.deepEqual(m.body.questions.map(({ header, id, question, ...how }) => [header === "nursery" && id, question, how]), [
    ["colours", "Order trees\n\ncolours", { ...picks("red", "gold"), multiple: true }], ["count", "How many", { freeWords: true }], ["height", "height", { freeWords: true }], ["kind", "kind", picks("Apple", "Pear")],
    ["label", "What stands on the label", { freeWords: true }], ["paid", "paid", picks("Yes", "No")], ["planted", "planted", picks("Spring", "Autumn")], ["token", "token", { freeWords: true, secret: true }],
    ["where", "where", { ...picks("North", "West"), multiple: true }],
  ])
  const whole = { colours: ["gold", "red"], count: ["3"], height: ["1.5"], kind: ["Pear"], label: ["two", "lines"], paid: ["No"], planted: ["Spring"], token: ["t"], where: ["West"] }
  assert.deepEqual(filled(m, whole), { action: "accept", _meta: null, content: { colours: ["gold", "red"], count: 3, height: 1.5, kind: "pyr", label: "two\nlines", paid: false, planted: "s", token: "t", where: ["w"] } })
  assert.deepEqual(filled(m, { count: ["0"], label: [""], colours: [] }).content, { count: 0 }, "what is left empty isn't in it")
  for (const bad of [{}, { count: [] }, { count: [" "] }, { count: ["1.5"] }, { count: ["many"] }, { count: ["1"], height: ["Infinity"] }, { count: ["1"], kind: ["pyr"] }, { count: ["1"], paid: ["yes"] }, { count: ["1"], where: ["West", "South"] }]) assert.equal(filled(m, bad as Record<string, string[]>).action, "decline", JSON.stringify(bad))
  assert.deepEqual(["cancel", "refuse", "allow"].map((kind) => (m.answer({ kind } as AgentReply) as { action: string }).action), ["cancel", "decline", "decline"])
})

test("a form that can't be asked whole is left alone; an empty one is a yes or a no", () => {
  for (const odd of [{ type: "object" }, { type: "string", enum: [] }, { type: "string", oneOf: [{ const: "a", title: "Same" }, { const: "b", title: "Same" }] }, { type: "array" }, 5]) assert.equal(form({ odd }), undefined, JSON.stringify(odd))
  assert.equal(form(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`tree${i}`, { type: "string" }]))), undefined)
  const empty = form({})
  assert.deepEqual(empty!.body, { kind: "tool_server", server: "nursery", message: "Order trees" })
  assert.deepEqual(empty!.answer({ kind: "allow" }), { action: "accept", content: {}, _meta: null })
})

test("a request without its thread, of a name nobody knows or a name every object has is no ask", () => {
  assert.equal(mapRequest({ id: 1, method: "execCommandApproval", params: { callId: "c", command: ["ls"] } }, NONE), undefined)
  for (const m of ["constructor", "item/timeMachine/requestApproval"]) assert.equal(read(m, { itemId: "x" }), undefined)
})
