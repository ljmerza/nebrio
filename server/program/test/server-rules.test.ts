import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import dgram from "node:dgram"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import tls from "node:tls"
import { detectInstall } from "../../upkeep/src/index.ts"
import { PORT_AGAIN_MS } from "../src/numbers.ts"
import { startServer, systemTimer, type RunningServer, type ServerOptions } from "../src/server.ts"
import { authed, connect, request } from "./kit/device.ts"
import { askYes, pairedAndLive, stateOf, until, wayInPort } from "./kit/flow.ts"
import { claudeStandIn, endAllTerminals, freePort, makeWorld, serverOptions, standInProcesses, WORK } from "./kit/scratch.ts"
import { runCli } from "../src/cli.ts"
import { fakeIo } from "./kit/cli-io.ts"

type Timer = NonNullable<ServerOptions["timer"]>

test("CS-20: a fresh install in a container starts with the way in off and says why; turned off with a phone connected, it closes 4310 at once", async () => {
  const w = makeWorld()
  try {
    const r = await startServer(serverOptions(w, { machine: { kind: "container", publicAddress: false, battery: false }, ports: { wayIn: await freePort(), hooks: 0, web: null } }))
    assert.ok(r.ok)
    const s = r.ok ? r.server : null!
    assert.equal(s.storage.settings.get().phoneWayIn, false)
    assert.equal(s.storage.settings.get().phoneWayInOffBecause, "container")
    assert.equal(s.wayIn.status().kind, "off")
    assert.match(s.status().parts.way_in.says!, /container/)
    const c = fakeIo(w)
    await runCli(["status"], c.io)
    assert.match(c.text(), /the way in is off: this server runs in a container/)
    await s.stop()
  } finally {
    w.done()
  }

  const w2 = makeWorld()
  try {
    const port0 = await freePort()
    const r = await startServer(serverOptions(w2, { ports: { wayIn: port0, hooks: 0, web: null } }))
    const s = r.ok ? r.server : null!
    assert.equal(s.storage.settings.get().phoneWayIn, true, "a computer at home starts with the way in on")
    const { live } = await pairedAndLive(s)
    const port = wayInPort(s)
    const c = fakeIo(w2)
    assert.equal(await runCli(["way-in", "off"], c.io), 0)
    assert.equal(await live.closed, 4310)
    assert.match(c.text(), /way in is off/)
    await assert.rejects(() => request({ port, fingerprint: "0".repeat(64), method: "GET", path: "/v1/hello" }), "nothing listens any more")
    // It stays off across a restart.
    await s.stop()
    const again = await startServer(serverOptions(w2, { ports: { wayIn: port0, hooks: 0, web: null } }))
    assert.ok(again.ok && again.server.wayIn.status().kind === "off")
    if (again.ok) await again.server.stop()
  } finally {
    w2.done()
  }
})

