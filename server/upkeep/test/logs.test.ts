/** The server's own logs: when, how long and how large, never what. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { DAY, HOUR, MINUTE, SERVER_LOG } from "../src/numbers.ts"
import { formatLine, harmless, secret, ServerLogs } from "../src/upkeep/logs.ts"
import { FakeTime, storageAt, tempDir, until } from "./kit.ts"

const LIMIT = { timeout: 60_000 }

test("CS-58, CS-55: text is written as its length unless it was marked harmless, and harmless text is still masked by what it is", () => {
  const line = formatLine(Date.UTC(2026, 0, 1), "prompt_sent", {
    words: "please read ~/projects/orchard/secret-plan.md",
    tokens: 12,
    ok: true,
    cause: harmless("timed_out"),
    hidden: harmless("Bearer abcdefghijklmnop sk-ant-api03-zzzzzzzzzzzz"),
    key: secret("key"),
    "bad key!": "x",
  })
  assert.equal(line, "2026-01-01T00:00:00.000Z prompt_sent words=len=45 tokens=12 ok=yes cause=timed_out hidden=Bearer_⟦hidden⟧_⟦hidden⟧ key=<key>\n")
  assert.equal(formatLine(0, "Not An Event; rm -rf"), "1970-01-01T00:00:00.000Z event\n")
})

test("CS-57: the debug log is on for a day, over a restart too, ends by itself and holds no words", LIMIT, async (t) => {
  const root = tempDir(t, "logs")
  const time = new FakeTime()
  let storage = await storageAt(join(root, "state"), time)
  const told: unknown[] = []
  let logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock: time, timer: time, changed: (s) => told.push(s) })
  await logs.start()
  logs.debug.line("before_on", { n: 1 })
  const on = await logs.switch(true)
  assert.equal(on.on, true)
  assert.equal(on.endsAt, time.now() + DAY)
  logs.debug.line("message_sent", { text: "the ferry timetable for orchard", project: "orchard", size: 31 })
  logs.own.line("started", { version: harmless("1.0.1") })
  await logs.flushed()
  const debugPath = join(root, "state", "log", "debug.log")
  const body = readFileSync(debugPath, "utf8")
  assert.ok(!body.includes("ferry") && !body.includes("orchard") && !body.includes("before_on"), body)
  assert.match(body, /message_sent text=len=31 project=len=7 size=31/)
  assert.equal(statSync(debugPath).mode & 0o777, 0o600)
  assert.match(readFileSync(join(root, "state", "log", "nebrio-host.log"), "utf8"), /started version=1\.0\.1/)
  const st = await logs.state()
  assert.equal(st.on, true)
  assert.ok(st.size > 0)

  // Restart twelve hours later: still on, same end.
  logs.stop()
  await time.advance(12 * HOUR)
  storage = await storageAt(join(root, "state"), time)
  logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock: time, timer: time, changed: (s) => told.push(s) })
  await logs.start()
  assert.equal(logs.isOn(), true)
  // Down across the end: off at the next start, its file gone.
  logs.stop()
  await time.advance(13 * HOUR)
  storage = await storageAt(join(root, "state"), time)
  logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock: time, timer: time, changed: (s) => told.push(s) })
  await logs.start()
  assert.equal(logs.isOn(), false)
  assert.equal(existsSync(debugPath), false)
  assert.equal(storage.settings.get().debugLogEndsAt, undefined)

  // Running across the end: it switches itself off and says so.
  await logs.switch(true)
  told.length = 0
  await time.advance(DAY + 1)
  await until(() => told.some((s: any) => s.on === false), 5000, "the debug log to end")
  assert.deepEqual(told.at(-1), { on: false, size: 0 })
  assert.equal(storage.settings.get().debugLogEndsAt, undefined)
  logs.stop()
})

test("a full log is put aside: two full files behind the one that is written, the oldest goes", LIMIT, async (t) => {
  assert.deepEqual(SERVER_LOG, { bytes: 10_000_000, files: 5 })
  const root = tempDir(t, "logs")
  const time = new FakeTime()
  const storage = await storageAt(join(root, "state"), time)
  const logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock: time, timer: time, limits: { bytes: 1000, files: 3 } })
  await logs.start()
  for (let k = 0; k < 400; k++) logs.own.line("tick", { k })
  await logs.flushed()
  const dir = join(root, "state", "log")
  assert.deepEqual(readdirSync(dir).sort(), ["nebrio-host.log", "nebrio-host.log.1", "nebrio-host.log.2"])
  for (const f of readdirSync(dir)) assert.ok(statSync(join(dir, f)).size <= 1000 && (statSync(join(dir, f)).mode & 0o777) === 0o600, f)
  assert.match(readFileSync(join(dir, "nebrio-host.log"), "utf8"), /k=399\n$/)
  const lines = [2, 1, 0].flatMap((n) => [...readFileSync(join(dir, n ? `nebrio-host.log.${n}` : "nebrio-host.log"), "utf8").matchAll(/k=(\d+)/g)].map((m) => Number(m[1])))
  assert.deepEqual(lines, Array.from({ length: lines.length }, (_, i) => 400 - lines.length + i), "in one row, none left out")
  logs.stop()
})

test("CS-57: the debug log takes no more room than the other, and is gone when it is switched off", LIMIT, async (t) => {
  const root = tempDir(t, "logs")
  const time = new FakeTime()
  const storage = await storageAt(join(root, "state"), time)
  const told: unknown[] = []
  const logs = new ServerLogs({ folder: storage.folder, settings: storage.settings, clock: time, timer: time, limits: { bytes: 1000, files: 3 }, changed: (s) => told.push(s) })
  await logs.switch(true)
  for (let k = 0; k < 400; k++) logs.debug.line("tick", { k })
  await logs.flushed()
  const { size } = await logs.state()
  assert.ok(size <= 3000 && size > 1000, String(size))
  told.length = 0
  logs.debug.line("tick", { k: 400 })
  await time.advance(MINUTE)
  await until(() => told.length === 1, 5000, "its size to be told")
  await logs.switch(false)
  assert.deepEqual(await logs.state(), { on: false, size: 0 })
  assert.deepEqual(readdirSync(join(root, "state", "log")), [])
  logs.stop()
})
