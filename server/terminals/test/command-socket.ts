/** Stands in for the connection's way of opening one of the owner's own sockets (`OpenCommandSocket`): one line of JSON in, one out. */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import type { OpenCommandSocket } from "../src/ports.ts"

export const openSocket: OpenCommandSocket = async (at, answer, idleMs) => {
  fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 })
  const open = new Set<net.Socket>()
  const server = net.createServer((s) => {
    open.add(s)
    let got = ""
    s.setTimeout(idleMs, () => s.destroy())
    s.on("error", () => {})
    s.on("close", () => open.delete(s))
    s.on("data", (d) => {
      got += d.toString("utf8")
      const end = got.indexOf("\n")
      if (end < 0) return
      const line = got.slice(0, end)
      got = ""
      void answer(JSON.parse(line)).then((a) => s.end(JSON.stringify(a) + "\n"))
    })
  })
  await new Promise<void>((r) => server.listen(at, r))
  fs.chmodSync(at, 0o600)
  return {
    ok: true,
    close: () => new Promise((r) => {
      for (const s of open) s.destroy()
      server.close(() => r())
    }),
  }
}
