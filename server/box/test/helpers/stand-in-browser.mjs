/**
 * A stand-in for Chromium: speaks as much of its language over the pipes at 3 and 4 as web.py uses, and loads a page and
 * everything the page names the way Chromium does under the settings: all of it through the proxy, this computer's own names too.
 * It runs no script; `data-…` marks in a page say what a script would have tried. What it did goes to the file STAND_IN_LOG.
 */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import tls from "node:tls"

const flag = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3)
const note = (v) => fs.appendFileSync(process.env.STAND_IN_LOG, `${JSON.stringify(v)}\n`)
const profile = flag("user-data-dir")
const proxy = new URL(flag("proxy-server"))
note({ argv: process.argv.slice(2), profile, before: fs.readdirSync(profile), pid: process.pid })
fs.writeFileSync(path.join(profile, "Cookies"), "a=1")

const png = (kind) => {
  if (kind === "html") return Buffer.from("<!doctype html><script>alert(1)</script>".padEnd(100))
  const b = Buffer.alloc(kind === "big" ? 5 * 1024 * 1024 + 1 : 100)
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b)
  b.writeUInt32BE(kind === "wide" ? 60_000 : 1200, 16)
  b.writeUInt32BE(kind === "wide" ? 60_000 : 900, 20)
  Buffer.from("IEND").copy(b, b.length - 8)
  return b
}

