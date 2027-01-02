/**
 * PROTOCOL §8, §11.5, §11.17; TS-97, TS-19, VS-31, CS-26: `/v1/terminal` is opened for whoever the way in lets in, and what passes in it is kept and told
 * nowhere. `Berths` stands in for the piece that has the terminals.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import type WebSocket from "ws"
import { readTerminalFrame, writeTerminal } from "../../codec/src/index.ts"
import { noticeWords } from "../../storage/src/index.ts"
import { wayInWords } from "../src/notices.ts"
import type { FindTerminal, LiveEnd, LiveSocket, WhichTerminal } from "../src/ports.ts"
import { whichTerminal } from "../src/terminal-channel.ts"
import {
  adminOnce, ask, asDevice, breakList, byKey, closedWith, openSocket, pairDevice, renew, sleep, startWayIn, until,
  type Harness, type PairedDevice, SERVER_TEST } from "./helpers.ts"

interface View { socket: LiveSocket; typed: string[]; frames: number; closed: number | null }

class Berths {
  readonly views: View[] = []
  readonly asked: WhichTerminal[] = []
  find: FindTerminal = (which) => {
    this.asked.push(which)
    if ("signIn" in which && which.signIn === "sa-breaks") throw new Error("private detail")
    if ("session" in which && which.session !== "ses-choir") return { refused: { cause: "not_controllable", says: "This session is only watched.", retry: "no" } }
    return { open: (socket) => this.#view(socket) }
  }
  #view(socket: LiveSocket): LiveEnd {
    const v: View = { socket, typed: [], frames: 0, closed: null }
    this.views.push(v)
    return {
      frame(data) {
        v.frames++
        const f = readTerminalFrame(data)
        if (f.kind !== "terminal" || f.frame.type !== "terminal.input") return
        v.typed.push(f.frame.data)
        if (f.frame.data === "break") throw new Error("typed: " + v.typed.join(" "))
        socket.send(writeTerminal({ type: "terminal.output", data: "echo " + f.frame.data }))
      },
      lastFrame: (code) => writeTerminal({ type: "terminal.ended", why: code === 4330 ? "device_removed" : "server_stopping" }),
      closed(code) {
        v.closed = code
      },
    }
  }
}

const AT = "/v1/terminal?session=ses-choir"
const type = (data: string): string => JSON.stringify({ type: "terminal.input", data })
const next = (ws: WebSocket): Promise<any> => new Promise((r) => ws.once("message", (m: Buffer) => r(JSON.parse(m.toString()))))

async function withBerths(fn: (h: Harness, s: Berths, d: PairedDevice) => Promise<void>): Promise<void> {
  const h = await startWayIn()
  try {
    const s = new Berths()
    h.wayIn.openTerminal(s.find)
    await fn(h, s, await pairDevice(h, { appMark: "app-a" }))
  } finally {
    await h.stop()
  }
}

test("PROTOCOL 8: /v1/terminal opens for a device that is let in: what is typed reaches the terminal, its frames come back, and it ends with 1000", SERVER_TEST, async () => {
  await withBerths(async (h, s, d) => {
    const { ws, refused } = await openSocket(h.port, AT, asDevice(d))
    assert.equal(refused, undefined)
    const answer = next(ws)
    ws.send(type("a code"))
    assert.deepEqual(await answer, { type: "terminal.output", data: "echo a code" })
    assert.equal(s.views[0]!.socket.deviceId, d.deviceId)
    assert.equal(h.wayIn.connections.connected(d.deviceId), 0, "a terminal is no live connection")
    const last = next(ws)
    const closed = closedWith(ws)
    s.views[0]!.socket.send(writeTerminal({ type: "terminal.ended", why: "session_ended" }))
    s.views[0]!.socket.close(1000)
    assert.deepEqual(await last, { type: "terminal.ended", why: "session_ended" })
    assert.equal(await closed, 1000)
  })
})

test("PROTOCOL 8: which terminal is meant is said with one word, once, and anything else is invalid; why one can't be opened goes out before the upgrade as it was said", SERVER_TEST, async () => {
  const read = (query: string) => whichTerminal(new URLSearchParams(query))
  assert.deepEqual(read("session=ses-1"), { session: "ses-1", earlier: 0 })
  assert.deepEqual(read("earlier=500&session=ses-1&new=x"), { session: "ses-1", earlier: 500 })
  assert.deepEqual(read("signin=sa-1"), { signIn: "sa-1" })
  for (const bad of [
    "", "session=", "signin=", "pass=x", "earlier=5", "session=a&session=b", "session=a&signin=b", "signin=b&earlier=5", "session=a&earlier=501", "session=a&earlier=-1", "session=a&earlier=1e2",
    "session=a&earlier=", "session=a&earlier=1&earlier=2", "session=" + "a".repeat(129), "signin=" + "a".repeat(129),
  ]) assert.equal(read(bad), null, bad)
  await withBerths(async (h, s, d) => {
    const refusal = async (target: string) => {
      const { refused } = await openSocket(h.port, target, asDevice(d))
      return [refused?.status, JSON.parse(refused!.body).cause]
    }
    assert.deepEqual(await refusal("/v1/terminal"), [400, "invalid"])
    assert.deepEqual(s.asked, [])
    assert.deepEqual(await refusal("/v1/terminal?session=ses-other&earlier=20"), [409, "not_controllable"])
    assert.deepEqual(s.asked, [{ session: "ses-other", earlier: 20 }])
    const broke = await openSocket(h.port, "/v1/terminal?signin=sa-breaks", asDevice(d))
    assert.equal(broke.refused?.status, 500)
    assert.ok(!broke.refused!.body.includes("private"))
    assert.equal((await openSocket(h.port, "/v1/terminal?signin=sa-1", asDevice(d))).refused, undefined)
  })
})

test("CS-26, VS-31: a terminal opens as everything else does: whoever isn't let in hears why, and nobody is asked about it; two devices see the same one", SERVER_TEST, async () => {
  await withBerths(async (h, s, a) => {
    const b = await pairDevice(h, { appMark: "app-b" })
    assert.equal((await openSocket(h.port, AT, {})).refused?.status, 401)
    assert.equal((await openSocket(h.port, AT, byKey(a.keys))).refused?.status, 401)
    assert.equal((await ask(h.port, { path: AT, ...asDevice(a) })).status, 400, "not a WebSocket")
    assert.deepEqual(s.asked, [])
    for (const d of [a, b]) assert.equal((await openSocket(h.port, AT, asDevice(d))).refused, undefined)
    assert.deepEqual(s.views.map((v) => v.socket.deviceId), [a.deviceId, b.deviceId])
  })
})

test("TS-97, TS-19: a removed device's terminal closes with 4330 at once, and nothing it still types gets there; another's goes on", SERVER_TEST, async () => {
  await withBerths(async (h, s, d) => {
    const other = await pairDevice(h, { appMark: "app-b" })
    const mine = await openSocket(h.port, AT, asDevice(d))
    const theirs = await openSocket(h.port, AT, asDevice(other))
    const first = next(mine.ws)
    mine.ws.send(type("before"))
    await first
    const closed = closedWith(mine.ws)
    // The phone doesn't read the goodbye and goes on typing.
    mine.ws.pause()
    assert.equal(await h.wayIn.devices.remove(d.deviceId, "owner"), "removed")
    for (let i = 0; i < 20; i++) mine.ws.send(type("after " + i))
    await sleep(100)
    assert.deepEqual(s.views[0]!.typed, ["before"])
    mine.ws.resume()
    assert.equal(await closed, 4330)
    await until(() => s.views[0]!.closed !== null)
    assert.equal(s.views[0]!.closed, 4330)
    assert.deepEqual(s.views[0]!.typed, ["before"])
    const echoed = next(theirs.ws)
    theirs.ws.send(type("still here"))
    assert.equal((await echoed).data, "echo still here")
  })
})

test("TS-97: a new certificate (4210) and the way in turned off (4310) close it, and nothing typed after that gets there", SERVER_TEST, async () => {
  await withBerths(async (h, s, d) => {
    const open = async (port: number, x: PairedDevice): Promise<{ ws: WebSocket; view: View; closed: Promise<number> }> => {
      const n = s.views.length
      const { ws, refused } = await openSocket(port, AT, asDevice(x))
      assert.equal(refused, undefined)
      return { ws, view: s.views[n]!, closed: closedWith(ws) }
    }
    const one = await open(h.port, d)
    one.ws.pause()
    const renewed = await renew(h, d)
    one.ws.send(type("late"))
    await sleep(50)
    one.ws.resume()
    assert.equal(await one.closed, 4210)
    assert.deepEqual(one.view.typed, [])

    const two = await open(h.port, renewed)
    two.ws.pause()
    const off = h.wayIn.shutOff()
    await sleep(20)
    two.ws.send(type("late"))
    await sleep(50)
    two.ws.resume()
    assert.equal(await two.closed, 4310)
    await off
    assert.deepEqual(two.view.typed, [])
  })
})

test("TS-97: a marked word shown and typed, and the session's name, are in no notice, no owner's answer, no refusal, no output and no file, also when the terminal breaks over it", SERVER_TEST, async () => {
  const out: string[] = []
  const std = [process.stdout, process.stderr] as const
  const real = std.map((x) => x.write)
  const con = { log: console.log, error: console.error, warn: console.warn, info: console.info }
  for (const x of std) {
    const write = x.write.bind(x) as (...a: unknown[]) => boolean
    x.write = ((...a: unknown[]) => (out.push(String(a[0])), write(...a))) as typeof x.write
  }
  console.log = console.error = console.warn = console.info = (...a: unknown[]) => void out.push(a.map(String).join(" "))
  try {
    await withBerths(async (h, s, d) => {
      const rare = "zugunruhe-" + "q".repeat(20)
      const { ws } = await openSocket(h.port, AT, asDevice(d))
      const shown = next(ws)
      ws.send(type(rare))
      assert.equal((await shown).data, "echo " + rare, "it was shown to its device")
      const status = JSON.stringify(await adminOnce(h.adminPath, { cmd: "status" }))
      const closed = closedWith(ws)
      ws.send(type("break"))
      assert.equal(await closed, 1011)
      const plain = await ask(h.port, { path: AT, ...asDevice(d) })
      await h.wayIn.devices.remove(d.deviceId, "owner")
      await h.storage.idle()
      out.push(plain.text, JSON.stringify(plain.headers), status)
      out.push(...h.notices.map((n) => JSON.stringify(n) + wayInWords(n)), ...h.ownerNotices.map((n) => JSON.stringify(n) + noticeWords(n)))
      let files = 0
      for (const e of await fsp.readdir(h.dir, { recursive: true, withFileTypes: true })) if (e.isFile()) files++, out.push(await fsp.readFile(path.join(e.parentPath, e.name), "latin1"))
      assert.ok(files > 0 && h.notices.length > 0, "there was something to search")
      for (const x of out) for (const word of ["ses-choir", rare]) assert.ok(!x.includes(word))
    })
  } finally {
    std.forEach((x, i) => (x.write = real[i]!))
    Object.assign(console, con)
  }
})

test("PROTOCOL 1.3: until a piece has terminals the path is unknown; whoever adds the route themselves still can, but not both; a frame over 1 MiB closes it", SERVER_TEST, async () => {
  const h = await startWayIn()
  const own = await startWayIn()
  try {
    const d = await pairDevice(h)
    const before = await openSocket(h.port, "/v1/terminal?session=x", asDevice(d))
    assert.equal(before.refused?.status, 501)
    assert.equal(JSON.parse(before.refused!.body).cause, "server_too_old")
    const s = new Berths()
    h.wayIn.openTerminal(s.find)
    const route = { path: "/v1/terminal", credential: "device" as const, maxFrame: 10, accept: () => ({ open: () => ({ frame: () => undefined, closed: () => undefined }) }) }
    assert.throws(() => h.wayIn.addSocketRoute(route), /already there/)
    own.wayIn.addSocketRoute(route)
    assert.throws(() => own.wayIn.openTerminal(s.find), /already there/)
    assert.throws(() => own.wayIn.openTerminal(s.find), /already there/, "nor at the second try")

    const { ws } = await openSocket(h.port, AT, asDevice(d))
    const closed = closedWith(ws)
    ws.send("x".repeat(1024 * 1024))
    ws.send("x".repeat(1024 * 1024 + 1))
    await until(() => s.views[0]!.closed !== null)
    assert.equal(await closed, 1009)
    assert.equal(s.views[0]!.frames, 1)
  } finally {
    await h.stop()
    await own.stop()
  }
})

test("TS-97: while the device list can't be trusted it is 503 like everything else", SERVER_TEST, async () => {
  await withBerths(async (h, _s, d) => {
    const mend = await breakList(h)
    assert.equal((await openSocket(h.port, AT, asDevice(d))).refused?.status, 503)
    await mend()
    assert.equal((await openSocket(h.port, AT, asDevice(d))).refused, undefined)
  })
})

test("PROTOCOL 11.17, TS-97: closed from here a terminal first says terminal.ended and why, then comes the code; on a removed device, and when the server stops", SERVER_TEST, async () => {
  const h = await startWayIn()
  const s = new Berths()
  h.wayIn.openTerminal(s.find)
  try {
    const ends = async (close: () => Promise<unknown>, d: PairedDevice): Promise<[string[], number]> => {
      const { ws } = await openSocket(h.port, AT, asDevice(d))
      const got: string[] = []
      ws.on("message", (m: Buffer) => got.push(m.toString()))
      const code = closedWith(ws)
      await close()
      return [got, await code]
    }
    const said = (why: string): string[] => [JSON.stringify({ type: "terminal.ended", why })]
    const a = await pairDevice(h, { appMark: "app-a" })
    const b = await pairDevice(h, { appMark: "app-b" })
    assert.deepEqual(await ends(() => h.wayIn.devices.remove(a.deviceId, "owner"), a), [said("device_removed"), 4330])
    assert.deepEqual(await ends(() => h.wayIn.stop(), b), [said("server_stopping"), 4110])
  } finally {
    await h.stop()
  }
})
