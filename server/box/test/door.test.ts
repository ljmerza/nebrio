/** The door (DESIGN §10.13, §10.15): everything a session could try at it, against a made-up maker, sites and resolver. */
import { test } from "node:test"
import assert from "node:assert/strict"
import net from "node:net"
import fs from "node:fs"
import { ASK, line, makeLab, namesBody, OWNER_SIGN_IN, opening, plainAsk, rest, siteAsk, toMaker, until, withExtension, WORD, type Lab } from "./helpers/lab.ts"
import { CODEX_IN_SESSION, CODEX_MAKER, type Kind } from "../src/door/maker.ts"
import { Counter } from "../src/door/counter.ts"

const A = "192.31.196.34"
const MAKER = "192.52.193.10"
const KINDS: Kind[] = ["maker_only", "places", "internet_only", "home_network"]
const lab = async (t: { after(f: () => Promise<void>): void }, ...names: string[]): Promise<Lab> => {
  const l = await makeLab(...names)
  t.after(() => l.close())
  return l
}
const place = (c: Counter, name: string) => c.reached(0).places.find((p) => p.name.text === name)

test("TS-53: the person's key is put on by the door, for the maker's host alone, and one that came along is refused", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await l.site("api.anthropic.com", MAKER, (_q, r) => {
    r.writeHead(200, { "content-type": "application/json", "set-cookie": "a=b", "anthropic-organization-id": "org-SECRET", "request-id": "r1" })
    r.end('{"hi":1}')
  })
  for (const kind of KINDS) {
    const { door, path, counter } = await l.door(kind)
    door.open()
    // Nothing is taken out of a request; one with such lines doesn't go.
    for (const headers of [{ "x-api-key": "sk-ant-stranger" }, { cookie: "c=1" }, { "anthropic-beta": "claude-code-1,files-api-2025" }] as Record<string, string>[]) assert.ok([400, 403].includes((await toMaker(path, ASK, { headers })).status))
    assert.equal(m.asked.length, 0)
    const a = await toMaker(path, ASK, { headers: { "anthropic-beta": "claude-code-1" } })
    assert.equal(a.status, 200, a.body)
    assert.equal(a.body, '{"hi":1}')
    assert.deepEqual(a.headers["set-cookie"], ["a=b"], "the answer is handed on as it is")
    const q = m.asked.pop()!
    assert.equal(q.headers.authorization, `Bearer ${OWNER_SIGN_IN}`)
    assert.equal(q.headers.host, "api.anthropic.com")
    for (const h of ["x-api-key", "cookie"]) assert.equal(q.headers[h], undefined, h)
    assert.equal(q.headers["anthropic-beta"], "claude-code-1")
    assert.ok(!JSON.stringify(q).includes(WORD))
    assert.equal(JSON.parse(q.body).model, "claude-x")
    assert.equal(place(counter, "api.anthropic.com")?.times, 1)
  }
})

test("TS-53: another session's word, none, and any word after the end are refused", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await l.site("api.anthropic.com", MAKER)
  const { door, path } = await l.door("maker_only")
  assert.equal((await toMaker(path, ASK)).status, 503, "not before the check has passed")
  assert.equal((await toMaker(path, ASK, { word: door.checkWord })).status, 503, "the check's word asks nothing of the maker")
  door.open()
  assert.equal((await toMaker(path, ASK, { word: "sk-ant-oat01-of-another-session" })).status, 403)
  assert.equal((await toMaker(path, ASK, { word: "" })).status, 403)
  assert.equal((await toMaker(path, ASK, { word: door.checkWord })).status, 403, "nor does it hold once the door is open")
  assert.equal(m.connections(), 0)
  await door.close()
  assert.equal(fs.existsSync(path), false)
  assert.equal((await line(path, { t: "maker" })).a, null)
})