/** Everything that comes for one request through the proxy; the status alone counts for "refused". */
function request(url, { method = "GET", headers = {}, body = "" } = {}) {
  const u = new URL(url)
  const secure = u.protocol === "https:"
  const port = Number(u.port || (secure ? 443 : 80))
  const head = `${method} ${secure ? u.pathname + u.search : u.href} HTTP/1.1\r\nHost: ${u.host}\r\n${Object.entries({ connection: "close", "content-length": Buffer.byteLength(body), ...headers }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n${body}`
  return new Promise((done) => {
    const parts = []
    const end = () => {
      const all = Buffer.concat(parts).toString("latin1")
      const at = all.indexOf("\r\n\r\n")
      done({ status: Number(/^HTTP\/1\.\d (\d+)/.exec(all)?.[1] ?? 0), body: at < 0 ? "" : all.slice(at + 4), to: /^location: *(.*?)\r$/im.exec(all.slice(0, at + 2))?.[1] })
    }
    const s = net.connect(Number(proxy.port), proxy.hostname)
    s.setTimeout(4000, () => s.destroy())
    s.on("error", () => {})
    s.on("close", end)
    if (!secure) {
      s.write(head)
      return void s.on("data", (b) => parts.push(b))
    }
    s.write(`CONNECT ${u.hostname}:${port} HTTP/1.1\r\nHost: ${u.hostname}:${port}\r\n\r\n`)
    s.once("data", (b) => {
      if (!/^HTTP\/1\.1 200/.test(b.toString("latin1"))) return void (parts.push(b), s.destroy())
      const t = tls.connect({ socket: s, servername: u.hostname, rejectUnauthorized: false }, () => t.write(head))
      t.on("data", (d) => parts.push(d))
      t.on("error", () => {})
    })
  })
}
const tunnel = (to) => new Promise((done) => {
  const s = net.connect(Number(proxy.port), proxy.hostname, () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`))
  s.once("data", (b) => (done(Number(/ (\d+)/.exec(b.toString())?.[1])), s.destroy()))
  s.on("error", () => done(0))
  s.on("close", () => done(0))
})

const pages = new Map()
let n = 0
const send = (v) => fs.writeSync(4, `${JSON.stringify(v)}\0`)
const all = (re, s) => [...s.matchAll(re)].map((m) => m[1])

async function load(p, url) {
  let r = await request(url)
  for (let i = 0; i < 5 && r.to && r.status >= 300 && r.status < 400; i++) r = await request((url = new URL(r.to, url).href))
  note({ url, status: r.status })
  if (r.status === 0) return { errorText: "net::ERR_CONNECTION_CLOSED" }
  if (r.status === 502 || r.status === 403) return { errorText: "net::ERR_TUNNEL_CONNECTION_FAILED" }
  const loader = `L${++n}`
  p.url = url
  p.html = r.body
  p.typed = {}
  void (async () => {
    const from = new URL(url).origin
    await Promise.all([
      ...all(/\ssrc="([^"]+)"/g, r.body).map(async (x) => note({ url: new URL(x, url).href, status: (await request(new URL(x, url).href, { headers: { "sec-fetch-site": "cross-site" } })).status })),
      ...all(/data-post="([^"]+)"/g, r.body).map(async (x) => note({ post: x, status: (await request(x, { method: "POST", body: "{}", headers: { origin: from, "sec-fetch-site": "cross-site", "content-type": "text/plain" } })).status })),
      ...all(/data-stun="([^"]+)"/g, r.body).map(async (x) => note({ stun: x, status: await tunnel(x) })),
    ])
    send({ method: "Page.lifecycleEvent", sessionId: p.session, params: { name: "load", loaderId: loader } })
    send({ method: "Page.loadEventFired", sessionId: p.session, params: {} })
  })()
  return { frameId: "F", loaderId: loader }
}
const thingsOf = (p) => [...p.html.matchAll(/<(a|button|input)\b([^>]*)>([^<]*)/g)].map((m) => ({ what: m[1], name: p.typed[m[0]] ?? m[3], ...(/href="([^"]+)"/.exec(m[2]) ? { to: new URL(/href="([^"]+)"/.exec(m[2])[1], p.url).href } : {}), key: m[0] }))
const meta = (p) => /<meta name="does" content="([^"]+)"/.exec(p.html ?? "")?.[1]

async function answer({ method, params, sessionId }) {
  const p = pages.get(sessionId)
  switch (method) {
    case "Target.createTarget": return { targetId: `T${++n}` }
    case "Target.attachToTarget": {
      const session = `S${++n}`
      pages.set(session, { session, target: params.targetId, html: "", url: "about:blank", typed: {} })
      return { sessionId: session }
    }
    case "Page.navigate": return load(p, params.url)
    case "Page.getFrameTree": return { frameTree: { frame: { id: "F" } } }
    case "Page.createIsolatedWorld": return { executionContextId: 7 }
    case "Page.getLayoutMetrics": return { cssContentSize: { width: 1200, height: 90_000 } }
    case "Runtime.callFunctionOn": {
      if (meta(p) === "hangs") return new Promise(() => {})
      if (params.functionDeclaration.includes("things: seen.map")) {
        return { result: { value: { address: p.url, title: /<title>([^<]*)/.exec(p.html)?.[1] ?? "", text: p.html.replace(/<title>[^<]*<\/title>/, "").replace(/<[^>]*>/g, ""), things: thingsOf(p).map(({ key: _k, ...t }) => t) } } }
      }
      const i = params.arguments[0].value
      p.focus = thingsOf(p)[i - 1]?.key
      return { result: { value: p.focus ? { x: i, y: i } : null } }
    }
    case "Input.dispatchMouseEvent": {
      const to = params.type === "mouseReleased" && thingsOf(p)[params.x - 1]?.to
      if (to) await load(p, to)
      return {}
    }
    case "Input.insertText": return (p.typed[p.focus] = params.text), {}
    case "Page.captureScreenshot":
      note({ picture: params })
      if (meta(p) === "stops") process.exit(1)
      return { data: meta(p) === "nothing" ? "%%%" : png(meta(p)).toString("base64") }
    default: return {}
  }
}
let got = ""
fs.createReadStream("", { fd: 3 }).on("data", (b) => {
  got += b
  for (let i; (i = got.indexOf("\0")) >= 0; ) {
    const q = JSON.parse(got.slice(0, i))
    got = got.slice(i + 1)
    void answer(q).then((result) => send({ id: q.id, ...(q.sessionId ? { sessionId: q.sessionId } : {}), result }))
  }
}).on("close", () => process.exit(0))
