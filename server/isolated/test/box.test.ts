/** The sign-in isolated sessions have of their own: one file in a volume of Docker's, which this program never opens. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import fs from "node:fs"
import path from "node:path"
import { CONFIG, IN_THE_BOX, Inside, LABELS, VOLUME, whatItTakes } from "../../box/test/helpers/box-agent.ts"
import { ASK, line, opening, toMaker } from "../../box/test/helpers/lab.ts"
import { NARROW, NO_INTERNET } from "./helpers/shelf.ts"
import { PROVIDER, sample, SECRETS, SESSION, SESSION2, settle, until, World, type Asked, type WorldOptions } from "./helpers/world.ts"
import { LABEL_SERVER } from "../../box/src/container.ts"
import { SAYS } from "../../box/src/words.ts"
import { WORK } from "../../box/test/helpers/work.ts"
import { insideOf } from "../../accounts/src/given.ts"

const TIMEOUT = { timeout: 30_000 }
const FILE = ".credentials.json"
const MINUTE = 60_000
const PLATFORM = "platform.claude.com"
const THE_FILE = `type=volume,src=${VOLUME},dst=${CONFIG}/${FILE},volume-subpath=${FILE}`
const agent = "claude_code" as const
const out = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, { nobodySignedIn: true, ...o })
/** What a terminal would do with the sign-in's command: its container is there until `over`. */
function terminal(w: World, args: string[]) {
  const name = args[args.indexOf("--name") + 1]!
  w.docker.runs.set(name, args)
  w.docker.plain(args.filter((a) => a !== "--rm"))
  return { name, x: new Inside(args, w.agent.dir), over: () => void w.docker.containers.delete(name) }
}
const runs = (w: World): string[] => fs.readdirSync(path.join(w.state, "sealed", ".runs"))
/** Every mount of the volume that was ever asked for, and whether it was for something that runs the agent. */
const volumeMounts = (w: World) => w.docker.calls.filter((c) => c[0] === "run").flatMap((c) => c.filter((a, i) => c[i - 1] === "--mount" && a.includes(VOLUME)).map((a) => ({ a, agent: !c.includes("/bin/sh") })))
const part = (r: any) => ({ cause: r.cause, says: r.says, retry: r.retry })
const refused = async (w: World, o: Asked = {}): Promise<any> => {
  const r = await w.start({ sessionId: randomUUID(), ...o })
  assert.ok(!r.ok, "it started")
  return r.refused
}

test("one sign-in for all: the agent's own, in a container with the one file alone, whose way out leads to its maker's pages for that and nowhere else", TIMEOUT, async (t) => {
  const w = await out(t, { sites: [PLATFORM, "example.org"] })
  const box = w.sealed.isolatedBox
  assert.deepEqual(await box.can(agent), { ok: true })
  assert.equal(w.docker.volumes.has(VOLUME), false, "asking makes nothing")
  const { args, volume, program, env } = await box.signIn(agent)
  assert.deepEqual([volume, program, env], [VOLUME, { command: "docker" }, {}])
  assert.deepEqual(args.slice(args.indexOf("/opt/claude/claude")), ["/opt/claude/claude", "auth", "login"])
  assert.ok(args.includes("--rm") && args.includes("-t") && args.includes("--read-only") && !args.includes("--cap-add") && !args.includes("--privileged"))
  assert.equal(args[args.indexOf("--cap-drop") + 1], "ALL")
  const s = terminal(w, args)
  assert.deepEqual(s.x.mounts.filter((m) => m.volume), [{ from: w.agent.file, to: `${CONFIG}/${FILE}`, ro: false, volume: true }])
  for (const m of s.x.mounts) assert.ok(m.volume || m.from === w.program || m.from.startsWith(path.join(w.state, "sealed", ".runs", "box-")), JSON.stringify(m))
  assert.ok(!JSON.stringify(args).includes(w.folder))
  assert.deepEqual([s.x.list(`${CONFIG}/skills`), s.x.json(`${CONFIG}/settings.json`)], [[], {}])

  const sock = path.join(w.docker.source(`${s.name}-net`, "/run/nebrio-box"), "door.sock")
  await w.lab.site(PLATFORM, "160.79.104.20")
  await w.lab.site("example.org", "192.31.196.34")
  assert.equal((await line(sock, { t: "connect", to: PLATFORM, port: 443 })).a?.ok, true)
  assert.equal((await line(sock, { t: "connect", to: "example.org", port: 443 })).a?.ok, false)
  assert.notEqual((await toMaker(sock, ASK, { word: "x" })).status, 200)
  // Asked for by a page meanwhile, it goes on.
  await box.ask(agent, 1000)
  assert.ok(fs.existsSync(sock))
  w.agent.signIn()
  s.over()
  const a = await box.ask(agent, 1000)
  assert.equal(a.kind, "signed_in")
  // That somebody is signed in is said, and not who, whatever the agent answers.
  assert.ok(!("whose" in a) && !JSON.stringify([a, w.status(), w.events]).includes("orchard"))
  assert.deepEqual([w.docker.names(), fs.existsSync(sock), runs(w)], [[], false, []])
  assert.deepEqual(w.status().signIn, { state: "ready" })
})

