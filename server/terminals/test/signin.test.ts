/**
 * The terminal an agent's own sign-in runs in (PROTOCOL §8 and §11.5, DESIGN §10.5,
 * TS-97). Real berths and a made-up program that says every byte it gets; no agent, no account.
 */
import { after, afterEach, before, describe } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { StateFolder, realDisk, systemClock } from "../../storage/src/index.ts"
import { listHeld } from "../src/cli.ts"
import { idFromSocketName, newTerminalId, signInIdFromSocketName, socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { LaunchRefused } from "../src/berth/launch.ts"
import { keepBerths } from "../src/berths.ts"
import { attachHeld } from "../src/shell/hold.ts"
import { createSignInTerminals, type SignInOptions, type SignInRequest, type SignInTerminal, type SignInTerminals } from "../src/signin.ts"
import { createTerminals } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import { Fake, alive, conversation, endBerths, removeDir, sleep, startFake, tempDir, track, until, it, mask } from "./helpers.ts"
import { staleSocket } from "./other-berth.ts"
import { Phone, program } from "./phone.ts"
import { createTerminalViews, type TerminalViews } from "../src/view.ts"
import type { UntilRemoved } from "../src/ports.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLAIN = path.join(HERE, "plain-agent.ts")
const HOSTS = ["claude.ai", "auth.openai.com"]
const PAGE = "https://claude.ai/oauth/authorize?code=true&client_id=example"

let dir: string
let n = 0
const all: SignInTerminals[] = []
const fakes: Fake[] = []
before(() => {
  dir = tempDir("signin")
})
afterEach(async () => {
  for (const s of all.splice(0)) s.stop()
  for (const f of fakes.splice(0)) f.close()
  await endBerths()
  await until(() => signInSockets().length === 0, 30_000, "every sign-in's berth to go")
})
after(() => removeDir(dir))

function signInSockets(): string[] {
  return fs.readdirSync(dir).filter((f) => signInIdFromSocketName(f) !== null)
}
type Server = SignInTerminals & Pick<TerminalViews, "find">
/** The sign-ins with the views beside them, as a host joins the two. */
function server({ untilRemoved, ...rest }: Partial<SignInOptions> & { untilRemoved?: UntilRemoved } = {}): Server {
  const signIns = createSignInTerminals({ dir, ...rest })
  const sessions = { terminalOf: () => ({ refused: { cause: "gone", says: "That session has gone.", retry: "no" } }) as const, onOtherSession: () => () => {} }
  const views = createTerminalViews({ dir, sessions, signIns, ...(untilRemoved ? { untilRemoved } : {}) })
  const s: Server = {
    ...signIns, find: views.find,
    stop() {
      views.stop()
      signIns.stop()
    },
  }
  all.push(s)
  return s
}
interface Running { t: SignInTerminal; fake: Fake; ready: Record<string, any> }
async function begin(s: SignInTerminals, o: Partial<SignInRequest> = {}): Promise<Running> {
  const fake = new Fake(dir, `s${n++}`)
  fakes.push(fake)
  const t = await s.start({
    attemptId: `sa-${n}`, agent: "claude_code", program: process.execPath, args: [PLAIN], folder: dir, hosts: HOSTS, baseEnv: { PATH: "/usr/bin:/bin" }, cols: 80, rows: 24,
    ...o, env: { FAKE_CONTROL: fake.socketPath, ...o.env },
  })
  return { t, fake, ready: await fake.waitFor((e) => e.ready === true, 30_000) }
}
const write = (r: Running, text: string): void => r.fake.send({ do: "write", hex: Buffer.from(text).toString("hex") })
function see(s: Server, r: Running, phone = new Phone(`laptop-${n++}`)): Phone & { end: { frame(d: string): void; closed(code: number): void } } {
  const found = s.find({ signIn: r.t.attemptId })
  assert.ok("open" in found)
  return Object.assign(phone, { end: found.open(phone) })
}
const shows = (p: Phone, words: string, what = words): Promise<void> => until(async () => p.screens.length > 0 && (await p.app()).text.includes(words), 5_000, what)
const type = (p: { end: { frame(d: string): void } }, data: string): void => p.end.frame(JSON.stringify({ type: "terminal.input", data }))
const resize = (p: { end: { frame(d: string): void } }, cols: number, rows: number): void => p.end.frame(JSON.stringify({ type: "terminal.resize", cols, rows }))
const theOne = (): string => {
  const s = signInSockets()
  assert.equal(s.length, 1)
  return path.join(dir, s[0]!)
}
const berthOf = (pid: number): number => Number(/^PPid:\s*(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))![1])
function filesWith(root: string, word: string): string[] {
  return (fs.readdirSync(root, { recursive: true, encoding: "utf8" }) as string[]).filter((f) => {
    const p = path.join(root, f)
    return f.includes(word) || (fs.lstatSync(p).isFile() && fs.readFileSync(p).includes(word))
  })
}

