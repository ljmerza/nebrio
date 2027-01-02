/**
 * Both agents' setup joined to the Codex this server drives, and what holds for all of its code.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { CodexRefused, createSetup, type HiddenHeard, type SetupOptions, type SignInNow } from "../src/index.ts"
import { COVERS_NOTHING, FINE, Kept } from "./setup-stand-ins.ts"
import { TEXTS } from "./texts.ts"
import { LIMIT, PROGRAM, removeDir, rig, sent, tempDir, until } from "./kit.ts"

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const c of cleanups.reverse()) await c()
})

/** What the other parts hand in, each of it harmless. */
const others = (dir: string): Pick<SetupOptions, "claudePlaces" | "history" | "judge" | "reading" | "texts"> => ({
  claudePlaces: () => ({ folder: path.join(dir, ".claude"), state: path.join(dir, ".claude.json") }), texts: TEXTS, reading: COVERS_NOTHING, judge: FINE, history: new Kept(),
})

test("signed in through the Codex this server drives, its running sessions are told to connect the MCP server again; a failure goes to the owner's log as a fixed word", LIMIT, async () => {
  const codexHome = tempDir("cxh")
  cleanups.push(() => removeDir(codexHome))
  fs.writeFileSync(path.join(codexHome, "config.toml"), `[mcp_servers.linear]\nurl = "https://orchard-tools.example/x"\n`)
  const r = await rig("joined", { codex: { codexHome } })
  cleanups.push(() => r.close())
  await r.codex.ready()
  const told: (SignInNow | null)[] = []
  const heards: HiddenHeard[] = []
  const problems: unknown[] = []
  const s = createSetup({
    ...others(r.dir), codex: r.codex, changed: (x) => told.push(x), runner: r.world, home: r.dir, report: (p) => problems.push(p),
    hidden: { open: async (q, heard) => (assert.equal(q.program, PROGRAM.command), heards.push(heard), { type: () => {}, end: () => {} }) },
  })
  cleanups.push(() => s.signIn.close())
  assert.ok(!s.writers.cannot("codex").some((c) => c.change === "tool_server_sign_in"))
  const back = "http://localhost:43117/callback"
  const a = await s.signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })
  await until(() => heards.length === 1)
  heards[0]!.text(`https://x.example/a?state=s&redirect_uri=${encodeURIComponent(back)}\n`)
  await until(() => told.at(-1)?.step.kind === "open_page")
  assert.equal(sent(r.world.server, "config/mcpServer/reload").length, 0)
  await s.signIn.finish({ attemptId: a.ok!.attemptId, address: `${back}?code=c&state=s` })
  heards[0]!.ended({ exitCode: 0 })
  assert.equal(told.at(-1)?.step.kind, "done")
  await until(() => sent(r.world.server, "config/mcpServer/reload").length === 1)
  await s.signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })
  await until(() => heards.length === 2)
  heards[1]!.text("marked-words\n")
  heards[1]!.ended({ exitCode: 3 })
  assert.deepEqual(problems, [{ kind: "codex_tool_sign_in_failed" }])
})

test("without a place for the terminal nobody sees: said in `cannot` and at the start; what a Codex hadn't got is asked for again once it is joined anew", LIMIT, async () => {
  const r = await rig("joined2", { codex: { joinOthers: false } })
  cleanups.push(() => r.close())
  await r.codex.ready()
  const s = createSetup({ ...others(r.dir), codex: r.codex, changed: () => {}, runner: r.world, home: r.dir })
  assert.ok(s.writers.cannot("codex").some((c) => c.change === "tool_server_sign_in"))
  assert.equal((await s.signIn.start({ agent: "codex", name: "linear" }, { deviceId: "d" })).refused?.cause, "machine_cannot")
  const at = { agent: "codex", level: "codex_config" } as const
  fs.mkdirSync(path.join(r.dir, ".codex"), { recursive: true })
  const basedOn = s.writers.revision("codex", "codex_config")!
  await s.writers.change({ ...at, basedOn, change: { kind: "marketplace_update" } }, { deviceId: "d", yes: true })
  const lacks = () => s.writers.cannot("codex").some((c) => c.change === "marketplace_update")
  assert.equal(lacks(), true)
  await r.world.killShared()
  await until(() => !lacks(), 30_000, "Codex to be joined again")
})

test("NS-17: trust taken back while Codex was still being started: nothing is started in the folder", LIMIT, async () => {
  const codexHome = tempDir("cxh")
  cleanups.push(() => removeDir(codexHome))
  const config = path.join(codexHome, "config.toml")
  const r = await rig("joined3", { codex: { codexHome }, world: { sharedRunning: false } })
  cleanups.push(() => r.close())
  fs.writeFileSync(config, `[projects."${fs.realpathSync(r.folder)}"]\ntrust_level = "trusted"\n`)
  const start = r.codex.startUnattended({ folder: r.folder, caution: "ask", showInTerminal: false })
  fs.writeFileSync(config, "")
  await assert.rejects(start, (e) => e instanceof CodexRefused && e.why === "would_ask")
  assert.ok(r.world.runs.length > 0, "Codex was being started")
  assert.equal(sent(r.world.server, "thread/start").length, 0)
})

test("NS-1: the setup's code writes no output, starts nothing itself and names no sign-in file; one place alone writes, and what it writes is a settings file", () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/setup")
  const files = fs.readdirSync(dir)
  assert.ok(files.length >= 15)
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8")
    assert.doesNotMatch(text, /console\.|process\.(stdout|stderr)|child_process|appendFile|createWriteStream|O_WRONLY|O_RDWR|mkdir|auth\.json|fetch\(|node:https?|node:net/, f)
    if (f !== "text-file.ts") assert.doesNotMatch(text, /writeFile|rmSync|unlink|renameSync|symlink/, f)
  }
})
