/**
 * Every key and code the tests use appears in no log, no notice, no status and no command's output: the pairing code
 * only on the pairing display, the device's secret and keys, the hooks' key and the server's private key nowhere.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { runCli } from "../src/cli.ts"
import { startServer } from "../src/server.ts"
import { fakeIo, run } from "./kit/cli-io.ts"
import { madeUpComputer } from "./kit/computer.ts"
import { askYes, pairedAndLive, stateOf, until } from "./kit/flow.ts"
import { claudeStandIn, endAllTerminals, makeWorld, serverOptions, standInProcesses } from "./kit/scratch.ts"

/** The base64 body of a PEM (each 64-character line is a give-away on its own). */
function pemLines(pem: string): string[] {
  return pem.split("\n").filter((l) => l.length >= 40 && !l.startsWith("-----"))
}

function everyFileIn(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile())
}

function readAny(file: string): string {
  const raw = fs.readFileSync(file)
  if (raw[0] === 0x1f && raw[1] === 0x8b) return zlib.gunzipSync(raw).toString("latin1")
  return raw.toString("latin1")
}

test("no key or code in any log, notice, status or command output (the pairing code only on the pair display), and no word of anybody's in a log, the debug log too", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w, { programs: { claude: claudeStandIn(w), codex: null }, computer: standInProcesses() }))
  assert.ok(r.ok)
  const s = r.ok ? r.server : null!
  const said: { where: string; text: string }[] = []
  const { host } = madeUpComputer(w)
  const cli = async (argv: string[]) => {
    const t = fakeIo(w, { host })
    const code = await runCli(argv, t.io)
    said.push({ where: `nebrio ${argv.join(" ")}`, text: t.text() })
    return { code, out: t.out() }
  }
  try {
    assert.equal((await cli(["debug", "on"])).code, 0, "the debug log too")
    const { phone, live, code } = await pairedAndLive(s)

    // A session with the hooks working (they carry the key), an ask answered.
    const folder = path.join(w.home, "projects", "MARKEDfolder")
    fs.mkdirSync(folder)
    const started = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask" }, 60_000)
    assert.ok(started.ok, JSON.stringify(started))
    const sid: string = started.ok.sessionId
    await live.wait((f) => f.type === "session_changed" && f.session.id === sid && f.session.place === "own_terminal", 20_000, true)
    await live.ask("message.send", { sessionId: sid, messageId: "m-1", text: "please ask first, MARKEDmessage", attachments: [] })
    const asking = await live.wait((f) => f.type === "session_changed" && f.session.id === sid && f.session.asks.length > 0, 20_000, true)
    const ask = asking.session.asks[0]
    await live.ask("ask.answer", { sessionId: sid, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    await until(() => fs.existsSync(path.join(folder, "asked.txt")), "the allowed command ran")
    await until(() => stateOf(s, sid) === "at_rest", "the turn over")

    // The commands the owner runs.
    for (const argv of [["status"], ["status", "--json"], ["devices"], ["devices", "--json"], ["way-in"], ["hooks", "show"], ["hooks", "show", "--json"], ["hooks", "on", "--yes"], ["hooks", "off"], ["logs", "--lines", "100000"], ["logs", "--json"], ["doctor"], ["accounts"], ["notices"], ["notices", "--json"], ["sealed"], ["debug"]]) await cli(argv)

    assert.ok((await live.ask("session.rename", { sessionId: sid, name: "MARKEDname" })).ok)
    const pid = await until(() => s.watcher.get(sid)?.pid, "its process")
    assert.equal((await run(w, ["work", "begin", "MARKEDwork"], { parentPid: () => pid })).code, 0)
    await run(w, ["sealed", "MARKEDtask for nobody", "--folder", folder])
    await run(w, ["MARKEDcommand"])
    const typed = await askYes(live, "session.start", { folder: path.join(w.home, "MARKEDnowhere"), agent: "claude_code", caution: "ask" }, 60_000)
    assert.ok(typed.refused)

    const hooks = JSON.stringify(s.hookSettings())
    const hookKey = /"Bearer ([A-Za-z0-9_-]+)"/.exec(hooks)?.[1]
    assert.ok(hookKey && hookKey.length >= 20, "the hooks' key is known to the test")
    const serverKeys = everyFileIn(w.state).filter((f) => /PRIVATE KEY/.test(fs.readFileSync(f, "latin1")))
    assert.ok(serverKeys.length > 0, "the server's private key is on disk")
    const secrets: [string, string][] = [
      ["pairing code", code],
      ["hooks key", hookKey],
      ...pemLines(phone.keyPem).map((l): [string, string] => ["device private key", l]),
      ...serverKeys.flatMap((f) => pemLines(fs.readFileSync(f, "latin1").split(/-----END [A-Z ]*PRIVATE KEY-----/)[0]!.split(/-----BEGIN [A-Z ]*PRIVATE KEY-----/)[1] ?? "").map((l): [string, string] => ["server private key", l])),
    ]
    assert.ok(secrets.length > 5)

    const places: { where: string; text: string }[] = [
      ...said,
      ...everyFileIn(path.join(w.state, "log")).map((f) => ({ where: f, text: readAny(f) })),
      { where: "notices", text: JSON.stringify(s.notices.list()) },
      { where: "status", text: JSON.stringify(s.status()) },
    ]
    assert.ok(places.some((p) => p.where.endsWith(".log") && p.text.length > 0), "there is a log to look in")
    for (const p of places) for (const [what, value] of secrets) assert.ok(!p.text.includes(value), `${what} appears in ${p.where}`)
    // Lengths and ids alone: no word of a person, an agent or a file is in a log.
    for (const p of places.filter((p) => p.where.includes(`${path.sep}log${path.sep}`))) assert.doesNotMatch(p.text, /MARKED|asked\.txt/, p.where)
    live.close()
  } finally {
    await s.stop()
    await endAllTerminals(w.state)
    w.done()
  }
})
