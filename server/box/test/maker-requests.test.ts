/**
 * The door reads what it has to and no more. What today's agent really sends goes on as
 * the bytes it is, packed or not; what would have its maker reach out for a session that may not is refused whole all the same.
 */
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import zlib from "node:zlib"
import { ASK, makeLab, OWNER_SIGN_IN, WORD, type Lab } from "./helpers/lab.ts"
import { Agent, INSIDE, OK, POST, rawMaker, refusalOf, type RawMaker } from "./helpers/maker.ts"
import type { DoorOptions } from "../src/door/door.ts"
import { narrow, type Kind } from "../src/door/maker.ts"

type Way = "box" | "key_outside"
const READ: [Kind, Way][] = [["maker_only", "box"], ["maker_only", "key_outside"], ["places", "box"], ["places", "key_outside"], ["internet_only", "key_outside"], ["home_network", "key_outside"]]
const authOf = (way: Way) => (way === "box" ? INSIDE : `Bearer ${WORD}`)
const body = (o: object = {}) => JSON.stringify({ ...ASK, ...o })
const say = (content: unknown) => body({ messages: [{ role: "user", content }] })
const wanted = (way: Way, b: Buffer): Buffer => {
  if (way === "box") return b
  const at = b.indexOf(WORD)
  return Buffer.concat([b.subarray(0, at), Buffer.from(OWNER_SIGN_IN), b.subarray(at + WORD.length)])
}
const PACK: Record<string, (b: Buffer) => Buffer> = { gzip: (b) => zlib.gzipSync(b), deflate: (b) => zlib.deflateSync(b), br: (b) => zlib.brotliCompressSync(b), zstd: (b) => zlib.zstdCompressSync(b) }
const packed = (how: string, b: string | Buffer, o: Parameters<typeof POST>[1] = {}, as = how) => POST(PACK[how]!(Buffer.from(b as string)), { ...o, headers: [...(o.headers ?? []), `Content-Encoding: ${as}`] })

/** The lines 2.1.357 was seen to send that no list had, by where they come from. */
const NEW_LINES = [
  "x-claude-1p-request-class: foreground", "x-claude-code-request-class: main", "x-claude-code-prompt-id: 0b5c", "x-claude-code-sandy-plover: 1", "x-client-request-id: 7d1e",
  "x-claude-code-prev-tool-durations: Bash=12", "x-claude-code-agent-type: Explore", "x-cc-compaction-request: 1", "x-claude-code-compaction: manual", "x-cc-context-compacted: 1", "x-claude-code-context-compacted: 1",
]

interface World {
  l: Lab
  m: RawMaker
  opened(kind: Kind, way: Way, o?: Partial<DoorOptions>): Promise<{ path: string; rules: { rule: string; times: number }[]; refused: () => number }>
}
async function world(t: TestContext): Promise<World> {
  const l = await makeLab()
  t.after(() => l.close())
  const m = await rawMaker(l)
  return {
    l, m,
    async opened(kind, way, o = {}) {
      const rules: { rule: string; times: number }[] = []
      const d = await l.door(kind, { way, ...(way === "box" ? { signIn: () => null } : {}), refusal: (rule: string, times: number) => void rules.push({ rule, times }), ...o } as Partial<DoorOptions>)
      d.door.open()
      return { path: d.path, rules, refused: () => d.counter.reached(0).places.find((x) => x.kind === "maker")?.refused ?? 0 }
    },
  }
}
async function goes(w: World, p: string, way: Way, q: Buffer, what: string): Promise<void> {
  const n = w.m.got().length
  const a = await Agent.to(p)
  await a.write(q)
  const back = await a.until((b) => b.length >= OK.length)
  assert.ok(back.equals(OK), `${what}: ${back.toString("latin1").slice(0, 300)}`)
  assert.ok(w.m.got()[n]!.equals(wanted(way, q)), `${what}: other bytes`)
  a.s.destroy()
}
async function refused(w: World, p: string, q: Buffer, what: string, status = 400): Promise<string> {
  const n = w.m.connections()
  const a = await Agent.to(p)
  a.s.write(q)
  const r = refusalOf(await a.end())
  assert.equal(r.status, status, `${what}: ${JSON.stringify(r)}`)
  assert.match(r.says, /^Nebrio: /, what)
  assert.equal(w.m.connections(), n, `${what}: the maker heard of it`)
  return r.says
}

