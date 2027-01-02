/**
 * What several tests share: a phone on the terminal channel (its frames read strictly with the contract's own reader), what an app of its own
 * draws from them, and a made-up program whose every write is known to have reached the berth before a test goes on.
 */
import assert from "node:assert/strict"
import path from "node:path"
import { fileURLToPath } from "node:url"
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import { readByName } from "../../codec/src/testing/index.ts"
import type { ChannelSocket } from "../src/ports.ts"
import { socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { launchBerth, type LaunchSpec } from "../src/berth/launch.ts"
import type { BerthHello } from "../src/berth/protocol.ts"
import { gridFromTerminal, lines } from "../src/screen/grid.ts"
import { Fake, track, until } from "./helpers.ts"

const { Terminal } = xtermHeadless
const PLAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "plain-agent.ts")

export type Frame = Record<string, any>
export interface WireModes { bracketedPaste: boolean; mouse: string; mouseSgr: boolean; cursorKeysApp: boolean; otherScreen: boolean; cursorShown: boolean }
export const AT_FIRST: WireModes = { bracketedPaste: false, mouse: "off", mouseSgr: false, cursorKeysApp: false, otherScreen: false, cursorShown: true }

export class Phone implements ChannelSocket {
  readonly connectionId: string
  readonly deviceId: string
  frames: Frame[] = []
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
    assert.ok(read.ok, `${f.type} as the contract reads it: ${JSON.stringify(read).slice(0, 300)}`)
    assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024, "no frame is larger than the contract's 4 MiB")
    this.frames.push(f)
  }
  unsentBytes(): number {
    return this.queued
  }
  close(code: number): void {
    this.closedWith ??= code
  }
  get screens(): Frame[] {
    return this.frames.filter((f) => f.type === "terminal.screen")
  }
  /** The first screen, once it is there. */
  async first(): Promise<Frame> {
    await until(() => this.screens.length > 0, 30_000, "the first screen")
    return this.screens[0]!
  }
  /** What an app that draws the terminal itself has now: the last screen with its modes, and the output after it. */
  async app(): Promise<{ text: string; modes: WireModes }> {
    const at = this.frames.map((f) => f.type).lastIndexOf("terminal.screen")
    assert.ok(at >= 0, "a screen came")
    const s = this.frames[at]!
    const term = new Terminal({ cols: s.cols, rows: s.rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
    let draw = s.modes ? modesOn(s.modes) : ""
    s.lines.forEach((l: string, r: number) => (draw += `\x1b[${r + 1};1H${l}`))
    draw += `\x1b[0m\x1b[${s.cursor.row + 1};${s.cursor.col + 1}H`
    for (const f of this.frames.slice(at + 1)) if (f.type === "terminal.output") draw += f.data
    await new Promise<void>((r) => term.write(draw, r))
    const r = { text: textOf(term), modes: emulatorModes(term) }
    term.dispose()
    return r
  }
}

function modesOn(m: WireModes): string {
  const mouse = { off: "", press: "\x1b[?1000h", drag: "\x1b[?1002h", all: "\x1b[?1003h" }[m.mouse]
  assert.ok(mouse !== undefined, "a mouse word the contract has")
  return (m.otherScreen ? "\x1b[?1049h" : "") + (m.bracketedPaste ? "\x1b[?2004h" : "") + mouse + (m.mouseSgr ? "\x1b[?1006h" : "") +
    (m.cursorKeysApp ? "\x1b[?1h" : "") + (m.cursorShown ? "" : "\x1b[?25l")
}

export function textOf(term: TerminalType): string {
  return lines(gridFromTerminal(term)).map((l) => l.text).join("\n")
}

/** The modes as the emulator itself holds them (its insides, so that nothing of ours is tested with ours). */
export function emulatorModes(term: TerminalType): WireModes {
  const core = (term as unknown as { _core: any })._core
  const m = term.modes
  return {
    bracketedPaste: m.bracketedPasteMode, cursorKeysApp: m.applicationCursorKeysMode, otherScreen: term.buffer.active.type === "alternate",
    mouse: { none: "off", x10: "press", vt200: "press", drag: "drag", any: "all" }[m.mouseTrackingMode],
    mouseSgr: core.coreMouseService.activeEncoding === "SGR", cursorShown: !core.coreService.isCursorHidden,
  }
}

export interface Program {
  hello: BerthHello
  fake: Fake
  /** Writes, and resolves once the berth has it. */
  write(text: string): Promise<void>
  close(): void
}

let n = 0
/** The made-up program under a real berth in `dir`. It draws nothing by itself. */
export async function program(dir: string, extra: Partial<LaunchSpec> = {}): Promise<Program> {
  const fake = new Fake(dir, `m${n++}`)
  const hello = await launchBerth(dir, {
    agent: "claude_code", program: process.execPath, args: [PLAIN], folder: dir, lingerMs: 1_000, killAfterMs: 500, cols: 80, rows: 24, ...extra,
    env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color", FAKE_CONTROL: fake.socketPath },
  })
  track(hello)
  await fake.waitFor((e) => e.ready === true, 30_000)
  const watch = await BerthClient.connect(socketPath(dir, hello.id), { role: "server", who: "server", output: true, bytes: true })
  let got = 0
  let ready = false
  watch.screenHandlers.push(() => (ready = true))
  watch.bytesHandlers.push((b) => (got += b.length))
  watch.start()
  await until(() => ready, 30_000, "the watcher's picture")
  return {
    hello, fake,
    async write(text) {
      const want = got + Buffer.byteLength(text)
      fake.send({ do: "write", hex: Buffer.from(text).toString("hex") })
      await until(() => got >= want, 30_000, "the berth to have it")
    },
    close() {
      watch.close()
      fake.close()
    },
  }
}