describe("TS-97: what passes in a sign-in's terminal is kept nowhere", () => {
  it("a marked word shown, and one typed and echoed, are in no later screen once they have left it: scrolled away, cleared, the window larger, a reset", async () => {
    const s = server()
    const r = await begin(s, { env: { PLAIN_COOKED: "1" } })
    const first = see(s, r)
    await first.first()
    for (const [how, away] of [
      ["scrolled away", "\r\n".repeat(40)], ["cleared", "\x1b[2J\x1b[H"], ["cleared with what was above", "\x1b[3J\x1b[2J\x1b[H"], ["a reset", "\x1bc"], ["drawn over", "\r\x1b[2K\x1b[1A\x1b[2K\x1b[H\x1b[J"],
    ] as const) {
      const shown = `shown-${how.length}-quince`, typed = `typed-${how.length}-medlar`
      write(r, `code: ${shown} `)
      await shows(first, shown)
      type(first, typed)
      await shows(first, typed, "the word echoed")
      // The control: while it is there, one who comes now sees it.
      const now = see(s, r)
      await shows(now, shown)
      now.end.closed(1000)
      write(r, `${away}after ${how}`)
      await shows(first, `after ${how}`)
      resize(first, 120, 60)
      await until(() => first.screens.at(-1)!.rows === 60, 30_000, "the larger window")
      const later = see(s, r)
      const f = await later.first()
      assert.equal(f.before, undefined, "no earlier lines, not even a word that there are none")
      for (const w of ["quince", "medlar"]) {
        assert.ok(!JSON.stringify(f).includes(w), `${how}: ${w} in a later screen`)
        assert.ok(!JSON.stringify(first.screens.at(-1)).includes(w), `${how}: ${w} in a screen sent anew`)
      }
      later.end.closed(1000)
      resize(first, 80, 24)
      await until(() => first.screens.at(-1)!.rows === 24, 30_000, "the window as it was")
    }
  })

  it("the berth gives nobody earlier lines, though it is asked for them; an ordinary terminal's does", async () => {
    // The key is in this server's memory only; the test looks on at the one place it passes.
    const keys: string[] = []
    const real = BerthClient.connect
    BerthClient.connect = ((p: string, hello: any, ms?: number) => (hello.key && keys.push(hello.key), real.call(BerthClient, p, hello, ms))) as typeof real
    try {
      const s = server()
      const r = await begin(s)
      const lines = Array.from({ length: 60 }, (_, i) => `row-${i}-quince`).join("\r\n") + "\r\nend"
      const ask = async (sock: string, extra: object): Promise<{ info: BerthClient["info"]; screen: any }> => {
        const c = await real.call(BerthClient, sock, { role: "view", who: "device:x", output: true, earlier: 500, ...extra } as never)
        let screen: any
        c.screenHandlers.push((x) => (screen ??= x))
        c.start()
        await until(() => screen !== undefined, 30_000, "a screen")
        c.close()
        return { info: c.info, screen }
      }
      write(r, lines)
      await r.fake.waitFor((e) => e.wrote !== undefined)
      await sleep(200)
      const signIn = await ask(theOne(), { key: keys[0] })
      assert.deepEqual(signIn.screen.earlier, [], "asked for, and there are none")
      assert.ok(!signIn.screen.data.includes("row-3-quince"))
      const p = await program(dir)
      await p.write(lines)
      const ordinary = await ask(socketPath(dir, p.hello.id), {})
      assert.ok(ordinary.screen.earlier.some((l: string) => l.includes("row-3-quince")), "the control: the same asked of an ordinary one")
      p.close()
    } finally {
      BerthClient.connect = real
    }
  })

  it("nobody gets the last screen once the program has ended, though the berth is still there for a moment; a shell, or one that would hold up typing, never gets anything", async () => {
    const keys: string[] = []
    const real = BerthClient.connect
    BerthClient.connect = ((p: string, hello: any, ms?: number) => (hello.key && keys.push(hello.key), real.call(BerthClient, p, hello, ms))) as typeof real
    try {
      const s = server()
      const r = await begin(s)
      const sock = theOne(), key = keys[0]!
      const berth = berthOf(r.ready.pid)
      write(r, "quince")
      await assert.rejects(real.call(BerthClient, sock, { role: "shell", who: "computer", output: true, key } as never, 2_000), { why: "closed" })
      // One that asks for the typing lock, though the berth doesn't offer it, holds nobody up.
      const c = await real.call(BerthClient, sock, { role: "view", who: "device:x", output: true, key } as never)
      c.start()
      assert.equal(await c.lock(15_000, 300), false)
      const a = see(s, r)
      await a.first()
      type(a, "z")
      await r.fake.waitFor((e) => e.hex === "7a")
      c.close()
      r.fake.send({ do: "exit", code: 0 })
      await r.t.ended
      assert.ok(alive(berth), "the berth is still there")
      await assert.rejects(real.call(BerthClient, sock, { role: "view", who: "device:x", output: true, key } as never, 500))
    } finally {
      BerthClient.connect = real
    }
  })

  it("a marked word shown and typed is in no file, no name, no open file of the berth's and nothing the server prints; a server killed takes the sign-in with it", async () => {
    const root = path.join(dir, "whole")
    fs.mkdirSync(root, { mode: 0o700 })
    const fake = new Fake(dir, `s${n++}`)
    fakes.push(fake)
    const word = "medlar-7731-code"
    const child = spawn(process.execPath, [path.join(HERE, "signin-child.ts"), root, fake.socketPath, PLAIN, Buffer.from(word).toString("hex")], { cwd: root, env: { PATH: "/usr/bin:/bin", TMPDIR: root, HOME: root } })
    let out = ""
    for (const o of [child.stdout, child.stderr]) o.on("data", (d) => (out += d))
    try {
      const { pid } = await fake.waitFor((e) => e.ready === true, 30_000)
      fake.send({ do: "write", hex: Buffer.from("shown quince-7731\r\n").toString("hex") })
      await until(() => out.includes("up "), 30_000, "the server to have typed")
      // The terminal is a cooked one: the line is given to the program with Enter, and until then only echoed.
      await sleep(500)
      const berth = berthOf(pid)
      assert.equal(out, "up sa-1 false\n", "nothing else is printed")
      for (const w of [word, "quince-7731"]) assert.deepEqual(filesWith(root, w), [])
      const open = fs.readdirSync(`/proc/${berth}/fd`).map((fd) => {
        try {
          return fs.readlinkSync(`/proc/${berth}/fd/${fd}`)
        } catch {
          return ""
        }
      })
      assert.deepEqual(open.filter((f) => f.startsWith("/") && !f.startsWith("/dev/")), [], "the berth has no file open")
      const said = fs.readFileSync(`/proc/${berth}/cmdline`, "latin1") + fs.readFileSync(`/proc/${berth}/environ`, "latin1")
      assert.ok(!said.includes("FAKE_CONTROL") && !said.includes(word), "nor says anything of it among the processes")
      child.kill("SIGKILL")
      await until(() => !alive(pid) && !alive(berth), 30_000, "the sign-in to end with its server")
      const left = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.name !== "compiled" && !f.parentPath.includes("compiled"))
      assert.deepEqual(left, [], "nothing but the berth's own program")
    } finally {
      child.kill("SIGKILL")
    }
  })

  it("nothing else of ours finds it, lists it, shows it, types into it or writes it down; without its key the berth says nothing at all", async () => {
    const state = path.join(dir, "state")
    fs.mkdirSync(state, { mode: 0o700 })
    const told: string[] = []
    const t = createTerminals({ mask, dir, rescanMs: 50 })
    t.onChange((id) => told.push(id))
    const berths = await keepBerths(t, new StateFolder({ root: state, disk: realDisk, clock: systemClock, notify: () => {} }))
    const { hello, fake } = await startFake(dir)
    fakes.push(fake)
    const s = server()
    const r = await begin(s)
    write(r, "quince")
    const sock = theOne()
    const id = path.basename(sock, ".sock")
    await until(() => t.get(hello.id) !== undefined && told.includes(hello.id), 30_000, "the ordinary one, the control")
    await sleep(200)
    assert.equal(idFromSocketName(path.basename(sock)), null, "what looks for terminals passes over its name")
    assert.deepEqual(t.list().map((x) => x.terminalId), [hello.id])
    assert.ok(!told.includes(id))
    assert.deepEqual((await listHeld(dir)).map((h) => h.id), [hello.id])
    await berths.idle()
    assert.deepEqual(berths.list().map((h) => h.berthId), [hello.id])
    assert.equal(filesWith(state, id).length, 0)
    assert.equal((await createTypist(t, { conversation }).say(id, { text: "hello" })).outcome, "not_done")
    let err = ""
    assert.equal(await attachHeld(dir, id, { io: { stderr: { write: (x: string) => ((err += x), true) } } as never }), 1)
    assert.match(err, /isn't the id of a held session/)
    for (const hello of [
      { role: "view", who: "device:x", output: true }, { role: "server", who: "server", output: true, keep: true }, { role: "shell", who: "computer", output: true, answers: true },
      { role: "view", who: "device:x", output: true, key: "" }, { role: "view", who: "device:x", output: true, key: "0".repeat(64) }, { role: "view", who: "device:x", output: true, key: 7 },
    ]) await assert.rejects(BerthClient.connect(sock, hello as never, 2_000), { why: "closed" })
    assert.equal(r.fake.events.some((e) => e.hex), false, "and nothing was typed")
    berths.stop()
    t.stop()
  })
})

