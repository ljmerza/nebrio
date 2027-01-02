/**
 * What the door lets an agent ask its maker (DESIGN §10.13, 3 and 4, §10.22): judged and never written anew, and read for what it has
 * to find and nothing else. One host, the calls for the model's answers, and nothing in a request that the maker would fetch, run or look up for a session that may not reach that. A line or a key it doesn't know is no
 * reason to refuse: every version of the agent brings new ones, and a door that refuses the next version protects nobody.
 */
import { packingOf } from "./packed.ts"
import { readStrict } from "./strict-json.ts"
import { FIELDS_KNOWN } from "./unlisted.ts"
import { isObj, type Json } from "../util.ts"
import { INNER_PORTS } from "../values.ts"

export type Kind = "maker_only" | "places" | "internet_only" | "home_network"
/** Held to a few places or none: the maker mustn't look anything up for it either. */
export const narrow = (k: Kind): boolean => k === "maker_only" || k === "places"
/** With what the agent speaks to its maker: the closed box's own sign-in, a key that stays outside, or it is signing in now. */
export type Way = "box" | "key_outside" | "signing_in"
/** Whether the door reads the requests to the maker (DESIGN §10.22): not with the box and the whole internet, where the agent goes
 *  to its maker as to any other place. `byName`: an agent whose words to its maker nobody here can read; it is held to the maker's names. */
export const isRead = (way: Way, k: Kind, byName = false): boolean => way === "key_outside" || (way === "box" && narrow(k) && !byName)

/**
 * Where the makers' agents sign in and renew by themselves (DESIGN §10.20, rule 1: nothing of ours ever asks these for anything). The door lets
 * the agent of the box volume through to these names, unopened, and nobody else (DESIGN §10.21, §10.22). Which of the two a version of
 * Claude Code asks isn't told anywhere, so both stand here.
 */
export const SIGN_IN_HOSTS: readonly string[] = ["platform.claude.com", "console.anthropic.com"]
/** While the person signs in: the pages' own hosts too, and the maker's service, which is asked whose sign-in it is. */
export const SIGNING_IN_HOSTS: readonly string[] = [...SIGN_IN_HOSTS, "claude.ai", "claude.com", "api.anthropic.com"]
/**
 * Where one agent signs in: the names it renews at, which sessions that share a sign-in go to one at a time, and all it needs while the
 * person signs in.
 */
export interface SignInAt {
  renews: readonly string[]
  signing: readonly string[]
  /** Of one that isn't read and has no internet: the maker's whole names it is held to, at port 443 (LISTS 18, SAFETY TS-157). */
  held?: readonly string[]
}
export const CLAUDE_SIGNS_IN: SignInAt = { renews: SIGN_IN_HOSTS, signing: SIGNING_IN_HOSTS }
/** Where Codex signs in with a subscription; nothing but this is open while the person does. */
export const CODEX_SIGNS_IN: SignInAt = { renews: [], signing: ["auth.openai.com"] }
/** Codex goes to its own as to any other place where it has the internet; without it, to these names and nowhere else. One runs at a time. */
export const CODEX_IN_SESSION: SignInAt = { renews: [], signing: [], held: ["auth.openai.com", "chatgpt.com"] }

/** Who answers, and with whose word: the person's own key, or another provider's, which goes to that host only. */
export interface Maker {
  host: string
  port: number
  /** Before `/v1/…`, for a provider that has its answers further in. */
  prefix: string
}
export const ANTHROPIC: Maker = { host: "api.anthropic.com", port: 443, prefix: "" }
/** Where Codex goes with a subscription. The door never reads what is said there; its name is for the card. */
export const CODEX_MAKER: Maker = { host: "chatgpt.com", port: 443, prefix: "" }
/** The provider's address as the accounts give it; null: the door can't serve it (it isn't encrypted, or isn't a plain address). */
export function makerAt(url: string): Maker | null {
  try {
    const u = new URL(url)
    if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.search !== "" || u.hash !== "") return null
    const port = u.port === "" ? 443 : Number(u.port)
    // Ports the agent couldn't name in plain HTTP, or where the porch itself listens.
    if (port === 80 || port === 53 || (port >= INNER_PORTS.first && port <= INNER_PORTS.last)) return null
    return { host: u.hostname.toLowerCase(), port, prefix: u.pathname.replace(/\/+$/, "") }
  } catch {
    return null
  }
}

/**
 * The maker's address as the agent inside is told it (DESIGN §10.22): in plain HTTP, at a name that leads to the porch there. So
 * what the agent writes, `Host` too, is what the maker expects, and there is nothing for the door to write anew.
 */
export function insideOf(m: Maker): { url: string; host: string; port: number } {
  const host = m.port === 443 ? m.host : `${m.host}:${m.port}`
  return { url: `http://${host}${m.prefix}`, host, port: m.port === 443 ? 80 : m.port }
}

