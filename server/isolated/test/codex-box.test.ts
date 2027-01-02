/** The containers Codex's own piece asks for: a session's, one to sign in, and one to ask it something. No Codex and no Docker is run. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { CODEX_VOLUME, VOLUME as CLAUDE_VOLUME } from "../../box/test/helpers/box-agent.ts"
import { OWN_DIRS, OWN_FILES } from "../../codex/src/codex/box.ts"
import type { BoxRun } from "../../codex/src/index.ts"
import { LABEL_SERVER } from "../../box/src/container.ts"
import { SAYS } from "../../box/src/words.ts"
import { COPY_EVERY_MS } from "../../box/src/codex-copy.ts"
import { sessionVolume } from "../../box/src/session-volumes.ts"
import { codexPy } from "../../box/test/helpers/box-agent.ts"
import { line, until } from "../../box/test/helpers/lab.ts"
import { NARROW } from "./helpers/shelf.ts"
import { sample, SECRETS, SESSION, SESSION2, World, type Asked, type WorldOptions } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const VOLUME = CODEX_VOLUME
const AT = "/home/sealed/.codex"
const CODEX: Asked = { agent: "codex" }
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, { codex: true, ...o })
const mountsOf = (args: string[]) => args.filter((_a, i) => args[i - 1] === "--mount")
const OWN = { dirs: OWN_DIRS, files: OWN_FILES }
const runs = (w: World): string[] => fs.readdirSync(path.join(w.state, "sealed", ".runs"))
/** What Codex's piece asks for: outside any session, unless `o` says one. */
const short = (o: Partial<BoxRun> = {}): BoxRun => ({ volume: VOLUME, at: AT, own: OWN, env: { CODEX_HOME: AT, CODEX_SQLITE_HOME: `${AT}/sqlite` }, args: ["app-server"], terminal: false, reach: "nothing", ...o })
const inSession = (session: string): BoxRun => short({ session, reach: "internet_only" })
const refusal = async (w: World, o: Asked): Promise<any> => {
  const r: any = await w.start({ ...CODEX, ...o })
  assert.equal(r.ok, false, JSON.stringify(r))
  return r.refused
}

test("TS-86 TS-107: a session of Codex's: its own folder whole, of the box the one file, its program by its own path, and nothing of Claude Code's", TIMEOUT, async (t) => {
  const w = await world(t)
  const r = await w.begin({ ...CODEX, env: { ANTHROPIC_API_KEY: SECRETS.key, OPENAI_API_KEY: SECRETS.key } })
  const { run, name } = w.box()
  const m = mountsOf(run)
  const { isolated } = w.codexStarts[0]
  const volume = sessionVolume(SESSION)
  assert.deepEqual([isolated.reach, isolated.session, isolated.own], ["internet_only", SESSION, undefined])
  assert.deepEqual(m.filter((x) => x.includes("type=volume")), [`type=volume,src=${volume},dst=${AT}`, `type=volume,src=${VOLUME},dst=${AT}/auth.json,volume-subpath=auth.json`])
  assert.ok(!m.some((x) => x.startsWith("type=bind") && x.includes(`dst=${AT}`)), "nothing of the server's lies in there")
  assert.ok(m.some((x) => x.endsWith("dst=/opt/codex/codex,readonly")))
  assert.ok(!m.some((x) => x.includes("/.claude") || x.includes("claude-code")))
  assert.ok(!JSON.stringify([w.docker.calls, w.codexStarts]).includes(SECRETS.key))
  assert.equal(w.record(r.sessionId).signIn, "box")
  assert.deepEqual([w.record(r.sessionId).keptWith, runs(w)], [SESSION, [SESSION]], "named by Codex, in the folder it was made ready with")

  // What Codex's piece runs is this container, in this folder and with this reach, and nothing else.
  const box = w.sealed.codexBox!
  const c = await box.open(inSession(SESSION))
  assert.deepEqual([c.args.slice(0, 2), c.args.includes(name), c.args.slice(-6)], [["exec", "-i"], true, ["python3", "-I", "/usr/local/lib/nebrio-box/codex.py", "run", "/opt/codex/codex", "app-server"]])
  assert.ok([`CODEX_HOME=${AT}`, `CODEX_SQLITE_HOME=${AT}/sqlite`, `NEBRIO_BOX_LAY=${JSON.stringify(OWN)}`].every((x) => c.args.includes(x)))
  for (const other of [{ reach: "home_network" }, { session: undefined }, { session: SESSION2 }, { terminal: true }, { volume: CLAUDE_VOLUME }, { at: "/x" }]) {
    await assert.rejects(box.open({ ...inSession(SESSION), ...other } as never), JSON.stringify(other))
  }
  await c.end()
  await c.end()
  assert.deepEqual(w.docker.names(), [])
  assert.ok(w.docker.volumes.has(volume), "the session's own, for when it goes on")
})

