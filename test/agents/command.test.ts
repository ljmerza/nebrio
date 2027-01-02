/** What really runs below a fake agent: commands that start other fake agents, let go of them, end without a word, and end with the one that started them. */
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { folder } from "../folder.ts"
import { FakeNebrio } from "../programs/nebrio.ts"
import { setUp, idle, summaries, ID, results } from "./claude/set-up.ts"
import { programIn } from "./command.ts"
import { installClaude, installCodex } from "./fake-agent.ts"
import { Gates } from "./gates.ts"
import { agentsBelow, alive, below, until } from "./processes.ts"
import { announces, leavesRunning, quoted, startsAll, vanishes } from "./scripts.ts"

const T = { timeout: 40_000, skip: process.platform === "linux" ? false : "looks at /proc" }

test("a dozen fake agents under one command: each is found below the session, by its path, until it ends", T, async (t) => {
  let path = ""
  let codex!: ReturnType<typeof installCodex>
  let builder!: ReturnType<typeof installClaude>
  const s = await setUp(t, ({ at }) => {
    for (const d of ["b", "c"]) mkdirSync(join(at, d))
    builder = installClaude(join(at, "b"), { turns: [{ steps: [{ until: "built" }, { say: "Built." }] }] })
    codex = installCodex(join(at, "c"), { turns: [{ steps: [{ until: "built" }, { say: "Built." }] }] })
    path = builder.path
    const one = [...Array(6).keys()].map((i) => `${quoted(builder.path)} -p "part ${i}"`)
    const other = [...Array(6).keys()].map((i) => `${quoted(codex.path)} exec "part ${i}"`)
    return { turns: [{ steps: [{ background: { command: startsAll([...one, ...other]), description: "Build it all" } }, { say: "Twelve build." }] }] }
  }, { hooks: ["Stop"] })
  const w = s.window(["go"])
  assert.deepEqual((await s.hooks.next("Stop")).body.background_tasks.map((b: any) => b.description), ["Build it all"])
  const pid = await until(() => s.agent.marks[0]?.pid)
  const found = await until(() => agentsBelow(pid).length === 12 && agentsBelow(pid))
  assert.deepEqual([found.filter((f) => f.path === path && f.args[0] === "-p").length, found.filter((f) => f.path === codex.path && f.args[0] === "exec").length], [6, 6])
  await until(() => builder.marks.length + codex.marks.length === 12)
  builder.open("built")
  codex.open("built")
  await until(() => s.notices().length === 1)
  assert.deepEqual(summaries(s.notices()), ['Background command "Build it all" completed (exit code 0)'])
  await until(() => agentsBelow(pid).length === 0)
  await w.until(idle)
})

test("one that lets go: below the session until the gate opens, then a process without it as a parent, and it works on", T, async (t) => {
  let builder!: ReturnType<typeof installClaude>
  const s = await setUp(t, ({ at }) => {
    mkdirSync(join(at, "b"))
    builder = installClaude(join(at, "b"), { letsGo: "let-go", turns: [{ steps: [{ until: "built" }, { say: "Built." }] }] })
    return { turns: [{ steps: [{ background: { command: `${quoted(builder.path)} -p build`, description: "Build" } }, { say: "It builds." }] }] }
  }, { hooks: ["Stop"] })
  s.window(["go"])
  await s.hooks.next("Stop")
  const session = await until(() => s.agent.marks[0]?.pid)
  await builder.reached("built")
  const [seen] = agentsBelow(session)
  assert.deepEqual([seen.path, seen.args, builder.marks.map((m) => m.pid)], [builder.path, ["-p", "build"], [seen.pid]], "one run, one mark, the one that stays")
  builder.open("let-go")
  await until(() => agentsBelow(session).length === 0)
  assert.equal(alive(seen.pid), true)
  await until(() => s.notices().length === 1) // the command that started it has ended
  builder.open("built")
  await until(() => !alive(seen.pid))
})
test("one that lets go at once is never needed below the session", T, async (t) => {
  const at = folder(t)
  const agent = installCodex(at, { letsGo: true, turns: [{ steps: [{ until: "built" }] }] })
  execFileSync(agent.path, ["exec", "build"], { cwd: at, env: { ...process.env, HOME: at }, stdio: "ignore" })
  await agent.reached("built")
  const [{ pid, args }] = agent.marks
  assert.deepEqual([args, alive(pid), agentsBelow(process.pid)], [["exec", "build"], true, []])
  agent.open("built")
  await until(() => !alive(pid))
})