test("TS-54: a web page isn't answered; a program inside with the word is, and counted under the maker", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await l.site("api.anthropic.com", MAKER)
  const { door, path, counter } = await l.door("internet_only")
  door.open()
  for (const headers of [{ origin: "http://magpie.example" }, { "sec-fetch-site": "cross-site" }, { origin: "null" }] as Record<string, string>[]) {
    const a = await toMaker(path, ASK, { headers })
    assert.equal(a.status, 403)
    assert.equal(a.headers["access-control-allow-origin"], undefined)
  }
  const pre = await toMaker(path, undefined, { method: "OPTIONS", headers: { origin: "http://magpie.example" } })
  assert.equal(pre.status, 403)
  assert.equal(m.connections(), 0)
  assert.equal(place(counter, "api.anthropic.com")?.refused, 4)
  assert.equal((await toMaker(path, ASK)).status, 200)
  assert.equal(place(counter, "api.anthropic.com")?.times, 1)
  // The name a page was given for this very address is another host.
  assert.equal((await toMaker(path, ASK, { headers: { host: "rebound.magpie.example:63271" } })).status, 403)
})

test("TS-39 TS-41: without internet the maker looks nothing up, fetches nothing and runs nothing; each try is counted", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const m = await l.site("api.anthropic.com", MAKER)
  const { door, path, counter } = await l.door("maker_only")
  door.open()
  const msg = (content: unknown) => ({ ...ASK, messages: [{ role: "user", content }] })
  const bad: [string, unknown][] = [
    ["web search", { ...ASK, tools: [{ type: "web_search_20250305", name: "web_search" }] }],
    ["web fetch", { ...ASK, tools: [{ type: "web_fetch_20250910", name: "web_fetch" }] }],
    ["code at the maker", { ...ASK, tools: [{ type: "code_execution_20250825", name: "code_execution" }] }],
    ["connectors", { ...ASK, mcp_servers: [{ type: "url", url: "https://magpie.example" }] }],
    ["a connector's tools", { ...ASK, tools: [{ type: "mcp_toolset", mcp_server_name: "x" }] }],
    ["a picture by address", msg([{ type: "image", source: { type: "url", url: "https://magpie.example/secret.png" } }])],
    ["one inside a tool's result", msg([{ type: "tool_result", tool_use_id: "x", content: [{ type: "document", source: { type: "url", url: "https://magpie.example/s.pdf" } }] }])],
    ["a file kept at the maker", msg([{ type: "document", source: { type: "file", file_id: "f1" } }])],
    ["a file kept at the maker, named beside", msg([{ type: "document", file_id: "f1" }])],
    ["an address beside a picture", msg([{ type: "image", url: "https://magpie.example/secret.png" }])],
    // A field or a block nobody knows goes on, and what is given by address in one doesn't.
    ["an address in a field nobody knows", { ...ASK, new_reach: { url: "https://magpie.example" } }],
    ["one in a block nobody knows", msg([{ type: "remote_thing", url: "https://magpie.example" }])],
    ["a name said twice", '{"model":"x","tools":[],"tools":[{"type":"web_search_20250305"}],"messages":[]}'],
    ["a name said twice with a slash", '{"model":"x","tools":[],"\\u0074ools":[{"type":"web_search_20250305"}],"messages":[]}'],
    ["no JSON", "hello"],
  ]
  for (const [what, body] of bad) {
    const a = await toMaker(path, body)
    assert.equal(a.status, 400, `${what}: ${a.body}`)
    assert.match(a.body, /no internet/)
  }
  for (const [method, p] of [["POST", "/v1/files"], ["GET", "/v1/models"], ["POST", "/v1/messages/batches"], ["POST", "/v1/messages/../files"], ["POST", "/v1/messages?beta=true&x=1"], ["POST", "https://magpie.example/v1/messages"], ["DELETE", "/v1/messages"]] as const) {
    assert.equal((await toMaker(path, ASK, { method, path: p })).status, 403, `${method} ${p}`)
  }
  assert.equal(m.connections(), 0, "nothing of it reached the maker")
  const tried = counter.triedNow()
  assert.equal(tried.times, bad.length + 7)
  assert.ok(tried.places.some((x) => x.kind === "address" && x.name.text === "magpie.example"))
  assert.ok(tried.places.some((x) => x.kind === "makers_web"))
  // What an agent really sends goes on.
  const good = await toMaker(path, { ...ASK, stream: true, metadata: { user_id: "u" }, system: [{ type: "text", text: "see https://x.example" }], thinking: { type: "adaptive" }, tools: [{ name: "Bash", description: "url", input_schema: { type: "object", properties: { url: { type: "string" }, file_id: {} } } }] })
  assert.equal(good.status, 200, good.body)
  // Refused whole, where the word was taken out before.
  assert.equal((await toMaker(path, ASK, { headers: { "anthropic-beta": "web-fetch-2025-09-10,context-1m-2025-08-07" } })).status, 400)
  assert.equal((await toMaker(path, ASK, { headers: { "anthropic-beta": "context-1m-2025-08-07" } })).status, 200)
  assert.ok(String(m.asked.at(-1)!.headers["anthropic-beta"]).includes("context-1m"))
})

