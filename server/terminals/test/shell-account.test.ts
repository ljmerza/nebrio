/**
 * DESIGN §10.5, §10.27: `claude` and `codex` typed in the owner's own shell start in the account in use, whose
 * folder comes with the server's answer. A real bash, a real door, real berths; the agent is a made-up program.
 */
import { after, afterEach, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { listHeld } from "../src/cli.ts"
import { holdCommand, openShellDoor, type DoorOptions } from "../src/shell/door.ts"
import { shellFile } from "../src/shell/file.ts"
import { quoted } from "../src/shell/words.ts"
import { openSocket } from "./command-socket.ts"
import { Fake, endBerths, removeDir, sleep, tempDir, track, it } from "./helpers.ts"
import { Shell, installed } from "./window.ts"

describe("the account in use, for what is typed in the owner's own shell", () => {
  let dir: string, berths: string, agent: string
  let account: NonNullable<DoorOptions["account"]> = () => undefined
  let state: string | undefined
  let closeDoor: () => Promise<void>
  const shells: Shell[] = []
  const fakes: Fake[] = []
  let n = 0
  before(async () => {
    dir = tempDir("acct")
    berths = path.join(dir, "h")
    agent = installed(dir)
    const d = await openShellDoor(openSocket, path.join(dir, "d", "s.sock"), { dir: berths, account: (a) => account(a), get state() { return state } })
    assert.ok(d.ok)
    closeDoor = d.close
  })
  afterEach(async () => {
    for (const s of shells.splice(0)) s.dispose()
    for (const h of await listHeld(berths)) track(h)
    for (const f of fakes.splice(0)) f.close()
    await endBerths()
  })
  after(async () => {
    await closeDoor()
    removeDir(dir)
  })

  /** Types `line` in a bash of the person's own and gives what the agent says it was started with. */
  async function typed(line: string, o: { env?: Record<string, string>; door?: string } = {}): Promise<{ env: Record<string, string>; held: boolean; words: string }> {
    const fake = new Fake(dir, `a${n++}`)
    fakes.push(fake)
    const sh = new Shell(dir, { FAKE_CONTROL: fake.socketPath, ...o.env })
    shells.push(sh)
    const file = path.join(dir, `line${n}.sh`)
    fs.writeFileSync(file, shellFile({ agents: { claude: agent, codex: agent }, door: o.door ?? path.join(dir, "d", "s.sock") }))
    assert.equal(await sh.run(`. ${quoted(file)}`), 0)
    let env: Record<string, string> = {}
    assert.equal(await sh.run(line, async () => {
      env = (await fake.waitFor((e) => e.ready === true, 30_000)).env
      fake.send({ do: "exit", code: 7 })
    }), 7)
    assert.equal(fake.events.filter((e) => e.ready).length, 1, "started once")
    return { env, held: "NEBRIO_BERTH" in env, words: sh.bytes.toString("latin1") }
  }

  it("starts each agent in its own account's folder, by the one variable its maker documents (TS-95, a part)", async () => {
    const folder = path.join(dir, "agent folders", "it's $HOME")
    account = (a) => `${folder}/${a}`
    const claude = await typed("claude")
    assert.ok(claude.held)
    assert.equal(claude.env.CLAUDE_CONFIG_DIR, `${folder}/claude_code`)
    assert.ok(!("CODEX_HOME" in claude.env))
    const codex = await typed("codex")
    assert.ok(codex.held)
    assert.equal(codex.env.CODEX_HOME, `${folder}/codex`)
    assert.ok(!("CLAUDE_CONFIG_DIR" in codex.env))
    assert.ok(!claude.words.includes("agent folders") && !codex.words.includes("agent folders"), "not a word of it on the screen")
  })

  it("the usual folder is meant by setting nothing", async () => {
    account = () => undefined
    const r = await typed("claude")
    assert.ok(r.held && !("CLAUDE_CONFIG_DIR" in r.env) && !("CODEX_HOME" in r.env))
  })

  it("is the one in use at that moment", async () => {
    let now = "/accounts/one"
    account = async () => now
    assert.equal((await typed("claude")).env.CLAUDE_CONFIG_DIR, "/accounts/one")
    now = "/accounts/two"
    assert.equal((await typed("claude")).env.CLAUDE_CONFIG_DIR, "/accounts/two")
  })

  it("what the person has set themselves stays, an empty word too", async () => {
    account = () => "/accounts/one"
    assert.equal((await typed("claude", { env: { CLAUDE_CONFIG_DIR: "/my/own" } })).env.CLAUDE_CONFIG_DIR, "/my/own")
    assert.equal((await typed("CODEX_HOME=/for/this/one codex")).env.CODEX_HOME, "/for/this/one")
    assert.equal((await typed("CLAUDE_CONFIG_DIR= claude")).env.CLAUDE_CONFIG_DIR, "")
    assert.equal((await typed("claude", { env: { CODEX_HOME: "/my/own" } })).env.CLAUDE_CONFIG_DIR, "/accounts/one", "the other agent's variable is no word for this one")
  })

  it("names the server that holds it to what runs in it, where that isn't found by itself, whatever the shell has a name for (TS-131)", async () => {
    account = () => undefined
    state = path.join(dir, "it's a state")
    assert.equal((await typed("claude")).env.NEBRIO_STATE, state)
    assert.equal((await typed("claude", { env: { NEBRIO_STATE: "/another" } })).env.NEBRIO_STATE, state)
    state = undefined
    assert.ok(!("NEBRIO_STATE" in (await typed("claude", { env: { NEBRIO_STATE: "/another" } })).env))
  })

  it("when the server can't tell which, the agent starts as without the line, never in an account nobody chose", async () => {
    for (const bad of [
      () => { throw new Error("no accounts") }, async () => { throw new Error("no accounts") }, () => "accounts/one", () => "", () => "/a\0b", () => 7 as unknown as string,
      () => new Promise<string>((r) => setTimeout(() => r("/accounts/late"), 1_500).unref()),
    ]) {
      account = bad
      const r = await typed("claude")
      assert.ok(!r.held, String(bad))
      assert.ok(!("CLAUDE_CONFIG_DIR" in r.env), String(bad))
    }
    assert.deepEqual(await listHeld(berths), [])
    // The answer itself is a no, whoever asks.
    const says = await holdCommand({ dir: berths, account: () => "accounts/one" })({ cmd: "hold", agent: "codex" })
    assert.deepEqual(says, { ok: false, says: "Not now." })
  })

  it("an answer can set that one variable and nothing else; one that isn't whole starts nothing", async () => {
    const door = path.join(dir, "d2.sock")
    let answer: object = {}
    const server = net.createServer((s) => {
      s.on("error", () => {})
      s.on("data", () => s.write(JSON.stringify({ ok: true, id: `t-${"abcdefghijkl".slice(0, 10)}${"abcdefgh"[n % 8]}${"abcdefgh"[(n >> 3) % 8]}`, dir: berths, key: "abcdefgh234567ijabcdefgh234567ij", ...answer }) + "\n"))
    })
    await new Promise<void>((r) => server.listen(door, r))
    try {
      answer = { account: "/accounts/one", env: { LD_PRELOAD: "/x.so", NODE_OPTIONS: "--x" }, CODEX_HOME: "/x", variable: "PATH" }
      const r = await typed("claude", { door })
      assert.ok(r.held)
      assert.equal(r.env.CLAUDE_CONFIG_DIR, "/accounts/one")
      assert.equal(r.env.NEBRIO_SESSION_KEY, "abcdefgh234567ijabcdefgh234567ij")
      for (const k of ["CODEX_HOME", "LD_PRELOAD", "NODE_OPTIONS"]) assert.ok(!(k in r.env), k)
      for (const account of ["accounts/one", "", 7, null, { folder: "/x" }, "/a\0b"]) {
        answer = { account }
        const b = await typed("claude", { door })
        assert.ok(!b.held && !("CLAUDE_CONFIG_DIR" in b.env), JSON.stringify(account))
      }
      for (const bad of ["st", "", 7, null]) {
        answer = { state: bad }
        assert.ok(!(await typed("claude", { door })).held, `the state folder ${String(bad)}`)
      }
      for (const key of [undefined, "", 7, "short", "../abcdefgh234567ijabcdefgh234567"]) {
        answer = { key }
        assert.ok(!(await typed("claude", { door })).held, `the key ${String(key)}`)
      }
    } finally {
      server.close()
      await sleep(10)
    }
  })

  it("inside an isolated session the line does nothing, whatever NEBRIO_SEALED holds (DESIGN §10.27)", async () => {
    account = () => "/accounts/one"
    for (const v of ["", "0", "1"]) {
      const r = await typed("claude", { env: { NEBRIO_SEALED: v } })
      assert.ok(!r.held && !("CLAUDE_CONFIG_DIR" in r.env), JSON.stringify(v))
    }
  })
})