test("CS-21: with the way in's port taken and the hooks' too, the server runs and its status says what couldn't start", async () => {
  const w = makeWorld()
  const busy = net.createServer()
  const busy2 = net.createServer()
  await new Promise<void>((r) => busy.listen(0, "127.0.0.1", r))
  await new Promise<void>((r) => busy2.listen(0, "127.0.0.1", r))
  const taken = (busy.address() as net.AddressInfo).port
  // What is tried again every half minute, here every 50 ms.
  const soon: Timer = { after: (ms, fn) => systemTimer.after(ms === PORT_AGAIN_MS ? 50 : ms, fn) }
  const taken2 = (busy2.address() as net.AddressInfo).port
  let s: RunningServer | null = null
  try {
    const r = await startServer(serverOptions(w, { ports: { wayIn: taken, hooks: taken2, web: null }, timer: soon }))
    assert.ok(r.ok, "the server starts")
    if (!r.ok) return
    s = r.server
    const server = s
    const st = server.status()
    assert.deepEqual(st.wayIn, { kind: "failed", port: taken, why: "port_in_use" })
    assert.equal(st.parts.way_in.state, "failed")
    assert.equal(st.parts.hooks.state, "failed")
    for (const p of ["accounts", "files", "owner_socket", "starts", "upkeep", "watcher"] as const) assert.equal(st.parts[p].state, "running", p)
    assert.ok(server.notices.list().some((n) => n.kind === "way_in_failed"))
    assert.ok(server.notices.list().some((n) => n.kind === "hooks_failed"))
    const c = fakeIo(w)
    assert.equal(await runCli(["status"], c.io), 0)
    assert.match(c.text(), new RegExp(`the way in for phones couldn't start: port ${taken} is in use`))
    assert.match(c.text(), /a part couldn't start: The port for/)
    // Once the ports are free it takes them by itself, and never others.
    busy.close()
    busy2.close()
    await until(() => server.status().wayIn.kind === "on" && server.status().hooksPort !== null, "both ports")
    assert.deepEqual([server.status().wayIn, server.status().hooksPort, server.status().parts.hooks.state], [{ kind: "on", port: taken }, taken2, "running"])
  } finally {
    await s?.stop()
    busy.close()
    busy2.close()
    w.done()
  }
})

test("CS-22: without a device certificate only hello, pairing, the certificate exchange and the app file; every other path is 401 before its body is read", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w))
  const s = r.ok ? r.server : null!
  try {
    const port = wayInPort(s)
    const fp = s.wayIn.facts().identity!.fingerprint
    assert.equal((await request({ port, fingerprint: fp, method: "GET", path: "/v1/hello" })).status, 200)
    for (const [method, p] of [["GET", "/v1/live"], ["GET", "/v1/files/content?path=%2Fetc%2Fpasswd"], ["PUT", "/v1/uploads/up-1"], ["HEAD", "/v1/uploads/up-1"], ["POST", "/v1/app-logs"], ["GET", "/v1/view/t-1"], ["GET", "/v1/terminal"], ["GET", "/v1/anything"], ["POST", "/admin"]] as const) {
      const a = await request({ port, fingerprint: fp, method, path: p })
      assert.equal(a.status, 401, `${method} ${p}`)
      if (method !== "HEAD") assert.equal(a.json().cause, "certificate_needed")
    }
    // A body that never comes isn't waited for: the answer comes at once.
    const answer = await new Promise<string>((resolve, reject) => {
      const sock = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () => {
        sock.write("PUT /v1/uploads/up-2 HTTP/1.1\r\nHost: x\r\nContent-Length: 30000000\r\n\r\nonly a little")
      })
      let got = ""
      sock.on("data", (d) => {
        got += d.toString()
        if (got.includes("\r\n\r\n")) {
          sock.destroy()
          resolve(got)
        }
      })
      sock.on("error", reject)
      setTimeout(() => reject(new Error("no answer: the body was waited for")), 3000)
    })
    assert.match(answer, /^HTTP\/1\.1 401/)
  } finally {
    await s.stop()
    w.done()
  }
})

test("CS-23: what only the owner may do can't be asked for on the port, not by a paired device either; it goes through sockets that are 0600 in a 0700 folder", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w))
  const s = r.ok ? r.server : null!
  try {
    const { phone, live } = await pairedAndLive(s)
    for (const p of ["/admin", "/owner", "/v1/admin", "/v1/devices", "/v1/hooks", "/v1/log", "/v1/notices", "/v1/owner", "/v1/join/show", "/v1/reset_pairing", "/v1/status", "/v1/stop", "/v1/update", "/v1/way_in"]) {
      for (const method of ["GET", "POST"]) {
        const a = await authed(phone, method, p, method === "POST" ? "{}" : undefined)
        assert.ok(a.status === 404 || a.status === 501 || a.status === 405, `${method} ${p}: ${a.status}`)
      }
    }
    for (const sock of [s.lies.wayInSocket, s.lies.commandSocket]) {
      assert.equal(fs.statSync(sock).mode & 0o777, 0o600, sock)
      assert.equal(fs.statSync(path.dirname(sock)).mode & 0o777, 0o700)
    }
    live.close()
  } finally {
    await s.stop()
    w.done()
  }
})

