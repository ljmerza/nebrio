/** The inside half of the door, by its real programs: the maker's own name leads to the porch, and from there the very bytes to the maker. And what the start of a container writes with the box, and without. */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import dgram from "node:dgram"
import path from "node:path"
import { spawn } from "node:child_process"
import { ANTHROPIC } from "../src/door/maker.ts"
import { lookAsk } from "../src/door/containers.ts"
import { Agent, INSIDE, OK, POST, rawMaker } from "./helpers/maker.ts"
import { ASK, makeLab, rest, WORD } from "./helpers/lab.ts"
import { free, porchAt as porch, IMAGE } from "./helpers/porch.ts"
import { SCRATCH } from "./helpers/work.ts"

const HOST = "api.anthropic.com"
function lookup(port: number, name: string): Promise<{ code: number; address?: string }> {
  const q = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0, 0, 1, 0, 1])])
  return new Promise((done, fail) => {
    const s = dgram.createSocket("udp4")
    const late = setTimeout(() => (s.close(), fail(new Error("no answer"))), 5000)
    s.on("message", (m) => {
      clearTimeout(late)
      s.close()
      done({ code: m[3]! & 15, ...(m.readUInt16BE(6) > 0 ? { address: [...m.subarray(m.length - 4)].join(".") } : {}) })
    })
    s.send(q, port, "127.0.0.1")
  })
}
const run = (args: string[], env: Record<string, string>) => new Promise<{ code: number | null; out: string }>((done) => {
  const p = spawn(args[0]!, args.slice(1), { env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "ignore"] })
  let out = ""
  p.stdout.on("data", (b) => (out += String(b)))
  p.on("close", (code) => done({ code, out }))
})

test("TS-91: inside, the agent calls its maker by name and in plain HTTP, and reaches the door; the maker gets what it wrote to the byte, and so does the agent in return", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  const m = await rawMaker(l)
  for (const [kind, way] of [["maker_only", "box"], ["places", "box"], ["maker_only", "key_outside"], ["internet_only", "key_outside"]] as const) {
    const h = await porch(t, l, kind, { way, signIn: () => (way === "box" ? null : { name: "ANTHROPIC_AUTH_TOKEN", value: "key-1" }) })
    h.door.open()
    const { code, address } = await lookup(h.ports.dns, HOST)
    assert.equal(code, 0)
    assert.match(address!, /^127\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, "an address of the porch's own")
    const before = m.connections()
    const sent = POST(JSON.stringify({ ...ASK, system: "Größe \\u00e9 1e2 🍏" }, null, 1), { auth: way === "box" ? INSIDE : `Bearer ${WORD}`, headers: ["x-APP:   cli  "] })
    const s = net.connect(80 + h.ports.more, address!)
    const a = new Agent(s)
    for (const b of [sent.subarray(0, 7), sent.subarray(7, 300), sent.subarray(300)]) await a.write(b)
    await a.until((g) => g.length >= OK.length)
    assert.deepEqual(a.got, OK)
    assert.equal(m.connections(), before + 1)
    const want = way === "box" ? sent : Buffer.from(sent.toString("latin1").replace(WORD, "key-1"), "latin1")
    assert.deepEqual(m.got().at(-1), want, `${kind} ${way}`)
    s.destroy()
  }
})

test("TS-91: with the box and the whole internet the name is a place like any other: carried unopened, to the maker's own encryption", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  await l.site(HOST, "192.52.193.10")
  const h = await porch(t, l, "internet_only", { way: "box" })
  h.door.open()
  assert.equal((await lookup(h.ports.dns, HOST)).code, 0)
  // Spoken to in plain words the door doesn't answer for the maker.
  const s = net.connect(h.ports.maker, "127.0.0.1")
  s.on("error", () => {})
  s.write(POST(JSON.stringify(ASK)))
  assert.ok(!/ 200 /.test((await rest(s)).split("\r\n")[0]!))
  const c = net.connect(h.ports.proxy, "127.0.0.1")
  c.write(`CONNECT ${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n\r\n`)
  assert.match(await new Promise<string>((done) => c.once("data", (b) => done(String(b)))), /^HTTP\/1\.1 200 /)
  c.destroy()
})

