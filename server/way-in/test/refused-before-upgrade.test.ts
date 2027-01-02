/**
 * What can't be opened is refused before any upgrade (PROTOCOL §1.3, §2.4, §8; TS-24, CS-25, CS-26): a pass for speaking that is no good is `404 gone`
 * whatever is wrong with it, and a terminal that isn't there has its own reason; a path this server knows, asked in a way it doesn't have, is `400 invalid` and never "update the server";
 * and a WebSocket handshake that can't be read is refused in the server's own form. Looked at byte by byte, over real TLS.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { LiveEnd, LiveSocket } from "../src/ports.ts"
import { PASS_LIFE_MS } from "../src/values.ts"
import {
  adminOnce, ask, asDevice, closedWith, openSocket, pairDevice, rawTls, sleep, untilClosed, type Harness, type PairedDevice, SERVER_TEST, withWayIn,
} from "./helpers.ts"

const INVALID = { cause: "invalid", says: "The request couldn't be read.", retry: "no" }
const GOOD_SHAKE = ["sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version: 13"]
/** One masked text frame, "hello": sent along with the handshake, before anybody said yes. */
const EAGER = Buffer.from([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58])

/** An upgrade written by hand, with what is to come right behind it; everything that came back until the server closed. */
async function shake(h: Harness, d: PairedDevice, target: string, lines: string[] = GOOD_SHAKE, behind: Buffer = Buffer.alloc(0)): Promise<string> {
  const s = await rawTls(h.port, { key: d.keys.keyPem, cert: d.certificateText })
  const head = [`GET ${target} HTTP/1.1`, "host: x", "connection: upgrade", "upgrade: websocket", ...lines, "", ""].join("\r\n")
  s.write(Buffer.concat([Buffer.from(head, "latin1"), behind]))
  const got = await untilClosed(s, 4000)
  assert.equal(got.closed, true, `${target}: closed after the answer`)
  return got.data.toString("latin1")
}

/** Checks that an answer is a refusal as every other one: the status, the headers of §1.1, a `Refusal`, and no upgrade before or after it. */
function refusal(answer: string, status: number): Record<string, unknown> {
  const [head, body, ...more] = answer.split("\r\n\r\n")
  assert.equal(more.length, 0)
  const lines = head!.toLowerCase().split("\r\n")
  assert.match(lines[0]!, new RegExp(`^http/1\\.1 ${status} `))
  assert.equal(answer.includes(" 101 "), false)
  for (const l of ["cache-control: no-store", "x-content-type-options: nosniff", "content-type: application/json", "connection: close", `content-length: ${body!.length}`]) assert.ok(lines.includes(l), `${l} in ${head}`)
  assert.equal(lines.some((l) => l.startsWith("access-control-") || l.startsWith("sec-websocket-")), false)
  return JSON.parse(body!) as Record<string, unknown>
}

/** What is behind either channel: counts what was opened and what was heard. */
class Behind {
  opened = 0
  heard = 0
  open = (_s: LiveSocket): LiveEnd => {
    this.opened++
    return { frame: () => void this.heard++, closed: () => undefined }
  }
}

/** Both channels, each with a stand-in for the piece behind it. Of the terminals only that of `ses-choir` is there. */
function channels(h: Harness) {
  const passes = new Map<string, { deviceId: string; until: number }>()
  const speech = new Behind()
  h.wayIn.openSpeech((pass, { deviceId }) => {
    const p = passes.get(pass)
    passes.delete(pass)
    return p && p.deviceId === deviceId && h.time.now() < p.until ? speech.open : null
  })
  const terminal = new Behind()
  h.wayIn.openTerminal((which) => ("session" in which && which.session === "ses-choir" ? { open: terminal.open } : { refused: { cause: "gone", says: "There is no such terminal.", retry: "no" } }))
  let n = 0
  const pass = (d: PairedDevice): string => {
    const made = `t${n++}`.padEnd(43, "x")
    passes.set(made, { deviceId: d.deviceId, until: h.time.now() + PASS_LIFE_MS })
    return made
  }
  return { speech, terminal, pass }
}

test("TS-24, PROTOCOL 2.4: a pass that is spent, too old, unknown, another device's, missing or doubled is 404 gone before any upgrade, byte for byte the same, and what was sent behind it reaches nobody", SERVER_TEST, () => withWayIn({}, async (h) => {
  const a = await pairDevice(h, { appMark: "app-a" })
  const b = await pairDevice(h, { appMark: "app-b" })
  const c = channels(h)
  const at = (pass: string): string => `/v1/take?pass=${pass}`
  const spent = c.pass(a)
  const { ws, refused } = await openSocket(h.port, at(spent), asDevice(a))
  assert.equal(refused, undefined, "a good one opens")
  ws.close()
  await closedWith(ws)
  const old = c.pass(a)
  h.time.jump(PASS_LIFE_MS)
  const answers = new Map<string, string>([["too old", await shake(h, a, at(old), GOOD_SHAKE, EAGER)]])
  const theirs = c.pass(b)
  const twice = c.pass(a)
  for (const [why, target] of [
    ["spent", at(spent)], ["another device's", at(theirs)], ["unknown", at("A".repeat(43))],
    ["missing", "/v1/take"], ["empty", at("")], ["doubled", `${at(twice)}&pass=${twice}`], ["with a line break", at("a%0d%0aset-cookie:%20x")],
  ] as const) answers.set(why, await shake(h, a, target, GOOD_SHAKE, EAGER))
  const all = [...answers.values()]
  const said = refusal(all[0]!, 404)
  assert.deepEqual([said.cause, said.retry], ["gone", "no"])
  for (const [why, answer] of answers) assert.equal(answer, all[0], `${why} says no more than the others`)
  // Its owner comes after the other device's try: used up.
  refusal(await shake(h, b, at(theirs)), 404)
  await sleep(20)
  assert.deepEqual([c.speech.opened, c.speech.heard], [1, 0])
}))

