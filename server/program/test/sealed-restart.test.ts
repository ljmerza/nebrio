/** Isolated sessions over a restart of the server and of the computer: their provider, what waits in the line, and their sign-in (DESIGN §9.8, §10.30). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { endAllTerminals } from "./kit/scratch.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const KEY = "sk-glade-0123456789abcdefghijklmnop"
const GLADE = { id: "prv-glade", kind: "anthropic_compatible", name: "Glade", address: "https://api.glade.example/anthropic", models: { main: "glade-large" }, key: KEY, revision: "rev-g-1" }
/** The provider kept as `provider.save` keeps it: saving asks its address, and there is no network here. */
const withGlade = (x: SealedWorld): Promise<unknown> => x.s.storage.providers.save(structuredClone(GLADE) as never)
const start = (x: SealedWorld): ReturnType<typeof yes> =>
  yes(x.live, "session.start", { folder: x.folder, agent: "claude_code", caution: "skip_asking", providerId: GLADE.id, sealed: { readFolders: [], network: "internet_only" } })
const card = (x: SealedWorld, id: string): any => x.s.watcher.get(id)?.summary
const using = (x: SealedWorld): number => x.s.accounts.providers.list().find((p) => p.id === GLADE.id)!.sessionsUsing

test("an isolated session with a provider of the person's own is named by it, goes on after a restart of the server with the same one, and takes words", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await withGlade(x)
    const { answer } = await start(x)
    assert.ok(answer.ok, JSON.stringify(answer))
    const id = answer.ok.sessionId as string
    await until(() => card(x, id)?.provider.id === GLADE.id, "the card to name its provider", 30_000)
    assert.deepEqual([card(x, id).provider.name, using(x)], ["Glade", 1])
    assert.equal(card(x, id).caution, "skip_asking")
    await x.restart()
    await until(() => card(x, id)?.sealed, "the card to be back")
    assert.equal(card(x, id).caution, "skip_asking", "it works without asking as before, and its card says so")
    assert.equal(x.live.snapshot.sessions.find((s: any) => s.id === id).caution, "skip_asking")
    assert.equal(x.d.containers().length, 1, "it goes on")
    assert.deepEqual([card(x, id).stop, card(x, id).provider.id, card(x, id).provider.name, using(x)], [undefined, GLADE.id, "Glade", 1])
    assert.equal(x.live.snapshot.sessions.find((s: any) => s.id === id).provider.name, "Glade", "and so the phone has it")
    const said = await x.live.ask("message.send", { sessionId: id, messageId: "m-0001", text: "count the trees", attachments: [] })
    assert.ok(said.ok, JSON.stringify(said))
    await until(() => card(x, id).lastWords?.text?.includes("Seen to: count the trees") || JSON.stringify(card(x, id)).includes("Seen to: count the trees"), "its answer")
  }))

test("a provider taken away while the server was off: its session is ended, and its card says why and never another provider's name", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    await withGlade(x)
    const { answer } = await start(x)
    const id = answer.ok.sessionId as string
    await until(() => card(x, id)?.provider.id === GLADE.id, "the card", 30_000)
    await x.restart(() => {
      const f = path.join(x.w.state, "providers.json")
      const p = JSON.parse(fs.readFileSync(f, "utf8"))
      delete p.providers[0].key
      p.providers[0].removedAt = Date.now()
      fs.writeFileSync(f, JSON.stringify(p))
    })
    await until(() => x.d.containers().length === 0, "it to be ended")
    await until(() => card(x, id)?.state.kind === "at_rest", "its card")
    assert.match(card(x, id).state.failure.text, /doesn't have its provider's key any more, so it was ended/)
    assert.deepEqual([card(x, id).provider, card(x, id).sealed.overBecause], [{ id: GLADE.id, name: "Glade" }, "broke"])
  }))

// ---- the line

const other = (x: SealedWorld, n: string): string => {
  const f = path.join(x.w.home, "projects", n)
  fs.mkdirSync(f, { recursive: true })
  return f
}
const waits = async (x: SealedWorld, n: string, more: object = {}): Promise<string> => {
  const r = await x.sealed([`task ${n}`, "--wait", "--no-follow", "--json", "--folder", other(x, n)], more)
  assert.equal(r.code, 0, r.out + r.err)
  return lines(r.out)[0].waitId
}
/** One place, one that has it, and `names` behind it. */
const lineOf = async (x: SealedWorld, ...names: string[]): Promise<string[]> => {
  x.hold.now = true
  assert.equal((await x.sealed(["limit", "1"])).code, 0)
  assert.equal((await x.sealed(["take the place", "--no-follow"])).code, 0)
  const out: string[] = []
  for (const n of names) out.push(await waits(x, n))
  return out
}
/** As the computer's own restart: every terminal and container is gone. */
const reboot = async (x: SealedWorld): Promise<void> => {
  await endAllTerminals(x.w.state)
  fs.writeFileSync(path.join(x.d.dir, "containers.json"), "[]")
}
const line = (x: SealedWorld): any => x.s.core.picture.view().sealedLine
const entry = (x: SealedWorld, waitId: string): any => line(x)?.waiting.find((w: any) => w.waitId === waitId)
/** Begun: its place in the line is empty, and one runs whose id it goes by. */
const runs = async (x: SealedWorld, waitId: string): Promise<boolean> => {
  if (entry(x, waitId)) return false
  const r = await x.sealed(["status", waitId, "--json"])
  return r.code === 0 && JSON.parse(r.out).sessions[0]?.state === "running"
}

