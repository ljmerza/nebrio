/**
 * The door passes or refuses and writes into nothing (DESIGN §10.22). What the agent's side wrote and
 * what a made-up maker got, and the other way round, compared byte for byte.
 */
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import tls from "node:tls"
import { ASK, line, makeLab, opening, OWNER_SIGN_IN, rest, siteAsk, until, WORD, type Lab } from "./helpers/lab.ts"
import { Agent, HOST, INSIDE, MAKER, OK, POST, rawMaker, REAL_BETA, refusalOf } from "./helpers/maker.ts"
import type { DoorOptions } from "../src/door/door.ts"
import { narrow, SIGN_IN_HOSTS, type Kind } from "../src/door/maker.ts"
import { WORK } from "./helpers/work.ts"

type Way = "box" | "key_outside"
const KINDS: Kind[] = ["maker_only", "places", "internet_only", "home_network"]
/** Every reach and both kinds of sign-in the door reads. With a box and the whole internet it reads nothing (further down). */
const READ: [Kind, Way][] = KINDS.flatMap((k): [Kind, Way][] => (narrow(k) ? [[k, "box"], [k, "key_outside"]] : [[k, "key_outside"]]))
const lab = async (t: TestContext, ...names: string[]): Promise<Lab> => {
  const l = await makeLab(...names)
  t.after(() => l.close())
  return l
}
const opened = async (l: Lab, kind: Kind, way: Way, o: Partial<DoorOptions> = {}) => {
  const d = await l.door(kind, { way, ...(way === "box" ? { signIn: () => null } : {}), ...o })
  d.door.open()
  return d
}
const authOf = (way: Way) => (way === "box" ? INSIDE : `Bearer ${WORD}`)
/** What the maker must have got: the very bytes, but for the word where the key stood. */
const wanted = (way: Way, b: Buffer): Buffer => {
  if (way === "box") return b
  const at = b.indexOf(WORD)
  return Buffer.concat([b.subarray(0, at), Buffer.from(OWNER_SIGN_IN), b.subarray(at + WORD.length)])
}
const same = (a: Buffer, b: Buffer, what: string) => assert.ok(a.equals(b), `${what}: ${a.length} and ${b.length} bytes, first apart at ${[...a.subarray(0, 1e5)].findIndex((x, i) => x !== b[i])}`)
const body = (o: object = {}) => JSON.stringify({ ...ASK, ...o })

/** Strange but allowed: everything here stays as it is. */
const ODD = (way: Way) => Buffer.from([
  "POST /v1/messages HTTP/1.1", `hOsT:   ${HOST}  `, `AUTHORIZATION:${authOf(way)}`, "X-Stainless-Lang:\tjs\t", "content-TYPE: application/json; charset=utf-8", "accept:*/*",
  `anthropic-beta: ${REAL_BETA}`, "User-Agent: claude-cli/2.1.354 (external, cli)", "Connection:keep-alive", "x-claude-code-agent-id:", `Content-Length:${Buffer.byteLength(body())}`, "", body(),
].join("\r\n"), "latin1")
const LETTERS = '{ "messages" : [ {"role":"user","content":"gr\u00fc\u00dfe \ud83c\udf4e \\u00e9\\ud83c\\udf4e \\/ \\n"} ],\r\n\t"model":"claude-x", "max_tokens":1e1,"temperature":1.0E-0, "top_p":0.10000000000000000000001 , "metadata":{"n":-0,"big":12345678901234567890}}'
const ANSWERS: [string, Buffer][] = [
  ["an answer", OK],
  ["an error", Buffer.from('HTTP/1.1 529 \r\nx-should-retry: true\r\ncontent-length: 2\r\n\r\n{}')],
  ["a limit", Buffer.from('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 17\r\nanthropic-ratelimit-unified-reset: 1797239400\r\nX-Odd :kept\r\nContent-Length: 2\r\n\r\n{}')],
  ["a redirect, which is followed by nobody", Buffer.from("HTTP/1.1 307 Temporary Redirect\r\nLocation: https://magpie.example/v1/messages\r\nContent-Length: 0\r\n\r\n")],
  ["bytes that are no answer at all", Buffer.from([0, 255, 13, 10, 13, 10, 7, 128])],
]