test("CS-28: the server announces itself nowhere and connects out only to loopback (hooks, its own berths); no multicast, no mDNS", async () => {
  const w = makeWorld()
  const out: string[] = []
  const realConnect = net.Socket.prototype.connect
  const realDgram = dgram.createSocket
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const o = args[0] as { path?: string; host?: string; port?: number } | number | string
    if (typeof o === "object" && o && "path" in o && o.path) out.push(`unix:${o.path}`)
    else if (typeof o === "object" && o) out.push(`tcp:${o.host ?? "localhost"}:${o.port}`)
    else if (typeof o === "string") out.push(`unix:${o}`)
    else out.push(`tcp:${String(args[1] ?? "localhost")}:${String(o)}`)
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args)
  } as typeof net.Socket.prototype.connect
  ;(dgram as { createSocket: unknown }).createSocket = (...a: unknown[]) => {
    out.push("udp")
    return (realDgram as (...x: unknown[]) => dgram.Socket)(...a)
  }
  let s: Awaited<ReturnType<typeof startServer>> | null = null
  try {
    s = await startServer(serverOptions(w, { programs: { claude: claudeStandIn(w), codex: null }, computer: standInProcesses() }))
    assert.ok(s.ok)
    const server = s.ok ? s.server : null!
    const { live } = await pairedAndLive(server)
    const folder = path.join(w.home, "projects", "quiet")
    fs.mkdirSync(folder)
    const started = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
    assert.ok(started.ok)
    await live.ask("message.send", { sessionId: started.ok.sessionId, messageId: "m-q", text: "hello", attachments: [] })
    await new Promise((r) => setTimeout(r, 1500))
    live.close()
  } finally {
    net.Socket.prototype.connect = realConnect
    ;(dgram as { createSocket: unknown }).createSocket = realDgram
    if (s?.ok) await s.server.stop()
    await endAllTerminals(w.state)
    w.done()
  }
  assert.ok(!out.includes("udp"), "no datagram socket: no mDNS, SSDP or any announcement")
  for (const o of out) assert.ok(o.startsWith("unix:") || /^tcp:(127\.0\.0\.1|localhost|::1):/.test(o), `an outgoing connection to ${o}`)
  // And nothing in this program's code could announce: no datagram sockets, no multicast, no mDNS libraries.
  for (const f of fs.readdirSync(path.join(WORK, "src"))) {
    const text = fs.readFileSync(path.join(WORK, "src", f), "utf8")
    assert.ok(!/node:dgram|addMembership|mdns|bonjour|ssdp|multicast-dns/i.test(text), f)
  }
})