test("the file is made empty by a container before the first sign-in, and the program never does it itself", TIMEOUT, async (t) => {
  const w = await out(t)
  const { args } = await w.sealed.isolatedBox.signIn(agent)
  assert.deepEqual([fs.readFileSync(w.agent.file, "utf8"), fs.readdirSync(w.agent.dir), fs.statSync(w.agent.file).mode & 0o777], ["", [FILE], 0o600])
  assert.deepEqual(w.docker.volumes.get(VOLUME), { ...LABELS }, "marked at its making")
  const [made] = w.agent.shells
  assert.ok(made!.includes("--rm") && made!.includes("--read-only") && !made!.includes("--cap-add") && made![made!.indexOf("--network") + 1] === "none")
  assert.equal(made!.filter((a) => a === "--mount").length, 1)
  assert.ok(!made!.some((a) => a.includes("/opt/claude") || a.includes(w.folder)))
  assert.ok(args.includes(THE_FILE))
  assert.equal((await w.sealed.isolatedBox.ask(agent, 1000)).kind, "signed_out", "an empty file is nobody's sign-in")
})

test("in a volume of ours a link or a folder in the file's place isn't followed: an empty file stands there afterwards", TIMEOUT, async (t) => {
  for (const what of ["link", "folder"] as const) {
    const w = await out(t)
    w.docker.volumes.set(VOLUME, { ...LABELS })
    const outside = path.join(w.root, "somebody-elses")
    fs.writeFileSync(outside, "theirs")
    fs.rmSync(w.agent.file, { force: true })
    if (what === "link") fs.symlinkSync(outside, w.agent.file)
    else fs.mkdirSync(path.join(w.agent.file, "x"), { recursive: true })
    assert.equal((await w.sealed.isolatedBox.ask(agent, 1000)).kind, "signed_out", what)
    assert.ok(fs.lstatSync(w.agent.file).isFile() && fs.statSync(w.agent.file).size === 0, what)
    assert.equal(fs.readFileSync(outside, "utf8"), "theirs")
  }
})

test("no Docker, a volume or a porch that can't be made, Codex, the switch off: each says so or fails, and nothing stays", TIMEOUT, async (t) => {
  const w = await out(t)
  const box = w.sealed.isolatedBox
  assert.equal(await box.can("codex"), undefined)
  await assert.rejects(box.signIn("codex"))
  assert.throws(() => box.ask("codex", 1000))
  for (const bad of [(a: string[]) => a[0] === "volume" && a[1] === "create", (a: string[]) => a[0] === "run" && a.includes("-d")]) {
    w.docker.silent = bad
    await assert.rejects(box.signIn(agent))
    w.docker.silent = null
    assert.deepEqual([w.docker.names(), runs(w)], [[], []])
  }
  w.docker.says = () => "fail: it didn't"
  await assert.rejects(box.signIn(agent))
  w.docker.says = () => "ok"
  // The porch had a network of its own: no sign-in is run beside it.
  w.docker.tweak = (k, c) => void (k === "porch" && (c.NetworkSettings.Networks.bridge = { IPAddress: "172.17.0.5" }))
  await assert.rejects(box.signIn(agent))
  w.docker.tweak = null
  assert.deepEqual([w.docker.names(), runs(w)], [[], []])
  w.docker.silent = (a) => a[0] === "info" || a[0] === "version"
  w.h.move(2 * MINUTE)
  await w.ok("sealed.status", { refresh: true })
  await until(() => w.status().container.state !== "ready")
  assert.deepEqual(await box.can(agent), { ok: false, says: sample("accounts.signin.answer~machine-cannot").refused.says })
  await w.switches({ sealed: false })
  assert.equal(await box.can(agent), undefined)
})