test("what a command left running goes on when it has ended", T, async (t) => {
  const s = await setUp(t, ({ agent }) => ({ turns: [{ steps: [{ runs: leavesRunning(`(${agent.gates.shell("server")})`) }, { say: "It serves." }] }] }), { hooks: ["Stop"] })
  const w = s.window(["go"])
  await s.hooks.next("Stop")
  await s.agent.reached("server")
  await w.until((x) => idle(x) && x.includes("It serves."))
  assert.equal(results(s.lines(), "Bash")[0].toolUseResult.stdout, "")
  // Its shell has ended, so it is no longer below the session.
  assert.equal(below(s.agent.marks[0].pid).some((p) => p.words.join(" ").includes("at-server")), false)
  s.agent.open("server")
})

test("a real command: its output and exit code, its surroundings, and what it passes on", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ runs: 'echo "$CLAUDECODE $CLAUDE_CODE_SESSION_ID $NEBRIO_SESSION_KEY $CLAUDE_PID"; pwd' }, { runs: "echo no >&2; exit 3" }, { background: { command: "echo late; exit 4", description: "Late" } }, { until: "on" }, { say: "a" }] }] })
  const w = s.window(["go"], { env: { NEBRIO_SESSION_KEY: "made-up-key" } })
  await until(() => s.notices().length === 1)
  const [one, two] = results(s.lines(), "Bash")
  assert.equal(one.toolUseResult.stdout, `1 ${ID} made-up-key ${s.agent.marks[0].pid}\n${realpathSync(s.cwd)}`)
  assert.equal(two.message.content[0].content, "Exit code 3\nno")
  assert.match(s.notices()[0], /<status>failed<\/status>\n<summary>Background command "Late" failed with exit code 4/)
  assert.equal(readFileSync(/<output-file>(.*)</.exec(s.notices()[0])![1], "utf8"), "late\n\n[exited with code 4]\n")
  s.agent.open("on")
  await w.until((x) => idle(x) && x.includes("● a"))
})

test("a stopped helper's commands end, what let go of them too; the session's own goes on after an interrupt", T, async (t) => {
  let builder!: ReturnType<typeof installClaude>
  const s = await setUp(t, ({ at, agent }) => {
    mkdirSync(join(at, "b"))
    builder = installClaude(join(at, "b"), { letsGo: true, turns: [{ steps: [{ until: "never" }] }] })
    return { turns: [{ steps: [{ background: { command: agent.gates.shell("own"), description: "Own" } }, { helper: { description: "Builds", prompt: "Build.", background: true, steps: [{ runs: `${quoted(builder.path)} -p build; ${agent.gates.shell("helper")}` }] } }, { until: "turn" }, { stops: "Builds" }, { runs: agent.gates.shell("front") }] }] }
  })
  const w = s.window(["go"])
  await builder.reached("never")
  await s.agent.reached("helper")
  const [{ pid }] = builder.marks
  assert.equal(alive(pid), true)
  s.agent.open("turn")
  await until(() => !alive(pid))
  await s.agent.reached("front")
  const shells = () => below(s.agent.marks[0].pid).filter((p) => p.words[0] === "/bin/sh").map((p) => ["own", "helper", "front"].find((g) => p.words.join(" ").includes(`at-${g}`)))
  assert.deepEqual(new Set(shells()), new Set(["own", "front"]))
  w.type("\u001b")
  await until(() => shells().join() === "own")
  s.agent.open("own")
  await until(() => summaries(s.notices()).includes('Background command "Own" completed (exit code 0)'))
})

