/** Where an isolated session's sockets lie: a path too long for a socket gets a short folder of its owner's own, and that goes with the session. */
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { SockDirs } from "../../box/src/sock-dirs.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"
import { SESSION, SESSION2, World } from "./helpers/world.ts"

/** A socket's path may be 107 bytes long: this state folder's can't hold one. */
const DEEP = 200
const inside = "/run/nebrio-box"
const socksOf = (w: World, id = SESSION): string => w.docker.source(`nebrio-box-${id}-net`, inside)
const deep = async (t: TestContext): Promise<{ w: World; base: string }> => {
  const w = await World.make(t, { deep: DEEP })
  return { w, base: w.sockets }
}

test("a state folder 200 bytes deep: the sockets are in a short folder of the owner's own, and gone at the end", { timeout: 60_000 }, async (t) => {
  const { w, base } = await deep(t)
  await w.begin()
  const dir = socksOf(w)
  assert.ok(dir.startsWith(`${base}/`), dir)
  const st = fs.lstatSync(dir)
  assert.deepEqual([st.isDirectory(), st.mode & 0o777, st.uid], [true, 0o700, process.getuid!()])
  for (const s of ["door.sock", "hooks.sock"]) {
    assert.ok(Buffer.byteLength(path.join(dir, s)) <= 107)
    assert.ok(fs.lstatSync(path.join(dir, s)).isSocket(), s)
  }
  assert.ok((await w.hook(SESSION, "Stop")).status > 0)
  await w.end()
  assert.deepEqual(fs.readdirSync(base), [])
})

test("where the session's own folder is short enough, they lie there", (t) => {
  const own = path.join(SCRATCH, "s")
  t.after(() => fs.rmSync(own, { recursive: true, force: true }))
  assert.equal(new SockDirs("/nowhere", process.getuid!()).make("ref", own), own)
  assert.equal(fs.statSync(own).mode & 0o777, 0o700)
})

test("a short folder through a link, or in one others may change, isn't used: the start is refused and nothing stays", { timeout: 60_000 }, async (t) => {
  const { w } = await deep(t)
  const real = path.join(w.root, "rt-real")
  const link = path.join(w.root, "rt-link")
  const open = path.join(w.root, "rt-open")
  fs.mkdirSync(real, { mode: 0o700 })
  fs.symlinkSync(real, link)
  fs.mkdirSync(open)
  fs.chmodSync(open, 0o777)
  for (const socketBase of [link, open, path.join(w.root, "rt-missing"), "relative/rt"]) {
    await w.restart({}, { socketBase })
    const r = await w.start()
    assert.ok(!r.ok, socketBase)
    assert.deepEqual(w.docker.names(), [])
    assert.deepEqual(fs.readdirSync(path.join(w.state, "sealed", ".runs")), [], socketBase)
    assert.deepEqual([...fs.readdirSync(real), ...fs.readdirSync(open)], [])
  }
})

test("a start that fails at any call of Docker leaves no short folder behind", { timeout: 60_000 }, async (t) => {
  const { w, base } = await deep(t)
  w.docker.calls.length = 0
  await w.begin()
  const n = w.docker.calls.length
  await w.end()
  for (let i = 0; i < n; i++) {
    w.docker.calls.length = 0
    w.docker.failAt = i
    const sessionId = `${SESSION2.slice(0, -3)}${String(100 + i)}`
    const r = await w.start({ sessionId })
    w.docker.failAt = -1
    if (r.ok) await w.end(sessionId)
    assert.deepEqual(fs.readdirSync(base), [], `call ${i}`)
    assert.deepEqual(w.docker.names(), [], `call ${i}`)
  }
})

test("one taken up again after a restart keeps its short folder; one whose terminal is gone loses it", { timeout: 60_000 }, async (t) => {
  const { w, base } = await deep(t)
  await w.begin()
  const dir = socksOf(w)
  await w.restart()
  assert.ok(fs.lstatSync(path.join(dir, "hooks.sock")).isSocket())
  await w.end()
  assert.deepEqual(fs.readdirSync(base), [])
  await w.begin({ sessionId: SESSION2 })
  await w.restart({ gone: true })
  assert.deepEqual(w.docker.names(), [])
  assert.deepEqual(fs.readdirSync(base), [])
})
