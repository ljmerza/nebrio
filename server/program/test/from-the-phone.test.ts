/** What a device reaches through the running server: every announced feature, a held terminal, the board, a job of an added account, an isolated session's folders. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import WebSocket from "ws"
import { FEATURE_SETTING, REQUEST_FEATURE, SNAPSHOT_PARTS, type Feature } from "../../codec/src/index.ts"
import { writeTerminal } from "../../codec/src/write.ts"
import { added, withAccounts } from "./kit/accounts.ts"
import { type Paired } from "./kit/device.ts"
import { askYes, stateOf, until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { WORK, type World } from "./kit/scratch.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const project = (w: World, n: string): string => {
  const f = path.join(w.home, "projects", n)
  fs.mkdirSync(f, { recursive: true })
  return f
}
/** Its features, each with what the codec says belongs to it. */
function announced(x: Pick<SealedWorld, "live" | "s">): string[] {
  const said = x.live.snapshot.server.features as string[]
  const answers = x.s.answerers() as Record<string, string>
  for (const [type, f] of Object.entries(REQUEST_FEATURE)) if (said.includes(f)) assert.ok(answers[type] && !/nobody/.test(answers[type]!), `${f}: ${type}`)
  for (const [f, parts] of Object.entries(SNAPSHOT_PARTS)) for (const part of parts) assert.equal(x.live.snapshot[part] !== undefined, said.includes(f), `${f}: ${part}`)
  // The word about workflows is there only beside "always" (PROTOCOL §11.3), which is off here.
  for (const [f, setting] of Object.entries(FEATURE_SETTING)) if (setting !== "isolatedWorkflows") assert.equal(x.live.snapshot.settings[setting] !== undefined, said.includes(f), `${f}: ${setting}`)
  return said
}

test("every feature that is announced has its requests answered, its part in the snapshot and its setting; on a Mac nothing of isolated sessions is among them, and the rest is", async () => {
  let all: string[] = []
  await withSealed({ on: false }, async (x) => void (all = announced(x)))
  for (const f of ["sealed", "sealed_less", "isolated_choices", "isolated_push", "isolated_kept", "isolated_by_itself", "terminal", "providers", "scheduled_messages"] as Feature[]) assert.ok(all.includes(f), `${f}: ${all}`)
  // On Linux they are announced without Docker too: their status is what says what is missing. On a Mac there are none.
  await withAccounts(async (x) => {
    announced(x as never)
    assert.equal(x.live.snapshot.sealedStatus.canStart, false)
  })
  await withAccounts(async (x) => {
    const less = announced(x as never)
    assert.deepEqual(less.filter((f) => /^(sealed|isolated)/.test(f)), [])
    assert.deepEqual(all.filter((f) => !less.includes(f) && !/sealed|isolated/.test(f)), [])
  }, { more: () => ({ platform: "darwin" }) })
})

