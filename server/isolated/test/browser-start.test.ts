/** A start with a browser: the second image, what its container may and has, where it is refused, and how it goes on after the server's restart. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { webUser } from "../../box/src/door/containers.ts"
import { browserImage, IMAGE_SOURCE, stepOf } from "../../box/src/image.ts"
import { SAYS } from "../../box/src/words.ts"
import { AGENT, refused, running, ask } from "./helpers/commands.ts"
import { NARROW, NO_INTERNET } from "./helpers/shelf.ts"
import { SESSION, SESSION2, until, World, type Asked, type WorldOptions } from "./helpers/world.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"

const TIMEOUT = { timeout: 30_000 }
const of = (a: string[], flag: string): string[] => a.flatMap((x, i) => (a[i - 1] === flag ? [x] : []))
const uid = process.getuid!()
const gid = process.getgid!()
const web = String(webUser(uid, gid))
const builds = (w: World) => w.docker.calls.filter((c) => c[0] === "build")
const refusal = (r: any): string => {
  assert.equal(r.ok, false, JSON.stringify(r))
  return r.refused.says
}
/** The image with the browser is there: it is made when the first asks for it, who hears that. */
async function made(t: TestContext, o: WorldOptions = {}): Promise<World> {
  const w = await World.make(t, o)
  const before = builds(w).length
  assert.equal(refusal(await w.start({ browser: true, sessionId: randomUUID() })), SAYS.door.browserComes)
  await until(() => builds(w).length > before && fs.existsSync(path.join(w.state, "sealed", "image.browser.json")))
  w.docker.calls.length = 0
  return w
}
const image = (w: World, name: string): string => JSON.parse(fs.readFileSync(path.join(w.state, "sealed", name), "utf8")).imageId

test("TS-83 TS-54: the second image, the right to start another user and no other, a profile in memory alone, and nothing more mounted than without", TIMEOUT, async (t) => {
  const w = await made(t)
  await w.begin()
  const plain = w.box().run
  await w.end()
  const { terminal } = await w.begin({ browser: true, sessionId: SESSION2 })
  const [agent, porch] = [w.box(SESSION2).run, w.docker.runs.get(`nebrio-box-${SESSION2}-net`)!]
  assert.deepEqual([agent.includes(image(w, "image.browser.json")), porch.includes(image(w, "image.browser.json")), plain.includes(image(w, "image.browser.json"))], [true, true, false])
  assert.deepEqual(of(agent, "--cap-add"), ["SETUID", "SETGID", "SETPCAP"])
  assert.deepEqual([of(plain, "--cap-add"), of(plain, "--user")], [[], [`${uid}:${gid}`]], "one without a browser has no right at all")
  assert.deepEqual(of(agent, "--cap-drop"), ["ALL"])
  assert.ok(of(agent, "--security-opt").includes("no-new-privileges") && agent.includes("--read-only"))
  const profile = of(agent, "--tmpfs").find((m) => m.startsWith("/run/web:"))!
  assert.ok(profile.includes("mode=0700") && profile.includes(`uid=${web},gid=${web}`), profile)
  // The home inside is shut to the browser's user; without a browser there is nobody to shut it to.
  assert.match(of(agent, "--tmpfs").find((m) => m.startsWith("/home/sealed:"))!, /mode=0700/)
  const to = (a: string[]) => of(a, "--mount").map((m) => /dst=([^,]+)/.exec(m)![1])
  assert.deepEqual(to(agent), to(plain))
  assert.ok(of(agent, "-e").includes(`NEBRIO_BOX_WEB=${web}`) && of(porch, "-e").includes("NEBRIO_BOX_WEB=1"))
  assert.ok(!of(plain, "-e").some((e) => e.startsWith("NEBRIO_BOX_WEB")))
  assert.ok(!agent.some((a) => a === "-p" || a.startsWith("--publish")))
  assert.equal(of(terminal.args, "-u")[0], `${uid}:${gid}`, "the agent itself runs as the session's user")
  assert.equal(w.record(SESSION2).browser, true)
  const names = w.docker.names()
  await w.end(SESSION2)
  assert.deepEqual(w.docker.names(), [])
  for (const n of names) assert.ok(w.docker.calls.some((c) => c[0] === "rm" && c.includes("-v") && c.at(-1) === n), "its profile goes with it")
})

