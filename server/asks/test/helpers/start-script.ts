/**
 * A stand-in for the program's own command that Claude Code runs at a session's start: it hands what it was given to the hooks' address, prints
 * the answer only if it says something, and gives up after a second. Here the address comes from the environment; the program reads its own.
 */
import http from "node:http"

const end = () => process.exit(0)
setTimeout(end, 1_000)
let body = ""
process.stdin.on("data", (d) => (body += d))
process.stdin.on("end", () => {
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${process.env.T_KEY}` }
  if (process.env.NEBRIO_BERTH) headers["x-nebrio-berth"] = process.env.NEBRIO_BERTH
  if (process.env.T_AGENT_PID) headers["x-nebrio-agent-pid"] = process.env.T_AGENT_PID
  const req = http.request(process.env.T_URL!, { method: "POST", headers }, (res) => {
    let text = ""
    res.on("data", (d) => (text += d))
    res.on("end", () => {
      if (res.statusCode === 200 && text.trim() !== "{}") process.stdout.write(text, end)
      else end()
    })
  })
  req.on("error", end)
  req.end(body)
})
