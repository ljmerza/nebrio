/**
 * Every card of the contract (`session_changed~*`), made here from what the watcher would know: what its sources say goes in, and the
 * card comes out as the sample has it, to the letter.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { SessionMove, SessionSummary } from "../../codec/src/index.ts"
import { listSamples, loadSample } from "../../codec/src/testing/index.ts"
import type { Decided } from "../src/decide.ts"
import type { AgentKind, Said } from "../src/ports.ts"
import { NAMELESS } from "../src/says.ts"
import type { Parts } from "../src/sessions.ts"
import { buildSummary, cautionOf, nameOf, type SummaryInput } from "../src/summary.ts"

type Any = any

/** The agent's own word for each of ours, as its files have it. */
const MODES: Record<string, Record<string, string>> = {
  claude_code: { ask: "default", plan_first: "plan", accept_edits: "acceptEdits", own_judgement: "auto", refuse_unasked: "dontAsk", skip_asking: "bypassPermissions" },
  codex: { ask: "untrusted/workspace-write", accept_edits: "on-request/workspace-write", refuse_unasked: "never/workspace-write", skip_asking: "never/danger-full-access" },
}

function decidedOf(s: Any): Decided {
  const { state, menu, turn } = s
  const turnStartedAt = turn?.startedAt
  if (state.kind === "asks_you") {
    if (state.by === "question_in_words") return { kind: "asks_you", by: "question_in_words", ...(state.question ? { question: state.question.text } : {}), turnOpen: false }
    if (state.by === "menu") return { kind: "asks_you", by: "menu", menu: menu?.kind === "unreadable" ? "unreadable" : menu, turnOpen: turn !== undefined, turnStartedAt }
    return { kind: "asks_you", by: "ask", turnOpen: turn !== undefined, turnStartedAt }
  }
  if (state.kind === "at_rest") return { kind: "at_rest", outcome: state.outcome, ...(state.failure ? { failure: state.failure.text } : {}) }
  return { kind: "under_way", because: state.because, turnStartedAt }
}

/** What the watcher has when that card is right. */
function inputOf(s: Any): SummaryInput {
  const agent = s.agent as AgentKind
  const commands = s.backgroundCommands as SessionSummary["backgroundCommands"]
  const said: Said = {
    at: { agent, sessionId: s.id, path: "/x" },
    folder: s.project.folder,
    turn: { kind: "none" },
    open: [], helpers: [], workflows: [], queued: [],
    backgroundCommands: Array.from({ length: commands.running + commands.cantTell }, (_, i) => ({ id: `b${i}`, command: "npm run stall" })),
    stirredAt: s.stirredAt,
  }
  const mode = MODES[agent]?.[s.caution]
  if (mode) said.mode = mode
  if (s.name.source === "given" || s.name.source === "agent") said.title = { text: s.name.text.text, source: s.name.source }
  if (s.name.source === "first_message") said.firstMessage = s.name.text.text
  if (s.name.source === "command") said.openedWith = s.name.text.text
  if (s.model) said.model = s.model.id
  if (s.effort) said.effort = s.effort
  if (s.lastWords) said.lastWords = { text: s.lastWords.text }
  if (s.lastReadableAt !== undefined) said.lastReadableAt = s.lastReadableAt
  const parts: Partial<Parts> = { asks: s.asks, queue: s.queue, refusedCalls: s.refusedCalls, provider: s.provider }
  for (const k of ["canEditQueued", "goOnSwitch", "modelFrom", "sealed", "stop"] as const) if (s[k] !== undefined) (parts as Any)[k] = s[k]
  if (!mode) parts.caution = s.caution
  const i: SummaryInput = {
    id: s.id, agent, said, parts, decided: decidedOf(s), place: s.place, folder: s.project.folder, shortId: s.shortId, folderAccess: s.project.folderAccess,
    alive: commands.cantTell === 0, stirredAt: s.stirredAt, agentBehind: s.agentBehind, now: s.stirredAt + 1_000,
  }
  if (s.turn) i.turn = s.turn
  const job = /claude attach ([\w-]+) and/.exec(s.howToStop ?? "")
  if (job) i.jobId = job[1]
  for (const k of ["account", "agentSeconds", "awaited", "cameFrom", "pendingName", "pullRequests", "repo", "startedAt", "startedBy", "callsOut", "over", "waitsSince", "workingWord"] as const) if (s[k] !== undefined) (i as Any)[k] = s[k]
  if (s.continuedAs) i.continuedAs = s.continuedAs as SessionMove
  return i
}

/** Cards with a word nobody here knows, and those with words that are only read: the reader has to bear them, no source of ours makes them. */
const FROM_LATER = /~(another-server-|unknown-|allow-blocked-unknown|awaited-unknown)/

for (const { name } of listSamples("session_changed")) {
  if (FROM_LATER.test(name)) continue
  test(name, () => {
    const s = (loadSample(name).value as Any).session
    // Said only beside `places` (contract/ts/reach.ts); some samples have an empty one elsewhere.
    if (s.sealed?.less?.network !== "places") delete s.sealed?.mayReach
    assert.deepEqual(buildSummary(inputOf(s)), s)
  })
}