describe("who sees a sign-in's terminal (TS-97, VS-31)", () => {
  const GONE = { refused: { cause: "gone", says: "Begin another sign-in: this one is closed.", retry: "no" } }

  it("whoever the connection let in, by the attempt's name, while it runs; and as a sign-in's only, never as a session's", async () => {
    const s = server()
    const r = await begin(s)
    const phone = see(s, r, new Phone("phone-1"))
    assert.equal((await phone.first()).sizeFrom, "this_device")
    phone.end.closed(1000)
    assert.deepEqual(s.find({ signIn: "sa-none" }), GONE)
    assert.equal("refused" in s.find({ session: r.t.attemptId, earlier: 0 }), true)
    r.fake.send({ do: "exit", code: 0 })
    await r.t.ended
    assert.deepEqual(s.find({ signIn: r.t.attemptId }), GONE)
  })

  it("a removed device loses its open view at once (VS-31, 4330), and no other does", async () => {
    const open = new Map<string, Set<() => void>>()
    const removed = new Set<string>()
    const s = server({
      untilRemoved(deviceId, end) {
        if (removed.has(deviceId)) return end(), () => {}
        const set = open.get(deviceId) ?? new Set()
        open.set(deviceId, set.add(end))
        return () => void set.delete(end)
      },
    })
    const r = await begin(s)
    const a = see(s, r, new Phone("phone-1")), b = see(s, r, new Phone("tablet-1"))
    await Promise.all([a.first(), b.first()])
    removed.add("phone-1")
    for (const end of [...open.get("phone-1")!]) end()
    assert.equal(a.closedWith, 4330)
    type(a, "x")
    write(r, "after")
    await shows(b, "after")
    assert.equal(b.closedWith, undefined)
    assert.equal(r.fake.events.some((e) => e.hex), false, "a removed device types nothing")
    // One that opens while its device is being removed doesn't outlive it.
    assert.equal(see(s, r, new Phone("phone-1")).closedWith, 4330)
    // What ended by itself is taken back.
    b.end.closed(1000)
    assert.equal(open.get("tablet-1")!.size, 0)
  })
})