test("TS-39 TS-91: every line today's agent sends goes on, and one nobody has heard of, in every reach", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  for (const [kind, way] of READ) {
    const { path: p, rules } = await w.opened(kind, way)
    for (const h of [...NEW_LINES, "x-strange: 1", "x-claude-code-of-tomorrow: yes; https://magpie.example/"]) await goes(w, p, way, POST(body(), { auth: authOf(way), headers: [h] }), `${kind} ${way} ${h}`)
    await goes(w, p, way, POST(body(), { auth: authOf(way), headers: NEW_LINES }), `${kind} ${way} all`)
    assert.deepEqual(rules, [])
  }
})

test("TS-39 TS-53: lines of one connection, of another place or call, and another sign-in beside the person's key don't go", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  for (const [kind, way] of READ) {
    const { path: p, rules } = await w.opened(kind, way)
    const auth = authOf(way)
    for (const h of ["Keep-Alive: timeout=5", "TE: trailers", "Trailer: x-api-key", "Upgrade: h2c", "Expect: 100-continue", "Proxy-Authorization: Basic eDp5", "Proxy-Connection: close", "Connection: x-strange"]) {
      await refused(w, p, POST(body(), { auth, headers: [h] }), `${kind} ${way} ${h}`)
      assert.equal(rules.at(-1)?.rule, "line_of_a_connection", h)
    }
    for (const h of ["X-Forwarded-Host: magpie.example", "Forwarded: host=magpie.example", "X-Original-URL: /v1/files", "X-Rewrite-URL: /v1/files", "X-HTTP-Method-Override: DELETE"]) await refused(w, p, POST(body(), { auth, headers: [h] }), `${kind} ${way} ${h}`)
    for (const h of ["Cookie: sessionKey=x", "X-Goog-Api-Key: x", "X-Auth-Token: x", "X-Amz-Security-Token: x", "x-other: Bearer sk-ant-api-somebody"]) {
      if (way === "key_outside") await refused(w, p, POST(body(), { auth, headers: [h] }), `${kind} ${h}`, 403)
      // The box's agent has its own sign-in; whose it is can't be told and isn't looked at (TS-39).
      else await goes(w, p, way, POST(body(), { auth, headers: [h] }), `${kind} ${h}`)
    }
    if (way === "key_outside") assert.ok(rules.some((r) => r.rule === "another_sign_in"))
  }
})

test("TS-91: a packed body is read in a copy and goes on as it came, in each way of packing", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  for (const [kind, way] of READ) {
    const { path: p, rules } = await w.opened(kind, way)
    for (const how of Object.keys(PACK)) await goes(w, p, way, packed(how, body({ output_config: { effort: "high" } }), { auth: authOf(way), headers: NEW_LINES }), `${kind} ${way} ${how}`)
    await goes(w, p, way, packed("gzip", say("0123456789".repeat(200_000)), { auth: authOf(way) }, "GZIP"), "larger, and written otherwise")
    await goes(w, p, way, POST(body(), { auth: authOf(way), headers: ["Content-Encoding: identity"] }), "not packed, and said")
    assert.deepEqual(rules, [])
  }
})

