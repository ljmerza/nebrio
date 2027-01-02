/**
 * The core behind a real WebSocket on this computer alone (a port the system picks), with the real clock and timer. The few lines around
 * `ws` stand in for the way in: they show that `LiveSocket` and `LiveEnd` fit one.
 */
import { it } from "node:test"
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import type { AddressInfo } from "node:net"
import { WebSocket, WebSocketServer } from "ws"
import { createLiveCore, systemClock, systemTimer } from "../src/index.ts"
import { MemoryAnswers, PHONE, pictureOf, handlersThatRecord, type Json } from "./helpers.ts"

it("hello, the snapshot, a change, an answer, and the close code, over a real socket", { timeout: 60_000 }, async (t) => {
  const core = createLiveCore({
    clock: systemClock, timer: systemTimer, newId: () => randomBytes(16).toString("base64url"), memory: new MemoryAnswers(), notices: () => [], initial: pictureOf("snapshot"), handlers: handlersThatRecord(["session.stop"]),
  })
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/v1/live" })
  t.after(() => {
    core.stop()
    for (const c of server.clients) c.terminate()
    server.close()
  })
  await new Promise((r) => server.once("listening", r))
  server.on("connection", (ws) => {
    const end = core.openLive({
      connectionId: "c1",
      deviceId: PHONE,
      send: (text) => void (ws.readyState === WebSocket.OPEN && ws.send(text)),
      unsentBytes: () => ws.bufferedAmount,
      close: (code) => ws.close(code),
    })
    ws.on("message", (data, isBinary) => end.frame(isBinary ? new Uint8Array(data as Buffer) : (data as Buffer).toString("utf8")))
    ws.on("close", (code) => end.closed(code))
  })
  const client = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/v1/live`)
  const frames: Json[] = []
  let heard = () => {}
  client.on("message", (d: Buffer) => (frames.push(JSON.parse(d.toString()) as Json), heard()))
  const got = async (type: string): Promise<Json> => {
    for (;;) {
      const f = frames.find((x) => x.type === type)
      if (f) return f
      await new Promise<void>((r) => (heard = r))
    }
  }
  const closed = new Promise<number>((r) => client.on("close", r))
  await new Promise((r) => client.once("open", r))
  client.send(JSON.stringify({ type: "hello", protocol: 1, app: { version: "1.0.0", versionCode: 1000000, platform: "android" } }))
  assert.equal((await got("snapshot")).seq, 1)
  core.picture.setSettings({ ...core.picture.view().settings, allowedFolders: [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] })
  assert.equal((await got("settings_changed")).seq, 2)
  client.send(JSON.stringify({ type: "session.stop", requestId: "r-1", sessionId: "x" }))
  const answer = await got("answer")
  assert.deepEqual([answer.requestId, answer.seq, answer.refused], ["r-1", 2, undefined])
  core.stop()
  assert.equal(await closed, 4110)
})