/** The calls there are. */
const CALLS: ReadonlySet<string> = new Set(["/v1/messages", "/v1/messages/count_tokens"])
export function callOf(method: string, target: string, prefix = ""): boolean {
  const m = target.startsWith(prefix) ? /^([^?]*)(\?beta=true)?$/.exec(target.slice(prefix.length)) : null
  return method === "POST" && m !== null && CALLS.has(m[1]!)
}

/** Which rule a request was refused by: all the owner's log hears of it. */
export type Rule =
  | "in_two_ways" | "too_large" | "another_host" | "another_call" | "web_page" | "no_word" | "word_elsewhere" | "no_key" | "line_of_a_connection" | "another_sign_in" | "content_type" | "packing"
  | "makers_web_words" | "unreadable" | "makers_tool" | "unknown_tool" | "tool_servers" | "container" | "file_by_id" | "by_address" | "unknown_source"

/** Lines that belong to one connection and not to the request (RFC 9110, 7.6.1): somebody on the way may drop them or act on them. */
const OF_A_CONNECTION = new Set(["keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "http2-settings", "expect"])
/** Lines by which a request says that it is really for another place, or another call than its first line names. */
const ELSEWHERE = /^(?:forwarded|x-forwarded-(?:host|port|proto|server|prefix|uri|path)|x-host|x-original-(?:url|uri|host)|x-rewrite-url|x-(?:http-)?method(?:-override)?)$/
/** Lines that would bring in a sign-in beside the person's own key; and a value that is one, in whatever line. */
const SIGNS_IN = /^(?:cookie|(?:[a-z0-9]+-)*(?:api-?key|auth-?token|access-token|security-token|session-token|authorization))$/
const IS_SIGN_IN = /\bsk-ant-|^(?:bearer|basic)\s/i
/** Parts of the API that reach out, run or keep things at the maker. */
const BETA_NEVER = /^(mcp-|files-api|code-execution|skills|agent-|container)/
const BETA_WEB = /^web-/

export type Refused = {
  /** Why a request doesn't go to the maker: it asked it to search, read or run (`makers_web`), or pointed at an address. */
  kind: "makers_web" | "address"
  /** The session's own word for it: for its card, never for the log. */
  name: string
  rule: Rule
}
const web = (rule: Rule, name: string): Refused => ({ kind: "makers_web", name, rule })

/** What of a head keeps the request from going on; null: nothing. The line the session's own word stands in is looked at elsewhere. */
export function judgeHead(headers: ReadonlyMap<string, string>, kind: Kind, way: Way): Refused | null {
  for (const [k, v] of headers) {
    if (OF_A_CONNECTION.has(k)) return web("line_of_a_connection", k)
    if (ELSEWHERE.test(k)) return web("another_call", k)
    if (way === "key_outside" && k !== "authorization" && k !== "x-api-key" && (SIGNS_IN.test(k) || IS_SIGN_IN.test(v))) return web("another_sign_in", k)
  }
  // Another word here could make somebody on the way drop a line.
  if (!/^(keep-alive|close)$/i.test(headers.get("connection") ?? "close")) return web("line_of_a_connection", "connection")
  if (!/^application\/json(\s*;\s*charset="?utf-8"?)?$/i.test(headers.get("content-type") ?? "")) return web("content_type", "content-type")
  if (packingOf(headers) === null) return web("packing", "content-encoding")
  for (const x of (headers.get("anthropic-beta") ?? "").split(",").map((y) => y.trim().toLowerCase())) if (BETA_NEVER.test(x) || (narrow(kind) && BETA_WEB.test(x))) return web("makers_web_words", x)
  return null
}

/** Tools the agent runs itself, inside, though the maker knows their shape; and the search among the tools named here. */
const OWN_TOOL = /^(custom|bash_\d+|text_editor_\d+|memory_\d+|computer_\d+|tool_search_tool_(?:regex|bm25)(?:_\d+)?)$/
const WEB_TOOL = /^web_(search|fetch)_\d+$/
/** The kinds the maker carries out itself, known by their names wherever such an object stands. */
const MAKERS_TOOL = /^(?:web_(?:search|fetch)_\d+|(?:[a-z]+_)*code_execution_\d+|mcp_toolset)$/
/** Results of the maker's that stand in a conversation: the addresses in them say where something came from, and nobody opens them. */
const RESULT = /^web_(?:search|fetch)_(?:tool_)?result(?:_location|_error)?$/
/** Things that can be given by address: in these any address counts, whatever its key is called. */
const GIVEN = /^(?:input_)?(?:image|document|video|audio|file|pdf)$/
const SOURCES = new Set(["base64", "text", "content"])
/** Free words: what looks like an address in them is one the person or the agent wrote about. */
const WORDS = new Set(["text", "thinking", "signature", "data", "description", "title", "context", "content", "encrypted_content"])
const IS_ADDRESS = /^\s*[a-z][a-z0-9+.-]*:\/\//i
/** Where a tool is called or its call described: data of the agent's own tools, which the maker only reads. */
const CALLS_TOOL = /^(?:server_|mcp_)?tool_use$/

/** Reads a request's body whole, unpacked; null: it may go on as it is. `odd` gets the names of its fields nobody has listed. */
export function judgeBody(body: Buffer, kind: Kind, odd?: Set<string>): Refused | null {
  const r = readStrict(body)
  if (!r.ok || !isObj(r.value)) return web("unreadable", "unreadable request")
  const q = r.value
  const held = narrow(kind)
  // A model to fall back to may bring its own of everything.
  for (const x of [q, ...(Array.isArray(q.fallbacks) ? q.fallbacks : [q.fallbacks])]) {
    if (!isObj(x)) continue
    if (x.container !== undefined) return web("container", "container")
    if (x.tools !== undefined && (!Array.isArray(x.tools) || !x.tools.every(isObj))) return web("unknown_tool", "tools")
  }
  const { metadata: _free, ...rest } = q
  return walk(rest, held, odd)
}

/** A tool as a request names it. */
function tool(t: Json, held: boolean): Refused | null {
  if (t.type === undefined) return null
  if (typeof t.type !== "string") return web("unknown_tool", "tools")
  if (OWN_TOOL.test(t.type) || t.type === "tool_reference" || (!held && WEB_TOOL.test(t.type))) return null
  return web(MAKERS_TOOL.test(t.type) ? "makers_tool" : "unknown_tool", t.type)
}

/** Names of one request that are taken down: more than are looked at, so that it is seen that there were more. */
const ODD_MAX = 100
/** Every object of a request but the free data in it, whatever the keys on the way are called. */
function walk(root: Json, held: boolean, odd?: Set<string>): Refused | null {
  /** `tools`: an object right here is a tool; `among`: one with a name is. */
  const todo: { v: unknown; as?: "tools" | "among" }[] = [{ v: root }]
  while (todo.length > 0) {
    const { v, as } = todo.pop()!
    if (Array.isArray(v)) {
      for (const x of v) if (typeof x === "object") todo.push({ v: x, ...(as ? { as } : {}) })
      continue
    }
    if (!isObj(v)) continue
    const no = (as === "tools" || (as === "among" && typeof v.name === "string") ? tool(v, held) : null) ?? one(v, held)
    if (no) return no
    const type = typeof v.type === "string" ? v.type : ""
    // Tools that are added or changed on the way stand in a block of their own.
    const adds = /^tool_(?:addition|change)$/.test(type)
    for (const [k, x] of Object.entries(v)) {
      if (odd && odd.size <= ODD_MAX && !FIELDS_KNOWN.has(k)) odd.add(k)
      if (typeof x !== "object" || x === null || k === "input_schema" || k === "input_examples") continue
      if ((k === "input" && CALLS_TOOL.test(type)) || (k === "schema" && type === "json_schema")) continue
      todo.push({ v: x, ...(k === "tools" || k === "tool" ? { as: "tools" as const } : adds || as === "among" ? { as: "among" as const } : {}) })
    }
  }
  return null
}

/** What one object asks for, looked at by itself. */
function one(o: Json, held: boolean): Refused | null {
  const type = typeof o.type === "string" ? o.type : ""
  if (o.mcp_servers !== undefined) return web("tool_servers", "mcp_servers")
  if (type === "container_upload") return web("container", type)
  if (MAKERS_TOOL.test(type) && (held || !WEB_TOOL.test(type))) return web("makers_tool", type)
  if (o.file_id !== undefined || o.file_ids !== undefined) return web("file_by_id", "file_id")
  if (isObj(o.source)) {
    const s = o.source
    if (s.type === "url" || s.url !== undefined) {
      if (held) return { kind: "address", name: hostIn(s.url), rule: "by_address" }
    } else if (s.type === "file" || s.file_id !== undefined) return web("file_by_id", "file")
    else if (typeof s.type !== "string" || !SOURCES.has(s.type)) return web("unknown_source", typeof s.type === "string" ? s.type : "source")
  }
  if (!held || RESULT.test(type)) return null
  for (const k of ["url", "file_url", "server_url", "image_url"]) if (o[k] !== undefined && o[k] !== null) return { kind: "address", name: hostIn(o[k]), rule: "by_address" }
  if (GIVEN.test(type)) for (const [k, x] of Object.entries(o)) if (typeof x === "string" && !WORDS.has(k) && IS_ADDRESS.test(x)) return { kind: "address", name: hostIn(x), rule: "by_address" }
  return null
}
function hostIn(url: unknown): string {
  try {
    return new URL(String(url)).hostname || "an address"
  } catch {
    return "an address"
  }
}

/** How far a session reaches, in one word, whichever way it is written down. */
export const kindOfReach = (r: { network: string; less?: { network: string } | undefined }): Kind => (r.network === "less" ? r.less!.network : r.network) as Kind
