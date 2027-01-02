import assert from "node:assert/strict"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { FakeClock } from "../clock/fake-clock.ts"
import { Player } from "../fixtures/player.ts"
import { folder } from "../folder.ts"
import { installClaude } from "./fake-agent.ts"
import { FakeBerth, RealWindow } from "./berth.ts"

const T = { timeout: 60_000 }

test("the fake berth writes down each write with its time, and shows the next screen once its keys came", T, async () => {
  const clock = new FakeClock()
  const h = new FakeBerth("❯ ", () => clock.monotonic())
  const drawn: string[] = []
  h.onData((d) => drawn.push(d))
  h.when("\r", "Working").when(/\u001b$/, "Stopped")
  h.write("hello")
  assert.equal(h.screen, "❯ ")
  await clock.advance(400)
  h.write("\r")
  assert.equal(h.screen, "Working")
  h.write("\u001b")
  assert.equal(h.screen, "Stopped")
  assert.deepEqual(h.typed.map((t) => t.data), ["hello", "\r", "\u001b"])
  assert.equal(h.typed[1].at - h.typed[0].at, 400)
  assert.equal(h.keys, "hello\r\u001b")
  assert.equal(drawn.length, 2)
})

test("after its end it takes no key, and a new size is an error, as with a real one", T, () => {
  const h = new FakeBerth()
  let ended = 0
  h.onExit((e) => (ended += 1 + e.exitCode))
  h.resize(80, 24)
  h.end(3)
  h.end(3)
  h.write("x")
  assert.deepEqual([ended, h.keys, h.sizes], [4, "", [[80, 24]]])
  assert.throws(() => h.resize(90, 24), /EBADF/)
})

test("a real window starts at the size the contract's terminals start at", T, async (t) => {
  const w = new RealWindow("/bin/sh", ["-c", "stty size; read done"], { cwd: folder(t), env: {} })
  t.after(() => w.end("SIGKILL"))
  const { cols, rows } = new Player().value("terminal.screen")
  assert.equal((await w.until(/\d+ \d+/)).trim(), `${rows} ${cols}`)
})

test("a fake agent that nobody runs has no mark", T, (t) => {
  const at = folder(t)
  mkdirSync(join(at, "x"))
  assert.equal(installClaude(join(at, "x")).marks.length, 0)
})
