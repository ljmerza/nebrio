/**
 * The container with the real server in it: the program as the recipe lays it out, its first process, a volume, and the tests' app. The server looks
 * for nothing on this computer (`kit/nebrio-here.ts`); a container program isn't needed.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { createInterface } from "node:readline"
import { after, before, test, type TestContext } from "node:test"
import { below, Container, insideEnv, endContainer, layOut, toolsIn, until, type Inside } from "./kit/container.ts"
import { folder, wholeTree } from "./kit/tree.ts"
import { installClaude } from "../../test/agents/fake-agent.ts"
import { FakeApp } from "../../test/app/fake-app.ts"

const { version: VERSION } = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../version.json"), "utf8")) as { version: string }

const LIMIT = { timeout: 300_000 }

let at: string
let program: string
let bin: string
const undo: (() => void)[] = []
before(() => {
  at = folder({ after: (f: () => void) => void undo.push(f) } as unknown as TestContext)
  program = layOut(wholeTree(path.join(at, "t")), path.join(at, "p"))
  bin = toolsIn(at)
})
after(() => undo.forEach((f) => f()))

let volumes = 0
const volume = (): string => {
  const v = path.join(at, `v${++volumes}`)
  mkdirSync(v, { mode: 0o700 })
  return v
}
/** The first of a free row, which `NEBRIO_PORTS` names two of. */
async function freePort(): Promise<number> {
  const at = (port: number): Promise<number | null> => new Promise((done) => {
    const s = createServer().once("error", () => done(null)).listen(port, "127.0.0.1", () => {
      const { port: got } = s.address() as { port: number }
      s.close(() => done(got))
    })
  })
  for (;;) {
    const first = (await at(0))!
    if (first <= 65_533 && (await at(first + 1)) && (await at(first + 2))) return first
  }
}
async function started(t: TestContext, inside: { volume: string } & Partial<Omit<Inside, "volume">>): Promise<Container> {
  const c = new Container({ program, bin, host: "kettle", ...inside })
  t.after(() => c.child.exitCode === null && c.child.signalCode === null && endContainer(c.pid))
  await until(async () => {
    assert.equal(c.child.exitCode, null, c.log)
    return c.log.includes(`Nebrio ${VERSION} runs, with its state in `)
  }, "the server to run")
  return c
}
async function stopped(c: Container): Promise<void> {
  process.kill(c.pid, "SIGTERM")
  assert.equal(await c.ended, 0, c.log)
}
async function status(c: Container): Promise<any> {
  const r = await c.exec(["nebrio", "status", "--json"])
  assert.equal(r.code, 0, r.out)
  return JSON.parse(r.out)
}
/** `nebrio pair` inside, and the tests' app with its link. */
async function paired(c: Container): Promise<{ app: any; link: string }> {
  const p = spawn(path.join(program, "nebrio"), ["pair", "--json"], { env: insideEnv(c.inside), stdio: ["ignore", "pipe", "inherit"] })
  try {
    const lines: any[] = []
    createInterface({ input: p.stdout }).on("line", (l) => void lines.push(JSON.parse(l)))
    const { link } = await until(() => lines.shift(), "the code")
    const app = await FakeApp.pair(link)
    await until(() => lines.some((l) => l.kind === "paired"), "the server to say so")
    return { app, link }
  } finally {
    p.kill()
  }
}
const addressed = (port: number): { env: Record<string, string> } => ({ env: { NEBRIO_PHONE_ADDRESS: "127.0.0.1", NEBRIO_PORTS: `${port}-${port + 1}` } })
const open = (c: Container): Promise<unknown> => until(() => c.log.includes("phones are given"), "the way in")
const files = (d: string): string[] => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))

test("CS-20: a first start with an empty volume: an identity of its own, the way in off, healthy, and that said", LIMIT, async (t) => {
  const before = files(program)
  const [a, b] = [volume(), volume()]
  const one = await started(t, { volume: a })
  const two = await started(t, { volume: b, host: "pan" })
  const [s, other] = [await status(one), await status(two)]
  assert.equal(s.wayIn.wayIn.kind, "off")
  assert.equal(s.wayIn.statedAddress, null)
  assert.equal(s.server.status.machine, "container")
  const h = await one.healthy()
  assert.deepEqual(h, { code: 0, out: `Nebrio ${VERSION} answers and holds its volume. The way in for phones is off.\n` })
  assert.equal((await one.exec(["nebrio", "pair", "--json"])).code, 1)

  // A paired phone knows a computer by these two, so an image that brought them along would have it take each container for the other.
  assert.notEqual(s.server.status.serverId, other.server.status.serverId)
  assert.notEqual(s.wayIn.identity.fingerprint, other.wayIn.identity.fingerprint)
  assert.equal(statSync(path.join(a, "state/identity/server.key")).mode & 0o777, 0o600)
  assert.deepEqual(files(program), before)
  const settings = JSON.parse(readFileSync(path.join(a, "state/settings.json"), "utf8"))
  assert.equal(settings.projectsFolder, path.join(a, "projects"))
  await stopped(one)
  await stopped(two)
})