test("TS-90: one of Codex's at a time, beside those of Claude Code; the next one waits", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin()
  const r = await w.begin({ ...CODEX, sessionId: SESSION2, folder: w.other })
  const no = await refusal(w, { folder: w.project(1), sessionId: "4e1c9d95-9d76-4c41-ad76-3a9e9f4f5a04" })
  assert.deepEqual([no.cause, no.retry, no.says], ["machine_cannot", "later", SAYS.box.oneAtATime])
  await w.end(r.sessionId)
  await w.begin({ ...CODEX, folder: w.project(1), sessionId: "4e1c9d95-9d76-4c41-ad76-3a9e9f4f5a05" })
})

test("TS-53: Codex can be held to no list yet: with places it is refused in the contract's words, before anything is looked at", TIMEOUT, async (t) => {
  const w = await world(t)
  w.docker.calls.length = 0
  assert.deepEqual(await refusal(w, { network: "less", less: NARROW("docs.python.org") }), sample("session.start.answer~not-shut-for-this-agent").refused)
  assert.equal((await refusal(w, { network: "less", less: NARROW("pypi.org") })).cause, "not_shut")
  // Whoever comes past the first look: the runner itself says the same.
  const facts: any = await w.weigh(CODEX)
  const past: any = await w.launch(SESSION, { ...facts, network: "less", less: NARROW("pypi.org"), mayReach: ["pypi.org"] })
  assert.deepEqual(past.refused, sample("session.start.answer~not-shut-for-this-agent").refused)
  assert.deepEqual(w.docker.calls.filter((c) => c[0] === "run"), [])
  assert.equal((await refusal(w, { browser: true, sessionId: SESSION2 })).says, SAYS.noBrowserInCodex)
})

test("without its program there is no box of Codex's, and it is said", TIMEOUT, async (t) => {
  const w = await World.make(t)
  assert.equal(w.sealed.codexBox, null)
  assert.equal((await refusal(w, {})).cause, "not_shut")
})

test("no box yet, another server's box: nothing is started, each says why, and nobody else's is made, given or deleted", TIMEOUT, async (t) => {
  const w = await world(t)
  const box = w.sealed.codexBox!
  w.docker.volumes.delete(VOLUME)
  assert.equal((await refusal(w, {})).says, SAYS.box.missing)
  assert.equal(await box.volume("look", VOLUME), "not_there")
  assert.equal(w.docker.volumes.has(VOLUME), false, "no look makes one")
  assert.equal(await box.volume("make", VOLUME), "there")
  const r = await w.begin({ ...CODEX, sessionId: SESSION2 })
  await w.end(r.sessionId)
  assert.equal(await box.volume("delete", VOLUME), "not_there")
  const anothers = { [LABEL_SERVER]: "another" }
  w.docker.volumes.set(VOLUME, anothers)
  assert.deepEqual(await box.can(), { ok: false, says: SAYS.box.anothers })
  for (const what of ["look", "make", "delete"] as const) assert.equal(await box.volume(what, VOLUME), null)
  assert.equal(w.docker.volumes.get(VOLUME), anothers)
  assert.equal(await box.volume("delete", CLAUDE_VOLUME), null)
  assert.deepEqual(w.docker.names(), [])
})

