/** The berth: what it runs, whom it lets in, who types, whose size counts, what a slow watcher gets, and how it ends. Real ones, with the made-up agent in them. */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import { fileURLToPath } from "node:url"
import xtermHeadless from "@xterm/headless"
import { BerthClient } from "../src/berth/client.ts"
import { Kind, frame, jsonFrame } from "../src/berth/protocol.ts"
import { socketPath } from "../src/folder.ts"
import { gridFromTerminal, lines } from "../src/screen/grid.ts"
import { SIZE_START } from "../src/numbers.ts"
import { alive, endBerths, removeDir, sleep, startFake, tempDir, track, until, it } from "./helpers.ts"

/** A phone with its keyboard up: half the rows a session starts with. */
const HALF = SIZE_START.rows / 2

const { Terminal } = xtermHeadless

/** A client's own copy of the screen, from the berth's stream. */
function mirror(c: BerthClient): { text: () => Promise<string>; outputs: number } {
  let term = new Terminal({ cols: c.info.cols, rows: c.info.rows, allowProposedApi: true })
  const m = { outputs: 0, text: async () => {
    await new Promise<void>((r) => term.write("", r))
    return lines(gridFromTerminal(term)).map((l) => l.text).join("\n")
  } }
  c.screenHandlers.push((s) => {
    term.dispose()
    term = new Terminal({ cols: s.cols, rows: s.rows, allowProposedApi: true })
    term.write(s.data)
  })
  c.outputHandlers.push((d) => {
    m.outputs++
    term.write(d)
  })
  c.sizeHandlers.push((s) => term.resize(s.cols, s.rows))
  return m
}