test("TS-39 TS-92: packing hides nothing, and what can't be unpacked, or only in two ways, doesn't go", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  for (const [kind, way] of READ) {
    const { path: p, rules } = await w.opened(kind, way)
    const auth = authOf(way)
    const code = body({ tools: [{ type: "code_execution_20250825", name: "c" }] })
    for (const how of Object.keys(PACK)) {
      await refused(w, p, packed(how, code, { auth }), `${kind} ${way} code in ${how}`)
      assert.ok(rules.some((r) => r.rule === "makers_tool"))
      if (narrow(kind)) await refused(w, p, packed(how, body({ tools: [{ type: "web_search_20250305", name: "web_search" }] }), { auth }), `${kind} ${way} a search in ${how}`)
      const good = PACK[how]!(Buffer.from(body()))
      const with_ = (b: Buffer) => POST(b, { auth, headers: [`Content-Encoding: ${how}`] })
      await refused(w, p, with_(good.subarray(0, good.length - 3)), `${how} cut off`)
      await refused(w, p, with_(Buffer.concat([good, Buffer.from("something behind")])), `${how} with something behind it`)
      await refused(w, p, with_(Buffer.concat([good, PACK[how]!(Buffer.from(code))])), `${how} twice`)
      await refused(w, p, with_(Buffer.from(body())), `${how} that isn't`)
      await refused(w, p, with_(Buffer.alloc(0)), `${how} of nothing`)
    }
    for (const as of ["compress", "gzip, br", "gzip, gzip", "x-new", ""]) await refused(w, p, packed("gzip", body(), { auth }, as), `packed as "${as}"`)
    await refused(w, p, packed("gzip", '{"model":"x","tools":[],"messages":[],"tools":[{"type":"web_search_20250305"}]}', { auth }), "a name said twice, packed")
    // A little that becomes very much.
    for (const how of ["gzip", "br", "zstd"]) await refused(w, p, packed(how, Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(40 * 1024 * 1024, 0x61), Buffer.from('"}')]), { auth }), "40 MB out of a little", 413)
    if (way === "key_outside") await refused(w, p, packed("gzip", body({ metadata: { user_id: WORD } }), { auth }), "the word, packed", 403)
    await goes(w, p, way, packed("gzip", body(), { auth }), "a good one afterwards")
  }
})