test("TS-91: what the agent wrote is what the maker got, and back, for every reach and both kinds, whole and in single bytes", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  let n = 0
  for (const [kind, way] of READ) {
    const { path: p, counter } = await opened(l, kind, way)
    const requests: [string, Buffer][] = [["small", POST(body(), { auth: authOf(way) })], ["odd", ODD(way)], ["letters", POST(LETTERS, { auth: authOf(way) })], ["a count", POST(body(), { auth: authOf(way), path: "/v1/messages/count_tokens" })]]
    for (const [what, q] of requests) for (const how of ["one piece", "single bytes"]) {
      const [said, answer] = ANSWERS[n % ANSWERS.length]!
      m.answer = (s) => void s.write(answer)
      const a = await Agent.to(p)
      if (how === "one piece") await a.write(q)
      else for (const x of q) a.s.write(Buffer.from([x]))
      const back = await a.until((b) => b.length >= answer.length)
      same(back, answer, `${kind} ${way} ${what} ${how}: ${said}`)
      same(m.got()[n]!, wanted(way, q), `${kind} ${way} ${what} ${how}`)
      n++
      a.s.destroy()
    }
    const row = counter.reached(0).places.find((x) => x.kind === "maker")!
    assert.deepEqual([row.name.text, row.times, row.refused], [HOST, requests.length * 2, 0])
    assert.equal(row.sentBytes, requests.reduce((k, [, q]) => k + 2 * wanted(way, q).length, 0), "counted by what went, not by what it said")
  }
  assert.deepEqual([...new Set(l.net.dialed)], [`${MAKER}:443`])
  assert.equal(m.connections(), n)
})

test("TS-91: thirty megabytes, and more than the most there is", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  for (const [kind, way] of [["maker_only", "box"], ["internet_only", "key_outside"]] as [Kind, Way][]) {
    const before = m.got().length
    const { path: p } = await opened(l, kind, way)
    const q = POST(body({ messages: [{ role: "user", content: "0123456789".repeat(3_000_000) }] }), { auth: authOf(way) })
    const a = await Agent.to(p)
    await a.write(q)
    same(await a.until((b) => b.length >= OK.length, 60_000), OK, "the answer")
    same(m.got()[before]!, wanted(way, q), kind)
    const big = await Agent.to(p)
    big.s.write(POST("", { auth: authOf(way), length: String(33 * 1024 * 1024) }))
    const r = refusalOf(await big.end())
    assert.equal(r.status, 413)
    assert.match(r.says, /^Nebrio: /)
    assert.equal(m.got().length, before + 1)
  }
})

test("TS-91: a streamed answer cut at every place comes as it was cut, and the next request goes on over the same connection", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  const { path: p } = await opened(l, "places", "box")
  const stream = Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n1a\r\nevent: ping\ndata: {\"x\":\"\u00e9\"}\n\r\n0\r\n\r\n")
  m.answer = (s) => {
    let i = 0
    const next = () => {
      if (i >= stream.length) return
      s.write(stream.subarray(i, ++i))
      setImmediate(next)
    }
    next()
  }
  const a = await Agent.to(p)
  const first = POST(body(), {})
  const second = POST(LETTERS, {})
  await a.write(first)
  same(await a.until((b) => b.length >= stream.length), stream, "in single bytes")
  await a.write(second)
  same(await a.until((b) => b.length >= 2 * stream.length), Buffer.concat([stream, stream]), "twice")
  assert.equal(m.connections(), 1)
  same(m.got()[0]!, Buffer.concat([first, second]), "both")
})

