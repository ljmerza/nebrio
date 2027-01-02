/** The whole piece at once: what it offers and answers, what goes with a device, its names, and that nothing taken in stands in a log. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { listSamples } from "../../../codec/src/testing/index.ts"
import { install } from "../../../upkeep/test/agent-kit.ts"
import { FakeApp, holding, sample, until, WORK } from "../../../upkeep/test/kit.ts"
import { FakeGithub } from "../../../upkeep/test/release-kit.ts"
import { FakeDoor, sound, wyoming } from "../../../upkeep/test/speech-kit.ts"
import { UPDATER_WATCH_MS } from "../../../upkeep/src/numbers.ts"
import { wholeFor, type Whole } from "./whole-kit.ts"

const LIMIT = { timeout: 60_000 }
/** The requests this part answers. */
const MINE = /^(agent\.update\.(check|start|switch|own|output)|caution\.story|health\.read|release\.notes|server_log\.switch|session\.tool_server\.switch|setup\.(read|text|find_plugins|change|undo)|speech\.(check|fetch|fetch\.stop|remove|pass)|toolserver\.(details|signin\.(start|finish|cancel)))$/
const requests = listSamples().map((s) => s.name).filter((n) => n.endsWith(".request") && MINE.test(n.slice(0, -".request".length)))

/** The agents' entries come from the piece that knows their accounts; what stands in them about updates is asked of this one. */
const agentsKnown = (w: Whole): void => w.core.picture.setAgent({ ...sample("agent_changed~update-waiting").agent, update: w.upkeep.updates.state("claude_code") })

test("an app that connects is told of the agents' updates, Copilot, this server, the app, the log, MCP servers and speaking", LIMIT, async (t) => {
  const w = await wholeFor(t, { before: ({ root }) => void install(root, "copilot", { version: "1.0.12" }), joined: (u) => new FakeDoor().join(u) })
  await until(() => w.core.picture.view().companions?.[0] !== undefined, 30_000, "Copilot found")
  agentsKnown(w)
  await w.app.ask("agent.update.check", { agent: "claude_code" })
  const snap = new FakeApp(w.core).events("snapshot")[0]
  for (const f of ["agent_setup", "agent_update", "agent_upkeep", "app_logs", "copilot", "health", "self_update", "server_log"]) assert.ok(snap.server.features.includes(f), f)
  assert.equal(snap.companions[0].version, "1.0.12")
  assert.equal(snap.serverUpdate.switch.available, false)
  assert.equal(snap.serverLog.on, false)
  assert.equal(snap.appOffer ?? null, null)
  assert.equal(snap.toolServerSignIn ?? null, null)
  assert.equal(snap.speech.state.kind, "cannot")
  assert.ok(snap.agents.every((a: any) => a.update.switch), "each agent has its switch")
})

test("every request of this part is answered by it, in a shape the contract takes", LIMIT, async (t) => {
  const w = await wholeFor(t)
  assert.ok(requests.length >= 20, `${requests}`)
  for (const name of requests) {
    const { type, requestId: _r, confirmed: _c, ...fields } = sample(name)
    // The live core checks what a handler answers: an answer that isn't the contract's becomes `server_broke`.
    const a = await new FakeApp(w.core).ask(type, fields)
    assert.ok(a.ok || !["server_too_old", "server_broke"].includes(a.refused.cause), `${name}: ${JSON.stringify(a.refused)}`)
  }
  assert.deepEqual([w.hidden.opened.length, existsSync(w.h.marker)], [0, false], "and nothing was started by asking")
  // A session's own list of MCP servers is another part's to answer.
  for (const type of ["session.tool_servers", "session.tool_server.reconnect"]) {
    const { type: _t, requestId: _r, ...fields } = sample(`${type}.request`)
    assert.equal((await new FakeApp(w.core).ask(type, fields)).refused.cause, "server_too_old", type)
  }
})

test("TS-118, T-17.1, AS-24: from a device come an agent's name and on or off, nothing that says what to install; every device sees the switch", LIMIT, async (t) => {
  for (const name of requests.filter((n) => n.startsWith("agent.update."))) {
    assert.deepEqual(Object.keys(sample(name)).filter((k) => !["agent", "confirmed", "on", "requestId", "type"].includes(k)), [], name)
  }
  const w = await wholeFor(t, { before: ({ root }) => void install(root, "claude_code", { version: "2.1.340" }) })
  await w.upkeep.updates.begun()
  agentsKnown(w)
  await w.storage.devices.add({ deviceId: w.app.deviceId, appMark: "app-0123456789abcdef", name: "Priya's phone", model: "Larkspur L2", platform: "android", pairedAt: w.time.now(), keySha256: "0".repeat(64), certificate: { fingerprint: "1".repeat(64), serial: "01", notAfter: w.time.now() + 1e10 } })
  const other = new FakeApp(w.core, "dev-other")
  const { first, second } = await w.app.askConfirmed("agent.update.switch", { agent: "claude_code", on: true, version: "0.0.1", channel: "evil" })
  assert.equal(first.refused.confirmation.kind, "agent_upkeep_on")
  assert.deepEqual(second.ok, { done: true, already: false })
  await until(() => other.events("agent_changed").some((e) => e.agent.update.switch.on), 30_000, "the switch told")
  assert.equal(other.events("agent_changed").at(-1).agent.update.switch.onBy, "Priya's phone", "and whose doing it was")
  assert.doesNotMatch(JSON.stringify([other.frames, first, second]), /0\.0\.1|evil/)
  // It goes off with the device that turned it on, and that is told too.
  other.frames = []
  w.core.forgetDevice(w.app.deviceId)
  await until(() => other.events("agent_changed").some((e) => !e.agent.update.switch.on), 30_000, "the switch off")
  assert.equal("onBy" in other.events("agent_changed").at(-1).agent.update.switch, false)
})