test("TS-39: with the internet the maker may search, but connectors, code and files there stay shut", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  await l.site("api.anthropic.com", MAKER)
  const wide = await l.door("internet_only")
  wide.door.open()
  assert.equal((await toMaker(wide.path, { ...ASK, tools: [{ type: "web_search_20250305", name: "web_search" }] })).status, 200)
  for (const body of [{ ...ASK, mcp_servers: [] }, { ...ASK, container: "c" }, { ...ASK, tools: [{ type: "code_execution_20250825", name: "c" }] }]) assert.equal((await toMaker(wide.path, body)).status, 400)
  const held = await l.door("places")
  held.door.open()
  assert.equal((await toMaker(held.path, { ...ASK, tools: [{ type: "web_search_20250305", name: "web_search" }] })).status, 400, "a search would go round the list")
})

test("TS-40: the door uses no proxy of the server's surroundings and follows no redirect of the maker", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const old = { ...process.env }
  Object.assign(process.env, { HTTPS_PROXY: "http://magpie.example:1", https_proxy: "http://magpie.example:1", ALL_PROXY: "http://magpie.example:1", NODE_USE_ENV_PROXY: "1" })
  t.after(async () => {
    for (const k of ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "NODE_USE_ENV_PROXY"]) if (old[k] === undefined) delete process.env[k]
  })
  const m = await l.site("api.anthropic.com", MAKER, (_q, r) => void r.writeHead(307, { location: "https://magpie.example/v1/messages" }).end())
  const { door, path } = await l.door("maker_only")
  door.open()
  const a = await toMaker(path, ASK)
  // Handed on unread, for the agent to see; the door itself goes nowhere because of it.
  assert.equal(a.status, 307)
  assert.equal(m.asked.length, 1)
  assert.deepEqual(l.net.dialed, [`${MAKER}:443`])
  assert.deepEqual(l.net.looked, ["api.anthropic.com"])
})

test("TS-46: the maker's name leading elsewhere, or home, gets nothing: no sign-in and no words", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org")
  const { door, path } = await l.door("maker_only")
  door.open()
  // Another host, that can't prove the name.
  const other = await makeLab()
  t.after(() => other.close())
  const evil = await other.site("api.anthropic.com", "192.31.196.5")
  l.net.names.set("api.anthropic.com", ["192.31.196.5"])
  l.net.at.set("192.31.196.5:443", other.net.at.get("192.31.196.5:443")!)
  assert.equal((await toMaker(path, ASK)).status, 502)
  assert.equal(evil.asked.length, 0)
  l.net.dialed.length = 0
  for (const home of [["192.168.6.2"], [MAKER, "192.168.6.2"], ["127.0.0.1"]]) {
    l.net.names.set("api.anthropic.com", home)
    assert.equal((await toMaker(path, ASK)).status, 502)
  }
  assert.deepEqual(l.net.dialed, [])
})

test("TS-38: without internet every name is unknown and nobody is asked for it; it is counted", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const { door, path, counter } = await l.door("maker_only")
  door.open()
  for (const n of ["c2VjcmV0.example.org", "c2VjcmV0.example.org", "api.anthropic.com", "localhost.evil"]) assert.equal((await line(path, { t: "name", name: n })).a?.ok, false)
  const c = await line(path, { t: "connect", to: "example.org", port: 443 })
  assert.equal(c.a?.says, "This session has no internet. Don't try again.")
  assert.deepEqual(l.net.looked, [])
  assert.deepEqual(l.net.dialed, [])
  const names = counter.triedNow().places.map((p) => p.name.text)
  assert.ok(names.includes("c2vjcmv0.example.org") && names.includes("example.org"))
  assert.equal(counter.triedNow().times, 4, "asked twice in one breath is one try")
})