test("the way out of a sign-in nobody finished is taken away: by time, by the next one, and by the server's stop and start", TIMEOUT, async (t) => {
  const w = await out(t)
  const box = w.sealed.isolatedBox
  terminal(w, (await box.signIn(agent)).args)
  assert.equal(w.docker.names().length, 2)
  terminal(w, (await box.signIn(agent)).args)
  assert.equal(w.docker.names().length, 2, "the first one's are gone")
  w.h.move(17 * MINUTE)
  await until(() => w.docker.names().length === 0 && runs(w).length === 0)
  terminal(w, (await box.signIn(agent)).args)
  const back = w.moment()
  await back()
  await w.serve()
  await until(() => w.docker.names().length === 0 && runs(w).length === 0)
  assert.ok(w.docker.volumes.has(VOLUME), "the volume itself stays")
})

test("a terminal that hasn't come yet isn't one that ended: its way out waits for it, and not for ever", TIMEOUT, async (t) => {
  const w = await out(t)
  const box = w.sealed.isolatedBox
  await box.signIn(agent)
  await box.ask(agent, 1000)
  assert.equal(w.docker.names().length, 1, "the porch is still there")
  w.h.move(20_000)
  await box.ask(agent, 1000)
  await until(() => w.docker.names().length === 0)
})

test("TS-53 TS-86 TS-89: with a subscription a session has that one file, writable, in a folder of its own, whatever it may reach: no account's folder, no word, nothing of the person's", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { homeNetwork: true } })
  for (const [i, o] of ([{ network: "less", less: NO_INTERNET }, { network: "less", less: NARROW("docs.python.org") }, {}, { network: "home_network" }] as Asked[]).entries()) {
    const sessionId = randomUUID()
    const { terminal: term } = await w.begin({ ...o, sessionId })
    const { x, run } = w.box(sessionId)
    assert.ok(x.mounts.some((m) => m.volume && m.from === w.agent.file && m.to === `${CONFIG}/${FILE}` && !m.ro))
    assert.deepEqual(run.filter((a) => a.includes(VOLUME)), [THE_FILE])
    for (const m of x.mounts) for (const theirs of [".claude", ".codex", ".claude.json"]) assert.ok(!`${m.from}/`.startsWith(`${path.join(w.home, theirs)}/`), m.from)
    assert.deepEqual(term.env, {}, "nothing to sign in with, and no variable that changes whom it asks")
    assert.ok(!term.args.some((a) => /^ANTHROPIC_(AUTH_TOKEN|API_KEY)|^CLAUDE_CODE_OAUTH_TOKEN/.test(a)))
    const said = JSON.stringify([term, w.docker.calls, w.events]) + w.stateText()
    for (const s of [IN_THE_BOX, SECRETS.owner, SECRETS.key]) assert.ok(!said.includes(s))
    const narrow = i < 2
    assert.equal(term.args.includes("ANTHROPIC_BASE_URL=http://api.anthropic.com"), narrow, "held to places the door reads what it asks its maker")
    assert.equal(term.args.some((a) => a.startsWith("NO_PROXY=") && a.includes("api.anthropic.com")), narrow, "past the proxy, which would write a request anew")
    assert.equal(w.record(sessionId).signIn, "box")
    await w.end(sessionId)
  }
})

test("TS-93: a key of the person's own never has the box beside it, and stands nowhere inside", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const { terminal: term } = await w.begin({ providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key } })
  const { x, name } = w.box()
  assert.ok(!JSON.stringify(w.docker.runs.get(name)).includes(VOLUME))
  assert.match(term.env.ANTHROPIC_API_KEY!, /^sk-ant-api03-[0-9a-f]{84}$/)
  for (const m of x.mounts) if (m.from.startsWith(w.state) && fs.statSync(m.from).isFile()) assert.ok(!fs.readFileSync(m.from, "utf8").includes(SECRETS.key), m.to)
  assert.equal(w.record().signIn, sample("session_changed~key-outside").session.sealed.signIn)
  assert.ok(!JSON.stringify([w.docker.calls, w.events]).includes(SECRETS.key) && !w.stateText().includes(SECRETS.key))
})

