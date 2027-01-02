/**
 * The door (DESIGN §10.13, §10.15): a Unix socket of one session, mounted only into its porch, and the one way out
 * there is. The porch says on each connection what it is for, in one line; everything is decided here, by what this server
 * knows, and counted:
 *
 *   {"t":"hello"}                          → what the porch listens for (`PorchPlan`)
 *   {"t":"name","name":"docs.python.org"}  → whether this name is answered at all
 *   {"t":"connect","to":"…","port":443}    → a connection, judged; its bytes follow
 *   {"t":"maker"}                          → plain requests to the agent's maker follow; each goes on as the bytes it is, or not
 *   {"t":"fetch","i":0}                    → plain requests to a place it only fetches from follow
 *
 * Until `open()` everything is refused but the check's own questions. It never uses a proxy, follows nothing, and speaks to
 * the very address it judged.
 */
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import tls from "node:tls"
import zlib from "node:zlib"
import dns from "node:dns/promises"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { Addresses, byNumber, type Own } from "./addresses.ts"
import { readOpening } from "./opening.ts"
import { HttpGuard, looksLikeHttp } from "./plain-http.ts"
import { parsePlace, placeFor, plainName, type Reach } from "./places.ts"
import { FETCH_PORT, fetchAsk, hasAddresses, onlyWants, registryOf, turnAddresses, TURNED_MAX, WANTS_MAX, type ProjectCode, type Registry } from "./registries.ts"
import { callOf, insideOf, judgeBody, judgeHead, narrow, CLAUDE_SIGNS_IN, type SignInAt, type Kind, type Maker, type Refused, type Rule, isRead, type Way } from "./maker.ts"
import { browsersOwn } from "./browsers-own.ts"
import { packingOf, unpack } from "./packed.ts"
import { Incoming, type Head } from "./request.ts"
import { type Pass, type SignInTurn } from "./turn.ts"
import type { Unlisted } from "./unlisted.ts"
import type { Counter, Flow, PlaceKind, Why } from "./counter.ts"
import type { KeptAnswers } from "./kept-answers.ts"
import { isObj, type Json } from "../util.ts"
import { SAYS } from "../words.ts"
import { HOUR_MS, REQUEST_BYTES_MAX, SIGN_IN_CONNECTIONS_HOUR, SIGN_IN_OUT_BYTES, SIGN_IN_TURN_MS, TLS_FIRST_MS } from "../values.ts"

/** Where the porch listens for the agent's requests to its maker, and for programs that take a proxy. */
export const MAKER_PORT = 63271
export const PROXY_PORT = 63272

/** The computer's network as the door uses it (tests stand in for it). */
export interface DoorNet {
  /** Every address of a name, by the computer's own resolver; none: it has none. */
  resolve(name: string): Promise<string[]>
  dial(address: string, port: number): net.Socket
  /** Whose word is taken for a site's name. Left out: the ones that come with Node. */
  ca?: string
}
/** A resolver answers in well under a second; a name that isn't found in two tries is taken for none. */
const LOOKUP_MS = 4_000
const LOOKUP_TRIES = 2
export const systemNet: DoorNet = {
  async resolve(name) {
    // Made for each, so that it goes by what the computer uses now.
    const r = new dns.Resolver({ timeout: LOOKUP_MS, tries: LOOKUP_TRIES })
    const got = await Promise.allSettled([r.resolve4(name), r.resolve6(name)])
    return got.flatMap((g) => (g.status === "fulfilled" ? g.value : []))
  },
  dial: (address, port) => net.connect({ host: address, port, allowHalfOpen: true }),
}

export interface DoorOptions {
  /** The socket's path, in a folder of the server's own (0700). */
  path: string
  kind: Kind
  /** With `places`: what it may reach. */
  reach: readonly Reach[]
  code: ProjectCode | null
  /** The word made for this session: good for this door only. */
  word: string
  maker: Maker
  /** `box`: the agent signed in by itself, inside; the door never looks at that. `key_outside` (and left out): a key of the
   *  person's own, put on here. `signing_in`: the container the person signs in to the box in, which reaches the maker's
   *  addresses for that and nothing else. */
  way?: Way
  /** The person's own key for this maker or provider, as it is now. Never a subscription's sign-in. */
  signIn: () => { name: string; value: string } | null
  own: () => Own
  net?: DoorNet
  counter: Counter
  /** How long a connection has to say its name. */
  openingMs?: number
  /** Registries that have a plain address besides those it reaches, as its lock file names packages from there; and
   *  what is answered from the packages kept, before the registry is asked, also without internet. */
  packages?: { hosts: readonly string[]; kept: KeptAnswers | null }
  /** A request to the maker was refused by this rule, for the `times`th time: told at the first, the tenth, the hundredth…
   *  Nothing of the request is in it. */
  refusal?: (rule: Rule, times: number) => void
  /** Whose turn it is to go to the maker's sign-in, one for all doors of the server. Left out: nobody waits. */
  turn?: SignInTurn
  /** Where this agent signs in. Left out: Claude Code's. */
  signInAt?: SignInAt
  /** How long a connection to the maker's sign-in may last (tests make it shorter). */
  signInMostMs?: number
  /** Gets the names of lines and fields that went on and that nobody has listed. */
  unlisted?: Unlisted
  /** The session has a browser: what that asks for by itself is refused and isn't counted. */
  browser?: boolean
}

export interface Door {
  /** What the check may use while the door is shut; the session's own word isn't taken then. */
  readonly checkWord: string
  /** The check was passed: from now on it serves the session. */
  open(): void
  close(): Promise<void>
}