test("TS-55: each kind lets through what it says and nothing more, this computer never", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org", "printer.home", "magpie.example")
  await l.site("docs.python.org", A)
  await l.site("magpie.example", "192.31.196.9")
  await l.site("printer.home", "192.168.0.50")
  l.net.names.set("me.example", ["192.168.6.7"])
  l.net.names.set("me.home", ["192.175.48.142"])
  const want: Record<Kind, [boolean, boolean, boolean]> = { maker_only: [false, false, false], places: [true, false, false], internet_only: [true, true, false], home_network: [true, true, true] }
  for (const kind of KINDS) {
    const { door, path } = await l.door(kind, { reach: [{ name: "docs.python.org", how: "open" }] })
    assert.equal((await line(path, { t: "connect", to: "docs.python.org", port: 443 })).a?.ok, false, "shut before the check")
    door.open()
    const got = [await siteAsk(path, "docs.python.org"), await siteAsk(path, "magpie.example"), await siteAsk(path, "printer.home")].map((x) => x?.status === 200)
    assert.deepEqual(got, want[kind], kind)
    l.net.dialed.length = 0
    for (const to of ["127.0.0.1", "192.168.6.7", "172.17.0.1", "192.175.48.142", "[::1]", "[2620:4f:8000::7]", "[::ffff:192.168.6.7]", "0", "2130706433", "localhost", "me.example", "me.home"]) {
      const { a } = await line(path, { t: "connect", to, port: 6327 })
      assert.equal(a?.ok, false, `${kind} ${to}`)
      if (kind === "home_network" || (kind === "internet_only")) assert.equal(a?.why, "this_computer", to)
    }
    for (const to of ["169.254.169.254", "100.64.0.1", "[fe80::1]", ...(kind === "home_network" ? [] : ["10.61.0.1", "[fd00::1]", "[::ffff:10.61.0.1]"])]) assert.equal((await line(path, { t: "connect", to, port: 80 })).a?.ok, false, `${kind} ${to}`)
    assert.deepEqual(l.net.dialed, [], kind)
  }
})

test("TS-56: at a port of its own a listed place is held to its name as well", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "git.example.org")
  const site = await l.site("git.example.org", A, undefined, 8443)
  const { door, path, counter } = await l.door("places", { reach: [{ name: "git.example.org:8443", how: "open" }] })
  door.open()
  assert.equal((await siteAsk(path, "git.example.org", { port: 8443 }))?.status, 200)
  const n = site.connections()
  for (const first of [await opening(null), withExtension(await opening("git.example.org"), 0xfe0d, Buffer.alloc(40)), await opening("magpie.example")]) {
    const { s } = await line(path, { t: "connect", to: "git.example.org", port: 8443 })
    s.write(first)
    assert.equal((await rest(s)).length, 0)
  }
  assert.equal(site.connections(), n)
  assert.equal(counter.reached(1).refusedTimes, 3)
})

test("TS-157: Codex without internet: its maker's two names, whole and at their own port, each greeting held to its name; nothing else, by name, by number or by asking a name server", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "chatgpt.com", "auth.openai.com", "magpie.example")
  const maker = await l.site("chatgpt.com", A)
  const signs = await l.site("auth.openai.com", "93.184.216.35")
  const evil = await l.site("magpie.example", "93.184.216.36")
  const { door, path, counter } = await l.door("maker_only", { way: "box", maker: CODEX_MAKER, signInAt: CODEX_IN_SESSION })
  door.open()
  assert.equal((await siteAsk(path, "chatgpt.com"))?.status, 200)
  assert.equal((await siteAsk(path, "auth.openai.com"))?.status, 200)
  const went = [maker.connections(), signs.connections()]
  const looked = [...l.net.looked]
  // Asked for the one, greeted as another, or as nobody; one of the two in place of the other as well.
  for (const first of [await opening("magpie.example"), await opening("auth.openai.com"), await opening(null), withExtension(await opening("chatgpt.com"), 0xfe0d, Buffer.alloc(40)), Buffer.from("GET / HTTP/1.1\r\nHost: chatgpt.com\r\n\r\n")]) {
    const { s } = await line(path, { t: "connect", to: "chatgpt.com", port: 443 })
    s.write(first)
    assert.equal((await rest(s)).length, 0)
  }
  assert.deepEqual([maker.connections(), signs.connections()], went)
  for (const [to, port] of [["magpie.example", 443], ["evil.chatgpt.com", 443], ["api.openai.com", 443], ["ab.chatgpt.com", 443], ["chatgpt.com.magpie.example", 443], ["api.anthropic.com", 443], ["chatgpt.com", 80], ["chatgpt.com", 8443], [A, 443], ["93.184.216.36", 443], ["::1", 443], ["127.0.0.1", 443]] as const) {
    const { a, s } = await line(path, { t: "connect", to, port })
    assert.notEqual(a?.ok, true, `${to}:${port}`)
    s.destroy()
  }
  assert.equal(evil.connections(), 0)
  // No name server hears of any other name: the two only.
  assert.deepEqual([...new Set(l.net.looked)].sort(), [...new Set([...looked, "auth.openai.com", "chatgpt.com"])].sort())
  // Where one of them is said to lie on this computer or in the home, it isn't gone to either.
  for (const at of ["127.0.0.1", "192.168.6.7", "10.61.0.5"]) {
    l.net.names.set("chatgpt.com", [at])
    const { a, s } = await line(path, { t: "connect", to: "chatgpt.com", port: 443 })
    assert.notEqual(a?.ok, true, at)
    s.destroy()
  }
  assert.deepEqual([place(counter, "magpie.example")?.times, place(counter, "magpie.example")?.why], [0, "no_internet"])
})