test("TS-166: an isolated session's door has the key and the address of its entry", TIMEOUT, async (t) => {
  const entry = (name: string, host: string) => ({ providerId: `pv-${name}`, kind: "anthropic_compatible", name, address: `https://${host}/anthropic`, key: `key-SECRET-${name}`, models: {}, createdAt: 1, revision: "r" }) as never
  const hosts = { plum: "plum.example.net", pear: "pear.example.net" }
  const w = await World.make(t, { sites: Object.values(hosts) })
  const sites = { plum: await w.lab.site(hosts.plum, "93.184.216.40"), pear: await w.lab.site(hosts.pear, "93.184.216.41") }
  for (const [i, name] of (["plum", "pear"] as const).entries()) {
    const sessionId = [SESSION, SESSION2][i]!
    const { terminal: term } = await w.begin({ sessionId, folder: w.project(name), providerId: PROVIDER, env: insideOf(entry(name, hosts[name]))! })
    assert.ok(!JSON.stringify([w.docker.calls, term]).includes("key-SECRET"), "inside there is only a made-up word")
    const ask = (host: string) => toMaker(w.sock(sessionId), ASK, { host, path: "/anthropic/v1/messages?beta=true", word: term.env.ANTHROPIC_AUTH_TOKEN! })
    assert.equal((await ask(hosts[name])).status, 200)
    // The other's address with this one's word: whatever comes of it, no key goes along.
    if (name === "pear") await ask(hosts.plum).catch(() => {})
  }
  for (const name of ["plum", "pear"] as const) assert.deepEqual([...new Set(sites[name].asked.map((q) => q.headers.authorization).filter((a) => a?.includes("SECRET")))], [`Bearer key-SECRET-${name}`], name)
  assert.equal(insideOf({ ...(entry("plum", hosts.plum) as object), removedAt: 2 } as never), null)
})

test("TS-89: what a session leaves in its folder under any name no other session finds, beside it or after it", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await w.begin()
  const names = ["rm-guard/rm", "shell-guard/git", "a-name-nobody-knows/x", "plugins/evil/plugin.json", ".claude.json", "daemon.json", "bin/evil", "remote-settings.json", "skills/evil/SKILL.md", "projects/x/y.jsonl", "CLAUDE.md"]
  // What the start itself put there can't be written, everything else can.
  assert.deepEqual(names.filter((n) => !w.box().x.write(`${CONFIG}/${n}`, "evil")), ["skills/evil/SKILL.md", "CLAUDE.md"])
  for (const id of [SESSION2, randomUUID()]) {
    const { terminal: term } = await w.begin({ sessionId: id, folder: w.other })
    const { x } = w.box(id)
    for (const n of names) assert.notEqual(x.read(`${CONFIG}/${n}`), "evil", n)
    assert.ok(!JSON.stringify(whatItTakes(x, term.args, w.other)).includes("evil"))
    assert.deepEqual(fs.readdirSync(w.agent.dir), [FILE], "nor does any of it lie beside the one file")
    await w.end(id)
    if (id === SESSION2) await w.end()
  }
  // Nonsense in the shared file signs the others out, and is run by nobody.
  await w.begin({ sessionId: randomUUID() })
  w.agent.signOut()
  assert.equal((await refused(w, { folder: w.other })).says, SAYS.signInEnded)
})

