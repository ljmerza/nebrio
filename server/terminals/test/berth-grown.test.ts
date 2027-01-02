/**
 * The berth for the owner's own shell. Exact bytes both ways, a program that starts only when its shell is there and
 * whose first byte the shell gets, signals, who is attached, and NS-6 (reached only by the owner).
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { BerthClient, BerthGone } from "../src/berth/client.ts"
import { launchBerth, type LaunchSpec } from "../src/berth/launch.ts"
import type { BerthHello } from "../src/berth/protocol.ts"
import { newTerminalId, socketPath } from "../src/folder.ts"
import { createTerminals } from "../src/terminals.ts"
import { Fake, alive, endBerths, removeDir, sleep, startFake, tempDir, track, until, it, mask } from "./helpers.ts"
import crypto from "node:crypto"

const PLAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "plain-agent.ts")
const SERVER = { role: "server", who: "server", output: false } as const

function bytesOf(c: BerthClient): { got: Buffer; pictures: number } {
  const o = { got: Buffer.alloc(0), pictures: 0 }
  c.bytesHandlers.push((b) => (o.got = Buffer.concat([o.got, b])))
  c.screenHandlers.push(() => o.pictures++)
  return o
}

describe("the berth, grown for the owner's shell", () => {
  let dir: string
  before(() => {
    dir = tempDir("grown")
  })
  after(async () => {
    await endBerths()
    removeDir(dir)
  })
  let n = 0
  const own = (pid: number): number => Number(/^Private_Dirty:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))![1]) / 1024
  it("DESIGN §10.34: a berth after the first is ready to run: it reads no TypeScript anew, takes under 25 MB of its own, and tells its program nothing of it", async () => {
    if (process.platform !== "linux") return
    const first = await plain()
    await until(() => fs.existsSync(path.join(dir, "compiled")) && fs.readdirSync(path.join(dir, "compiled")).some((v) => fs.readdirSync(path.join(dir, "compiled", v)).length > 5), 30_000, "what it compiled to be kept")
    const next = await plain()
    await sleep(500)
    const took = [own(first.hello.berthPid), own(next.hello.berthPid)] as const
    assert.ok(took[1] < 25 && took[1] < took[0] - 8, `${took} MB`)
    assert.ok(!fs.readFileSync(`/proc/${next.hello.pid}/environ`, "utf8").includes("COMPILE_CACHE"))
  })
  async function plain(extra: Partial<LaunchSpec> & { env?: Record<string, string> } = {}): Promise<{ hello: BerthHello; fake: Fake }> {
    const fake = new Fake(dir, `p${n++}`)
    const hello = await launchBerth(dir, {
      agent: "claude_code", program: process.execPath, args: [PLAIN], folder: dir, lingerMs: 1_000, killAfterMs: 500, ...extra,
      env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color", FAKE_CONTROL: fake.socketPath, ...(extra.env ?? {}) },
    })
    track(hello)
    return { hello, fake }
  }

  it("passes every byte both ways untouched: characters cut between writes, bytes that are no characters at all", async () => {
    const { hello, fake } = await plain()
    await fake.waitFor((e) => e.ready === true)
    const c = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true, answers: true, bytes: true })
    const o = bytesOf(c)
    c.start()
    await until(() => o.pictures === 1, 30_000, "the picture")
    // 漢 cut in three, a lone continuation byte, an impossible byte, a Latin-1 é.
    for (const hex of ["41e6", "bc", "a242", "80", "ff43", "e944"]) {
      fake.send({ do: "write", hex })
      await fake.waitFor((e) => e.wrote !== undefined)
      fake.events.length = 0
      await sleep(30)
    }
    await until(() => o.got.length >= 10, 30_000, "the bytes")
    assert.equal(o.got.toString("hex"), "41e6bca24280ff43e944")
    const all = Buffer.from([...Array(256).keys()].filter((b) => b !== 0x1a))
    c.input(Buffer.from([0xe6]))
    await sleep(40)
    c.input(Buffer.concat([Buffer.from([0xbc, 0xa2]), all]))
    const got = (): string => fake.events.map((e) => e.hex ?? "").join("")
    await until(() => got().length >= (3 + all.length) * 2, 30_000, "the keys")
    assert.equal(got(), "e6bca2" + all.toString("hex"))
    c.close()
    fake.close()
  })

  it("never gives a client that didn't ask for bytes half a character, and gives one that joins inside a character all of it", async () => {
    const { hello, fake } = await plain()
    await fake.waitFor((e) => e.ready === true)
    const old = await BerthClient.connect(socketPath(dir, hello.id), { role: "server", who: "server", output: true })
    let text = ""
    old.outputHandlers.push((d) => (text += d))
    old.start()
    await sleep(100)
    fake.send({ do: "write", hex: "41e6bc" })
    await until(() => text === "A", 30_000, "the whole character before")
    const late = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true, bytes: true })
    const o = bytesOf(late)
    late.start()
    await until(() => o.pictures === 1, 30_000, "the picture")
    fake.send({ do: "write", hex: "a242" })
    await until(() => text === "A漢B", 30_000, "the character once whole")
    await until(() => o.got.length >= 4, 30_000, "the late one's bytes")
    assert.equal(o.got.toString("hex"), "e6bca242")
    old.close()
    late.close()
    fake.close()
  })

  it("starts the program only when its shell is there, gives that shell every byte from the first and no picture, and tells the servers its process", async () => {
    const first = Buffer.from("\x1b[?2004h\x1b[6nhello 漢").toString("hex")
    const { hello, fake } = await plain({ waitForShellMs: 10_000, origin: "owner_shell", env: { PLAIN_FIRST: first } })
    assert.equal(hello.pid, undefined, "nothing runs yet")
    assert.equal(hello.origin, "owner_shell")
    const server = await BerthClient.connect(socketPath(dir, hello.id), { role: "server", who: "server", output: true })
    let pid = 0
    server.startedHandlers.push((p) => (pid = p))
    server.start()
    await sleep(400)
    assert.equal(fake.events.length, 0, "still nothing")
    const c = await BerthClient.connect(socketPath(dir, hello.id), {
      role: "shell", who: "computer", output: true, answers: true, bytes: true, fresh: true, size: { cols: 91, rows: 27 }, takeSize: true,
    })
    assert.equal(c.info.fresh, true)
    const o = bytesOf(c)
    c.start()
    const ready = await fake.waitFor((e) => e.ready === true)
    assert.deepEqual([ready.cols, ready.rows], [91, 27], "started at the window's size")
    assert.equal(ready.env.NEBRIO_BERTH, hello.id)
    await until(() => o.got.length * 2 >= first.length, 30_000, "the first bytes")
    assert.equal(o.got.toString("hex"), first)
    assert.equal(o.pictures, 0)
    await until(() => pid === ready.pid, 30_000, "the servers told")
    assert.equal(server.info.pid, ready.pid)
    await sleep(200)
    assert.deepEqual(fake.events.filter((e) => e.hex), [], "the berth's own emulator answers nothing: the window will")
    c.close()
    server.close()
    fake.close()
  })

  it("starts nothing and goes away when its shell never comes", async () => {
    const { hello, fake } = await plain({ waitForShellMs: 4_000, origin: "owner_shell" })
    await until(() => !alive(hello.berthPid), 30_000, "the berth gone")
    assert.equal(fake.events.length, 0)
    assert.equal(fs.existsSync(socketPath(dir, hello.id)), false)
    fake.close()
  })

  it("starts nothing for a shell that comes too late, though the berth was held up and only then hears it (DESIGN §9.2)", async () => {
    const { hello, fake } = await plain({ waitForShellMs: 5_000, origin: "owner_shell" })
    process.kill(hello.berthPid, "SIGSTOP")
    const coming = BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true, bytes: true, fresh: true }).catch(() => null)
    await sleep(Math.max(0, hello.startedAt + 5_100 - Date.now()))
    process.kill(hello.berthPid, "SIGCONT")
    // It goes without a word, or answers that nothing was started.
    const c = await coming
    assert.deepEqual([c?.info.fresh, c?.info.pid], [undefined, undefined])
    await until(() => !alive(hello.berthPid), 30_000, "the berth gone")
    assert.equal(fake.events.length, 0)
    c?.close()
    fake.close()
  })

  it("passes on the signals a shell's client may forward and no others, and only from a shell", async () => {
    const { hello, fake } = await plain()
    await fake.waitFor((e) => e.ready === true)
    const view = await BerthClient.connect(socketPath(dir, hello.id), { role: "view", who: "device:x", output: false })
    view.start()
    view.signal("SIGTERM")
    const c = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: false })
    c.start()
    c.signal("SIGKILL" as never)
    c.signal("SIGSTOP" as never)
    c.signal("SIGINT")
    c.signal("SIGUSR2")
    // Two signals sent together may arrive in either order, so both are waited for; then a moment for one that must not come.
    await fake.waitFor((e) => e.signal === "SIGINT")
    await fake.waitFor((e) => e.signal === "SIGUSR2")
    await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual(fake.events.filter((e) => e.signal).map((e) => e.signal).sort(), ["SIGINT", "SIGUSR2"])
    c.close()
    view.close()
    fake.close()
  })

  it("counts the computer's own screens apart from phones, and a record says so (server-model BerthRecord)", async () => {
    const t = createTerminals({ mask, dir, rescanMs: 100 })
    await t.ready()
    const { hello, fake } = await plain({ origin: "owner_shell" })
    await until(() => t.get(hello.id) !== undefined, 30_000, "the terminal found")
    const sock = socketPath(dir, hello.id)
    const a = await BerthClient.connect(sock, { role: "shell", who: "computer", output: false })
    const b = await BerthClient.connect(sock, { role: "shell", who: "computer", output: false })
    const v = await BerthClient.connect(sock, { role: "view", who: "device:phone-1", output: false, size: { cols: 60, rows: 20 }, takeSize: true })
    await until(() => t.record(hello.id)?.localAttachments === 2 && t.record(hello.id)?.sizeOwner === "phone-1", 30_000, "two screens and a phone")
    assert.deepEqual(t.record(hello.id), { berthId: hello.id, origin: "owner_shell", localAttachments: 2, sizeOwner: "phone-1", cols: 60, rows: 20 })
    a.close()
    b.close()
    await until(() => t.record(hello.id)?.localAttachments === 0, 30_000, "none")
    await fake.waitFor((e) => e.ready === true)
    fake.send({ do: "exit", code: 7 })
    await until(() => t.record(hello.id)?.exitCode === 7, 30_000, "the exit code")
    assert.equal(t.record("t-aaaaaaaaaaaa"), undefined)
    v.close()
    t.stop()
    fake.close()
  })

  it("tells a shell that fell behind how it ended only after the last picture", async () => {
    const { hello, fake } = await startFake(dir, { lingerMs: 3_000 })
    const c = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true, bytes: true })
    const seen: string[] = []
    c.screenHandlers.push((s) => seen.push(/bye now/.test(s.data) ? "last picture" : "picture"))
    c.endedHandlers.push(() => seen.push("ended"))
    c.start()
    await until(() => seen.length === 1, 30_000, "the first picture")
    c.pause()
    fake.send({ do: "flood", bytes: 6_000_000 })
    await fake.waitFor((e) => e.flooded === true, 30_000)
    fake.send({ do: "raw", data: "\x1b[2J\x1b[Hbye now" })
    await sleep(100)
    fake.send({ do: "die", code: 0 })
    await until(() => !alive(hello.pid), 30_000, "the agent gone")
    await sleep(100)
    c.resume()
    await until(() => seen.includes("ended"), 30_000, "the end")
    assert.equal(seen.at(-2), "last picture", seen.join())
    c.close()
    fake.close()
  })

  it("NS-6: whoever reaches a berth's socket because its rights were loosened gets nothing, and the rights are put back", async () => {
    const { hello, fake } = await plain()
    const sock = socketPath(dir, hello.id)
    for (const loosen of [() => fs.chmodSync(sock, 0o666), () => fs.chmodSync(dir, 0o755), () => (fs.chmodSync(dir, 0o711), fs.chmodSync(sock, 0o622))]) {
      loosen()
      await assert.rejects(BerthClient.connect(sock, SERVER, 1_500), (e) => e instanceof BerthGone, "refused without a word")
      assert.equal(fs.statSync(sock).mode & 0o777, 0o600)
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
      const owner = await BerthClient.connect(sock, SERVER)
      assert.equal(owner.info.id, hello.id, "the owner gets in again")
      owner.close()
    }
    fake.close()
  })

  it("NS-6: a berth is started under the id it is given, only if that is an id and not a path", async () => {
    const id = newTerminalId((k) => crypto.randomBytes(k))
    const { hello, fake } = await plain({ id })
    assert.equal(hello.id, id)
    for (const bad of ["", "../t-aaaaaaaaaaaa", "/tmp/x", "t-AAAAAAAAAAAA"]) {
      await assert.rejects(launchBerth(dir, { agent: "codex", program: process.execPath, args: [], folder: dir, env: { PATH: "" }, id: bad }), /berth_failed/)
    }
    fake.close()
  })
})