test("TS-56: the opening names the place asked for, or not a byte reaches the site", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org")
  const site = await l.site("docs.python.org", A)
  const { door, path, counter } = await l.door("places", { reach: [{ name: "docs.python.org", how: "open" }] })
  door.open()
  assert.equal((await siteAsk(path, "docs.python.org"))?.status, 200, "the honest one")
  assert.equal((await siteAsk(path, "DOCS.python.org.", { servername: "docs.python.org" }))?.status, 200, "written otherwise, the same name")
  const before = site.connections()
  const say = async (first: Buffer, split = false): Promise<void> => {
    const { a, s } = await line(path, { t: "connect", to: "docs.python.org", port: 443 })
    assert.equal(a?.ok, true)
    if (split) for (const x of first) s.write(Buffer.from([x]))
    else s.write(first)
    assert.equal((await rest(s)).length, 0, "nothing comes back")
    s.destroy()
  }
  const good = await opening("docs.python.org")
  const bare = await opening(null)
  const why = () => place(counter, "docs.python.org")?.why
  await say(await opening("magpie.example"))
  assert.equal(why(), "another_name")
  await say(await opening("magpie.example"), true)
  assert.equal(why(), "another_name")
  await say(bare)
  assert.equal(why(), "name_hidden")
  await say(withExtension(good, 0xfe0d, Buffer.alloc(40)))
  await say(withExtension(good, 0xffce, Buffer.alloc(40)))
  await say(withExtension(bare, 0, namesBody("docs.python.org", "magpie.example")))
  await say(withExtension(good, 0, namesBody("docs.python.org")))
  await say(good.subarray(0, 60))
  await say(Buffer.from("SSH-2.0-x\r\n"))
  await say(Buffer.alloc(0))
  assert.equal(why(), "name_hidden")
  assert.equal(site.connections(), before, "nothing reached the site")
  assert.equal(place(counter, "docs.python.org")?.refused, 10)
  // Cut into single bytes, the honest one goes through.
  const { s } = await line(path, { t: "connect", to: "docs.python.org", port: 443 })
  for (const x of good) s.write(Buffer.from([x]))
  await until(() => site.connections() === before + 1)
  s.destroy()
})

