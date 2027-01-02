/**
 * The key by which `nebrio work` finds its session when the processes don't tell (DESIGN §10.31, PROTOCOL §11.18): one for each berth, in the
 * environment of its agent, known to the server and to one that starts anew, and nowhere else (SAFETY TS-139). The shell's line: `shell-line.test.ts`.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { StateFolder, realDisk, systemClock } from "../../storage/src/index.ts"
import { openTerminalChannel } from "../src/channel.ts"
import { listHeld, sayAgents } from "../src/cli.ts"
import { socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { FrameReader, PROTOCOL, jsonFrame } from "../src/berth/protocol.ts"
import { launchBerth } from "../src/berth/launch.ts"
import { keepBerths } from "../src/berths.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { Fake, it, endBerths, removeDir, tempDir, track, until, mask } from "./helpers.ts"
import { Phone } from "./phone.ts"

const PLAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "plain-agent.ts")
const KEY = /^[a-z2-7]{32}$/

describe("TS-139: the key of each berth", () => {
  let root: string, dir: string
  const servers: TerminalsServer[] = []
  let n = 0
  before(() => {
    root = tempDir("skey")
    fs.chmodSync(root, 0o700)
    dir = path.join(root, "berths")
  })
  after(async () => {
    for (const t of servers) t.stop()
    await endBerths()
    removeDir(root)
  })
  async function serve(): Promise<TerminalsServer> {
    const t = createTerminals({ mask, dir, rescanMs: 100 })
    servers.push(t)
    await t.ready()
    return t
  }
  async function start(t: TerminalsServer): Promise<{ held: HeldTerminal; fake: Fake; key: string; env: Record<string, string> }> {
    const fake = new Fake(root, `k${n++}`)
    const held = await t.start({
      agent: "codex", folder: root, program: process.execPath, args: [PLAIN], lingerMs: 1_000,
      // As where the server itself was started from inside a session.
      baseEnv: { PATH: "/usr/bin:/bin", NEBRIO_SESSION_KEY: "of-another-session", NEBRIO_BERTH: "t-aaaaaaaaaaaa" }, env: { FAKE_CONTROL: fake.socketPath },
    })
    track(t.tracker(held.terminalId)!.client.info)
    const { env } = await fake.waitFor((e) => e.ready === true, 30_000)
    return { held, fake, key: env.NEBRIO_SESSION_KEY, env }
  }

  it("each agent has one of its own in its environment, and the server finds the terminal by it", async () => {
    const t = await serve()
    const a = await start(t), b = await start(t)
    for (const x of [a, b]) {
      assert.match(x.key, KEY)
      assert.equal(x.env.NEBRIO_BERTH, x.held.terminalId)
      assert.equal(t.terminalOfKey(x.key), x.held.terminalId)
    }
    assert.notEqual(a.key, b.key)
    for (const none of ["", "of-another-session", "a".repeat(32), a.key.slice(1), a.held.terminalId]) assert.equal(t.terminalOfKey(none), undefined, none)
  })

  it("a server that starts anew has it from the berth; it is gone when the agent has ended", async () => {
    const first = await serve()
    const { held, fake, key } = await start(first)
    first.stop()
    assert.equal(first.terminalOfKey(key), undefined, "a server that stopped knows none")
    const second = await serve()
    assert.equal(second.terminalOfKey(key), held.terminalId)
    fake.send({ do: "exit", code: 0 })
    await until(() => second.get(held.terminalId)?.ended !== undefined, 30_000, "the end")
    assert.equal(second.terminalOfKey(key), undefined)
  })

  /** What a berth's hello has, as it goes over its socket. */
  function helloTo(id: string, hello: object): Promise<string> {
    return new Promise((resolve, reject) => {
      const s = net.createConnection(socketPath(dir, id))
      const r = new FrameReader()
      s.on("error", reject)
      s.on("connect", () => s.write(jsonFrame({ type: "hello", protocol: PROTOCOL, who: "x", output: false, ...hello })))
      s.on("data", (d) => {
        const f = r.push(d as Buffer)?.[0]
        if (!f) return
        s.destroy()
        resolve(f.body.toString("utf8"))
      })
    })
  }

  it("is given to a server that asks for it, and to no shell and no view", async () => {
    const t = await serve()
    const { held, key } = await start(t)
    assert.ok((await helloTo(held.terminalId, { role: "server", sessionKey: true })).includes(key), "the control")
    for (const hello of [{ role: "server" }, { role: "shell", sessionKey: true }, { role: "view", sessionKey: true }]) {
      const said = await helloTo(held.terminalId, hello)
      assert.match(said, /"hello"/)
      assert.ok(!said.includes(key), JSON.stringify(hello))
    }
  })

  it("stands in no list, no record, no file, no process's arguments, no log and nothing an app is sent", async () => {
    const logged: string[] = []
    const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug }
    for (const k of ["debug", "error", "info", "log", "warn"] as const) console[k] = (...a: unknown[]) => void logged.push(a.map(String).join(" "))
    let key = "", everything = ""
    try {
      const t = await serve()
      const told: unknown[] = []
      t.onChange((_id, now) => void told.push(now))
      const h = await keepBerths(t, new StateFolder({ root, disk: realDisk, clock: systemClock, notify: (x) => void logged.push(JSON.stringify(x)) }))
      const s = await start(t)
      const id = s.held.terminalId
      key = s.key
      const phone = new Phone("phone-1")
      const channel = openTerminalChannel(phone, { dir, terminalId: id, earlier: 10 })
      await phone.first()
      h.setSession(id, "session-1")
      await h.idle()
      const seen = await BerthClient.connect(socketPath(dir, id), { role: "server", who: "server", output: false })
      assert.equal(seen.sessionKey, undefined, "not asked for")
      let said = ""
      await sayAgents(dir, { write: (x) => (said += x) })
      const info = t.tracker(id)!.client.info
      const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).map((f) => path.join(root, f)).filter((f) => fs.statSync(f).isFile())
      assert.ok(files.some((f) => f.endsWith("berths.json")))
      everything = [
        JSON.stringify([s.held, t.list(), t.record(id), h.list(), info, told, seen.info, await listHeld(dir), phone.frames]), said,
        ...files.map((f) => fs.readFileSync(f, "utf8")), execFileSync("/bin/ps", ["-o", "args=", "-p", `${info.pid},${info.berthPid}`], { encoding: "utf8" }),
      ].join("\n")
      assert.ok(everything.includes(id), "the control: the terminal's id is there")
      channel.end.closed(1000)
      seen.close()
      h.stop()
    } finally {
      Object.assign(console, saved)
    }
    assert.match(key, KEY)
    assert.ok(!everything.includes(key))
    assert.deepEqual(logged, [])
  })

  it("one given for a berth must be such a key", async () => {
    for (const bad of ["", "short", "A".repeat(32), "a".repeat(31) + "\n"]) {
      await assert.rejects(launchBerth(dir, { agent: "codex", program: process.execPath, args: [], folder: root, env: { PATH: "" }, sessionKey: bad }), /berth_failed/, JSON.stringify(bad))
    }
  })
})
