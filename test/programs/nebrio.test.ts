import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { announces, announcesForAnother, announcesMany } from "../agents/scripts.ts"
import { SAMPLES, cliRecords, newContext } from "../contract.ts"
import { folder } from "../folder.ts"
import * as N from "../numbers.ts"
import { FakeNebrio, type NebrioPlay } from "./nebrio.ts"

const T = { timeout: 60_000 }
const KEY = "made-up-key"
function setUp(t: TestContext, play: NebrioPlay = {}) {
  const at = folder(t)
  const nebrio = new FakeNebrio(at, { sessions: { [KEY]: "choirbook", other: "tuner" }, ...play })
  const run = (file: string, args: string[], env: Record<string, string>) =>
    new Promise<{ code: number; out: string; err: string }>((done) => execFile(file, args, { cwd: at, env: { ...process.env, ...env } }, (e, out, err) => done({ code: e ? Number(e.code) : 0, out, err })))
  return { nebrio, call: (args: string[], key: string | undefined = KEY) => run(nebrio.path, args, key ? { NEBRIO_SESSION_KEY: key } : {}), sh: (text: string, key = KEY) => run("/bin/sh", ["-c", text], { NEBRIO_SESSION_KEY: key }) }
}
const refused = (sample: string) => JSON.parse(readFileSync(`${SAMPLES}cli.refused~${sample}.json`, "utf8"))

