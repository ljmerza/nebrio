/** What the agent asks at its first start is answered by the person, in the app, for the very words they saw; for nobody else, and never by a guess. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { FOLDER, trustWords, whatToAsk, type FirstQuestions } from "../../box/src/first-questions.ts"
import { digestOf, trustDigestOf } from "../../box/src/isolated-answers.ts"
import { SAYS } from "../../box/src/words.ts"
import { AGENT, ask, follow, limit, pass, queued, refused, running } from "./helpers/commands.ts"
import { NO_INTERNET } from "./helpers/shelf.ts"
import { ASKS, COMPUTER, PHONE, PHONE2, sample, SESSION, SESSION2, settle, until, World } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
/** The same agent after an update: one word more in its warning. */
const OTHER_WORDS: FirstQuestions = {
  ...ASKS, version: "2.1.380", questions: ASKS.questions.map((q) => (q.question === "works_unasked" ? { ...q, words: `${q.words}\n\nLogs of this mode may be kept for 30 days.` } : q)),
}
const NOBODY_KNOWS: FirstQuestions = { version: "3.0.0", questions: [] }
const [WELCOME, UNASKED] = ASKS.questions as [FirstQuestions["questions"][number], FirstQuestions["questions"][number]]
const view = (w: World) => w.last("isolated_answers_changed")?.answers[0]
const answered = (w: World): boolean[] => view(w).questions.map((q: any) => q.answered !== undefined)
const give = (w: World, o: Record<string, unknown> = {}, device = PHONE) => w.ask("isolated_answers.give", { agent: "claude_code", question: "welcome", digest: digestOf(WELCOME), choice: "light", ...o }, { device })
const back = (w: World, what: object) => w.ask("isolated_answers.take_back", { agent: "claude_code", what })
const like = (a: any, name: string): void => assert.deepEqual(a.refused, sample(name).refused)
/** The program on this computer is another one now, which asks this. */
async function update(w: World, asks: World["asks"], program = w.program): Promise<void> {
  w.asks = asks
  const n = w.reads
  fs.appendFileSync(program, "\n# newer\n")
  // As the first who starts one finds it.
  await w.sealed.runner.stillAsked(w.folder).catch(() => {})
  await until(() => w.reads > n)
  await settle()
}
const containers = (w: World): string[][] => w.docker.calls.filter((c) => c[0] === "run" && c.includes("-d"))

test("what is shown of its questions is the contract's, letter for letter, with its digests", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  const its = sample("isolated_answers_changed").answers[0]
  assert.deepEqual(view(w), { ...its, questions: its.questions.map(({ answered: _a, ...q }: any) => q), folders: [], foldersTotal: 0 })
  const { trust } = sample("session.start.answer~isolated-needs-trust").refused
  const words = trustWords(ASKS, trust.folder)!
  assert.deepEqual([words, trustDigestOf(trust.folder, words)], [trust.words, trust.digest])
})

test("TS-103: with nothing answered none starts, by a person or a command, and nothing is made", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  const a: any = await w.start()
  assert.equal(a.ok, false)
  assert.ok(a.refused.says.includes(SAYS.answers.title.welcome), a.refused.says)
  for (const more of [{}, { yes: true }, { yes: true, wait: true, startedBy: COMPUTER }]) {
    assert.equal(refused(await w.sealed.command.start({ task: "x", folder: w.folder, startedBy: AGENT, ...more }), 69, "answer_in_app"), sample("cli.refused~answer-in-app").says)
  }
  // Past everything that asks first, the start itself still finds it.
  const facts: any = await w.weigh()
  const past: any = await w.launch(SESSION, facts)
  assert.equal(past.refused?.says, SAYS.answers.inApp)
  assert.deepEqual([containers(w), w.docker.names(), w.record(), w.starts], [[], [], undefined, []])
  assert.ok(![...w.docker.volumes.keys()].some((v) => v.startsWith("nebrio-box-home-")))
})

test("TS-103 TS-105: each question is answered by itself, then the folder is trusted, and then it starts; from then on nobody is asked again", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  assert.ok((await give(w)).ok)
  assert.deepEqual(answered(w), [true, false])
  assert.ok(((await w.start()) as any).refused.says.includes(SAYS.answers.title.works_unasked))
  assert.ok((await give(w, { question: "works_unasked", digest: digestOf(UNASKED), choice: undefined })).ok)
  const a: any = await w.start({ trust: false })
  assert.equal(a.refused.cause, "needs_trust")
  assert.deepEqual([a.refused.trust.folder, a.refused.trust.words], [w.folder, trustWords(ASKS, w.folder)])
  assert.equal(refused(await w.sealed.command.start({ task: "x", folder: w.folder, startedBy: AGENT }), 69, "answer_in_app"), sample("cli.refused~folder-not-trusted").says)
  await w.begin()
  assert.deepEqual(view(w).folders.map((f: any) => f.folder), [w.folder])
  assert.equal(view(w).questions[0].answered.choice, "light")
  await w.end()
  await w.begin({ sessionId: SESSION2, trust: false })
  assert.equal(w.record(SESSION2).answersDigest.length, 64)
})