describe("the berth", () => {
  let dir: string
  before(() => {
    dir = tempDir("berth")
  })
  after(async () => {
    await endBerths()
    removeDir(dir)
  })

  it("runs the agent in a pseudo-terminal with a cleaned environment, and outlives whoever started it", async () => {
    const { hello, fake } = await startFake(dir)
    const ready = fake.events.find((e) => e.ready)!
    assert.equal(ready.env.TERM, "xterm-256color")
    assert.match(ready.env.letters, /UTF-8/i)
    assert.equal(ready.env.TMUX, null)
    assert.equal(ready.env.CLAUDECODE, null)
    assert.equal(ready.cols, 100)
    assert.equal(ready.rows, SIZE_START.rows)
    // Started detached, in a session of its own: a closed window or a server's end doesn't reach it (the restart test shows it outliving one).
    const stat = fs.readFileSync(`/proc/${hello.berthPid}/stat`, "utf8")
    const session = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[3])
    assert.equal(session, hello.berthPid)
    fake.close()
  })

  it("serves only its owner: folder 0700, socket 0600, and its socket appears only once it listens", async () => {
    // Whoever looks at the folder never meets the socket before it is the owner's alone and answers: a server taking a fresh one for a
    // dead berth's would remove it.
    const seen: Promise<string>[] = []
    const watcher = fs.watch(dir, (_e, name) => {
      if (!name || !/^t-[a-z2-7]{12}\.sock$/.test(String(name))) return
      const sock = `${dir}/${String(name)}`
      seen.push(new Promise((resolve) => {
        let mode = -1
        try {
          mode = fs.lstatSync(sock).mode & 0o777
        } catch {
          return resolve("gone")
        }
        const c = net.createConnection(sock)
        c.on("connect", () => (c.destroy(), resolve(mode === 0o600 ? "ok" : `mode ${mode.toString(8)}`)))
        c.on("error", (e: NodeJS.ErrnoException) => resolve(e.code === "ENOENT" ? "gone" : `refused (${e.code})`))
      }))
    })
    const { hello, fake } = await startFake(dir)
    watcher.close()
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(socketPath(dir, hello.id)).mode & 0o777, 0o600)
    const results = await Promise.all(seen)
    assert.ok(results.length > 0)
    assert.deepEqual(results.filter((r) => r !== "ok" && r !== "gone"), [])
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith(".starting")), [], "no name left behind")
    fake.close()
  })

  it("gives a late joiner the whole screen first, then every byte after it, none twice", async () => {
    const { hello, fake } = await startFake(dir)
    const early = await BerthClient.connect(socketPath(dir, hello.id), { role: "view", who: "a", output: true })
    const a = mirror(early)
    early.start()
    fake.send({ do: "history", lines: ["● one", "● two", "● 三つ目 wide"] })
    fake.send({ do: "words", text: "the ladder is back" })
    await sleep(200)
    const late = await BerthClient.connect(socketPath(dir, hello.id), { role: "view", who: "b", output: true })
    const b = mirror(late)
    late.start()
    fake.send({ do: "words", text: "the ladder is back, and more" })
    fake.send({ do: "work", on: true, word: "Musing" })
    await sleep(400)
    const [ta, tb] = [await a.text(), await b.text()]
    assert.equal(tb, ta)
    assert.match(tb, /the ladder is back, and more/)
    assert.match(tb, /三つ目/)
    early.close()
    late.close()
    fake.close()
  })

  it("lets only the attached real terminal answer the program's questions; viewers' answers and focus reports are dropped", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    // Nobody real attached: the berth's own emulator answers, with a fixed shape only.
    fake.send({ do: "query" })
    await until(() => /\x1b\[\?[0-9;]*c/.test(fake.keys), 30_000, "an answer")
    fake.keys = ""
    const shell = await BerthClient.connect(sock, { role: "shell", who: "computer", output: true, answers: true })
    shell.start()
    const view = await BerthClient.connect(sock, { role: "view", who: "device:x", output: true })
    view.start()
    await sleep(100)
    fake.send({ do: "query" })
    await sleep(300)
    assert.equal(fake.keys, "", "with a real terminal attached, the emulator keeps quiet")
    view.input("\x1b[?62;22c\x1b[I\x1b[O\x1b[12;40R")
    shell.input("\x1b[?64;1c")
    await until(() => fake.keys.includes("\x1b[?64;1c"), 30_000, "the shell's answer")
    assert.ok(!fake.keys.includes("62;22c") && !fake.keys.includes("\x1b[I") && !fake.keys.includes("40R"))
    shell.close()
    view.close()
    fake.close()
  })

  it("tells servers that somebody at the computer presses keys, and when: not a phone's, not a terminal's own answers, and never which", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    const server = await BerthClient.connect(sock, { role: "server", who: "computer", output: false })
    server.start()
    assert.equal(server.info.keysAt, undefined)
    const shell = await BerthClient.connect(sock, { role: "shell", who: "computer", output: true, answers: true })
    shell.start()
    const view = await BerthClient.connect(sock, { role: "view", who: "device:x", output: true })
    view.start()
    view.input("pear")
    shell.input("\x1b[?64;1c\x1b[I")
    await until(() => fake.keys.includes("pear"), 30_000, "the phone's keys")
    await sleep(100)
    assert.equal(server.info.keysAt, undefined)
    const before = Date.now()
    shell.input("q")
    await until(() => server.info.keysAt !== undefined, 30_000, "told")
    assert.ok(server.info.keysAt! >= before)
    // One that comes later, as after a restart of the server, hears it in the first message.
    const late = await BerthClient.connect(sock, { role: "server", who: "computer", output: false })
    late.start()
    assert.ok(late.info.keysAt! >= before && late.info.keysAt! <= Date.now())
    for (const c of [server, shell, view, late]) c.close()
    fake.close()
  })

  it("never passes Ctrl+Z on, in either form, from anyone", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    const shell = await BerthClient.connect(sock, { role: "shell", who: "computer", output: true, answers: true })
    shell.start()
    shell.input("a\x1ab\x1b[122;5uc")
    await until(() => fake.keys.includes("c"), 30_000, "keys")
    assert.equal(fake.keys, "abc")
    assert.ok(alive(hello.pid))
    shell.close()
    fake.close()
  })

  it("has the size of the one who works in it, and tells everyone whose it is", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    const server = await BerthClient.connect(sock, { role: "server", who: "server", output: false })
    const sizes: { cols: number; rows: number; by?: string }[] = []
    server.sizeHandlers.push((s) => sizes.push(s))
    server.start()
    const shell = await BerthClient.connect(sock, { role: "shell", who: "computer", output: true, size: { cols: 120, rows: 40 }, takeSize: true })
    shell.start()
    await fake.waitFor((e) => e.size?.cols === 120 && e.size?.rows === 40)
    const phone = await BerthClient.connect(sock, { role: "view", who: "device:p", output: true })
    phone.start()
    phone.size(60, HALF, true)
    await fake.waitFor((e) => e.size?.cols === 60 && e.size?.rows === HALF)
    await until(() => sizes.some((s) => s.by === "device:p" && s.cols === 60), 30_000, "size told")
    assert.equal(server.info.sizeBy, "device:p")
    // Too large or too small becomes the nearest that is allowed.
    phone.size(5, 2, true)
    await fake.waitFor((e) => e.size?.cols === 26 && e.size?.rows === 7)
    for (const c of [server, shell, phone]) c.close()
    fake.close()
  })

  it("closes a terminal after its idle time with nobody watching (closed_unwatched), not while somebody watches", async () => {
    // On a busy computer a start takes longer than a short idle time. So the watched one is watched from its berth's first answer and has a longer
    // idle time, which it then outlives twice over with its view on; the unwatched one is only listened to by a server (which isn't watching), and
    // its agent needn't have drawn.
    const watched = await startFake(dir, { unwatchedMs: 1_500, waitReady: false })
    const view = await BerthClient.connect(socketPath(dir, watched.hello.id), { role: "view", who: "device:w", output: true })
    view.start()
    const viewFrom = Date.now()
    const unwatched = await startFake(dir, { unwatchedMs: 400, waitReady: false })
    const server = await BerthClient.connect(socketPath(dir, unwatched.hello.id), { role: "server", who: "server", output: false })
    const ended: string[] = []
    server.endedHandlers.push((e) => ended.push(e.why))
    server.start()
    if (server.info.ended) ended.push(server.info.ended.why)
    await until(() => ended.length > 0, 30_000, "the unwatched one to end")
    assert.deepEqual(ended, ["closed_unwatched"])
    await sleep(Math.max(0, viewFrom + 3_000 - Date.now()))
    assert.ok(alive(watched.hello.pid), "watched for twice its idle time, and still running")
    assert.equal(view.info.ended, undefined)
    view.close()
    server.close()
    watched.fake.close()
    unwatched.fake.close()
  })

  it("leaves nothing that keeps the run waiting when a test fails half way", async () => {
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", fileURLToPath(new URL("./fails-half-way.ts", import.meta.url))], {
      stdio: ["ignore", "pipe", "pipe"],
      // Run as a run of its own, not as a part of this one.
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT")),
    })
    let out = ""
    child.stdout!.on("data", (d) => (out += d))
    child.stderr!.resume()
    const code = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL")
        resolve(null)
      }, 30_000)
      child.once("exit", (c) => {
        clearTimeout(timer)
        resolve(c)
      })
    })
    const m = /berth (\d+) agent (\d+)/.exec(out)
    if (m) track({ berthPid: Number(m[1]), pid: Number(m[2]) })
    assert.notEqual(code, null, "the run hung after its test failed")
    assert.equal(code, 1, `the test failed, as it should (exit ${code})`)
    assert.ok(m, "it got as far as its agent and its watcher")
    await until(() => !alive(Number(m![1])) && !alive(Number(m![2])), 30_000, "its berth and agent to be gone")
  })

  it("tells how its program ended, stays a moment, then goes and removes its socket", async () => {
    const { hello, fake } = await startFake(dir, { lingerMs: 300 })
    const sock = socketPath(dir, hello.id)
    const c = await BerthClient.connect(sock, { role: "server", who: "server", output: false })
    const ended: number[] = []
    c.endedHandlers.push((e) => ended.push(e.exitCode ?? -1))
    c.start()
    fake.send({ do: "die", code: 3 })
    await until(() => ended.length > 0, 30_000, "ended")
    assert.deepEqual(ended, [3])
    // A client that comes during the wait learns it from the hello.
    const late = await BerthClient.connect(sock, { role: "server", who: "server", output: false })
    assert.equal(late.info.ended?.exitCode, 3)
    late.close()
    await until(() => !fs.existsSync(sock) && !alive(hello.berthPid), 30_000, "the berth to go")
    c.close()
    fake.close()
  })

  it("never lets a slow watcher slow the agent; the watcher gets the whole screen again once it catches up", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    // A watcher that reads nothing for a while.
    const slow = net.createConnection(sock)
    await new Promise<void>((r) => slow.on("connect", () => r()))
    slow.write(jsonFrame({ type: "hello", protocol: 1, role: "view", who: "device:slow", output: true }))
    slow.pause()
    const quick = await BerthClient.connect(sock, { role: "view", who: "device:q", output: true })
    let got = 0
    quick.outputHandlers.push((d) => (got += d.length))
    quick.start()
    fake.send({ do: "flood", bytes: 6_000_000 })
    const done = await fake.waitFor((e) => e.flooded === true, 30_000)
    assert.ok(done.ms < 15_000, `the flood took ${done.ms} ms`)
    await until(() => got >= 6_000_000, 30_000, "the quick watcher to get everything")
    // The slow one, when it reads again, gets a screen message after the backlog it had.
    let sawScreenAfter = false
    let bytes = 0
    const chunks: Buffer[] = []
    slow.on("data", (d: Buffer) => {
      bytes += d.length
      chunks.push(d)
      if (Buffer.concat(chunks).includes(Buffer.from('"type":"screen"'))) sawScreenAfter = true
    })
    slow.resume()
    await until(() => sawScreenAfter, 30_000, "a fresh screen for the slow watcher")
    assert.ok(bytes < 6_000_000, "the slow watcher was not sent the whole backlog")
    slow.destroy()
    quick.close()
    fake.close()
  })

  it("keeps two typists apart: while one holds the lock, the other's keys wait and then arrive whole", async () => {
    const { hello, fake } = await startFake(dir)
    const sock = socketPath(dir, hello.id)
    const a = await BerthClient.connect(sock, { role: "server", who: "server", output: false })
    const b = await BerthClient.connect(sock, { role: "shell", who: "computer", output: true })
    a.start()
    b.start()
    assert.equal(await a.lock(2_000), true)
    b.input("XY")
    a.input("\x1b[200~first\x1b[201~")
    await until(() => fake.keys.includes("first"), 30_000, "a's paste")
    await sleep(150)
    assert.ok(!fake.keys.includes("XY"), "b's keys wait")
    a.unlock()
    await until(() => fake.keys.includes("XY"), 30_000, "b's keys")
    assert.ok(fake.keys.indexOf("XY") > fake.keys.indexOf("\x1b[201~"))
    a.close()
    b.close()
    fake.close()
  })

  it("ignores frame kinds and messages it doesn't know, and goes on", async () => {
    const { hello, fake } = await startFake(dir)
    const s = net.createConnection(socketPath(dir, hello.id))
    s.resume()
    await new Promise<void>((r) => s.on("connect", () => r()))
    s.write(jsonFrame({ type: "hello", protocol: 7, role: "shell", who: "computer", output: false, somethingNew: { x: 1 } }))
    s.write(frame(9, "a kind that isn't one"))
    s.write(jsonFrame({ type: "teleport", where: "attic" }))
    s.write(frame(Kind.Input, "still here"))
    await until(() => fake.keys.includes("still here"), 30_000, "input after unknown frames")
    // A frame too large to be ours closes the connection.
    const closed = new Promise<void>((r) => s.on("close", () => r()))
    const big = Buffer.alloc(5)
    big.writeUInt32BE(0x7fffffff, 0)
    big[4] = 1
    s.write(big)
    await closed
    fake.close()
  })
})