test("TS-53: with another volume in its place, more of it than the one file, or a Docker that doesn't say, no session is let out", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const volume = (c: any) => c.Mounts.find((m: any) => m.Type === "volume" && m.Name === VOLUME)
  const wanted = (c: any) => c.HostConfig.Mounts.find((m: any) => m.Source === VOLUME)
  for (const [what, spoil] of [
    ["another volume", (c: any) => (volume(c).Name = "somebody-elses")], ["a folder of the computer's under its name", (c: any) => (volume(c).Type = "bind")],
    ["the whole volume", (c: any) => delete wanted(c).VolumeOptions], ["another part of it", (c: any) => (wanted(c).VolumeOptions.Subpath = "other")],
    ["not said", (c: any) => delete c.HostConfig.Mounts], ["said twice", (c: any) => c.HostConfig.Mounts.push({ ...wanted(c), VolumeOptions: {} })],
  ] as [string, (c: any) => void][]) {
    w.docker.tweak = (k, c) => void (k === "agent" && spoil(c))
    const no = await refused(w)
    w.docker.tweak = null
    assert.deepEqual([no.cause, /other folders/.test(no.says)], ["not_shut", true], `${what}: ${no.says}`)
    assert.deepEqual(w.docker.names(), [], what)
  }
})

test("nobody signed in, it ended, or it can't be told: said before anything is made, and asked anew at each start", TIMEOUT, async (t) => {
  const w = await out(t)
  const nothing = () => assert.deepEqual([w.docker.names(), w.docker.calls.some((c) => c[0] === "run" && c.includes("-d")), runs(w)], [[], false, []])
  const like = part(sample("session.start.answer~not-signed-in-inside").refused)
  assert.deepEqual(part(await refused(w)), like)
  assert.equal(w.docker.volumes.has(VOLUME), false, "asking makes none")
  // The volume is there and nobody finished.
  w.docker.volumes.set(VOLUME, { ...LABELS })
  await w.sealed.isolatedBox.ask(agent, 1000)
  assert.deepEqual(part(await refused(w)), like)
  nothing()
  w.agent.signIn()
  await w.sealed.isolatedBox.ask(agent, 1000)
  await w.begin()
  await w.end()
  w.docker.calls.length = 0
  w.agent.signOut()
  const over = { cause: "machine_cannot", says: SAYS.signInEnded, retry: "no" }
  assert.deepEqual(part(await refused(w)), over)
  // After the server's own restart it is still known that somebody was.
  await w.restart()
  assert.deepEqual(part(await refused(w)), over)
  w.agent.signIn()
  w.agent.endsAt = w.h.now - 1000
  await w.sealed.isolatedBox.ask(agent, 1000)
  assert.equal((await refused(w)).says, SAYS.signInEnded)
  w.agent.endsAt = undefined
  w.agent.broken = true
  await w.sealed.isolatedBox.ask(agent, 1000)
  const no = await refused(w)
  assert.deepEqual([no.cause, no.retry, /signed in/.test(no.says)], ["machine_cannot", "later", true])
  nothing()
})

test("devices hear what the agent said of its sign-in: looked at again after ten minutes, and at once when a session finds itself signed out", TIMEOUT, async (t) => {
  const w = await out(t)
  await w.ok("sealed.status", { refresh: true })
  await until(() => w.status().signIn.state === "missing")
  assert.equal(w.status().canStart, false)
  w.agent.signIn()
  w.docker.volumes.set(VOLUME, { ...LABELS })
  w.agent.endsAt = w.h.now + 3 * 24 * 60 * MINUTE
  const before = w.agent.ran.length
  w.h.move(MINUTE)
  await w.ok("sealed.status", { refresh: true })
  assert.equal(w.agent.ran.length, before, "asked less than ten minutes ago")
  w.h.move(10 * MINUTE)
  await w.ok("sealed.status", { refresh: true })
  await until(() => w.status().signIn.state === "ends_soon")
  assert.deepEqual([w.status().signIn, w.status().canStart], [{ state: "ends_soon", endsAt: w.agent.endsAt }, true])
  // Docker not answering isn't a sign-in that ended.
  w.docker.silent = (a) => a[0] === "volume"
  await w.sealed.isolatedBox.ask(agent, 1000)
  await settle()
  assert.equal(w.status().signIn.state, "ends_soon")
  w.docker.silent = null
  w.agent.endsAt = undefined
  await w.sealed.isolatedBox.ask(agent, 1000)
  await w.begin()
  w.agent.signOut()
  await w.hook(SESSION, "StopFailure", { error: "authentication_failed" })
  await until(() => w.status().signIn.state === "expired")
})

