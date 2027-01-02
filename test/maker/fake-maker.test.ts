import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { connect as tcp, type Socket } from "node:net"
import { test, type TestContext } from "node:test"
import { connect as tls } from "node:tls"
import { gunzipSync } from "node:zlib"
import { FakeMaker, agentRequest, events, failure, plain, standing, streamed } from "./fake-maker.ts"

const T = { timeout: 60_000 }

async function start(t: TestContext, o: Parameters<typeof FakeMaker.start>[0] = {}) {
  const maker = await FakeMaker.start(o)
  t.after(() => maker.stop())
  /** A connection that keeps all it was told. */
  const line = async () => {
    const s: Socket = o.tls === false ? tcp(maker.port, "127.0.0.1") : tls({ port: maker.port, host: "127.0.0.1", servername: "api.anthropic.com", ca: maker.certificate.pem })
    const got: Buffer[] = []
    s.on("data", (d: Buffer) => got.push(d))
    s.on("error", () => {})
    t.after(() => s.destroy())
    await new Promise((d) => s.once(o.tls === false ? "connect" : "secureConnect", d))
    const closed = new Promise<void>((d) => s.once("close", () => d()))
    const until = async (n: number) => {
      while (Buffer.concat(got).length < n) await new Promise((d) => s.once("data", d))
      return Buffer.concat(got)
    }
    return { s, got, until, closed }
  }
  return { maker, line }
}

test("bodies are kept to the byte, whether sent whole, byte by byte, oddly spelt, packed or 30 MB long", T, async (t) => {
  const { maker, line } = await start(t)
  const requests = [agentRequest(), agentRequest({ lines: ["X-Nobody-Listed:   odd   spacing\t", "x-UTF: \u00fc"], body: { extra: [1e2, "\\u00e9 é 日本"] } }), agentRequest({ packed: true }), agentRequest({ body: randomBytes(30 << 20) })]
  const c = await line()
  let answered = 0
  for (const [i, r] of requests.entries()) {
    const want = streamed(`Answer ${i}`)
    maker.answer(want)
    if (i === 1) for (const b of r) c.s.write(Buffer.from([b]))
    else c.s.write(r)
    const t_ = await maker.next()
    assert.ok(t_.bytes.equals(r), `request ${i}`)
    const got = await c.until((answered += want.length))
    assert.ok(got.subarray(answered - want.length).equals(want), `answer ${i}`)
  }
  assert.ok(Buffer.concat(maker.connections[0]).equals(Buffer.concat(requests)))
  assert.deepEqual([maker.taken[0].method, maker.taken[0].path, maker.taken[0].headers.host], ["POST", "/v1/messages?beta=true", "api.anthropic.com"])
  assert.deepEqual(maker.names, ["api.anthropic.com"])
})

test("a streamed answer comes cut at every place, and is the same", T, async (t) => {
  const { maker, line } = await start(t, { tls: false })
  const bytes = streamed("Sí.")
  const c = await line()
  let n = 0
  for (let at = 1; at < bytes.length; at += 7) {
    maker.answer({ bytes, pieces: [at, bytes.length] })
    c.s.write(agentRequest())
    assert.ok((await c.until((n += bytes.length))).subarray(-bytes.length).equals(bytes), `cut at ${at}`)
  }
})

test("a break halfway in either direction", T, async (t) => {
  const { maker, line } = await start(t)
  const bytes = streamed("A longer answer.")
  maker.answer({ bytes, cutAt: 200 })
  const a = await line()
  a.s.write(agentRequest())
  await a.closed
  assert.ok(Buffer.concat(a.got).equals(bytes.subarray(0, 200)))
  maker.answer({ bytes, breakIn: 100 })
  const b = await line()
  b.s.write(agentRequest().subarray(0, 150))
  await b.closed
  assert.equal(b.got.length, 0)
  assert.equal(maker.taken.length, 1, "half a request is none")
  assert.equal(Buffer.concat(maker.connections[1]).length, 150)
})

