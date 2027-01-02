/**
 * No file of ours ever stands where an organisation's administrator writes theirs (SAFETY TS-106): in no kind of session, not at the sign-in,
 * not in an image. Theirs are there as they stand. What we have to say is in the start's own file.
 */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { Inside } from "../../box/test/helpers/box-agent.ts"
import { PROVIDER, SECRETS, SESSION, SESSION2, World } from "./helpers/world.ts"
import { managedHere } from "../../box/src/managed.ts"
import { SAYS } from "../../box/src/words.ts"
import { WORK } from "../../box/test/helpers/work.ts"

const PLACE = /^\/etc\/claude-code/
/** Where an organisation's files lie in the made-up computer: the one, and the folder beside it. */
const placeOf = (w: World): string => path.join(w.root, "etc")
function put(w: World, name: string, text: string | object): string {
  const f = path.join(placeOf(w), name)
  fs.mkdirSync(path.join(placeOf(w), "managed-settings.d"), { recursive: true })
  fs.writeFileSync(f, typeof text === "string" ? text : JSON.stringify(text))
  return f
}

test("TS-106: no managed settings of ours, with the box's sign-in, with a key, or at the sign-in; what we say is in the start's own file, read-only", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  w.hooks = { hooks: { PermissionRequest: [{ hooks: [{ type: "http", url: "http://127.0.0.1:6329/hooks/k/claude", timeout: 600 }] }] } }
  for (const o of [{}, { sessionId: SESSION2, providerId: PROVIDER }]) {
    const r = await w.begin(o)
    const { x } = w.box(r.sessionId)
    assert.deepEqual(x.mounts.filter((m) => PLACE.test(m.to)), [])
    const top = x.json("/etc/nebrio/settings.json")
    assert.equal(top.hooks.PermissionRequest[0].hooks[0].timeout, 24 * 86_400)
    for (const k of Object.keys(top)) assert.doesNotMatch(k, /^allowManaged|^disableClaudeAi/, "a word only an administrator says")
    // It is the file the agent is started with, and nothing inside can write in it.
    const { args } = r.terminal
    assert.equal(args[args.indexOf("--settings") + 1], "/etc/nebrio/settings.json")
    assert.equal(x.write("/etc/nebrio/settings.json", "{}"), false)
    await w.end(r.sessionId)
  }
  const s = await w.sealed.isolatedBox.signIn("claude_code")
  assert.deepEqual(new Inside(s.args, w.agent.dir).mounts.filter((m) => PLACE.test(m.to)), [])
})

test("TS-106: an organisation's own rules are in the box where the agent looks for them, as they stand, and nobody inside can change them", { timeout: 60_000 }, async (t) => {
  const rules = JSON.stringify({ permissions: { deny: ["WebFetch"] } })
  const w = await World.make(t, { make: (w) => {
    fs.mkdirSync(path.join(w.root, "etc"), { recursive: true })
    fs.writeFileSync(path.join(w.root, "etc", "managed-settings.json"), rules)
  } })
  await w.begin()
  const { x } = w.box()
  const at = x.mounts.filter((m) => PLACE.test(m.to))
  assert.equal(at.length, 1)
  assert.equal(x.read(at[0]!.to), rules)
  assert.equal(at[0]!.ro, true)
})

test("TS-106: no image makes that folder, and no program of ours in it writes a file there", () => {
  const src = path.join(WORK, "src")
  for (const f of fs.readdirSync(path.join(src, "image"))) assert.doesNotMatch(fs.readFileSync(path.join(src, "image", f), "utf8"), /\/etc\/claude-code|managed-settings/, f)
})

test("where an organisation's rules lie: Linux, and a Mac", () => {
  assert.equal(managedHere("linux"), "/etc/claude-code/managed-settings.json")
  assert.equal(managedHere("darwin"), "/Library/Application Support/ClaudeCode/managed-settings.json")
})

