/**
 * What the door doesn't know it passes and names (SAFETY TS-109, DESIGN §10.22), and it never asks outside for the
 * session's own name.
 */
import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import zlib from "node:zlib"
import { ASK, line, makeLab, plainAsk, OWNER_SIGN_IN, WORD } from "../../box/test/helpers/lab.ts"
import { Agent, INSIDE, OK, POST, rawMaker, refusalOf } from "../../box/test/helpers/maker.ts"
import type { DoorOptions } from "../../box/src/door/door.ts"
import { FIELDS_KNOWN, HEADERS_KNOWN, Unlisted } from "../../box/src/door/unlisted.ts"
import { PROVIDER, SECRETS, SESSION, SESSION2, World } from "./helpers/world.ts"
import type { Kind } from "../../box/src/door/maker.ts"

const body = (o: object = {}) => JSON.stringify({ ...ASK, ...o })
/** What 2.1.354 and 2.1.357 were seen to send. */
const TODAYS = [
  "Accept: application/json", "Accept-Encoding: gzip, deflate, br, zstd", "User-Agent: claude-cli/2.1.357 (external, sdk-cli)", "X-Claude-Code-Session-Id: s", "x-claude-code-agent-id: a", "X-Stainless-Arch: x64", "X-Stainless-Lang: js",
  "X-Stainless-OS: Linux", "X-Stainless-Package-Version: 1", "X-Stainless-Retry-Count: 0", "X-Stainless-Runtime: node", "X-Stainless-Runtime-Version: v24", "X-Stainless-Timeout: 600", "anthropic-beta: claude-code-20250219",
  "anthropic-dangerous-direct-browser-access: true", "anthropic-version: 2023-06-01", "x-app: cli", "x-claude-1p-request-class: foreground", "x-claude-code-request-class: main", "x-client-request-id: 7d1e",
]
const TODAYS_BODY = {
  stream: true, system: [{ type: "text", text: "hello", cache_control: { type: "ephemeral", ttl: "1h" } }], thinking: { type: "enabled", budget_tokens: 1000 }, metadata: { user_id: "u", whatever_they_like: 1 }, output_config: { effort: "high" },
  context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] },
  tools: [{ name: "Bash", description: "d", input_schema: { type: "object", properties: { odd_name_of_a_tools_own: { type: "string" } }, additionalProperties: false } }],
  messages: [
    { role: "user", content: [{ type: "text", text: "do" }] },
    { role: "assistant", content: [{ type: "thinking", thinking: "t", signature: "s" }, { type: "tool_use", id: "i", name: "Bash", input: { some_input_of_its_own: { deeper: 1 } } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "i", is_error: false, content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AA" } }] }] },
  ],
}

async function world(t: TestContext, kind: Kind, way: "box" | "key_outside", o: Partial<DoorOptions> = {}) {
  const l = await makeLab()
  t.after(() => l.close())
  const m = await rawMaker(l)
  const unlisted = new Unlisted()
  const d = await l.door(kind, { way, ...(way === "box" ? { signIn: () => null } : {}), unlisted, ...o })
  d.door.open()
  const send = async (q: Buffer) => {
    const a = await Agent.to(d.path)
    await a.write(q)
    return a
  }
  const goes = async (q: Buffer): Promise<void> => {
    const n = m.got().length
    const a = await send(q)
    assert.ok((await a.until((b) => b.length >= OK.length)).equals(OK))
    const at = q.indexOf(WORD)
    assert.ok(m.got()[n]!.equals(way === "box" ? q : Buffer.concat([q.subarray(0, at), Buffer.from(OWNER_SIGN_IN), q.subarray(at + WORD.length)])), "other bytes")
    a.s.destroy()
  }
  return { l, m, d, unlisted, send, goes, auth: way === "box" ? INSIDE : `Bearer ${WORD}` }
}

test("TS-109: a line and a field nobody listed go on, the same bytes, and both names are counted, never what they hold", { timeout: 60_000 }, async (t) => {
  for (const [kind, way] of [["maker_only", "box"], ["places", "box"], ["internet_only", "key_outside"]] as const) {
    const w = await world(t, kind, way)
    await w.goes(POST(body(TODAYS_BODY), { auth: w.auth, headers: TODAYS }))
    assert.deepEqual(w.unlisted.list(), [], "what today's agent sends is known")
    const odd = body({ marked_field: "MARKED-VALUE", messages: [{ role: "user", content: [{ type: "text", text: "x", inner_field: { marked_deep: "MARKED-VALUE" } }] }] })
    await w.goes(POST(odd, { auth: w.auth, headers: [...TODAYS, "X-New-Line: MARKED-VALUE"] }))
    const zipped = zlib.gzipSync(Buffer.from(odd))
    await w.goes(POST(zipped, { auth: w.auth, headers: ["Content-Encoding: gzip", "x-new-line: MARKED-VALUE"] }))
    assert.deepEqual(w.unlisted.list(), [
      { what: "field", name: "inner_field", times: 2 }, { what: "field", name: "marked_deep", times: 2 }, { what: "field", name: "marked_field", times: 2 }, { what: "header", name: "x-new-line", times: 2 },
    ])
    assert.ok(!JSON.stringify(w.unlisted).includes("MARKED") && !w.unlisted.says()!.includes("MARKED"))
    assert.match(w.unlisted.says()!, /x-new-line/)
  }
})

test("TS-109: the same with a web search in it is refused whole, and names nothing", { timeout: 60_000 }, async (t) => {
  const w = await world(t, "maker_only", "box")
  const n = w.m.connections()
  const a = await w.send(POST(body({ marked_field: 1, tools: [{ type: "web_search_20250305", name: "web_search" }] }), { auth: w.auth, headers: ["X-New-Line: 1"] }))
  const r = refusalOf(await a.end())
  assert.deepEqual([r.status, w.m.connections(), w.unlisted.list()], [400, n, []])
})

test("TS-109: a session can't fill the memory or the owner's screen with names it makes up", { timeout: 60_000 }, async (t) => {
  const w = await world(t, "maker_only", "box")
  for (let i = 0; i < 5; i++) await w.goes(POST(body(Object.fromEntries([...Array(3000).keys()].map((n) => [`made_up_${i}_${n}`, 1]))), { auth: w.auth }))
  assert.ok(w.unlisted.list().length <= 200)
  assert.ok(w.unlisted.more)
  assert.ok(w.unlisted.says()!.length <= 500)
  const v = await world(t, "maker_only", "box")
  await v.goes(POST(body({ "run `rm -rf ~` now\n\u202e": 1, [`long${"x".repeat(5000)}`]: 1, __proto: 1 }), { auth: v.auth }))
  assert.deepEqual(v.unlisted.list().map((x) => x.name).sort(), ["(a name that isn't shown)", "__proto"])
  assert.equal(v.unlisted.list().find((x) => x.name.startsWith("("))!.times, 2)
})

test("the lists hold names in the writing they are looked for in", () => {
  for (const h of HEADERS_KNOWN) assert.match(h, /^[a-z0-9-]+$/)
  for (const f of FIELDS_KNOWN) assert.match(f, /^[a-z0-9_]+$/)
})

test("the computer's name server is never asked for the session's own name, and that isn't a refusal to count", { timeout: 60_000 }, async (t) => {
  for (const kind of ["maker_only", "places", "internet_only", "home_network"] as Kind[]) {
    const w = await world(t, kind, "box", { reach: [{ name: "sealed", how: "open" }] })
    w.l.net.names.set("sealed", ["192.31.196.34"])
    for (const to of ["sealed", "SEALED", "sealed."]) for (const port of [80, 443, 8080]) assert.equal((await line(w.d.path, { t: "connect", to, port })).a?.ok, false, `${kind} ${to}`)
    await line(w.d.path, { t: "name", name: "sealed" })
    assert.deepEqual([w.l.net.looked, w.l.net.dialed, w.d.counter.reached(0).places.filter((p) => p.name.text.toLowerCase().startsWith("sealed"))], [[], [], []], kind)
  }
})

test("TS-109: one list for all of the server's sessions, by name only, for `nebrio doctor`", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  assert.equal(w.sealed.unlisted(), null)
  await w.lab.site("api.anthropic.com", "192.52.193.10")
  for (const [i, sessionId] of [SESSION, SESSION2].entries()) {
    const p = await w.begin({ sessionId, providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key } })
    const headers = { host: "api.anthropic.com", "x-api-key": p.terminal.env.ANTHROPIC_API_KEY!, "content-type": "application/json", "x-of-tomorrow": `value-${i}` }
    assert.equal((await plainAsk(w.sock(sessionId), { t: "maker" }, { method: "POST", path: "/v1/messages", headers, body: JSON.stringify({ ...ASK, brand_new: "value-x" }) })).status, 200)
    await w.end(sessionId)
  }
  const says = w.sealed.unlisted()!
  assert.ok(says.includes("brand_new") && says.includes("x-of-tomorrow"), says)
  assert.ok(!JSON.stringify([says, w.problems]).includes("value-") && !w.stateText().includes("value-"))
})
