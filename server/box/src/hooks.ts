/**
 * An isolated session's hooks reach this server (SAFETY VS-12). Claude Code inside posts them to the container's own way out, which passes each
 * connection to one Unix socket per container: the only way out of that container to this server but the door. Here the socket takes only what
 * shows the run's secret in its `Authorization`, small bodies, few connections, and only its own session ids (the one prepared, one followed to, or one its Claude
 * Code moved to: `admit.ts`). The body's `cwd` and `transcript_path` are replaced by the server's own (the folder, and the conversation's copy
 * the server keeps), and the call is passed on to where every session's hooks go. The key they bring never enters the container; the
 * answer goes back as it came.
 */
import http from "node:http"
import fs from "node:fs"
import { timingSafeEqual } from "node:crypto"
import { HOOK_PLACE, hookWord } from "./home.ts"
import { isObj, type Json, UUID } from "./util.ts"
import { withWords, type Added } from "./last-word.ts"
import { HOOK_HELD_MS } from "./values.ts"

/** The largest hook carries a tool call's words. */
export const BODY_MAX = 256 * 1024
/** Ids one container goes through: each is a `/clear` or a copy of its conversation. */
export const IDS_MAX = 256
/** Questions open at once: the session has one screen, and a helper may ask beside it. */
export const ASKS_MAX = 2
/** Its container has one agent; its helpers call beside each other. */
const CONNECTIONS_MAX = 8
/** How long a body may take to come from this very computer. */
const BODY_MS = 10_000
/** Its head is in the first packet; and a call that comes right behind may use the same connection. */
const HEAD_MS = 5_000
const KEEP_MS = 2_000
/** A minute longer than Claude Code waits for a permission hook, so that the one to give up is always Claude Code. */
const HELD_MS = HOOK_HELD_MS + 60_000

/** The tools whose "permission" is the person's own answer: never given by the server. */
const THE_PERSONS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"])
const ALLOW = JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } })

/** A helper's tool: `Agent`, on some versions `Task`. */
const HELPER: ReadonlySet<string> = new Set(["Agent", "Task"])

export interface HookTarget {
  /** The address of each event asked for; what the runner listens to besides isn't passed on. */
  urls: ReadonlyMap<string, string>
  headers: Record<string, string>
}
/** Events a container tells for the runner's own sake (managed.ts), whether or not anybody else asked for them. */
export const FOR_US = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionDenied", "Stop", "StopFailure", "SubagentStop"] as const

/**
 * Where the server takes hooks, from the settings its sessions get: of each event the first http hook, loopback only, and the headers they share. A
 * gate stands behind it in the list: in here helpers work as ever.
 */
export function hookTarget(settings: Record<string, unknown> | null): HookTarget | null {
  if (!settings || !isObj(settings.hooks)) return null
  const urls = new Map<string, string>()
  let headers: Record<string, string> | undefined
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups) {
      if (!isObj(g) || !Array.isArray(g.hooks)) continue
      for (const h of g.hooks) {
        if (!isObj(h) || h.type !== "http" || typeof h.url !== "string") continue
        let u: URL
        try {
          u = new URL(h.url)
        } catch {
          continue
        }
        if (u.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) continue
        if (!urls.has(event)) urls.set(event, h.url)
        if (headers) continue
        headers = {}
        if (isObj(h.headers)) for (const [k, v] of Object.entries(h.headers)) if (typeof v === "string") headers[k.toLowerCase()] = v
      }
    }
  }
  // A session's start is told by a command there, since Claude Code calls no address for it; its address is beside the others.
  const other = urls.entries().next().value
  if (!other || !headers) return null
  if (!urls.has("SessionStart") && other[1].endsWith(`/${other[0]}`)) urls.set("SessionStart", `${other[1].slice(0, -other[0].length)}SessionStart`)
  return { urls, headers }
}

