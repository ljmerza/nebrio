/** Where every session's hooks go, made up: it keeps what it is told and holds a question until the test answers it. */
import http from "node:http"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"

export const HOOK_KEY = "hook-key-SECRET-41d7"
export async function hooksOf(t: TestContext, answer: (ev: any) => unknown = () => ({}), events = ["SessionStart", "SessionEnd", "Stop", "PermissionRequest"]) {
  const got: { ev: any; key: unknown }[] = []
  const held: http.ServerResponse[] = []
  const srv = http.createServer((req, res) => {
    let b = ""
    req.on("data", (d) => (b += d))
    req.on("end", () => {
      const ev = JSON.parse(b)
      got.push({ ev, key: req.headers.authorization?.replace("Bearer ", "") })
      if (ev.hook_event_name === "PermissionRequest") return void held.push(res)
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify(answer(ev)))
    })
  })
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()))
  t.after(() => {
    for (const r of held) r.end("{}")
    srv.closeAllConnections()
    return new Promise<void>((r) => srv.close(() => r()))
  })
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/agent-event`
  const one = (event: string) => ({ type: "http", url: `${url}/${event}`, timeout: 5, headers: { Authorization: `Bearer ${HOOK_KEY}` } })
  return {
    got, held, url,
    settings: { hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [one(e)] }]])) } as Record<string, unknown>,
    /** Answers the oldest question. */
    say(body: unknown): void {
      const res = held.shift()!
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify(body))
    },
  }
}
