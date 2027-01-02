import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { test, type TestContext } from "node:test"
import { installClaude } from "../agents/fake-agent.ts"
import { RealWindow } from "../agents/berth.ts"
import { folder } from "../folder.ts"
import { FakeDocker, type DockerPlay } from "./fake-docker.ts"

const T = { timeout: 60_000 }

function start(t: TestContext, play: DockerPlay = {}) {
  const at = folder(t)
  const docker = new FakeDocker(at, play)
  const run = (...args: string[]) => new Promise<{ code: number; out: string; err: string }>((done) => {
    const p = execFile(docker.path, args, (e, out, err) => done({ code: e ? Number(e.code) : 0, out: out.trimEnd(), err: err.trimEnd() }))
    p.stdin!.end()
  })
  /** One that has to work. */
  const ok = async (...args: string[]) => {
    const r = await run(...args)
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`)
    return r.out
  }
  const refused = async (words: RegExp, ...args: string[]) => {
    const r = await run(...args)
    assert.notEqual(r.code, 0)
    assert.match(r.err, words)
  }
  return { at, docker, run, ok, refused }
}

test("version and state; nobody behind it", T, async (t) => {
  const { docker, ok, run } = start(t, { version: "26.1.0" })
  assert.equal(await ok("version", "--format", "{{.Server.Version}}"), "26.1.0")
  assert.equal(JSON.parse(await ok("version", "--format", "{{json .}}")).Server.Version, "26.1.0")
  assert.equal(JSON.parse(await ok("info", "--format", "{{json .SecurityOptions}}"))[0], "name=seccomp,profile=builtin")
  docker.play({ down: true })
  for (const args of [["info"], ["ps"], ["version", "--format", "{{json .}}"]]) {
    const r = await run(...args)
    assert.deepEqual([r.code, /Cannot connect to the Docker daemon/.test(r.err)], [1, true])
  }
  assert.equal(docker.marks.length, 6)
})

test("two containers in one closed network, told as the real one tells it, and the lie a test wants", T, async (t) => {
  const { at, docker, ok } = start(t)
  const image = docker.image("nebrio-box:claude-1", { porch: { waits: true }, agent: { waits: true } })
  mkdirSync(join(at, "door"))
  await ok("run", "-d", "--name", "nebrio-box-s1-net", "--network", "none", "--label", "nebrio.box=1", "--label=nebrio.session=s1", "--cap-drop=ALL", "--security-opt", "no-new-privileges", "--mount", `type=bind,src=${join(at, "door")},dst=/door`, "nebrio-box:claude-1", "porch")
  await ok("run", "-dit", "--name=nebrio-box-s1", "--network=container:nebrio-box-s1-net", "--label=nebrio.box=1", "--memory=2g", "--cpus=1.5", "--read-only", "-v", "nebrio-box-home-s1:/home/agent", "--tmpfs", "/tmp:size=64m", image.id, "agent", "--resume")
  const [h, a] = JSON.parse(await ok("inspect", "nebrio-box-s1-net", "nebrio-box-s1"))
  assert.deepEqual([h.State.Running, h.HostConfig.NetworkMode, Object.keys(h.NetworkSettings.Networks), h.HostConfig.CapDrop, h.HostConfig.Privileged, h.Image], [true, "none", ["none"], ["ALL"], false, image.id])
  assert.deepEqual([h.Mounts[0].Type, h.Mounts[0].Destination, h.Mounts[0].RW], ["bind", "/door", true])
  assert.deepEqual([a.HostConfig.NetworkMode, a.NetworkSettings.Networks, a.HostConfig.Memory, a.HostConfig.NanoCpus, a.HostConfig.ReadonlyRootfs, a.Config.Cmd], [`container:${h.Id}`, {}, 2 * 1024 ** 3, 1.5e9, true, ["agent", "--resume"]])
  assert.deepEqual([a.Mounts[0].Type, a.Mounts[0].Name], ["volume", "nebrio-box-home-s1"])
  assert.equal(await ok("ps", "-q", "--no-trunc", "--filter", "label=nebrio.session=s1"), h.Id)
  assert.deepEqual((await ok("ps", "--format", "{{.Names}} {{.State}}")).split("\n").sort(), ["nebrio-box-s1 running", "nebrio-box-s1-net running"])
  docker.play({ lies: [{ name: "s1-net", at: "HostConfig.CapAdd", value: ["NET_ADMIN"] }, { name: "s1-net", at: "NetworkSettings.Networks.bridge", value: { IPAddress: "172.17.0.9" } }] })
  const lie = JSON.parse(await ok("inspect", "--format", "{{json .}}", "nebrio-box-s1-net"))
  assert.deepEqual([lie.HostConfig.CapAdd, Object.keys(lie.NetworkSettings.Networks)], [["NET_ADMIN"], ["none", "bridge"]])
  await ok("rm", "-f", "nebrio-box-s1", "nebrio-box-s1-net")
  assert.equal(docker.containers.length, 0)
})

test("what changes is told as it happens: a network joined by hand, an end, a kill", T, async (t) => {
  const { docker, ok, refused } = start(t)
  docker.image("box", { porch: { waits: true } })
  const watch = spawn(docker.path, ["events", "--since", "0", "--filter", "type=container", "--filter", "type=network", "--format", "{{json .}}"], { stdio: ["ignore", "pipe", "inherit"] })
  t.after(() => watch.kill())
  const told: any[] = []
  const waiting: (() => void)[] = []
  createInterface({ input: watch.stdout }).on("line", (l) => (told.push(JSON.parse(l)), waiting.splice(0).forEach((f) => f())))
  const until = async (action: string) => {
    for (;;) {
      const e = told.find((x) => x.Action === action)
      if (e) return e
      await new Promise<void>((d) => waiting.push(d))
    }
  }
  await ok("run", "-d", "--name", "h", "--network", "none", "box", "porch")
  assert.equal((await until("start")).Actor.Attributes.name, "h")
  await refused(/private \(none\) mode/, "network", "connect", "bridge", "h")
  await ok("network", "disconnect", "none", "h")
  await ok("network", "connect", "bridge", "h")
  assert.equal((await until("connect")).Actor.Attributes.container, docker.container("h")!.id)
  assert.equal(await ok("inspect", "-f", "{{json .NetworkSettings.Networks.bridge.IPAddress}}", "h"), '"172.17.0.2"')
  // Its program dies without anybody having asked for it.
  process.kill(docker.container("h")!.pid, "SIGKILL")
  assert.equal((await until("die")).Actor.Attributes.exitCode, "137")
  assert.equal(await ok("wait", "h"), "137")
})

test("one that stands still: it runs and does nothing, nothing is started in it, it goes on, and it can be removed as it stands", T, async (t) => {
  const { docker, ok, refused } = start(t)
  docker.image("box", { porch: { waits: true }, one: { says: "1\n" } })
  await ok("run", "-d", "--name", "h", "box", "porch")
  const stat = () => /^State:\s+(\S)/m.exec(readFileSync(`/proc/${docker.container("h")!.pid}/status`, "utf8"))![1]
  await refused(/is not paused/, "unpause", "h")
  await ok("pause", "h")
  assert.deepEqual([await ok("inspect", "-f", "{{.State.Status}} {{.State.Paused}} {{.State.Running}}", "h"), stat()], ["paused true true", "T"])
  await refused(/already paused/, "pause", "h")
  await refused(/is paused/, "exec", "h", "one")
  await ok("unpause", "h")
  assert.deepEqual([stat() === "T", await ok("exec", "h", "one")], [false, "1"])
  await ok("pause", "h")
  await ok("rm", "-f", "h")
  assert.equal(docker.containers.length, 0)
})

test("a computer of a given memory; an end for want of it is told as such, and not of the next run; silent until its gate opens", T, async (t) => {
  const { docker, ok } = start(t)
  docker.image("box", { porch: { waits: true } })
  docker.play({ memory: 8e9 })
  assert.equal(await ok("info", "--format", "{{.MemTotal}}"), "8000000000")
  await ok("run", "-d", "--name", "h", "box", "porch")
  docker.outOfMemory("h")
  assert.equal(await ok("wait", "h"), "137")
  assert.equal(await ok("inspect", "-f", "{{.State.OOMKilled}} {{.State.Status}}", "h"), "true exited")
  assert.ok(readFileSync(docker.state.events, "utf8").split("\n").some((l) => l && JSON.parse(l).Action === "oom"))
  await ok("start", "h")
  assert.equal(await ok("inspect", "-f", "{{.State.OOMKilled}} {{.State.Status}}", "h"), "false running")
  docker.play({ trouble: [{ args: [], until: "speaks" }] })
  let said = false
  const asked = ok("inspect", "-f", "{{.State.Status}}", "h").then((s) => ((said = true), s))
  await new Promise((d) => setTimeout(d, 300))
  assert.equal(said, false)
  docker.gates.open("speaks")
  assert.equal(await asked, "running")
  docker.play({})
  await ok("rm", "-f", "h")
})

test("its programs: words, an exit code, one not there, standard input, one stopped by its time", T, async (t) => {
  const { at, docker, ok, run } = start(t)
  writeFileSync(join(at, "deaf.mjs"), "process.on('SIGTERM', () => {}); console.log('here'); setInterval(() => {}, 1000)")
  docker.image("box", { lists: { says: "lo\n", exitCode: 3 }, cat: { path: "/bin/cat" }, deaf: { path: process.execPath, args: [join(at, "deaf.mjs")] }, tells: { path: process.execPath, args: ["-e", "console.log(process.env.A, process.env.HOME, process.argv.slice(1).join())"] } })
  assert.deepEqual(await run("run", "--rm", "box", "lists"), { code: 3, out: "lo", err: "" })
  assert.equal(docker.containers.length, 0)
  assert.equal((await run("run", "--rm", "box", "nothing")).code, 127)
  assert.equal(await ok("run", "--rm", "-e", "A=1", "box", "tells", "x"), "1 undefined x")
  const p = spawn(docker.path, ["run", "--rm", "-i", "box", "cat"])
  let back = ""
  p.stdout.on("data", (d) => (back += d))
  p.stdin.end("both ways")
  await new Promise((d) => p.on("close", d))
  assert.equal(back, "both ways")
  await ok("run", "-d", "--name", "d", "box", "deaf")
  while (!(await ok("logs", "d")).includes("here"));
  await ok("stop", "-t", "0", "d")
  assert.equal(docker.container("d")!.exitCode, 137)
  await ok("start", "d")
  assert.equal(docker.container("d")!.status, "running")
  // It doesn't end when its folder goes, as the others do.
  await ok("rm", "-f", "d")
})

test("a fake agent in it: its folder is a volume, its sign-in one file of another, its paths are the ones inside", T, async (t) => {
  const { at, docker, ok, refused } = start(t)
  const agent = installClaude(at)
  docker.image("box", { claude: { path: agent.path }, porch: { waits: true } })
  await ok("volume", "create", "--label", "nebrio.box=1", "signin")
  const mount = "type=volume,src=signin,dst=/agent/.claude/.credentials.json,volume-subpath=.credentials.json"
  await refused(/no such file or directory/, "create", "--mount", mount, "box", "claude")
  writeFileSync(join(docker.volume("signin"), ".credentials.json"), "made up")
  mkdirSync(join(at, "copy"))
  await ok("run", "-d", "--name", "s", "--mount", "type=volume,src=home,dst=/agent/.claude", "--mount", mount, "--mount", `type=bind,src=${join(at, "copy")},dst=/work,readonly`, "-w", "/work", "-e", "CLAUDE_CONFIG_DIR=/agent/.claude", "-e", "HOME=/agent/.claude", "box", "porch")
  const w = new RealWindow(docker.path, ["exec", "-it", "s", "claude", "--session-id", "3f0c9a52-7d1e-4b86-9a40-5c2e8d17b603", "hello"], { cwd: at, env: {} })
  t.after(() => w.end("SIGKILL"))
  await w.until("● Done.")
  assert.equal(readFileSync(join(docker.volume("home"), ".credentials.json"), "utf8"), "made up")
  assert.ok(existsSync(join(docker.volume("home"), "projects")))
  assert.deepEqual([agent.marks[0].cwd, agent.marks[0].env.includes("CLAUDE_CONFIG_DIR")], [join(at, "copy"), true])
  await refused(/volume is in use/, "volume", "rm", "home")
  // What runs in a container ends with it.
  await ok("rm", "-f", "s")
  await w.exited
  await ok("volume", "rm", "home")
  assert.equal(existsSync(docker.volume("home")), false)
})

test("an image is built from what stands on standard input, or isn't", T, async (t) => {
  const { docker, ok } = start(t, { programs: { claude: { waits: true } } })
  const build = (...args: string[]) => new Promise<number | null>((d) => {
    const p = spawn(docker.path, ["build", "-t", "nebrio-box:claude-2", "--label", "nebrio.box=1", "--build-arg", "CODEX=no", ...args, "-"], { stdio: ["pipe", "ignore", "ignore"] })
    p.on("close", d)
    p.stdin.end("FROM scratch\n")
  })
  assert.equal(await build(), 0)
  const [image] = JSON.parse(await ok("image", "inspect", "nebrio-box:claude-2"))
  assert.deepEqual([image.RepoTags, image.Config.Labels, docker.recipes], [["nebrio-box:claude-2"], { "nebrio.box": "1" }, ["FROM scratch\n"]])
  assert.equal(await ok("images", "--filter", "reference=nebrio-box", "--format", "{{.Tag}}"), "claude-2")
  docker.play({ build: { errors: "ERROR: failed to solve: made up", until: "build" } })
  const slow = build()
  await docker.gates.reached("build")
  docker.gates.open("build")
  assert.equal(await slow, 1)
  await ok("image", "rm", "nebrio-box:claude-2")
  assert.equal(await ok("images", "-q"), "")
})

test("refused: an option it doesn't know, a name twice, a missing image, network or folder, a word, a format; trouble as told", T, async (t) => {
  const { docker, run, ok, refused } = start(t, { version: "25.0.0", trouble: [{ args: ["inspect"], errors: "Error response from daemon: made up", times: 1 }] })
  docker.image("box", { porch: { waits: true } })
  await ok("create", "--name", "a", "box", "porch")
  await refused(/unknown flag: --publish-everything/, "run", "--publish-everything", "box")
  await refused(/name "\/a" is already in use/, "create", "--name", "a", "box")
  await refused(/Unable to find image 'other'/, "run", "other")
  await refused(/network lan not found/, "run", "--network", "lan", "box")
  await refused(/bind source path does not exist/, "run", "--mount", "type=bind,src=/made/up,dst=/x", "box")
  await refused(/unexpected key 'volume-subpath'/, "create", "--mount", "type=volume,src=v,dst=/x,volume-subpath=y", "box")
  await refused(/is not a docker command/, "export", "a")
  await refused(/can't follow the format/, "ps", "-a", "--format", "{{range .}}x{{end}}")
  await refused(/is not running/, "exec", "a", "porch")
  await refused(/No such container: b/, "stop", "b")
  await refused(/made up/, "inspect", "a")
  assert.equal((await run("inspect", "a")).code, 0)
  await refused(/No such object: b/, "inspect", "b")
})

test("several processes change what is kept one after the other: nothing is lost", T, async (t) => {
  const { docker } = start(t)
  const script = `import { DockerState } from ${JSON.stringify(new URL("state.ts", import.meta.url).href)}
const s = new DockerState(${JSON.stringify(docker.folder)})
for (let i = 0; i < 60; i++) s.change((k) => (k.volumes[process.argv[1] + i] = { name: "", labels: {}, created: "" }))`
  await Promise.all(["a", "b", "c"].map((n) => new Promise<void>((d, fail) => execFile(process.execPath, ["--input-type=module", "-e", script, n], (e) => (e ? fail(e) : d())))))
  assert.equal(Object.keys(docker.state.read().volumes).length, 180)
})