test("TS-162: one that gave way rests with its queue, and what does anything is never said to have given way", () => {
  const s = (loadSample("session_changed~gave-way").value as Any).session
  const queue = [{ id: "q1", text: { text: "And the altos", cut: false, covered: false, cleaned: false }, at: 1 }]
  const parts = { ...inputOf(s).parts, queue } as never
  const rests = buildSummary({ ...inputOf(s), parts })
  assert.deepEqual([rests.sealed?.overBecause, (rests.state as Any).kind, rests.queue.length], ["gave_way", "at_rest", 1])
  const busy = (["helpers", "isolated", "main", "set_going", "watching"] as const).map((because): Decided => ({ kind: "under_way", because }))
  const doing: Decided[] = [...busy, { kind: "asks_you", by: "ask", turnOpen: true }, { kind: "asks_you", by: "question_in_words", turnOpen: false }]
  for (const decided of doing) for (const alive of [true, false]) {
    const now = buildSummary({ ...inputOf(s), parts, alive, decided })
    // Isolated it still is, with its queue: only the end isn't said.
    assert.deepEqual([(now.state as Any).kind, now.sealed?.network, now.sealed && "overBecause" in now.sealed, now.queue.length], [decided.kind, s.sealed.network, false, 1], `${JSON.stringify(decided)} ${alive}`)
  }
})
test("TS-158: a room that doesn't agree with itself, or isn't whole, costs only itself", () => {
  const s = (loadSample("session_changed~room-near-its-limit").value as Any).session
  for (const bad of ["lots", {}, { ...s.sealed.room, disk: { kind: "up_to", gb: -1 } }, { ...s.sealed.room, usedBytes: "9" }]) {
    const got = buildSummary({ ...inputOf(s), parts: { ...inputOf(s).parts, sealed: { ...s.sealed, room: bad } } as never })
    assert.equal(got.sealed?.room, undefined, JSON.stringify(bad))
    assert.equal(got.sealed?.network, s.sealed.network)
  }
})

test("an isolated session asks nothing, and its card says so also when nobody has said it since the server started, whatever its conversation tells; what was seen in its terminal counts", () => {
  for (const { name, value } of listSamples("session_changed").map(({ name }) => ({ name, value: (loadSample(name).value as Any).session }))) {
    if (FROM_LATER.test(name) || !value.sealed) continue
    const i = inputOf(value)
    delete i.parts.caution
    for (const mode of [undefined, "default", "manual"]) {
      if (mode === undefined) delete i.said!.mode
      else i.said!.mode = mode
      assert.equal(buildSummary(i).caution, "skip_asking", `${name} ${mode}`)
    }
    assert.equal(buildSummary({ ...i, parts: { ...i.parts, caution: "accept_edits" } }).caution, "accept_edits")
  }
})

test("V-1: a name the person gave stands above a title the agent made, wherever each is written down; of two of one kind the conversation's", () => {
  const [ours, theirs] = [{ text: "Prune the medlars" }, { text: "Tree care session" }]
  const name = (title: object, otherName: object) => {
    const n = nameOf({ said: { title } as never, otherName: otherName as never })
    return [n.text.text, n.source]
  }
  const [given, agent] = [{ source: "given" }, { source: "agent" }]
  assert.deepEqual(name({ ...theirs, ...agent }, { ...ours, ...given }), [ours.text, "given"])
  assert.deepEqual(name({ ...ours, ...given }, { ...theirs, ...agent }), [ours.text, "given"])
  assert.deepEqual(name({ ...ours, ...given }, { ...theirs, ...given }), [ours.text, "given"])
  assert.deepEqual(name({ ...ours, ...agent }, { ...theirs, ...agent }), [ours.text, "agent"])
  assert.deepEqual(name({ ...theirs, ...agent }, { text: "  ", ...given }), [theirs.text, "agent"])
})

test("a conversation without a name has one of ours", () => {
  assert.equal(NAMELESS.session, "Unnamed conversation")
})

test("recorded: Codex that reads only and asks on request asks for any write; in the workspace it edits; what isn't known is the most careful", () => {
  const words = ["read-only/on-request", "on-request/workspace-write", "never/read-only", "never/danger-full-access", "something-new", undefined]
  assert.deepEqual(words.map((m) => cautionOf("codex", m)), ["ask", "accept_edits", "refuse_unasked", "skip_asking", "ask", "ask"])
})

test("a model's id is whole on a card or not there: one that was cut would be another model's", () => {
  const sample = inputOf((loadSample("session_changed~gave-way").value as Any).session)
  const withModel = (id: string) => buildSummary({ ...sample, said: { ...sample.said!, model: id } }).model
  const long = `made-up/${"m".repeat(192)}`
  assert.deepEqual(withModel(long), { id: long, label: long.slice(0, 120) })
  assert.equal(withModel(`${long}x`), undefined)
})