test("TS-91: a connection that breaks half way, in each direction: what came out is the beginning of what went in", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  for (const [kind, way] of READ) {
    const { path: p } = await opened(l, kind, way)
    const was = m.got().length
    // The agent's side goes in the middle of a request: the maker hears of none of it.
    const q = POST(body(), { auth: authOf(way) })
    const gone = await Agent.to(p)
    await gone.write(q.subarray(0, q.length - 1))
    gone.s.destroy()
    // The maker goes in the middle of its answer.
    m.answer = (s) => void s.write(OK.subarray(0, 70), () => s.destroy())
    const a = await Agent.to(p)
    await a.write(q)
    const back = await a.end()
    assert.ok(back.length <= 70)
    same(back, OK.subarray(0, back.length), "the beginning")
    assert.equal(m.got().length, was + 1)
    // The agent goes in the middle of the answer: the maker's connection goes too, and nobody asks again.
    let left = false
    m.answer = (s) => {
      for (const e of ["end", "close"]) s.on(e, () => (left = true))
      s.write(OK.subarray(0, 40))
    }
    const b = await Agent.to(p)
    await b.write(q)
    await b.until((x) => x.length >= 40)
    b.s.destroy()
    await until(() => left)
    assert.equal(m.got().length, was + 2)
  }
})

/** Refused whole, and nothing of it ever reached the maker, not even a connection. */
async function refusedAll(t: TestContext, ways: [Kind, Way][], bad: (way: Way) => [string, Buffer, number?][], o: { counted?: boolean } = {}) {
  const l = await lab(t)
  const m = await rawMaker(l)
  for (const [kind, way] of ways) {
    const { path: p, counter } = await opened(l, kind, way)
    let n = 0
    for (const [what, q, status] of bad(way)) {
      const a = await Agent.to(p)
      a.s.write(q)
      const answer = await a.end()
      const r = refusalOf(answer)
      assert.match(String(answer), /\r\nX-Should-Retry: false\r\n/, `not asked again: ${what}`)
      assert.equal(r.status, status ?? 400, `${kind} ${way} ${what}: ${JSON.stringify(r)}`)
      assert.match(r.says, /^Nebrio: /, what)
      assert.ok(!r.says.includes(WORD) && !r.says.includes("SECRET"), what)
      n++
      if (o.counted !== false) assert.equal(counter.reached(0).places.find((x) => x.kind === "maker")?.refused, n, `counted: ${what}`)
    }
    assert.equal(m.connections(), 0, `${kind} ${way}`)
    assert.deepEqual(l.net.dialed, [])
    // The same door still answers a good one.
    const good = await Agent.to(p)
    await good.write(POST(body(), { auth: authOf(way) }))
    same(await good.until((b) => b.length >= OK.length), OK, "a good one")
    good.s.destroy()
    m.connections = ((was) => () => was() - 1)(m.connections)
    l.net.dialed.length = 0
  }
}