describe("the size of a sign-in's terminal is its device's, never one from elsewhere", () => {
  it("the device that has it open decides; another sees it and types, but can't take the size over, until the first has gone", async () => {
    const s = server()
    const r = await begin(s)
    const size = (): object => r.fake.events.findLast((e) => e.size)?.size
    const a = see(s, r, new Phone("phone-1"))
    assert.equal((await a.first()).sizeFrom, "this_device", "never the computer's: nobody sits there")
    resize(a, 50, 40)
    await until(() => (size() as any)?.cols === 50, 30_000, "its size")
    const b = see(s, r, new Phone("tablet-1"))
    const f = await b.first()
    assert.deepEqual([f.cols, f.rows, f.sizeFrom], [50, 40, "other_device"])
    resize(b, 130, 30)
    type(b, "b")
    await r.fake.waitFor((e) => e.hex === "62")
    await sleep(200)
    assert.deepEqual(size(), { cols: 50, rows: 40 }, "not taken over")
    assert.equal(a.screens.at(-1)!.sizeFrom, "this_device")
    // The same device again (its line was lost and nobody has noticed yet) is still the one.
    const again = see(s, r, new Phone("phone-1"))
    assert.equal((await again.first()).sizeFrom, "this_device")
    resize(again, 52, 41)
    await until(() => (size() as any).cols === 52, 30_000, "the same device's new size")
    a.end.closed(1006)
    await sleep(150)
    assert.deepEqual(size(), { cols: 52, rows: 41 }, "still that device's")
    // It has gone: the other's own size, asked for before, counts now.
    again.end.closed(1000)
    await until(() => (size() as any).cols === 130, 30_000, "the size of the one that is left")
    await until(() => b.screens.at(-1)!.sizeFrom === "this_device" && b.screens.at(-1)!.cols === 130, 30_000, "and it is told so")
  })

  it("an ordinary terminal's size still goes to the one who works in it", async () => {
    const p = await program(dir)
    const a = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:a", output: true })
    const b = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:b", output: true })
    a.start()
    b.start()
    a.size(50, 40, true)
    await until(() => b.info.cols === 50, 30_000, "a's")
    b.size(130, 30, true)
    await until(() => a.info.cols === 130 && a.info.sizeBy === "device:b", 30_000, "b's")
    a.close()
    b.close()
    p.close()
  })
})

