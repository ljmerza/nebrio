/** `nebrio work` (PROTOCOL §11.18): the server's half on the real store and a clock of the test's own, and the command against a made-up socket. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { openServerStorage, realDisk } from "../../storage/src/index.ts"
import { SESSION_KEY_VARIABLE } from "../../terminals/src/names.ts"
import { WORK_NAME_CHARS, WORK_WAIT_MS, WORK_WORDS_CHARS } from "../src/numbers.ts"
import { Work } from "../src/work.ts"
import { sample, withOwner } from "./kit/owner.ts"
import { makeWorld } from "./kit/scratch.ts"

/** Two sessions, "a" (program 10) and "b" (program 20), and the owner's own shell (30). 40 is a program that let go; its terminal's key is a's. */
async function withWork(f: (x: { work: Work; now: { at: number }; storage: Extract<Awaited<ReturnType<typeof openServerStorage>>, { ok: true }>["storage"]; changed: string[] }) => Promise<void>): Promise<void> {
  const w = makeWorld()
  const now = { at: 1_797_238_800_000 }
  const opened = await openServerStorage({ root: w.state, disk: realDisk, clock: { now: () => now.at }, notify: () => {}, settings: { projectsFolder: w.home, phoneWayIn: false, withCodex: false } })
  assert.ok(opened.ok)
  const changed: string[] = []
  const p = (pid: number, ppid: number, ...argv: string[]) => ({ pid, ppid, start: `s${pid}`, argv })
  const all = [p(1, 0, "init"), p(10, 1, "agent"), p(11, 10, "bash"), p(12, 11, "make"), p(20, 1, "agent"), p(21, 20, "bash"), p(30, 1, "bash"), p(40, 1, "script")]
  const work = new Work({
    clock: { now: () => now.at } as never,
    computer: { processes: async () => all },
    awaited: opened.storage.awaited,
    watcher: { sessionOfProcess: (pid: number) => ({ 10: "a", 20: "b" })[pid], workChanged: (id: string) => void changed.push(id), list: () => [{ id: "a", terminalId: "t-a" }] } as never,
    terminals: { terminalOfKey: (key: string) => (key === "key-of-a" ? "t-a" : undefined) } as never,
  })
  try {
    await f({ work, now, storage: opened.storage, changed })
  } finally {
    await opened.storage.awaited.idle()
    w.done()
  }
}
const begun = async (work: Work, pid: number, name = "Build"): Promise<string> => {
  const r = await work.begin({ pid }, name)
  assert.ok(r.ok, JSON.stringify(r))
  return r.workId
}
const says = (name: string): string => sample(name).says

test("T-19.3, TS-139 (owner_program): announced under the session the caller's process stands below, or the one whose key it has; in the owner's shell there is none; another's id is the same as none", () =>
  withWork(async ({ work, storage }) => {
    const ofB = await begun(work, 21)
    assert.equal(storage.awaited.announced()[0]!.sessionId, "b")
    const byKey = await work.begin({ pid: 40, key: "key-of-a" }, "Let go")
    assert.ok(byKey.ok && byKey.sessionId === "a")
    for (const who of [{ pid: 30 }, { pid: 40 }, { pid: 40, key: "no such key" }, { pid: 999 }]) {
      assert.deepEqual(await work.begin(who, "x"), { ok: false, cause: "no_session", says: says("cli.refused~no-session") })
    }
    const none = { ok: false, cause: "not_found", says: says("cli.refused~not-found-work") }
    for (const pid of [12, 30]) for (const id of [ofB, "w-00000000"]) {
      assert.deepEqual(await work.end({ pid }, id, "done"), none)
      assert.deepEqual(await work.say({ pid }, id, "mine now"), none)
    }
    const b = storage.awaited.announced().find((x) => x.workId === ofB)!
    assert.deepEqual([b.ended, b.last], [undefined, undefined])
  }))

test("a program first seen below a session is still that session's when its parents are gone; one with another start isn't", () =>
  withWork(async ({ work, storage }) => {
    const living = [{ pid: 40, began: "s40" }]
    await storage.awaited.looked([{ sessionId: "b", process: { pid: 40, began: "another" } }], living)
    assert.equal((await work.begin({ pid: 40 }, "x")).ok, false)
    await storage.awaited.looked([{ sessionId: "b", process: living[0]! }], living)
    const r = await work.begin({ pid: 40 }, "x")
    assert.ok(r.ok && r.sessionId === "b")
  }))

test("TS-140 (agent_folder): 50 at once and 200 begun in an hour, for each session by itself; a refused one doesn't count; one word a second is taken, the rest passed over", () =>
  withWork(async ({ work, now, storage, changed }) => {
    const ids: string[] = []
    for (let i = 0; i < 50; i++) ids.push(await begun(work, 12))
    const full = { ok: false, cause: "too_many", says: says("cli.refused~too-many-announced") }
    for (let i = 0; i < 300; i++) assert.deepEqual(await work.begin({ pid: 12 }, "one more"), full)
    await begun(work, 21)
    changed.length = 0
    for (let i = 0; i < 100; i++) assert.deepEqual(await work.say({ pid: 12 }, ids[0]!, `word ${i}`), { ok: true })
    assert.equal(changed.length, 1)
    assert.match(JSON.stringify(storage.awaited.announced().find((x) => x.workId === ids[0])!.last), /word 0/)
    now.at += 1_000
    await work.say({ pid: 12 }, ids[0]!, undefined, { done: 3, of: 12 })
    assert.deepEqual([changed.length, storage.awaited.announced().find((x) => x.workId === ids[0])!.progress], [2, { done: 3, of: 12 }])
    for (let n = 50; n < 200; n++) {
      await work.end({ pid: 12 }, ids.pop()!, "done")
      ids.push(await begun(work, 12))
    }
    await work.end({ pid: 12 }, ids.pop()!, "done")
    const hourly = await work.begin({ pid: 12 }, "x")
    assert.ok(!hourly.ok && hourly.cause === "too_many")
    assert.match(hourly.says, /200 pieces of work within an hour/)
    now.at += 3_600_000
    await begun(work, 12)
  }))