test("CS-58: the server's log is switched from a device: when it ends and how large it is, never what is in it", LIMIT, async (t) => {
  const w = await wholeFor(t)
  const on = (await w.app.ask("server_log.switch", { on: true })).ok
  assert.deepEqual([on.on, on.endsAt - w.time.now()], [true, 24 * 3_600_000])
  w.upkeep.logs.debug.line("message_sent", { text: "a sentence about the orchard" })
  const off = (await w.app.ask("server_log.switch", { on: false })).ok
  assert.deepEqual(off, { on: false, size: 0 })
  assert.doesNotMatch(JSON.stringify(w.app.frames), /a sentence about/)
  assert.ok(w.app.events("server_log_changed").length >= 2)
})

test("TS-106, CS-55, CS-57, CS-58: words planted in everything that is taken in are in no log and in no notice", LIMIT, async (t) => {
  // One word for each way in, so that a finding says where it came from. None looks like a secret: length alone has to keep it out.
  const planted: string[] = []
  const word = (from: string): string => {
    const x = `zq${from}wort`
    planted.push(x)
    return x
  }
  const KEY = "sk-ant-api03-ZZsecretZZ0123456789"
  planted.push("ZZsecretZZ", "sk-ant-api03")
  const heard = await wyoming(t, (_w, r) => r.text(word("spoken")))
  const door = new FakeDoor()
  const github = new FakeGithub()
  github.list = [{ tag_name: "v1.1.0", published_at: "2026-12-13T09:00:00Z", body: word("notes"), assets: [{ name: "nebrio-release.json" }] }]
  github.down = false
  const w = await wholeFor(t, {
    releases: github.source,
    speech: { foundPort: heard.port, release: null, withoutSwap: null },
    joined: (u) => door.join(u),
    newest: async () => "2.1.341",
    before: ({ root, h }) => {
      install(root, "claude_code", { version: "2.1.340", updater: `echo ${word("updater")} ${KEY}; echo ${word("trouble")} >&2; exit 3` })
      const has = JSON.parse(readFileSync(h.claudeJson, "utf8"))
      writeFileSync(h.claudeJson, JSON.stringify({ ...has, mcpServers: { [word("server")]: { type: "http", url: `https://${word("host")}.example/mcp`, headers: { [word("header")]: KEY } } } }))
      writeFileSync(h.localSettings, `{ "${word("setting")}": "${word("value")}" }\n`)
    },
  })
  await w.upkeep.updates.begun()
  agentsKnown(w)
  const ask = (type: string, fields: object) => w.app.askConfirmed(type, fields as Record<string, unknown>)
  assert.ok((await ask("server_log.switch", { on: true })).second.ok)

  const page = (await w.app.ask("setup.read", { agent: "claude_code", folder: w.h.folder })).ok
  assert.ok(JSON.stringify(page).includes("zqserverwort"), "it was read")
  const answered: string[] = []
  const change = async (level: string, c: object, agent = "claude_code") => {
    const now = (await w.app.ask("setup.read", { agent, folder: w.h.folder })).ok
    const basedOn = now.files.find((f: any) => f.level === level).revision
    const { second } = await ask("setup.change", { agent, level, folder: w.h.folder, basedOn, change: c })
    answered.push(second.ok ? "ok" : second.refused.cause)
  }
  await change("user", { kind: "set_env", name: word("variable").toUpperCase(), value: word("envvalue") })
  await change("user", { kind: "set_setting", key: word("key"), value: word("other") })
  await change("user", { kind: "tool_server_put", name: word("added"), definition: { command: word("command"), args: [word("argument")], env: { TOKEN: KEY } } })
  await change("user", { kind: "replace_text", text: `{"apiKeyHelper": "${word("helper")}"}` })
  await change("user", { kind: "replace_text", text: `{ ${word("broken")}` })
  await w.app.ask("setup.find_plugins", { agent: "claude_code", query: word("query") })
  await w.app.ask("setup.text", { agent: "claude_code", level: word("level") })
  await w.app.ask("setup.read", { agent: "claude_code", folder: `/home/${word("folder")}` })
  await w.app.ask("setup.undo", { agent: "claude_code", changeId: word("undo") })
  assert.ok(answered.includes("ok"), `${answered}`)

  w.sessions.sessions = [{ id: word("session"), agent: "claude_code", folder: w.h.folder }]
  w.sessions.readings.set("zqsessionwort zqserverwort", { state: "failed", tools: [{ name: word("tool"), description: word("says") }], prompts: [], resources: [], instructions: word("told") })
  await w.app.ask("toolserver.details", { agent: "claude_code", folder: w.h.folder, name: "zqserverwort" })
  await ask("session.tool_server.switch", { sessionId: "zqsessionwort", name: "zqserverwort", on: false, keepForNewSessions: true })
  const sign = await w.app.ask("toolserver.signin.start", { agent: "claude_code", folder: w.h.folder, name: "zqserverwort" })
  assert.ok(sign.ok, JSON.stringify(sign.refused))
  await until(() => w.hidden.opened.length === 1, 30_000, "its terminal")
  const step = sample("toolserver.signin.start.answer").ok.step
  w.hidden.opened[0]!.heard.text(`${word("printed")}\r\n${step.url}\r\n> `)
  await until(() => w.app.events("toolserver_signin_changed").at(-1)?.signIn?.step.kind === "open_page", 30_000, "its page")
  const state = new URL(step.url).searchParams.get("state")!
  planted.push(state)
  await w.app.ask("toolserver.signin.finish", { attemptId: sign.ok.attemptId, address: `${step.catchPrefix}?code=${word("code")}&state=${state}` })
  w.hidden.opened[0]!.heard.text(word("refusal"))
  w.hidden.opened[0]!.heard.ended({ exitCode: 1 })

  await ask("agent.update.start", { agent: "claude_code" })
  // It is looked at once a second of this world's own clock: moved on when the updater is over in truth, however long a busy computer takes over it.
  await until(() => {
    const pid = w.storage.upkeep.of("claude_code")?.running?.pid
    return pid === undefined || !existsSync(`/proc/${pid}`) || /^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"))
  }, 30_000, "the updater to be over")
  await w.time.advance(UPDATER_WATCH_MS)
  await until(() => w.app.events("agent_changed").some((e) => e.agent.update.history?.length), 30_000, "the updater's end")
  assert.match(JSON.stringify((await w.app.ask("agent.update.output", { agent: "claude_code" })).ok), /zqupdaterwort/)
  const { type: _t, requestId: _r, ...which } = sample("release.notes.request")
  assert.match(JSON.stringify(await w.app.ask("release.notes", which)), /zqnoteswort/)

  const phone = door.phone()
  phone.start()
  phone.hear(sound(10))
  phone.stop()
  assert.equal((await phone.over()).text, "zqspokenwort")

  let sent: string | undefined
  await w.upkeep.appLogRoute.handle({ device: { deviceId: "dev-91c4e2", name: "Quince" }, body: Buffer.from(word("applog")) } as never, { json: (_s: number, b: string) => (sent = b), refuse: () => assert.fail("refused") } as never)
  assert.ok(sent)

  // What the other parts write goes through the same two writers.
  for (const l of [w.upkeep.logs.own, w.upkeep.logs.debug]) l.line("message_sent", { text: word("message") })
  await w.upkeep.logs.flushed()
  const logs = join(w.root, "state", "log")
  assert.ok(readdirSync(logs).length >= 2, "both logs were written")
  assert.deepEqual(holding(logs, planted), [])
  for (const x of planted) assert.equal(JSON.stringify([w.logged, w.notices]).includes(x), false, x)
  assert.ok(w.logged.length > 5)
})

