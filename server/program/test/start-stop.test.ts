/** A server's start and its end: what happens once, what a start that fails leaves, that a stop ends (DESIGN §11.4; SAFETY CS-21). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { findProjectsFolders } from "../src/projects.ts"
import { startServer } from "../src/server.ts"
import { claudeStandIn, freePort, makeWorld, serverOptions, WORK, type World } from "./kit/scratch.ts"

const logOf = (w: World): string => fs.readFileSync(path.join(w.state, "log", "nebrio-host.log"), "utf8")

test("the first start happens once: after a restart no first_start and fresh=no; the projects folder and the way in stay as the first start chose, even when the computer looks different", async () => {
  const w = makeWorld()
  // The first start: in a container (the way in starts off), no projects folder given (chosen: the one that is there).
  const first = serverOptions(w, { projectsFolder: undefined, machine: { kind: "container", publicAddress: false, battery: false }, ports: { wayIn: await freePort(), hooks: 0, web: null } })
  let r = await startServer(first)
  try {
    assert.ok(r.ok)
    assert.equal(r.server.storage.settings.get().projectsFolder, path.join(w.home, "projects"))
    assert.equal(r.server.storage.settings.get().phoneWayIn, false)
    await r.server.stop()
    assert.ok(fs.existsSync(path.join(w.state, "settings.json")), "what the first start chose is kept at once")
    // Meanwhile somebody has begun to work in a folder that would be chosen now (LISTS 12), and the computer looks like an ordinary Linux machine.
    const orchard = path.join(w.home, "PycharmProjects")
    fs.mkdirSync(path.join(orchard, "graft-calendar", ".git"), { recursive: true })
    assert.equal(findProjectsFolders({ home: w.home, env: {}, claudeConfigDir: path.join(w.home, ".claude"), now: Date.now() }).folders[0], orchard)
    r = await startServer({ ...first, machine: { kind: "linux", publicAddress: false, battery: false } })
    assert.ok(r.ok)
    assert.equal(r.server.storage.settings.get().projectsFolder, path.join(w.home, "projects"))
    assert.equal(r.server.storage.settings.get().phoneWayIn, false)
    assert.equal(r.server.storage.settings.get().phoneWayInOffBecause, "container")
    await r.server.upkeep.logs.flushed()
    const lines = logOf(w).split("\n")
    assert.equal(lines.filter((l) => / first_start /.test(l)).length, 1, "first_start once")
    const started = lines.filter((l) => / server_started /.test(l))
    assert.equal(started.length, 2)
    assert.match(started[0]!, /fresh=yes/)
    assert.match(started[1]!, /fresh=no/)
    assert.ok(!lines.some((l) => /addresses_changed/.test(l)), "no start says that the addresses changed")
  } finally {
    if (r.ok) await r.server.stop()
    w.done()
  }
})

test("nothing at start is written or said twice: upkeep_started once, and a way in that can't start is told to the owner once", async () => {
  const w = makeWorld()
  const blocker = net.createServer()
  await new Promise<void>((res) => blocker.listen(0, "127.0.0.1", res))
  const taken = (blocker.address() as net.AddressInfo).port
  let r: Awaited<ReturnType<typeof startServer>> | undefined
  try {
    r = await startServer(serverOptions(w, { programs: { claude: claudeStandIn(w), codex: null }, ports: { wayIn: taken, hooks: 0, web: null } }))
    assert.ok(r.ok)
    await r.server.upkeep.logs.flushed()
    const lines = logOf(w).split("\n").filter(Boolean).map((l) => l.replace(/^\S+ /, ""))
    assert.equal(lines.filter((l) => l.startsWith("upkeep_started ")).length, 1, lines.join("\n"))
    // No line at start is written twice. (Docker is looked at for each kind of image, and each look that failed is a line of its own.)
    const seen = new Map<string, number>()
    for (const l of lines.filter((l) => !l.startsWith("sealed.docker_failed "))) seen.set(l, (seen.get(l) ?? 0) + 1)
    const twice = [...seen].filter(([, n]) => n > 1).map(([l]) => l)
    assert.deepEqual(twice, [], `written twice: ${twice.join(" | ")}`)
    // The way in's failure: one notice, from the way in itself.
    const notices = r.server.notices.list().filter((n) => n.kind === "way_in_failed")
    assert.equal(notices.length, 1, JSON.stringify(notices))
    assert.equal(r.server.status().parts.way_in.state, "failed")
  } finally {
    if (r?.ok) await r.server.stop()
    blocker.close()
    w.done()
  }
})

test("a server whose start fails leaves nothing open, and one that is stopped with a phone and a command still connected ends too", async () => {
  const taken = net.createServer()
  await new Promise<void>((r) => taken.listen(0, "127.0.0.1", () => r()))
  const port = (taken.address() as net.AddressInfo).port
  const run = (script: string): Promise<{ code: number | null; out: string }> =>
    new Promise((done) => {
      const p = spawn(process.execPath, ["--input-type=module-typescript", "-e", script], { cwd: WORK, stdio: ["ignore", "pipe", "pipe"] })
      let out = ""
      p.stdout.on("data", (d) => (out += d))
      p.stderr.on("data", (d) => (out += d))
      // Its own end, not one given to it: a program that goes on is what is looked for.
      const t = setTimeout(() => p.kill("SIGKILL"), 40_000)
      p.once("close", (code) => (clearTimeout(t), done({ code, out })))
    })
  const at = (f: string): string => JSON.stringify(path.join(WORK, f))
  try {
    const failed = await run(`
      import { makeWorld, serverOptions } from ${at("test/kit/scratch.ts")}
      import { startServer } from ${at("src/server.ts")}
      const w = makeWorld()
      const o = serverOptions(w)
      const r = await startServer({ ...o, ports: { ...o.ports, hooks: ${port}, wayIn: ${port} } }).catch((e) => ({ ok: false, says: String(e) }))
      console.log("STARTED", r.ok)
      if (r.ok) await r.server.stop()
      w.done()
    `)
    assert.equal(failed.code, 0, failed.out)
    const stopped = await run(`
      import { makeWorld, startTestServer } from ${at("test/kit/scratch.ts")}
      import { pairedAndLive } from ${at("test/kit/flow.ts")}
      import net from "node:net"
      const w = makeWorld()
      const s = await startTestServer(w)
      const { live } = await pairedAndLive(s)
      const c = net.connect(s.lies.commandSocket)
      await new Promise((r) => c.once("connect", r))
      c.on("error", () => {})
      await s.stop()
      console.log("STOPPED", live.snapshot !== undefined)
      w.done()
    `)
    assert.equal(stopped.code, 0, stopped.out)
    assert.match(stopped.out, /STOPPED true/)
  } finally {
    await new Promise<void>((r) => taken.close(() => r()))
  }
})