test("signing in reaches Codex's own page for that and nothing else; asking it something reaches nothing; both are gone afterwards", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.lab.site("auth.openai.com", "160.79.104.30")
  await w.lab.site("chatgpt.com", "160.79.104.31")
  const box = w.sealed.codexBox!
  const c = await box.open(short({ args: ["login"], terminal: true, reach: "signing_in", hosts: ["auth.openai.com"] }))
  assert.deepEqual([c.args[0], c.args.includes("-t"), c.args.slice(-2)], ["run", true, ["/opt/codex/codex", "login"]])
  assert.match(c.args[c.args.indexOf("--network") + 1]!, /^container:/)
  assert.deepEqual(mountsOf(c.args).filter((m) => m.includes(w.home) && !m.includes(w.state) || m.includes("door.sock")), [])
  const porch = w.docker.names().find((n) => n.endsWith("-net"))!
  const sock = path.join(w.docker.source(porch, "/run/nebrio-box"), "door.sock")
  const at = async (to: string) => (await line(sock, { t: "connect", to, port: 443 })).a?.ok
  assert.deepEqual([await at("auth.openai.com"), await at("chatgpt.com"), await at("platform.claude.com")], [true, false, false])
  await c.end()
  assert.deepEqual(w.docker.names(), [])
  const a = await box.open(short())
  assert.equal(a.args[a.args.indexOf("--network") + 1], "none")
  assert.ok(a.args.includes("-i") && !a.args.includes("-t"))
  await a.end()
  for (const bad of [{ hosts: ["magpie.example"], reach: "signing_in" }, { reach: "internet_only" }, { volume: CLAUDE_VOLUME }, { session: SESSION }]) {
    await assert.rejects(box.open(short(bad as never)), JSON.stringify(bad))
  }
  assert.deepEqual([w.docker.names(), runs(w)], [[], []])
})

test("an organisation's rules for Codex hold inside as they stand", TIMEOUT, async (t) => {
  const w = await world(t)
  const rules = path.join(w.root, "etc", "codex")
  fs.mkdirSync(rules, { recursive: true })
  await w.begin(CODEX)
  const c = await w.sealed.codexBox!.open(short())
  for (const args of [w.box().run, c.args]) assert.ok(mountsOf(args).includes(`type=bind,src=${rules},dst=/etc/codex,readonly`))
  await c.end()
})

test("DESIGN §10.21: a Codex that can't run inside is said in the contract's words and nothing is started; what Docker itself can't do isn't said of Codex", TIMEOUT, async (t) => {
  const w = await world(t)
  w.codex.version = { code: 126, stdout: "", stderr: "codex: Exec format error" }
  const no = await refusal(w, {})
  assert.deepEqual([no.cause, no.says], ["machine_cannot", SAYS.answers.cannotRun("Codex")])
  assert.deepEqual([w.docker.names(), runs(w)], [[], []])
  const asked = () => w.docker.calls.filter((c) => c[0] === "run" && c.at(-1) === "--version")
  assert.equal(asked()[0]![asked()[0]!.indexOf("--network") + 1], "none")
  assert.ok(!asked()[0]!.some((a) => a.includes("type=volume")), "nothing of anybody's lies in there")
  // Looked at again each time while it can't, once where it can.
  w.codex.version = { code: 125, stdout: "", stderr: "docker: Error response from daemon" }
  await w.end((await w.begin({ ...CODEX, sessionId: "4e1c9d95-9d76-4c41-ad76-3a9e9f4f5a05" })).sessionId)
  w.codex.version = { code: 0, stdout: "codex-cli 0.148.0\n", stderr: "" }
  for (const sessionId of [SESSION2, "4e1c9d95-9d76-4c41-ad76-3a9e9f4f5a06"]) await w.end((await w.begin({ ...CODEX, sessionId })).sessionId)
  assert.equal(asked().length, 3)
})

/** Codex's own file of a conversation, below the day it began on. */
const fileOf = (id: string): string => `sessions/2026/12/23/rollout-2026-12-23T10-00-00-${id}.jsonl`
const lines = (from: number, n: number): string => Array.from({ length: n }, (_, i) => `${JSON.stringify({ type: "response_item", payload: { n: from + i } })}\n`).join("")
/** Where the readers look for it. */
const copyOf = (w: World, id: string): string => path.join(w.state, "less-reach", id, "agent", fileOf(id))
const read = (p: string): string | null => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null)
async function talking(w: World, sessionId = SESSION, pickUp?: string) {
  const r = await w.begin({ ...CODEX, sessionId, ...(pickUp !== undefined ? { folder: w.other } : {}) })
  const c = await w.sealed.codexBox!.open(inSession(sessionId))
  return { id: r.sessionId, c, own: w.codex.folder(w.box(sessionId).name) }
}
const put = (own: string, name: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(own, name)), { recursive: true })
  fs.appendFileSync(path.join(own, name), text)
}