test("giving and taking back, and what is refused, as the contract's samples have it", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  like(await give(w, { choice: "mauve" }), "isolated_answers.give.answer~no-such-choice")
  assert.equal((await give(w, { choice: undefined })).refused.field, "choice")
  assert.deepEqual(await give(w), { ok: { done: true, already: false } })
  assert.deepEqual(await give(w), { ok: { done: true, already: true } })
  assert.deepEqual(await give(w, { choice: "dark" }), { ok: { done: true, already: false } }, "another look is another answer")
  assert.equal(w.last("isolated_answers_changed").changedBy, "Priya's phone")
  for (const o of [{ agent: "codex" }, { question: "a_later_one" }]) assert.equal((await give(w, o)).refused.cause, "gone")
  await w.answerAll()
  await w.trust(w.folder, w.other)
  const n = w.events.filter((e) => e.type === "isolated_answers_changed").length
  assert.deepEqual(await back(w, { kind: "folder", folder: w.other }), { ok: { done: true, already: false } })
  assert.deepEqual(await back(w, { kind: "folder", folder: w.other }), { ok: { done: true, already: true } })
  assert.deepEqual(await back(w, { kind: "a_word_of_a_later_version" }), { ok: { done: true, already: true } })
  assert.equal(w.events.filter((e) => e.type === "isolated_answers_changed").length, n + 1)
  assert.deepEqual(view(w).folders.map((f: any) => f.folder), [w.folder])
  await back(w, { kind: "all_folders" })
  assert.equal(view(w).foldersTotal, 0)
  await back(w, { kind: "question", question: "works_unasked" })
  assert.deepEqual(answered(w), [true, false])
  await w.switches({ sealed: false })
  like(await give(w), "isolated_answers.give.answer~feature-off")
  like(await back(w, { kind: "all_folders" }), "isolated_answers.take_back.answer~feature-off")
})

test("TS-104: with one word more it is asked again: shown unanswered, refused at a start and when one goes on, and the old words can't be answered", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.end()
  await update(w, OTHER_WORDS)
  assert.deepEqual([view(w).version, answered(w), view(w).foldersTotal], ["2.1.380", [true, false], 1])
  assert.deepEqual(view(w).questions[1].digest, sample("isolated_answers_changed~other-words").answers[0].questions[1].digest)
  assert.ok(((await w.start({ sessionId: SESSION2 })) as any).refused.says.includes(SAYS.answers.title.works_unasked))
  assert.equal(((await w.back()) as any).refused?.says, SAYS.answers.inApp)
  like(await give(w, { question: "works_unasked", digest: digestOf(UNASKED), choice: undefined }), "isolated_answers.give.answer~other-words")
  assert.ok((await give(w, { question: "works_unasked", digest: digestOf(OTHER_WORDS.questions[1]!), choice: undefined })).ok)
  assert.ok((await w.back()).ok)
})

test("TS-104: a new version that asks the same words is one that was answered", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await update(w, { ...ASKS, version: "2.1.390" })
  assert.deepEqual([view(w).version, answered(w)], ["2.1.390", [true, true]])
  await w.begin()
})

test("TS-104: one whose questions nobody knows: nothing is written for it, it asks in its own terminal, and that is told", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  await w.end()
  await limit(w, 5)
  await update(w, NOBODY_KNOWS)
  assert.deepEqual(view(w), sample("isolated_answers_changed~asks-in-its-terminal").answers[0])
  like(await give(w), "isolated_answers.give.answer~asks-itself")
  // The owner once, and the image's state for as long as it is so.
  const says = SAYS.answers.mayAsk("3.0.0")
  assert.equal(w.owner.filter((x) => x === `${says} ${SAYS.answers.asksItself}`).length, 1)
  assert.equal((await w.ok("sealed.status", {})).images[0].says, says)
  assert.ok(w.problems.some((p) => p.kind === "first_questions_unknown"))
  await w.begin({ sessionId: SESSION2 })
  const { first } = w.box(SESSION2).x.json("/etc/nebrio/handed.json")
  assert.deepEqual(Object.keys(first), ["settings.json"])
  assert.ok(!/theme|skipDangerous|Trust/.test(JSON.stringify(first)))
  assert.equal(w.record(SESSION2).answersDigest, undefined)
  await w.end(SESSION2)
  // A command has nobody at a terminal: whoever follows hears it before anything else.
  for (const [i, more, words] of [[1, { noInternet: false }, SAYS.answers.asksItself], [2, { noInternet: true }, SAYS.answers.asksItselfShut]] as const) {
    const heard = follow(w, await running(w, i, more))
    const all = [...(more.noInternet ? [SAYS.answers.asksRules] : []), `${says} ${words}`]
    assert.deepEqual(heard.slice(0, all.length).map((l) => [l.kind, l.text]), all.map((x) => ["step", x]))
  }
  // Known again: nothing is left of it. The one without internet still waits for its maker's rules, and that is said for as long.
  await update(w, ASKS)
  const says_ = async () => (await w.ok("sealed.status", {})).images[0].says
  assert.equal(await says_(), SAYS.answers.asksRules)
  await w.hook((w.sealed.command.status() as any).sessions.find((s: any) => s.less).sessionId, "UserPromptSubmit")
  assert.equal(await says_(), undefined)
  assert.equal(w.owner.filter((x) => x.startsWith(says)).length, 1)
})