export interface HookSocketOptions {
  path: string
  secret: string
  /** The ids taken from the start; more are added by `admit`/`take`. */
  ids: Set<string>
  /** Whether `id` belongs to a session that isn't this container's. */
  knownElsewhere(id: string): boolean
  /** Whether a new id may be taken, given the event naming it. */
  admit(id: string, ev: Json): boolean
  /** A new id this socket took. */
  took(id: string): void
  /** The server's own cwd and conversation path for `id`. */
  facts(id: string): { cwd: string; transcriptPath: string }
  /** Told of every event of an admitted id before it goes on (admission state, copying the conversation). */
  saw(id: string, ev: Json): void
  /** Where they go now (null while hooks are off: the hook is answered `{}`). */
  target(): HookTarget | null
  /** Words the answer to this event is to add for the model (the word before the end). */
  add?(id: string, ev: Json): Added | null
  refused(why: "path" | "key" | "size" | "json" | "session" | "asks" | "forward"): void
}

export interface HookSocket {
  close(): Promise<void>
}

function sameWord(got: string | undefined, want: string): boolean {
  if (typeof got !== "string") return false
  const a = Buffer.from(got)
  const b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function openHookSocket(o: HookSocketOptions): Promise<HookSocket> {
  const word = hookWord(o.secret)
  let asks = 0
  const sockets = new Set<import("node:net").Socket>()
  let closed = false
  const answer = (res: http.ServerResponse, status: number, body = "{}"): void => {
    if (!res.headersSent && !res.destroyed) res.writeHead(status, { "content-type": "application/json", connection: "close" })
    if (!res.writableEnded) res.end(body)
  }

  const server = http.createServer((req, res) => {
    if (!sameWord(req.headers.authorization, word)) {
      o.refused("key")
      return answer(res, 401)
    }
    if (req.method !== "POST" || req.url !== HOOK_PLACE) {
      o.refused("path")
      return answer(res, 404)
    }
    const declared = Number(req.headers["content-length"] ?? 0)
    if (!Number.isFinite(declared) || declared < 0 || declared > BODY_MAX) {
      o.refused("size")
      req.destroy()
      return
    }
    const chunks: Buffer[] = []
    let n = 0
    const bodyTimer = setTimeout(() => req.destroy(), BODY_MS)
    req.on("data", (d: Buffer) => {
      n += d.length
      if (n > BODY_MAX) {
        o.refused("size")
        req.destroy()
      } else chunks.push(d)
    })
    req.on("close", () => clearTimeout(bodyTimer))
    req.on("end", () => {
      clearTimeout(bodyTimer)
      if (n > BODY_MAX) return
      let ev: Json
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        if (!isObj(v)) {
          o.refused("json")
          return answer(res, 400)
        }
        ev = v
      } catch {
        o.refused("json")
        return answer(res, 400)
      }
      const id = typeof ev.session_id === "string" ? ev.session_id : ""
      if (!o.ids.has(id)) {
        if (!UUID.test(id) || o.ids.size >= IDS_MAX || o.knownElsewhere(id) || !o.admit(id, ev)) {
          o.refused("session")
          return answer(res, 403)
        }
        o.ids.add(id)
        o.took(id)
      }
      const f = o.facts(id)
      ev.cwd = f.cwd
      ev.transcript_path = f.transcriptPath
      try {
        o.saw(id, ev)
      } catch {
        /* what was seen never stops the hook */
      }
      const ask = ev.hook_event_name === "PermissionRequest"
      // Nothing asks inside an isolated session. Questions and plans are the person's here too.
      if (ask && typeof ev.tool_name === "string" && ev.tool_name !== "" && !THE_PERSONS.has(ev.tool_name)) {
        return answer(res, 200, ALLOW)
      }
      if (ask) {
        if (asks >= ASKS_MAX) {
          o.refused("asks")
          return answer(res, 429)
        }
        asks++
        res.on("close", () => asks--)
      }
      const event = ev.hook_event_name
      const at = o.target()
      const url = at?.urls.get(String(event))
      const t = at && url !== undefined ? { url, headers: at.headers } : null
      // TS-5: with `always` an ordinary session's helper is held. In here helpers work as ever: it is only told.
      if (event === "PreToolUse" && HELPER.has(ev.tool_name as string)) {
        if (t) forward(t, ev, null, () => o.refused("forward"))
        return answer(res, 200)
      }
      const more = o.add?.(id, ev) ?? null
      if (!t) {
        const body = more && withWords("{}", String(event), more.words)
        if (more) told(res, more, body !== null)
        return answer(res, 200, body ?? "{}")
      }
      // What a new session's words would have added to them (the agent note) never gets in (NS-21): it is only told.
      if (ev.hook_event_name === "SessionStart") {
        forward(t, ev, null, () => o.refused("forward"))
        return answer(res, 200)
      }
      forward(t, ev, res, () => o.refused("forward"), more)
    })
  })
  server.maxConnections = CONNECTIONS_MAX
  server.headersTimeout = HEAD_MS
  server.requestTimeout = 0
  server.keepAliveTimeout = KEEP_MS
  server.on("connection", (s) => {
    sockets.add(s)
    s.on("close", () => sockets.delete(s))
    s.setTimeout(HELD_MS, () => s.destroy())
  })

  try {
    fs.unlinkSync(o.path)
  } catch {
    /* none there */
  }
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    // The folder is the server's alone (0700); the socket's mode is set at bind by the umask, never by a chmod after.
    const old = process.umask(0o177)
    try {
      server.listen(o.path, () => {
        server.off("error", reject)
        resolve({
          close: () =>
            new Promise<void>((done) => {
              // The name goes at once (before a later server may listen there again), the listener after.
              try {
                if (!closed) fs.unlinkSync(o.path)
              } catch {
                /* gone already */
              }
              closed = true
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

/** Says whether the words left with the answer: only once the whole of it was handed over. */
function told(res: http.ServerResponse, more: Added, inIt: boolean): void {
  if (!inIt) return more.given(false)
  res.once("finish", () => more.given(true))
  res.once("close", () => more.given(false))
}

/** Passes one hook on and its answer back to `res` (null: nobody waits for it); where nobody can be reached the answer is `{}` (no opinion). */
function forward(t: { url: string; headers: Record<string, string> }, ev: Json, res: http.ServerResponse | null, failed: () => void, more: Added | null = null): void {
  /** The answer that goes back, with what is to be added. */
  const last = (text: string): string => {
    if (!more || !res) return text
    const body = withWords(text, String(ev.hook_event_name), more.words)
    told(res, more, body !== null)
    return body ?? text
  }
  if (more && res) res.once("close", () => more.given(false))
  const body = Buffer.from(JSON.stringify(ev))
  const req = http.request(t.url, {
    method: "POST",
    headers: { ...t.headers, "content-type": "application/json", "content-length": String(body.length) },
    timeout: HELD_MS,
  }, (up) => {
    const parts: Buffer[] = []
    let size = 0
    up.on("data", (d: Buffer) => {
      size += d.length
      if (size <= BODY_MAX) parts.push(d)
    })
    up.on("end", () => {
      if (!res || res.writableEnded || res.destroyed) return
      const text = size <= BODY_MAX ? Buffer.concat(parts).toString("utf8") : "{}"
      // Anything but that place's 200 is no opinion, as Claude Code itself would take it.
      res.writeHead(200, { "content-type": "application/json" })
      res.end(last(up.statusCode === 200 ? text : "{}"))
    })
    up.on("error", () => {
      failed()
      if (res && !res.writableEnded) res.end(last("{}"))
    })
  })
  req.on("timeout", () => req.destroy())
  req.on("error", () => {
    failed()
    if (!res) return
    if (!res.headersSent && !res.destroyed) res.writeHead(200, { "content-type": "application/json" })
    if (!res.writableEnded) res.end(last("{}"))
  })
  // Claude Code gave up on the hook (the person answered at the terminal): the other side hears the connection close too.
  res?.on("close", () => {
    if (!res.writableEnded) req.destroy()
  })
  req.end(body)
}