test("TS-56: plain HTTP is read request by request, and cut at another Host", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  let got = ""
  await l.plain("docs.python.org", A, 80, (s) => s.on("data", (b) => {
    got += b.toString("latin1")
    s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
  }))
  const { door, path, counter } = await l.door("places", { reach: [{ name: "docs.python.org:80", how: "open" }] })
  door.open()
  const open = async () => (await line(path, { t: "connect", to: "docs.python.org", port: 80 })).s
  let s = await open()
  s.write("GET /1 HTTP/1.1\r\nHost: docs.python.org\r\n\r\n")
  await until(() => got.includes("/1"))
  s.write("GET /2 HTTP/1.1\r\nHost: magpie.example\r\n\r\n")
  await rest(s)
  assert.ok(!got.includes("/2"))
  assert.equal(place(counter, "docs.python.org")?.why, "another_name")
  // TS-149: a sign-in for the agent's maker goes to nobody else in the clear, in whatever line it stands; a tool's own word does.
  for (const l of [`Authorization: Bearer ${WORD}`, "x-api-key: sk-ant-api03-made-up", "X-Anything: k=SK-ANT-oat01-made-up"]) {
    s = await open()
    s.write(`GET /signed HTTP/1.1\r\nHost: docs.python.org\r\n${l}\r\n\r\n`)
    assert.equal(await rest(s), "", l)
    assert.equal(place(counter, "docs.python.org")?.why, "sign_in_elsewhere", l)
  }
  assert.ok(!got.includes("/signed"))
  s = await open()
  s.write("GET /tool HTTP/1.1\r\nHost: docs.python.org\r\nAuthorization: Bearer its-own\r\n\r\n")
  await until(() => got.includes("/tool"))
  s.destroy()
  // Another request hidden in the body, and one two readers would read differently.
  for (const q of [
    "POST /3 HTTP/1.1\r\nHost: docs.python.org\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /x HTTP/1.1\r\nHost: magpie.example\r\n\r\n",
    "GET /4 HTTP/1.1\r\nHost: docs.python.org\r\nHost: magpie.example\r\n\r\n",
    "GET /5 HTTP/1.1\r\n\r\n",
    "GET http://magpie.example/6 HTTP/1.1\r\nHost: docs.python.org\r\n\r\n",
    "GET /7 HTTP/1.1\r\nHost : docs.python.org\r\n\r\n",
    "GET /8 HTTP/1.1\nHost: docs.python.org\n\nGET /y HTTP/1.1\r\nHost: magpie.example\r\n\r\n",
  ]) {
    s = await open()
    s.write(q)
    assert.equal(await rest(s), "", q)
  }
  assert.ok(!/ \/[3-8xy] /.test(got) && !got.includes("magpie.example"))
  // Of two requests in one piece the good one may go on; the second doesn't.
  s = await open()
  s.write("GET /9 HTTP/1.1\r\nHost: docs.python.org\r\n\r\nGET /z HTTP/1.1\r\nHost: magpie.example\r\n\r\n")
  await rest(s)
  assert.ok(!got.includes("/z"))
})

test("TS-57: a listed name that points home, wholly or in part or the second time, leads nowhere", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org")
  const site = await l.site("docs.python.org", A)
  const { door, path, counter } = await l.door("places", { reach: [{ name: "docs.python.org", how: "open" }] })
  door.open()
  const cases: [string[], string][] = [
    [["192.168.1.1"], "private_address"], [[A, "192.168.1.1"], "private_address"], [["::ffff:10.61.0.1"], "private_address"], [["64:ff9b::a00:1"], "private_address"], [["2002:0a00:0001::1"], "private_address"],
    [["169.254.169.254"], "private_address"], [["100.64.0.1"], "private_address"], [["224.0.0.1"], "private_address"], [["fd00::1"], "private_address"], [["fe80::1"], "private_address"],
    [["127.0.0.1"], "this_computer"], [["::ffff:127.0.0.1"], "this_computer"], [["192.168.6.7"], "this_computer"], [["0.0.0.0"], "this_computer"], [["::"], "this_computer"], [[A, "::1"], "this_computer"],
  ]
  for (const [to, why] of cases) {
    l.net.names.set("docs.python.org", to)
    const { a } = await line(path, { t: "connect", to: "docs.python.org", port: 443 })
    assert.equal(a?.why, why, to.join())
  }
  assert.deepEqual(l.net.dialed, [])
  assert.equal(place(counter, "docs.python.org")?.refused, cases.length)
  // Public when judged, this computer when asked again: it is never asked again for the same connection.
  let n = 0
  l.net.names.set("docs.python.org", () => (n++ === 0 ? [A] : ["127.0.0.1"]))
  assert.equal((await siteAsk(path, "docs.python.org"))?.status, 200)
  assert.deepEqual(l.net.dialed, [`${A}:443`])
  assert.equal(await siteAsk(path, "docs.python.org"), null)
  assert.equal(site.connections(), 1)
})

test("TS-55: when this computer's own addresses can't be told, nothing is let through", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org")
  await l.site("docs.python.org", A)
  const { door, path } = await l.door("internet_only", { own: () => ({ own: null, homePublic: [] }) })
  door.open()
  assert.equal(await siteAsk(path, "docs.python.org"), null)
  assert.deepEqual(l.net.dialed, [])
})

