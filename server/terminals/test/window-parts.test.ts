/** Joining from a window on the computer: the small parts by themselves, without a real terminal. */
import { describe } from "node:test"
import assert from "node:assert/strict"
import net from "node:net"
import path from "node:path"
import { PassThrough } from "node:stream"
import { attach, type AttachIo } from "../src/attach.ts"
import { PROTOCOL, jsonFrame } from "../src/berth/protocol.ts"
import { filterViewerInput, LEAVE_RE, SUSPEND_KEY_RE, Undo, isTyping } from "../src/berth/sequences.ts"
import { unfinished } from "../src/berth/berth.ts"
import { modesIn } from "../src/crop.ts"
import { removeDir, tempDir, it } from "./helpers.ts"

describe("a window on the computer, its parts", () => {
  it("NS-7: a berth that is there but couldn't start the agent counts as nothing started, so the shell starts it plainly", async () => {
    const dir = tempDir("units")
    const sock = path.join(dir, "no-pty.sock")
    const server = net.createServer((c) => {
      c.on("error", () => {})
      c.once("data", () => c.write(jsonFrame({
        type: "hello", protocol: PROTOCOL, id: "t-aaaaaaaaaaaa", agent: "codex", folder: "/", startedAt: 1,
        berthPid: 1, cols: 80, rows: 24, watching: 1, shells: 1, fresh: true, ended: { at: 1, why: "exited", exitCode: 126 },
      })))
    })
    await new Promise<void>((r) => server.listen(sock, r))
    let held = false
    const quiet = { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() } as unknown as AttachIo
    const end = await attach(sock, quiet, { fresh: true, connected: () => (held = true) })
    server.close()
    removeDir(dir)
    assert.deepEqual([end.how, held], ["not_reached", false])
  })

  it("tells typing from what a terminal sends by itself", () => {
    for (const s of ["", "\x1b[<0;1;2m\x1b[I", "\x1b[<35;1;2M", "\x1b[?1;2c\x1b[4;5R", "\x1b[O", "\x1b]11;rgb:0000/0000/0000\x1b\\"]) assert.equal(isTyping(s), false, JSON.stringify(s))
    for (const s of ["\r", "\x1b", "\x1b[200~x\x1b[201~", "\x1b[A", "\x1b[Ia", "a"]) assert.equal(isTyping(s), true, JSON.stringify(s))
  })

  it("knows F9 and Ctrl+Z in each form a terminal writes them, and nothing else", () => {
    for (const s of ["\x1b[20;129~", "\x1b[20;1:1~", "\x1b[20;1~", "\x1b[20~"]) assert.ok(LEAVE_RE.test(s), JSON.stringify(s))
    for (const s of ["20~", "\x1b[200~", "\x1b[20;1:3~", "\x1b[20;5~", "\x1b[2~", "\x1c"]) assert.ok(!LEAVE_RE.test(s), JSON.stringify(s))
    for (const s of ["\x1a", "\x1b[122;133u", "\x1b[122;5:2u", "\x1b[122;5u", "\x1b[27;5;122~"]) assert.ok(SUSPEND_KEY_RE.test(s), JSON.stringify(s))
    for (const s of ["\x1b[122;1u", "\x1b[97;5u", "z"]) assert.ok(!SUSPEND_KEY_RE.test(s), JSON.stringify(s))
  })

  it("undoes exactly what was done and not undone, however the bytes are cut", () => {
    const s = "\x1b[?1049h\x1b[>1u\x1b[?1003;1006h\x1b[?1003l\x1b[1mbold\x1b[0m\x1b[>4;2m\x1b[2;5r\x1b[!p\x1b[?25l\x1b[?25h"
    for (let i = 0; i <= s.length; i++) {
      const u = new Undo()
      u.feed(s.slice(0, i))
      u.feed(s.slice(i))
      assert.equal(u.text(), "\x1b[>4;0m\x1b[?1006l\x1b7\x1b[r\x1b8\x1b[<1u\x1b[?1049l", `cut at ${i}`)
      u.feed(u.text())
      assert.equal(u.text(), "", "undone: nothing left")
    }
    const u = new Undo()
    u.feed("\x1b[?1049h\x1b[?1000h\x1bc")
    assert.equal(u.text(), "", "a full reset")
  })

  it("knows an unfinished character at the end, and only that", () => {
    const b = (...x: number[]): Buffer => Buffer.from(x)
    const han = Buffer.from("a漢🚀é")
    let begun = Buffer.alloc(0) as Buffer
    for (let i = 0; i < han.length; i++) {
      begun = unfinished(begun, han.subarray(i, i + 1))
      const rest = han.subarray(0, i + 1)
      const whole = new TextDecoder().decode(rest, { stream: true })
      assert.equal(begun.toString("hex"), rest.subarray(Buffer.byteLength(whole)).toString("hex"), `after ${i + 1} bytes`)
    }
    for (const none of [b(), b(0x41), b(0x80), b(0xff), b(0xc3, 0xa9), b(0xe6, 0xbc, 0xa2), b(0x80, 0x80, 0x80, 0x80)]) assert.equal(unfinished(b(), none).length, 0)
    assert.equal(unfinished(b(0xf0), b(0x9f, 0x9a)).toString("hex"), "f09f9a")
    assert.equal(unfinished(b(0xf0), Buffer.concat([Buffer.alloc(90, 0x41), b(0xe6, 0xbc)])).toString("hex"), "e6bc")
  })

  it("gives the window of a cut picture only the modes it must have itself", () => {
    assert.equal(modesIn("\x1b[?2004hx\x1b[?1049h\x1b[?25l\x1b[>1u\x1b[31m\x1b[?2026h\x1b[?1003;1006h\x1b[c"), "\x1b[?2004h\x1b[>1u\x1b[?1003;1006h")
  })
})

describe("a program's questions are answered once", () => {
  it("what a device's own terminal would answer never reaches the program: the berth has answered; what is typed beside it does", () => {
    for (const answer of ["\x1b[12;40R", "\x1b[?1;2c", "\x1b[0n", "\x1b]11;rgb:0000/0000/0000\x1b\\"]) {
      assert.equal(filterViewerInput(`${answer}yes\r`, false), "yes\r", JSON.stringify(answer))
      assert.equal(filterViewerInput(answer, true), answer, "the one real terminal that answers")
    }
  })
})
