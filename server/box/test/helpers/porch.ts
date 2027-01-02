/** The porch's own program beside a real door, on ports this computer gave, and what is said on its socket that it or the agent's container is ready. */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { spawn } from "node:child_process"
import assert from "node:assert/strict"
import type { TestContext } from "node:test"
import type { DoorOptions } from "../../src/door/door.ts"
import type { Kind } from "../../src/door/maker.ts"
import { until, type Lab } from "./lab.ts"
import { WORK } from "./work.ts"

export const IMAGE = path.join(WORK, "src", "image")
export const free = async (): Promise<number> => {
  const s = net.createServer()
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r))
  const p = (s.address() as net.AddressInfo).port
  await new Promise((r) => s.close(r))
  return p
}
export type Said = { who: string; said: string }
/** What comes on `ready.sock` in this folder, line by line. */
export async function heardAt(t: TestContext, socks: string): Promise<Said[]> {
  const said: Said[] = []
  const s = net.createServer((c) => {
    let text = ""
    c.on("error", () => {})
    c.on("data", (b) => (text += String(b)))
    c.on("end", () => void (c.end(), said.push(JSON.parse(text))))
  })
  await new Promise<void>((r) => s.listen(path.join(socks, "ready.sock"), r))
  t.after(() => new Promise((r) => s.close(r)))
  return said
}
export type Ports = Record<"dns" | "hooks" | "maker" | "proxy" | "turned" | "web" | "ready" | "more" | "fetch", number>

export async function porchAt(t: TestContext, l: Lab, kind: Kind, o: Partial<DoorOptions> = {}, env: Record<string, string> = {}) {
  const d = await l.door(kind, o)
  const socks = fs.mkdtempSync(path.join(l.dir, "h"))
  fs.renameSync(d.path, path.join(socks, "door.sock"))
  const said = await heardAt(t, socks)
  for (let again = 4; ; again--) {
    const ports: Ports = { dns: await free(), hooks: await free(), maker: await free(), proxy: await free(), turned: await free(), web: await free(), ready: await free(), more: 20_000 + Math.floor(Math.random() * 12_000), fetch: 0 }
    // The places it fetches from have fixed ports from 63280 on: moved as well.
    ports.fetch = (await free()) - 63280
    const p = spawn("python3", ["-I", path.join(IMAGE, "porch.py")], { env: { PATH: process.env.PATH, NEBRIO_BOX_SOCKS: socks, NEBRIO_BOX_PORTS: JSON.stringify(ports), ...env }, stdio: ["ignore", "ignore", "pipe"] })
    let err = ""
    p.stderr.on("data", (b) => (err += String(b)))
    t.after(async () => {
      if (p.exitCode !== null || p.signalCode !== null) return
      p.kill("SIGKILL")
      await new Promise((r) => p.once("exit", r))
    })
    await until(() => said.length > 0 || p.exitCode !== null)
    // A port that was free a moment ago may be another test's by now: then with others.
    if (again > 0 && said[0]?.said === "OSError") {
      said.length = 0
      continue
    }
    assert.deepEqual(said, [{ who: "porch", said: "ok" }], err)
    return { ...d, ports, socks, said }
  }
}
