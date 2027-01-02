/** The three ports of a server (PROTOCOL §11.10, STORAGE §2.8; SAFETY TS-147): which row setup takes, what keeps it, and what happens without one. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { portFree } from "../src/host.ts"
import { whoHolds } from "../src/port-holder.ts"
import { keptRow, programFile, readRow, rowAt } from "../src/port-row.ts"
import { startServer } from "../src/server.ts"
import { madeUpComputer, type Computer } from "./kit/computer.ts"
import { connect } from "./kit/device.ts"
import { pairThroughOwner } from "./kit/flow.ts"
import { hookFor } from "./kit/helper-call.ts"
import { freePort, makeWorld, serverOptions, type World } from "./kit/scratch.ts"

async function on(f: (w: World, c: Computer) => Promise<void>, o: Parameters<typeof madeUpComputer>[1] = {}): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w, o)
  try {
    await f(w, c)
  } finally {
    await c.stop()
    w.done()
  }
}
const taken = (c: Computer, ports: number[], by: string | null = null): void => {
  c.host.portFree = async (p) => !ports.includes(p)
  c.host.portHolder = async () => by
}
const rowOf = (c: Computer): number[] => {
  const r = readRow(c.state)
  return r.state === "ok" ? Object.values(r.row) : []
}

test("setup takes the first row that is wholly free, writes it down, prints it, and names the two a firewall lets through; another run and another state of the ports change nothing", () =>
  on(async (_w, c) => {
    taken(c, [6329, 6330])
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(rowOf(c), [6333, 6334, 6335])
    assert.equal(fs.statSync(programFile(c.state)).mode & 0o777, 0o600)
    assert.match(r.out, /on the ports 6333, 6334 and 6335\. A firewall has to let 6333 \(apps\) and 6334 \(web links\) through\./)
    const was = fs.readFileSync(programFile(c.state), "utf8")
    // Its own server has them now, and the first row is free again.
    taken(c, [6333, 6334, 6335])
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    assert.equal(fs.readFileSync(programFile(c.state), "utf8"), was)
  }))

test("none of the ten rows free: setup stops, changes nothing and names --port; one that is taken is named with who has it, as far as the system says", () =>
  on(async (_w, c) => {
    taken(c, Array.from({ length: 10 }, (_, i) => 6328 + 3 * i), "a program of the user tilia")
    const r = await c.run(["setup", "--yes"])
    assert.equal(r.code, 1)
    assert.match(r.err, /None of the 10 rows of three ports from 6327 to 6356 is free\. .*nebrio setup --port <first>/)
    assert.ok(!fs.existsSync(c.state))
    const one = await c.run(["setup", "--yes", "--port", "6330"])
    assert.equal(one.code, 1)
    assert.match(one.err, /Port 6331 is in use by a program of the user tilia\./)
    for (const p of ["-1", "65534", "80", "x"]) assert.equal((await c.run(["setup", "--port", p])).code, 64, p)
    assert.equal((await c.run(["setup", "--yes", "--port", "7001"])).code, 0)
    assert.deepEqual(rowOf(c), [7001, 7002, 7003])
  }))

test("TS-147: two users of one computer: a row for each, a hook of the one means nothing to the other, a phone paired with both has two computers", () =>
  on((w1, first) =>
    on(async (w2, second) => {
      assert.equal((await first.run(["setup", "--yes"])).code, 0)
      taken(second, rowOf(first), "a program of the user tilia")
      assert.equal((await second.run(["setup", "--yes"])).code, 0)
      assert.deepEqual([rowOf(first), rowOf(second)], [[6327, 6328, 6329], [6330, 6331, 6332]])
      const [a, b] = [first.server()!, second.server()!]
      const hookOf = (s: typeof a) => {
        const { url, headers } = hookFor({ s } as never, "Stop")
        return { url: new URL(url), headers }
      }
      const { url: its, headers } = hookOf(b)
      const body = JSON.stringify({ hook_event_name: "Notification", session_id: "0b1f6a52-0d8e-4a55-9a53-0d6f3a6b9a10", cwd: w2.home, message: "made up" })
      const send = (u: URL): Promise<Response> => fetch(u, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body })
      assert.equal((await send(its)).ok, true)
      its.port = hookOf(a).url.port
      assert.equal((await send(its)).ok, false, "the first one's port with the second one's key")
      const [p, q] = [await pairThroughOwner(a), await pairThroughOwner(b)]
      assert.notEqual(p.phone.fingerprint, q.phone.fingerprint)
      const [x, y] = [await connect(p.phone), await connect(q.phone)]
      assert.notEqual(x.snapshot.server.serverId, y.snapshot.server.serverId)
      // The ports of whoever else has a Nebrio here are no site of this person's.
      const r = await x.ask("web.open", { target: { kind: "site", port: 6331 } })
      assert.equal(r.refused?.cause, "forbidden", JSON.stringify(r))
      assert.notEqual(w1.runtime, w2.runtime)
    }), { server: { ports: { wayIn: 0, hooks: 0, web: 0 } } }))

test("--port later: what it costs is said before, a device that is connected hears the new address before it is let go, and the server starts again on the new row", async () => {
  const first = await freePort()
  await on(async (_w, c) => {
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    const { phone } = await pairThroughOwner(c.server()!)
    const live = await connect(phone)
    const to = await freePort()
    const was = c.server()
    const r = await c.run(["setup", "--yes", "--port", String(to)])
    assert.equal(r.code, 0, r.out + r.err)
    assert.ok(r.out.indexOf("has to be paired again") < r.out.indexOf("The server is running"), r.out)
    const told = live.frames.filter((f) => f.type === "server_changed")
    assert.ok(told.some((e) => JSON.stringify(e).includes(`"port":${to}`)), JSON.stringify(told))
    assert.deepEqual(rowOf(c), [to, to + 1, to + 2])
    assert.notEqual(c.server(), was)
  }, { server: { ports: { wayIn: first, hooks: 0, web: null } } })
})

test("STORAGE §2.8: a damaged or missing program.json is read from what setup wrote elsewhere: its list, then the hooks' address; never another row", () => {
  const w = makeWorld()
  try {
    fs.mkdirSync(w.state, { recursive: true })
    assert.equal(keptRow(w.state, w.claudeConfigDir), null)
    for (const bad of ["", "{", "{\"format\":1,\"wayInPort\":6327}", JSON.stringify({ format: 1, ports: { apps: 1, webLinks: 1, hooks: 2 }, chosenAt: 1 })]) {
      fs.writeFileSync(programFile(w.state), bad)
      assert.equal(readRow(w.state).state, "damaged", bad)
      assert.equal(keptRow(w.state, w.claudeConfigDir), null)
    }
    fs.writeFileSync(path.join(w.claudeConfigDir, "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "http", url: `http://127.0.0.1:6335/v1/agent-event/Stop` }] }] } }))
    assert.deepEqual(keptRow(w.state, w.claudeConfigDir), rowAt(6333))
    fs.writeFileSync(path.join(w.state, "installed.json"), JSON.stringify({ format: 1, items: [{ kind: "file", path: programFile(w.state), line: "6339 6340 6341", at: 1 }] }))
    assert.deepEqual(keptRow(w.state, w.claudeConfigDir), rowAt(6339))
  } finally {
    w.done()
  }
})

test("nothing says which ports: the server runs and listens on none, says so, and doctor says that setup mends it; setup does", () =>
  on(async (w, c) => {
    const r = await startServer(serverOptions(w, { ports: undefined }))
    assert.ok(r.ok)
    const st = r.server.status()
    assert.deepEqual([st.hooksPort, st.webPort, st.wayIn.kind, st.parts.way_in.state, st.parts.hooks.state, st.parts.watcher.state], [null, null, "off", "failed", "failed", "running"])
    assert.match(st.parts.way_in.says!, /`nebrio setup` mends that/)
    assert.ok(!fs.existsSync(programFile(w.state)))
    const d = JSON.parse((await c.run(["doctor", "--json"])).out)
    const its = d.checks.find((x: { id: string }) => x.id === "ports")
    assert.deepEqual([its.state, its.fix], ["wrong", "nebrio setup"])
    await r.server.stop()
    assert.equal((await c.run(["setup", "--yes"])).code, 0)
    assert.deepEqual(rowOf(c), [6327, 6328, 6329])
  }))

test("who has a port, by the system's own lists: a program of one's own by its name and number, another user's by the user, else nothing", { skip: process.platform !== "linux" }, async () => {
  const w = makeWorld()
  const s = net.createServer()
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
  const { port } = s.address() as net.AddressInfo
  const run = async () => ({ code: 1, out: "" })
  try {
    assert.equal(await portFree(port), false)
    assert.match((await whoHolds(port, { platform: "linux", run }))!, new RegExp(` \\(process ${process.pid}\\)$`))
    fs.writeFileSync(path.join(w.dir, "passwd"), `root:x:0:0::/root:/bin/sh\ntilia:x:${process.getuid!()}:1::/home/tilia:/bin/sh\n`)
    assert.equal(await whoHolds(port, { platform: "linux", run, uid: 4_000_000, passwd: path.join(w.dir, "passwd") }), "a program of the user tilia")
  } finally {
    await new Promise((r) => s.close(r))
    w.done()
  }
  assert.equal(await whoHolds(port, { platform: "linux", run }), null)
  assert.equal(await whoHolds(6327, { platform: "darwin", run: async () => ({ code: 0, out: "p812\ncnode\n" }) }), "node (process 812)")
})