test("a server that is stopped leaves nothing waiting", LIMIT, async (t) => {
  const w = await wholeFor(t, { joined: (u) => new FakeDoor().join(u) })
  await w.upkeep.speech!.looked()
  w.upkeep.stop()
  w.core.stop()
  assert.equal(w.time.pending(), 0)
})

test("one naming scheme: nothing here puts another program's or another name on a computer, a wire or a page", LIMIT, () => {
  // What the older program left on computers and words of its kind; the owner's app id is the one that stays.
  // This test and the one on a release's files have to say them.
  const others = /nebrio-server|nebrio-client|nebrio\.daemon|nebrio-session-start|\/v[023]\/|x-(?!nebrio-|github-)[a-z]+-(token|device|session)/i
  const files = ["src", "test"].flatMap((d) => readdirSync(join(WORK, d), { recursive: true, encoding: "utf8" }).map((f) => join(d, f))).filter((f) => f.endsWith(".ts") && !/(whole|releases)\.test\.ts$/.test(f))
  assert.ok(files.length > 60)
  const found = files.flatMap((f) => readFileSync(join(WORK, f), "utf8").split("\n").flatMap((l, i) => (others.test(l) ? [`${f}:${i + 1} ${l.trim().slice(0, 100)}`] : [])))
  assert.deepEqual(found, [])
})
