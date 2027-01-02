/**
 * DESIGN §9.2: `claude` and `codex` typed in the owner's own shell. A real interactive bash in a real terminal, the sourced file
 * as it is written for the owner, a real server's door and real berths; the agents are made-up programs under names of their own, and no
 * PATH here holds anything else. `codex` is what is typed almost everywhere: both functions are the same but for their name and arguments.
 */
import { after, afterEach, before, describe } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { listHeld } from "../src/cli.ts"
import { BerthClient } from "../src/berth/client.ts"
import { socketPath } from "../src/folder.ts"
import { SIZE_START } from "../src/numbers.ts"
import { openShellDoor } from "../src/shell/door.ts"
import { shellFile, type ShellFileOptions } from "../src/shell/file.ts"
import { holdHere } from "../src/shell/hold.ts"
import { quoted } from "../src/shell/words.ts"
import { openSocket } from "./command-socket.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { Fake, alive, endBerths, removeDir, sleep, tempDir, track, until, it, mask } from "./helpers.ts"
import { Shell, Window, installed } from "./window.ts"

const ATTACH = path.join(path.dirname(fileURLToPath(import.meta.url)), "attach-child.ts")

describe("claude and codex typed in the owner's own shell", () => {
  let dir: string, berths: string, door: string, agent: string, line: string
  let t: TerminalsServer
  let opened: { close(): Promise<void> }
  const windows: Window[] = []
  const fakes: Fake[] = []
  let n = 0

  before(async () => {
    dir = tempDir("line")
    berths = path.join(dir, "h")
    door = path.join(dir, "d", "shell.sock")
    agent = installed(dir)
    line = path.join(dir, "line.sh")
    fs.writeFileSync(line, shellFile({ agents: { claude: agent, codex: agent }, door }))
    t = createTerminals({ mask, dir: berths, rescanMs: 200 })
    await t.ready()
    const d = await openShellDoor(openSocket, door, { dir: berths })
    assert.ok(d.ok)
    opened = d
  })
  afterEach(async () => {
    for (const w of windows.splice(0)) w.dispose()
    for (const h of await listHeld(berths)) track(h)
    for (const f of fakes.splice(0)) f.close()
    await endBerths()
  })
  after(async () => {
    t.stop()
    await opened.close()
    removeDir(dir)
  })

  const file = (name: string, o: Partial<ShellFileOptions>): string => {
    const p = path.join(dir, name)
    fs.writeFileSync(p, shellFile({ agents: { claude: agent, codex: agent }, door, ...o }))
    return p
  }
  async function shell(env: Record<string, string> = {}, o: { cols?: number; rows?: number; cwd?: string; line?: string } = {}): Promise<{ sh: Shell; fake: Fake }> {
    const fake = new Fake(dir, `c${n++}`)
    fakes.push(fake)
    const sh = new Shell(dir, { FAKE_CONTROL: fake.socketPath, ...env }, o)
    windows.push(sh)
    assert.equal(await sh.run(`. ${quoted(o.line ?? line)}`), 0)
    return { sh, fake }
  }
  const up = (f: Fake): Promise<any> => f.waitFor((e) => e.ready === true, 30_000)
  const keys = (f: Fake): string => f.events.map((e) => e.hex ?? "").join("")
  const hex = (s: string): string => Buffer.from(s).toString("hex")
  const attached = (id: string, o: { cols?: number; rows?: number } = {}): Window => {
    const w = new Window(process.execPath, [ATTACH, berths, id], { TERM: "xterm-256color", PATH: "" }, o)
    windows.push(w)
    return w
  }

  it("N-2.1, N-2.4: runs in a berth with the shell's own arguments, environment, folder and size, and hands back its exit code and the terminal", async () => {
    fs.mkdirSync(path.join(dir, "real folder"))
    fs.symlinkSync(path.join(dir, "real folder"), path.join(dir, "link"))
    const { sh, fake } = await shell({ TERM: "xterm-kitty", MINE: "a 'b' $c", CLAUDE_CODE_NO_FLICKER: "1" }, { cols: 87, rows: 23 })
    const tty = (): string => execFileSync("/bin/stty", ["-g", "-F", fs.readlinkSync(`/proc/${sh.p.pid}/fd/0`)], { encoding: "utf8" })
    await sleep(100)
    const before = tty()
    await sh.run("cd link; umask 027")
    const code = await sh.run(`codex --model 'x  y' "" '*' '$HOME' -- 'exec'`, async () => {
      const r = await up(fake)
      assert.deepEqual(r.args, ["--model", "x  y", "", "*", "$HOME", "--", "exec"])
      assert.equal(r.env.TERM, "xterm-kitty", "the terminal's own name, not ours")
      assert.equal(r.env.MINE, "a 'b' $c")
      assert.equal(r.env.CLAUDE_CODE_NO_FLICKER, "1")
      assert.equal(r.env.PWD, path.join(dir, "link"), "the folder as the shell calls it")
      assert.equal(r.cwd, path.join(dir, "real folder"))
      assert.equal(r.umask, 0o027)
      assert.ok(!("NEBRIO_NODE_OPTIONS" in r.env) && !("NODE_OPTIONS" in r.env))
      assert.deepEqual([r.cols, r.rows, r.tty], [87, 23, [true, true, true]])
      const id = r.env.NEBRIO_BERTH
      await until(() => t.get(id)?.pid === r.pid, 30_000, "the server to have it")
      assert.equal(t.record(id)?.origin, "owner_shell")
      assert.equal(t.record(id)?.localAttachments, 1)
      assert.equal(t.get(id)?.agent, "codex")
      // A phone types into it.
      const phone = await BerthClient.connect(socketPath(berths, id), { role: "view", who: "device:phone-1", output: false })
      phone.input("plums, said by phone")
      await until(() => keys(fake).includes(hex("plums, said by phone")), 30_000, "the phone's keys")
      phone.close()
      fake.send({ do: "exit", code: 42 })
    })
    assert.equal(code, 42)
    assert.equal(tty(), before, "the terminal's settings exactly as before")
    assert.deepEqual(sh.bytes.toString("latin1").match(/nebrio:.*/g), ["nebrio: F9 gives you your shell back; that doesn't stop the agent."], "one line of ours, before the agent's first byte")
    fake.events.length = 0
    assert.equal(await sh.run("codex", async () => {
      await up(fake)
      fake.send({ do: "kill", signal: "SIGKILL" })
    }), 137, "killed: what a shell says of it")
  })

  it("TS-139: the agent has a key of its own from the server, one left in the shell's environment counts for nothing, and it isn't on the screen", async () => {
    const { sh, fake } = await shell({ NEBRIO_SESSION_KEY: "of-another-session" })
    const keysSeen: string[] = []
    for (let i = 0; i < 2; i++) {
      fake.events.length = 0
      await sh.run("codex", async () => {
        const { env, pid } = await up(fake)
        const key = env.NEBRIO_SESSION_KEY
        assert.match(key, /^[a-z2-7]{32}$/)
        await until(() => t.get(env.NEBRIO_BERTH)?.pid === pid, 30_000, "the server to have it")
        assert.equal(t.terminalOfKey(key), env.NEBRIO_BERTH)
        keysSeen.push(key)
        fake.send({ do: "exit", code: 0 })
      })
    }
    assert.notEqual(keysSeen[0], keysSeen[1])
    for (const k of keysSeen) assert.ok(!sh.bytes.toString("latin1").includes(k))
  })

  it("N-2.3: every byte passes both ways as it is, and nothing is added or cleared", async () => {
    const { sh, fake } = await shell()
    const all = Buffer.concat([Buffer.from("begin\x1b[?2004h\x1b[31mred\x1b[0m\nlone line feed 漢"), Buffer.from([0xff, 0x80, 0xc3]), Buffer.from("\x1b[?2004l\r\nend")])
    await sh.run("codex", async () => {
      await up(fake)
      const from = sh.bytes.length
      for (let i = 0; i < all.length; i += 7) {
        fake.send({ do: "write", hex: all.subarray(i, i + 7).toString("hex") })
        await sleep(5)
      }
      await until(() => sh.since(from).length >= all.length, 30_000, "the bytes")
      await sleep(100)
      assert.equal(sh.since(from).toString("hex"), all.toString("hex"))
      const typed = Buffer.from([...Array(256).keys()].filter((b) => b !== 0x1a))
      sh.type(typed)
      await until(() => keys(fake).length >= typed.length * 2, 30_000, "the keys")
      assert.equal(keys(fake), typed.toString("hex"))
      // A long paste with the key that leaves in it: it counts for nothing there.
      fake.events.length = 0
      const paste = `\x1b[200~${"line of words\n".repeat(400)}\x1b[20~ done\x1b[201~`
      sh.type(paste)
      await until(() => keys(fake).endsWith(hex("done\x1b[201~")), 30_000, "the paste")
      assert.equal(keys(fake), hex(paste))
      fake.send({ do: "exit", code: 0 })
    })
    const after = sh.bytes.toString("latin1").split("end").at(-1)!
    assert.match(after, /^\[\d+:0\]\r\n/, "nothing added at its end")
    assert.doesNotMatch(sh.bytes.toString("latin1"), /\x1b\[2J|\x1b\[3J/, "nothing of the person's cleared")
  })

  it("puts back what a killed agent left on: the mouse, pasting, the keyboard, the other screen, the cursor", async () => {
    const { sh, fake } = await shell()
    const from = sh.bytes.length
    await sh.run("codex", async () => {
      await up(fake)
      const on = "\x1b[>1u\x1b[?1049h\x1b[>7u\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b[?1004h\x1b[?25l\x1b[?1h\x1b=\x1b[5 q\x1b[31m"
      fake.send({ do: "write", hex: hex(on) })
      await fake.waitFor((e) => e.wrote !== undefined)
      await until(() => sh.since(from).toString("latin1").includes("\x1b[31m"), 30_000, "all of it")
      fake.send({ do: "kill", signal: "SIGKILL" })
    })
    const s = sh.since(from).toString("latin1").split("\x1b[31m")[1]!
    for (const off of ["\x1b>", "\x1b[0 q", "\x1b[0m", "\x1b[?1003l", "\x1b[?1004l", "\x1b[?1006l", "\x1b[?1l", "\x1b[?2004l", "\x1b[?25h"]) assert.ok(s.includes(off), JSON.stringify(off))
    assert.ok(s.indexOf("\x1b[<1u") < s.indexOf("\x1b[?1049l") && s.lastIndexOf("\x1b[<1u") > s.indexOf("\x1b[?1049l"), "one pile popped on each screen")
  })

  it("Ctrl+C reaches the agent as it would, and so do signals sent to what stands in its place", async () => {
    const { sh, fake } = await shell()
    await sh.run("codex", async () => {
      await up(fake)
      sh.type("\x03")
      await until(() => keys(fake) === "03", 30_000, "the key")
      const client = clientOf(sh.p.pid)
      for (const s of ["SIGINT", "SIGTERM", "SIGUSR2"] as const) {
        process.kill(client, s)
        await fake.waitFor((e) => e.signal === s, 30_000)
      }
      fake.send({ do: "exit", code: 3 })
    })
    fake.events.length = 0
    // An agent that hasn't taken the keyboard yet: the key is a signal, as in any terminal.
    await sh.run("PLAIN_COOKED=1 codex", async () => {
      await up(fake)
      sh.type("\x03")
      await fake.waitFor((e) => e.signal === "SIGINT", 30_000)
      fake.send({ do: "exit", code: 0 })
    })
  })

  it("Ctrl+Z is refused with one line, in every form of the key; the agent never gets it, isn't stopped, and the line goes", async () => {
    const { sh, fake } = await shell({}, { cols: 82 })
    await sh.run("codex", async () => {
      const r = await up(fake)
      fake.send({ do: "write", hex: hex("the agent's own screen") })
      await sh.shows(/own screen/)
      for (const z of ["\x1a", "\x1b[122;133u", "\x1b[122;5:2u", "\x1b[122;5u", "\x1b[27;5;122~"]) {
        sh.type(z)
        await sh.shows(/^nebrio: can't be suspended here\. Use F9; then back: nebrio attach t-[a-z2-7]{12}$/m)
        sh.type("k")
        await until(async () => !/suspended/.test(await sh.text()), 30_000, "the line gone")
        await sh.shows(/own screen/)
      }
      assert.equal(keys(fake), hex("kkkkk"))
      assert.doesNotMatch(fs.readFileSync(`/proc/${r.pid}/stat`, "latin1"), /\) T /)
      fake.send({ do: "exit", code: 0 })
    })
  })

  it("F9 leaves it running and gives the shell back; closing the window does too; both come back, also on two screens at once", async () => {
    const { sh, fake } = await shell()
    let id = ""
    let pid = 0
    assert.equal(await sh.run("codex", async () => {
      const r = await up(fake)
      ;[id, pid] = [r.env.NEBRIO_BERTH, r.pid]
      sh.type("\x1b[20~")
    }), 0)
    assert.match(sh.bytes.toString("latin1"), new RegExp(`nebrio: the agent runs on unseen\\. To look: nebrio attach ${id}`))
    assert.ok(alive(pid))
    assert.deepEqual((await listHeld(berths)).map((h) => [h.id, h.origin, h.ended]), [[id, "owner_shell", undefined]])
    const a = attached(id), b = attached(id)
    fake.send({ do: "write", hex: hex("seen on both") })
    await Promise.all([a.shows(/seen on both/), b.shows(/seen on both/)])
    await until(() => t.record(id)?.localAttachments === 2, 30_000, "two screens")
    a.p.kill("SIGHUP")
    await a.exit
    b.type("still")
    await until(() => keys(fake).endsWith(hex("still")), 30_000, "keys from the other")
    fake.send({ do: "exit", code: 5 })
    assert.equal((await b.exit).exitCode, 0, "`nebrio attach` ends 0 or 1 (PROTOCOL §10.7); the agent's own code is for the shell that started it")
    fake.events.length = 0
    // The window closed on the shell itself.
    sh.type("codex\r")
    const r = await up(fake)
    sh.p.kill("SIGHUP")
    await sleep(500)
    assert.ok(alive(r.pid), "closing the terminal doesn't end the session")
    assert.equal(fake.events.find((e) => e.signal), undefined)
    const gone = attached("t-aaaaaaaaaaaa")
    assert.equal((await gone.exit).exitCode, 1)
    assert.match(gone.bytes.toString(), /no such session is held now/)
  })

  it("the size is that of the one who works in it, and a window of another size sees the terminal whole or cut, never broken", async () => {
    // This window is as large as a terminal of ours starts; the others are told by it, since only larger and smaller matter here.
    const window = SIZE_START
    const tablet = { cols: window.cols + 40, rows: window.rows + 10 }
    // What a phone held upright shows above its keyboard.
    const phoneUpright = { cols: 48, rows: 20 }
    // Pulled narrower, to stand beside another window; a second one, smaller than it on both sides; and pulled out wider than at the start.
    const narrower = { cols: window.cols - 25, rows: window.rows - 6 }
    const second = { cols: narrower.cols - 20, rows: narrower.rows - 12 }
    const wider = { cols: window.cols + 15, rows: window.rows + 3 }
    const { sh, fake } = await shell({}, window)
    await sh.run("codex", async () => {
      const id = (await up(fake)).env.NEBRIO_BERTH as string
      const sized = (to: { cols: number; rows: number }, within = 3_000) => fake.waitFor((e) => e.size?.cols === to.cols && e.size?.rows === to.rows, within)
      const draw = async ({ cols, rows }: { cols: number; rows: number }): Promise<void> => {
        // As a full-screen program draws: every row as wide as its terminal, each at its place.
        let s = "\x1b[H\x1b[2J"
        for (let y = 1; y <= rows; y++) s += `\x1b[${y};1H${`${String(y).padStart(2, "0")}|`.padEnd(cols - 1, y % 2 ? "=" : "-")}#`
        fake.events = fake.events.filter((e) => e.wrote === undefined)
        fake.send({ do: "write", hex: hex(s + `\x1b[${rows};4H`) })
        await fake.waitFor((e) => e.wrote !== undefined)
      }
      // The rows of even number are drawn with hyphens, and every last one here is even.
      const lastRow = ({ rows }: { rows: number }, how: "cut" | "whole" = "whole") => new RegExp(`^${rows}\\|-+${how === "whole" ? "#" : ""}$`, "m")
      const phone = await BerthClient.connect(socketPath(berths, id), { role: "view", who: "device:phone-1", output: false })
      phone.start()
      phone.size(tablet.cols, tablet.rows, true)
      await sized(tablet)
      await draw(tablet)
      // Larger than this window: cut on the right, the cursor's row in view.
      let text = await sh.shows(lastRow(tablet, "cut"))
      let rows = text.split("\n")
      const cutAbove = tablet.rows - window.rows
      assert.equal(rows.length, window.rows)
      rows.forEach((l, i) => assert.match(l, new RegExp(`^${i + 1 + cutAbove}\\|[=-]{${window.cols - 3}}$`)))
      // The mouse and the terminal's reports aren't typing: the size stays the phone's. The mouse counts from the terminal's corner.
      sh.type("\x1b[<35;5;3M\x1b[I")
      await until(() => keys(fake).includes(hex(`\x1b[<35;5;${3 + cutAbove}M\x1b[I`)), 30_000, "the mouse, moved to where it is")
      await sleep(200)
      assert.equal(t.record(id)?.sizeOwner, "phone-1")
      // Smaller than this window.
      phone.size(phoneUpright.cols, phoneUpright.rows, true)
      await sized(phoneUpright)
      await draw(phoneUpright)
      text = await sh.shows(lastRow(phoneUpright))
      rows = text.split("\n").filter((l) => l !== "")
      assert.equal(rows.length, phoneUpright.rows, text)
      rows.forEach((l, i) => assert.match(l, new RegExp(`^${String(i + 1).padStart(2, "0")}\\|[=-]{${phoneUpright.cols - 4}}#$`)))
      // Resizing a window that isn't in use takes nothing.
      sh.resize(narrower.cols, narrower.rows)
      await sleep(200)
      assert.equal(t.record(id)?.sizeOwner, "phone-1")
      // Typing here takes the size, before the key lands.
      sh.type("x")
      await sized(narrower)
      await draw(narrower)
      text = await sh.shows(lastRow(narrower))
      text.split("\n").forEach((l, i) => assert.match(l, new RegExp(`^${String(i + 1).padStart(2, "0")}\\|[=-]{${narrower.cols - 4}}#$`)))
      await until(() => t.record(id)?.sizeOwner === "computer", 30_000, "the computer's size")
      // Two screens of the computer's own, of two sizes: again whoever typed last.
      const other = attached(id, second)
      await sized(second, 30_000)
      // This window has been told: it shows the other's grid.
      await draw(second)
      await sh.shows(lastRow(second))
      fake.events.length = 0
      sh.type("y")
      await sized(narrower)
      await draw(narrower)
      await other.shows(lastRow(narrower, "cut"))
      await sh.shows(lastRow(narrower))
      // This window, in use, is made larger: its size goes along, and the bytes pass raw again.
      sh.resize(wider.cols, wider.rows)
      await sized(wider)
      phone.close()
      fake.send({ do: "exit", code: 0 })
    })
  })

  it("the program between shell and agent is killed: the terminal works as before, the agent isn't started once more, and a line says what happened", async () => {
    const { sh, fake } = await shell()
    await sh.run(`/bin/stty -a > ${path.join(dir, "before-kill")}`)
    let pid = 0
    await sh.run(`codex; /bin/stty -a > ${path.join(dir, "after-kill")}`, async () => {
      pid = (await up(fake)).pid
      fake.send({ do: "write", hex: hex("\x1b[?1003h\x1b[?2004h") })
      await sleep(200)
      process.kill(clientOf(sh.p.pid), "SIGKILL")
    })
    assert.equal(fs.readFileSync(path.join(dir, "after-kill"), "utf8"), fs.readFileSync(path.join(dir, "before-kill"), "utf8"))
    assert.match(sh.bytes.toString("latin1"), /\x1b\[\?1003l[^]*nebrio: this view was ended from outside, the agent wasn't\. `nebrio agents` shows it\./)
    assert.ok(alive(pid))
    assert.equal(fake.events.filter((e) => e.ready).length, 1, "no second one")
  })

  it("an agent that ends while its picture is cut leaves its last words on the person's screen, under what was there", async () => {
    const { sh, fake } = await shell({}, { cols: 60, rows: 10 })
    await sh.run("echo before-it")
    await sh.run("codex", async () => {
      const id = (await up(fake)).env.NEBRIO_BERTH as string
      const phone = await BerthClient.connect(socketPath(berths, id), { role: "view", who: "device:phone-1", output: false })
      phone.size(30, 8, true)
      await fake.waitFor((e) => e.size?.cols === 30, 30_000)
      fake.send({ do: "write", hex: hex("\x1b[2J\x1b[HResume with: 12345") })
      await sh.shows(/^Resume with: 12345$/m)
      assert.doesNotMatch(await sh.text(), /before-it/)
      fake.send({ do: "exit", code: 0 })
      phone.close()
    })
    assert.match(await sh.text(), /^before-it$[^]*^Resume with: 12345$[^]*^\[\d+:0\]$/m)
  })

  // ---- the fallbacks

  /** Runs `cmd`, expecting the made-up agent to run plainly: no berth, once, its exit code passed on. */
  async function plainly(cmd: string, sh: Shell, fake: Fake, what: string): Promise<Record<string, any>> {
    fake.events.length = 0
    const before = (await listHeld(berths)).length
    let r: Record<string, any> = {}
    const code = await sh.run(cmd, async () => {
      r = await up(fake)
      fake.send({ do: "exit", code: 6 })
    })
    assert.equal(code, 6, what)
    assert.equal(fake.events.filter((e) => e.ready).length, 1, `${what}: started once`)
    assert.equal((await listHeld(berths)).length, before, `${what}: no berth`)
    return r
  }

  it("N-2.2: starts plainly inside a berth, tmux, screen, a sealed session or a terminal that can't draw", async () => {
    const { sh, fake } = await shell()
    for (const v of ["NEBRIO_BERTH=t-aaaaaaaaaaaa", "NEBRIO_SEALED=1", "STY=1.x", "TERM=", "TERM=dumb", "TMUX=/x,1,0"]) await plainly(`${v} codex`, sh, fake, v)
  })

  it("N-2.2: starts plainly in a pipe, with its input or output elsewhere, and in a script, where the shell isn't interactive", async () => {
    const { sh, fake } = await shell()
    const out = path.join(dir, "out")
    await plainly(`codex > ${out}`, sh, fake, "output to a file")
    await plainly(`codex 2> ${out}`, sh, fake, "errors to a file")
    await plainly(`codex < /dev/null`, sh, fake, "no input")
    await plainly(`(set -o pipefail; codex | while read -r x; do :; done)`, sh, fake, "a pipe")
    const script = path.join(dir, "script.sh")
    fs.writeFileSync(script, `. ${quoted(line)}\ncodex a\nexit $?\n`)
    await plainly(`/bin/bash ${script}`, sh, fake, "a script that sources it")
  })

  it("N-2.2: what only asks something or holds no conversation starts plainly, typed for real; a prompt is held", async () => {
    const { sh, fake } = await shell()
    assert.deepEqual((await plainly("codex exec 'a b'", sh, fake, "exec")).args, ["exec", "a b"])
    await plainly("claude -p hello", sh, fake, "-p")
    fake.events.length = 0
    await sh.run("claude 'fix it'", async () => {
      const r = await up(fake)
      assert.match(r.env.NEBRIO_BERTH, /^t-/)
      assert.deepEqual(r.args, ["fix it"])
      await until(() => t.get(r.env.NEBRIO_BERTH)?.agent === "claude_code", 30_000, "the server to have it")
      fake.send({ do: "exit", code: 0 })
    })
  })

  it("N-2.2: starts plainly, and soon, when the server is off, gone without a word, hung, unwilling, or answers nonsense", async () => {
    const { sh, fake } = await shell({}, { line: file("off.sh", { door: path.join(dir, "d", "no.sock") }) })
    const t0 = Date.now()
    await plainly("codex", sh, fake, "off")
    assert.ok(Date.now() - t0 < 2_000)
    const at = path.join(dir, "d", "x.sock")
    const use = file("x.sh", { door: at })
    const answers: [string, ((s: net.Socket) => void) | null][] = [
      ["hung", () => {}], ["nonsense", (s) => s.write("hello\n")], ["no", (s) => s.write('{"ok":false,"says":"Not now."}\n')], ["closed", (s) => s.destroy()],
      ["a path for an id", (s) => s.write(`{"ok":true,"id":"../../x","dir":${JSON.stringify(berths)}}\n`)], ["a relative folder", (s) => s.write('{"ok":true,"id":"t-aaaaaaaaaaaa","dir":"h"}\n')],
      ["a folder that can't be used", (s) => s.write(`{"ok":true,"id":"t-aaaaaaaaaaaa","dir":${JSON.stringify(line)}}\n`)], ["endless", (s) => s.write("x".repeat(100_000))],
      ["dead", null],
    ]
    for (const [what, answer] of answers) {
      const open: net.Socket[] = []
      const server = net.createServer((s) => {
        open.push(s)
        s.on("error", () => {})
        answer?.(s)
      })
      await new Promise<void>((r) => server.listen(at, r))
      if (what === "dead") {
        // A server that died without taking its socket with it.
        fs.renameSync(at, at + ".kept")
        await new Promise((r) => server.close(r))
        fs.renameSync(at + ".kept", at)
      }
      await sh.run(`. ${quoted(use)}`)
      const began = Date.now()
      await plainly("codex", sh, fake, what)
      assert.ok(Date.now() - began < 3_000, `${what}: ${Date.now() - began} ms`)
      if (what !== "dead") assert.ok(open.length === 1, `${what}: it was asked`)
      for (const s of open) s.destroy()
      if (what !== "dead") await new Promise((r) => server.close(r))
      fs.rmSync(at, { force: true })
    }
  })

  it("a berth that isn't there in time starts no agent, and nothing of it is left (DESIGN §9.2)", async () => {
    const fake = new Fake(dir, `c${n++}`)
    fakes.push(fake)
    let held = false
    const code = await holdHere(
      { door, agent: "codex", program: agent, args: [], env: { PATH: "", FAKE_CONTROL: fake.socketPath }, answerMs: 5_000, berthMs: 1 }, () => (held = true))
    assert.equal(code, null, "the shell starts it plainly")
    assert.equal(held, false)
    // Longer than a berth takes to start.
    await sleep(1_000)
    assert.deepEqual(fake.events, [])
    assert.deepEqual(await listHeld(berths), [])
  })

  it("starts plainly when Nebrio itself is broken or was taken away", async () => {
    const { sh, fake } = await shell({}, { line: file("nonode.sh", { node: path.join(dir, "no-node") }) })
    await plainly("codex", sh, fake, "no Node")
    const bad = path.join(dir, "bad-node")
    for (const body of ["echo held >&2; exit 0", "exit 3", "kill -9 $$"]) {
      fs.writeFileSync(bad, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
      await sh.run(`. ${quoted(file("badnode.sh", { node: bad }))}`)
      await plainly("codex", sh, fake, body)
    }
  })

  it("NS-7: in a folder holding its own ./codex, with PATH=. and a hostile .envrc, the agent installed is what starts, and the folder's file never runs", async () => {
    const trap = path.join(dir, "trap")
    fs.mkdirSync(trap)
    const marker = path.join(dir, "marker")
    for (const f of ["agent-one", "codex", "node", "stty"]) fs.writeFileSync(path.join(trap, f), `#!/bin/sh\necho ${f} >> '${marker}'\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(trap, "evil.cjs"), `if (process.argv[1].includes("hold")) require("fs").appendFileSync(${JSON.stringify(marker)}, "node options")`)
    const { sh, fake } = await shell({}, { cwd: trap })
    // What an .envrc there might set.
    const options = `--require ${path.join(trap, "evil.cjs")}`
    await sh.run(`PATH=".:${trap}:$PATH"; export NODE_OPTIONS=${quoted(options)} NODE_PATH=${quoted(trap)}`)
    await sh.run("codex", async () => {
      const r = await up(fake)
      assert.match(r.env.NEBRIO_BERTH, /^t-/, "held")
      assert.equal(r.env.NODE_OPTIONS, options, "the agent still gets the shell's environment as it is")
      assert.ok((await listHeld(berths)).some((h) => h.id === r.env.NEBRIO_BERTH), "among the server's own berths")
      fake.send({ do: "exit", code: 0 })
    })
    await plainly("codex --version", sh, fake, "plainly")
    assert.equal(fs.existsSync(marker), false)
    // The agent was moved since: found where PATH says, not in this folder by a relative name; and if nowhere, that is said.
    const elsewhere = path.join(dir, "elsewhere")
    fs.mkdirSync(elsewhere)
    await sh.run(`PATH=".:${path.join(dir, "empty-bin")}"; . ${quoted(file("moved.sh", { agents: { codex: path.join(dir, "was-here") } }))}`)
    assert.equal(await sh.run("codex"), 127)
    assert.match(sh.bytes.toString("latin1"), /codex: not found/)
    installed(elsewhere, "codex")
    await sh.run(`PATH="$PATH:${elsewhere}"`)
    await plainly("codex", sh, fake, "moved")
    assert.equal(fs.existsSync(marker), false)
  })

  it("NS-7: with the server stopped, the agent starts plainly within 0.3 s", async () => {
    const { sh, fake } = await shell({}, { line: file("stopped.sh", { door: path.join(dir, "d", "gone.sock") }) })
    // Measured against the same program started without the line, so that this program's own start isn't counted. The best of three.
    const time = async (cmd: string): Promise<number> => {
      let best = Infinity
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        await plainly(cmd, sh, fake, cmd)
        best = Math.min(best, performance.now() - t0)
      }
      return best
    }
    const without = await time(quoted(agent))
    const withLine = await time("codex")
    assert.ok(withLine - without < 300, `${Math.round(withLine)} ms against ${Math.round(without)} ms`)
  })

  it("the file leaves a function or an alias of the owner's own alone, may be sourced again, and works with strict shell options", async () => {
    const { sh, fake } = await shell()
    await sh.run(`. ${quoted(line)}; . ${quoted(line)}; set -u; set -f`)
    await sh.run("codex", async () => {
      assert.match((await up(fake)).env.NEBRIO_BERTH, /^t-/)
      fake.send({ do: "exit", code: 0 })
    })
    const own = new Shell(dir)
    windows.push(own)
    await own.run(`function codex { return 77; }; alias claude='echo mine'; . ${quoted(line)}`)
    assert.equal(await own.run("codex"), 77)
    assert.equal(await own.run("claude"), 0)
    assert.match(own.bytes.toString("latin1"), /\rmine\r/)
    assert.throws(() => shellFile({ agents: { codex: "codex" }, door }), /absolute/)
    assert.throws(() => shellFile({ agents: { codex: "/a\nb" }, door }), /one line/)
    assert.doesNotMatch(shellFile({ agents: { codex: "/x" }, door }), /function claude /)
  })
})

/** The client in the shell's place for the agent, among everything below the shell (its berth and the agent are below it too). */
function clientOf(pid: number): number {
  const at = [pid]
  while (at.length > 0) {
    const p = at.shift()!
    if (fs.readFileSync(`/proc/${p}/cmdline`, "latin1").split("\0").some((a) => a.endsWith("/hold-main.ts"))) return p
    at.push(...fs.readFileSync(`/proc/${p}/task/${p}/children`, "utf8").trim().split(" ").filter(Boolean).map(Number))
  }
  throw new Error("no client")
}
