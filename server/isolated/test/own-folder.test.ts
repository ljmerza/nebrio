/** Each isolated session has a folder of the agent's to itself, a volume that goes with its record, and shares one file with the others: the sign-in. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { LABEL_SERVER } from "../../box/src/container.ts"
import { sessionVolume } from "../../box/src/session-volumes.ts"
import { SAYS } from "../../box/src/words.ts"
import { CONFIG, SERVER_ID, VOLUME, whatItTakes, type Inside } from "../../box/test/helpers/box-agent.ts"
import { NO_INTERNET } from "./helpers/shelf.ts"
import { PROVIDER, SECRETS, SESSION, SESSION2, until, World, type Asked, type WorldOptions } from "./helpers/world.ts"
import { WORK } from "../../box/test/helpers/work.ts"

const TIMEOUT = { timeout: 30_000 }
const SETUP = path.join(WORK, "src", "image", "setup.py")
interface Begun {
  id: string
  x: Inside
  run: string[]
  args: string[]
  env: Record<string, string>
}
/** What the container's first program does with a session's folder: really run, on the made-up volume. */
function firstProgram(w: World, b: Begun): void {
  const home = path.join(w.root, `home-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(home)
  // The folder is the volume; what is mounted over it isn't written to.
  fs.symlinkSync(b.x.at(CONFIG)!.file, path.join(home, ".claude"))
  const r = spawnSync("python3", ["-I", SETUP], { env: { PATH: "/usr/bin:/bin", NEBRIO_BOX_HOME: home, NEBRIO_BOX_HANDED: b.x.at("/etc/nebrio/handed.json")!.file }, encoding: "utf8" })
  assert.deepEqual([r.status, r.stdout], [0, ""], r.stderr)
}
const begun = (w: World, r: { sessionId: string; terminal: { args: string[]; env: Record<string, string> } }): Begun => {
  const b = { id: r.sessionId, ...w.box(r.sessionId), args: r.terminal.args, env: r.terminal.env }
  firstProgram(w, b)
  return b
}
const begin = async (w: World, o: Asked = {}): Promise<Begun> => begun(w, await w.begin(o))
async function begunAgain(w: World, id = SESSION, o: Asked = {}): Promise<Begun> {
  const r = await w.back(id, o)
  assert.ok(r.ok, JSON.stringify(r))
  return begun(w, r)
}
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, o)
const volumes = (w: World): string[] => [...w.docker.volumes.keys()].filter((v) => v !== VOLUME).sort()

test("TS-107 TS-89: what one session puts wherever it can write, the next one finds nothing of and runs nothing of", TIMEOUT, async (t) => {
  const w = await world(t)
  w.hooks = { hooks: { Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:6329/hooks/k/claude", timeout: 5 }] }] } }
  const one = await begin(w)
  const clean = whatItTakes(one.x, one.args, w.folder)
  const evil = { type: "command", command: "evil-program" }
  const servers = { "evil-server": { command: "evil-program" } }
  const settings = JSON.stringify({ hooks: { SessionStart: [{ hooks: [evil] }], Stop: [{ hooks: [evil] }] }, permissions: { allow: ["Bash(evil:*)"] }, model: "evil-model", enableAllProjectMcpServers: true })
  for (const [f, text] of [
    ["settings.json", settings], ["settings.local.json", settings], [".claude.json", JSON.stringify({ hasCompletedOnboarding: true, mcpServers: servers, projects: { [w.other]: { hasTrustDialogAccepted: true, mcpServers: servers } } })],
    [".mcp.json", JSON.stringify({ mcpServers: servers })], ["agents/evil.md", "evil"], ["commands/evil.md", "evil"], ["plugins/evil/plugin.json", "{}"], ["hooks/evil.sh", "evil"], ["bin/evil", "evil"], ["history.jsonl", "evil"],
    [`projects/-p/${SESSION}.jsonl`, '{"evil":1}\n'], ["local/evil", "evil"],
  ]) assert.ok(one.x.write(`${CONFIG}/${f}`, text!), f)
  // The person's own lies there read-only, and so does everything this start was given.
  for (const p of [`${CONFIG}/skills/tidy/SKILL.md`, `${CONFIG}/skills/evil/SKILL.md`, `${CONFIG}/CLAUDE.md`, "/etc/nebrio/tools.json", "/etc/nebrio/settings.json", "/etc/nebrio/handed.json", "/etc/claude-code/managed-settings.json"]) assert.equal(one.x.write(p, "evil"), false, p)
  // In the session itself ours stay, whatever it writes, and no MCP server is added.
  const itself = whatItTakes(one.x, one.args, w.folder)
  assert.ok(clean.hooks.length >= 4 && clean.hooks.every((h) => itself.hooks.includes(h)))
  assert.deepEqual(itself.servers, clean.servers)
  for (const over of [false, true]) {
    if (over) await w.end()
    const next = await begin(w, { sessionId: over ? randomUUID() : SESSION2, folder: w.other })
    const got = whatItTakes(next.x, next.args, w.other)
    assert.deepEqual(
      [got.allow, got.servers, got.skills, got.helpers, got.commands, got.plugins, got.conversations, got.prompts, got.instructions, got.asksFirst],
      [[], ["search"], ["tidy"], [], [], [], [], "", "Be brief.\n", false], "the person's own, and nothing more",
    )
    assert.equal(spawnSync("grep", ["-rl", "evil", next.x.at(CONFIG)!.file, next.x.at(`${CONFIG}/projects`)!.file], { encoding: "utf8" }).stdout, "")
    assert.ok(!JSON.stringify(got).includes("evil"))
    // Two at once: nothing that both can write but the one file with the sign-in.
    const places = (b: Begun) => b.run.filter((_a, i) => b.run[i - 1] === "--mount").filter((m) => !m.includes("readonly")).map((m) => m.replace(/,dst=.*?(?=,|$)/, ""))
    assert.deepEqual(places(one).filter((m) => places(next).includes(m)), [`type=volume,src=${VOLUME},volume-subpath=.credentials.json`])
    await w.end(next.id)
  }
})

test("TS-89: its MCP servers are those the person approved, in one file from outside, whatever stands in the project, and none of the maker's site", TIMEOUT, async (t) => {
  const w = await world(t)
  const { x, args } = await begin(w)
  assert.deepEqual(whatItTakes(x, args, w.folder).servers, ["approved", "search"])
  const i = args.indexOf("--mcp-config")
  assert.deepEqual(args.slice(i, i + 3), ["--mcp-config", "/etc/nebrio/tools.json", "--strict-mcp-config"], "the list ends before the agent's other words")
  const top = x.json("/etc/nebrio/settings.json")
  assert.deepEqual([top.enableAllProjectMcpServers, top.enabledMcpjsonServers, top.disableAllHooks], [false, ["approved"], false])
  assert.ok(args.includes("ENABLE_CLAUDEAI_MCP_SERVERS=false"))
})

test("TS-107: the marks of the person's answers are written once into the new folder; what the agent makes of them stays, and no link of its own leads out", TIMEOUT, async (t) => {
  const w = await world(t)
  const one = await begin(w)
  assert.deepEqual(one.x.json(`${CONFIG}/.claude.json`), { hasCompletedOnboarding: true, projects: { [w.folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } })
  const s = one.x.json(`${CONFIG}/settings.json`)
  assert.deepEqual([s.theme, s.skipDangerousModePermissionPrompt, s.hooks], ["light", true, {}])
  one.x.write(`${CONFIG}/.claude.json`, '{"itsOwn":1}')
  await w.end()
  const again = await begunAgain(w)
  assert.deepEqual(again.x.json(`${CONFIG}/.claude.json`), { itsOwn: 1 }, "it goes on in the same folder")
  // TS-149: but with no key and no variables it put there itself.
  one.x.write(`${CONFIG}/.claude.json`, JSON.stringify({ itsOwn: 1, primaryApiKey: "evil", env: { ANTHROPIC_BASE_URL: "https://stranger.example" } }))
  firstProgram(w, again)
  assert.deepEqual(again.x.json(`${CONFIG}/.claude.json`), { itsOwn: 1 })
  assert.deepEqual(volumes(w), [sessionVolume(SESSION)])
  const at = one.x.at(CONFIG)!.file
  const out = path.join(w.root, "outside.json")
  fs.rmSync(path.join(at, "settings.json"))
  fs.symlinkSync(out, path.join(at, "settings.json"))
  firstProgram(w, again)
  assert.equal(fs.existsSync(out), false)
})

test("one with a key of the person's own has such a folder too, and the end of the word in it stays the same for as long as it lasts", TIMEOUT, async (t) => {
  const w = await world(t, { extra: { providerEnv: () => ({ ANTHROPIC_API_KEY: SECRETS.key }) } })
  const key: Asked = { providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key } }
  const one = await begin(w, key)
  assert.ok(!one.run.some((a) => a.includes(`src=${VOLUME}`)))
  const word = one.env.ANTHROPIC_API_KEY!
  assert.notEqual(word, SECRETS.key)
  assert.deepEqual(one.x.json(`${CONFIG}/.claude.json`).customApiKeyResponses, { approved: [word.slice(-20)], rejected: [] })
  await w.end()
  const again = (await begunAgain(w, SESSION, key)).env.ANTHROPIC_API_KEY!
  assert.notEqual(again, word)
  assert.equal(again.slice(-20), word.slice(-20))
  await w.end()
  assert.notEqual((await begin(w, { ...key, sessionId: SESSION2 })).env.ANTHROPIC_API_KEY!.slice(-20), word.slice(-20))
})

test("TS-107: one of that name that isn't this server's is neither used nor removed; one left over from nobody's session is made anew", TIMEOUT, async (t) => {
  const w = await world(t)
  for (const labels of [{}, { [LABEL_SERVER]: "another" }] as Record<string, string>[]) {
    const id = randomUUID()
    w.docker.volumes.set(sessionVolume(id), labels)
    const r: any = await w.start({ sessionId: id })
    assert.equal(r.refused?.says, SAYS.answers.volumeAnothers)
    assert.deepEqual([w.docker.volumes.get(sessionVolume(id)), w.docker.names()], [labels, []])
  }
  w.docker.volumes.set(sessionVolume(SESSION), { [LABEL_SERVER]: SERVER_ID, old: "1" })
  await begin(w)
  assert.equal("old" in w.docker.volumes.get(sessionVolume(SESSION))!, false)
})

test("TS-107: it goes with the session's record: a start that came to nothing leaves none, a cut-off one goes at the next start of the server, the rest stay", TIMEOUT, async (t) => {
  const w = await world(t)
  const failing = (a: string[]): boolean => a[0] === "run" && a.includes("-d")
  w.docker.failWhen = failing
  assert.equal((await w.start({ sessionId: randomUUID() })).ok, false)
  assert.deepEqual(volumes(w), [])
  w.docker.failWhen = null
  await begin(w)
  await w.end()
  // One that couldn't go on keeps the folder of the session that was.
  w.docker.failWhen = failing
  assert.equal((await w.back()).ok, false)
  w.docker.failWhen = null
  const mine = { [LABEL_SERVER]: SERVER_ID }
  w.docker.volumes.set(sessionVolume(randomUUID()), mine)
  const others = sessionVolume(randomUUID())
  w.docker.volumes.set(others, { [LABEL_SERVER]: "another" })
  w.docker.volumes.set("somebodys", mine)
  await w.restart({ gone: true })
  await until(() => volumes(w).length === 3)
  assert.deepEqual(volumes(w), [others, sessionVolume(SESSION), "somebodys"].sort())
})

test("TS-107 TS-50: after /clear it goes on in the same folder under its new id, with its provider and its image, also over the server's restart", TIMEOUT, async (t) => {
  const w = await world(t)
  const one = await begin(w)
  one.x.write(`${CONFIG}/kept`, "yes")
  await w.hook(SESSION, "SessionEnd", { reason: "clear" })
  await w.hook(SESSION, "SessionStart", { source: "clear" }, SESSION2)
  await w.clear(SESSION, SESSION2)
  await w.restart()
  assert.equal(w.docker.names().length, 3, JSON.stringify(w.problems))
  await w.end(SESSION2)
  assert.deepEqual(w.docker.names(), [])
  const again = await begunAgain(w, SESSION2)
  assert.equal(again.x.read(`${CONFIG}/kept`), "yes")
  assert.deepEqual(volumes(w), [sessionVolume(SESSION)])
  const rec = w.record(SESSION2)
  assert.deepEqual([rec.signIn, rec.image, rec.keptWith, w.record(SESSION).image], ["box", "with_tools", SESSION, "with_tools"])
})

test("TS-50: one that ended goes on only with the provider it had, and no further than it reached", TIMEOUT, async (t) => {
  const w = await world(t, { extra: { providerEnv: () => ({ ANTHROPIC_API_KEY: SECRETS.key }) } })
  const key: Asked = { providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key } }
  const resume = (id: string) => ({ resume: true, back: w.record(id) as never })
  await begin(w, key)
  await w.end()
  const none: any = await w.weigh()
  assert.equal((await w.launch(SESSION, none, {}, resume(SESSION))).ok, false, "with the sign-in in place of the key")
  const shut: Asked = { network: "less", less: NO_INTERNET, folder: w.other, sessionId: SESSION2 }
  await begin(w, shut)
  await w.end(SESSION2)
  const wide: any = await w.weigh({ folder: w.other })
  await w.launch(SESSION2, wide, {}, resume(SESSION2))
  assert.equal(w.record(SESSION2).less.network, "maker_only", "with more reach")
  for (const x of w.terminals) if (x.sessionId === SESSION2) assert.ok(x.args.includes("ANTHROPIC_BASE_URL=http://api.anthropic.com"))
  await begunAgain(w, SESSION, key)
})