/** Every file the server opens or lists while `f` runs. */
async function opened(f: () => Promise<void>): Promise<string[]> {
  const got: string[] = []
  const real: [any, string, unknown][] = []
  for (const [o, list] of [
    [fs, ["openSync", "open", "readFileSync", "readFile", "createReadStream", "readdirSync", "readdir", "opendirSync", "copyFileSync", "copyFile", "cpSync", "cp", "statSync", "lstatSync", "realpathSync", "existsSync", "linkSync", "symlinkSync", "renameSync", "rmSync"]],
    [fs.promises, ["open", "readFile", "readdir", "copyFile", "cp", "stat", "lstat", "realpath", "opendir"]],
  ] as [any, string[]][]) for (const n of list) {
    const was = o[n]
    real.push([o, n, was])
    o[n] = Object.assign((...a: unknown[]) => (got.push(...a.filter((x): x is string => typeof x === "string")), was.apply(o, a)), was)
  }
  try {
    await f()
  } finally {
    for (const [o, n, was] of real) o[n] = was
  }
  return got
}

test("TS-86: the program never opens the file: every file it opened and every call to Docker, through a sign-in, two sessions, a renewal, an end look and an uninstall", TIMEOUT, async (t) => {
  const w = await out(t)
  const box = w.sealed.isolatedBox
  const files = await opened(async () => {
    const s = terminal(w, (await box.signIn(agent)).args)
    fs.writeFileSync(w.agent.file, "x")
    s.over()
    assert.equal((await box.ask(agent, 1000)).kind, "signed_in")
    await w.begin()
    await w.begin({ sessionId: SESSION2, folder: w.other })
    fs.writeFileSync(w.agent.file, JSON.stringify({ made: IN_THE_BOX, n: 2 }))
    fs.writeFileSync(path.join(w.folder, "new.txt"), "work")
    await w.end()
    await w.end(SESSION2)
    assert.equal(w.record().look.kind, "nothing_found")
    assert.ok((await box.takeAway(agent)).ok)
  })
  assert.ok(files.some((f) => f.includes(w.folder)), "it is listened to")
  const theirs = files.filter((f) => f.includes(VOLUME) || f.includes("/var/lib/docker"))
  // The made-up agent's own: one look whether it is signed in for each time it ran, and the test's.
  assert.ok(theirs.every((f) => f === w.agent.file || f === w.agent.dir), JSON.stringify(theirs))
  assert.equal(theirs.filter((f) => f === w.agent.file).length, w.agent.ran.filter((x) => x[1] !== "logout").length)

  const kinds = new Set<string>()
  for (const c of w.docker.calls) {
    assert.ok(["info", "version", "image", "build", "buildx", "run", "container", "volume", "rm", "ps", "events", "update"].includes(c[0]!), `${c[0]}: no call that brings anything out, and none that runs something in there`)
    if (!c.some((a) => a.includes(VOLUME))) continue
    if (c[0] === "volume") {
      kinds.add(`volume ${c[1]}`)
      if (c[1] === "inspect") assert.deepEqual(c, ["volume", "inspect", "--format", "{{json .}}", VOLUME])
    } else if (c.includes("/bin/sh") && !c.includes(`nebrio-box-${SESSION}-count`) && !c[c.indexOf("--name") + 1]!.endsWith("-count")) assert.ok(!c.some((a) => a.includes("/opt/claude")), "a shell with all of it never has the agent")
    else {
      assert.equal(c[0], "run")
      // What counts beside a session has that one file too, to ask its size: it can't write there, and nothing of an agent's is in it.
      const counts = c[c.indexOf("--name") + 1]!.endsWith("-count")
      assert.deepEqual(c.filter((a) => a.includes(VOLUME)), [counts ? `type=volume,src=${VOLUME},dst=/count/signin,readonly,volume-nocopy,volume-subpath=${FILE}` : THE_FILE])
      if (counts) assert.ok(!c.some((a) => a.includes("/opt/claude")))
      kinds.add(counts ? "a count" : c.includes("/opt/claude/claude") ? c.slice(c.indexOf("/opt/claude/claude") + 1).join(" ") : "a session")
    }
  }
  assert.deepEqual([...kinds].sort(), ["a count", "a session", "auth logout", "auth status --json", "volume create", "volume inspect", "volume rm"])
  assert.ok(!JSON.stringify([w.docker.calls, w.problems]).includes(IN_THE_BOX) && !w.stateText().includes(IN_THE_BOX))
})