describe("TS-97: only the maker's own page is given on, and nothing else that stands there", () => {
  it("the page as the agent prints it, whole, also where it wraps; none from another site or with letters that pass for others", async () => {
    const s = server()
    const r = await begin(s, { cols: 40 })
    const told: (string | undefined)[] = []
    r.t.onPage((p) => told.push(p))
    for (const bad of ["http://claude.ai/x", "https://cl\u0430ude.ai/oauth", "https://claude.ai.magpie.example/oauth", "https://claude.ai:444/x", "https://claude.ai@magpie.example/x", "https://claude.ai\u0430.example/x", "https://magpie.example/?u=https://claude.ai/x"]) {
      write(r, `\x1b[2J\x1b[HOpen ${bad} now\r\n`)
      await sleep(350)
      assert.equal(r.t.page(), undefined, bad)
    }
    assert.deepEqual(told, [])
    const long = `${PAGE}&${"x".repeat(150)}=1`
    write(r, `\x1b[2J\x1b[HThe page: ${long}\r\n\r\nPaste code here if prompted > `)
    await until(() => r.t.page() !== undefined, 30_000, "the page")
    assert.equal(r.t.page(), long)
    assert.deepEqual(told, [long])
    // It leaves the screen: it isn't the page any more, and that is told too.
    write(r, "\x1b[2J\x1b[Hquince")
    await until(() => r.t.page() === undefined, 30_000, "no page")
    assert.deepEqual(told, [long, undefined])
    assert.ok(!JSON.stringify(r.t).includes("quince"), "no words of the terminal in what the caller holds")
  })

  it("never half a page: one still being written is told once it is whole", async () => {
    const s = server()
    const r = await begin(s)
    const told: (string | undefined)[] = []
    r.t.onPage((p) => told.push(p))
    write(r, `visit: ${PAGE.slice(0, 40)}`)
    await sleep(600)
    assert.deepEqual(told, [])
    write(r, `${PAGE.slice(40)}\r\n`)
    await until(() => told.length > 0, 30_000, "the page")
    assert.deepEqual(told, [PAGE])
  })
})

