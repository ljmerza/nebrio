/**
 * What Claude Code asks before it works in an isolated session, through the whole program (DESIGN §10.24, PROTOCOL §11.15): the person answers in the
 * app, or nothing starts. The questions are made up here, as the reader of the real ones gives them.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FOLDER } from "../../box/src/first-questions.ts"
import { runCli } from "../src/cli.ts"
import { command } from "../src/owner-client.ts"
import { fakeIo } from "./kit/cli-io.ts"
import { until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { sample } from "./kit/owner.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const inAgent = { parents: async () => [{ pid: process.pid, argv: ["/home/priya/.local/bin/claude"], marked: false }] }
const ASKS = { more: () => ({ test: { sealed: { readQuestions: async () => ({
  version: "2.1.346",
  questions: [
    { question: "welcome" as const, words: "Choose the text style that looks best with your terminal", choices: [{ id: "dark", label: "Dark mode" }, { id: "light", label: "Light mode" }] },
    { question: "works_unasked" as const, words: "WARNING: it will not ask for your approval before running commands." },
  ],
  trust: `Trust this folder?\n${FOLDER}\nIt will be able to read, edit and execute files here.`,
}) } } }) }

const start = (x: SealedWorld, more: object = {}, folder = x.folder) =>
  yes(x.live, "session.start", { folder, agent: "claude_code", caution: "skip_asking", sealed: { readFolders: [], network: "internet_only" }, ...more })
const said = (questionId: string, digest: string): object => ({ questionId, digest })
const questions = (x: SealedWorld): Promise<any[]> => until(() => (x.s.core.picture.view() as any).isolatedAnswers?.[0]?.questions, "the questions")
/** The person answers both questions in the app. */
async function answerBoth(x: SealedWorld): Promise<void> {
  for (const q of await questions(x)) {
    const a = await x.live.ask("isolated_answers.give", { agent: "claude_code", question: q.question, digest: q.digest, ...(q.choices ? { choice: q.choices[1].id } : {}) })
    assert.deepEqual(a.ok, { done: true, already: false }, JSON.stringify(a))
  }
}
/** All of it: both questions, then the folder. */
async function answered(x: SealedWorld, folder = x.folder): Promise<string> {
  if ((await questions(x)).some((q) => !q.answered)) await answerBoth(x)
  const first = await start(x, {}, folder)
  assert.equal(first.answer.refused?.cause, "needs_trust", JSON.stringify(first.answer))
  const r = await start(x, { trust: said(first.answer.refused.trust.id, first.answer.refused.trust.digest) }, folder)
  assert.ok(r.answer.ok, JSON.stringify(r.answer))
  return r.answer.ok.sessionId
}
/** Ended, and its container gone: the folder is free for the next one. */
async function over(x: SealedWorld, id: string): Promise<void> {
  assert.ok((await yes(x.live, "session.end", { sessionId: id })).answer.ok)
  await until(() => x.d.containers().length === 0 && fs.readdirSync(path.join(x.w.state, "sealed", ".runs")).length === 0, "its container to be gone")
}
const nothingRan = (x: SealedWorld): void => {
  assert.deepEqual(x.d.containers(), [])
  assert.ok(!x.d.calls.some((c) => c[0] === "run" && c.includes("-d")), "no container for a session was ever made")
}
const answersFile = (x: SealedWorld): string => path.join(x.w.state, "isolated-answers.json")
const kept = (x: SealedWorld): string => (fs.existsSync(answersFile(x)) ? fs.readFileSync(answersFile(x), "utf8") : "")

test("TS-114, cli.refused~answer-in-app: an agent with --yes, and nobody at a terminal, start nothing and answer nothing: 69, in the contract's words; so does a line entry and the socket itself", () =>
  withSealed(ASKS, async (x) => {
    const words = sample("cli.refused~answer-in-app")
    const before = kept(x)
    for (const [args, io] of [
      [["a task here", "--yes", "--json"], inAgent],
      [["a task here", "--json"], inAgent],
      [["a task here", "--yes", "--json", "--no-input"], {}],
      [["a task here", "--wait", "--yes", "--json"], inAgent],
      [["a task here", "--copy", "--yes", "--json"], inAgent],
    ] as const) {
      const r = await x.sealed([...args], io as never)
      assert.equal(r.code, 69, args.join(" ") + r.out + r.err)
      assert.deepEqual(lines(r.out).at(-1), words, args.join(" "))
    }
    for (const c of [{}, { wait: true }, { image: "small" }]) {
      const r = await command(x.s.lies.commandSocket, { cmd: "sealed_start", ...c, task: "x y", folder: x.folder, yes: true, confirmed: ["own_questions"], trust: true })
      assert.ok(r.kind === "answer")
      assert.deepEqual([r.answer.exitCode, r.answer.cause], [69, "answer_in_app"], JSON.stringify(c))
    }
    nothingRan(x)
    assert.equal(kept(x), before, "and nothing is kept as an answer")
    assert.deepEqual(x.s.core.picture.view().sealedLine?.waiting ?? [], [])
  }))

