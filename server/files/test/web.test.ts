/**
 * web.open and the second port (PROTOCOL §6.9, CS-27): one folder or one site, three hours, nothing hidden or
 * secret, never a home folder or Nebrio's own ports, the device's cookies and credentials never passed on, only the
 * device the link was made for.
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as http from "node:http"
import * as https from "node:https"
import * as path from "node:path"
import WebSocket, { WebSocketServer } from "ws"
import { decodeSteps, keptInLink, servable } from "../src/web.ts"
import { makeWorld, type World, type LiveClient, type Device } from "./helpers/world.ts"

/** A port of the server's that is another one than the settings' usual. */
const OWN_PORT = 50_917

describe("web pieces on their own", { timeout: 120_000 }, () => {
  test("CS-27: what a link may serve", () => {
    assert.equal(servable(["index.html"], "folder"), true)
    assert.equal(servable(["assets", "app.js"], "folder"), true)
    for (const bad of [[".env"], [".git", "config"], ["a", ".hidden", "b"], ["id_rsa"], ["server.key"], [".ssh", "x"], [".."], ["a", ""]]) assert.equal(servable(bad, "folder"), false, bad.join("/"))
    assert.equal(servable(["node_modules", ".vite", "deps", "react.js"], "site"), true)
    for (const bad of [[".env"], [".git", "HEAD"], ["x", ".env.local"], ["quinces.pem"]]) assert.equal(servable(bad, "site"), false, bad.join("/"))
  })

  test("paths are decoded once; encoded slashes and NULs are refused", () => {
    assert.deepEqual(decodeSteps("/a%20b/c.html"), ["a b", "c.html"])
    assert.equal(decodeSteps("/a%2F..%2F..%2Fetc"), null)
    assert.equal(decodeSteps("/a%00"), null)
    assert.equal(decodeSteps("/%E0%A4%A"), null)
  })

  test("a site's redirects to itself stay inside the link", () => {
    assert.equal(keptInLink("/login?next=1", 5173, "wl_x"), "/w/wl_x/login?next=1")
    assert.equal(keptInLink("http://localhost:5173/a", 5173, "wl_x"), "/w/wl_x/a")
    assert.equal(keptInLink("http://[::1]:5173/a?b=1#c", 5173, "wl_x"), "/w/wl_x/a?b=1#c")
    for (const other of ["https://example.com/", "//example.com/a", "http://localhost:5174/", "next.html", "?page=2", "mailto:priya@quaver.example"]) assert.equal(keptInLink(other, 5173, "wl_x"), other)
  })
})