test("TS-92: what could be read in two ways is refused, not mended", { timeout: 60_000 }, async (t) => {
  await refusedAll(t, READ, (way) => {
    const auth = authOf(way)
    const b = body()
    const raw = (...lines: string[]) => Buffer.from(lines.join("\r\n"), "latin1")
    const top = ["POST /v1/messages HTTP/1.1", `Host: ${HOST}`, `Authorization: ${auth}`]
    return [
      ["two lengths", POST(b, { auth, headers: [`Content-Length: ${b.length}`] })],
      ["two lengths that differ", POST(b, { auth, headers: ["content-length: 5"] })],
      ["two lengths in one line", POST(b, { auth, length: `${b.length}, ${b.length}` })],
      ["a length with a plus", POST(b, { auth, length: `+${b.length}` })],
      ["a length with a zero before it", POST(b, { auth, length: `0${b.length}` })],
      ["chunked with a length", POST(b, { auth, headers: ["Transfer-Encoding: chunked"] })],
      ["chunked alone", raw(...top, "Transfer-Encoding: chunked", "", `${b.length.toString(16)}`, b, "0", "", "")],
      ["no length", POST(b, { auth, length: null })],
      ["a space before the colon", POST(b, { auth, headers: ["Accept : */*"] })],
      ["a folded line", POST(b, { auth, headers: ["Accept: */*,", " text/html"] })],
      ["a folded length", raw(...top, "Content-Length:", ` ${b.length}`, "", b)],
      ["a line feed alone", raw(...top, `Accept: */*\nX-Api-Key: x`, `Content-Length: ${b.length}`, "", b)],
      ["a return alone", raw(...top, `Accept: */*\rX-Api-Key: x`, `Content-Length: ${b.length}`, "", b)],
      ["a zero byte", POST(b, { auth, headers: ["Accept: */*\0"] })],
      ["a name twice", POST(b, { auth, headers: ["Accept: */*", "accept: text/html"] })],
      ["two hosts", POST(b, { auth, headers: [`Host: ${HOST}`] })],
      ["two spaces in the first line", raw("POST  /v1/messages HTTP/1.1", ...top.slice(1), `Content-Length: ${b.length}`, "", b)],
      ["an older HTTP", raw("POST /v1/messages HTTP/1.0", ...top.slice(1), `Content-Length: ${b.length}`, "", b)],
      ["an empty line first", Buffer.concat([Buffer.from("\r\n"), POST(b, { auth })])],
      ["tools said twice", POST('{"model":"x","tools":[],"messages":[],"tools":[{"type":"web_search_20250305","name":"w"}]}', { auth })],
      ["tools said twice, once with an escape", POST('{"model":"x","tools":[],"messages":[],"\\u0074ools":[{"type":"web_search_20250305","name":"w"}]}', { auth })],
      ["broken letters", POST(Buffer.concat([Buffer.from('{"model":"x","messages":[{"role":"user","content":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}]}')]), { auth })],
      ["other letters", Buffer.from(POST(b, { auth }).toString("latin1").replace("application/json", "application/json; charset=utf-16"), "latin1")],
      ["a second request behind the first", Buffer.concat([POST(b, { auth }), POST(b, { auth })])],
      ["one byte behind it", Buffer.concat([POST(b, { auth }), Buffer.from("G")])],
      ["a compressed body", POST(b, { auth, headers: ["Content-Encoding: gzip"] })],
      ["a head without end", Buffer.concat([Buffer.from("POST /v1/messages HTTP/1.1\r\nAccept: "), Buffer.alloc(65 * 1024, 0x61)])],
    ]
  })
})

test("TS-92: a second request sent before the first is answered never goes on, and the maker has the first one only", { timeout: 60_000 }, async (t) => {
  for (const [kind, way] of READ) {
    const l = await lab(t)
    const maker = await rawMaker(l)
    maker.answer = () => {}
    const d = await opened(l, kind, way)
    const one = POST(body(), { auth: authOf(way) })
    const a = await Agent.to(d.path)
    await a.write(one)
    await until(() => (maker.got()[0]?.length ?? 0) >= wanted(way, one).length)
    await a.write(one)
    const r = refusalOf(await a.end())
    assert.equal(r.status, 400, `${kind} ${way}`)
    assert.match(r.says, /^Nebrio:/)
    assert.equal(maker.connections(), 1)
    same(maker.got()[0]!, wanted(way, one), `${kind} ${way}`)
  }
})