test("TS-86: of a session's volume the one conversation Codex named is copied out, as it grows and whole at the end, and nothing else", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, c, own } = await talking(w)
  const another = "019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b"
  put(own, fileOf(another), "another's\n")
  put(own, "history.jsonl", "not asked for\n")
  assert.equal(await c.named({ sessionId: id }), false, "it isn't written yet")
  put(own, fileOf(id), `${lines(0, 3)}{"half`)
  assert.equal(await c.named({ sessionId: id }), true)
  assert.equal(read(copyOf(w, id)), lines(0, 3), "whole lines alone")
  assert.equal(await c.named({ sessionId: another }), false, "one session, one conversation")
  // As it grows: no sooner than its time.
  put(own, fileOf(id), `":1}\n${lines(3, 2)}`)
  const n = w.codex.reads.length
  const since = w.h.now
  await until(() => {
    w.h.move(1000)
    return read(copyOf(w, id)) === `${lines(0, 3)}{"half":1}\n${lines(3, 2)}`
  })
  assert.ok(w.h.now - since >= COPY_EVERY_MS)
  assert.equal(w.codex.reads[n]!.ask.from, Buffer.byteLength(lines(0, 3)), "only what is new")
  // A line longer than one part, and the last words before it ends.
  const long = `${JSON.stringify({ long: "x".repeat(3 * 1024 * 1024) })}\n`
  put(own, fileOf(id), `${long}${lines(5, 1)}`)
  await c.end()
  assert.equal(read(copyOf(w, id)), `${lines(0, 3)}{"half":1}\n${lines(3, 2)}${long}${lines(5, 1)}`)
  assert.ok(w.codex.reads.every((r) => r.ask.id === id))
  const kept = fs.readdirSync(path.join(w.state, "less-reach"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl") || f.endsWith(".new"))
  assert.deepEqual(kept, [path.join(id, "agent", fileOf(id))])
})

test("TS-86: what the session put in its conversation's place is not read: a link, a folder, another place; and it is never named as another session", TIMEOUT, async (t) => {
  const w = await world(t)
  const first = await w.begin(CODEX)
  await w.end(first.sessionId)
  const { id, c, own } = await talking(w, SESSION2)
  const outside = path.join(w.root, "outside")
  fs.writeFileSync(outside, "mine\n")
  const at = path.join(own, fileOf(id))
  fs.mkdirSync(path.dirname(at), { recursive: true })
  fs.symlinkSync(outside, at)
  assert.equal(await c.named({ sessionId: id }), false)
  fs.rmSync(at)
  fs.mkdirSync(at)
  assert.equal(await c.named({ sessionId: id }), false)
  fs.rmSync(path.join(own, "sessions"), { recursive: true })
  fs.symlinkSync(w.folder, path.join(own, "sessions"))
  assert.equal(await c.named({ sessionId: id }), false)
  const n = w.codex.reads.length
  put(own, "auth.json", "")
  for (const file of ["auth.json", "../outside", `sessions/../../${fileOf(id)}`, `sessions/2026/12/23/rollout-x-${SESSION}.jsonl`]) assert.equal(await c.named({ sessionId: id, file }), false, file)
  for (const sessionId of [first.sessionId, "../x", ""]) assert.equal(await c.named({ sessionId }), false, sessionId)
  assert.equal(w.codex.reads.length, n, "refused before anything is asked")
  assert.equal(read(copyOf(w, id)), null)
  assert.equal(await (await w.sealed.codexBox!.open(short())).named({ sessionId: id }), false, "no session, no conversation")
})