describe("web links through the way in and the second port", { timeout: 120_000 }, () => {
  let w: World
  let app: LiveClient
  let site: http.Server
  let sitePort: number
  let seen: http.IncomingHttpHeaders[] = []
  let wss: WebSocketServer
  let wsHeaders: http.IncomingHttpHeaders | undefined
  let pages: string
  let left = (): void => {}
  before(async () => {
    w = await makeWorld({ web: true, ownPorts: [OWN_PORT] })
    app = await w.live()
    pages = path.join(w.projects, "orchard", "site")
    await fsp.mkdir(path.join(pages, "assets"), { recursive: true })
    await fsp.mkdir(path.join(pages, ".git"), { recursive: true })
    await fsp.writeFile(path.join(pages, "index.html"), "<h1>Orchard</h1>")
    await fsp.writeFile(path.join(pages, "assets", "app.js"), "console.log(1)")
    await fsp.writeFile(path.join(pages, ".env"), "GATE_CODE=four plums and a pear")
    await fsp.writeFile(path.join(pages, ".git", "config"), "[core]")
    await fsp.writeFile(path.join(pages, "server.pem"), "-----BEGIN PRIVATE KEY-----")
    await fsp.symlink(path.join(w.projects, "orchard", "outside.txt"), path.join(pages, "leak.txt"))
    await fsp.writeFile(path.join(w.projects, "orchard", "outside.txt"), "not in the link's folder")
    site = http.createServer((req, res) => {
      seen.push(req.headers)
      if (req.url === "/strict") {
        res.writeHead(200, { "content-security-policy": "script-src 'self'", "permissions-policy": "geolocation=(self), camera=()" })
        return res.end()
      }
      if (req.url === "/news") {
        // As a page is kept up to date: it goes on until the page is left.
        res.writeHead(200, { "content-type": "text/event-stream" })
        res.write("data: ripe\n\n")
        return void res.on("close", () => left())
      }
      if (req.url === "/go") {
        res.writeHead(302, { location: "/landing" })
        return res.end()
      }
      res.writeHead(200, { "content-type": "text/plain", "set-cookie": "session=from-site; Path=/" })
      res.end(`site ${req.url}`)
    })
    wss = new WebSocketServer({ server: site })
    wss.on("connection", (s, req) => {
      wsHeaders = req.headers
      s.on("message", (m) => s.send(`echo ${m}`))
    })
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", () => r()))
    sitePort = (site.address() as { port: number }).port
  })
  after(async () => {
    for (const s of wss.clients) s.terminate()
    site.closeAllConnections()
    await new Promise<void>((r) => site.close(() => r()))
    await w.close()
  })

  const fetchWeb = (url: string, o: { device?: Device | null; headers?: Record<string, string> } = {}) => {
    const u = new URL(url)
    const dev = o.device === undefined ? w.devices[0]! : o.device
    return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = https.request({
        host: u.hostname, port: Number(u.port), path: u.pathname + u.search, method: "GET", agent: false, rejectUnauthorized: false,
        ...(dev ? { key: dev.keyPem, cert: dev.certificateText } : {}),
        headers: o.headers ?? {},
      }, (res) => {
        let body = ""
        res.setEncoding("utf8")
        res.on("data", (c) => (body += c))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      })
      req.on("error", reject)
      req.end()
    })
  }

  test("PROTOCOL §6.9, CS-37: any browser is told to refuse what the phone's viewer refuses, by a folder, a site and what isn't there; a site's own rules stay beside it", async () => {
    const plainHttp = /default-src 'self' https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'self' https:$/
    const folder = await app.ask("web.open", { target: { kind: "folder", path: pages } })
    const site = await app.ask("web.open", { target: { kind: "site", port: sitePort } })
    assert.ok(folder.ok && site.ok)
    for (const url of [folder.ok.url, `${folder.ok.url}nothing.html`, site.ok.url]) {
      const r = await fetchWeb(url)
      assert.match(String(r.headers["content-security-policy"]), plainHttp)
      assert.equal(r.headers["permissions-policy"], "geolocation=()")
    }
    const strict = await fetchWeb(`${site.ok.url}strict`)
    assert.match(String(strict.headers["content-security-policy"]), /^script-src 'self', default-src 'self' https:/)
    assert.equal(strict.headers["permissions-policy"], "geolocation=(self), camera=(), geolocation=()", "the last one counts")
  })

  test("CS-27: a folder link serves its pages for three hours", async () => {
    const a = await app.ask("web.open", { target: { kind: "folder", path: pages } })
    assert.ok(a.ok, JSON.stringify(a))
    assert.match(a.ok.url, new RegExp(`^https://127\\.0\\.0\\.1:${w.piece.web!.port}/w/wl_[A-Za-z0-9_-]+/$`))
    assert.equal(a.ok.expiresAt, w.clock.now() + 3 * 3600_000)
    const index = await fetchWeb(a.ok.url)
    assert.equal(index.status, 200)
    assert.equal(index.body, "<h1>Orchard</h1>")
    assert.match(String(index.headers["content-type"]), /^text\/html/)
    const js = await fetchWeb(`${a.ok.url}assets/app.js`)
    assert.equal(js.body, "console.log(1)")
    // A page's own absolute path is found through its Referer on this port.
    const abs = await fetchWeb(a.ok.url.replace(/\/w\/[^/]+\/$/, "/assets/app.js"), { headers: { referer: a.ok.url } })
    assert.equal(abs.body, "console.log(1)")
  })

  test("CS-27, CS-40: nothing hidden, secret or outside the folder is served", async () => {
    const a = await app.ask("web.open", { target: { kind: "folder", path: pages } })
    for (const p of ["%2e%2e/outside.txt", "../outside.txt", ".env", ".git/config", "assets%2F..%2F..%2Foutside.txt", "assets/../../outside.txt", "leak.txt", "server.pem"]) {
      const r = await fetchWeb(`${a.ok.url}${p}`)
      assert.ok(r.status === 404 || r.status === 400, `${p} ${r.status}`)
      assert.ok(!r.body.includes("secret") && !r.body.includes("not in the link") && !r.body.includes("PRIVATE"), p)
    }
  })

  test("CS-27: never a home folder or anything above it; nothing outside; a file isn't a folder", async () => {
    const home = await app.ask("web.open", { target: { kind: "folder", path: w.home } })
    assert.equal(home.refused.cause, "forbidden")
    const above = await app.ask("web.open", { target: { kind: "folder", path: path.dirname(w.home) } })
    assert.equal(above.refused.cause, "forbidden")
    const root = await app.ask("web.open", { target: { kind: "folder", path: "/" } })
    assert.equal(root.refused.cause, "forbidden")
    const etc = await app.ask("web.open", { target: { kind: "folder", path: "/etc" } })
    assert.equal(etc.refused.cause, "file_refused")
    const ssh = await app.ask("web.open", { target: { kind: "folder", path: path.join(w.home, ".ssh") } })
    assert.equal(ssh.refused.cause, "file_refused")
    const file = await app.ask("web.open", { target: { kind: "folder", path: path.join(pages, "index.html") } })
    assert.equal(file.refused.file.why, "in_words")
  })

  test("CS-27: Nebrio's own ports, as the settings in force have them, are never a site", async () => {
    for (const port of [OWN_PORT, w.port, w.piece.web!.port!]) {
      const a = await app.ask("web.open", { target: { kind: "site", port } })
      assert.equal(a.refused?.cause, "forbidden", String(port))
    }
  })

  test("CS-27: a site is proxied without the device's cookies or credentials, and its cookies don't come back", async () => {
    const a = await app.ask("web.open", { target: { kind: "site", port: sitePort } })
    assert.ok(a.ok)
    seen = []
    const r = await fetchWeb(`${a.ok.url}pears?x=1`, { headers: { cookie: "nebrio=device-cookie", authorization: "Bearer device-secret", "x-forwarded-for": "10.61.0.9", "proxy-authorization": "Basic x" } })
    assert.equal(r.status, 200)
    assert.equal(r.body, "site /pears?x=1")
    assert.equal(r.headers["set-cookie"], undefined)
    const h = seen[0]!
    assert.equal(h.cookie, undefined)
    assert.equal(h.authorization, undefined)
    assert.equal(h["proxy-authorization"], undefined)
    assert.equal(h["x-forwarded-for"], undefined)
    assert.equal(h.host, `localhost:${sitePort}`)
    const red = await fetchWeb(`${a.ok.url}go`)
    assert.equal(red.status, 302)
    assert.match(String(red.headers.location), /^\/w\/wl_[^/]+\/landing$/)
    const env = await fetchWeb(`${a.ok.url}.env`)
    assert.equal(env.status, 404, "a site's hidden or secret files aren't fetched")
  })

  test("CS-27: a site's WebSocket goes through, without the device's credentials", async () => {
    const a = await app.ask("web.open", { target: { kind: "site", port: sitePort } })
    const u = new URL(a.ok.url)
    const d = w.devices[0]!
    const ws = new WebSocket(`wss://${u.host}${u.pathname}hmr`, { key: d.keyPem, cert: d.certificateText, rejectUnauthorized: false, headers: { cookie: "nebrio=1", authorization: "Bearer s" } })
    const reply = await new Promise<string>((resolve, reject) => {
      ws.once("open", () => ws.send("ping"))
      ws.once("message", (m) => resolve(String(m)))
      ws.once("error", reject)
    })
    ws.close()
    assert.equal(reply, "echo ping")
    assert.equal(wsHeaders?.cookie, undefined)
    assert.equal(wsHeaders?.authorization, undefined)
  })

  /** A site's WebSocket through a link of this device; what it says, and when it is over. */
  const socketThrough = async (d: Device, client: LiveClient): Promise<{ ws: WebSocket; over: Promise<void>; echo(text: string): Promise<string> }> => {
    const u = new URL((await client.ask("web.open", { target: { kind: "site", port: sitePort } })).ok.url)
    const ws = new WebSocket(`wss://${u.host}${u.pathname}hmr`, { key: d.keyPem, cert: d.certificateText, rejectUnauthorized: false })
    const over = new Promise<void>((r) => ws.once("close", () => r()))
    await new Promise<void>((r, no) => (ws.once("open", () => r()), ws.once("error", no)))
    return { ws, over, echo: (text) => new Promise((r) => (ws.once("message", (m) => r(String(m))), ws.send(text))) }
  }
  const soon = (what: Promise<void>, says: string): Promise<void> => {
    let t: NodeJS.Timeout
    return Promise.race([what, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error(says)), 3000)))]).finally(() => clearTimeout(t))
  }

  test("a page's WebSocket may be silent for as long as it likes: a site has nothing to say until somebody changes it", async () => {
    // Node's own clock of a silent connection, turned on by hand: what waits a minute has waited it at once.
    const { ws, echo, over } = await socketThrough(w.devices[0]!, app)
    let ended = false
    void over.then(() => (ended = true))
    const handles = (process as unknown as { _getActiveHandles(): unknown[] })._getActiveHandles() as { localPort?: number; timeout?: number; emit(e: string): boolean }[]
    const mine = handles.filter((h) => h.localPort === w.piece.web!.port)
    assert.ok(mine.length > 0)
    for (const h of mine) if (h.timeout) h.emit("timeout")
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(ended, false)
    assert.equal(await echo("leaf"), "echo leaf")
    ws.close()
    await over
  })

  test("CS-27: what a link let through ends with the link, and with the pairing of its device", async () => {
    const mine = await w.addDevice("Orchard tablet")
    const c = await w.live(mine)
    const first = await socketThrough(mine, c)
    assert.equal(await first.echo("leaf"), "echo leaf")
    await w.storage.devices.remove(mine.deviceId)
    await soon(first.over, "the device isn't paired any more, and its WebSocket goes on")
  })

  test("a page that is left isn't fetched on: the site hears that nobody listens any more", async () => {
    const heard = new Promise<void>((r) => (left = r))
    const u = new URL((await app.ask("web.open", { target: { kind: "site", port: sitePort } })).ok.url)
    const d = w.devices[0]!
    await new Promise<void>((r, no) => {
      const req = https.get({ host: u.hostname, port: u.port, path: `${u.pathname}news`, agent: false, rejectUnauthorized: false, key: d.keyPem, cert: d.certificateText }, (res) => res.once("data", () => (res.destroy(), r())))
      req.on("error", no)
    })
    await soon(heard, "the site still sends")
  })

  test("CS-27: only the device the link was made for; not without a certificate; not after removal", async () => {
    const a = await app.ask("web.open", { target: { kind: "folder", path: pages } })
    const other = await w.addDevice("Tablet")
    assert.equal((await fetchWeb(a.ok.url, { device: other })).status, 403)
    assert.equal((await fetchWeb(a.ok.url, { device: null })).status, 403)
    const mine = await w.addDevice("Leaving")
    const c = await w.live(mine)
    const b = await c.ask("web.open", { target: { kind: "folder", path: pages } })
    assert.equal((await fetchWeb(b.ok.url, { device: mine })).status, 200)
    await w.storage.devices.remove(mine.deviceId)
    assert.equal((await fetchWeb(b.ok.url, { device: mine })).status, 403)
    assert.equal((await fetchWeb(`https://127.0.0.1:${w.piece.web!.port}/w/wl_not-a-real-token-at-all/`)).status, 404)
  })

  test("CS-27: after three hours the link has run out, and the page says how to get one that works", async () => {
    const a = await app.ask("web.open", { target: { kind: "folder", path: pages } })
    w.clock.advance(3 * 3600_000 + 1)
    const r = await fetchWeb(a.ok.url)
    assert.equal(r.status, 404)
    assert.match(r.body, /last 3 hours.*open the page once more/s)
  })
})

describe("web links off", { timeout: 120_000 }, () => {
  test("web.open answers feature_off when the second port isn't on", async () => {
    const w = await makeWorld()
    try {
      const app = await w.live()
      const a = await app.ask("web.open", { target: { kind: "site", port: 5173 } })
      assert.equal(a.refused.cause, "feature_off")
    } finally {
      await w.close()
    }
  })
})