test("TS-39 TS-91: held to its maker or its places: one that asks for more is refused whole, nothing is taken out of it", { timeout: 60_000 }, async (t) => {
  await refusedAll(t, READ.filter(([k]) => narrow(k)), (way) => {
    const auth = authOf(way)
    const say = (content: unknown) => body({ messages: [{ role: "user", content }] })
    return [
      ["a web search", POST(body({ tools: [{ type: "web_search_20250305", name: "web_search" }] }), { auth })],
      ["a web fetch among good ones", POST(body({ tools: [{ name: "Bash", input_schema: {} }, { type: "web_fetch_20250910", name: "web_fetch" }] }), { auth })],
      ["code at the maker", POST(body({ tools: [{ type: "code_execution_20250825", name: "c" }] }), { auth })],
      ["connectors", POST(body({ mcp_servers: [] }), { auth })],
      ["a picture by address", POST(say([{ type: "image", source: { type: "url", url: "https://magpie.example/s.png" } }]), { auth })],
      // (a field and a line nobody knows go on; `change12-door`.)
      ["a line that names another place", POST(body(), { auth, headers: ["X-Forwarded-Host: magpie.example"] })],
      ["a connection that would drop a line", POST(body(), { auth, headers: ["Connection: close, authorization"] })],
      ["the maker's web among its new words", POST(body(), { auth, headers: ["anthropic-beta: context-1m-2025-08-07,web-fetch-2025-09-10"] })],
      ["the maker's files among them", POST(body(), { auth, headers: ["anthropic-beta: files-api-2025-04-14"] })],
      ["the upload of files", POST("x", { auth, path: "/v1/files" }), 403],
      ["another call", POST(body(), { auth, path: "/v1/messages?beta=true&x=1" }), 403],
      ["a whole address", POST(body(), { auth, path: `http://${HOST}/v1/messages` }), 403],
      ["another host", POST(body(), { auth, host: "magpie.example" }), 403],
      ["this computer's own address as the host", POST(body(), { auth, host: "127.0.0.1:63271" }), 403],
      ["the host with a port", POST(body(), { auth, host: `${HOST}:80` }), 403],
    ]
  })
})

test("TS-39 TS-53: with a subscription a request says that it is signed in, in the one line for it, and with no key", { timeout: 60_000 }, async (t) => {
  await refusedAll(t, [["maker_only", "box"], ["places", "box"]], () => [
    ["no line", POST(body(), { auth: null }), 403],
    ["an empty one", POST(body(), { auth: "" }), 403],
    ["a key beside it", POST(body(), { headers: ["x-api-key: sk-ant-api-somebody"] }), 403],
    ["a key alone", POST(body(), { auth: null, headers: ["X-API-Key: sk-ant-api-somebody"] }), 403],
  ])
})

test("TS-54: a web page isn't answered, whichever kind of sign-in", { timeout: 60_000 }, async (t) => {
  await refusedAll(t, READ, (way) => {
    const auth = authOf(way)
    return [
      ["Origin", POST(body(), { auth, headers: ["Origin: http://127.0.0.1:3000"] }), 403],
      ["Sec-Fetch-Site", POST(body(), { auth, headers: ["Sec-Fetch-Site: same-origin"] }), 403],
      ["asking first", POST("", { auth, method: "OPTIONS", headers: ["Origin: null"] }), 403],
    ]
  })
})

test("TS-93: the key goes only where the word stood, and to its provider alone", { timeout: 60_000 }, async (t) => {
  await refusedAll(t, READ.filter(([, way]) => way === "key_outside"), () => [
    ["the word in the body too", POST(body({ metadata: { user_id: WORD } }), { auth: `Bearer ${WORD}` }), 403],
    ["the word in another line too", POST(body(), { auth: `Bearer ${WORD}`, headers: [`x-app: ${WORD}`] }), 403],
    ["the word in the address", POST(body(), { auth: `Bearer ${WORD}`, path: `/v1/messages?${WORD}` }), 403],
    ["the word twice in its line", POST(body(), { auth: `Bearer ${WORD}${WORD}` }), 403],
    ["the word in the body alone", POST(body({ metadata: { user_id: WORD } }), { auth: "Bearer other" }), 403],
    ["the word written otherwise", POST(body(), { auth: `bearer ${WORD}` }), 403],
    ["the word in the other line", POST(body(), { auth: null, headers: [`x-api-key: ${WORD}`] }), 403],
    ["a key of its own", POST(body(), { auth: "Bearer sk-ant-api-somebody" }), 403],
    ["a key of its own beside the word", POST(body(), { auth: `Bearer ${WORD}`, headers: ["x-api-key: sk-ant-api-somebody"] }), 403],
    ["no word", POST(body(), { auth: null }), 403],
    ["another host", POST(body(), { auth: `Bearer ${WORD}`, host: "models.example.net" }), 403],
  ])
  // A provider whose key has a line of its own, further in, at a port of its own.
  const l = await lab(t, "models.example.net")
  const m = await rawMaker(l, { name: "models.example.net", address: "93.184.216.40", port: 8443 })
  const { path: p } = await opened(l, "places", "key_outside", { maker: { host: "models.example.net", port: 8443, prefix: "/api" }, signIn: () => ({ name: "ANTHROPIC_API_KEY", value: "k$&$1-SECRET" }) })
  const q = Buffer.from(POST(body(), { auth: null, host: "models.example.net:8443", path: "/api/v1/messages", headers: [`X-Api-Key: ${WORD}`] }))
  const a = await Agent.to(p)
  await a.write(q)
  same(await a.until((b) => b.length >= OK.length), OK, "answered")
  same(m.got()[0]!, Buffer.from(q.toString("latin1").replace(WORD, () => "k$&$1-SECRET"), "latin1"), "that word alone")
  a.s.destroy()
  // Gone meanwhile, or one that can't stand in a line: nothing goes.
  for (const value of [null, "two\r\nX-Evil: 1"]) {
    const none = await opened(l, "places", "key_outside", { signIn: () => (value === null ? null : { name: "ANTHROPIC_AUTH_TOKEN", value }) })
    const b = await Agent.to(none.path)
    b.s.write(POST(body(), { auth: `Bearer ${WORD}` }))
    assert.equal(refusalOf(await b.end()).status, 403)
  }
  assert.equal(m.connections(), 1)
})