test("TS-3: what waits when the computer starts again begins in its order as places come free; none of it is lost", () =>
  withSealed({}, async (x) => {
    const [a, b] = await lineOf(x, "a", "b")
    await x.restart(() => reboot(x))
    await until(() => runs(x, a!), "the first to begin", 30_000)
    assert.deepEqual([entry(x, b!).state.kind, entry(x, b!).place], ["waiting", 1])
    assert.equal((await x.sealed(["stop", a!])).code, 0)
    await until(() => runs(x, b!), "the second to begin", 30_000)
    assert.deepEqual(line(x).waiting, [])
  }))

test("with Docker not up yet they wait, and begin once it is; one whose folder is gone could not start, and one switched off meanwhile never does", () =>
  withSealed({}, async (x) => {
    const [a, b] = await lineOf(x, "a", "b")
    await x.restart(async () => {
      await reboot(x)
      x.d.down.now = true
      fs.rmdirSync(path.join(x.w.home, "projects", "a"))
    })
    await new Promise((r) => setTimeout(r, 1_000))
    assert.deepEqual([entry(x, a!).state.kind, entry(x, b!).state.kind], ["waiting", "waiting"])
    x.d.down.now = false
    await until(() => runs(x, b!), "the second to begin", 40_000)
    assert.deepEqual([entry(x, a!).state.kind, entry(x, a!).state.why], ["could_not_start", "folder_gone"])
    const c = await waits(x, "c")
    assert.equal((await x.sealed(["off"])).code, 0)
    await until(() => entry(x, c)?.state.kind === "could_not_start", "it to be let go")
    assert.match(entry(x, c).state.says, /turned off|are off/)
  }))

test("one whose asking session the new server hasn't seen yet isn't lost; one whose session is gone says so", () =>
  withSealed({}, async (x) => {
    const { answer } = await yes(x.live, "session.start", { folder: other(x, "asker"), agent: "claude_code", caution: "accept_edits" })
    assert.ok(answer.ok, JSON.stringify(answer))
    const asker: string = answer.ok.sessionId
    const pid = await until(() => x.s.watcher.get(asker)?.pid, "the session that asks")
    await lineOf(x)
    const from = (p: number): object => ({ parents: async () => [{ pid: p, argv: ["/home/priya/.local/bin/claude"], marked: false }] })
    const a = await waits(x, "a", from(pid))
    const gone = await waits(x, "b", from(9_400_001))
    assert.equal(entry(x, a).startedBy.sessionId, asker)
    // Only the containers are gone: the session that asked runs on in its terminal.
    await x.restart(() => fs.writeFileSync(path.join(x.d.dir, "containers.json"), "[]"))
    await until(() => runs(x, a), "it to begin", 30_000)
    assert.equal((await x.sealed(["stop", a])).code, 0)
    assert.equal(entry(x, gone).state.kind, "waiting", "for a while its session may still show itself")
    x.skew.ms += 10 * 60_000
    await until(() => entry(x, gone)?.state.kind === "could_not_start", "the other to be out", 30_000)
    assert.equal(entry(x, gone).state.why, "asker_gone")
  }))

// ---- the sign-in

test("`sealed status` says of the isolated sessions' sign-in what their box answers now, also after a restart; with Docker away nobody can say", () =>
  withSealed({}, async (x) => {
    const says = async (): Promise<string> => JSON.parse((await x.sealed(["status", "--json"])).out).status.signIn.state
    assert.equal(await says(), "ready")
    await x.restart()
    await until(async () => (await says()) === "ready", "it to be known again")
    const f = path.join(x.d.dir, "volumes.json")
    const all = JSON.parse(fs.readFileSync(f, "utf8"))
    fs.writeFileSync(f, JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { ...(v as object), signedIn: false }]))))
    await until(async () => (await says()) !== "ready", "it to be seen that it is signed out inside")
    x.d.down.now = true
    assert.notEqual(await says(), "ready")
  }))
