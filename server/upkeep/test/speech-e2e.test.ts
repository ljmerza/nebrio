/**
 * Speaking over the real way in and the real live core, over TLS on loopback: a device pairs, asks for a pass on its live
 * connection, speaks, and is removed in the middle of a take. The recogniser is a made-up one.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { request } from "node:https"
import { networkInterfaces } from "node:os"
import WebSocket from "ws"
import { createWayIn } from "../../way-in/src/index.ts"
import { newKeys, selfMade } from "../../../test/network/certificates.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { ANDROID_PACKAGE } from "../src/names.ts"
import { REMOVED_DEVICE, systemClock, systemTimer, type SpeechDoor } from "../src/ports.ts"
import { initialPicture, until } from "./kit.ts"
import { sound, wyoming } from "./speech-kit.ts"
import { wholeFor } from "./whole-kit.ts"

const post = (port: number, path: string, body: object, own: { key: string; cert: string }): Promise<any> =>
  new Promise((resolve, reject) => {
    const text = JSON.stringify(body)
    const r = request({ host: "127.0.0.1", port, path, method: "POST", rejectUnauthorized: false, agent: false, ...own, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text) } }, (res) => {
      let all = ""
      res.on("data", (c) => (all += c))
      res.on("end", () => (res.statusCode === 200 ? resolve(JSON.parse(all)) : reject(new Error(`${res.statusCode} ${all}`))))
    })
    r.on("error", reject)
    r.end(text)
  })

test("T-5.1, TS-24: a paired phone speaks through the real way in; its pass is good once; removed, it is heard no more", { timeout: 60_000 }, async (t) => {
  const w = await wyoming(t)
  const whole = await wholeFor(t, { realTime: true, speech: { foundPort: w.port, release: null, withoutSwap: null } })
  const { storage, core, upkeep } = whole
  const wayIn = createWayIn({
    clock: systemClock, timer: systemTimer, interfaces: () => networkInterfaces(), storage: storage as never, appFile: upkeep.appFile, tell: () => {},
    server: { name: () => "attic-box", version: "1.6.3", machine: "linux" },
    androidPackage: ANDROID_PACKAGE, port: 0, bindHost: "127.0.0.1", adminSocketPath: null, openLive: core.openLive, judgeSource: () => true,
  })
  // The given way in is a door as it is.
  const door: SpeechDoor = wayIn
  upkeep.speech!.listenOn(door)
  await storage.settings.set("phoneWayIn", true)
  const st = await wayIn.start()
  const sockets: WebSocket[] = []
  t.after(async () => {
    for (const s of sockets) s.terminate()
    await wayIn.stop(4110)
    await upkeep.logs.flushed()
  })
  assert.equal(st.kind, "on")
  const port = (st as { port: number }).port

  const shown = wayIn.showPairing()
  assert.ok(shown.ok)
  const own = selfMade(newKeys())
  const paired = await post(port, "/v1/join", { ...(loadSample("http.pair.request").value as object), code: shown.shown.code }, { key: own.keyPem, cert: own.pem })
  const pem = `-----BEGIN CERTIFICATE-----\n${String(paired.certificate).replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`
  const connect = (path: string) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}${path}`, { rejectUnauthorized: false, key: own.keyPem, cert: pem })
    const c = { ws, frames: [] as any[], closed: null as number | null, status: null as number | null, opened: new Promise<boolean>((r) => { ws.on("open", () => r(true)); ws.on("close", () => r(false)) }) }
    ws.on("message", (d) => c.frames.push(JSON.parse(String(d))))
    ws.on("close", (code) => (c.closed = code))
    ws.on("error", () => {})
    ws.on("unexpected-response", (_q, res) => { c.status = res.statusCode ?? 0; res.resume(); ws.terminate() })
    sockets.push(ws)
    return c
  }
  const deviceId = paired.deviceId as string
  core.picture.setDevices([...initialPicture().devices, { ...initialPicture().devices[0], deviceId }] as never)
  const live = connect("/v1/live")
  assert.ok(await live.opened)
  live.ws.send(JSON.stringify(loadSample("hello").value))
  await until(() => live.frames.some((f) => f.type === "snapshot"), 30_000, "the snapshot")
  const snap = live.frames.find((f) => f.type === "snapshot")
  assert.equal(snap.speech.state.by, "found")
  const pass = async (id: string) => {
    live.ws.send(JSON.stringify({ type: "speech.pass", requestId: id }))
    await until(() => live.frames.some((f) => f.requestId === id), 30_000, "the pass")
    return live.frames.find((f) => f.requestId === id).ok.pass as string
  }

  const start = JSON.stringify({ ...(loadSample("speech.start").value as object), takeId: "take-1" })
  const p = await pass("r-1")
  const one = connect(`/v1/take?pass=${p}`)
  assert.ok(await one.opened)
  one.ws.send(start)
  one.ws.send(sound(10, { quiet: 200 }, 11))
  await until(() => one.frames.some((f) => f.type === "speech.words"), 30_000, "words")
  one.ws.send(JSON.stringify({ ...(loadSample("speech.stop").value as object), takeId: "take-1" }))
  await until(() => one.closed !== null, 30_000, "the close")
  assert.deepEqual(one.frames.at(-1), { type: "speech.done", takeId: "take-1", text: "w10 w11" })
  assert.equal(one.closed, 1000)
  const again = connect(`/v1/take?pass=${p}`)
  assert.equal(await again.opened, false)
  assert.equal(again.status, 404)

  const two = connect(`/v1/take?pass=${await pass("r-2")}`)
  assert.ok(await two.opened)
  two.ws.send(start)
  two.ws.send(sound(10))
  await until(() => two.frames.some((f) => f.type === "speech.words"), 30_000, "words")
  assert.equal(await wayIn.devices.remove(deviceId, "owner"), "removed")
  core.forgetDevice(deviceId)
  await until(() => two.closed !== null, 30_000, "the end of the take")
  assert.equal(two.closed, REMOVED_DEVICE)
  assert.equal(two.frames.some((f) => f.type === "speech.done"), false)
})
