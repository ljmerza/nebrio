/**
 * TS-24's half that is the channel's: a phone's channel is one device's and can't fill the server, whatever the phone sends and
 * whoever has stopped reading. Real berths and a made-up program that doesn't
 * read until it is told to, so that nothing depends on a moment.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import { openTerminalChannel, type ChannelHandle, type ChannelOptions } from "../src/channel.ts"
import { socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { jsonFrame, PROTOCOL } from "../src/berth/protocol.ts"
import { UNREAD_BYTES } from "../src/numbers.ts"
import { createTerminals } from "../src/terminals.ts"
import { alive, endBerths, removeDir, sleep, tempDir, until, it, mask } from "./helpers.ts"
import { Phone, program, type Program } from "./phone.ts"

const MIB = 1024 * 1024
const rss = (pid: number): number => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))![1]) * 1024
const got = (p: Program): Buffer => Buffer.from(p.fake.events.map((e) => e.hex ?? "").join(""), "hex")

async function deaf(p: Program, on: boolean): Promise<void> {
  p.fake.send({ do: "deaf", on })
  await p.fake.waitFor((e) => e.deaf === on)
}

describe("TS-24: a terminal's channel can't fill the server", () => {
  let dir: string
  const open: (() => void)[] = []
  before(() => {
    dir = tempDir("full")
  })
  after(async () => {
    for (const f of open.splice(0)) f()
    await endBerths()
    removeDir(dir)
  })
  async function held(): Promise<Program> {
    const p = await program(dir)
    open.push(() => {
      for (const pid of [p.hello.berthPid, p.hello.pid!]) if (alive(pid)) process.kill(pid, "SIGCONT")
      p.close()
    })
    return p
  }
  async function phoneOn(p: Program, device = "phone-1", o: Partial<ChannelOptions> = {}): Promise<{ phone: Phone; ch: ChannelHandle }> {
    const phone = new Phone(device)
    const ch = openTerminalChannel(phone, { dir, terminalId: p.hello.id, ...o })
    open.push(() => ch.end.closed(1000))
    await phone.first()
    return { phone, ch }
  }
  /** Types numbered lines without end, as fast as they are taken, until the channel closes or `most` bytes have gone. */
  async function flood(phone: Phone, ch: ChannelHandle, most: number): Promise<string> {
    let sent = ""
    for (let n = 0; phone.closedWith === undefined && sent.length < most; n++) {
      // The contract's frames have 10,000 characters at most.
      const data = Array.from({ length: 600 }, (_, i) => String(n * 600 + i).padStart(15, "0") + "\n").join("")
      ch.end.frame(JSON.stringify({ type: "terminal.input", data }))
      sent += data
      if (n % 25 === 24) await sleep(2)
    }
    return sent
  }

  it("an agent that doesn't read: what is typed stops piling up, the channel closes, and what arrived is whole", async () => {
    const p = await held()
    await deaf(p, true)
    const watcher = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "server", who: "server", output: false })
    open.push(() => watcher.close())
    watcher.start()
    const { phone, ch } = await phoneOn(p)
    const before = [rss(p.hello.berthPid), process.memoryUsage().arrayBuffers]
    const sent = await flood(phone, ch, 48 * MIB)
    assert.equal(phone.closedWith, 4120, "PROTOCOL §3.6: fell too far behind")
    assert.ok(sent.length < 16 * MIB, `closed after ${sent.length} bytes`)
    assert.ok(!phone.frames.some((f) => f.type === "terminal.ended"), "the terminal hasn't ended, and isn't said to have")
    assert.ok(rss(p.hello.berthPid) - before[0]! < 40 * MIB, "the berth keeps no more than a little of it")
    await until(() => watcher.info.watching === 0, 30_000, "the berth to see that the phone has gone, though it had stopped reading it")
    await until(() => process.memoryUsage().arrayBuffers - before[1]! < 24 * MIB, 30_000, "the server to have let go of it")
    // The agent goes on: it gets the beginning of what was typed, without a hole, and the next phone's keys after it.
    await deaf(p, false)
    const next = await phoneOn(p, "phone-2")
    next.ch.end.frame(JSON.stringify({ type: "terminal.input", data: "the next phone" }))
    await until(() => got(p).toString("latin1").endsWith("the next phone"), 30_000, "the next phone's keys")
    const all = got(p).toString("latin1").slice(0, -"the next phone".length)
    assert.ok(all.length > 0 && sent.startsWith(all), "a beginning of what was typed, nothing left out in the middle")
  })

  it("a berth that hangs: neither keys nor sizes pile up in the server", async () => {
    for (const kind of ["keys", "sizes"] as const) {
      const p = await held()
      const { phone, ch } = await phoneOn(p, "phone-1", kind === "sizes" ? { waitingInputBytes: 256 * 1024 } : {})
      process.kill(p.hello.berthPid, "SIGSTOP")
      if (kind === "keys") assert.ok((await flood(phone, ch, 32 * MIB)).length < 8 * MIB)
      else for (let i = 0; i < 40_000 && phone.closedWith === undefined; i++) {
        ch.end.frame(JSON.stringify({ type: "terminal.resize", cols: 80 + (i % 2), rows: 24 }))
        if (i % 500 === 0) await sleep(1)
      }
      assert.equal(phone.closedWith, 4120, kind)
      process.kill(p.hello.berthPid, "SIGCONT")
      await phoneOn(p, "phone-2")
    }
  })

  it("a large paste to a program that is busy arrives whole all the same, from a phone and from a window on the computer", async () => {
    const p = await held()
    const shell = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "shell", who: "computer", output: false, bytes: true })
    open.push(() => shell.close())
    const { phone, ch } = await phoneOn(p)
    for (const from of ["phone", "window"]) {
      p.fake.events.length = 0
      await deaf(p, true)
      const text = "\x1b[200~" + crypto.randomBytes((from === "phone" ? 2 : 3) * MIB / 2).toString("hex") + "\x1b[201~"
      for (let i = 0; i < text.length; i += 10_000) {
        const data = text.slice(i, i + 10_000)
        if (from === "phone") ch.end.frame(JSON.stringify({ type: "terminal.input", data }))
        else shell.input(data)
      }
      await sleep(400)
      await deaf(p, false)
      await until(() => p.fake.events.reduce((n, e) => n + (e.hex?.length ?? 0), 0) >= text.length * 2, 40_000, `the paste from the ${from}`)
      assert.ok(got(p).equals(Buffer.from(text)), from)
    }
    assert.equal(phone.closedWith, undefined)
  })

  it("while one phone has filled what it may, the server still ends the terminal, and a removed device's channel closes at once", async () => {
    const t = createTerminals({ mask, dir, rescanMs: 200 })
    open.push(() => t.stop())
    const p = await held()
    await until(() => t.get(p.hello.id) !== undefined, 30_000, "the server to watch it")
    await deaf(p, true)
    const { phone, ch } = await phoneOn(p, "phone-1", { waitingInputBytes: 64 * MIB })
    const other = await phoneOn(p, "phone-2")
    await flood(phone, ch, 6 * MIB)
    ch.close("device_removed")
    assert.equal(phone.closedWith, 4330)
    assert.equal(phone.frames.at(-1)!.why, "device_removed")
    assert.equal(other.phone.closedWith, undefined, "only that device's")
    // The server types too, into what is full already, and is heard all the same.
    t.tracker(p.hello.id)!.client.input("x".repeat(200_000))
    await sleep(300) // so that it doesn't arrive together with what comes next
    assert.ok(t.end(p.hello.id))
    await until(() => !alive(p.hello.pid), 30_000, "the program to end")
    await until(() => other.phone.closedWith === 1000, 30_000, "the other phone to be told")
  })

  it("a client that has stopped reading is let go, whatever it asks the berth for", async () => {
    const p = await held()
    // Every cell in a colour of its own, so that one picture is large.
    const row = (r: number): string => Array.from({ length: 80 }, (_, i) => `\x1b[38;2;${(r * 7) % 256};${i * 3};${(r + i) % 256}m#`).join("")
    await p.write("\x1b[H" + Array.from({ length: 24 }, (_, r) => `\x1b[${r + 1};1H${row(r)}`).join(""))
    const s = net.createConnection(socketPath(dir, p.hello.id))
    open.push(() => s.destroy())
    let gone = false
    let bytes = 0
    s.on("close", () => (gone = true))
    s.on("error", () => (gone = true))
    s.write(jsonFrame({ type: "hello", protocol: PROTOCOL, role: "server", who: "server", output: true }))
    const picture = 80 * 24 * 15 // characters at least
    // One at a time: those that come together are answered with one picture.
    for (let i = 0; i < (2 * UNREAD_BYTES) / picture && !gone; i++) {
      s.write(jsonFrame({ type: "screen" }))
      await sleep(3)
    }
    s.on("data", (d: Buffer) => (bytes += d.length))
    await until(() => gone, 30_000, "it to be let go")
    assert.ok(bytes < UNREAD_BYTES / 2, `only what the system had for it, not all of it: ${bytes}`)
  })
})