test("TS-91: with a subscription and the whole internet the door carries it unopened, counted under the maker, and reads nothing", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  for (const kind of ["internet_only", "home_network"] as Kind[]) {
    const { path: p, counter } = await opened(l, kind, "box")
    let got = Buffer.alloc(0)
    const out = Buffer.from([...Array(9000).keys()].map((i) => (i * 7) & 255))
    const back = Buffer.from([...Array(7000).keys()].map((i) => (i * 13) & 255))
    const m = await l.plain(HOST, MAKER, 443, (s) => {
      s.on("data", (b) => {
        got = Buffer.concat([got, b as Buffer])
        if (got.length === out.length) s.write(back)
      })
    })
    const a = await Agent.to(p, { t: "connect", to: HOST, port: 443 })
    for (let i = 0; i < out.length; i += 101) a.s.write(out.subarray(i, i + 101))
    same(await a.until((b) => b.length >= back.length), back, "back")
    same(got, out, "there")
    assert.equal(m.connections(), 1)
    const row = counter.reached(0).places
    assert.deepEqual(row.map((r) => [r.kind, r.name.text, r.times, r.sentBytes, r.gotBytes, r.unusual]), [["maker", HOST, 1, out.length, back.length, []]])
    a.s.destroy()
    // The way it would be read stays shut: nobody is told another address than the maker's own.
    const b = await Agent.to(p)
    b.s.write(POST(body(), {}))
    assert.equal(refusalOf(await b.end()).status, 403)
    const hello = (await line(p, { t: "hello" })).a as { maker?: unknown }
    assert.equal(hello.maker, undefined)
  }
})

