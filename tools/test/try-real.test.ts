/** The try with a real Claude Code (`try-real.ts`), as far as it can be tried without one: whole with the fake agent, and the maker's stand-in by hand. */
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { ROOT } from "../tree.ts"
import { BEGUN, MODELS, REPLIES, standInMaker, WORDS } from "../try-real-script.ts"
import { PLACE } from "../../test/place.ts"

/** Half a minute here; a crowded computer with four slow processors took five times that. */
const LIMIT = { timeout: 300_000 }

/** The sockets below a folder that somebody still has open, by the system's own list, which keeps a deleted one's path. A terminal's berth shows nothing else of where it belongs. */
const socketsIn = (dir: string): string[] => (process.platform === "linux" ? readFileSync("/proc/net/unix", "utf8").split("\n").filter((l) => l.includes(`${dir}/`)) : [])
/** The try with the fake agent, in a folder of the test's own. */
function trying(t: { after(fn: () => void): void }, ...more: string[]) {
  const dir = mkdtempSync(join(PLACE, "t-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { NODE_TEST_CONTEXT: _inside, ...env } = process.env
  const child = spawn(process.execPath, [join(ROOT, "tools/try-real.ts"), "--fake", "--under", dir, ...more], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
  t.after(() => child.kill("SIGTERM"))
  const it = { dir, child, said: "", ended: new Promise<number | null>((done) => child.on("close", done)) }
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (it.said += d))
  return it
}

test("with the fake agent every step is as it should be, and nothing is left", LIMIT, async (t) => {
  const it = trying(t)
  assert.equal(await it.ended, 0, it.said)
  assert.match(it.said, /All 20 steps were as they should be\. Nothing is left of it\./)
  assert.match(it.said, /--- the server's log ---\n\S+ first_start/)
  assert.deepEqual(readdirSync(it.dir), [])
  assert.deepEqual(socketsIn(it.dir), [], "no terminal's berth either")
})

test("a step that fails after it began a session costs no other step anything: its session is ended, and the end finds nothing running", LIMIT, async (t) => {
  const it = trying(t, "--fails-at", "two helpers at once")
  assert.equal(await it.ended, 1, it.said)
  assert.match(it.said, /✖ two helpers at once.*\n    broken off here, as was asked for\n/)
  assert.match(it.said, /✔ the end: the session ends, and nothing of it runs on/)
  assert.match(it.said, /1 of 20 steps weren't as they should be\. Nothing is left of it\./)
  assert.deepEqual([readdirSync(it.dir), socketsIn(it.dir)], [[], []])
})

test("a command line that can't be read, or that names no step, starts nothing", () => {
  for (const args of [[], ["--fake", "/bin/true"], ["relative/path"], ["--fake", "--fails-at", "no such step"], ["--fake", "--no-such-option"]]) {
    const r = spawnSync(process.execPath, [join(ROOT, "tools/try-real.ts"), ...args], { cwd: ROOT, encoding: "utf8" })
    assert.deepEqual([r.status, /^Say which Claude Code/.test(r.stdout)], [64, true], args.join(" "))
  }
})

test("broken off while the agent runs in its terminal, it leaves nothing either", LIMIT, async (t) => {
  const it = trying(t)
  await new Promise<void>((done) => {
    it.child.stdout.on("data", () => /✔ a folder that is trusted/.test(it.said) && done())
    void it.ended.then(() => done())
  })
  assert.notDeepEqual(process.platform === "linux" ? socketsIn(it.dir) : ["not looked at"], [], it.said)
  it.child.kill("SIGTERM")
  assert.equal(await it.ended, 130, it.said)
  assert.deepEqual(readdirSync(it.dir), [])
  assert.deepEqual(socketsIn(it.dir), [])
})

test("the maker's stand-in: a tool is called, its result ends the turn, a long turn says something and then stands still, and what it doesn't know it tells", LIMIT, async (t) => {
  const maker = await standInMaker("sleep 1")
  t.after(() => maker.stop())
  const post = (messages: unknown[], more: object = {}): Promise<Response> =>
    fetch(`${maker.address}/v1/messages?beta=true`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: MODELS.main, stream: true, tools: [{ name: "Bash" }, { name: "Agent" }], messages, ...more }) })
  const person = (text: string) => ({ role: "user", content: [{ type: "text", text: "<system-reminder>made up</system-reminder>" }, { type: "text", text }] })
  const asked = await (await post([person(WORDS.allowed)], { stream: false })).json() as { stop_reason: string; content: { id: string; name: string; input: { command: string } }[] }
  assert.deepEqual([asked.stop_reason, asked.content[0]!.name, asked.content[0]!.input.command], ["tool_use", "Bash", "touch allowed.txt"])
  const result = { role: "user", content: [{ type: "tool_result", tool_use_id: asked.content[0]!.id, content: "" }] }
  assert.ok((await (await post([person(WORDS.allowed), { role: "assistant", content: asked.content }, result], { stream: false })).text()).includes(REPLIES.allowed))
  const both = await (await post([person(WORDS.both)], { stream: false })).json() as typeof asked
  assert.deepEqual(both.content.map((c) => c.name), ["Agent", "Bash"])

  const long = (await post([person(WORDS.long)])).body!.getReader()
  let seen = ""
  const words = (): string => [...seen.matchAll(/"type":"text_delta","text":("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!)).join("")
  const read = async (): Promise<boolean> => {
    const { done, value } = await long.read()
    if (value) seen += Buffer.from(value).toString()
    return !done
  }
  while (!seen.includes("content_block_stop")) assert.ok(await read())
  assert.equal(words(), BEGUN.long)
  maker.release("long")
  while (await read());
  assert.equal(words(), BEGUN.long + REPLIES.long)

  // Claude Code takes two messages of one id for one: each has its own, streamed or not.
  const ids: string[] = [/"id":"(msg_[^"]+)"/.exec(seen)![1]!]
  for (const stream of [true, false, true]) ids.push(/"id":"(msg_[^"]+)"/.exec(await (await post([person(WORDS.first)], { stream })).text())![1]!)
  assert.equal(new Set(ids).size, 4)
  // One that was interrupted stands before the new words in the same message: the last ones count.
  assert.ok((await (await post([person(`${WORDS.long}\n[Request interrupted by user]\n${WORDS.first}`)])).text()).includes(REPLIES.first.slice(0, 5)))

  // Nothing but a reminder of the program's own: what stood before it is answered, and it is told what the reminder was.
  assert.deepEqual(maker.strange, [])
  const reminded = { role: "user", content: [{ type: "text", text: "<system-reminder>The pears are ripe.</system-reminder>" }] }
  assert.ok((await (await post([person(WORDS.first), reminded], { stream: false })).text()).includes(REPLIES.first))
  assert.match(maker.strange.join(), /^only a reminder.*The pears are ripe\./)

  await post([person("something else")])
  assert.equal((await fetch(`${maker.address}/v1/other`)).status, 404)
  assert.equal(maker.strange.length, 3)
})