test("TS-106: the one file and those of the folder beside it are inside as they stand, with the box's sign-in, with a key and at the sign-in", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const texts: [string, string][] = [
    ["managed-settings.json", '{ "permissions": { "deny": ["Bash(curl:*)"] },\n  "availableModels": ["opus"] }\n'],
    ["managed-settings.d/20-telemetry.json", '{"env":{"DISABLE_TELEMETRY":"1"},"permissions":{"deny":["Read(~/private/**)"]}}'],
    ["managed-settings.d/10-models.json", '{"forceLoginOrgUUID":"org-quince","allowManagedPermissionRulesOnly":false}'],
  ]
  for (const [n, text] of texts) put(w, n, text)
  put(w, "managed-settings.d/.hidden.json", "not read by the agent")
  put(w, "managed-settings.d/readme.txt", "nor this")
  const holds = (x: Inside): void => {
    const theirs = x.mounts.filter((m) => PLACE.test(m.to))
    assert.deepEqual(theirs.map((m) => m.to).sort(), texts.map(([n]) => `/etc/claude-code/${n}`).sort())
    for (const [n, text] of texts) {
      const m = theirs.find((y) => y.to === `/etc/claude-code/${n}`)!
      assert.deepEqual([m.from, m.ro, x.read(m.to)], [path.join(placeOf(w), n), true, text])
    }
  }
  for (const [id, o] of [[SESSION, {}], [SESSION2, { providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key } }]] as const) {
    await w.begin({ ...o, sessionId: id })
    const { x } = w.box(id)
    holds(x)
    // A rule with the owner's home in it stands once more written whole in the start's own settings: that folder is another one inside.
    assert.ok(x.json("/etc/nebrio/settings.json").permissions.deny.includes(`Read(/${w.home}/private/**)`))
    await w.end(id)
  }
  holds(new Inside((await w.sealed.isolatedBox.signIn("claude_code")).args, w.agent.dir))
})

const CANNOT: [string, object][] = [
  ["a program at a hook", { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "/opt/corp/check" }] }] } }],
  ["an address at a hook", { hooks: { Stop: [{ hooks: [{ type: "http", url: "https://corp.example/x" }] }] } }],
  ["a helper that makes a key", { apiKeyHelper: "/opt/corp/key" }],
  ["a helper by a name nobody knows yet", { someNewHelper: "/opt/corp/x" }],
  ["a status line", { statusLine: { type: "command", command: "/opt/corp/line" } }],
  ["it is to ask", { permissions: { ask: ["Bash(git push:*)"] } }],
  ["never without asking", { permissions: { disableBypassPermissionsMode: "disable" } }],
  ["the agent's own sandbox", { sandbox: { enabled: true } }],
  ["no hook at all", { disableAllHooks: true }],
  ["no hook but its own", { allowManagedHooksOnly: true }],
  ["a proxy", { env: { HTTPS_PROXY: "http://proxy.corp.example:3128" } }],
  ["another address for the maker", { env: { ANTHROPIC_BASE_URL: "https://gw.corp.example" } }],
  ["a file outside", { env: { NODE_EXTRA_CA_CERTS: "/opt/corp/ca.pem" } }],
]
test("TS-106: what can't hold inside refuses the start before the yes, and names the file and nothing that stands in it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  for (const [i, [what, v]] of CANNOT.entries()) {
    const f = put(w, i % 2 ? "managed-settings.d/50-corp.json" : "managed-settings.json", v)
    w.docker.calls.length = 0
    const facts: any = await w.weigh()
    assert.equal(facts.refused?.cause, "machine_cannot", `${what}: ${JSON.stringify(facts)}`)
    assert.ok(facts.refused.says.includes(f) && !/corp\.example|\/opt\/corp/.test(facts.refused.says), facts.refused.says)
    assert.ok(!w.docker.calls.some((c) => c[0] === "run"), what)
    fs.rmSync(f)
  }
  // Written after the person's yes it is found all the same.
  const facts: any = await w.weigh()
  await w.trust(w.folder)
  const f = put(w, "managed-settings.json", { disableAllHooks: true })
  const r: any = await w.launch(SESSION, facts)
  assert.equal(r.refused?.says, SAYS.rules.cannotHold(f, "no_hooks"))
  assert.deepEqual(w.docker.names(), [])
  fs.rmSync(f)
  await w.begin({ sessionId: SESSION2 })
})

test("TS-106: one that can't be read, isn't what it should be, or has no place inside is refused by its name, never dropped", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const refused = async (f: string, says: string): Promise<void> => {
    assert.equal(((await w.weigh()) as any).refused?.says, says)
    fs.rmSync(f, { recursive: true, force: true })
  }
  for (const n of ["managed-settings.json", "managed-settings.d/a.json"]) {
    for (const text of ["{ not json", "[]", '"x"', ""]) {
      const f = put(w, n, text)
      await refused(f, SAYS.rules.unreadable(f))
    }
    const f = path.join(placeOf(w), n)
    fs.symlinkSync(path.join(placeOf(w), "nowhere"), f)
    await refused(f, SAYS.rules.unreadable(f))
    fs.mkdirSync(f)
    await refused(f, SAYS.rules.unreadable(f))
  }
  const servers = put(w, "managed-mcp.json", '{"mcpServers":{}}')
  await refused(servers, SAYS.rules.cannotHold(servers, "tool_servers"))
  const d = path.join(placeOf(w), "managed-settings.d")
  fs.rmSync(d, { recursive: true })
  fs.writeFileSync(d, "a file where the folder is")
  await refused(d, SAYS.rules.unreadable(d))
  await w.begin()
})