test("TS-103, TS-105, cli.refused~folder-not-trusted: the app is asked each question once, then the folder; then it starts, and by a command there too; a folder in it, above it, and a link are asked anew", () =>
  withSealed(ASKS, async (x) => {
    const own = path.join(x.w.home, ".claude.json")
    const usual = fs.existsSync(own) ? fs.readFileSync(own, "utf8") : null
    const none = await start(x)
    assert.match(none.answer.refused?.says, /Answer it in the app first/)
    nothingRan(x)
    await answerBoth(x)
    const first = await start(x)
    assert.equal(first.answer.refused.cause, "needs_trust")
    assert.equal(first.answer.refused.trust.folder, fs.realpathSync(x.folder))
    nothingRan(x)
    // The questions are answered, the folder isn't: a command says just that.
    const not = await x.sealed(["a task here", "--yes", "--json"], inAgent)
    assert.deepEqual([not.code, lines(not.out).at(-1)], [69, sample("cli.refused~folder-not-trusted")])
    // Other words than the ones that stood there are no yes.
    assert.equal((await start(x, { trust: said(first.answer.refused.trust.id, "0".repeat(64)) })).answer.refused?.cause, "needs_trust")
    nothingRan(x)
    const id = await answered(x)
    assert.ok(x.s.watcher.get(id) || (await until(() => x.s.watcher.get(id), "its card")))
    await over(x, id)
    const r = await x.sealed(["a task here", "--no-follow", "--json"], inAgent)
    assert.equal(r.code, 0, r.out + r.err)
    await over(x, lines(r.out)[0].sessionId)

    const inIt = path.join(x.folder, "deeper")
    const elsewhere = path.join(x.w.home, "projects", "elsewhere")
    const link = path.join(x.w.home, "projects", "link")
    fs.mkdirSync(inIt)
    fs.mkdirSync(elsewhere)
    fs.symlinkSync(elsewhere, link)
    for (const f of [inIt, link, elsewhere]) {
      const a = await start(x, {}, f)
      assert.equal(a.answer.refused?.cause, "needs_trust", f + JSON.stringify(a.answer))
      assert.equal(a.answer.refused.trust.folder, fs.realpathSync(f), "by the real path")
      assert.equal((await x.sealed(["a task here", "--json", "--folder", f], inAgent)).code, 69, f)
    }
    assert.equal(fs.existsSync(own) ? fs.readFileSync(own, "utf8") : null, usual, "the person's own file is as it was")
  }))

test("TS-103: answers written by hand count as none, and the owner is told; what was answered outlives a restart; taken back it is asked again", () =>
  withSealed(ASKS, async (x) => {
    await over(x, await answered(x))
    await x.restart()
    const again = await x.sealed(["a task here", "--no-follow", "--json"])
    assert.equal(again.code, 0, "still answered after a restart")
    assert.equal((await x.sealed(["stop", lines(again.out)[0].sessionId])).code, 0)
    await until(() => x.d.containers().length === 0 && fs.readdirSync(path.join(x.w.state, "sealed", ".runs")).length === 0, "its container to be gone")
    const good = JSON.parse(kept(x))
    await x.restart(() => fs.writeFileSync(answersFile(x), JSON.stringify({ ...good, seal: "0".repeat(64) })))
    const ran = x.d.calls.filter((c) => c[0] === "run" && c.includes("-d")).length
    const r = await x.sealed(["a task here", "--json", "--yes"], inAgent)
    assert.equal(r.code, 69, r.out)
    assert.equal(x.d.calls.filter((c) => c[0] === "run" && c.includes("-d")).length, ran)
    assert.ok(x.s.notices.list().length > 0, "the owner is told")
  }))

test("TS-114, TS-6: with the phone that answered removed, its answers lapse and a command is told to ask in the app", () =>
  withSealed(ASKS, async (x) => {
    await over(x, await answered(x))
    const r = await x.sealed(["a task here", "--no-follow", "--json"])
    assert.equal(r.code, 0, r.err)
    assert.equal((await x.sealed(["stop", lines(r.out)[0].sessionId])).code, 0)
    await until(() => x.d.containers().length === 0 && fs.readdirSync(path.join(x.w.state, "sealed", ".runs")).length === 0, "its container to be gone")
    const io = fakeIo(x.w, { tty: true, ask: async () => true } as never)
    const [d] = (x.s.core.picture.view() as any).devices ?? []
    const id = x.phone.deviceId ?? d?.deviceId
    const out = await runCli(["devices", "remove", id, "--yes"], io.io)
    assert.equal(out, 0, io.text())
    await until(async () => (await x.sealed(["a task here", "--json"], inAgent)).code === 69, "the answers to have lapsed")
  }))

test("PROTOCOL 11.15: an app sees the questions, gives an answer to the words it saw, and takes one back", async () => {
  await withSealed(ASKS, async (x) => {
    const view = await until(() => (x.s.core.picture.view() as any).isolatedAnswers?.[0], "the questions")
    assert.deepEqual(view.questions.map((q: any) => q.question), ["welcome", "works_unasked"])
    const [welcome, unasked] = view.questions
    const stale = await x.live.ask("isolated_answers.give", { agent: "claude_code", question: "works_unasked", digest: "0".repeat(64) })
    assert.equal(stale.refused?.cause, "stale", "TS-104")
    assert.equal((await x.live.ask("isolated_answers.give", { agent: "claude_code", question: "welcome", digest: welcome.digest, choice: "none such" })).refused?.cause, "invalid")
    assert.deepEqual((await x.live.ask("isolated_answers.give", { agent: "claude_code", question: "welcome", digest: welcome.digest, choice: welcome.choices[1].id })).ok, { done: true, already: false })
    assert.ok((await x.live.ask("isolated_answers.give", { agent: "claude_code", question: "works_unasked", digest: unasked.digest })).ok)
    const id = await answered(x)
    await over(x, id)
    assert.ok((await x.live.ask("isolated_answers.take_back", { agent: "claude_code", what: { kind: "folder", folder: fs.realpathSync(x.folder) } })).ok)
    assert.deepEqual([(await x.sealed(["a task here", "--json"], inAgent)).code], [69])
  })
})