/** What the porch is told to listen for. */
export interface PorchPlan {
  ok: true
  door: 1
  /** Whether its network turns every connection into a request here, and names get addresses for it. */
  all: boolean
  /** Ports of the places on the list: any of the porch's own addresses at these stands for a name. */
  ports: number[]
  /** The name (and port) that stands inside for the maker, whose requests are read. Left out: they aren't. */
  maker?: { host: string; port: number }
  /** Plain addresses for places it only fetches from. */
  fetch: { i: number; port: number }[]
}

/** The porch's line: a name has 253 letters at most, and little stands beside it. */
const LINE_MAX = 2048
/** How long the porch may take to say it; it says it at once. */
const LINE_MS = 10_000
/** An agent with some helpers holds a few dozen; far above, and far below what would exhaust the server's files. */
const CONNECTIONS_MAX = 1024
/** Requests being read whole, all together: four of the largest, so that no session can fill the server's memory. */
const HELD_MAX = 4 * REQUEST_BYTES_MAX
/** A place's address answers in well under a second or is taken for silent; four of them are half a minute. */
const DIAL_MS = 8_000
const DIAL_ADDRESSES = 4
/** A place at another port may speak first: a mail server does so within a second. */
const PLACE_SPEAKS_MS = 1_500
/** A request's head, then all of it: 32 MB over a slow line of the computer's own. */
const REQUEST_HEAD_MS = 60_000
const REQUEST_WHOLE_MS = 300_000
/** For the last words of an answer to be taken. */
const LAST_WORDS_MS = 30_000
/** One name asked again within this is one try (both families, each search ending). */
const AGAIN_MS = 2000
/** So many names are remembered for that; past it the only harm is that one try counts twice. */
const ASKED_KEPT = 5_000
/** A longer name is none; only its beginning is kept. */
const ASKED_CHARS = 300
/** The head of a package tool's question: a few lines. */
const FETCH_HEAD_BYTES = 32 * 1024
/** What the containers are called inside, where the porch answers for it: nobody outside is ever asked for that name. */
const OWN_NAME = "sealed"

/** The places it only fetches from, in the order of the porch's ports. `more`: those of its lock files. */
export function fetched(reach: readonly Reach[], more: readonly string[] = []): Registry[] {
  const listed = reach.flatMap((r) => {
    const p = r.how === "fetch_only" ? parsePlace(r.name) : null
    const reg = p && !p.many && p.port === 443 ? registryOf(p.host) : null
    return reg ? [reg] : []
  })
  return [...listed, ...more.flatMap((h) => registryOf(h) ?? []).filter((r) => !listed.includes(r))]
}
export const fetchPorts = (reach: readonly Reach[], more: readonly string[] = []): Map<string, number> => new Map(fetched(reach, more).map((r, i) => [r.host, FETCH_PORT + i]))

type Judged = { ok: true; addresses: string[]; kind: PlaceKind; name: string; listed: boolean; open: boolean; most?: number; pass?: Pass; lasts?: number } | { ok: false; kind: PlaceKind; name: string; why: Why | null; waits?: true }

