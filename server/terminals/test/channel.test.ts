/**
 * The app's window on a terminal (PROTOCOL §8), end to end: a phone's socket stand-in, the channel, a real berth and the made-up agent.
 * Every frame the channel sends is read back with the contract's own reader, strictly.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import xtermHeadless from "@xterm/headless"
import { readByName } from "../../codec/src/testing/index.ts"
import { openTerminalChannel, type ChannelHandle } from "../src/channel.ts"
import type { ChannelSocket } from "../src/ports.ts"
import { BerthClient } from "../src/berth/client.ts"
import { socketPath } from "../src/folder.ts"
import { gridFromTerminal, lines } from "../src/screen/grid.ts"
import { SIZE_START } from "../src/numbers.ts"
import { endBerths, removeDir, sleep, startFake, tempDir, until, it } from "./helpers.ts"

/** A phone with its keyboard up: half the rows a session starts with. */
const HALF = SIZE_START.rows / 2

const { Terminal } = xtermHeadless

type Frame = Record<string, any>

/** A phone's socket as the way in hands it over: records frames, and can be made slow. */
class Phone implements ChannelSocket {
  readonly connectionId: string
  readonly deviceId: string
  frames: Frame[] = []
  bytes = 0
  queued = 0
  closedWith: number | undefined
  constructor(deviceId: string) {
    this.deviceId = deviceId
    this.connectionId = `c-${deviceId}`
  }
  send(text: string): void {
    if (this.closedWith !== undefined) return
    const f = JSON.parse(text) as Frame
    const read = readByName(f.type, text, "write")
    assert.ok(read.ok, `${f.type} as the contract reads it: ${JSON.stringify(read)}`)
    this.frames.push(f)
    this.bytes += text.length
  }
  unsentBytes(): number {
    return this.queued
  }
  close(code: number): void {
    this.closedWith ??= code
  }
  of(type: string): Frame[] {
    return this.frames.filter((f) => f.type === type)
  }
  /** What the phone draws: the last picture, then the output after it. */
  async text(): Promise<string> {
    let i = this.frames.map((f) => f.type).lastIndexOf("terminal.screen")
    assert.ok(i >= 0, "a picture came")
    const s = this.frames[i]!
    const term = new Terminal({ cols: s.cols, rows: s.rows, allowProposedApi: true })
    let draw = "\x1b[H\x1b[2J"
    s.lines.forEach((l: string, r: number) => (draw += `\x1b[${r + 1};1H${l}`))
    draw += `\x1b[${s.cursor.row + 1};${s.cursor.col + 1}H`
    for (const f of this.frames.slice(i + 1)) if (f.type === "terminal.output") draw += f.data
    await new Promise<void>((r) => term.write(draw, r))
    const out = lines(gridFromTerminal(term)).map((l) => l.text).join("\n")
    term.dispose()
    return out
  }
}

/** The screen as the berth itself has it, through a plain watcher. */
async function berthText(sock: string): Promise<string> {
  const c = await BerthClient.connect(sock, { role: "server", who: "server", output: true })
  const got = new Promise<string>((resolve) => {
    c.screenHandlers.push(async (s) => {
      const term = new Terminal({ cols: s.cols, rows: s.rows, allowProposedApi: true })
      await new Promise<void>((r) => term.write(s.data, r))
      resolve(lines(gridFromTerminal(term)).map((l) => l.text).join("\n"))
      term.dispose()
    })
  })
  c.start()
  const text = await got
  c.close()
  return text
}

const input = (data: string): string => JSON.stringify({ type: "terminal.input", data })
const resize = (cols: number, rows: number): string => JSON.stringify({ type: "terminal.resize", cols, rows })

