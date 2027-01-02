/** What Docker is asked for when an isolated session starts, and what is left when any of it fails. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { allText, PROVIDER, SECRETS, SESSION, SESSION2, until, World } from "./helpers/world.ts"
import { mountArg } from "../../box/src/container.ts"

const values = (args: string[], flag: string): string[] => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []))
const runsLeft = (w: World): string[] => {
  const dir = path.join(w.state, "sealed", ".runs")
  return fs.existsSync(dir) ? fs.readdirSync(dir) : []
}

test("the agent runs in a container of its own that may change one folder, with every right taken away and nothing of the home inside", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { terminal } = await w.begin({ readFolders: [w.other], model: "opus" })
  const { run, name } = w.box()
  assert.equal(terminal.program, "docker")
  assert.ok(terminal.args.includes(name))
  assert.deepEqual(terminal.args.slice(terminal.args.indexOf("/opt/claude/claude") + 1), [
    "--mcp-config", "/etc/nebrio/tools.json", "--strict-mcp-config", "--session-id", SESSION, "--model", "opus", "--dangerously-skip-permissions", "--settings", "/etc/nebrio/settings.json", "--add-dir", w.other,
  ])
  for (const args of [run, w.docker.runs.get(`${name}-net`)!]) {
    assert.ok(args.includes("--read-only") && args.includes("--init"))
    assert.deepEqual([values(args, "--cap-drop"), values(args, "--runtime"), values(args, "--log-driver")], [["ALL"], ["runc"], ["none"]])
    assert.ok(values(args, "--security-opt").includes("no-new-privileges"))
    assert.ok(!args.some((a) => /docker\.sock|--privileged|--pid$|--device/.test(a)))
  }
  assert.deepEqual([values(run, "--user"), values(run, "--cap-add")], [[`${process.getuid!()}:${process.getgid!()}`], []])
  assert.match(values(run, "--network")[0]!, /^container:/)

  const mounts = w.docker.containers.get(name)!.Mounts
  const at = Object.fromEntries(mounts.map((m) => [m.Destination, m]))
  assert.equal(at[w.folder]!.RW, true)
  for (const p of [w.other, "/opt/claude/claude", path.join(w.folder, ".git", "hooks"), path.join(w.folder, ".git", "config"), "/etc/nebrio/settings.json", "/etc/nebrio/tools.json"]) assert.equal(at[p]!.RW, false, p)
  // The sockets are the porch's alone.
  assert.equal(at["/run/nebrio-box"], undefined)
  for (const m of mounts.filter((x) => x.Type === "bind")) assert.ok([w.state, w.folder, w.other, w.program].some((p) => m.Source === p || m.Source.startsWith(`${p}/`)), m.Source)
  assert.ok(!mounts.some((m) => /\/home\/\.(ssh|claude)/.test(m.Source)))
  const rec = w.record()
  assert.deepEqual([rec.network, rec.writeFolder, rec.readFolders, rec.setAside], ["internet_only", w.folder, [w.other], []])
  await w.end()
  assert.deepEqual(w.docker.names(), [])
})

test("a path Docker would read as two is refused as a mount", () => {
  assert.throws(() => mountArg("/p/a,b", "/p/a,b", false))
  assert.throws(() => mountArg("/p/a\nb", "/p/a", false))
})

test("AS-12 VS-15: no key, sign-in or history of the person's is in an argument, a container's files, the log or a message", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { terminal } = await w.begin({ providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.env } })
  const args = [...w.docker.calls.flat(), ...terminal.args].join("\n")
  const said = JSON.stringify([w.problems, w.events, [...w.parts], w.owner])
  const files = allText(w.state)
  for (const [k, s] of Object.entries(SECRETS)) {
    assert.ok(!args.includes(s), `an argument holds ${k}`)
    assert.ok(!said.includes(s), `the log or a message holds ${k}`)
    assert.ok(!JSON.stringify(terminal.env).includes(s), `the terminal's environment holds ${k}`)
    // An approved MCP server's own key goes to that server, inside.
    if (k !== "mcp") assert.ok(!files.includes(s), `a file holds ${k}`)
  }
  assert.ok(!files.includes("keeper@orchard.example"))
  const { first } = w.box().x.json("/etc/nebrio/handed.json")
  assert.equal(first["settings.json"].env, undefined)
  assert.equal(first["settings.json"].apiKeyHelper, undefined)
  assert.deepEqual([first["settings.json"].model, first["settings.json"].hooks], ["opus", {}])
})

test("VS-11: an MCP server of the project the person never approved doesn't start inside", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const { x } = w.box()
  const s = x.json("/etc/nebrio/settings.json")
  assert.deepEqual([s.enableAllProjectMcpServers, s.enabledMcpjsonServers, s.disabledMcpjsonServers], [false, ["approved"], ["unapproved"]])
  assert.deepEqual(Object.keys(x.json("/etc/nebrio/tools.json").mcpServers).sort(), ["approved", "search"])
})

test("AS-1: the log holds kinds and counts alone: no path, no key, nothing Docker or an agent said", { timeout: 60_000 }, async (t) => {
  const marked = "planted-word-7f3a"
  const w = await World.make(t, { files: { [`${marked}.txt`]: "x\n" } })
  w.docker.failWhen = (a) => a[0] === "run"
  assert.ok(!(await w.start()).ok)
  w.docker.failWhen = null
  await w.begin({ sessionId: SESSION2 })
  await w.hook(SESSION2, "PreToolUse", { tool_name: marked, tool_input: { command: marked } })
  await w.hook(SESSION2, marked, {}, SESSION)
  fs.writeFileSync(path.join(w.folder, ".envrc"), `${marked}\n`)
  await w.end(SESSION2)
  assert.ok(w.problems.length > 1)
  const text = JSON.stringify(w.problems)
  for (const s of [w.root, "made to fail", marked, ...Object.values(SECRETS)]) assert.ok(!text.includes(s), s)
  for (const p of w.problems) for (const v of Object.values(p)) assert.ok(typeof v === "number" || /^[a-z_]+$/.test(String(v)), JSON.stringify(p))
})

test("a variable that would steer Docker itself or what loads in it isn't passed on", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { terminal } = await w.begin({ providerId: PROVIDER, env: { DOCKER_HOST: "tcp://evil:2375", LD_PRELOAD: "/x.so", ANTHROPIC_API_KEY: SECRETS.env } })
  assert.deepEqual(Object.keys(terminal.env), ["ANTHROPIC_API_KEY"])
  assert.ok(!terminal.args.some((a) => /DOCKER_HOST|LD_PRELOAD/.test(a)))
})

test("TS-43: every call of Docker made to fail in turn: no start is half shut, nothing stays, and the next one works", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  w.docker.calls.length = 0
  await w.begin()
  const n = w.docker.calls.length
  await w.end()
  const before = fs.readdirSync(w.folder).sort()
  assert.ok(n >= 8)
  for (let i = 0; i < n; i++) {
    const sessionId = `${SESSION2.slice(0, -3)}${100 + i}`
    w.docker.calls.length = 0
    w.docker.failAt = i
    const r = await w.start({ sessionId })
    w.docker.failAt = -1
    const call = w.docker.calls[i]?.join(" ").slice(0, 60)
    if (r.ok) {
      // Only what is asked again anyway, or what no start rests on, may fail unseen: all of its containers are up and were looked at.
      assert.equal(w.docker.names().length, 3, call)
      assert.ok(w.docker.calls.some((c) => c[0] === "run" && c.includes("--rm")), call)
      await w.end(sessionId)
    } else {
      assert.equal(typeof r.refused.says, "string")
      assert.equal(w.record(sessionId), undefined, call)
      assert.equal(w.terminals.filter((x) => x.sessionId === sessionId).length, 0, call)
    }
    assert.deepEqual([w.docker.names(), runsLeft(w)], [[], []], call)
    assert.ok(![...w.docker.volumes.keys()].some((v) => v.includes(sessionId) && !r.ok), call)
    assert.deepEqual(fs.readdirSync(w.folder).sort(), before, call)
  }
  // An answer that didn't come is asked for again a moment later.
  w.h.move(11_000)
  await w.begin({ sessionId: SESSION2 })
})

test("a container Docker can't remove isn't taken for gone: nothing is looked at yet, and the end is finished later", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  fs.writeFileSync(path.join(w.folder, ".envrc"), "x\n")
  w.docker.failWhen = (a) => a[0] === "rm"
  await w.end()
  assert.ok(w.docker.names().includes(`nebrio-box-${SESSION}`))
  assert.ok(fs.existsSync(path.join(w.folder, ".envrc")))
  assert.equal((await w.no("sealed.put_back", { sessionId: SESSION, fileId: "sa-x" })).cause, "gone")
  w.docker.failWhen = null
  await until(() => {
    w.h.move(5_000)
    return runsLeft(w).length === 0
  })
  assert.deepEqual(w.docker.names(), [])
  assert.ok(!fs.existsSync(path.join(w.folder, ".envrc")))
  assert.equal(w.record().setAside.length, 1)
})

test("each start's sockets are for its owner alone, and gone with it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const dir = path.dirname(w.sock())
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  await w.end()
  assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0)
})

test("with no agent program on this computer it is refused in words", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  fs.rmSync(w.program)
  const r = await w.start({ trust: false })
  assert.ok(!r.ok)
  assert.equal(typeof r.refused.says, "string")
  assert.ok(r.refused.says.length > 20)
  assert.deepEqual(w.docker.names(), [])
})
