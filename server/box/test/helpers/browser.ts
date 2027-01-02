/**
 * The browser of an isolated session as it is in its container, run on this computer: the real porch beside a real door,
 * the browser's keeper and the MCP server, with a stand-in for Chromium alone. Every port is one this computer gave.
 */
import fs from "node:fs"
import path from "node:path"
import { spawn, type ChildProcess } from "node:child_process"
import type { TestContext } from "node:test"
import type { DoorOptions } from "../../src/door/door.ts"
import { narrow, type Kind } from "../../src/door/maker.ts"
import type { Lab } from "./lab.ts"
import { porchAt, IMAGE } from "./porch.ts"

export type Content = { type: string; text?: string; data?: string }
export interface Tool {
  p: ChildProcess
  ask(method: string, params?: object): Promise<any>
  call(name: string, args?: object): Promise<{ content: Content[]; isError?: boolean; text: string }>
  close(): Promise<void>
}
export interface Inside {
  counter: Awaited<ReturnType<Lab["door"]>>["counter"]
  ports: Record<string, number>
  folder: string
  profiles: string
  wordFile: string
  /** What the stand-in noted. */
  log(): any[]
  tool(): Tool
}
const ended = (p: ChildProcess) => (p.exitCode !== null || p.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => p.once("exit", () => r())))

export async function inside(t: TestContext, l: Lab, kind: Kind, o: { door?: Partial<DoorOptions>; web?: boolean; wait?: string; program?: string } = {}): Promise<Inside> {
  const h = await porchAt(t, l, kind, o.door, o.web === false ? {} : { NEBRIO_BOX_WEB: "1" })
  h.door.open()
  const { ports } = h
  const PORTS = JSON.stringify(ports)
  const dir = fs.mkdtempSync(path.join(l.dir, "in-"))
  const at = (n: string) => path.join(dir, n)
  for (const n of ["web", "folder"]) fs.mkdirSync(at(n))
  const started: ChildProcess[] = []
  t.after(async () => {
    for (const p of started) p.kill(p === keeper ? "SIGTERM" : "SIGKILL")
    await Promise.all(started.map(ended))
  })
  const word = "w".repeat(64)
  fs.writeFileSync(at("word"), word, { mode: 0o600 })
  fs.writeFileSync(at("log"), "")
  fs.writeFileSync(at("chromium"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, "stand-in-browser.mjs")}" "$@"\n`, { mode: 0o755 })
  // Held to its places, both run behind the filter, as in their container.
  const shut = narrow(kind) ? ["-I", path.join(IMAGE, "shut.py"), "python3"] : []
  const keeper = spawn("python3", [...shut, "-I", path.join(IMAGE, "web.py")], {
    env: { PATH: process.env.PATH, NEBRIO_BOX_PORTS: PORTS, NEBRIO_BOX_WEB_HOME: at("web"), NEBRIO_BOX_WEB_PROGRAM: o.program ?? at("chromium"), NEBRIO_BOX_WEB_WAIT: o.wait ?? "15", STAND_IN_LOG: at("log") }, stdio: ["pipe", "ignore", "inherit"],
  })
  started.push(keeper)
  keeper.stdin!.end(`${word}\n`)
  return {
    counter: h.counter, ports, folder: at("folder"), profiles: at("web"), wordFile: at("word"),
    log: () => fs.readFileSync(at("log"), "utf8").split("\n").filter(Boolean).map((x) => JSON.parse(x)),
    tool() {
      const p = spawn("python3", [...shut, "-I", path.join(IMAGE, "pages.py"), at("folder"), at("word")], { env: { PATH: process.env.PATH, NEBRIO_BOX_PORTS: PORTS }, stdio: ["pipe", "pipe", "inherit"] })
      started.push(p)
      const waits = new Map<number, (v: any) => void>()
      let got = ""
      p.stdout!.on("data", (b) => {
        got += String(b)
        for (let i; (i = got.indexOf("\n")) >= 0; got = got.slice(i + 1)) {
          const v = JSON.parse(got.slice(0, i))
          waits.get(v.id)?.(v)
        }
      })
      let n = 0
      const ask = (method: string, params: object = {}) => new Promise<any>((done) => {
        waits.set(++n, done)
        p.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`)
      })
      return {
        p, ask,
        async call(name, args = {}) {
          const r = (await ask("tools/call", { name, arguments: args })).result
          return { ...r, text: r.content.map((c: Content) => c.text ?? "").join("\n") }
        },
        async close() {
          p.stdin!.end()
          await ended(p)
        },
      }
    },
  }
}
