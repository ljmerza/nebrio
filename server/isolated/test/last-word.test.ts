/** Ten minutes before its end a session is told once to save its work, whichever way reaches it first. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { hooksOf } from "./helpers/asked.ts"
import { pass, running } from "./helpers/commands.ts"
import { SESSION, settle, until, World } from "./helpers/world.ts"
import { SAYS } from "../../box/src/words.ts"

const TIMEOUT = { timeout: 30_000 }
const MIN = 60_000
const WORD = SAYS.command.tenLeft
const typed = (w: World, id = SESSION): number => w.told.filter((x) => x.sessionId === id && x.words === WORD).length
const toldAt = (w: World, id = SESSION): number | undefined => w.record(id).endToldAt
/** What the answer to one of its hooks brings the model. */
const words = async (w: World, event = "PostToolUse", more: Record<string, unknown> = {}, id = SESSION, box = id): Promise<string | undefined> =>
  (await w.hook(box, event, { ...(event.endsWith("ToolUse") ? { tool_name: "Bash", tool_use_id: randomUUID() } : {}), ...more }, id)).body?.hookSpecificOutput?.additionalContext
/** One session with this many minutes. */
async function timed(t: TestContext, minutes = 30): Promise<World> {
  const w = await World.make(t)
  await w.begin({ minutes })
  return w
}

test("in the middle of a turn the next hook brings the word, once, and that is on disk; nothing is typed", TIMEOUT, async (t) => {
  const w = await timed(t)
  w.h.move(19 * MIN)
  assert.equal(await words(w), undefined, "not a moment early")
  w.h.move(MIN)
  assert.equal(await words(w), WORD)
  await until(() => toldAt(w) !== undefined)
  assert.equal(toldAt(w), w.h.now)
  assert.deepEqual([await words(w), await words(w, "UserPromptSubmit")], [undefined, undefined])
  w.h.move(5 * MIN)
  await settle()
  assert.equal(typed(w), 0)
})

test("with no hook for a quarter of a minute it is typed, once, and no hook brings it again", TIMEOUT, async (t) => {
  const w = await timed(t)
  w.h.move(20 * MIN + 14_000)
  await settle()
  assert.equal(typed(w), 0)
  w.h.move(1_000)
  await until(() => toldAt(w) !== undefined)
  assert.equal(typed(w), 1)
  assert.equal(await words(w), undefined)
  w.h.move(5 * MIN)
  await settle()
  assert.equal(typed(w), 1)
})

test("while it is being typed no hook brings it as well; when typing fails the next hook does", TIMEOUT, async (t) => {
  const w = await timed(t)
  let over!: (a: { ok: false; says: string }) => void
  let asked = 0
  w.typing = () => {
    asked++
    return new Promise((r) => (over = r))
  }
  w.h.move(21 * MIN)
  await until(() => asked === 1)
  assert.equal(await words(w), undefined)
  over({ ok: false, says: "The terminal is busy." })
  await settle()
  assert.equal(toldAt(w), undefined)
  assert.equal(await words(w), WORD)
  await until(() => toldAt(w) !== undefined)
  w.h.move(5 * MIN)
  await settle()
  assert.equal(asked, 1)
})

test("it goes to the session itself, not to a helper of it or where a hook asks whether a tool may run; what the server answers stays, and an answer that decides carries nothing", TIMEOUT, async (t) => {
  const w = await World.make(t)
  let answer: unknown = {}
  const h = await hooksOf(t, () => answer, ["PostToolUse", "PreToolUse"])
  w.hooks = h.settings
  await w.begin({ minutes: 30 })
  w.h.move(20 * MIN)
  assert.equal(await words(w, "PostToolUse", { agent_id: "helper-1" }), undefined)
  assert.equal(await words(w, "PreToolUse"), undefined)
  answer = { decision: "block", reason: "no" }
  const tool = { tool_name: "Bash", tool_use_id: "t2" }
  assert.deepEqual((await w.hook(SESSION, "PostToolUse", tool)).body, answer)
  assert.equal(toldAt(w), undefined)
  answer = { suppressOutput: true, hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "From the server." } }
  assert.deepEqual((await w.hook(SESSION, "PostToolUse", tool)).body, { suppressOutput: true, hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `From the server.\n\n${WORD}` } })
  await until(() => toldAt(w) !== undefined)
  assert.equal(h.got.length, 4, "the server hears every one all the same")
})

test("with ten minutes or less it is said with the task, and never again", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 3 })
  for (const [minutes, first] of [[10, true], [3, true], [11, false]] as const) {
    const id = await running(w, minutes, { minutes })
    assert.equal(w.starts.at(-1).first.text.includes("commit after every step that holds"), first, String(minutes))
    if (!first) continue
    w.h.move((minutes - 1) * MIN)
    await settle()
    assert.deepEqual([await words(w, "PostToolUse", {}, id), toldAt(w, id), typed(w, id)], [undefined, undefined, 0])
  }
})

test("a server that was away at that moment says it when it is back, and one that had said it doesn't again", TIMEOUT, async (t) => {
  const w = await timed(t)
  await w.restart({ while: () => w.h.move(22 * MIN) })
  w.h.move(15_000)
  await until(() => toldAt(w) !== undefined)
  assert.equal(typed(w), 1)
  await w.restart()
  w.h.move(MIN)
  await settle()
  assert.deepEqual([typed(w), await words(w)], [1, undefined])
})

test("after /clear it is still told, and what was told stays told", TIMEOUT, async (t) => {
  const w = await timed(t)
  const [next, last] = [randomUUID(), randomUUID()]
  const cleared = async (from: string, to: string) => {
    await w.hook(SESSION, "SessionEnd", { reason: "clear" }, from)
    await w.hook(SESSION, "SessionStart", { source: "clear" }, to)
    await w.clear(from, to)
  }
  await cleared(SESSION, next)
  w.h.move(20 * MIN)
  assert.equal(await words(w, "PostToolUse", {}, next, SESSION), WORD)
  await until(() => toldAt(w, next) !== undefined)
  await cleared(next, last)
  assert.equal(await words(w, "PostToolUse", {}, last, SESSION), undefined)
  // Its record goes over in its own time.
  await until(() => toldAt(w, last) !== undefined)
  assert.equal(toldAt(w, last), toldAt(w, next))
})

test("cleared in the moment the word is given, before that is written down: the new conversation's record has it all the same", TIMEOUT, async (t) => {
  const w = await timed(t)
  w.h.move(20 * MIN)
  const next = randomUUID()
  // The new conversation speaks before its record is there, and takes the word.
  await w.hook(SESSION, "SessionEnd", { reason: "clear" })
  await w.hook(SESSION, "SessionStart", { source: "clear" }, next)
  assert.equal(await words(w, "PostToolUse", {}, next, SESSION), WORD)
  await w.clear(SESSION, next)
  await until(() => toldAt(w, next) !== undefined)
  assert.equal(await words(w, "PostToolUse", {}, next, SESSION), undefined)
})

test("nothing is typed into a question; once it is answered the word is typed", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 2 })
  const id = await running(w, 1, { minutes: 30 })
  w.h.move(20 * MIN - 5_000)
  w.news(id, { kind: "question", ask: { kind: "question", id: "ask-pear", questions: [{ id: "q", header: "h", text: "Which?", options: [{ label: "A" }, { label: "B" }], multiple: false, freeWords: false }] } as never })
  await pass(w, MIN)
  assert.equal(typed(w, id), 0)
  w.news(id, { kind: "settled", askId: "ask-pear" })
  await pass(w, 20_000)
  await until(() => typed(w, id) === 1)
})