test("DESIGN §10.24: what a start will do before it works is with the facts its yes is made of: its maker's rules without a way there, and questions nobody knows", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const said = async (o: object = {}): Promise<unknown> => ((await w.weigh(o)) as any).startSays
  const shut = { network: "less", less: NO_INTERNET }
  assert.deepEqual([await said(), await said(shut)], [undefined, SAYS.answers.asksRules])
  await update(w, NOBODY_KNOWS)
  const may = SAYS.answers.mayAsk("3.0.0")
  assert.deepEqual([await said(), await said(shut)], [`${may} ${SAYS.answers.asksItself}`, `${SAYS.answers.asksRules} ${may} ${SAYS.answers.asksItselfShut}`])
})

test("DESIGN §10.25: an agent that can't run inside: none is started, by a person or a command, and why is said there, with the image, and not as questions nobody knows", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await update(w, "cannot_run")
  const says = SAYS.answers.cannotRun("Claude Code")
  const no: any = await w.start()
  assert.deepEqual([no.refused?.cause, no.refused?.says], ["machine_cannot", says])
  const a: any = await ask(w, 1)
  assert.ok(a.ok === false && JSON.stringify(a).includes(says), JSON.stringify(a))
  const status = await w.ok("sealed.status", {})
  assert.deepEqual([status.canStart, status.images[0].says], [false, says])
  assert.deepEqual([w.docker.names(), w.owner.filter((x) => x.includes("may ask"))], [[], []])
  await update(w, ASKS)
  await w.begin()
})

test("a reading that came to nothing is said as that, starts nothing, and isn't tried again at once", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await update(w, null)
  assert.equal((await w.ok("sealed.status", {})).images[0].says, SAYS.answers.notReadInImage)
  assert.deepEqual(w.last("isolated_answers_changed").answers, [], "not said to ask nothing")
  const n = w.reads
  for (let i = 0; i < 3; i++) assert.equal(((await w.start({ sessionId: randomUUID() })) as any).refused.retry, "later")
  assert.equal(w.reads, n)
  assert.deepEqual(w.docker.names(), [])
  w.asks = ASKS
  w.h.move(61_000)
  await w.begin()
})

test("TS-105: trust is for that very folder by its real path: not for one in it or above it, nor for where a link in it leads", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const inner = path.join(w.folder, "b")
  fs.mkdirSync(inner)
  fs.symlinkSync(w.other, path.join(w.folder, "to-c"))
  const mine = path.join(w.home, ".claude.json")
  const was = fs.readFileSync(mine, "utf8")
  await w.trust(w.folder)
  for (const folder of [inner, w.other]) assert.equal(((await w.start({ folder, trust: false })) as any).refused?.trust?.folder, folder)
  const through: any = await w.start({ folder: path.join(w.folder, "to-c"), trust: false })
  assert.equal(through.ok, false)
  assert.ok(through.refused.trust === undefined || through.refused.trust.folder === w.other)
  assert.equal(fs.readFileSync(mine, "utf8"), was, "the person's own file says and hears nothing of it")
  // What stands there of the project counts for nothing here.
  fs.writeFileSync(mine, JSON.stringify({ projects: { [w.other]: { hasTrustDialogAccepted: true } }, hasCompletedOnboarding: true }))
  assert.equal(((await w.start({ folder: w.other, trust: false })) as any).refused.cause, "needs_trust")
  // A link to the folder that is trusted is that folder.
  fs.symlinkSync(w.folder, path.join(w.projects, "the-same"))
  const same: any = await w.start({ folder: path.join(w.projects, "the-same"), trust: false })
  assert.ok(same.ok || same.refused.cause !== "needs_trust")
})