test("STORAGE §2.9: picked up, a session of Codex's has the volume it had; a lost one begins anew, with the conversation the server has put back", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, c, own } = await talking(w)
  w.cards.set(id, { agent: "codex" } as never)
  put(own, fileOf(id), lines(0, 2))
  await c.named({ sessionId: id })
  await w.end(id)
  const again = async () => {
    const r = await w.back(id, CODEX)
    assert.ok(r.ok, JSON.stringify(r))
    const at = w.codexStarts.at(-1)!.isolated.session as string
    const run = [...w.docker.runs.values()].findLast((a) => a.some((x) => x.includes(`src=${sessionVolume(at)},dst=${AT}`)))!
    return { at, m: mountsOf(run), c: await w.sealed.codexBox!.open(inSession(at)) }
  }
  const one = await again()
  assert.equal(one.at, SESSION)
  assert.ok(!one.m.some((x) => x.includes("nebrio-before")))
  put(own, fileOf(id), lines(2, 1))
  assert.equal(await one.c.named({ sessionId: id, file: fileOf(id) }), true)
  assert.equal(read(copyOf(w, id)), lines(0, 3))
  await w.end(id)
  w.docker.volumes.delete(sessionVolume(SESSION))
  const two = await again()
  const before = two.m.find((x) => x.includes("dst=/run/nebrio-before"))!
  assert.match(before, new RegExp(`src=${fs.realpathSync(w.state)}/less-reach/${id}/agent/sessions,.*readonly`))
})

test("one of Codex's doesn't outlive the server that spoke with it: at the next start it is ended, and what it said meanwhile is kept", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, c, own } = await talking(w)
  put(own, fileOf(id), lines(0, 1))
  await c.named({ sessionId: id })
  await w.restart({ while: () => put(own, fileOf(id), lines(1, 2)) })
  assert.deepEqual([w.docker.names(), runs(w)], [[], []])
  assert.equal(w.record(id).look.kind, "nothing_found")
  assert.equal(read(copyOf(w, id)), lines(0, 3))
})

test("DESIGN §10.21: in Codex's folder what its piece names is laid in where it isn't there; nothing is written over, no link is followed; then Codex goes on in the same process", TIMEOUT, async (t) => {
  const w = await world(t)
  const at = path.join(w.root, "codex-home")
  const before = path.join(w.root, "before")
  const outside = path.join(w.root, "outside")
  for (const d of [at, before, outside]) fs.mkdirSync(d)
  fs.writeFileSync(path.join(at, "config.toml"), "the session's own")
  fs.symlinkSync(outside, path.join(at, "skills"))
  const back = fileOf(SESSION).slice("sessions/".length)
  put(before, back, lines(0, 1))
  const lay = { dirs: ["skills/made", "log", "a/b"], files: { "config.toml": "ours", "skills/x.md": "ours", "a/new.md": "ours" } }
  const env = { CODEX_HOME: at, NEBRIO_BOX_LAY: JSON.stringify(lay), NEBRIO_BOX_BEFORE: before }
  const r = codexPy(["run", "/bin/sh", "-c", "echo in $CODEX_HOME ${NEBRIO_BOX_LAY-none} $1", "x", "last"], env)
  assert.deepEqual([r.code, r.stdout], [0, `in ${at} none last\n`], r.stderr)
  assert.deepEqual([read(path.join(at, "config.toml")), read(path.join(at, "a", "new.md")), fs.statSync(path.join(at, "log")).isDirectory(), fs.statSync(path.join(at, "a", "b")).isDirectory()], ["the session's own", "ours", true, true])
  assert.deepEqual(fs.readdirSync(outside), [])
  assert.equal(read(path.join(at, "sessions", back)), lines(0, 1))
  put(at, `sessions/${back}`, lines(1, 1))
  assert.equal(codexPy(["run", "/bin/true"], env).code, 0)
  assert.equal(read(path.join(at, "sessions", back)), lines(0, 2), "what it has is its own")
  assert.equal(codexPy(["run", path.join(w.root, "no-such-program")], env).code, 126)
  for (const bad of ["../x", "/x", "a//b", "."]) assert.notEqual(codexPy(["run", "/bin/true"], { ...env, NEBRIO_BOX_LAY: JSON.stringify({ dirs: [bad], files: {} }) }).code, 0, bad)
})