describe("the terminal channel (PROTOCOL §8)", () => {
  let dir: string
  const handles: ChannelHandle[] = []
  const open = (phone: Phone, terminalId: string, o: { mayType?: () => boolean } = {}): ChannelHandle => {
    const h = openTerminalChannel(phone, { dir, terminalId, pollMs: 20, ...o })
    handles.push(h)
    return h
  }
  before(() => {
    dir = tempDir("chan")
  })
  after(async () => {
    for (const h of handles) h.close("server_stopping")
    await endBerths()
    removeDir(dir)
  })

  it("sends the whole screen first, then the output as written, and the two draw the agent's screen", async () => {
    const { hello, fake } = await startFake(dir)
    fake.send({ do: "history", lines: ["● 緑の門 by the lane", "● two"] })
    await sleep(150)
    const phone = new Phone("phone-1")
    const h = open(phone, hello.id)
    assert.equal(await h.opened, true)
    await until(() => phone.of("terminal.screen").length === 1, 30_000, "the picture")
    assert.equal(phone.frames[0]!.type, "terminal.screen", "nothing before the picture")
    assert.equal(phone.frames[0]!.sizeFrom, "computer")
    assert.deepEqual([phone.frames[0]!.cols, phone.frames[0]!.rows], [100, SIZE_START.rows])
    fake.send({ do: "words", text: "the pears are" })
    fake.send({ do: "work", on: true, word: "Musing" })
    await until(() => phone.of("terminal.output").length > 0, 30_000, "output")
    await sleep(300)
    assert.equal(await phone.text(), await berthText(socketPath(dir, hello.id)))
    assert.match(await phone.text(), /the pears are/)
    assert.match(await phone.text(), /緑の門/)
    h.close("server_stopping")
    fake.close()
  })

  it("types the phone's keys only while the terminal shows the view's session, and never its answers or Ctrl+Z (VS-23)", async () => {
    const { hello, fake } = await startFake(dir)
    let same = true
    const phone = new Phone("tablet-1")
    const h = open(phone, hello.id, { mayType: () => same })
    await h.opened
    h.end.frame(input("abc"))
    await until(() => fake.keys.includes("abc"), 30_000, "the keys")
    same = false
    h.end.frame(input("def"))
    await sleep(300)
    assert.ok(!fake.keys.includes("def"), "nothing typed into another session")
    same = true
    h.end.frame(input("g\x1a\x1b[122;5uh\x1b[?1;2c\x1b[I\x1b[12;40Ri"))
    await until(() => fake.keys.includes("i"), 30_000, "more keys")
    assert.ok(fake.keys.endsWith("ghi"), JSON.stringify(fake.keys))
    // A frame that isn't a terminal frame, or is out of the contract's range, does nothing.
    h.end.frame(JSON.stringify({ type: "terminal.input", data: 7 }))
    h.end.frame("not json")
    h.end.frame(resize(5, 2))
    await sleep(200)
    assert.ok(!fake.events.some((e) => e.size), "no size taken from a bad frame")
    h.close("server_stopping")
    fake.close()
  })

  it("takes the size when the phone types or asks for it, and says whose size it is to every viewer", async () => {
    const { hello, fake } = await startFake(dir)
    const a = new Phone("dev-c")
    const b = new Phone("dev-d")
    const ha = open(a, hello.id)
    const hb = open(b, hello.id)
    await Promise.all([ha.opened, hb.opened])
    ha.end.frame(resize(60, HALF))
    await fake.waitFor((e) => e.size?.cols === 60 && e.size?.rows === HALF)
    await until(() => a.of("terminal.screen").some((s) => s.sizeFrom === "this_device" && s.cols === 60), 30_000, "a's picture at its size")
    await until(() => b.of("terminal.screen").some((s) => s.sizeFrom === "other_device" && s.cols === 60), 30_000, "b told it is another's")
    const shell = await BerthClient.connect(socketPath(dir, hello.id), { role: "shell", who: "computer", output: true, size: { cols: 120, rows: 40 }, takeSize: true })
    shell.start()
    await until(() => a.of("terminal.screen").at(-1)?.sizeFrom === "computer" && a.of("terminal.screen").at(-1)?.cols === 120, 30_000, "the computer's size")
    shell.close()
    ha.close("server_stopping")
    hb.close("server_stopping")
    fake.close()
  })

  it("starts again from the current screen when the phone falls behind, and a slow phone never slows the agent", async () => {
    const { hello, fake } = await startFake(dir)
    const phone = new Phone("dev-e")
    const h = open(phone, hello.id)
    await h.opened
    await until(() => phone.of("terminal.screen").length === 1, 30_000, "the picture")
    phone.queued = 10 * 1024 * 1024
    fake.send({ do: "flood", bytes: 4_000_000 })
    const flooded = await fake.waitFor((e) => e.flooded === true, 30_000)
    assert.ok(flooded.ms < 15_000, `the flood took ${flooded.ms} ms`)
    await sleep(300)
    const sentWhileBehind = phone.bytes
    assert.ok(sentWhileBehind < 2_000_000, `only what went before it fell behind: ${sentWhileBehind}`)
    const pictures = phone.of("terminal.screen").length
    phone.queued = 0
    await until(() => phone.of("terminal.screen").length === pictures + 1, 30_000, "a fresh picture")
    fake.send({ do: "words", text: "after the flood" })
    await until(async () => (await phone.text()).includes("after the flood"), 30_000, "output after the picture")
    assert.equal(await phone.text(), await berthText(socketPath(dir, hello.id)))
    h.close("server_stopping")
    fake.close()
  })

  it("a terminal that is resized while it draws ends up the same on the phone as in the berth, at the last size", async () => {
    const { hello, fake } = await startFake(dir)
    const phone = new Phone("dev-r")
    const h = open(phone, hello.id)
    await h.opened
    fake.send({ do: "flood", bytes: 1_500_000 })
    const sizes = [[60, 20], [140, 50], [26, 7], [97, 13], [58, 40]] as const
    for (const [cols, rows] of sizes) {
      h.end.frame(resize(cols, rows))
      await fake.waitFor((e) => e.size?.cols === cols && e.size?.rows === rows, 30_000)
    }
    await fake.waitFor((e) => e.flooded === true, 30_000)
    fake.send({ do: "words", text: "after it all" })
    await until(async () => (await phone.text()).includes("after it all"), 30_000, "the last words")
    assert.deepEqual([phone.of("terminal.screen").at(-1)!.cols, phone.of("terminal.screen").at(-1)!.rows], [58, 40])
    assert.equal(await phone.text(), await berthText(socketPath(dir, hello.id)))
    h.close("server_stopping")
    fake.close()
  })

  it("follows a session that moved, and says when the program ended", async () => {
    const { hello, fake } = await startFake(dir)
    const phone = new Phone("dev-f")
    const h = open(phone, hello.id)
    await h.opened
    h.shows("f00dfeed-cleared")
    assert.deepEqual(phone.of("terminal.session"), [{ type: "terminal.session", sessionId: "f00dfeed-cleared" }])
    fake.send({ do: "die", code: 0 })
    await until(() => phone.closedWith !== undefined, 30_000, "the end")
    assert.deepEqual(phone.frames.at(-1), { type: "terminal.ended", why: "session_ended" })
    assert.equal(phone.closedWith, 1000)
    fake.close()
  })

  it("closes at once when the device is removed or the server stops, and lets go of the berth (C-21, VS-31)", async () => {
    const { hello, fake } = await startFake(dir)
    const server = await BerthClient.connect(socketPath(dir, hello.id), { role: "server", who: "server", output: false })
    server.start()
    const removed = new Phone("dev-g")
    const stopping = new Phone("phone-1")
    const h1 = open(removed, hello.id)
    const h2 = open(stopping, hello.id)
    await Promise.all([h1.opened, h2.opened])
    await until(() => server.info.watching === 2, 30_000, "two watching")
    h1.close("device_removed")
    assert.deepEqual(removed.frames.at(-1), { type: "terminal.ended", why: "device_removed" })
    assert.equal(removed.closedWith, 4330, "PROTOCOL §3.6: a removed device's terminal closes with 4330")
    h2.close("server_stopping")
    assert.deepEqual(stopping.frames.at(-1), { type: "terminal.ended", why: "server_stopping" })
    assert.equal(stopping.closedWith, 4110)
    await until(() => server.info.watching === 0, 30_000, "nobody watching")
    // Keys after the end go nowhere; the way in's own close is taken quietly.
    const mark = fake.keys.length
    h1.end.frame(input("late"))
    h1.end.closed(4330)
    await sleep(200)
    assert.equal(fake.keys.length, mark)
    server.close()
    fake.close()
  })

  it("says closed_unwatched for a terminal closed after its idle time, and ends at once for one that can't be reached", async () => {
    // On a busy computer 300 ms with nothing happening can pass before the agent has drawn anything, so this doesn't wait for
    // the agent to be drawn; only for its berth (whose hello says if it has closed already).
    const { hello, fake } = await startFake(dir, { unwatchedMs: 300, lingerMs: 5_000, waitReady: false })
    const watcher = await BerthClient.connect(socketPath(dir, hello.id), { role: "server", who: "server", output: false })
    watcher.start()
    await until(() => watcher.info.ended !== undefined, 30_000, "closed unwatched")
    assert.equal(watcher.info.ended?.why, "closed_unwatched")
    watcher.close()
    const late = new Phone("phone-2")
    const h = open(late, hello.id)
    await h.opened
    await until(() => late.closedWith !== undefined, 30_000, "the end")
    assert.deepEqual(late.frames.at(-1), { type: "terminal.ended", why: "closed_unwatched" })
    const nobody = new Phone("dev-j")
    const h2 = open(nobody, "t-nosuchthread")
    assert.equal(await h2.opened, false)
    assert.deepEqual(nobody.frames, [{ type: "terminal.ended", why: "session_ended" }])
    fake.close()
  })
})