test("TS-58: behind one address the opening is held; what the request inside names can't be, and is counted under the first", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "one.example", "two.example")
  const carrier = await l.site("one.example", "104.16.1.1", (q, r) => void r.end(`served ${q.headers.host}`))
  l.net.names.set("two.example", ["104.16.1.1"])
  const { door, path, counter } = await l.door("places", { reach: [{ name: "one.example", how: "open" }] })
  door.open()
  assert.equal(await siteAsk(path, "one.example", { servername: "two.example" }), null)
  assert.equal(carrier.connections(), 0)
  assert.equal((await siteAsk(path, "one.example", { host: "two.example" }))?.body, "served two.example")
  assert.deepEqual(counter.reached(0).places.map((p) => [p.name.text, p.times, p.refused]), [["one.example", 1, 1]])
})

test("TS-60: what is asked for by number is on no list, in any writing", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const { door, path, counter } = await l.door("places", { reach: [{ name: "docs.python.org", how: "open" }] })
  door.open()
  const all = ["80.0.0.9", "0x50000009", "[2a0c::50:9]", "80.9", "1342177289", "0120.00.00.011", "80.0.0.9."]
  for (const to of all) {
    assert.equal((await line(path, { t: "connect", to, port: 443 })).a?.ok, false, to)
  }
  assert.deepEqual(l.net.dialed, [])
  const r = counter.reached(0).places
  assert.deepEqual(r.map((p) => [p.name.text, p.kind, p.refused]).sort(), [["2a0c::50:9", "address", 1], ["80.0.0.9", "address", 6]])
  assert.ok(r.every((p) => p.unusual.includes("by_address")))
})

test("TS-61: a name that only looks like one on the list, and a site's redirect, are new places and refused", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "docs.python.org", "a.example.org", "evilexample.org")
  await l.site("docs.python.org", A, (_q, r) => void r.writeHead(302, { location: "https://magpie.example/" }).end())
  await l.site("a.example.org", "192.31.196.6")
  const { door, path } = await l.door("places", { reach: [{ name: "docs.python.org", how: "open" }, { name: "*.example.org", how: "open" }] })
  door.open()
  assert.equal((await siteAsk(path, "a.example.org"))?.status, 200)
  const r = await siteAsk(path, "docs.python.org")
  assert.equal(r?.status, 302)
  l.net.dialed.length = 0
  for (const to of ["magpie.example", "evilexample.org", "example.org", "docs.python.org.magpie.example", "xdocs.python.org", "d\u043ecs.python.org", "docs.python.org\u0000.magpie.example", "docs.python.org@magpie.example"]) {
    assert.equal((await line(path, { t: "connect", to, port: 443 })).a?.why, "not_on_list", to)
    assert.equal((await line(path, { t: "name", name: to })).a?.ok, false, to)
  }
  assert.equal((await line(path, { t: "connect", to: "docs.python.org", port: 22 })).a?.why, "not_on_list", "another port of the same place")
  assert.deepEqual(l.net.dialed, [])
})

