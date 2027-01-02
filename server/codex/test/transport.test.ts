/**
 * Lines from a private server, however they are cut on the way, and a socket nobody answers on.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import net from "node:net"
import path from "node:path"
import { PassThrough } from "node:stream"
import type { ChildProcessWithoutNullStreams } from "node:child_process"
import { openSocketTransport, stdioTransport, TransportFailed } from "../src/codex/transport.ts"
import { FRAME_MAX } from "../src/numbers.ts"
import { LIMIT, removeDir, sleep, tempDir } from "./kit.ts"

function program() {
  const killed: string[] = []
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: (s: string) => killed.push(s) })
  const t = stdioTransport(child as unknown as ChildProcessWithoutNullStreams)
  const heard: string[] = []
  let ends = 0
  t.onMessage((x) => heard.push(x))
  t.onClose(() => ends++)
  return { child, t, heard, killed, ends: () => ends }
}

test("a private server's lines: cut anywhere, in the middle of a letter too, several at once, empty ones left out", LIMIT, async () => {
  const p = program()
  const bytes = Buffer.from('{"tree":"Birnbäume 🍐"}\n\n{"tree":"oak"}\r\n{"tree":"el')
  for (const b of bytes) p.child.stdout.write(Buffer.of(b))
  p.child.stdout.write('m"}\n{"n":1}\n')
  await sleep(20)
  assert.deepEqual(p.heard.map((l) => JSON.parse(l)), [{ tree: "Birnbäume 🍐" }, { tree: "oak" }, { tree: "elm" }, { n: 1 }])
  assert.equal(p.t.send("{}"), true)
  assert.equal(String(p.child.stdin.read()), "{}\n")
  p.child.emit("exit")
  p.child.emit("exit")
  assert.deepEqual([p.ends(), p.t.isOpen, p.t.send("{}")], [1, false, false])
})

test("a line of many megabytes in small pieces is put together once; one past the bound ends the program and is told to nobody", LIMIT, async () => {
  const p = program()
  const piece = "x".repeat(16 * 1024)
  const began = Date.now()
  for (let n = 0; n < 1_000; n++) p.child.stdout.emit("data", piece)
  p.child.stdout.emit("data", "\nnext\n")
  assert.deepEqual(p.heard.map((l) => l.length), [16_384_000, 4])
  assert.ok(Date.now() - began < 5_000)
  const big = "y".repeat(FRAME_MAX / 4)
  for (let n = 0; n < 5; n++) p.child.stdout.emit("data", big)
  assert.deepEqual([p.killed, p.heard.length], [["SIGKILL"], 2])
})

test("a socket: nobody there, something that is no Codex, and one that never answers are told apart", LIMIT, async () => {
  const dir = tempDir("sock")
  const why = (at: string, timeoutMs = 2_000) => openSocketTransport(at, { timeoutMs }).then(() => "joined", (e) => (e instanceof TransportFailed ? e.why : String(e)))
  const silent = net.createServer(() => {})
  const rude = net.createServer((s) => s.end("HTTP/1.1 404 Not Found\r\n\r\n"))
  try {
    await new Promise<void>((r) => silent.listen(path.join(dir, "silent"), r))
    await new Promise<void>((r) => rude.listen(path.join(dir, "rude"), r))
    assert.deepEqual([await why(path.join(dir, "none")), await why(path.join(dir, "rude")), await why(path.join(dir, "silent"), 100)], ["no_socket", "handshake", "timed_out"])
  } finally {
    silent.close()
    rude.close()
    removeDir(dir)
  }
})