test("CS-19, CS-20: with an address the phone pairs by it alone, and stays paired through a rebuild, a kill and a full volume", LIMIT, async (t) => {
  const v = volume()
  const port = await freePort()
  let c = await started(t, { volume: v, ...addressed(port) })
  await open(c)
  const { app, link } = await paired(c)
  assert.doesNotMatch(link, /172\.17\.0\.2/)
  let live = await app.connect()
  const { server, serverUpdate } = live.snapshot
  assert.deepEqual([...server.addresses, server.statedAddress].filter((x: any) => x && (x.host !== "127.0.0.1" || x.port !== port)), [])
  assert.equal(server.machine, "container")
  assert.equal(serverUpdate.switch.why, "container")
  assert.match(serverUpdate.switch.howToUpdate, / docker compose build --pull --no-cache && docker compose up -d$/)
  // Isolated sessions need a container program, and there is none in here: said, and never as something that Docker's installing would mend (DESIGN §11.6).
  assert.deepEqual(server.can.sealed, { possible: false, why: "container" })
  const isolated = (await live.ask({ type: "sealed.status", refresh: false })).refused
  assert.deepEqual([isolated.cause, isolated.says], ["machine_cannot", "Nebrio runs in a container here, and isolated sessions need one of their own beside it. Install Nebrio on the computer itself to have them."])
  // The row the owner named is the server's, whole: apps, web links, hooks.
  assert.deepEqual(JSON.parse(readFileSync(path.join(v, "state/program.json"), "utf8")).ports, { apps: port, webLinks: port + 1, hooks: port + 2 })
  const { serverId } = server

  // A rebuild: another container, of another name, with the same volume.
  await stopped(c)
  await live.closed
  c = await started(t, { volume: v, host: "kettle-2", ...addressed(port) })
  live = await app.connect()
  assert.equal(live.snapshot.server.serverId, serverId)

  // Killed, and started again under its own name: nobody waits for the dead one's lock.
  await c.kill()
  const at = Date.now()
  c = await started(t, { volume: v, host: "kettle-2", ...addressed(port) })
  assert.ok(Date.now() - at < 20_000)
  live = await app.connect()
  assert.equal((await c.healthy()).code, 0)

  // A full volume is said, and is over with room again.
  writeFileSync(path.join(v, "home/fill"), "")
  assert.deepEqual(await c.healthy(), { code: 1, out: "The server answers, but its volume is full: it can keep nothing. Make room.\n" })
  rmSync(path.join(v, "home/fill"))
  assert.equal((await c.healthy()).code, 0)

  // The way in taken away: at once, healthy all the same, and for good.
  assert.equal((await c.exec(["nebrio", "way-in", "off"])).code, 0)
  await live.closed
  await assert.rejects(app.connect())
  assert.match((await c.healthy()).out, /holds its volume\. The way in for phones is off\./)
  await stopped(c)
  c = await started(t, { volume: v, host: "kettle-2", ...addressed(port) })
  // The one that gives the address has looked, and has gone.
  await until(() => below(c.pid).length === 1, "the address to be seen to")
  assert.equal((await status(c)).wayIn.wayIn.kind, "off")
  await stopped(c)
})

test("a session in it: the agent answers in a terminal, and both end when the container is asked to", LIMIT, async (t) => {
  const v = volume()
  const port = await freePort()
  const agent = installClaude(v, {})
  const project = path.join(v, "projects/kite")
  mkdirSync(project, { recursive: true })
  const c = await started(t, { volume: v, ...addressed(port), env: { ...addressed(port).env, NEBRIO_CLAUDE: agent.path } })
  await open(c)
  const { app } = await paired(c)
  const live = await app.connect()
  // An agent's update from inside: a rebuild brings it.
  const update = await live.ask("agent.update.switch.request", { change: { agent: "claude_code", on: true } })
  assert.equal(update.refused?.cause, "machine_cannot")
  assert.match(update.refused.says, /rebuild/)
  const start = { type: "session.start", folder: project, agent: "claude_code", caution: "ask", firstMessage: { messageId: "m-kite-1", text: "Look at the kite", attachments: [] } }
  let o = await live.ask(start)
  if (o.refused?.cause === "needs_trust") o = await live.ask({ ...start, trust: { questionId: o.refused.trust.id, digest: o.refused.trust.digest } })
  assert.ok(o.ok, JSON.stringify(o))
  await until(async () => (await live.ask({ type: "chat.page", conversation: { sessionId: o.ok.sessionId }, before: 1_000_000_000, limit: 60 })).ok?.entries.some((e: any) => e.kind === "reply"), "the agent's answer")
  assert.ok(agent.marks.length > 0)
  // The terminal's berth lives on without the server; it is the first process's to end.
  assert.ok(below(c.pid).some((p) => p.name === "nebrio-berth"))
  const all = below(c.pid).map((p) => p.pid)
  await stopped(c)
  assert.doesNotMatch(c.log, /made to/)
  for (const pid of all) assert.throws(() => process.kill(pid, 0), `process ${pid} is left`)
})

test("TS-15: what lies in an agent's sign-in is in nothing the container says", LIMIT, async (t) => {
  const v = volume()
  const word = "marked-word-7f3a"
  mkdirSync(path.join(v, "home/.claude"), { recursive: true })
  mkdirSync(path.join(v, "home/.codex"))
  for (const f of [".claude/.credentials.json", ".codex/auth.json"]) writeFileSync(path.join(v, "home", f), JSON.stringify({ token: word }), { mode: 0o600 })
  const c = await started(t, { volume: v })
  const said = [(await c.healthy()).out, (await c.exec(["nebrio", "status", "--json"])).out, (await c.exec(["nebrio", "logs"])).out]
  await stopped(c)
  assert.ok(![c.log, ...said].some((s) => s.includes(word)))
  assert.deepEqual(files(v).filter((f) => readFileSync(f, "latin1").includes(word)).map((f) => path.relative(v, f)).sort(), ["home/.claude/.credentials.json", "home/.codex/auth.json"])
})