test("TS-141 (lookalike_text): a script's name and words are masked, cleaned and cut before they are kept", () =>
  withWork(async ({ work, storage }) => {
    const secret = "ghp_" + "a1B2c3D4e5F6".repeat(3)
    const id = await begun(work, 12, `Build\u202e\u001b[31m ${secret} ${"long ".repeat(60)}`)
    await work.end({ pid: 12 }, id, "failed", `${secret}\n${"w".repeat(900)}`)
    const it = storage.awaited.announced()[0]!
    const text = JSON.stringify([it.name, it.last])
    assert.ok(!text.includes(secret) && !/[\u202e\u001b]|\\u001b/.test(text), text)
    assert.ok([...it.name.text].length <= WORK_NAME_CHARS && [...it.last!.text].length <= WORK_WORDS_CHARS)
    assert.equal(it.ended!.how, "failed")
  }))

test("an ended one stays as it ended, and a second end is no fault; --pid must be a process that runs", () =>
  withWork(async ({ work, storage }) => {
    const id = await begun(work, 12)
    assert.deepEqual(await work.end({ pid: 12 }, id, "stopped"), { ok: true })
    assert.deepEqual(await work.end({ pid: 12 }, id, "done"), { ok: true })
    assert.equal(storage.awaited.announced()[0]!.ended!.how, "stopped")
    const r = await work.begin({ pid: 12 }, "x", 999)
    assert.ok(!r.ok && r.cause === "usage")
    const of = await work.begin({ pid: 12 }, "x", 30)
    assert.ok(of.ok)
    assert.equal(storage.awaited.announced().find((x) => x.workId === of.workId)!.process.pid, 30)
  }))

test("the command: `begin` prints the id alone, or the sample's record; what is said goes on as it was typed", () =>
  withOwner((cmd) => ({ ok: true, ...(cmd.do === "begin" ? sample("cli.work.begun") : {}) }), async (x) => {
    const want = sample("cli.work.begun")
    assert.deepEqual(await x.run(["work", "begin", "Build", "the", "app"]), { code: 0, out: `${want.workId}\n`, err: "", asked: [] })
    assert.deepEqual(JSON.parse((await x.run(["work", "begin", "Build", "--pid", "77", "--json"], { env: { ...x.w.env, [SESSION_KEY_VARIABLE]: "k1" } })).out), want)
    for (const a of [["say", "w-1", "half", "way"], ["say", "w-1", "--done", "3", "--of", "12"], ["end", "w-1"], ["end", "w-1", "failed", "no", "space"], ["end", "w-1", "all", "well"]]) {
      assert.deepEqual(await x.run(["work", ...a]), { code: 0, out: "", err: "", asked: [] })
    }
    const pid = process.pid
    assert.deepEqual(x.heard.map(({ at: _, ...c }) => c), [
      { cmd: "work", do: "begin", pid, name: "Build the app" },
      { cmd: "work", do: "begin", pid, key: "k1", name: "Build", of: 77 },
      { cmd: "work", do: "say", pid, id: "w-1", words: "half way" },
      { cmd: "work", do: "say", pid, id: "w-1", progress: { done: 3, of: 12 } },
      { cmd: "work", do: "end", pid, id: "w-1", how: "done" },
      { cmd: "work", do: "end", pid, id: "w-1", how: "failed", words: "no space" },
      { cmd: "work", do: "end", pid, id: "w-1", how: "done", words: "all well" },
    ])
  }))

test("a script is never broken by it: an empty id does nothing and is 0, a server that hangs is given up after two seconds, 70, and each refusal has its number", () =>
  withOwner(() => undefined, async (x) => {
    for (const a of [["say", "", "words"], ["end", ""], ["end", " ", "failed"]]) assert.deepEqual(await x.run(["work", ...a]), { code: 0, out: "", err: "", asked: [] })
    assert.equal(x.heard.length, 0)
    const from = Date.now()
    assert.equal((await x.run(["work", "begin", "Build"])).code, 70)
    const took = Date.now() - from
    assert.ok(took >= WORK_WAIT_MS - 50 && took < WORK_WAIT_MS + 1_500, `${took} ms`)
    for (const [name, code] of [["no-session", 77], ["not-found-work", 77], ["too-many-announced", 75]] as const) {
      const want = sample(`cli.refused~${name}`)
      x.answer = () => ({ ok: false, ...want })
      const r = await x.run(["work", "say", "w-1", "x", "--json"])
      assert.deepEqual([r.code, JSON.parse(r.out)], [code, want])
    }
    const sent = x.heard.length
    for (const a of [[], ["pause", "w-1"], ["begin"], ["begin", " "], ["say"], ["say", "w-1", "--done", "3"], ["say", "w-1", "--done", "5", "--of", "3"], ["end", "w-1", "--pid", "3"], ["begin", "x", "--pid", "no"]]) {
      assert.equal((await x.run(["work", ...a])).code, 64, a.join(" "))
    }
    assert.equal(x.heard.length, sent)
  }))

test("`nebrio work --help` has the four lines a script needs, and needs no server", () =>
  withOwner(() => undefined, async (x) => {
    const r = await x.run(["work", "--help"])
    assert.equal(r.code, 0)
    const script = r.out.split("\n").filter((l) => /nebrio work (begin|say|end) .*\|\| true$/.test(l))
    assert.equal(script.length, 4, r.out)
    assert.equal(x.heard.length, 0)
  }))