test("who isn't let through leaves no byte; the look whether it is there; an error in the maker's shape", T, async (t) => {
  const { maker, line } = await start(t, { tls: false })
  assert.equal(maker.bytes, 0)
  const c = await line()
  c.s.write("HEAD /api/hello HTTP/1.1\r\nHost: x\r\n\r\n")
  assert.match(String(await c.until(20)), /^HTTP\/1\.1 404 /)
  maker.answer(failure(529, "overloaded_error", "Overloaded", { "retry-after": "3" }))
  const from = Buffer.concat(c.got).length
  c.s.write(agentRequest())
  const got = String((await c.until(from + 60)).subarray(from))
  assert.match(got, /^HTTP\/1\.1 529 [\s\S]*retry-after: 3[\s\S]*"type":"error","error":\{"type":"overloaded_error"/)
  assert.equal(plain(200, "é").bytes.includes("content-length: 2"), true)
})

test("somebody who trusts another certificate doesn't get to say anything", T, async (t) => {
  const { maker } = await start(t, { name: "somebody.example.com" })
  const s = tls({ port: maker.port, host: "127.0.0.1", servername: "api.anthropic.com", ca: maker.certificate.pem })
  const e = await new Promise<NodeJS.ErrnoException>((d) => s.once("error", d))
  assert.equal(e.code, "ERR_TLS_CERT_ALTNAME_INVALID")
  assert.equal(maker.bytes, 0)
})

test("a prepared answer says what it was made of", T, () => {
  const all = events([{ text: "I look at the pear trees." }, { tool: { id: "toolu_pear", name: "Bash", input: { command: "ls" } } }]).map((e) => JSON.parse(e.split("data: ")[1]))
  assert.equal(all.filter((e) => e.delta?.text).map((e) => e.delta.text).join(""), "I look at the pear trees.")
  assert.deepEqual(JSON.parse(all.filter((e) => e.delta?.partial_json).map((e) => e.delta.partial_json).join("")), { command: "ls" })
  assert.equal(all.at(-2).delta.stop_reason, "tool_use")
  const packed = streamed("x", { packed: true })
  const at = packed.indexOf("\r\n\r\n") + 4
  const size = parseInt(packed.subarray(at).toString("latin1"), 16)
  const from = packed.indexOf("\r\n", at) + 2
  const but = (x: string): string => x.replace(/msg_\w+/, "its id")
  assert.equal(but(String(gunzipSync(packed.subarray(from, from + size)))), but(events("x").join("")))
})

test("an answer that takes its time is kept alive with the maker's pings, between two of its events, and every message has an id of its own", T, async (t) => {
  const { maker } = await start(t, { tls: false })
  let open = (): void => {}
  maker.answer(standing([{ text: "At once." }, { text: "Later." }], 4, new Promise<void>((done) => (open = done)), { everyMs: 10 }))
  const ask = (): Promise<Response> => fetch(`http://127.0.0.1:${maker.port}/v1/messages`, { method: "POST", body: "{}" })
  const r = (await ask()).body!.getReader()
  let seen = ""
  while (seen.split("event: ping").length < 4) seen += Buffer.from((await r.read()).value!).toString()
  assert.ok(seen.includes("At once.") && !seen.includes("Later."))
  open()
  for (let p = await r.read(); !p.done; p = await r.read()) seen += Buffer.from(p.value).toString()
  const kinds = seen.trim().split("\n\n").map((e) => /^event: (\S+)\ndata: (\{.*\})$/.exec(e)!).map((m) => (assert.equal(JSON.parse(m[2]!).type, m[1]), m[1]!))
  assert.deepEqual(kinds.filter((k) => k !== "ping"), events([{ text: "At once." }, { text: "Later." }]).map((e) => /^event: (\S+)/.exec(e)![1]))
  const id = (x: string): string => /"id":"(msg_[^"]+)"/.exec(x)![1]!
  assert.notEqual(id(seen), id(await (await ask()).text()))
})