test("its tools are the session's own, for the folder it changes; on a copy that is the copy's top; without a browser there are none", TIMEOUT, async (t) => {
  const w = await made(t, { files: { "a.txt": "a\n", "sub/b.txt": "b\n" } })
  const tools = (id: string) => w.box(id).x.json("/etc/nebrio/tools.json")
  await w.begin({ browser: true })
  assert.deepEqual(tools(SESSION).mcpServers["nebrio-browser"], { type: "stdio", command: "/usr/bin/python3", args: ["-I", "/usr/local/lib/nebrio-box/pages.py", w.folder, "/home/sealed/.nebrio-browser"], env: {} })
  await w.end()
  await w.begin({ sessionId: SESSION2 })
  assert.equal(tools(SESSION2).mcpServers["nebrio-browser"], undefined)
  await w.end(SESSION2)
  const id = randomUUID()
  await w.begin({ sessionId: id, folder: path.join(w.folder, "sub"), onCopy: true, browser: true })
  const at = tools(id).mcpServers["nebrio-browser"].args[2] as string
  assert.ok(at.endsWith("/copy") && at.startsWith(fs.realpathSync(w.state)) && fs.existsSync(path.join(at, "sub", "b.txt")), at)
})

test("TS-83: made with more or other rights than a browser needs, nothing is started", { timeout: 60_000 }, async (t) => {
  const w = await made(t)
  for (const wrong of [["CAP_SETUID", "CAP_SETGID", "CAP_SETPCAP", "CAP_NET_ADMIN"], ["CAP_SETUID"], []]) {
    w.docker.tweak = (k, c) => {
      if (k === "agent") c.HostConfig.CapAdd = wrong
    }
    const r: any = await w.start({ browser: true, sessionId: randomUUID() })
    assert.equal(r.refused?.cause, "not_shut", wrong.join())
    assert.deepEqual(w.docker.names(), [])
  }
})

test("TS-83: without internet or held to a list there is none, and the filter isn't opened for it; where it was seen to run behind the filter it does", TIMEOUT, async (t) => {
  const w = await made(t)
  for (const less of [NO_INTERNET, NARROW("docs.python.org")]) {
    const r: any = await w.start({ network: "less", less, browser: true, sessionId: randomUUID() })
    assert.deepEqual([r.refused?.cause, r.refused?.field, r.refused?.says], ["forbidden", "sealed.browser", CHOICE_SAYS.browserNotShut])
  }
  assert.deepEqual(w.docker.names(), [])
  const v = await made(t, { extra: { browserWhenShut: true } })
  const r = await v.begin({ network: "less", less: NO_INTERNET, browser: true })
  assert.ok(of(v.box().run, "-e").includes("NEBRIO_BOX_SHUT=1") && r.terminal.args.includes("/usr/local/lib/nebrio-box/shut.py"))
})

test("the second image is made when it is first asked for: said meanwhile, said when it failed, there afterwards; the first isn't touched", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const before = builds(w).length
  await w.begin()
  await w.end()
  assert.equal(builds(w).length, before, "nobody asked for a browser yet")
  w.docker.failWhen = (a) => a[0] === "build"
  const start = (o: Asked = {}) => w.start({ browser: true, sessionId: randomUUID(), ...o })
  assert.equal(refusal(await start()), SAYS.door.browserComes)
  await until(() => w.problems.some((p) => p.kind === "docker_failed" && p.step === "build"))
  w.docker.failWhen = null
  assert.match(refusal(await start()), /^The container image with the browser couldn't be made\. .+ It is tried again now\.$/)
  await until(() => fs.existsSync(path.join(w.state, "sealed", "image.browser.json")))
  assert.ok((await start()).ok)
  const last = builds(w).at(-1)!
  assert.match(of(last, "-f")[0]!, /\/Dockerfile\.browser$/)
  assert.ok(of(last, "--build-arg").includes(`NEBRIO_BOX_WEB=${web}`))
})

test("every file the second image takes is there and goes in; its steps are said", () => {
  const files = browserImage(47_403).files
  const text = fs.readFileSync(path.join(IMAGE_SOURCE, "Dockerfile.browser"), "utf8")
  const copied = [...text.matchAll(/^COPY (.*) \S+$/gm)].flatMap((m) => m[1]!.split(" "))
  assert.deepEqual([...copied].sort(), files.slice(1).sort())
  for (const f of files) assert.ok(fs.existsSync(path.join(IMAGE_SOURCE, f)), f)
  assert.equal(stepOf("#7 [3/6] RUN apt-get update  && apt-get install -y --no-install-recommends chromium fonts-dejavu-core")!.says, SAYS.imageSteps.browser)
})

test("after the server's restart it goes on behind the same door, looked at for the same rights", TIMEOUT, async (t) => {
  for (const same of [true, false]) {
    const w = await made(t)
    await w.begin({ browser: true })
    await w.restart({ while: () => {
      if (!same) w.docker.tweak = (k, c) => {
        if (k === "agent") c.HostConfig.CapAdd = []
      }
    } })
    await until(() => (same ? fs.existsSync(w.sock()) : w.docker.names().length === 0))
    assert.equal(w.parts.get(SESSION)?.sealedEnd === undefined, same)
    assert.equal(w.record().browser, true)
  }
})