export function openDoor(o: DoorOptions): Promise<Door> {
  const nw = o.net ?? systemNet
  const count = o.counter
  const checkWord = `check-${randomBytes(24).toString("hex")}`
  const registries = fetched(o.reach, o.packages?.hosts)
  const ports = fetchPorts(o.reach, o.packages?.hosts)
  /** Whether requests may go on to the place itself. */
  const listed = new Set(fetched(o.reach))
  const goesTo = (reg: Registry): boolean => o.kind !== "maker_only" && (!narrow(o.kind) || listed.has(reg))
  const way = o.way ?? "key_outside"
  const { renews, signing, held: makersNames } = o.signInAt ?? CLAUDE_SIGNS_IN
  const reads = isRead(way, o.kind, makersNames !== undefined)
  /** Of one that isn't read and has no internet: the only names there are for it. */
  const byName = new Set(way === "box" && o.kind === "maker_only" ? makersNames : [])
  const inside = insideOf(o.maker)
  /** The maker's own names for signing in, which only the box's agent is let through to. */
  const signsInAt = new Set(way === "key_outside" ? [] : way === "box" ? renews : signing)
  let signIns: number[] = []
  /** This session, for the turn. */
  const me = {}
  /** The turn for one of the names all isolated sessions renew at; null: another session has it. */
  const passFor = (name: string): Pass | undefined | null => (closed ? null : way !== "key_outside" && o.turn !== undefined && renews.includes(name) ? o.turn.take(me) : undefined)
  const sockets = new Set<net.Socket>()
  const asked = new Map<string, number>()
  let opened = false
  let closed = false
  let held = 0

  const track = (s: net.Socket): net.Socket => {
    sockets.add(s)
    s.on("close", () => sockets.delete(s))
    s.on("error", () => s.destroy())
    if (closed) s.destroy()
    return s
  }

  // ---- Judging --------------------------------------------------------------------------------------------------------

  /** Where a name points now, judged whole: one bad answer refuses it. */
  async function pointsAt(name: string, homeToo: boolean): Promise<{ addresses: string[] } | { why: Why }> {
    const all = await nw.resolve(name).catch(() => [])
    const judge = new Addresses(o.own())
    const points = all.map((a) => judge.points(a))
    if (points.includes("this_computer")) return { why: "this_computer" }
    if (points.some((p) => p !== "public" && !(homeToo && p === "home"))) return { why: "private_address" }
    return { addresses: all.sort((a, b) => Number(net.isIPv6(a)) - Number(net.isIPv6(b))) }
  }

  /** Asked by the browser for itself, unless the person named the very place. */
  const itsBrowsers = (name: string | null): boolean => o.browser === true && name !== null && browsersOwn(name) && !(narrow(o.kind) && o.reach.some((r) => parsePlace(r.name)?.host === name))

  async function judge(to: string, port: number): Promise<Judged> {
    const num = byNumber(to)
    const name = num ?? plainName(to)
    const kind: PlaceKind = num ? "address" : "place"
    const no = (why: Why | null): Judged => ({ ok: false, kind, name: name ?? to, why })
    if (itsBrowsers(name) || name === OWN_NAME) return no(null)
    const tight = narrow(o.kind)
    // The maker's own names for signing in: as little as that needs, whatever else the session may reach (DESIGN §10.22). Held to its
    // places, it gets to them for this alone; with the internet, only the names all renew at are meant, and only where that is done.
    if (name !== null && port === 443 && signsInAt.has(name) && (tight || renews.includes(name))) {
      const now = performance.now()
      signIns = signIns.filter((at) => now - at < HOUR_MS)
      if (signIns.length >= SIGN_IN_CONNECTIONS_HOUR) return { ok: false, kind: "maker", name, why: "makers_web" }
      const pass = passFor(name)
      if (pass === null) return { ok: false, kind: "maker", name, why: null, waits: true }
      signIns.push(now)
      const at = await pointsAt(name, false)
      if ("why" in at) {
        pass?.over(false)
        return { ok: false, kind: "maker", name, why: at.why }
      }
      return { ok: true, addresses: at.addresses, kind: "maker", name, listed: true, open: !tight, most: SIGN_IN_OUT_BYTES, ...(renews.includes(name) ? { lasts: o.signInMostMs ?? SIGN_IN_TURN_MS } : {}), ...(pass ? { pass } : {}) }
    }
    if (name !== null && port === 443 && byName.has(name)) {
      const at = await pointsAt(name, false)
      return "why" in at ? { ok: false, kind: "maker", name, why: at.why } : { ok: true, addresses: at.addresses, kind: "maker", name, listed: true, open: false }
    }
    if (o.kind === "maker_only") return no("no_internet")
    if (name === null || !Number.isInteger(port) || port < 1 || port > 65535) return no("not_on_list")
    const home = o.kind === "home_network"
    if (num) {
      const p = new Addresses(o.own()).points(num)
      if (p === "this_computer") return no("this_computer")
      if (p !== "public" && !(home && p === "home")) return no("private_address")
      return narrow(o.kind) ? no("not_on_list") : { ok: true, addresses: [num], kind, name, listed: false, open: true }
    }
    if (name === "localhost" || name.endsWith(".localhost")) return no("this_computer")
    // Whatever a list says: past the door's reading there is no way to the maker for one that is held to its places.
    if (narrow(o.kind) && name === o.maker.host) return { ok: false, kind: "maker", name, why: "makers_web" }
    const r = narrow(o.kind) ? placeFor(o.reach, name, port) : null
    if (narrow(o.kind) && !r) return no("not_on_list")
    if (r && r.how !== "open") return no("not_only_fetching")
    const pass = passFor(name)
    if (pass === null) return { ok: false, kind: "maker", name, why: null, waits: true }
    const at = await pointsAt(name, home)
    if ("why" in at) {
      pass?.over(false)
      return no(at.why)
    }
    const makers = way === "box" && (name === o.maker.host || signsInAt.has(name))
    return { ok: true, addresses: at.addresses, kind: makers ? "maker" : kind, name, listed: r?.onList === true, open: !narrow(o.kind), ...(pass ? { pass } : {}) }
  }

  function refused(kind: PlaceKind, name: string, why: Why): void {
    if (!opened) return
    count.refused(kind, name, why)
    if (o.kind === "maker_only") count.tried("address", name)
  }

  /** Connects to one of the addresses judged, in turn. */
  async function reachOne(addresses: string[], port: number): Promise<net.Socket | null> {
    for (const a of addresses.slice(0, DIAL_ADDRESSES)) {
      const s = track(nw.dial(a, port))
      const good = await new Promise<boolean>((done) => {
        const late = setTimeout(done, DIAL_MS, false)
        late.unref()
        s.once("connect", () => done(true))
        s.once("close", () => done(false))
        s.once("close", () => clearTimeout(late))
        s.once("connect", () => clearTimeout(late))
      })
      if (good && !closed) return s
      s.destroy()
    }
    return null
  }

  // ---- A connection ---------------------------------------------------------------------------------------------------

  async function connect(s: net.Socket, to: string, port: number): Promise<void> {
    const j = await judge(to, port)
    if (!j.ok) {
      if (j.waits) return say(s, { ok: false, why: "not_now", says: SAYS.door.notNow })
      if (j.why) refused(j.kind, j.name, j.why)
      return say(s, { ok: false, why: j.why ?? "no_such_name", says: SAYS.door.refused(o.kind, j.why) })
    }
    if (!opened || s.destroyed) {
      j.pass?.over(false)
      return say(s, { ok: false, why: "not_open", says: SAYS.door.notOpen })
    }
    // Given back however it ends; one that is through says so first (`carry`).
    s.once("close", () => j.pass?.over(false))
    if (j.pass) j.pass.cut = () => void s.destroy()
    if (j.lasts !== undefined) {
      const over = setTimeout(() => s.destroy(), j.lasts)
      over.unref()
      s.once("close", () => clearTimeout(over))
    }
    if (j.open) {
      const flow = count.through(j.kind, j.name, j.listed)
      const up = await reachOne(j.addresses, port)
      if (!up || s.destroyed) {
        up?.destroy()
        j.pass?.over(false)
        return say(s, { ok: false, why: "no_answer", says: SAYS.door.noAnswer })
      }
      s.write('{"ok":true}\n')
      let left = j.most ?? Infinity
      const little = (b: Buffer): { on: Buffer } | { cut: Why } => {
        left -= b.length
        if (left >= 0) return { on: b }
        refused(j.kind, j.name, "makers_web")
        return { cut: "makers_web" }
      }
      return carry(s, up, flow, j.most === undefined ? null : little, j.pass)
    }
    // Held to its places: nothing is sent, not even a connection made, before its opening has named the place.
    s.write('{"ok":true}\n')
    heldTo(s, j, port)
  }

  function heldTo(s: net.Socket, j: Extract<Judged, { ok: true }>, port: number): void {
    const look = new Look(j.name, port)
    const early: Buffer[] = []
    let going = false
    let over = false
    const cut = (why: Why) => {
      if (going || over) return
      over = true
      refused(j.kind, j.name, why)
      s.destroy()
    }
    const go = async () => {
      if (going || over) return
      going = true
      clearTimeout(late)
      s.off("data", feed)
      s.off("end", ended)
      s.pause()
      const flow = count.through(j.kind, j.name, j.listed)
      const up = await reachOne(j.addresses, port)
      if (!up || s.destroyed) {
        up?.destroy()
        s.destroy()
        return
      }
      const first = Buffer.concat(early)
      if (first.length > 0) {
        up.write(first)
        flow.sent(first.length)
      }
      let left = (j.most ?? Infinity) - first.length
      carry(s, up, flow, (b) => {
        left -= b.length
        const r = left < 0 ? { cut: "makers_web" as const } : look.feed(b)
        if ("cut" in r) refused(j.kind, j.name, r.cut)
        return r
      }, j.pass)
    }
    const feed = (b: Buffer) => {
      const r = look.feed(b)
      if ("cut" in r) return cut(r.cut)
      if (r.on.length === 0) return
      early.push(r.on)
      void go()
    }
    const ended = () => cut("name_hidden")
    // At the usual ports the program speaks first. At others the place may (mail, ssh): its words may come, but nothing goes
    // there before what the program says has been looked at as well.
    const mustSpeak = port === 443 || port === 80
    let late = setTimeout(() => {
      if (mustSpeak || look.begun) return cut("name_hidden")
      void go()
    }, mustSpeak ? (o.openingMs ?? TLS_FIRST_MS) : Math.min(PLACE_SPEAKS_MS, o.openingMs ?? TLS_FIRST_MS))
    late.unref()
    s.once("data", () => {
      clearTimeout(late)
      late = setTimeout(() => cut("name_hidden"), o.openingMs ?? TLS_FIRST_MS)
      late.unref()
    })
    s.on("data", feed)
    s.on("end", ended)
    s.on("close", () => clearTimeout(late))
    s.resume()
  }

  /** Both ways until either is over. `look`: what the session sends is looked at before it goes on. */
  function carry(s: net.Socket, up: net.Socket, flow: Flow, look: ((b: Buffer) => { on: Buffer } | { cut: Why }) | null, pass?: Pass): void {
    const end = () => {
      pass?.over(true)
      s.destroy()
      up.destroy()
    }
    s.on("data", (b: Buffer) => {
      let on = b
      if (look) {
        const r = look(b)
        if ("cut" in r) return end()
        on = r.on
      }
      if (on.length === 0) return
      if (pass?.said(true) === false) return end()
      flow.sent(on.length)
      if (!up.write(on)) {
        s.pause()
        up.once("drain", () => s.resume())
      }
    })
    up.on("data", (b: Buffer) => {
      if (pass?.said(false) === false) return end()
      flow.got(b.length)
      if (!s.write(b)) {
        up.pause()
        s.once("drain", () => up.resume())
      }
    })
    s.on("end", () => up.end())
    up.on("end", () => s.end())
    s.on("close", end)
    up.on("close", end)
    if (s.destroyed || up.destroyed) return end()
    s.resume()
  }

  // ---- The maker ------------------------------------------------------------------------------------------------------

  const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const byRule = new Map<Rule, number>()
  function ruled(rule: Rule): void {
    if (!opened) return
    const n = (byRule.get(rule) ?? 0) + 1
    byRule.set(rule, n)
    if (/^10*$/.test(String(n))) o.refusal?.(rule, n)
  }
  function makerRefused(r: Refused): void {
    if (!opened) return
    // Only what points somewhere is a place of its own; the rest was asked of the maker.
    count.refused("maker", o.maker.host, "makers_web")
    if (o.kind === "maker_only") count.tried(r.kind, r.name)
  }

  const STATUS: Record<number, [words: string, type: string]> = {
    400: ["Bad Request", "invalid_request_error"], 403: ["Forbidden", "permission_error"], 404: ["Not Found", "not_found_error"], 413: ["Content Too Large", "request_too_large"],
    502: ["Bad Gateway", "api_error"], 503: ["Service Unavailable", "api_error"],
  }
  /** An answer of the door's own. Its words begin with the program's name, so that nobody takes them for the maker's. */
  const own = (status: number, says: string): Buffer => {
    const [words, type] = STATUS[status]!
    const body = JSON.stringify({ type: "error", error: { type, message: `Nebrio: ${says}` } })
    // Asked again at once it would only be refused again.
    const again = status < 500 ? "X-Should-Retry: false\r\n" : ""
    return Buffer.from(`HTTP/1.1 ${status} ${words}\r\nContent-Type: application/json\r\n${again}Content-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
  }

  /** What a head says of who asks. The box's sign-in: only that its line is there. A key: where the session's word stands. */
  function whoAsks(h: Head): "session" | "check" | null {
    const auth = h.headers.get("authorization")
    const key = h.headers.get("x-api-key")
    if (!opened && key === undefined && auth !== undefined && same(auth, `Bearer ${checkWord}`)) return "check"
    if (way === "box") return key === undefined && auth !== undefined && auth !== "" ? "session" : null
    const at = o.signIn()?.name === "ANTHROPIC_API_KEY" ? "x-api-key" : "authorization"
    if ((at === "x-api-key" ? auth : key) !== undefined) return null
    return same((at === "x-api-key" ? key : auth) ?? "", at === "x-api-key" ? o.word : `Bearer ${o.word}`) ? "session" : null
  }

  /** What was read of each request besides what refuses it: the names in it nobody has listed. */
  const odd = new WeakMap<Incoming, Set<string>>()
  function read(q: Incoming, body: Buffer): No | null {
    const names = new Set<string>()
    const bad = judgeBody(body, o.kind, o.unlisted ? names : undefined)
    odd.set(q, names)
    return bad && refuse(bad)
  }

  type No = { status: number; rule: Rule; r: Refused | null; says: string }
  const refuse = (r: Refused, status = 400): No => ({ status, rule: r.rule, r, says: SAYS.door.maker(o.kind, r.kind) })
  const web = (rule: Rule, name: string, status = 400): No => refuse({ kind: "makers_web", name, rule }, status)
  const beyondLimit: No = { status: 413, rule: "too_large", r: null, says: SAYS.door.overWhatPasses }
  /** Judged by its head, before the rest has come. `answers`: something of the door's own that isn't a refusal. */
  function byHead(h: Head): No | { answers: Buffer } | { who: "session" | "check" } {
    if (h.headers.get("host") !== inside.host) return web("another_host", "another host", 403)
    // A web page always says that it is one (TS-54); there is no answer that would let it read this one.
    if (h.headers.has("origin") || h.headers.has("sec-fetch-site")) return web("web_page", "a web page", 403)
    // The agent asks at its start whether anybody is there; that it hears "not found" is enough for it.
    if (reads && (h.method === "HEAD" || h.method === "GET") && h.target === `${o.maker.prefix}/api/hello`) return { answers: Buffer.from("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") }
    const who = whoAsks(h)
    if (who === "check" && h.method === "GET" && h.target === "/door") return { answers: Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 10\r\nConnection: close\r\n\r\n{"door":1}') }
    if (who === null || (who === "session" && !reads)) return web("no_word", "without its word", 403)
    if (!callOf(h.method, h.target, o.maker.prefix)) return web("another_call", h.target.split("?")[0]!.split("/").filter(Boolean).slice(0, 3).join(" ") || "another call", 403)
    const bad = judgeHead(h.headers, o.kind, way)
    return bad !== null ? refuse(bad, bad.rule === "another_sign_in" ? 403 : 400) : { who }
  }

  /** Where in the bytes the session's word stands, when it stands there once, in the head; -1: nowhere, or elsewhere too. */
  function wordAt(q: Incoming): number {
    const word = Buffer.from(o.word)
    const at = q.bytes.indexOf(word)
    return at >= 0 && at < q.head!.size && q.bytes.indexOf(word, at + 1) < 0 ? at : -1
  }
  /** The bytes that go to the maker: those that came. With a key of the person's own, that key where the word stood. */
  function onward(q: Incoming): Buffer[] | No {
    if (way === "box") return [q.bytes]
    const at = wordAt(q)
    if (at < 0) return web("word_elsewhere", "its word elsewhere", 403)
    const key = o.signIn()
    if (!key || !/^[\x21-\x7e]+$/.test(key.value)) return { status: 403, rule: "no_key", r: null, says: SAYS.door.noSignIn }
    return [q.bytes.subarray(0, at), Buffer.from(key.value, "latin1"), q.bytes.subarray(at + Buffer.byteLength(o.word))]
  }

  /** One is unpacked and read at a time, so that many small ones which become very large can't fill the server's memory. */
  let reading: Promise<unknown> = Promise.resolve()
  /** Reads what a request asks for, from a copy when it is packed; null: it may go on. */
  function judged(q: Incoming): Promise<No | null> | No | null {
    const how = packingOf(q.head!.headers)
    if (how === "" || how === null) return read(q, q.body)
    const { body } = q
    const mine = reading.then(async (): Promise<No | null> => {
      const b = await unpack(body, how, REQUEST_BYTES_MAX)
      if (b === "too_large") return beyondLimit
      if (b === null) return web("packing", "unreadable request")
      if (way !== "box" && b.includes(o.word)) return web("word_elsewhere", "its word elsewhere", 403)
      return read(q, b)
    })
    reading = mine.catch(() => {})
    return mine
  }

  /**
   * An agent's connection to its maker, whose requests are read. Each is taken in whole, judged, and sent on as the bytes that
   * came, or answered here; what comes back is handed on unread. The next one may come over the same connection once the maker
   * has begun to answer.
   */
  function toMaker(s: net.Socket): void {
    let q = new Incoming()
    let up: tls.TLSSocket | null = null
    let flow: Flow | null = null
    let state: "takes" | "sends" | "answered" | "over" = "takes"
    let late: NodeJS.Timeout | undefined
    let who: "session" | "check" = "session"
    /** The head of the one being taken in was looked at. */
    let headRead = false
    const wait = (ms: number): void => {
      clearTimeout(late)
      late = setTimeout(() => s.destroy(), ms)
      late.unref()
    }
    const drop = (): void => {
      held -= q.size
      q = new Incoming()
    }
    /** Says it, and hears out what is still being sent, so that the words arrive. */
    const last = (b: Buffer): void => {
      if (state === "over") return
      state = "over"
      drop()
      up?.destroy()
      wait(LAST_WORDS_MS)
      s.end(b)
    }
    const no = (n: No): void => {
      ruled(n.rule)
      if (n.r) makerRefused(n.r)
      last(own(n.status, n.says))
    }
    const send = async (): Promise<void> => {
      state = "sends"
      const bad = await judged(q)
      if ((state as string) === "over" || s.destroyed) return
      if (bad) return no(bad)
      if (!opened || who === "check") return last(own(503, SAYS.door.notOpen))
      const on = onward(q)
      if (!Array.isArray(on)) return no(on)
      if (!up) {
        const got = await open(o.maker.host, o.maker.port)
        if ((state as string) === "over" || s.destroyed) return void (typeof got === "string" ? undefined : got.destroy())
        if (got !== "no_answer" && typeof got === "string") count.refused("maker", o.maker.host, got)
        else flow = count.through("maker", o.maker.host, true)
        if (typeof got === "string") return last(own(502, SAYS.door.noAnswer))
        answersFrom(got)
      } else flow = count.through("maker", o.maker.host, true)
      const size = q.size
      o.unlisted?.passed(q.head!.headers.keys(), odd.get(q) ?? [])
      // The bytes are kept until they are written, and no longer.
      q = new Incoming()
      flow!.sent(on.reduce((n, b) => n + b.length, 0))
      up!.cork()
      for (const [i, b] of on.entries()) up!.write(b, i === on.length - 1 ? () => void (held -= size) : undefined)
      up!.uncork()
    }
    const answersFrom = (m: tls.TLSSocket): void => {
      up = m
      m.on("data", (b: Buffer) => {
        if (state === "over") return
        if (state === "sends") state = "answered"
        flow?.got(b.length)
        if (!s.write(b)) {
          m.pause()
          s.once("drain", () => m.resume())
        }
      })
      const ended = (): void => {
        // Not a word came back for this one: that is said, and it is the agent's to ask again.
        if (state === "sends") return last(own(502, SAYS.door.noAnswer))
        if (state === "over") return
        state = "over"
        drop()
        s.end()
        wait(LAST_WORDS_MS)
      }
      m.on("end", ended)
      m.on("close", ended)
    }
    s.on("data", (b: Buffer) => {
      if (state === "over") return
      // Behind a request there is nothing until the maker has begun to answer it.
      if (state === "sends") return no(web("in_two_ways", "something behind it"))
      if (state === "answered") state = "takes"
      if (!q.begun) wait(REQUEST_HEAD_MS)
      const was = q.size
      const r = q.add(b)
      held += q.size - was
      if (r === "too_large" || held > HELD_MAX) return no(beyondLimit)
      if (typeof r === "object") return no(web("in_two_ways", r.no))
      if (!headRead && q.head) {
        const j = byHead(q.head)
        if ("answers" in j) return last(j.answers)
        if ("status" in j) return no(j)
        who = j.who
        headRead = true
        wait(REQUEST_WHOLE_MS)
      }
      if (r === "whole") {
        headRead = false
        clearTimeout(late)
        void send().catch(() => last(own(502, SAYS.door.noAnswer)))
      }
    })
    // The agent let go, in the middle of its request or of the answer: the maker's connection goes at once as well.
    s.on("end", () => void (state !== "over" && s.destroy()))
    s.on("close", () => {
      clearTimeout(late)
      if (state !== "over") drop()
      state = "over"
      up?.destroy()
    })
    s.resume()
  }

  /** An encrypted connection to a place that proves its name; else why there is none. */
  async function open(host: string, port: number): Promise<tls.TLSSocket | Why | "no_answer"> {
    const at = await pointsAt(host, false)
    if ("why" in at) return at.why
    const raw = await reachOne(at.addresses, port)
    if (!raw) return "no_answer"
    const up = tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"], rejectUnauthorized: true, ...(nw.ca !== undefined ? { ca: nw.ca } : {}) })
    track(up)
    // Nothing of a request before the other side has proved its name.
    const proved = await new Promise<boolean>((done) => {
      up.once("secureConnect", () => done(up.authorized))
      up.once("error", () => done(false))
      up.once("close", () => done(false))
    })
    if (proved) return up
    up.destroy()
    return "no_answer"
  }

  /** A request's body, whole; null: too large, or too much is being read already. What it holds is given back by the caller. */
  function whole(req: http.IncomingMessage, max: number): Promise<Buffer | null> {
    return new Promise((done, fail) => {
      const parts: Buffer[] = []
      let n = 0
      let over = false
      // Given back once, whichever way it ends; read to its end it is the caller's to give back.
      const stop = (then: () => void) => {
        if (over) return
        over = true
        held -= n
        parts.length = 0
        req.off("data", take)
        req.resume()
        then()
      }
      const take = (b: Buffer) => {
        n += b.length
        held += b.length
        if (n > max || held > HELD_MAX) return stop(() => done(null))
        parts.push(b)
      }
      const cut = () => stop(() => fail(new Error("cut")))
      req.on("data", take)
      req.on("end", () => {
        if (over) return
        over = true
        done(Buffer.concat(parts))
      })
      req.on("error", cut)
      req.on("close", cut)
    })
  }

  interface Asking {
    host: string
    port: number
    method: string
    path: string
    headers: Record<string, string>
    body?: Buffer
  }
  /** One request of the door's own to a place it only fetches from, over a connection made for it. */
  async function ask(res: http.ServerResponse, a: Asking, back: (up: http.IncomingMessage, flow: Flow) => void): Promise<void> {
    const up = await open(a.host, a.port)
    if (typeof up === "string" && up !== "no_answer") {
      if (opened) count.refused("place", a.host, up)
      return plain(res, 502, SAYS.door.noAnswer)
    }
    const flow = count.through("place", a.host, true)
    if (typeof up === "string" || res.destroyed) {
      if (typeof up !== "string") up.destroy()
      return plain(res, 502, SAYS.door.noAnswer)
    }
    const headers: Record<string, string> = { host: a.port === 443 ? a.host : `${a.host}:${a.port}`, ...a.headers, connection: "close", ...(a.body ? { "content-length": String(a.body.length) } : {}) }
    await new Promise<void>((done) => {
      const r = http.request({ createConnection: () => up, method: a.method, path: a.path, headers }, (m) => {
        m.on("error", () => res.destroy())
        back(m, flow)
      })
      r.on("error", () => plain(res, 502, SAYS.door.noAnswer))
      r.on("close", () => {
        up.destroy()
        done()
      })
      res.on("close", () => up.destroy())
      flow.sent((a.body?.length ?? 0) + a.path.length)
      r.end(a.body)
    })
  }
  function pass(from: http.IncomingMessage, to: http.ServerResponse, flow: Flow): void {
    from.on("data", (b: Buffer) => {
      flow.got(b.length)
      if (!to.write(b)) {
        from.pause()
        to.once("drain", () => from.resume())
      }
    })
    from.on("end", () => to.end())
    // Cut off in the middle: the session must see that it was.
    from.on("close", () => {
      if (!from.complete) to.destroy()
    })
  }

  // ---- Places it only fetches from --------------------------------------------------------------------------------------

  const placeOf = new WeakMap<object, Registry>()
  const fetcher = http.createServer({ maxHeaderSize: FETCH_HEAD_BYTES }, (req, res) => {
    void toPlace(req, res).catch(() => plain(res, 502, SAYS.door.noAnswer))
  })
  const plain = (res: http.ServerResponse, status: number, says: string) => {
    if (res.headersSent || res.destroyed) return void res.destroy()
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" })
    res.end(`${says}\n`)
  }
  async function toPlace(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const reg = placeOf.get(req.socket)!
    const no = () => {
      refused("place", reg.host, "not_only_fetching")
      req.resume()
      plain(res, 403, SAYS.door.refused(o.kind, "not_only_fetching"))
    }
    if (req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined) return no()
    const head = (n: string): string => (typeof req.headers[n] === "string" ? (req.headers[n] as string) : "")
    const a = fetchAsk(reg, o.code, { method: req.method ?? "", url: req.url ?? "", accept: head("accept"), gitProtocol: head("git-protocol") })
    if (!a) return no()
    if (a.method === "POST") {
      const sent = await whole(req, WANTS_MAX)
      if (sent === null) return no()
      held -= sent.length
      let wants: Buffer
      try {
        wants = head("content-encoding") === "gzip" ? zlib.gunzipSync(sent, { maxOutputLength: WANTS_MAX }) : sent
      } catch {
        return no()
      }
      if (!onlyWants(wants)) return no()
      a.body = wants
    } else if (head("content-length").replace(/^0*$/, "") !== "" || req.headers["transfer-encoding"] !== undefined) return no()
    if (!opened) return plain(res, 503, SAYS.door.notOpen)
    const kept = a.method === "POST" ? null : await o.packages?.kept?.answer(reg, a.path, a.headers.accept ?? "", !goesTo(reg), ports)
    if (kept) return hand(kept, a.method, res)
    if (!goesTo(reg)) {
      refused("place", reg.host, o.kind === "maker_only" ? "no_internet" : "not_on_list")
      return plain(res, 404, SAYS.door.notKept)
    }
    await ask(res, { host: reg.host, port: 443, ...a }, (up, flow) => {
      const status = up.statusCode ?? 502
      if (status >= 300 && status < 400 && status !== 304) {
        up.resume()
        const to = turned(up.headers.location, reg)
        if (to === null) return plain(res, 502, SAYS.door.elsewhere)
        return void res.writeHead(status, { location: to }).end()
      }
      if (status === 401 || status === 403 || status === 407) {
        up.resume()
        return plain(res, 403, SAYS.door.notForAnybody)
      }
      const headers: Record<string, string> = {}
      for (const k of ["content-type", "etag", "last-modified", "cache-control"]) if (typeof up.headers[k] === "string") headers[k] = up.headers[k] as string
      if (!hasAddresses(reg.kind, a.path) || a.method === "HEAD") {
        if (typeof up.headers["content-length"] === "string" && !hasAddresses(reg.kind, a.path)) headers["content-length"] = up.headers["content-length"]
        res.writeHead(status, headers)
        return pass(up, res, flow)
      }
      const parts: Buffer[] = []
      let n = 0
      up.on("data", (b: Buffer) => {
        flow.got(b.length)
        n += b.length
        if (n > TURNED_MAX) {
          up.destroy()
          return plain(res, 502, SAYS.door.overWhatPasses)
        }
        parts.push(b)
      })
      up.on("end", () => {
        if (res.headersSent) return
        const body = Buffer.from(turnAddresses(Buffer.concat(parts).toString("utf8"), ports))
        res.writeHead(status, { ...headers, "content-length": String(body.length) })
        res.end(body)
      })
      up.on("close", () => {
        if (!up.complete) res.destroy()
      })
    })
  }
  /** From the packages kept: whole, or cut off so that the tool sees it. */
  function hand(k: NonNullable<Awaited<ReturnType<KeptAnswers["answer"]>>>, method: string, res: http.ServerResponse): void {
    const from = "handle" in k ? k.handle.createReadStream({ start: 0 }) : null
    if (res.destroyed) return void from?.destroy()
    res.writeHead(200, { "content-type": k.type, "content-length": String("handle" in k ? k.bytes : k.body.length) })
    if (!from || method === "HEAD") {
      from?.destroy()
      return void res.end(method === "HEAD" || "handle" in k ? undefined : k.body)
    }
    from.on("error", () => res.destroy())
    res.on("close", () => from.destroy())
    from.pipe(res)
  }
  /** A way on that a place answers with, when it leads to one of these places and is only fetching there as well. */
  function turned(location: unknown, from: Registry): string | null {
    try {
      const u = new URL(String(location), `https://${from.host}/`)
      const reg = u.protocol === "https:" && u.port === "" ? registries.find((r) => r.host === u.hostname && goesTo(r)) : undefined
      if (!reg || !fetchAsk(reg, o.code, { method: "GET", url: `${u.pathname}${u.search}`, accept: "", gitProtocol: "" })) return null
      return `http://127.0.0.1:${ports.get(reg.host)}${u.pathname}${u.search}`
    } catch {
      return null
    }
  }

  // ---- The porch's lines ---------------------------------------------------------------------------------------------

  const say = (s: net.Socket, v: object): void => void s.end(`${JSON.stringify(v)}\n`)

  function name(s: net.Socket, asked0: string): void {
    const n = plainName(asked0)
    if (n === OWN_NAME) return say(s, { ok: false })
    const good = n !== null && (byName.has(n) || o.kind === "places" ? placeFor(o.reach, n, null) !== null : !narrow(o.kind) && n.includes(".") && !n.endsWith(".localhost") && byNumber(n) === null)
    if (!good && !itsBrowsers(n)) {
      const now = performance.now()
      const key = (n ?? asked0).slice(0, ASKED_CHARS)
      const last = asked.get(key)
      if (asked.size > ASKED_KEPT) asked.clear()
      asked.set(key, now)
      if (last === undefined || now - last > AGAIN_MS) refused("place", key, o.kind === "maker_only" ? "no_internet" : "not_on_list")
    }
    say(s, { ok: good })
  }

  function take(s: net.Socket, line: string, rest: Buffer): void {
    let v: Json
    try {
      const x: unknown = JSON.parse(line)
      if (!isObj(x)) return void s.destroy()
      v = x
    } catch {
      return void s.destroy()
    }
    if (rest.length > 0) s.unshift(rest)
    switch (v.t) {
      case "hello": {
        const listed = byName.size > 0 ? [443] : narrow(o.kind) ? o.reach.map((r) => parsePlace(r.name)?.port ?? 443) : []
        const plan: PorchPlan = { ok: true, door: 1, all: !narrow(o.kind), ports: [...new Set(listed)], ...(reads ? { maker: { host: o.maker.host, port: inside.port } } : {}), fetch: registries.map((_, i) => ({ i, port: FETCH_PORT + i })) }
        return say(s, plan)
      }
      case "name":
        return typeof v.name === "string" ? name(s, v.name) : void s.destroy()
      case "connect":
        if (typeof v.to !== "string" || typeof v.port !== "number") return void s.destroy()
        return void connect(s, v.to, v.port).catch(() => s.destroy())
      case "maker":
        s.write('{"ok":true}\n')
        return toMaker(s)
      case "fetch": {
        const reg = typeof v.i === "number" ? registries[v.i] : undefined
        if (!reg) return void s.destroy()
        placeOf.set(s, reg)
        s.write('{"ok":true}\n')
        fetcher.emit("connection", s)
        s.resume()
        return
      }
      default:
        s.destroy()
    }
  }

  const server = net.createServer({ allowHalfOpen: true }, (s) => {
    track(s)
    let got = Buffer.alloc(0)
    const late = setTimeout(() => s.destroy(), LINE_MS)
    late.unref()
    s.on("close", () => clearTimeout(late))
    const read = (b: Buffer) => {
      got = Buffer.concat([got, b])
      const end = got.indexOf(10)
      if (end < 0) {
        if (got.length > LINE_MAX) s.destroy()
        return
      }
      clearTimeout(late)
      s.off("data", read)
      s.off("end", gone)
      s.pause()
      take(s, got.subarray(0, end).toString("utf8"), got.subarray(end + 1))
    }
    const gone = () => s.destroy()
    s.on("data", read)
    s.on("end", gone)
  })
  server.maxConnections = CONNECTIONS_MAX

  try {
    fs.unlinkSync(o.path)
  } catch {
    /* none there */
  }
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    // The folder is the server's alone; the socket's mode is set at bind by the umask, never by a chmod after.
    const old = process.umask(0o177)
    try {
      server.listen(o.path, () => {
        server.off("error", reject)
        server.on("error", () => {})
        resolve({
          checkWord,
          open: () => void (opened = true),
          close: () =>
            new Promise<void>((done) => {
              try {
                if (!closed) fs.unlinkSync(o.path)
              } catch {
                /* gone already */
              }
              closed = true
              // The session has ended, was stopped, or its container died: whoever waits for the turn goes now.
              o.turn?.dropHold(me)
              opened = false
              for (const s of sockets) s.destroy()
              server.close(() => done())
            }),
        })
      })
    } finally {
      process.umask(old)
    }
  })
}