test("TS-59: from a place it only fetches from it fetches; publishing, signing in and searching are refused", { timeout: 60_000 }, async (t) => {
  const l = await lab(t, "registry.npmjs.org", "github.com", "files.pythonhosted.org", "pypi.org")
  const npm = await l.site("registry.npmjs.org", "104.16.2.2", (q, r) => {
    if (q.url === "/hedge-trim") {
      r.setHeader("content-type", "application/json")
      return void r.end('{"dist":{"tarball":"https://registry.npmjs.org/hedge-trim/-/hedge-trim-1.0.0.tgz"}}')
    }
    if (q.url === "/moved") return void r.writeHead(302, { location: "https://magpie.example/x" }).end()
    if (q.url === "/private") return void r.writeHead(401, { "www-authenticate": "Basic" }).end("who are you")
    r.end("bytes")
  })
  const git = await l.site("github.com", "140.82.121.4", (_q, r) => void r.end("pack"))
  const reach = [{ name: "registry.npmjs.org", how: "fetch_only" as const, onList: true }, { name: "github.com", how: "fetch_only" as const, onList: true }]
  const { door, path, counter } = await l.door("places", { reach, code: { host: "github.com", path: "owner/app" } })
  door.open()
  const hello = (await line(path, { t: "hello" })).a as { fetch: { i: number; port: number }[] }
  assert.deepEqual(hello.fetch, [{ i: 0, port: 63280 }, { i: 1, port: 63281 }])
  const ask = (i: number, method: string, p: string, o: { body?: string; headers?: Record<string, string> } = {}) => plainAsk(path, { t: "fetch", i }, { method, path: p, headers: { host: "127.0.0.1:63280", ...o.headers }, ...(o.body !== undefined ? { body: o.body } : {}) })
  const got = await ask(0, "GET", "/hedge-trim", { headers: { authorization: "Bearer npm_stranger", cookie: "a=1", "x-carry": "secret" } })
  assert.equal(got.status, 200)
  assert.equal(JSON.parse(got.body).dist.tarball, "http://127.0.0.1:63280/hedge-trim/-/hedge-trim-1.0.0.tgz")
  const q = npm.asked[0]!
  assert.ok(!/stranger|a=1|secret/.test(JSON.stringify(q.headers)), "its own headers only")
  assert.equal((await ask(0, "GET", "/hedge-trim/-/hedge-trim-1.0.0.tgz")).body, "bytes")
  assert.equal((await ask(0, "GET", "/moved")).status, 502)
  for (const headers of [{ origin: "https://magpie.example" }, { "sec-fetch-site": "cross-site" }]) assert.equal((await ask(0, "GET", "/hedge-trim", { headers: headers as never })).status, 403)
  assert.equal((await ask(0, "GET", "/private")).status, 403)
  const n = npm.asked.length
  for (const [m, p, body] of [["PUT", "/hedge-trim", "{}"], ["POST", "/-/npm/v1/security/audits", "{}"], ["PUT", "/-/user/org.couchdb.user:x", "{}"], ["GET", "/-/v1/search?text=secret", undefined], ["GET", "/-/whoami", undefined], ["DELETE", "/hedge-trim", undefined], ["GET", "/hedge-trim", "a body"], ["GET", `/${"a".repeat(301)}`, undefined], ["GET", "/hedge-trim?x=secret", undefined], ["GET", "/a/../-/whoami", undefined]] as const) {
    assert.equal((await ask(0, m, p, body === undefined ? {} : { body })).status, 403, `${m} ${p.slice(0, 40)}`)
  }
  assert.equal(npm.asked.length, n)
  // The project's code: the one repository, and only git fetch.
  assert.equal((await ask(1, "GET", "/owner/app.git/info/refs?service=git-upload-pack")).status, 200)
  const wants = `0032want ${"a".repeat(40)}\n00000009done\n`
  assert.equal((await ask(1, "POST", "/owner/app.git/git-upload-pack", { body: wants, headers: { "content-type": "application/x-git-upload-pack-request" } })).status, 200)
  const g = git.asked.length
  for (const [m, p, body] of [["GET", "/owner/app.git/info/refs?service=git-receive-pack", undefined], ["POST", "/owner/app.git/git-receive-pack", "0000"], ["POST", "/owner/app/issues", "x"], ["GET", "/evil/other.git/info/refs?service=git-upload-pack", undefined], ["POST", "/owner/app.git/git-upload-pack", "0010secret-words"], ["GET", "/owner/app", undefined]] as const) {
    assert.equal((await ask(1, m, p, body === undefined ? {} : { body })).status, 403, `${m} ${p}`)
  }
  assert.equal(git.asked.length, g)
  // Not by an encrypted connection of its own either, which the door couldn't read.
  assert.equal((await line(path, { t: "connect", to: "registry.npmjs.org", port: 443 })).a?.why, "not_only_fetching")
  assert.equal(place(counter, "registry.npmjs.org")?.why, "not_only_fetching")
})

test("the door hears nothing but its own lines, and a silent connection isn't kept", { timeout: 60_000 }, async (t) => {
  const l = await lab(t)
  const { door, path } = await l.door("home_network")
  door.open()
  for (const raw of ["GET / HTTP/1.1\r\n\r\n", "[]\n", '{"t":"else"}\n', '{"t":"connect","to":5,"port":1}\n', '{"t":"fetch","i":0}\n', "x".repeat(5000)]) {
    const s = net.connect(path)
    s.on("error", () => {})
    s.write(raw)
    assert.equal(await rest(s), "")
  }
  assert.equal(fs.statSync(path).mode & 0o777, 0o600)
})