describe("how a sign-in's terminal begins and ends (PROTOCOL §11.5, §9)", () => {
  it("with the agent's program: its exit code is told, the view ends as session_ended, and the berth has gone", async () => {
    const s = server()
    const r = await begin(s)
    const a = see(s, r)
    await a.first()
    write(r, "last words")
    r.fake.send({ do: "exit", code: 3 })
    const end = await r.t.ended
    assert.deepEqual([end.how, end.exitCode], ["exited", 3])
    await until(() => a.closedWith !== undefined, 30_000, "the view's end")
    assert.equal(a.closedWith, 1000)
    assert.deepEqual(a.frames.at(-1), { type: "terminal.ended", why: "session_ended" })
    assert.ok((await a.app()).text.includes("last words"))
    await until(() => signInSockets().length === 0, 30_000, "its berth to go")
    assert.equal(s.get(r.t.attemptId), undefined)
  })

  it("a program that ends at once, before anybody could look, still says how", async () => {
    const s = server()
    const t = await s.start({ attemptId: "sa-quick", agent: "codex", program: "/bin/sh", args: ["-c", "exit 7"], folder: dir, hosts: HOSTS })
    const end = await t.ended
    assert.deepEqual([end.how, end.exitCode], ["exited", 7])
  })

  it("after its time it is ended, also a program that won't go; when asked to, too", async () => {
    const s = server({ lifeMs: 1_500, killAfterMs: 300 })
    const stubborn = path.join(dir, "stubborn.sh")
    fs.writeFileSync(stubborn, "#!/bin/sh\ntrap '' HUP TERM\necho $$ > \"$1\"\nwhile :; do sleep 0.1; done\n", { mode: 0o755 })
    const start = async (id: string): Promise<{ t: SignInTerminal; pid: number }> => {
      const file = path.join(dir, `${id}.pid`)
      const t = await s.start({ attemptId: id, agent: "codex", program: stubborn, args: [file], folder: dir, hosts: HOSTS })
      await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8").endsWith("\n"), 30_000, "it to run")
      return { t, pid: Number(fs.readFileSync(file, "utf8")) }
    }
    const late = await start("sa-late")
    assert.equal(late.t.endsAt - late.t.startedAt, 1_500)
    assert.equal((await late.t.ended).how, "timed_out")
    assert.ok(Date.now() >= late.t.endsAt)
    const asked = await start("sa-asked")
    asked.t.end()
    asked.t.end()
    assert.equal((await asked.t.ended).how, "stopped")
    for (const pid of [late.pid, asked.pid]) assert.equal(alive(pid), false)
  })

  it("lives fifteen minutes unless told otherwise", async () => {
    const s = server()
    const r = await begin(s)
    assert.equal(r.t.endsAt - r.t.startedAt, 15 * 60_000)
  })

  it("a server that stops ends it, and the view is told that the server stops", async () => {
    const s = server()
    const r = await begin(s)
    const a = see(s, r)
    await a.first()
    s.stop()
    assert.equal(a.closedWith, 4110)
    assert.equal((await r.t.ended).how, "stopped")
    await until(() => !alive(r.ready.pid) && signInSockets().length === 0, 30_000, "the program to end")
    await assert.rejects(begin(s), LaunchRefused)
  })

  it("a berth that is killed: the sign-in is over, its name is cleared away by the next server", async () => {
    const s = server()
    const r = await begin(s)
    const sock = theOne()
    process.kill(berthOf(r.ready.pid), "SIGKILL")
    assert.equal((await r.t.ended).how, "lost")
    assert.equal(s.view(r.t.attemptId), null)
    assert.ok(fs.existsSync(sock))
    fs.lutimesSync(sock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    server()
    await until(() => !fs.existsSync(sock), 30_000, "the dead socket to go")
  })

  it("clears away only dead sign-ins' sockets: not a running one's, not a fresh one, not an ordinary terminal's", async () => {
    const s = server()
    const r = await begin(s)
    const running = theOne()
    const old = new Date(Date.now() - 60_000)
    fs.lutimesSync(running, old, old)
    const fresh = socketPath(dir, "s-aaaaaaaaaaaa"), ordinary = socketPath(dir, "t-aaaaaaaaaaaa")
    await staleSocket(fresh)
    await staleSocket(ordinary)
    fs.lutimesSync(ordinary, old, old)
    server()
    await sleep(400)
    for (const f of [running, fresh, ordinary]) assert.ok(fs.existsSync(f), f)
    assert.ok(s.view(r.t.attemptId), "and the running one goes on")
    fs.rmSync(fresh)
    fs.rmSync(ordinary)
  })

  it("starts nothing for a server that has gone before its program began", async () => {
    // A berth whose server never comes back to it: launched by hand, and not kept.
    const { launchBerth } = await import("../src/berth/launch.ts")
    const file = path.join(dir, "began")
    const h = await launchBerth(dir, { agent: "codex", program: "/bin/sh", args: ["-c", `touch ${file}; sleep 60`], folder: dir, env: { PATH: "/usr/bin:/bin" }, signIn: { key: "k".repeat(64), lifeMs: 60_000, keeperMs: 400 } })
    track(h)
    await until(() => !alive(h.berthPid), 30_000, "the berth to go")
    assert.equal(fs.existsSync(file), false)
  })

  it("two for one attempt are never there; a missing program or folder is said plainly, and the attempt may be tried again", async () => {
    const s = server()
    const base = { agent: "codex" as const, hosts: HOSTS }
    await assert.rejects(s.start({ ...base, attemptId: "sa-x", program: path.join(dir, "none"), folder: dir }), { why: "program_missing" })
    await assert.rejects(s.start({ ...base, attemptId: "sa-x", program: "/bin/sh", folder: path.join(dir, "none") }), { why: "folder_gone" })
    const both = await Promise.allSettled([1, 2].map(() => s.start({ ...base, args: ["-c", "sleep 60"], attemptId: "sa-x", program: "/bin/sh", folder: dir })))
    assert.deepEqual(both.map((b) => b.status).sort(), ["fulfilled", "rejected"])
    assert.equal(signInSockets().length, 1)
  })
})

describe("what an agent is started with (TS-95; DESIGN §10.5)", () => {
  const TOKEN = "sk-ant-oat01-quince"
  it("a sign-in gets the folder it is for and nothing of ours, and no sign-in that stands in the server's environment", async () => {
    const s = server()
    const r = await begin(s, { baseEnv: { PATH: "/usr/bin:/bin", CLAUDE_CODE_OAUTH_TOKEN: TOKEN, CLAUDECODE: "1" }, env: { CLAUDE_CONFIG_DIR: "/srv/a", CLAUDE_CODE_OAUTH_TOKEN: TOKEN } })
    const env = r.ready.env as Record<string, string>
    assert.equal(env.CLAUDE_CONFIG_DIR, "/srv/a")
    assert.ok(!JSON.stringify(env).includes(TOKEN) && !("CLAUDE_CODE_OAUTH_TOKEN" in env))
    assert.deepEqual(Object.keys(env).filter((k) => /NEBRIO|CLAUDECODE/.test(k)), [])
    assert.deepEqual([r.ready.cwd, r.ready.tty], [fs.realpathSync(dir), [true, true, true]])
  })

  it("nor does any agent the server starts", async () => {
    const t = createTerminals({ mask, dir })
    const fake = new Fake(dir, `s${n++}`)
    fakes.push(fake)
    const held = await t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [PLAIN], baseEnv: { PATH: "/usr/bin:/bin", CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, env: { FAKE_CONTROL: fake.socketPath, CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, lingerMs: 200 })
    track(t.tracker(held.terminalId)!.client.info)
    const { env } = await fake.waitFor((e) => e.ready === true, 30_000)
    assert.ok(!JSON.stringify(env).includes(TOKEN))
    assert.equal(env.NEBRIO_BERTH, held.terminalId, "the control: an ordinary one has it")
    t.stop()
  })

  it("ids of the two kinds never pass for each other", () => {
    const t = newTerminalId((k) => new Uint8Array(k)), s = newTerminalId((k) => new Uint8Array(k), "s")
    assert.deepEqual([t, s], ["t-aaaaaaaaaaaa", "s-aaaaaaaaaaaa"])
    assert.deepEqual([idFromSocketName(`${t}.sock`), idFromSocketName(`${s}.sock`)], [t, null])
    assert.deepEqual([signInIdFromSocketName(`${t}.sock`), signInIdFromSocketName(`${s}.sock`)], [null, s])
  })
})