/** The terminal's channel, as the app opens it: its first frame. */
function firstScreen(d: Paired, sessionId: string, earlier?: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${d.port}/v1/terminal?session=${encodeURIComponent(sessionId)}${earlier ? `&earlier=${earlier}` : ""}`, { rejectUnauthorized: false, key: d.keyPem, cert: d.certificateText })
    ws.once("message", (m) => {
      resolve(JSON.parse(String(m)))
      ws.close()
    })
    ws.once("error", reject)
    ws.once("unexpected-response", (_q, res) => reject(new Error(`refused ${res.statusCode}`)))
  })
}

test("a session's terminal opens as often as it is asked for, with what its program has switched on, and with earlier lines only where they were asked for; the board answers for the session", () =>
  withAccounts(async (x) => {
    const a = await askYes(x.live, "session.start", { folder: project(x.w, "orchard"), agent: "claude_code", caution: "ask" }, 60_000)
    assert.ok(a.ok, JSON.stringify(a))
    const id = a.ok.sessionId as string
    await until(() => stateOf(x.s, id) === "at_rest", "the session at rest")
    for (const earlier of [undefined, 500]) {
      const screen = await firstScreen(x.phone, id, earlier)
      writeTerminal(screen)
      assert.ok(screen.modes)
      if (!earlier) assert.equal(screen.before, undefined)
    }
    assert.ok((await x.live.ask("session.board", { sessionId: id })).ok)
    assert.ok((await x.live.ask("session.board", { sessionId: "00000000-0000-4000-8000-000000000000" })).refused)
  }))

test("DESIGN §10.5: taking off a background job that runs in an added account stops it in that account's folder", () =>
  withAccounts(async (x) => {
    const folder = await added(x, "Work")
    const id = "3f2c1b0a-1111-4222-8333-444455556666"
    const at = path.join(x.w.home, "projects")
    const talk = path.join(folder, "projects", at.replace(/[^A-Za-z0-9]/g, "-"), `${id}.jsonl`)
    const now = new Date().toISOString()
    fs.mkdirSync(path.dirname(talk), { recursive: true })
    fs.writeFileSync(talk, `${JSON.stringify({ parentUuid: null, isSidechain: false, uuid: id.replace("3f", "4f"), timestamp: now, userType: "external", entrypoint: "cli", cwd: at, sessionId: id, version: "2.1.346", type: "user", message: { role: "user", content: "count the trees" }, origin: { kind: "human" }, promptSource: "typed" })}\n`)
    const job = path.join(folder, "jobs", "job-77", "state.json")
    fs.mkdirSync(path.dirname(job), { recursive: true })
    fs.writeFileSync(job, JSON.stringify({ sessionId: id, state: "working", createdAt: now, updatedAt: now, cwd: at }))
    await until(() => x.s.watcher.detail(id)?.jobRunning, "the job to be seen")
    const { answer } = await yes(x.live, "session.take_off", { sessionId: id })
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.deepEqual(fs.readFileSync(path.join(x.w.dir, "stops.log"), "utf8").trim().split("\n"), [`${folder}|stop job-77`])
  }, {
    more: (w) => {
      const p = path.join(w.dir, "bin", "fake-cc")
      fs.writeFileSync(p, `#!/bin/sh\n[ "$1" = stop ] && printf '%s|%s\\n' "$CLAUDE_CONFIG_DIR" "$*" >> "${path.join(w.dir, "stops.log")}"\nexec "${process.execPath}" "${path.join(WORK, "test", "kit", "claude-code", "cli.ts")}" "$@"\n`, { mode: 0o755 })
      return { programs: { claude: { command: p }, codex: null } }
    },
  }))

test("the folders an isolated session was given are the asks' too, and what its agent does in there asks no phone", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const shared = project(x.w, "shared")
    fs.writeFileSync(path.join(shared, "plan.md"), "# Shared plan\n")
    const { answer } = await yes(x.live, "session.start", { folder: x.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [shared] } })
    assert.ok(answer.ok, JSON.stringify(answer))
    const id = answer.ok.sessionId as string
    await until(() => stateOf(x.s, id) === "at_rest", "the session at rest")
    assert.deepEqual(x.s.starts.addedFolders(id), [fs.realpathSync(shared)])
    const sent = await x.live.ask("message.send", { sessionId: id, messageId: "m-inside", text: `please ask, reach ${path.join(shared, "plan.md")}`, attachments: [] })
    assert.ok(sent.ok, JSON.stringify(sent))
    // The stand-in makes it only once its hook was answered `allow`.
    await until(() => fs.existsSync(path.join(x.folder, "asked.txt")), "the tool allowed in there")
    assert.ok(!x.live.frames.some((f: any) => f.type === "session_changed" && f.session.asks.length > 0), "no phone was asked")
  }))

test("TS-103, TS-105: an isolated session that asks all the same whether to trust its folder is answered by nobody: it is ended, and nothing of it stays", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    fs.writeFileSync(path.join(x.w.dir, "ask-trust"), "/somewhere/else")
    const r = await x.sealed(["say hello", "--no-follow", "--json"])
    assert.deepEqual([r.code, /had its answer about trusting the folder and asked once more/.test(lines(r.out)[0].says)], [1, true], r.out)
    assert.ok(!fs.existsSync(path.join(x.w.dir, "trust-answers")))
    await until(() => x.d.containers().length === 0, "its container to go")
  }))