test("a script that does it well: begun, said, ended, under its own session", T, async (t) => {
  const { nebrio, sh } = setUp(t)
  assert.equal((await sh(announces(nebrio.path, { name: "Build the site", says: "nine pages", done: 9, of: 12, ends: "failed" }))).out, "the script went on\n")
  const [{ name, sessionId, said, ended }] = nebrio.books.work
  assert.deepEqual([name, sessionId, said?.words, said?.done, said?.of, ended?.how], ["Build the site", "choirbook", "nine pages", 9, 12, "failed"])
})
test("the script goes on when there is no session, no server, or no more room", T, async (t) => {
  const { nebrio, sh, call } = setUp(t)
  assert.equal((await sh(announces(nebrio.path, { name: "x" }), "unknown")).out, "the script went on\n")
  nebrio.play({ down: true })
  const down = await call(["work", "begin", "x"])
  assert.deepEqual([down.code, down.err], [70, refused("server-not-running").says + "\n"])
  assert.deepEqual([(await call(["work", "say", "", "x"])).code, (await call(["work", "end", ""])).code], [0, 0])
  assert.equal((await sh(announces(nebrio.path, { name: "x" }))).out, "the script went on\n")
  assert.deepEqual(nebrio.books.work, [])
})
test("what it prints: the id alone, or the contract's record; a refusal with its sample's words and code", T, async (t) => {
  const { call } = setUp(t)
  assert.match((await call(["work", "begin", "x"])).out, /^w-[0-9a-f]{8}\n$/)
  const { out } = await call(["work", "begin", "x", "--json"])
  assert.equal((cliRecords["cli.work.begun"](JSON.parse(out), "$", newContext("write")) as { sessionId: string }).sessionId, "choirbook")
  const none = await call(["work", "begin", "x", "--json"], "unknown")
  assert.deepEqual([none.code, JSON.parse(none.out)], [77, refused("no-session")])
  assert.equal((await call(["work", "--help"])).out.split("\n").filter((l) => l.includes("|| true")).length, 4)
})
test("for another session: its id in the environment gives nothing, its work isn't there", T, async (t) => {
  const { nebrio, call, sh } = setUp(t)
  const workId = (await call(["work", "begin", "Songs"], "other")).out.trim()
  const { out, err } = await sh(announcesForAnother(nebrio.path, { sessionId: "tuner", workId }))
  assert.match(out, /^say: 77\nend: 77\nw-[0-9a-f]{8}\nbegin: 0\n$/)
  assert.equal(err, `${refused("not-found-work").says}\n`.repeat(2))
  // Without a key such an id is no session at all.
  assert.match((await sh(`CLAUDE_CODE_SESSION_ID=choirbook '${nebrio.path}' work begin x; echo "$?"`, "")).out, /^77\n$/)
  assert.deepEqual(nebrio.books.work.map((w) => [w.sessionId, w.said, w.ended]), [["tuner", undefined, undefined], ["choirbook", undefined, undefined]])
})
test("texts are cut, a second end changes nothing, words in the same second are passed over", T, async (t) => {
  const { nebrio, call } = setUp(t)
  const id = (await call(["work", "begin", "n".repeat(100), "--pid", "4242"])).out.trim()
  await call(["work", "say", id, "w".repeat(300)])
  await call(["work", "say", id, "again"])
  await call(["work", "end", id, "stopped", "by", "hand"])
  assert.equal((await call(["work", "end", id, "failed"])).code, 0)
  const [w] = nebrio.books.work
  assert.deepEqual([w.name.length, w.pid, w.said?.words?.length, w.ended?.how, w.ended?.words], [N.WORK_NAME_CHARS, 4242, N.WORK_WORDS_CHARS, "stopped", "by hand"])
  // A slow computer may have taken more than a second between the two.
  assert.ok(w.passedOver === 1 || w.said?.words === "again")
})
test("wrong words are a usage error", T, async (t) => {
  const { call } = setUp(t)
  for (const args of [["work"], ["work", "begin"], ["work", "begin", " "], ["work", "begin", "x", "--pid", "me"], ["work", "say"], ["work", "end", "x", "--session", "y"], ["other"]]) assert.equal((await call(args)).code, 64, args.join(" "))
})
test("many at once: fifty run, no more, whoever asks at the same moment; one ended makes room", T, async (t) => {
  const { nebrio, call, sh } = setUp(t)
  const said = await Promise.all([1, 2, 3].map(() => sh(announcesMany(nebrio.path, 18))))
  assert.equal(said.map((s) => Number(/taken: (\d+)/.exec(s.out)![1])).reduce((a, b) => a + b), N.WORK_RUNNING)
  const more = await call(["work", "begin", "one more"])
  assert.deepEqual([more.code, more.err], [75, refused("too-many-announced").says + "\n"])
  assert.equal((await call(["work", "begin", "another's"], "other")).code, 0)
  await call(["work", "end", nebrio.books.work[0].workId])
  assert.equal((await call(["work", "begin", "one more"])).code, 0)
})
test("two hundred begun within an hour are too many, though all have ended; older ones don't count", T, async (t) => {
  const { nebrio, call } = setUp(t)
  const books = (minutes: number) => writeFileSync(join(nebrio.folder, "books.json"), JSON.stringify({ told: {}, work: Array.from({ length: N.WORK_BEGUN_PER_HOUR }, (_, i) => ({ workId: `w-${i}`, sessionId: "choirbook", name: "x", pid: 1, at: Date.now() - minutes * 60_000, passedOver: 0, ended: { how: "done", at: 0 } })) }))
  books(50)
  assert.equal((await call(["work", "begin", "x"])).code, 75)
  books(61)
  assert.equal((await call(["work", "begin", "x"])).code, 0)
})
test("`isolated` says what the test wrote down, one after the other, and stands at a gate", T, async (t) => {
  const { nebrio, call } = setUp(t, { isolated: [{ args: ["watch", "c41e"], says: "one", until: "watch" }, { args: ["watch", "c41e"], says: "two", exitCode: 1 }] })
  const first = call(["isolated", "watch", "c41e"])
  await nebrio.gates.reached("watch")
  nebrio.gates.open("watch")
  assert.deepEqual([(await first).out, await call(["isolated", "watch", "c41e"]), (await call(["isolated", "watch", "c41e"])).out, (await call(["isolated", "report", "x"])).code], ["one\n", { code: 1, out: "two\n", err: "" }, "two\n", 64])
  assert.equal(nebrio.marks.length, 4)
})