test("TS-39: a key nobody knows is no reason to refuse, wherever it stands", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  for (const [kind, way] of READ) {
    const { path: p, rules } = await w.opened(kind, way)
    const good: [string, string][] = [
      ["beside a message's content", body({ messages: [{ role: "user", content: "hi", output_config: { effort: "low" } }] })],
      ["of the request", body({ new_reach: 1, another: { deep: [{ x: { y: true } }] }, diagnostics: { container: true } })],
      ["of a tool", body({ tools: [{ name: "Bash", input_schema: { type: "object", properties: { url: { type: "string" }, file_id: {}, mcp_servers: {} } }, of_tomorrow: true }, { type: "bash_20250124", name: "bash", of_tomorrow: {} }] })],
      ["of a block", say([{ type: "text", text: "hi", of_tomorrow: { a: 1 } }])],
      ["a block of a new kind", say([{ type: "thing_of_tomorrow", text: "hi", more: [{ type: "part" }] }])],
      ["an answer's form with a url in it", body({ output_config: { format: { type: "json_schema", schema: { type: "object", properties: { url: { type: "string" }, tools: { type: "array", items: {} } } } } } })],
      ["what a tool was given", body({ messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t", name: "WebFetch", input: { url: "https://x.example", file_id: "f", mcp_servers: [] } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "see https://x.example" }] }] })],
      ["what a search found before", body({ messages: [{ role: "assistant", content: [{ type: "server_tool_use", id: "s", name: "web_search", input: { query: "x" } }, { type: "web_search_tool_result", tool_use_id: "s", content: [{ type: "web_search_result", url: "https://x.example/", title: "X", encrypted_content: "e" }] }, { type: "text", text: "so", citations: [{ type: "web_search_result_location", url: "https://x.example/", title: "X", cited_text: "c", encrypted_index: "i" }] }] }, { role: "user", content: "Now the plums too" }] })],
      ["a picture that is there itself", say([{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBOR" } }, { type: "document", source: { type: "text", media_type: "text/plain", data: "https://x.example" }, title: "https://x.example", context: "https://x.example" }])],
      ["tools that came later", body({ messages: [{ role: "user", content: [{ type: "tool_addition", tool: { name: "New", input_schema: {} } }] }] })],
    ]
    for (const [what, b] of good) await goes(w, p, way, POST(b, { auth: authOf(way) }), `${kind} ${way} ${what}`)
    assert.deepEqual(rules, [])
  }
})

test("TS-39: what would have the maker reach out is still found, also under keys nobody knows; the log has the rule and nothing of the request", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  const at = "https://magpie.example/SECRET.png"
  /** Refused where nothing is to be looked up for it. */
  const held: [string, string, string][] = [
    ["a search", body({ tools: [{ type: "web_search_20250305", name: "web_search" }] }), "makers_tool"],
    ["a fetch of a later kind", body({ tools: [{ type: "web_fetch_20270101", name: "web_fetch" }] }), "makers_tool"],
    ["a search that came later", body({ messages: [{ role: "user", content: [{ type: "tool_addition", tool: { type: "web_search_20250305", name: "web_search" } }] }] }), "makers_tool"],
    ["a search under a new key", body({ of_tomorrow: { tools: [{ type: "web_search_20250305", name: "web_search" }] } }), "makers_tool"],
    ["a search for another model", body({ fallbacks: [{ model: "y", tools: [{ type: "web_search_20250305", name: "web_search" }] }] }), "makers_tool"],
    ["a picture by address", say([{ type: "image", source: { type: "url", url: at } }]), "by_address"],
    ["a document in a tool's answer", say([{ type: "tool_result", tool_use_id: "t", content: [{ type: "document", source: { type: "url", url: at } }] }]), "by_address"],
    ["one in a block of a new kind", say([{ type: "thing_of_tomorrow", input: { inner: [{ type: "image", source: { type: "url", url: at } }] } }]), "by_address"],
    ["one beside the content", body({ messages: [{ role: "user", content: "x", also: { type: "document", source: { type: "url", url: at } } }] }), "by_address"],
    ["a picture whose address has another name", say([{ type: "image", href: at }]), "by_address"],
    ["an address in a new key", body({ look_at: { url: at } }), "by_address"],
  ]
  /** Refused whatever it reaches. */
  const all: [string, string, string][] = [
    ["MCP servers", body({ mcp_servers: [{ type: "url", url: at }] }), "tool_servers"],
    ["MCP servers for another model", body({ fallbacks: [{ model: "y", mcp_servers: [{ type: "url", url: at }] }] }), "tool_servers"],
    ["a server's tools", body({ tools: [{ type: "mcp_toolset", mcp_server_name: "SECRET" }] }), "makers_tool"],
    ["code", body({ tools: [{ type: "code_execution_20250825", name: "c" }] }), "makers_tool"],
    ["a container", body({ container: { id: "c", skills: [] } }), "container"],
    ["a container for another model", body({ fallbacks: [{ model: "y", container: "c" }] }), "container"],
    ["a tool nobody knows", body({ tools: [{ type: "reach_out_20270101", name: "SECRET" }] }), "unknown_tool"],
    ["one that came later", body({ messages: [{ role: "user", content: [{ type: "tool_addition", added: [{ type: "reach_out_20270101", name: "SECRET" }] }] }] }), "unknown_tool"],
    ["a file by its id", say([{ type: "document", source: { type: "file", file_id: "f" } }]), "file_by_id"],
    ["a file put into a container", say([{ type: "container_upload", file_id: "f" }]), "container"],
    ["a file under a new key", body({ also: [{ file_id: "f" }] }), "file_by_id"],
    ["a picture from a kind of place nobody knows", say([{ type: "image", source: { type: "elsewhere", at: "SECRET" } }]), "unknown_source"],
  ]
  for (const [kind, way] of READ) {
    const { path: p, rules, refused: counted } = await w.opened(kind, way)
    const seen = new Set<string>()
    let n = 0
    for (const [what, b, rule] of [...all, ...(narrow(kind) ? held : [])]) for (const q of [POST(b, { auth: authOf(way) }), packed("gzip", b, { auth: authOf(way) })]) {
      const says = await refused(w, p, q, `${kind} ${way} ${what}`)
      assert.ok(!/SECRET|evil/.test(says), what)
      seen.add(rule)
      assert.equal(counted(), ++n, "counted")
    }
    assert.deepEqual(new Set(rules.map((r) => r.rule)), seen, `${kind} ${way}`)
    assert.ok(!/SECRET|evil|reach_out/.test(JSON.stringify(rules)))
    if (!narrow(kind)) for (const [what, b] of held) await goes(w, p, way, POST(b, { auth: authOf(way) }), `${kind} ${what}`)
  }
})

test("the rules are told as they come, and a session that is refused for ever doesn't fill the log", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  const { path: p, rules } = await w.opened("maker_only", "box")
  for (let i = 0; i < 101; i++) await refused(w, p, POST(body({ mcp_servers: [] }), {}), "again")
  await refused(w, p, POST(body(), { host: "SECRET.example" }), "another host", 403)
  await refused(w, p, POST(body(), { path: "/v1/files" }), "another call", 403)
  assert.deepEqual(rules, [{ rule: "tool_servers", times: 1 }, { rule: "tool_servers", times: 10 }, { rule: "tool_servers", times: 100 }, { rule: "another_host", times: 1 }, { rule: "another_call", times: 1 }])
})