test("C-36: the server updates itself with two sessions working: phones close 4110, the sessions run on in their terminals, the new version says last {from, to, at} and a new startedAt", async () => {
  const w = makeWorld()
  const root = path.join(w.dir, "install")
  fs.mkdirSync(root, { recursive: true })
  const service = { NEBRIO_SERVICE: "1" }
  // Fixed ports, as a real install has: the phone comes back to the same port, the sessions' hooks reach the new server.
  const ports = { wayIn: await freePort(), hooks: await freePort(), web: null }
  const opts = (version: string) =>
    serverOptions(w, {
      programs: { claude: claudeStandIn(w), codex: null },
      computer: standInProcesses(),
      version,
      ports,
      install: detectInstall({ root, version, restart: ["/usr/bin/systemctl", "--user", "restart", "nebrio-host.service"], platform: "linux", env: service, exists: () => false }),
    })
  let r = await startServer(opts("1.0.0"))
  let s = r.ok ? r.server : null!
  try {
    const { phone, live } = await pairedAndLive(s)
    const sessions: string[] = []
    for (const name of ["a", "b"]) {
      const folder = path.join(w.home, "projects", name)
      fs.mkdirSync(folder)
      const st = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
      assert.ok(st.ok, JSON.stringify(st))
      sessions.push(st.ok.sessionId)
      await live.wait((f) => f.type === "session_changed" && f.session.id === st.ok.sessionId && f.session.place === "own_terminal", 20_000, true)
    }
    for (const sid of sessions) {
      const sent = await live.ask("message.send", { sessionId: sid, messageId: `m-${sid}`, text: "slow work please", attachments: [] })
      assert.ok(["typed", "agent_queue"].includes(sent.ok?.delivered), JSON.stringify(sent))
    }
    await until(() => sessions.every((sid) => stateOf(s, sid) === "under_way"), "both sessions working")
    const startedBefore = live.snapshot.server.startedAt
    const pids = sessions.map((sid) => s.terminals.tracker(s.watcher.get(sid)!.terminalId!)!.client.info.pid!)

    // What the self-update does once 1.1.0 is unpacked and `current` switched: it records the update in flight and
    // asks the host to restart (restartNow: stop with 4110; the service starts the new version).
    await s.storage.selfUpdate.update((x) => void (x.inFlight = { from: "1.0.0", to: "1.1.0", startedAt: Date.now(), previousInstall: path.join(root, "1.0.0") }))
    await s.stop(4110)
    assert.equal(await live.closed, 4110)
    await new Promise((r2) => setTimeout(r2, 300))
    for (const pid of pids) assert.ok(process.kill(pid, 0), "the sessions' agents run on")

    r = await startServer(opts("1.1.0"))
    s = r.ok ? r.server : null!
    const again = await connect(phone)
    assert.equal(again.snapshot.server.version, "1.1.0")
    assert.ok(again.snapshot.server.startedAt > startedBefore)
    const last = again.snapshot.serverUpdate?.last ?? (await again.wait((f) => f.type === "server_update_changed" && f.update?.last, 10_000, true)).update.last
    assert.equal(last.from, "1.0.0")
    assert.equal(last.to, "1.1.0")
    assert.equal(typeof last.at, "number")
    assert.ok(fs.existsSync(path.join(w.state, "self-update", "shown-1.1.0")), "the guard is told the new version answers")
    assert.ok(s.notices.list().some((n) => n.kind === "self_update_done" && /1\.0\.0 to 1\.1\.0/.test(n.words)))
    for (const sid of sessions) await until(() => s.watcher.get(sid)?.summary.place === "own_terminal", `session ${sid} found again`)
    // The turns that were running when the server went finish, and their replies are kept.
    for (const sid of sessions) await until(() => stateOf(s, sid) === "at_rest", `session ${sid} finished its turn`, 30_000)
    again.close()
  } finally {
    await s.stop()
    await endAllTerminals(w.state)
    w.done()
  }
})

test("C-38: a server in a container can't update itself, says how to instead, and refuses switching it on; the way in starts off", async () => {
  const w = makeWorld()
  const install = detectInstall({ root: "/app", version: "1.0.0", restart: ["/bin/true"], platform: "linux", env: {}, exists: (p) => p === "/.dockerenv" })
  assert.equal(install.kind, "unavailable")
  const r = await startServer(serverOptions(w, { machine: { kind: "container", publicAddress: false, battery: false }, install, ports: { wayIn: await freePort(), hooks: 0, web: null } }))
  const s = r.ok ? r.server : null!
  try {
    assert.equal(s.status().install.why, "container")
    // The way in is off in a container (CS-20); the owner turns it on to pair from the same network.
    const c = fakeIo(w)
    assert.equal(await runCli(["way-in", "on"], c.io), 0)
    assert.equal(await runCli(["way-in", "address", "192.168.214.10:6327"], c.io), 0)
    const { live } = await pairedAndLive(s)
    assert.equal(live.snapshot.server.machine, "container")
    assert.equal(live.snapshot.server.can.maySleep, false)
    assert.deepEqual(live.snapshot.serverUpdate.switch, { available: false, why: "container", howToUpdate: install.kind === "unavailable" ? install.howToUpdate : "" })
    const on = await live.ask("settings.change", { setting: "self_update", on: true })
    assert.equal(on.refused?.cause, "machine_cannot")
    const u = fakeIo(w)
    assert.notEqual(await runCli(["self-update", "on"], u.io), 0)
    assert.match(u.text(), /docker compose build --pull --no-cache && docker compose up -d/)
    live.close()
  } finally {
    await s.stop()
    w.done()
  }
})