test("CS-25, PROTOCOL 2.2: a WebSocket handshake that can't be read is 400 invalid in the server's own form, on every path that takes one; a pass tried with it is used up, and what can't be opened is refused for that first", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await pairDevice(h)
  const c = channels(h)
  const [key, version] = GOOD_SHAKE as [string, string]
  const broken: [string, string[]][] = [
    ["no key", [version]],
    ["a key that is none", ["sec-websocket-key: x", version]],
    ["no version", [key]],
    ["a version nobody speaks", [key, "sec-websocket-version: 99"]],
    ["a protocol list with a hole", [key, version, "sec-websocket-protocol: a,,b"]],
  ]
  for (const [why, lines] of broken) {
    assert.deepEqual(refusal(await shake(h, d, "/v1/live", lines, EAGER), 400), INVALID, `live, ${why}`)
    const pass = c.pass(d)
    assert.deepEqual(refusal(await shake(h, d, `/v1/take?pass=${pass}`, lines, EAGER), 400), INVALID, `take, ${why}`)
    refusal(await shake(h, d, `/v1/take?pass=${pass}`), 404)
    refusal(await shake(h, d, "/v1/take?pass=nobodys", lines), 404)
    assert.deepEqual(refusal(await shake(h, d, "/v1/terminal?session=ses-choir", lines, EAGER), 400), INVALID, `terminal, ${why}`)
    refusal(await shake(h, d, "/v1/terminal?session=ses-none", lines), 404)
  }
  assert.deepEqual([c.speech, c.terminal].map((x) => [x.opened, x.heard]), [[0, 0], [0, 0]])
  assert.equal(h.wayIn.connections.connected(d.deviceId), 0)
  const { ws, refused } = await openSocket(h.port, "/v1/live", asDevice(d))
  assert.equal(refused, undefined, "a whole one opens as ever")
  ws.close()
  await closedWith(ws)
}))

test("PROTOCOL 1.3: after the credential a known path with the wrong method, or as a WebSocket where there is none, is 400 invalid; only an unknown /v1/ path is server_too_old, any other 404 gone", SERVER_TEST, () => withWayIn({}, async (h) => {
  let called = 0
  const handle = (): void => void called++
  h.wayIn.addRoute({ method: "PUT", path: "/v1/uploads/", credential: "device", takes: { body: "none" }, handle })
  h.wayIn.addRoute({ method: "GET", path: "/v1/files/content", credential: "device", takes: { body: "none" }, handle })
  channels(h)
  const d = await pairDevice(h)
  // Without a code up `/join` shows nothing, but it is a known path all the same.
  for (const live of [false, true]) {
    if (live) assert.equal(h.wayIn.showPairing().ok, true)
    else assert.equal((await adminOnce(h.adminPath, { cmd: "pair_stop" })).ok, true)
    for (const [method, path] of [
      ["POST", "/v1/hello"], ["OPTIONS", "/v1/hello"], ["GET", "/v1/join"], ["GET", "/v1/certificate"], ["DELETE", "/v1/app.apk"], ["POST", "/join"],
      ["POST", "/v1/files/content"], ["GET", "/v1/uploads/u1"], ["GET", "/v1/live"], ["GET", "/v1/take?pass=x"], ["GET", "/v1/terminal?session=x"],
    ] as const) {
      const r = await ask(h.port, { method, path, ...asDevice(d) })
      assert.equal(r.status, 400, `${method} ${path}`)
      assert.deepEqual(r.json(), INVALID, `${method} ${path}`)
      assert.equal((await ask(h.port, { method, path })).json().cause, "certificate_needed", `${method} ${path}: the credential first`)
    }
    for (const path of ["/join", "/v1/app.apk", "/v1/certificate", "/v1/files/content", "/v1/hello", "/v1/join", "/v1/uploads/u1"]) {
      assert.deepEqual(refusal(await shake(h, d, path), 400), INVALID, `a WebSocket on ${path}`)
      assert.equal((await openSocket(h.port, path)).refused?.status, 401)
    }
  }
  for (const [path, status, cause] of [["/v1/nothing", 501, "server_too_old"], ["/v1/hello/", 501, "server_too_old"], ["/v1/uploads", 501, "server_too_old"], ["/nothing", 404, "gone"], ["/", 404, "gone"], ["/v1//hello", 400, "invalid"], ["/v1/%68ello", 400, "invalid"]] as const) {
    const r = await ask(h.port, { path, ...asDevice(d) })
    assert.deepEqual([r.status, r.json().cause], [status, cause], path)
    assert.equal(refusal(await shake(h, d, path), status).cause, cause, `a WebSocket on ${path}`)
  }
  assert.equal(called, 0)
  assert.equal((await ask(h.port, { path: "/v1/hello", ...asDevice(d) })).status, 200, "a visitor's path in its own way answers a device too")
}))
