/**
 * Codex isolated with the internet, signed in from its own closed box (T-13.2). The containers are a stand-in that keeps every call; in each a made-up
 * Codex runs under the sign-in the box has.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { CODEX_IN, CodexBox, CodexRefused, OWN_DIRS, OWN_FILES, startRefusal, type CodexBoxOptions, type StartOrder } from "../src/index.ts"
import { ITS_OWN_MAKER, NO_WEB_SEARCH, namedInside } from "../src/codex/box.ts"
import { writeRefusedAnswer } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { LIMIT, sent, sleep, until } from "./kit.ts"
import { DOCKER, many, StandInContainers, WORK, type Many } from "./many.ts"

const closing: (() => Promise<void>)[] = []
after(async () => {
  for (const c of closing.reverse()) await c()
})
const BOX = "nebrio-box-signin-codex-srv-7c1e"
const BOXED = "sam@quiet.example"
type Isolated = Many & { box: CodexBox; docker: StandInContainers }
async function make(tag: string, o: Partial<CodexBoxOptions> = {}, account: string | null | undefined = BOXED, isRoot = false): Promise<Isolated> {
  let box!: CodexBox
  const m = await many(tag, { codex: { isRoot: () => isRoot, box: { session: (r) => box.session(r) } } })
  closing.push(() => m.close())
  const docker = (m.computer.containers = new StandInContainers(path.join(m.dir, "docker")))
  docker.account = account
  box = new CodexBox({ containers: docker, runner: m.computer, ...o })
  return Object.assign(m, { box, docker })
}
const start = (m: Isolated, n: string, o: Partial<StartOrder> = {}, reach = "internet_only") =>
  m.codex.start({ folder: m.folder, caution: "skip_asking", showInTerminal: false, isolated: { reach, session: `ref-${n}` }, ...o }).then((s) => s.sessionId)
async function say(m: Many, id: string, words = "hello"): Promise<void> {
  const n = m.watcher.count(id, "turn_ended")
  assert.equal((await m.codex.send(id, words, [])).outcome, "done")
  await until(() => m.watcher.count(id, "turn_ended") === n + 1, 30_000, "turn end")
}
const refusal = (p: Promise<unknown>) => p.then(() => assert.fail("it was started"), (e) => (assert.ok(e instanceof CodexRefused, String(e)), startRefusal(e)))
const sample = (name: string) => loadSample(name).value as Parameters<typeof writeRefusedAnswer>[0]
const opens = (m: Isolated) => m.docker.calls.flatMap((c) => (c.open ? [c.open] : []))

test("T-13.2 TS-53: Codex runs isolated with the whole internet and with the home network, signed in from its own box and with none of the accounts", LIMIT, async () => {
  const m = await make("isrun", { oneAtATime: false })
  m.accounts.use(await m.add("Work", WORK))
  for (const reach of ["internet_only", "home_network"]) {
    const id = await start(m, reach, {}, reach)
    await say(m, id)
    const run = m.docker.runs.at(-1)!
    assert.deepEqual([run.r.reach, run.r.session, run.r.args, run.r.terminal], [reach, `ref-${reach}`, [...ITS_OWN_MAKER, "app-server"], false])
    assert.deepEqual(run.world.store.threads.get(id)!.ranUnder, [BOXED])
    assert.equal(sent(run.world.privates[0]!.s, "thread/start")[0]!.sandbox, "danger-full-access")
    assert.equal(m.codex.accountOf(id), undefined)
    assert.deepEqual(m.watcher.kinds(id), ["began:new", "turn_began", "turn_ended:done"])
  }
  // Nothing of any account's folder is named to a container, nor its sign-in's word.
  const said = JSON.stringify(opens(m))
  for (const f of m.accounts.folders("codex")) assert.ok(!said.includes(f.folder), f.folder)
  assert.ok(m.computer.all().every((w) => w.privates.flatMap((p) => sent(p.s, "thread/start")).length === 0))
})

test("TS-157: without internet it runs with its web search off on its own command line, and with the internet that is left as it was", LIMIT, async () => {
  const m = await make("ismaker", { oneAtATime: false })
  await say(m, await start(m, "a", {}, "maker_only"))
  assert.deepEqual([m.docker.runs.at(-1)!.r.reach, m.docker.runs.at(-1)!.r.args], ["maker_only", [...ITS_OWN_MAKER, ...NO_WEB_SEARCH, "app-server"]])
  await say(m, await start(m, "b", {}, "internet_only"))
  assert.deepEqual(m.docker.runs.at(-1)!.r.args, [...ITS_OWN_MAKER, "app-server"])
})

test("`session.start.answer~not-shut-for-this-agent`: held to a list of places Codex isn't started, in the contract's words, and nothing was touched for it", LIMIT, async () => {
  const m = await make("isless")
  const s = sample("session.start.answer~not-shut-for-this-agent")
  assert.deepEqual(await refusal(start(m, "a", {}, "places")), s.refused)
  assert.deepEqual(JSON.parse(writeRefusedAnswer({ ...s, refused: (await refusal(start(m, "a", {}, "places")))! })), s)
  for (const reach of ["", "Internet_only", "nothing", "something_newer"]) {
    const r = await refusal(start(m, "a", {}, reach))
    assert.deepEqual([r!.cause, (r as { field?: string }).field, r!.retry], ["not_shut", "sealed.less", "no"], reach)
  }
  await assert.rejects(m.codex.startUnattended({ folder: m.folder, caution: "ask", showInTerminal: false, isolated: { reach: "places", session: "x" } }))
  assert.deepEqual(m.docker.calls, [])
})

test("`session.start.answer~not-signed-in-inside`: without a sign-in in the box nothing is started, whoever is signed in outside; not known isn't taken for a no", LIMIT, async () => {
  const expected = sample("session.start.answer~not-signed-in-inside").refused
  const m = await make("isout", {}, undefined)
  m.docker.account = undefined
  assert.deepEqual(await refusal(start(m, "a")), expected)
  assert.equal(opens(m).length, 0)
  m.docker.account = null
  assert.deepEqual(await refusal(start(m, "a")), expected)
  m.docker.silent = true
  const r = await refusal(start(m, "a"))
  assert.deepEqual([r!.cause, r!.says], ["machine_cannot", "It couldn't be asked whether isolated sessions are signed in."])
  m.docker.silent = false
  m.docker.can_ = { ok: false, says: "The container program isn't running." }
  assert.equal((await refusal(start(m, "a")))!.says, "The container program isn't running.")
  m.docker.can_ = undefined
  assert.equal((await refusal(start(m, "a")))!.cause, "machine_cannot")
  assert.ok(opens(m).every((o) => o.session === undefined))
  assert.equal(m.docker.running(), 0)
  // None of these holds the box: it can be started once there is a sign-in.
  m.docker.can_ = { ok: true }
  m.docker.account = BOXED
  await say(m, await start(m, "a"))
})

test("T-13.2: signing in to the box, as the accounts run it: Codex's own command in a container with the box and nothing of anybody's, its answer asked inside", LIMIT, async () => {
  const m = await make("issign", {}, undefined)
  m.docker.account = undefined
  assert.deepEqual(await m.box.ask("codex"), { kind: "not_made" })
  assert.equal(m.docker.calls.filter((c) => c.volume?.[0] === "make").length, 0)
  const at = await m.box.signIn("codex")
  assert.deepEqual([at.volume, at.program.command], [BOX, DOCKER])
  const [run] = opens(m)
  assert.deepEqual([run!.args, run!.terminal, run!.reach, run!.hosts, run!.session, run!.volume, run!.at], [["login"], true, "signing_in", ["auth.openai.com"], undefined, BOX, CODEX_IN])
  m.docker.account = BOXED
  assert.deepEqual(await m.box.ask("codex"), { kind: "signed_in", whose: "s…m@quiet.example", plan: "Plus" })
  assert.deepEqual([opens(m)[1]!.args, opens(m)[1]!.reach], [["app-server"], "nothing"])
  await m.box.stop()
  await until(() => m.docker.running() === 0)
  assert.equal(m.computer.usual.account, "pia@orchard.example")
})

test("TS-86: through a sign-in, two sessions and signing out, the box is only ever made, looked for, mounted for Codex itself or deleted, and nothing is copied out of a volume but a named conversation", LIMIT, async () => {
  const m = await make("isbox", { oneAtATime: false }, undefined)
  m.docker.account = undefined
  await m.box.signIn("codex")
  m.docker.account = BOXED
  const ids = [await start(m, "a"), await start(m, "b")]
  for (const id of ids) await say(m, id)
  assert.deepEqual(await m.box.takeAway(), { ok: false, says: "An isolated session is using this sign-in. Stop it first, or wait until it has ended." })
  // Not even begun: Codex signing out would have ended their sign-in.
  assert.ok(!opens(m).some((o) => o.args[0] === "logout"))
  for (const id of ids) await m.codex.end(id)
  assert.deepEqual(await m.box.takeAway(), { ok: true, already: false, signedOut: true, says: "Codex signed out of the isolated sessions, and their folder was deleted." })
  assert.deepEqual(m.docker.calls.at(-1), { volume: ["delete", BOX] })
  for (const c of m.docker.calls) {
    if (c.volume) assert.ok(["delete", "look", "make"].includes(c.volume[0]) && c.volume[1] === BOX)
    else assert.ok(["login", "logout", "app-server", [...ITS_OWN_MAKER, "app-server"].join(" ")].includes(c.open!.args.join(" ")) && c.open!.volume === BOX, JSON.stringify(c))
  }
  assert.deepEqual(await m.box.takeAway(), { ok: true, already: true, signedOut: true, says: "There is no sign-in for isolated sessions on this computer." })
  assert.deepEqual(m.docker.runs.flatMap((x) => x.named.map((n) => n.sessionId)), ids)
  for (const x of m.docker.runs) for (const n of x.named) assert.match(n.file!, /^sessions\/.*\.jsonl$/)
})

test("signing out of the box where Codex can't be run any more: it is deleted all the same and the person told where to end it; where it can't be deleted, that is said", LIMIT, async () => {
  const m = await make("isgone")
  m.docker.broken = true
  const r = await m.box.takeAway()
  assert.deepEqual([r.ok, r.ok && r.signedOut], [true, false])
  assert.match(r.says, /End that sign-in on its maker's own page/)
  assert.equal(m.docker.account, undefined)
  m.docker.silent = true
  assert.equal((await m.box.takeAway()).ok, false)
})

test("TS-89 TS-107: Codex's whole folder is each session's own volume, laid out with what Codex reads and writes there; of the box it holds nothing, and the next session finds none of another's", LIMIT, async () => {
  const m = await make("isown", { oneAtATime: false })
  const [a, b] = [await start(m, "a"), await start(m, "b")]
  const laid = new Map(m.docker.volumes.get("ref-b"))
  for (const n of ["AGENTS.md", "app-server-control/", "config.toml", "history.jsonl", "hooks.json", "log/", "plugins/", "prompts/", "rules/", "sessions/", "skills/", "sqlite/"]) assert.ok(laid.has(n), n)
  assert.ok([...laid.keys()].every((n) => !n.startsWith("auth")))
  assert.deepEqual(laid.size, OWN_DIRS.length + Object.keys(OWN_FILES).length)
  for (const o of opens(m)) assert.deepEqual(o.env, { CODEX_HOME: CODEX_IN, CODEX_SQLITE_HOME: `${CODEX_IN}/sqlite` })
  // The first writes wherever it can; the third is made afterwards.
  const first = m.docker.volumes.get("ref-a")!
  for (const n of [...first.keys()]) first.set(n.endsWith("/") ? `${n}planted` : n, "planted")
  await m.codex.end(a)
  await start(m, "c")
  assert.deepEqual([m.docker.volumes.get("ref-b"), m.docker.volumes.get("ref-c")], [laid, laid])
  assert.ok(m.codex.drives(b))
})

test("an isolated conversation can't be read, and that is said, until Codex has named itself; then it alone is copied from the session's volume, under that name", LIMIT, async () => {
  const m = await make("isread")
  let heldBack = () => {}
  m.docker.onOpen = (r) => (r.session ? new Promise((go) => (heldBack = go)) : undefined)
  const starting = start(m, "a")
  await until(() => m.docker.calls.some((c) => c.open?.session === "ref-a"))
  const unnamed = m.box.conversation("ref-a")
  assert.deepEqual(unnamed, { readable: false, says: "This conversation can't be read yet: Codex hasn't given it a name." })
  heldBack()
  const id = await starting
  assert.deepEqual(m.docker.runs.at(-1)!.named, [{ sessionId: id, file: `sessions/2026/12/14/rollout-2026-12-14T18-50-13-${id}.jsonl` }])
  await until(() => m.box.conversation("ref-a")!.readable)
  await say(m, id)
  assert.equal(m.docker.runs.at(-1)!.named.length, 1, "once it can be read, no more is asked")
  assert.equal(m.box.conversation("ref-b"), undefined)
  // The place it has inside is no place on this computer: nobody is told it as one.
  assert.ok(m.watcher.of(id).length > 0 && m.watcher.of(id).every((n) => n.path === undefined))
  await m.codex.end(id)
  assert.equal(m.box.conversation("ref-a"), undefined)
})

test("where the conversation can't be copied yet, that is said and tried again after the turn; the session itself goes on", LIMIT, async () => {
  const m = await make("iscopy")
  let can: boolean | "throws" = "throws"
  m.docker.copies = async () => {
    if (can === "throws") throw new Error("docker")
    return can
  }
  const id = await start(m, "a")
  const said = { readable: false, says: "This conversation can't be read yet: it couldn't be copied out of its container. That is tried again after each turn." }
  await until(() => m.box.conversation("ref-a")!.readable === false && (m.box.conversation("ref-a") as { says: string }).says === said.says)
  can = false
  await say(m, id)
  await until(() => m.docker.runs.at(-1)!.named.length === 2)
  assert.deepEqual(m.box.conversation("ref-a"), said)
  can = true
  await say(m, id)
  await until(() => m.box.conversation("ref-a")!.readable)
  const [first, ...more] = m.docker.runs.at(-1)!.named
  assert.ok(first!.file !== undefined && more.length === 2)
  for (const n of more) assert.deepEqual(n, first, "the file it named stays known")
})

test("TS-115: what Codex says of its conversation's place comes from inside: an id that is more than a name is none, and only the one place such a file has is believed", () => {
  const id = "019b0000-0000-7000-8000-000000000001"
  const file = `sessions/2026/12/24/rollout-2026-12-24T10-00-00-${id}.jsonl`
  assert.deepEqual(namedInside(id, `${CODEX_IN}/${file}`), { sessionId: id, file })
  for (const odd of [undefined, "", file, `/etc/${file}`, `${CODEX_IN}/auth.json`, `${CODEX_IN}/sessions/../auth.json`, `${CODEX_IN}/${file}/../../x`, `${CODEX_IN}x/${file}`, `${CODEX_IN}/${file.replace(id, "another")}`, `${CODEX_IN}/${file}\n`])
    assert.deepEqual(namedInside(id, odd), { sessionId: id }, String(odd))
  for (const odd of ["", ".", "..", "../x", "a/b", "-a", "a\0", "a b", "x".repeat(200)]) assert.equal(namedInside(odd, undefined), undefined, JSON.stringify(odd))
})

test("TS-90: until it is known whether Codex's lock holds between containers, one isolated session at a time; the next is told so, and starts once the first has ended", LIMIT, async () => {
  const m = await make("isone")
  assert.equal(m.box.limit(), 1)
  const first = await start(m, "a")
  const r = await refusal(start(m, "b"))
  assert.deepEqual([r!.cause, r!.says], ["machine_cannot", "Another isolated session is using this sign-in, and only one can at a time. Start this one when that has ended."])
  await m.codex.end(first)
  const [x, y] = await Promise.allSettled([start(m, "b"), start(m, "c")])
  assert.deepEqual([x.status, y.status].sort(), ["fulfilled", "rejected"])
  assert.equal(new CodexBox({ containers: m.docker, oneAtATime: false }).limit(), undefined)
})

test("TS-90: no code of ours asks a maker's address for anything, or Codex to renew: the address is only in the list of hosts the sign-in's page may have", () => {
  const src = path.join(import.meta.dirname, "../src")
  const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"))
  assert.ok(files.length > 20)
  const named = files.filter((f) => /openai\.com|chatgpt\.com/.test(fs.readFileSync(path.join(src, f), "utf8")))
  // TS-149: and what an isolated Codex is told on its command line, so that no project names another: said to Codex, asked by nobody here.
  assert.deepEqual(named, ["codex/accounts.ts", "codex/box.ts"])
  assert.deepEqual(fs.readFileSync(path.join(src, "codex/box.ts"), "utf8").match(/.*(?:openai|chatgpt)\.com.*/g), [`export const ITS_OWN_MAKER: readonly string[] = ["-c", 'model_provider="openai"', "-c", 'chatgpt_base_url="https://chatgpt.com/backend-api/"']`])
  for (const f of files) {
    const text = fs.readFileSync(path.join(src, f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")
    // `account/chatgptAuthTokens/refresh` is Codex asking a client for one: it is refused (`NOT_ASKS`).
    const found = /refreshToken|account\/login|(?<!"account\/)chatgptAuthTokens|auth\.json|OPENAI_API_KEY|https?\.request|fetch\(/.exec(text)?.[0]
    assert.equal(found, undefined, f)
  }
})

test("an isolated session is driven like any other: an ask, words into a turn, stopping; it is picked up again with what is its own", LIMIT, async () => {
  const m = await make("isdrive")
  const id = await start(m, "a", { caution: "ask" })
  await m.codex.send(id, "pick fruit", [])
  const ask = await m.desk.next(0)
  ask.answer({ kind: "allow" })
  await until(() => m.watcher.count(id, "turn_ended") === 1)
  await m.codex.send(id, "count slowly", [])
  assert.deepEqual(await m.codex.stop(id), { outcome: "done" })
  const run = m.docker.runs.at(-1)!
  await assert.rejects(m.codex.start({ folder: m.folder, caution: "ask", showInTerminal: false, pickUp: id }), /refused/)
  await m.codex.end(id)
  assert.equal(run.ended, true)
  assert.equal(m.watcher.kinds(id).at(-1), "left")
  // Its conversation lies in its own volume, so the next container has it.
  m.docker.onOpen = (r, world) => void (r.session === run.r.session && world.store.threads.set(id, run.world.store.threads.get(id)!))
  assert.equal(await start(m, "a", { pickUp: id }), id)
  assert.deepEqual(m.docker.runs.at(-1)!.named, run.named)
})

test("its container ends by itself in the middle of a turn: the turn is told stopped, the session has left, and nothing is started again", LIMIT, async () => {
  const m = await make("isdies")
  const id = await start(m, "a")
  await m.codex.send(id, "count slowly", [])
  await until(() => m.watcher.count(id, "turn_began") === 1)
  const n = m.docker.runs.length
  m.docker.runs.at(-1)!.world.killPrivate()
  await until(() => !m.codex.drives(id), 30_000, "let go")
  assert.deepEqual(m.watcher.kinds(id).slice(-2), ["turn_ended:stopped", "left"])
  await sleep(200)
  assert.equal(m.docker.runs.length, n)
  assert.equal(m.docker.running(), 0)
  await start(m, "b")
})

test("a start that fails, one closed in its midst and a question nobody answers leave no container behind", LIMIT, async () => {
  const m = await make("isleft", { times: { answerMs: 150 } })
  m.docker.onOpen = async (r) => {
    if (r.session) await sleep(100)
  }
  const starting = start(m, "a").then(() => "began", () => "refused")
  await until(() => opens(m).some((o) => o.session !== undefined))
  m.codex.close()
  assert.equal(await starting, "refused")
  await until(() => m.docker.running() === 0)

  const q = await make("isleft2", { times: { answerMs: 150 } })
  q.docker.onOpen = () => sleep(400)
  assert.deepEqual(await q.box.ask("codex"), { kind: "not_known", says: "It couldn't be asked whether isolated sessions are signed in." })
  await until(() => q.docker.runs.length === 1 && q.docker.running() === 0)
  await assert.rejects(q.box.ask("claude_code"))
  assert.equal(await q.box.can("claude_code"), undefined)
  // Two at once are one question.
  q.docker.onOpen = undefined
  const n = opens(q).length
  await Promise.all([q.box.ask("codex", 2_000), q.box.ask("codex", 2_000)])
  assert.equal(opens(q).length, n + 1)
})

test("without a box here Codex isn't started isolated, and never outside instead", LIMIT, async () => {
  const m = await many("isnone")
  closing.push(() => m.close())
  const r = await refusal(m.codex.start({ folder: m.folder, caution: "ask", showInTerminal: false, isolated: { reach: "internet_only", session: "x" } }))
  assert.deepEqual(r, { cause: "machine_cannot", says: "Codex can't be started isolated on this computer.", retry: "no" })
  assert.equal(m.computer.usual.runs.length, 0)
})

test("this server closes: the containers of the isolated sessions that run go with it; as root it may still start one that never asks, since nothing inside has its rights", LIMIT, async () => {
  const m = await make("isclose", {}, BOXED, true)
  const id = await start(m, "a")
  assert.ok(m.codex.drives(id))
  // Changed while it runs, the same holds: inside, yes.
  assert.deepEqual(await m.codex.setCaution(id, "ask"), { outcome: "done" })
  assert.deepEqual(await m.codex.setCaution(id, "skip_asking"), { outcome: "done" })
  await assert.rejects(m.codex.start({ folder: m.folder, caution: "skip_asking", showInTerminal: false }), /forbidden/)
  m.codex.close()
  await until(() => m.docker.running() === 0, 30_000, "its container gone")
})

test("TS-106 TS-95: what is made for a start holds no word of what is allowed or trusted, and no file that a maker or an organisation decides with; Codex is started with its own words alone", LIMIT, async () => {
  const m = await make("ismanaged")
  await start(m, "a")
  for (const o of opens(m)) {
    assert.deepEqual(o.own.files, { "AGENTS.md": "", "AGENTS.override.md": "", "config.toml": 'cli_auth_credentials_store = "file"\n', "history.jsonl": "", "hooks.json": "{}\n" })
    assert.ok([...o.own.dirs, ...Object.keys(o.own.files)].every((n) => !/requirements|managed|polic/i.test(n)))
    assert.deepEqual(Object.keys(o.env).sort(), ["CODEX_HOME", "CODEX_SQLITE_HOME"])
    // TS-149: where a project's settings hold, its maker is said above them.
    assert.deepEqual(o.args, o.session === undefined ? ["app-server"] : ["-c", 'model_provider="openai"', "-c", 'chatgpt_base_url="https://chatgpt.com/backend-api/"', "app-server"])
  }
})