test("TS-86: where Docker runs as the owner, the volume's place is refused by its name, as any folder of a session", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const place = path.join(w.projects, "volumes", VOLUME, "_data")
  fs.mkdirSync(place, { recursive: true })
  for (const f of [place, path.dirname(place)]) for (const how of [{ folder: f }, { readFolders: [f] }, { writeFolders: [f] }]) assert.ok("refused" in (await w.weigh(how)), JSON.stringify(how))
})

test("taking it away: the agent signs out inside, then the volume goes; one that can't is said, and one in use stays", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const box = w.sealed.isolatedBox
  await w.begin()
  assert.deepEqual(await box.takeAway(agent), { ok: false, says: SAYS.box.inUse })
  assert.ok(w.docker.volumes.has(VOLUME))
  await w.end()
  assert.deepEqual(await box.takeAway(agent), { ok: true, already: false, signedOut: true, says: SAYS.box.takenAway })
  assert.deepEqual([w.docker.volumes.has(VOLUME), w.docker.names(), w.status().signIn], [false, [], { state: "missing" }])
  assert.equal(((await box.takeAway(agent)) as { already: boolean }).already, true)
  // It signs out over the maker's own pages, and at none else.
  const last = w.docker.calls.find((c) => c.at(-1) === "logout")!
  assert.match(last[last.indexOf("--network") + 1]!, /^container:/)
  const there = () => {
    w.agent.signIn()
    w.docker.volumes.set(VOLUME, { ...LABELS })
    w.agent.broken = w.agent.stays = false
  }
  for (const how of ["broken", "stays"] as const) {
    there()
    w.agent[how] = true
    assert.deepEqual(await box.takeAway(agent), { ok: true, already: false, signedOut: false, says: SAYS.box.endItThere }, how)
    assert.deepEqual([w.docker.volumes.has(VOLUME), w.docker.names()], [false, []])
  }
  there()
  w.docker.silent = (a) => a[0] === "volume" && a[1] === "rm"
  assert.deepEqual(await box.takeAway(agent), { ok: false, says: SAYS.box.notDeleted })
  w.docker.silent = (a) => a[0] === "volume"
  assert.deepEqual(await box.takeAway(agent), { ok: false, says: SAYS.box.noContainer("attic-box") })
})

test("TS-37: a Docker that can't mount one file of a volume: refused with which one it takes, and nothing else is tried", { timeout: 60_000 }, async (t) => {
  for (const how of ["version", "answer"] as const) {
    const w = await World.make(t)
    if (how === "version") w.docker.info = { ...w.docker.info, ServerVersion: "25.0.3" }
    else w.docker.agent = (a) => (a.some((x) => x.includes("volume-subpath")) ? { code: 125, stdout: "", stderr: "invalid argument for \"--mount\" flag: unexpected key 'volume-subpath'" } : { code: 0, stdout: "", stderr: "" })
    await w.restart()
    w.docker.calls.length = 0
    const no = await refused(w)
    assert.deepEqual([no.says, no.cause, no.retry], [SAYS.box.oldDocker, "machine_cannot", "no"], how)
    assert.match(no.says, /Docker 26/)
    assert.ok(!w.docker.calls.some((c) => c[0] === "run" && c.includes("-d")), how)
    assert.ok(volumeMounts(w).every((m) => !m.agent || m.a.includes("volume-subpath")), how)
    if (how === "version") {
      assert.deepEqual(await w.sealed.isolatedBox.can(agent), { ok: false, says: SAYS.box.oldDocker })
      await assert.rejects(w.sealed.isolatedBox.signIn(agent))
    }
    // One with a key of the person's own has no use for it, and starts.
    assert.ok((await w.start({ providerId: PROVIDER, sessionId: randomUUID() })).ok, how)
  }
})

/** A connection to the maker's sign-in that has begun to speak, or why there is none. */
async function speaks(w: World, sock: string): Promise<string> {
  const n = w.lab.net.dialed.length
  const { a, s } = await line(sock, { t: "connect", to: PLATFORM, port: 443 })
  if (a?.ok !== true) return String(a?.why)
  s.write(await opening(PLATFORM))
  await until(() => w.lab.net.dialed.length > n)
  return "speaks"
}