test("an agent may start one with a browser, and not beyond what a browser is allowed for", TIMEOUT, async (t) => {
  const w = await made(t)
  const id = await running(w, 1, { browser: true, startedBy: AGENT })
  assert.equal(w.record(id).browser, true)
  assert.ok(of(w.box(id).run, "--cap-add").includes("SETUID"))
  assert.equal(refused(await ask(w, 2, { browser: true, startedBy: AGENT, noInternet: true }), 1, "other"), CHOICE_SAYS.browserNotShut)
})

test("TS-54: the container's first program: the browser's keeper as its own user, one word for both sides, and then the session's user itself", TIMEOUT, (t) => {
  // Its commands that need a container are stand-ins which write down what they were asked, and run the rest.
  const dir = path.join(SCRATCH, `first-${randomUUID().slice(0, 8)}`)
  fs.mkdirSync(path.join(dir, "home"), { recursive: true })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const at = (n: string) => path.join(dir, n)
  const put = (n: string, s: string) => fs.writeFileSync(at(n), s, { mode: 0o755 })
  put("id", `#!/bin/sh\necho "\${AS:-0}"\n`)
  put("setpriv", `#!/bin/sh\necho "$*" >> ${at("log")}\nAS=\${1#--reuid=}; export AS\nwhile [ "\${1#--}" != "$1" ]; do shift; done\nexec "$@"\n`)
  put("web.py", `import sys,os\nopen(${JSON.stringify(at("web"))},"w").write(sys.stdin.readline()+repr(sorted(os.environ)))\n`)
  put("setup.py", "")
  put("said.py", `import sys\nopen(${JSON.stringify(at("ready"))},"w").write(sys.argv[1])\n`)
  put("sleep", "#!/bin/sh\ntrue\n")
  put("agent.sh", fs.readFileSync(path.join(IMAGE_SOURCE, "agent.sh"), "utf8").replaceAll("/usr/local/lib/nebrio-box/", `${dir}/`).replace(/^PATH=/m, `PATH=${dir}:`))
  put("shut.py", fs.readFileSync(path.join(IMAGE_SOURCE, "shut.py"), "utf8"))
  const run = (more: Record<string, string>): string => {
    for (const n of ["log", "web", "ready"]) fs.rmSync(at(n), { force: true })
    try {
      execFileSync("/bin/sh", [at("agent.sh")], { env: { NEBRIO_BOX_HOME: at("home"), NEBRIO_BOX_CWD: "/x", NEBRIO_BOX_UID: "1000", NEBRIO_BOX_GID: "1000", SECRET: "s", ...more }, stdio: "ignore" })
    } catch {
      /* it says why itself */
    }
    return fs.readFileSync(at("ready"), "utf8")
  }
  for (const shut of [{}, { NEBRIO_BOX_SHUT: "1" }] as Record<string, string>[]) {
    assert.equal(run({ NEBRIO_BOX_WEB: "61000", ...shut }), "ok")
    const word = fs.readFileSync(at("home/.nebrio-browser"), "utf8")
    assert.match(word, /^[0-9a-f]{64}\n$/)
    assert.equal(fs.statSync(at("home/.nebrio-browser")).mode & 0o777, 0o600)
    const log = fs.readFileSync(at("log"), "utf8").trim().split("\n")
    assert.equal(log.length, 3)
    for (const l of log) assert.ok(l.includes("--clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs") && !l.includes(word.trim()), l)
    assert.equal(log.filter((l) => l.startsWith("--reuid=1000 --regid=1000 ")).length, 2)
    assert.equal(log.find((l) => l.startsWith("--reuid=61000 --regid=61000 "))!.includes("shut.py"), "NEBRIO_BOX_SHUT" in shut)
    for (let i = 0; i < 100 && !(fs.existsSync(at("web")) && fs.statSync(at("web")).size > 0); i++) execFileSync("/bin/sleep", ["0.05"])
    const got = fs.readFileSync(at("web"), "utf8")
    assert.ok(got.startsWith(word), "the same word")
    assert.ok(!got.includes("SECRET") && !got.includes("NEBRIO_BOX_UID"), got)
    fs.rmSync(at("home/.nebrio-browser"))
  }
  for (const no of [{ NEBRIO_BOX_WEB: "1000" }, { NEBRIO_BOX_WEB: "0" }, { NEBRIO_BOX_WEB: "61000", AS: "1000" }] as Record<string, string>[]) assert.equal(run(no), "browser", JSON.stringify(no))
  assert.equal(run({}), "the session's user can't be root")
  assert.equal(run({ AS: "1000" }), "ok")
})