/** What a program says first, looked at before it goes on; then, for plain HTTP, each request. */
class Look {
  readonly #name: string
  readonly #port: number
  #got = Buffer.alloc(0)
  #http: HttpGuard | null = null
  #known = false
  constructor(name: string, port: number) {
    this.#name = name
    this.#port = port
  }
  get begun(): boolean {
    return this.#got.length > 0
  }
  feed(b: Buffer): { on: Buffer } | { cut: Why } {
    if (this.#http) return this.#http.feed(b)
    if (this.#known) return { on: b }
    this.#got = Buffer.concat([this.#got, b])
    const all = this.#got
    const t = readOpening(all)
    if (t.r === "more") return { on: Buffer.alloc(0) }
    if (t.r === "hidden") return { cut: "name_hidden" }
    if (t.r === "name") {
      if (t.name !== this.#name) return { cut: "another_name" }
      this.#known = true
      return { on: all }
    }
    const h = looksLikeHttp(all)
    if (h === null) return { on: Buffer.alloc(0) }
    if (h) {
      this.#http = new HttpGuard(this.#name, this.#port)
      return this.#http.feed(all)
    }
    // Nothing that names a site: at the ports for sites it is refused; elsewhere it is held to name and address alone.
    if (this.#port === 443 || this.#port === 80) return { cut: "name_hidden" }
    this.#known = true
    return { on: all }
  }
}
