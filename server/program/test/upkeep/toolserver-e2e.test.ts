/**
 * Signing in to an MCP server from a device, whole: a real terminal nobody sees, a made-up login command with its own listener on this computer, and a
 * made-up MCP server with its sign-in page.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"
import { install, script } from "../../../upkeep/test/agent-kit.ts"
import { FakeApp, holding, tempDir, until } from "../../../upkeep/test/kit.ts"
import { wholeFor } from "./whole-kit.ts"

const LIMIT = { timeout: 60_000 }

/** The stand-in for the agent's `mcp login`: listens on this computer as the real ones do, prints its page, takes the address typed in. */
const LOGIN = `
import { createServer } from "node:http"
import { appendFileSync, writeFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { createInterface } from "node:readline"
const [a, b, name] = process.argv.slice(2)
const [base, out] = [process.env.TS_BASE, process.env.TS_OUT]
appendFileSync(out + "/ran", process.argv.slice(2).join(" ") + " " + process.pid + "\\n")
if (a !== "mcp" || b !== "login") process.exit(3)
const state = randomBytes(18).toString("base64url")
let port
const finish = async (address) => {
  const u = new URL(address, "http://localhost")
  if (u.searchParams.get("state") !== state) { console.log("That state is not mine."); process.exit(1) }
  const r = await fetch(base + "/token", { method: "POST", body: new URLSearchParams({ code: u.searchParams.get("code") ?? "" }) })
  if (!r.ok) { console.log("Refused by the server: lantern-88-moss"); process.exit(1) }
  writeFileSync(out + "/token", (await r.json()).access_token, { mode: 0o600 })
  console.log("Signed in to " + name)
  process.exit(0)
}
const s = createServer((q, r) => { appendFileSync(out + "/listener", q.url + "\\n"); r.end("ok") })
s.listen(0, "127.0.0.1", () => {
  port = s.address().port
  const back = "http://localhost:" + port + "/callback"
  console.log("Open this page to sign in:\\n\\n" + "https://signin.example/authorize?client_id=c&state=" + state + "&redirect_uri=" + encodeURIComponent(back) + "&code_challenge=" + "x".repeat(300) + "\\n\\nPaste the address you end on here:")
  createInterface({ input: process.stdin }).on("line", (l) => l.trim() && finish(l.trim()))
})
process.on("SIGHUP", () => process.exit(129))
`

async function world(t: Parameters<typeof wholeFor>[0]) {
  // The MCP server: its page sends the browser back with a code, which can be used once.
  const codes = new Set<string>()
  const web = createServer((q, r) => {
    const u = new URL(q.url!, "http://x")
    if (u.pathname === "/authorize") {
      const code = `code${codes.size}abc`
      codes.add(code)
      r.writeHead(302, { location: `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}` }).end()
    } else if (u.pathname === "/token") {
      let body = ""
      q.on("data", (d) => (body += d))
      q.on("end", () => (codes.delete(new URLSearchParams(body).get("code") ?? "") ? r.end(JSON.stringify({ access_token: "tok-very-secret" })) : r.writeHead(400).end()))
    } else r.writeHead(401).end()
  })
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r))
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  const w = await wholeFor(t, {
    before: ({ root, h }) => {
      const out = join(root, "out")
      mkdirSync(out)
      writeFileSync(h.claudeJson, JSON.stringify({ mcpServers: { linear: { type: "http", url: `${base}/mcp` } } }))
      const fake = install(root, "claude_code", { version: "2.1.340" })
      writeFileSync(join(out, "login.mjs"), LOGIN)
      writeFileSync(fake.file, script(fake).replace("  update)", `  mcp) TS_BASE='${base}' TS_OUT='${out}' exec '${process.execPath}' '${join(out, "login.mjs")}' "$@";;\n  update)`))
    },
    hidden: join(root(t), "h"),
  })
  t.after(() => (web.close(), web.closeAllConnections()))
  await w.upkeep.updates.begun()
  const out = join(w.root, "out")
  const pids = () => (existsSync(join(out, "ran")) ? readFileSync(join(out, "ran"), "utf8").trim().split("\n") : []).map((l) => Number(l.split(" ").at(-1)))
  const gone = () => until(() => pids().every((p) => !alive(p)), 30_000, "the command's end")
  const step = (app = w.app) => app.events("toolserver_signin_changed").at(-1)?.signIn?.step
  const begin = async () => {
    const { attemptId } = (await w.app.ask("toolserver.signin.start", { agent: "claude_code", name: "linear", folder: w.h.folder })).ok
    await until(() => step()?.kind === "open_page", 30_000, "the page")
    return { attemptId, page: step() as { url: string; catchPrefix: string } }
  }
  return Object.assign(w, { out, base, pids, gone, step, begin })
}
/** A socket's name has little room. */
const root = (t: Parameters<typeof tempDir>[0]): string => tempDir(t, "s")
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
/** A page is only taken from the web: the made-up one's name leads to the stand-in on this computer. */
const browse = async (w: { base: string }, url: string): Promise<string> => (await fetch(url.replace("https://signin.example", w.base), { redirect: "manual" })).headers.get("location")!

test("signed in to the end from a device: the page opened there, its last address handed back, the token the agent's alone", LIMIT, async (t) => {
  const w = await world(t)
  const other = new FakeApp(w.core)
  const { attemptId, page } = await w.begin()
  assert.ok(page.url.startsWith("https://signin.example/authorize?"))
  assert.match(readFileSync(join(w.out, "ran"), "utf8"), /^mcp login linear --no-browser \d+\n$/)
  const end = await browse(w, page.url)
  assert.ok(end.startsWith(page.catchPrefix))
  // Another device may be the one that catches it.
  assert.equal((await other.ask("toolserver.signin.finish", { attemptId, address: end })).ok.step.kind, "checking")
  await until(() => w.step()?.kind === "done", 30_000, "done")
  assert.equal(readFileSync(join(w.out, "token"), "utf8"), "tok-very-secret")
  assert.equal(existsSync(join(w.out, "listener")), false, "this server opens no address: the agent takes it typed in")
  const code = new URL(end).searchParams.get("code")!
  assert.deepEqual([holding(join(w.root, "state"), [code, "tok-very-secret"]), w.logged.filter((l) => l.includes(code))], [[], []], "NS-25: nothing of it in a log or a file of the server's")
  assert.doesNotMatch(JSON.stringify([w.app.frames, other.frames]), /tok-very-secret/)
  await w.gone()
})

test("NS-18: removing the device that began it ends the command in its terminal; a refusal is said in this server's words", LIMIT, async (t) => {
  const w = await world(t)
  const first = await w.begin()
  await w.app.ask("toolserver.signin.finish", { attemptId: first.attemptId, address: `${first.page.catchPrefix}?code=made-up&state=${new URL(first.page.url).searchParams.get("state")}` })
  await until(() => w.step()?.kind === "failed", 30_000, "failed")
  assert.doesNotMatch(JSON.stringify(w.app.frames), /lantern-88-moss/)
  await w.begin()
  w.core.forgetDevice(w.app.deviceId)
  await w.gone()
  assert.equal(existsSync(join(w.out, "token")), false)
})