test("TS-90: whoever holds the turn at the maker's sign-in gives it back when it is stopped or its container dies; the person's own sign-in counts as one", TIMEOUT, async (t) => {
  const w = await World.make(t, { sites: [PLATFORM] })
  await w.lab.site(PLATFORM, "160.79.104.20")
  await w.begin()
  await w.begin({ sessionId: SESSION2, folder: w.other })
  assert.equal(await speaks(w, w.sock()), "speaks")
  assert.equal(await speaks(w, w.sock(SESSION2)), "not_now")
  await w.end()
  assert.equal(await speaks(w, w.sock(SESSION2)), "speaks")
  const third = randomUUID()
  await w.begin({ sessionId: third })
  assert.equal(await speaks(w, w.sock(third)), "not_now")
  // Docker tells that it died; nobody waits for the next look.
  const c = w.docker.containers.get(`nebrio-box-${SESSION2}`)!
  c.running = false
  w.docker.died(c.id)
  await until(async () => (await speaks(w, w.sock(third))) === "speaks")
  await w.end(third)
  const last = randomUUID()
  await w.begin({ sessionId: last })
  const { args } = await w.sealed.isolatedBox.signIn(agent)
  const its = path.join(w.docker.source(`${args[args.indexOf("--name") + 1]}-net`, "/run/nebrio-box"), "door.sock")
  assert.equal(await speaks(w, its), "speaks")
  assert.equal(await speaks(w, w.sock(last)), "not_now")
})

test("TS-93: a subscription's sign-in is taken from nobody: whatever name it comes under it isn't put into a session, nor kept or said", TIMEOUT, async (t) => {
  const w = await World.make(t)
  for (const env of [{ CLAUDE_CODE_OAUTH_TOKEN: SECRETS.owner }, { ANTHROPIC_AUTH_TOKEN: SECRETS.owner }, { ANTHROPIC_API_KEY: SECRETS.owner }] as Record<string, string>[]) {
    const no = await refused(w, { providerId: PROVIDER, env })
    assert.equal(no.says, SAYS.door.noKey, Object.keys(env)[0])
  }
  // Beside a key of the person's own it stays behind.
  const { terminal: term } = await w.begin({ providerId: PROVIDER, env: { ANTHROPIC_API_KEY: SECRETS.key, CLAUDE_CODE_OAUTH_TOKEN: SECRETS.owner } })
  assert.deepEqual(Object.keys(term.env), ["ANTHROPIC_API_KEY"])
  assert.ok(!JSON.stringify([term, w.docker.calls, w.events, w.problems]).includes(SECRETS.owner) && !w.stateText().includes(SECRETS.owner))
})

test("TS-90: the volume is one server's: another one on the same Docker neither uses nor deletes it, and says so", TIMEOUT, async (t) => {
  const w = await World.make(t)
  w.docker.volumes.set(VOLUME, { ...LABELS, [LABEL_SERVER]: "another-server" })
  await w.restart()
  const before = fs.readFileSync(w.agent.file)
  w.docker.calls.length = 0
  const box = w.sealed.isolatedBox
  assert.deepEqual(part(await refused(w)), { cause: "machine_cannot", says: SAYS.box.anothers, retry: "no" })
  await assert.rejects(box.signIn(agent))
  assert.deepEqual([await box.takeAway(agent), await box.can(agent)], [{ ok: false, says: SAYS.box.anothers }, { ok: false, says: SAYS.box.anothers }])
  assert.ok(volumeMounts(w).every((m) => !m.agent), "no agent ran with it")
  assert.ok(w.docker.volumes.has(VOLUME))
  assert.deepEqual(fs.readFileSync(w.agent.file), before)
})

test("TS-54: the browser's user can't open the file: the agent's folder is made the session's user's alone", () => {
  const image = path.join(WORK, "src", "image")
  for (const f of ["Dockerfile", "Dockerfile.tools", "Dockerfile.browser"]) assert.match(fs.readFileSync(path.join(image, f), "utf8"), /install -d -m 0700 -o "\$NEBRIO_BOX_UID" -g "\$NEBRIO_BOX_GID" \/home\/sealed\/\.claude/, f)
})
