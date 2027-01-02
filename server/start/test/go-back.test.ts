import assert from "node:assert/strict"
import { test } from "node:test"
import { ConversationReader, WentBack } from "../../conversations/src/index.ts"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { refused, sample } from "./kit/samples.ts"
import { begin, refusal, talked, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const SAID = ["Draw a map", "Add the river", "Fix the page\nbreaks and run the slow tests", "Now the bridge"]

async function entry(w: Bench, id: string, words: string): Promise<string> {
  const reader = new ConversationReader(w.watcher.get(id)!.at!, { keepEntries: true })
  await reader.readOnce()
  const e = reader.deriver.entries().find((x) => x.kind === "person" && x.text === words)
  reader.stop()
  return e!.id
}

test("VS-25: told beforehand what stops and that files keep their changes, then back to before that message, whose words come back", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), ...SAID)
  const entryId = await entry(w, s.id, SAID[2]!)
  const p = await w.app.ask("session.go_back.preview", { sessionId: s.id, entryId })
  assert.deepEqual(p.ok, { willStop: [], filesKeepChanges: true })
  assert.deepEqual(Object.keys(p.ok).sort(), Object.keys(sample("session.go_back.preview.answer").ok).sort())
  assert.equal(w.control.heard("command").length, 0, "telling types nothing")
  const a = await w.app.yes("session.go_back", { sessionId: s.id, entryId })
  assert.deepEqual([a.asked[0].kind, a.asked[0].short, a.asked[0].says], ["go_back", SAYS.goBackShort, SAYS.goBackSays([])])
  assert.deepEqual(a.ok, { sessionId: s.id, text: SAID[2], attachments: [], bothRemain: false })
  assert.equal(w.control.heard("rewound")[0]!.rewound.to, 2)
  await until(() => {
    const now = w.terminals.get(s.terminalId)!.screen
    return now.kind === "box" && now.words === undefined
  }, "an empty box")
})

test("a running turn is named in the question and stopped after the yes; nothing before", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), ...SAID)
  const entryId = await entry(w, s.id, SAID[1]!)
  w.control.tell(s.pid, { do: "work", on: true })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).working, "it to work")
  const [turn, helper] = sample("session.go_back.preview.answer").ok.willStop
  assert.deepEqual((await w.app.ask("session.go_back.preview", { sessionId: s.id, entryId })).ok.willStop, [turn])
  assert.equal(SAYS.helpers(1), helper)
  const r = refusal(await w.app.ask("session.go_back", { sessionId: s.id, entryId }))
  assert.equal(r.confirmation.says, SAYS.goBackSays([turn]))
  assert.equal(w.control.heard("interrupted").length, 0)
  assert.ok((await w.app.yes("session.go_back", { sessionId: s.id, entryId })).ok)
  assert.equal(w.control.heard("interrupted").length, 1)
})

test("session.go_back: every no, and no key pressed", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), ...SAID.slice(0, 2))
  const no = async (entryId: string, cause: string, says: string): Promise<void> => {
    for (const type of ["session.go_back.preview", "session.go_back"]) {
      const r = refusal(await w.app.ask(type, { sessionId: s.id, entryId }))
      assert.deepEqual([r.cause, r.says], [cause, says])
    }
  }
  await no("e-none", "invalid", SAYS.noSuchMessage)
  await no(await entry(w, s.id, SAID[0]!), "invalid", SAYS.firstMessage)
  const entryId = await entry(w, s.id, SAID[1]!)
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  assert.equal(refusal(await w.app.yes("session.go_back", { sessionId: s.id, entryId })).says, SAYS.answerFirst)
  w.control.tell(s.pid, { do: "close" })
  w.control.tell(s.pid, { do: "words", text: "a draft" })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).words, "the draft")
  assert.equal(refusal(await w.app.yes("session.go_back", { sessionId: s.id, entryId })).says, SAYS.wordsInBox)
  assert.equal(w.control.heard("rewound").length, 0)
  const codex = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  const want = refused("session.go_back.answer~codex")
  const c = refusal(await w.app.ask("session.go_back", { sessionId: codex, entryId: "e-1" }))
  assert.deepEqual([c.cause, c.says], [want.cause, want.says])
})

test("a list that isn't as expected is left without choosing: never back to another message", LIMIT, async (t) => {
  const w = await world(t, { options: { timing: { commandMs: 800 } } })
  const s = await talked(w, await begin(w), ...SAID)
  const entryId = await entry(w, s.id, SAID[2]!)
  // The terminal's own list has one message more than was read.
  w.control.tell(s.pid, { do: "unwritten", text: "Something else" })
  const r = refusal(await w.app.yes("session.go_back", { sessionId: s.id, entryId }))
  assert.deepEqual([r.cause, r.says], ["busy", SAYS.notSeen])
  assert.equal(w.control.heard("rewound").length, 0)
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "box", "the list to be left")
})

test("DECISIONS 18: every reading of the file takes the messages out at once, though the file doesn't say it; the next prompt changes nothing of that", LIMIT, async (t) => {
  const wentBack = new WentBack()
  const w = await world(t, { options: { wentBack } })
  const s = await talked(w, await begin(w), ...SAID)
  const changes: string[] = []
  const reader = new ConversationReader(w.watcher.get(s.id)!.at!, { keepEntries: true, wentBack, changed: (ops) => void changes.push(...ops.filter((o) => o.op === "remove").map((o) => o.id)) })
  t.after(() => reader.stop())
  await reader.start()
  const people = (r: ConversationReader) => r.deriver.entries().filter((e) => e.kind === "person").map((e) => (e.kind === "person" ? e.text : ""))
  const events = (r: ConversationReader) => r.deriver.entries().filter((e) => e.kind === "event" && e.what === "went_back_here").length
  const entryId = await entry(w, s.id, SAID[2]!)
  await w.app.yes("session.go_back", { sessionId: s.id, entryId })
  assert.ok(changes.includes(entryId), "told as removed at once")
  assert.deepEqual([people(reader), events(reader)], [SAID.slice(0, 2), 1])
  const fresh = new ConversationReader(w.watcher.get(s.id)!.at!, { keepEntries: true, wentBack })
  await fresh.readOnce()
  fresh.stop()
  assert.deepEqual([people(fresh), events(fresh)], [SAID.slice(0, 2), 1], "a reading from the start says the same")
  // Again, without a word in between: one row up from the present, for what was taken back before isn't in the agent's list any more.
  await w.app.yes("session.go_back", { sessionId: s.id, entryId: await entry(w, s.id, SAID[1]!) })
  assert.deepEqual(w.control.heard("rewound").length, 2)
  assert.deepEqual(people(reader), SAID.slice(0, 1))
  await talked(w, s, "Another way")
  await until(() => people(reader).includes("Another way"), "the next prompt")
  assert.deepEqual(people(reader), [SAID[0], "Another way"])
})
