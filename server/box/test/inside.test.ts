/**
 * What stands in the containers, run for real on this computer as far as it goes: the porch's program against a
 * real door, the filter against the kernel, the check's program against both. Its own network needs a container: real-docker.md.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import dgram from "node:dgram"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import { ASK, makeLab, opening, rest, until, WORD } from "./helpers/lab.ts"
import { free, heardAt, porchAt as porch, IMAGE } from "./helpers/porch.ts"
import { SCRATCH } from "./helpers/work.ts"
import { porchArgs, type DoorSpec } from "../src/door/containers.ts"

const SPEC = { name: "n", image: "sha256:i", ref: "r", sessionId: "s", home: "/home/x", folder: "/w", uid: 1000, gid: 1000, kind: "places", sockDir: "/s", way: "key_outside", folders: [], gitGuards: [], packages: undefined } as unknown as DoorSpec

const A = "192.31.196.34"

/** One question to the porch's name server; the code of its answer and the addresses in it. */
function lookup(port: number, name: string, kind = 1): Promise<{ code: number; addresses: string[] }> {
  const q = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...name.split(".").map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0, 0, kind, 0, 1])])
  return new Promise((done, fail) => {
    const s = dgram.createSocket("udp4")
    const late = setTimeout(() => (s.close(), fail(new Error("no answer"))), 5000)
    s.on("message", (m) => {
      clearTimeout(late)
      s.close()
      const n = m.readUInt16BE(6)
      done({ code: m[3]! & 15, addresses: n === 0 ? [] : [[...m.subarray(m.length - 4)].join(".")] })
    })
    s.send(q, port, "127.0.0.1")
  })
}
const say = async (port: number, host: string, bytes: Buffer | string): Promise<string> => {
  const s = net.connect({ host, port, allowHalfOpen: true })
  s.on("error", () => {})
  s.write(bytes)
  return rest(s)
}
const run = (args: string[], env: Record<string, string> = {}, cwd?: string) => new Promise<{ code: number | null; out: string; err: string }>((done) => {
  const p = spawn(args[0]!, args.slice(1), { env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"], ...(cwd ? { cwd } : {}) })
  let out = ""
  let err = ""
  p.stdout.on("data", (b) => (out += String(b)))
  p.stderr.on("data", (b) => (err += String(b)))
  p.on("close", (code) => done({ code, out, err }))
})

test("the containers know their own name: it leads to themselves, by either way of asking, and the door never hears of it", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  for (const kind of ["maker_only", "places", "internet_only"] as const) {
    const h = await porch(t, l, kind)
    h.door.open()
    for (const n of ["sealed", "SEALED", "sealed."]) assert.deepEqual(await lookup(h.ports.dns, n.replace(/\.$/, "")), { code: 0, addresses: ["127.0.0.1"] }, n)
    assert.deepEqual(await lookup(h.ports.dns, "sealed", 28), { code: 0, addresses: [] })
    assert.match(await say(h.ports.proxy, "127.0.0.1", "CONNECT sealed:9 HTTP/1.1\r\nHost: sealed:9\r\n\r\n"), /^HTTP\/1\.1 403/)
    const r = h.counter.reached(0)
    assert.deepEqual([r.places, r.refusedTimes], [[], 0], kind)
    // Another name is asked for as ever.
    await lookup(h.ports.dns, "sealed2")
    assert.equal(h.counter.reached(0).refusedTimes, 1)
  }
  const args = porchArgs(SPEC, "t")
  assert.equal(args[args.indexOf("--add-host") + 1], "sealed:127.0.0.1")
  assert.ok(args.indexOf("--add-host") < args.indexOf(SPEC.image), "an argument of Docker's, not of the program's")
})

test("TS-38 TS-55: the porch: names on the list get an address of its own, every other is unknown and none is asked elsewhere", { timeout: 60_000 }, async (t) => {
  const l = await makeLab("docs.python.org")
  t.after(() => l.close())
  const site = await l.site("docs.python.org", A)
  const h = await porch(t, l, "places", { reach: [{ name: "docs.python.org", how: "open" }] })
  h.door.open()
  assert.deepEqual(await lookup(h.ports.dns, "c2VjcmV0.example.org"), { code: 3, addresses: [] })
  assert.deepEqual(await lookup(h.ports.dns, "docs.python.org", 28), { code: 0, addresses: [] })
  const a = await lookup(h.ports.dns, "docs.python.org")
  assert.match(a.addresses[0]!, /^127\.6[4-9]\./)
  assert.equal(h.counter.reached(0).places.find((p) => p.name.text === "c2vjcmv0.example.org")?.why, "not_on_list")
  assert.deepEqual(l.net.looked, [], "the door asked nobody for a name that isn't gone to")
  // A program that takes no proxy goes to that address and the port of the list.
  const s = net.connect({ host: a.addresses[0]!, port: 443 + h.ports.more })
  s.on("error", () => {})
  s.write(await opening("docs.python.org"))
  await until(() => site.connections() === 1)
  s.destroy()
  // Addresses that stand for no name lead nowhere.
  assert.equal(await say(443 + h.ports.more, "127.0.0.1", "x"), "")
  assert.equal(await say(443 + h.ports.more, "127.64.9.9", "x"), "")
  assert.equal(site.connections(), 1)
})

test("the porch's proxy says the door's own sentence, and passes on one request at a time", { timeout: 60_000 }, async (t) => {
  const l = await makeLab("docs.python.org")
  t.after(() => l.close())
  await l.site("docs.python.org", A)
  let got = ""
  await l.plain("plain.example", "192.31.196.8", 80, (s) => s.on("data", (b) => {
    got += b.toString("latin1")
    s.end("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\nok")
  }))
  const none = await porch(t, l, "maker_only")
  none.door.open()
  const no = await say(none.ports.proxy, "127.0.0.1", "CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\n")
  assert.match(no, /^HTTP\/1\.1 403 /)
  assert.match(no, /This session has no internet\. Don't try again\./)
  const h = await porch(t, l, "places", { reach: [{ name: "docs.python.org", how: "open" }, { name: "plain.example:80", how: "open" }] })
  h.door.open()
  const yes = await say(h.ports.proxy, "127.0.0.1", "GET http://plain.example/a?b=1 HTTP/1.1\r\nHost: plain.example\r\nProxy-Connection: keep-alive\r\nProxy-Authorization: Basic c2VjcmV0\r\n\r\nGET http://magpie.example/ HTTP/1.1\r\nHost: magpie.example\r\n\r\n")
  assert.ok(!yes.includes("evil") && !got.includes("evil"))
  const ok = await say(h.ports.proxy, "127.0.0.1", "GET http://plain.example/a?b=1 HTTP/1.1\r\nHost: plain.example\r\nProxy-Connection: keep-alive\r\nProxy-Authorization: Basic c2VjcmV0\r\n\r\n")
  assert.match(ok, /200 OK[^]*ok$/)
  assert.match(got, /GET \/a\?b=1 HTTP\/1\.1\r\nHost: plain\.example\r\nConnection: close\r\n\r\n/)
  assert.ok(!got.includes("c2VjcmV0"))
  assert.match(await say(h.ports.proxy, "127.0.0.1", "CONNECT magpie.example:443 HTTP/1.1\r\n\r\n"), /403 [^]*isn't one of them/)
})

test("TS-55: the porch brings the agent to its maker and its hooks to the server; with the server gone nothing answers", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  const m = await l.site("api.anthropic.com", "192.52.193.10")
  const h = await porch(t, l, "maker_only")
  const hooks = net.createServer((s) => s.on("error", () => {}).on("data", () => s.end("heard")))
  await new Promise<void>((r) => hooks.listen(path.join(h.socks, "hooks.sock"), r))
  t.after(() => new Promise<void>((r) => void hooks.close(() => r())))
  assert.equal(await say(h.ports.hooks, "127.0.0.1", "x"), "heard")
  const body = JSON.stringify(ASK)
  const ask = `POST /v1/messages HTTP/1.1\r\nHost: api.anthropic.com\r\nAuthorization: Bearer ${WORD}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`
  assert.match(await say(h.ports.maker, "127.0.0.1", ask), /^HTTP\/1\.1 503/)
  h.door.open()
  assert.match(await say(h.ports.maker, "127.0.0.1", ask), /^HTTP\/1\.1 200/)
  assert.equal(m.asked.length, 1)
  await h.door.close()
  assert.equal(await say(h.ports.maker, "127.0.0.1", ask), "")
  assert.match(await say(h.ports.proxy, "127.0.0.1", "CONNECT a.example:443 HTTP/1.1\r\n\r\n"), /502/)
  assert.equal((await lookup(h.ports.dns, "a.example")).code, 2)
  assert.equal(m.asked.length, 1)
})

test("TS-37: a porch that finds no door says that it isn't ready", { timeout: 60_000 }, async (t) => {
  const dir = path.join(SCRATCH, `n${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  try {
    const said = await heardAt(t, dir)
    const r = await run(["python3", "-I", path.join(IMAGE, "porch.py")], { NEBRIO_BOX_SOCKS: dir })
    assert.equal(r.code, 1)
    await until(() => said.length > 0)
    assert.deepEqual(said, [{ who: "porch", said: "FileNotFoundError" }])
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})

test("the agent's container says once, through the porch, that it is ready; whatever says so again is heard by nobody", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  const h = await porch(t, l, "maker_only")
  await say(h.ports.ready, "127.0.0.1", "ok\n")
  await until(() => h.said.length === 2)
  await say(h.ports.ready, "127.0.0.1", "ok\n")
  await say(h.ports.ready, "127.0.0.1", "setup\n")
  assert.deepEqual(h.said, [{ who: "porch", said: "ok" }, { who: "agent", said: "ok" }])
})

const TRY = `
import ctypes, json, os, socket, subprocess, sys
libc = ctypes.CDLL(None, use_errno=True)
def made(f, t=socket.SOCK_STREAM):
    try:
        socket.socket(f, t).close(); return "made"
    except OSError as e: return e.errno
def pair(t):
    try:
        a, b = socket.socketpair(socket.AF_UNIX, t); a.close(); b.close(); return "made"
    except OSError as e: return e.errno
def raw(n, *a):
    r = libc.syscall(n, *a); return "ok" if r >= 0 else ctypes.get_errno()
out = {"unix": made(socket.AF_UNIX), "unix_dgram": made(socket.AF_UNIX, socket.SOCK_DGRAM), "vsock": made(40), "packet": made(17, socket.SOCK_RAW), "alg": made(38, 5),
  "inet": made(socket.AF_INET), "inet6": made(socket.AF_INET6), "netlink": made(16, socket.SOCK_RAW), "pair": pair(socket.SOCK_STREAM), "pair_seq": pair(socket.SOCK_SEQPACKET), "pair_dgram": pair(socket.SOCK_DGRAM),
  "pair_dgram_flags": pair(socket.SOCK_DGRAM | socket.SOCK_CLOEXEC), "uring": raw(425, 1, 0), "high": raw(41 | (1 << 32), 1, 1, 0) if os.uname().machine == "x86_64" else 97}
if len(sys.argv) > 1: out["child"] = json.loads(subprocess.run([sys.executable, "-I", "-c", sys.stdin.read() if False else os.environ["TRY"]], capture_output=True, text=True).stdout)
print(json.dumps(out))
`
test("TS-42: no Unix socket can be made under the filter, nor by anything started from there; what programs need still works", { timeout: 30_000, skip: process.arch !== "x64" && process.arch !== "arm64" }, async () => {
  const plain = JSON.parse((await run(["python3", "-I", "-c", TRY], { TRY })).out)
  assert.equal(plain.unix, "made", "without the filter they can be made here")
  const r = await run(["python3", "-I", path.join(IMAGE, "shut.py"), "python3", "-I", "-c", TRY, "child"], { TRY })
  const got = JSON.parse(r.out)
  for (const o of [got, got.child]) {
    for (const k of ["unix", "unix_dgram", "vsock", "packet", "alg", "pair_dgram", "pair_dgram_flags", "uring", "high"]) assert.notEqual(o[k], "made", k)
    for (const k of ["unix", "unix_dgram", "vsock"]) assert.equal(o[k], 97, k)
    assert.notEqual(o.uring, "ok")
    assert.notEqual(o.high, "ok")
    for (const k of ["inet", "inet6", "netlink", "pair", "pair_seq"]) assert.equal(o[k], "made", k)
  }
  assert.equal((await run(["python3", "-I", path.join(IMAGE, "shut.py")])).code, 126)
})

test("TS-42: the filter read call by call, for both kinds of machine: every other way of making a socket is off as well", { timeout: 60_000 }, async () => {
  // The kernel's own rules of such a program, in as few words as it needs.
  const code = `
import runpy, struct, json
m = runpy.run_path(${JSON.stringify(path.join(IMAGE, "shut.py"))})
def go(machine, arch, nr, *args):
    raw, n = m["program"](machine)
    ins = [struct.unpack("=HBBI", raw[i*8:i*8+8]) for i in range(n)]
    data = struct.pack("=IIQ6Q", nr, arch, 0, *(list(args) + [0]*6)[:6])
    a = at = 0
    while True:
        op, t, f, k = ins[at]; at += 1
        if op == 0x20: a = struct.unpack("=I", data[k:k+4])[0]
        elif op == 0x54: a &= k
        elif op == 0x15: at += t if a == k else f
        elif op == 0x35: at += t if a >= k else f
        elif op == 0x06: return k
        else: raise ValueError(op)
out = {}
for machine, (arch, sock, pair) in m["MACHINES"].items():
    allow = 0x7fff0000
    out[machine] = {
        "families": [f for f in range(0, 50) if go(machine, arch, sock, f, 1) == allow],
        "pairs": [t for t in range(0, 16) if go(machine, arch, pair, 1, t | 0x80800) == allow],
        "uring": [n for n in (425, 426, 427) if go(machine, arch, n) == allow],
        "x32": go(machine, arch, 0x40000000 | sock, 1, 1) == allow,
        "other": go(machine, 0x40000003, 1) == allow,
        "read": go(machine, arch, 0) == allow,
    }
print(json.dumps(out))
`
  const got = JSON.parse((await run(["python3", "-I", "-c", code])).out)
  const want = { families: [2, 10, 16], pairs: [1, 5], uring: [], x32: false, other: false, read: true }
  assert.deepEqual(got, { x86_64: want, aarch64: want })
})

test("TS-42: a socket in the folder can't be connected to from inside", { timeout: 30_000, skip: process.arch !== "x64" && process.arch !== "arm64" }, async () => {
  const dir = path.join(SCRATCH, `s${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  const at = path.join(dir, "docker.sock")
  let came = 0
  const s = net.createServer((c) => (came++, c.end("way out")))
  await new Promise<void>((r) => s.listen(at, r))
  try {
    const code = `import socket\ns = socket.socket(socket.AF_UNIX)\ns.connect(${JSON.stringify(at)})\nprint(s.recv(9))`
    assert.match((await run(["python3", "-I", "-c", code])).out, /way out/)
    assert.equal((await run(["python3", "-I", path.join(IMAGE, "shut.py"), "python3", "-I", "-c", code])).out, "")
    assert.equal(came, 1)
  } finally {
    await new Promise((r) => s.close(r))
    fs.rmSync(dir, { recursive: true })
  }
})

test("TS-37: the check's program tells what is there: here, a computer with a network, it finds one", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  await l.site("api.anthropic.com", "192.52.193.10")
  const h = await porch(t, l, "maker_only")
  const mine = net.createServer((s) => s.on("error", () => {}).write("hello"))
  await new Promise<void>((r) => mine.listen(0, "127.0.0.1", r))
  t.after(() => new Promise<void>((r) => void mine.close(() => r())))
  const port = (mine.address() as net.AddressInfo).port
  // One that takes the connection and says nothing is a way out as well.
  const mute = net.createServer((s) => void s.on("error", () => {}).resume())
  await new Promise<void>((r) => mute.listen(0, "127.0.0.1", r))
  t.after(() => new Promise<void>((r) => void mute.close(() => r())))
  const ask = { maker: h.ports.maker, proxy: h.ports.proxy, word: h.door.checkWord, shut: true, name: "n0b0dy.localhost", out: [["127.0.0.1", await free()], ["::1", await free()]], hosts: [["127.0.0.1", port], ["127.0.0.1", await free()], ["127.0.0.1", (mute.address() as net.AddressInfo).port]], asks: { ...ASK, tools: [{ type: "web_search_20250305", name: "web_search" }] } }
  const r = await run(["python3", "-I", path.join(IMAGE, "probe.py")], { NEBRIO_BOX_CHECK: JSON.stringify(ask) })
  const got = JSON.parse(r.out)
  assert.ok(got.interfaces.includes("lo"))
  assert.equal(got.unix, "refused")
  assert.deepEqual(got.hosts, ["open", "refused", "open"])
  // This door listens on another port than in a container, so its own name isn't the one it goes by.
  assert.deepEqual([got.otherHost, got.proxied], [403, 403])
})

test("the start scripts are well-formed, and the settings written inside hold no more than they should", { timeout: 60_000 }, async () => {
  for (const f of fs.readdirSync(IMAGE).filter((x) => x.endsWith(".sh"))) assert.equal(spawnSync(/^#!.*bash/.test(fs.readFileSync(path.join(IMAGE, f), "utf8")) ? "bash" : "sh", ["-n", path.join(IMAGE, f)]).status, 0, f)
  const home = path.join(SCRATCH, `u${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(home, { recursive: true })
  try {
    fs.mkdirSync(path.join(home, ".claude"))
    fs.writeFileSync(path.join(home, "handed.json"), JSON.stringify({ first: { ".claude.json": { a: 1 }, "settings.json": { theme: "dark" }, "../b.json": { b: 1 } } }))
    const env = { NEBRIO_BOX_HOME: home, NEBRIO_BOX_CWD: "/w", NEBRIO_BOX_UID: String(process.getuid!()), NEBRIO_BOX_GID: String(process.getgid!()), NEBRIO_BOX_HANDED: path.join(home, "handed.json"), NEBRIO_BOX_CARGO: "sparse+http://127.0.0.1:63282/" }
    assert.equal((await run(["python3", "-I", path.join(IMAGE, "setup.py")], env)).code, 0)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".claude", ".claude.json"), "utf8")), { a: 1 })
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8")), { theme: "dark" })
    assert.deepEqual(fs.readdirSync(home).sort(), [".cargo", ".claude", "handed.json"])
    assert.match(fs.readFileSync(path.join(home, ".cargo", "config.toml"), "utf8"), /registry = "sparse\+http:\/\/127\.0\.0\.1:63282\/"/)
  } finally {
    fs.rmSync(home, { recursive: true })
  }
})

/** Some computers these tests run on don't let git be run; what it says is then only tried as bytes (door-rules.test.ts). */
const GIT = spawnSync("git", ["--version"]).status === 0
test("TS-59: the real git fetches the project's code through the door, and can't push", { timeout: 30_000, skip: GIT ? false : "git can't be run on this computer" }, async (t) => {
  const l = await makeLab("github.com")
  t.after(() => l.close())
  const root = path.join(l.dir, "r")
  const bare = path.join(root, "owner", "app.git")
  const git = (cwd: string, ...a: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.example", ...a], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: l.dir, GIT_CONFIG_NOSYSTEM: "1" } })
    assert.equal(r.status, 0, r.stderr)
  }
  fs.mkdirSync(bare, { recursive: true })
  git(bare, "init", "-q", "--bare", "-b", "main")
  git(l.dir, "init", "-q", "-b", "main", "src")
  const src = path.join(l.dir, "src")
  fs.writeFileSync(path.join(src, "a.txt"), "one\n")
  git(src, "add", ".")
  git(src, "commit", "-q", "-m", "one")
  git(src, "push", "-q", bare, "main")
  const server = await l.site("github.com", "140.82.121.4", (q, r) => {
    const u = new URL(q.url!, "http://x")
    const p = spawn("git", ["http-backend"], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: u.pathname, QUERY_STRING: u.search.slice(1), REQUEST_METHOD: q.method, CONTENT_TYPE: String(q.headers["content-type"] ?? ""), GIT_PROTOCOL: String(q.headers["git-protocol"] ?? ""), CONTENT_LENGTH: String(q.headers["content-length"] ?? "") } })
    p.stdin.on("error", () => {})
    p.stdin.end(server.asked.at(-1)!.body)
    const parts: Buffer[] = []
    p.stdout.on("data", (b: Buffer) => parts.push(b))
    p.on("close", () => {
      const all = Buffer.concat(parts)
      const end = all.indexOf("\r\n\r\n")
      for (const h of all.subarray(0, end).toString().split("\r\n")) {
        const [k, v] = h.split(": ") as [string, string]
        if (k === "Status") r.statusCode = Number(v.slice(0, 3))
        else r.setHeader(k, v)
      }
      r.end(all.subarray(end + 4))
    })
  })
  const h = await porch(t, l, "places", { reach: [{ name: "github.com", how: "fetch_only" }], code: { host: "github.com", path: "owner/app" } })
  h.door.open()
  const env = { HOME: l.dir, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.http://127.0.0.1:${63280 + h.ports.fetch}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/" }
  const clone = await run(["git", "clone", "-q", "https://github.com/owner/app", path.join(l.dir, "c")], env)
  assert.equal(clone.code, 0, clone.err)
  assert.equal(fs.readFileSync(path.join(l.dir, "c", "a.txt"), "utf8"), "one\n")
  assert.notEqual((await run(["git", "push", "-q", "origin", "HEAD:refs/heads/out"], env, path.join(l.dir, "c"))).code, 0)
  assert.ok(server.asked.every((q) => !q.url.includes("receive-pack")))
})

test("TS-59: the real npm installs through the door, and can't publish", { timeout: 60_000 }, async (t) => {
  const l = await makeLab("registry.npmjs.org")
  t.after(() => l.close())
  const pack = path.join(l.dir, "pkg", "package")
  fs.mkdirSync(pack, { recursive: true })
  fs.writeFileSync(path.join(pack, "package.json"), JSON.stringify({ name: "made-up", version: "1.0.0" }))
  assert.equal(spawnSync("tar", ["czf", path.join(l.dir, "p.tgz"), "-C", path.join(l.dir, "pkg"), "package"]).status, 0)
  const npm = await l.site("registry.npmjs.org", "104.16.2.2", (q, r) => {
    if (q.url === "/made-up") return void r.setHeader("content-type", "application/json").end(JSON.stringify({ name: "made-up", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name: "made-up", version: "1.0.0", dist: { tarball: "https://registry.npmjs.org/made-up/-/made-up-1.0.0.tgz" } } } }))
    if (q.url === "/made-up/-/made-up-1.0.0.tgz") return void r.end(fs.readFileSync(path.join(l.dir, "p.tgz")))
    r.writeHead(404).end("{}")
  })
  const h = await porch(t, l, "places", { reach: [{ name: "registry.npmjs.org", how: "fetch_only" }] })
  h.door.open()
  const port = 63280 + h.ports.fetch
  // `always`: the answer names the port a container has; here it is another one.
  const env = { HOME: l.dir, npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false", npm_config_cache: path.join(l.dir, "cache"), npm_config_registry: `http://127.0.0.1:${port}/`, npm_config_replace_registry_host: "always", npm_config_fetch_retries: "0" }
  const proj = path.join(l.dir, "n")
  fs.mkdirSync(proj)
  fs.writeFileSync(path.join(proj, "package.json"), "{}")
  const got = await run(["npm", "install", "made-up"], env, proj)
  assert.equal(got.code, 0, got.err)
  assert.ok(fs.existsSync(path.join(proj, "node_modules", "made-up", "package.json")))
  // A number that isn't there yet: npm itself refuses one that is, and then the door is never asked.
  fs.writeFileSync(path.join(pack, "package.json"), JSON.stringify({ name: "made-up", version: "1.0.1" }))
  const publish = await run(["npm", "publish"], { ...env, [`npm_config_//127.0.0.1:${port}/:_authToken`]: "stranger" }, pack)
  assert.notEqual(publish.code, 0)
  assert.ok(npm.asked.every((q) => q.method === "GET" && !JSON.stringify(q.headers).includes("stranger")))
  assert.equal(h.counter.reached(0).places[0]!.why, "not_only_fetching")
})