test("at its end a session stops what it runs; killed, it leaves it running", T, async (t) => {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    let builder!: ReturnType<typeof installClaude>
    const s = await setUp(t, ({ at }) => {
      mkdirSync(join(at, "b"))
      builder = installClaude(join(at, "b"), { turns: [{ steps: [{ until: "built" }] }] })
      return { turns: [{ steps: [{ background: { command: `${quoted(builder.path)} -p build`, description: "Build" } }, { say: "a" }] }] }
    })
    s.window(["go"])
    await builder.reached("built")
    const session = s.agent.marks[0].pid
    const { pid } = builder.marks[0]
    process.kill(session, signal)
    await until(() => !alive(session))
    if (signal === "SIGTERM") {
      await until(() => !alive(pid))
      assert.deepEqual(summaries(s.notices()), ['Background command "Build" was stopped'])
      const output = /written to: (\S+)\. You/.exec(results(s.lines(), "Bash")[0].message.content[0].content)![1]
      assert.match(readFileSync(output, "utf8"), /\n\[killed\]\n$/)
    } else {
      assert.deepEqual([alive(pid), s.notices()], [true, []])
      builder.open("built")
      await until(() => !alive(pid))
    }
  }
})

test("a command it still waits for ends with the session too", T, async (t) => {
  const s = await setUp(t, ({ agent }) => ({ turns: [{ steps: [{ runs: `echo $$ > pid; ${agent.gates.shell("front")}` }] }] }))
  s.window(["go"])
  await s.agent.reached("front")
  const pid = Number(readFileSync(join(s.cwd, "pid"), "utf8"))
  process.kill(s.agent.marks[0].pid, "SIGTERM")
  await until(() => !alive(pid))
})

test("a builder that ends without a word, and a script that does", T, async (t) => {
  let nebrio!: FakeNebrio
  const s = await setUp(t, ({ at, agent }) => {
    mkdirSync(join(at, "b"))
    const builder = installClaude(join(at, "b"), { turns: [{ steps: [{ say: "I begin." }, { crash: true }] }] })
    nebrio = new FakeNebrio(at, { sessions: { "made-up-key": ID } })
    return { turns: [{ steps: [{ background: { command: `${quoted(builder.path)} -p build`, description: "Build", untold: true } }, { background: { command: vanishes(nebrio.path, { name: "Site", until: { gates: agent.gates, gate: "site" } }), description: "Script", untold: true } }, { background: { command: announces(nebrio.path, { name: "Songs", until: { gates: agent.gates, gate: "songs" } }), description: "Songs" } }, { say: "They run." }] }, { steps: [{ say: "Songs done." }] }] }
  }, { hooks: ["Stop"] })
  s.window(["go"], { env: { NEBRIO_SESSION_KEY: "made-up-key" } })
  await s.agent.reached("site")
  await s.agent.reached("songs")
  const site = nebrio.books.work.find((x) => x.name === "Site")!
  assert.ok(below(s.agent.marks[0].pid).some((p) => p.pid === site.pid), "it lives as long as the script that called")
  s.agent.open("site")
  await until(() => !alive(site.pid))
  s.agent.open("songs")
  await until(() => summaries(s.notices()).length === 1)
  assert.deepEqual(nebrio.books.work.map((x) => [x.name, x.sessionId, x.ended?.how]).sort(), [["Site", ID, undefined], ["Songs", ID, "done"]])
  assert.deepEqual(summaries(s.notices()), ['Background command "Songs" completed (exit code 0)'])
})

test("which agent a process is: by its command line, and nothing else is one", T, async (t) => {
  const at = folder(t)
  const agent = installCodex(at)
  const line = [process.execPath, "/x/test/agents/codex/program.ts", JSON.stringify({ folder: at, path: agent.path }), "exec", "go"]
  assert.deepEqual(programIn(line), { program: "codex", path: agent.path, args: ["exec", "go"] })
  assert.deepEqual(programIn([...line.slice(0, 3), "--fake-alone", "exec"])?.args, ["exec"])
  for (const other of [[], ["/bin/sh", "-c", agent.path], [process.execPath, "/x/program.ts", "{}"], [process.execPath, line[1], "no json"], ["fake-letting-go"]]) assert.equal(programIn(other), undefined)
})
test("a script at a gate goes on when it opens, and when its folder is gone", T, async (t) => {
  const at = folder(t)
  const gates = new Gates(join(at, "it's gates"))
  const ends = (gate: string) => new Promise<number | null>((d) => spawn("/bin/sh", ["-c", gates.shell(gate)]).on("exit", d))
  const [one, two] = [ends("one"), ends("two")]
  await Promise.all([gates.reached("one"), gates.reached("two")])
  gates.open("one")
  assert.equal(await one, 0)
  rmSync(join(at, "it's gates"), { recursive: true })
  assert.equal(await two, 0)
  assert.equal(existsSync(join(at, "it's gates")), false)
})