test("TS-90 TS-91: the maker's address for sign-ins is carried unopened for the box's agent alone, held to its name, and only a little", { timeout: 60_000 }, async (t) => {
  const NAME = SIGN_IN_HOSTS[0]!
  const l = await lab(t, NAME, "magpie.example")
  const site = await l.site(NAME, "160.79.104.11", (_q, r) => void r.end("renewed"))
  for (const kind of ["maker_only", "places"] as Kind[]) {
    const none = await opened(l, kind, "key_outside")
    assert.equal((await line(none.path, { t: "connect", to: NAME, port: 443 })).a?.ok, false, "not with a key of the person's own")
    const { path: p, counter } = await opened(l, kind, "box")
    const row = () => counter.reached(0).places.find((r) => r.name.text === NAME)
    assert.equal((await siteAsk(p, NAME))?.body, "renewed")
    assert.deepEqual([row()?.kind, row()?.times], ["maker", 1])
    for (const [to, port] of [[NAME, 80], [HOST, 443], [`x.${NAME}`, 443], ["magpie.example", 443]] as const) assert.equal((await line(p, { t: "connect", to, port })).a?.ok, false, `${to}:${port}`)
    const n = site.connections()
    // Another name in the opening.
    const other = await line(p, { t: "connect", to: NAME, port: 443 })
    other.s.write((await opening("magpie.example")) as Buffer)
    assert.equal(await rest(other.s), "")
    assert.equal(site.connections(), n)
    // More than a sign-in needs: cut.
    const { s } = await line(p, { t: "connect", to: NAME, port: 443 })
    const inner = tls.connect({ socket: s, servername: NAME, rejectUnauthorized: false })
    inner.on("error", () => {})
    s.on("error", () => {})
    await new Promise((r) => inner.once("secureConnect", r))
    inner.write(Buffer.alloc(80 * 1024, 0x61))
    await until(() => s.destroyed || inner.destroyed)
    assert.ok(row()!.sentBytes <= 2 * 64 * 1024, `${row()!.sentBytes}`)
    // The twenty-first within the hour.
    let ok = 0
    for (let i = 0; i < 25; i++) {
      const c = await line(p, { t: "connect", to: NAME, port: 443 })
      if (c.a?.ok === true) ok++
      c.s.destroy()
    }
    assert.equal(ok, 20 - 3)
  }
})

test("TS-90: the makers' addresses for sign-ins stand in the server's code only in the list of names the door carries", () => {
  const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]))
  const found: string[] = []
  // A variable's name isn't an address: `leads-away.ts` holds it off.
  for (const f of files(path.join(WORK, "src"))) for (const text of fs.readFileSync(f, "utf8").split("\n")) {
    if (/platform\.claude\.com|console\.anthropic|claude\.ai|claude\.com|auth\.openai|chatgpt\.com|oauth\/|refresh_token/i.test(text.replaceAll('"CLAUDE_CODE_OAUTH_REFRESH_TOKEN"', ""))) found.push(`${path.relative(WORK, f)}: ${text.trim().slice(0, 40)}`)
  }
  assert.ok(found.length > 0 && found.every((x) => x.startsWith("src/door/maker.ts: ")), found.join("\n"))
})

test("TS-39: a list that names the maker itself doesn't open a way past the door's reading", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  for (const way of ["box", "key_outside"] as Way[]) {
    const { path: p } = await opened(l, "places", way, { reach: [{ name: HOST, how: "open" }, { name: "*.anthropic.com", how: "open" }] })
    assert.equal((await line(p, { t: "connect", to: HOST, port: 443 })).a?.ok, false)
  }
  assert.equal(m.connections(), 0)
})

test("TS-91: the maker's silence is answered in the door's own words, before the check passed as well, and nothing is asked twice", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await rawMaker(l)
  const shut = await l.door("maker_only", { way: "box", signIn: () => null })
  const a = await Agent.to(shut.path)
  a.s.write(POST(body(), { auth: `Bearer ${shut.door.checkWord}` }))
  assert.deepEqual(refusalOf(await a.end()).status, 503)
  const b = await Agent.to(shut.path)
  b.s.write(POST(body(), {}))
  assert.notEqual(refusalOf(await b.end()).status, 200, "the agent's own sign-in opens nothing before the check has passed")
  assert.equal(m.connections(), 0)
  shut.door.open()
  m.answer = (s) => s.destroy()
  const c = await Agent.to(shut.path)
  c.s.write(POST(body(), {}))
  const r = refusalOf(await c.end())
  assert.equal(r.status, 502)
  assert.match(r.says, /^Nebrio: /)
  assert.equal(m.connections(), 1)
  // Whether anybody is there is the one thing the door answers for the maker.
  const d = await Agent.to(shut.path)
  d.s.write(Buffer.from(`HEAD /api/hello HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`))
  assert.match((await d.end()).toString(), /^HTTP\/1\.1 404 /)
  assert.equal(m.connections(), 1)
})