test("TS-105: a copy goes by its real folder: trusted there, it is trusted in the copy, by the copy's own place", TIMEOUT, async (t) => {
  const w = await World.make(t)
  assert.equal(((await w.start({ onCopy: true, trust: false })) as any).refused.trust.folder, w.folder)
  const r = await w.begin({ onCopy: true })
  const projects = Object.keys(w.box().x.json("/etc/nebrio/handed.json").first[".claude.json"].projects)
  assert.equal(projects.length, 1)
  assert.ok(projects[0] !== w.folder && projects[0] === r.terminal.args[r.terminal.args.indexOf("-w") + 1])
})

test("TS-103: an answer that can't be written to disk doesn't count", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  w.step = (what) => {
    if (what.startsWith("disk rename") && what.includes("isolated-answers")) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })
  }
  const a = await give(w)
  assert.deepEqual([a.refused?.cause, a.refused?.says], ["server_broke", SAYS.answers.notKept])
  w.step = null
  await w.ok("sealed.status", {})
  assert.deepEqual(answered(w), [false, false])
})

test("TS-114 TS-6: what a removed device answered lapses at once, and with it every start that rests on it", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true })
  await until(() => view(w)?.questions.length === 2)
  await give(w, {}, PHONE2)
  await give(w, { question: "works_unasked", digest: digestOf(UNASKED), choice: undefined }, PHONE)
  await w.trust(w.folder)
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  await until(() => !answered(w)[0])
  assert.deepEqual(answered(w), [false, true])
  assert.ok(((await w.start()) as any).refused.says.includes(SAYS.answers.title.welcome))
})

test("TS-114: a yes to trust is the device's that gave it, whoever looks at the folder meanwhile, and lapses with it", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const words = trustWords(ASKS, w.folder)!
  await w.weigh()
  await w.sealed.runner.trusts(w.folder, words, PHONE2)
  await w.weigh({ by: { kind: "device", deviceId: PHONE } })
  assert.ok((await w.start({ trust: false })).ok)
  await w.end()
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  const a: any = await w.start({ trust: false, sessionId: SESSION2 })
  assert.equal(a.refused?.cause, "needs_trust")
})

test("TS-114: one that waits is stopped by an update that asks something else: it can't start, and its place says what to do", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 1 })
  const first = await running(w, 1)
  await queued(w, 2)
  w.asks = OTHER_WORDS
  fs.appendFileSync(w.program, "\n# newer\n")
  await w.sealed.command.stop(first, AGENT)
  const state = (): any => w.line().waiting[0]?.state
  for (let i = 0; i < 20 && state()?.kind !== "could_not_start"; i++) await pass(w, 10_000)
  const its = sample("sealed_line_changed~answer-in-app").line.waiting.find((x: any) => x.state.why === "answer_in_app").state
  assert.deepEqual([state().kind, state().why, state().says], [its.kind, its.why, its.says])
  assert.equal(refused(await ask(w, 3), 69, "answer_in_app"), SAYS.answers.inApp)
})

test("TS-103: what it asks is read in a container with no network, volume, folder of anybody's or sign-in, and kept over a restart", TIMEOUT, async (t) => {
  const w = await World.make(t, { unanswered: true, extra: { readQuestions: undefined as never } })
  const run = (): string[] | undefined => [...w.docker.runs.values()].find((r) => r.includes("/usr/local/lib/nebrio-box/ask.py"))
  await until(() => run())
  const r = run()!
  assert.equal(r[r.indexOf("--network") + 1], "none")
  assert.deepEqual(r.filter((_x, i) => r[i - 1] === "--mount").map((m) => m.replace(/src=[^,]+/, "src=X")), ["type=bind,src=X,dst=/opt/claude/claude,readonly"])
  assert.ok(r.includes("--read-only") && r.includes("--rm") && r.includes("no-new-privileges"))
  const vars = r.filter((_x, i) => r[i - 1] === "-e")
  assert.deepEqual(vars.map((v) => v.split("=")[0]), ["PATH", "NEBRIO_BOX_ASK"])
  assert.deepEqual(JSON.parse(vars[1]!.slice("NEBRIO_BOX_ASK=".length)), JSON.parse(JSON.stringify(whatToAsk("/opt/claude/claude"))))
  assert.ok(!JSON.stringify(r).includes(w.home) || r.filter((x) => x.includes(w.home)).length === 0)
  assert.ok(FOLDER.length > 0)

  const k = await World.make(t)
  const n = k.reads
  await k.restart()
  await until(() => view(k)?.version === "2.1.361")
  assert.equal(k.reads, n)
})

test("TS-13: what was answered with nobody there stands on the card: the project's MCP servers, beforehand", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await w.begin({ network: "less", less: NO_INTERNET })
  const [servers, ...more] = w.record().answeredAlone
  assert.deepEqual([more, servers.how], [[], "beforehand"])
  assert.match(servers.question.text, /unapproved/)
  await until(() => (w.parts.get(SESSION)?.sealedRun !== undefined))
})