test("TS-37: the check asks as the agent will: by the maker's name, and it hears when that name doesn't lead to the door", { timeout: 60_000 }, async (t) => {
  const l = await makeLab()
  t.after(() => l.close())
  const h = await porch(t, l, "maker_only", { way: "box" })
  // What it is asked by the server, but for the ports of this test's own.
  const ask = { ...(lookAsk({ kind: "maker_only", checkWord: h.door.checkWord, hosts: [], name: "n.example", maker: ANTHROPIC, reads: true }) as Record<string, unknown>), maker: h.ports.maker, proxy: h.ports.proxy, out: [["127.0.0.1", await free()], ["::1", await free()]] }
  const { address } = await lookup(h.ports.dns, HOST)
  const look = async (named: unknown) => JSON.parse((await run(["python3", "-I", path.join(IMAGE, "probe.py")], { NEBRIO_BOX_CHECK: JSON.stringify({ ...ask, named }) })).out)
  const good = await look([address, 80 + h.ports.more])
  assert.deepEqual([good.named, good.greeting, good.otherHost, good.makersWeb], [200, 200, 403, 400])
  assert.notEqual((await look(["127.0.0.1", await free()])).named, 200)
})

test("TS-91: a connection turned by the kernel goes to the door's reading when its address is the maker's, and by its name when it isn't", { timeout: 60_000 }, async () => {
  // The kernel's word for where it was going can't be had here: it is made up, and the rest is the porch's own code.
  const py = `
import asyncio, socket, struct, sys
sys.path.insert(0, sys.argv[1])
import importlib.util
spec = importlib.util.spec_from_file_location("porch", sys.argv[1] + "/porch.py")
h = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(h)
went = []
async def to_maker(r, w): went.append("maker")
async def straight(r, w, to, port): went.append(f"{to}:{port}")
h.to_maker, h.straight = to_maker, straight
class Sock:
    def __init__(self, a, p): self.a, self.p = a, p
    def getsockopt(self, *_): return struct.pack("!2xH4s8x", self.p, socket.inet_aton(self.a))
class W:
    def __init__(self, *a): self.s = Sock(*a)
    def get_extra_info(self, _): return self.s
async def main():
    names = h.Names("10.9.0.0/16", ("api.anthropic.com", 80))
    other = names.address("example.org")
    maker = names.address("api.anthropic.com")
    for a, p in ((maker, 80), (maker, 443), (other, 80), ("192.31.196.34", 80)):
        await h.turned(names)(None, W(a, p))
asyncio.run(main())
print(" ".join(went))
`
  const r = await run(["python3", "-I", "-c", py, IMAGE], {})
  assert.equal(r.out.trim(), "maker api.anthropic.com:443 example.org:80 192.31.196.34:80")
})

test("the start writes the first files it was handed, once: a file the agent has already stays as it is", { timeout: 60_000 }, async (t) => {
  const home = path.join(SCRATCH, `u${Math.random().toString(36).slice(2, 8)}`)
  const config = path.join(home, ".claude")
  fs.mkdirSync(config, { recursive: true })
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const handed = path.join(home, "handed.json")
  const env = { NEBRIO_BOX_HOME: home, NEBRIO_BOX_HANDED: handed }
  const start = async () => assert.equal((await run(["python3", "-I", path.join(IMAGE, "setup.py")], env)).code, 0)
  fs.writeFileSync(handed, JSON.stringify({ user: {} }))
  await start()
  assert.deepEqual(fs.readdirSync(config), [])
  fs.writeFileSync(handed, JSON.stringify({ first: { ".claude.json": { theme: "light" }, "settings.json": { a: 1 }, "../out": { b: 1 } } }))
  fs.writeFileSync(path.join(config, "settings.json"), "its own")
  await start()
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(config, ".claude.json"), "utf8")), { theme: "light" })
  assert.equal(fs.readFileSync(path.join(config, "settings.json"), "utf8"), "its own")
  assert.deepEqual(fs.readdirSync(home).sort(), [".claude", "handed.json"])
})
