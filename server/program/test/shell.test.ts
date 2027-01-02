/**
 * The shell line (DESIGN §9.2, §10.5; SAFETY NS-7): the block in the start files, and `claude` and `codex` typed in the person's own shell, which start
 * with the account in use and the person's "never" rules, as at every start.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { listHeld, shellFile } from "../../terminals/src/index.ts"
import { shellDoor, startWith } from "../src/shell-start.ts"
import { putSourcedFile, sourcedFile } from "../src/shell-line.ts"
import { added, withAccounts } from "./kit/accounts.ts"
import { until } from "./kit/flow.ts"
import { inShell, logging } from "./kit/own-shell.ts"
import { makeWorld, scratchDir, WORK, type World } from "./kit/scratch.ts"
import { everything, madeUpComputer, type Computer } from "./kit/computer.ts"
import { MARK_BEGIN } from "./kit/shell-marks.ts"

const DENY = "Bash(git push:*)"
const settingsOf = (args: string): any => JSON.parse(fs.readFileSync(/--settings (\S+)/.exec(args)![1]!, "utf8"))

test("DESIGN 10.5: claude typed in the person's shell starts with the account in use, held, with the person's never rules; the usual one is meant by setting nothing", () =>
  withAccounts(async (x) => {
    fs.writeFileSync(path.join(x.w.home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: [DENY], allow: ["Bash(ls:*)"] } }))
    const folder = await added(x, "Work")
    await inShell(x, async ({ typed }) => {
      const usual = await typed("claude --model opus")
      assert.equal(usual.folder, "none")
      assert.match(usual.args, /^--settings \S+ --model opus$/)
      assert.ok(settingsOf(usual.args).hooks, "every start has the server's hooks")
      assert.equal((await x.run(["use", "Work", "--yes"])).code, 0)
      const work = await typed("claude --model opus")
      assert.equal(work.folder, folder)
      assert.match(work.args, /^--settings \S+ --model opus$/)
      const s = settingsOf(work.args)
      assert.deepEqual(s.permissions, { deny: [DENY] }, "only what refuses")
      assert.ok(s.hooks, "and the server's own hooks")
      const file = /--settings (\S+)/.exec(work.args)![1]!
      assert.equal(fs.statSync(file).mode & 0o077, 0)
      const id = await until(() => x.s.watcher.list().find((k) => x.s.watcher.detail(k.id)?.configDir === folder)?.id, "the session in the list")
      await until(() => x.s.watcher.get(id)!.summary.control === "types", "it to be held")
      assert.equal((await listHeld(x.s.lies.terminals)).filter((h) => h.origin === "owner_shell").length, 2)
    })
  }, { more: logging }))

test("DESIGN 10.5: what the person has set themselves stays: their folder; a session named goes on where it is", () =>
  withAccounts(async (x) => {
    const folder = await added(x, "Work")
    await inShell(x, async ({ typed }) => {
      const first = await typed("claude")
      assert.equal(first.folder, "none")
      const id = await until(() => x.s.watcher.list()[0]?.id, "the first session")
      await until(() => fs.readdirSync(path.join(x.w.home, ".claude", "projects")).length > 0, "its conversation")
      assert.equal((await x.run(["use", "Work", "--yes"])).code, 0)
      const own = path.join(x.w.home, "my-own")
      assert.deepEqual([(await typed("claude", { CLAUDE_CONFIG_DIR: own })).folder], [own])
      assert.deepEqual([(await typed(`claude --resume ${id}`)).folder], ["none"], "its conversation is in the usual one")
      assert.equal((await typed("claude")).folder, folder)
    })
  }, { more: logging }))

test("NS-7: the person's own --settings and never rules don't both fit: then it starts in the usual folder, where the agent reads them, and says so; without such rules in the account in use", () =>
  withAccounts(async (x) => {
    const folder = await added(x, "Work")
    assert.equal((await x.run(["use", "Work", "--yes"])).code, 0)
    await inShell(x, async ({ typed }) => {
      const free = await typed("claude --settings {}")
      assert.deepEqual([free.folder, free.args], [folder, "--settings {}"])
      fs.writeFileSync(path.join(x.w.home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: [DENY] } }))
      const held = await typed("claude --settings {}")
      assert.deepEqual([held.folder, held.args], ["none", "--settings {}"])
      assert.match(held.seen, /nebrio: this one starts with your default account/)
    })
  }, { more: logging }))

/** As the sourced file calls it: `<door> <claude|codex> <program> -- [arguments…]`. */
const typedAs = (door: string, name: string, ...args: string[]): string[] => ["node", "x", door, name, "/a", "--", ...args]
const ID = "11111111-2222-4333-8444-555555555555"

test("NS-7: a server that doesn't answer costs the shell 300 ms, once, and the agent starts plainly", async () => {
  const s = scratchDir()
  const door = path.join(s.dir, "d.sock")
  let asked = 0
  const silent = net.createServer(() => void asked++)
  await new Promise<void>((r) => silent.listen(door, r))
  try {
    const began = Date.now()
    assert.equal(await startWith(typedAs(door, "claude"), {}, () => {}), null)
    const took = Date.now() - began
    assert.ok(took >= 250 && took < 600, `${took} ms`)
    assert.equal(asked, 1)
  } finally {
    silent.close()
    s.done()
  }
})

test("NS-7: of the server's answer only the settings' file and the folder of a named conversation are taken, each a whole path; nothing the person typed goes out but that id, beside where they are and whether they chose themselves", async () => {
  const s = scratchDir()
  const door = path.join(s.dir, "d.sock")
  let answer: object = {}
  const heard: any[] = []
  const server = net.createServer((c) => void c.once("data", (d) => (heard.push(JSON.parse(String(d))), c.end(`${JSON.stringify(answer)}\n`))))
  await new Promise<void>((r) => server.listen(door, r))
  const go = (a: object, args: string[] = ["-c", "marked words"], env: NodeJS.ProcessEnv = { HOME: "/h" }) => ((answer = a), startWith(typedAs(door, "claude", ...args), env, () => {}))
  try {
    assert.equal(await go({ ok: false, says: "Not now." }), null)
    for (const a of [{ ok: true, set: { LD_PRELOAD: "/x.so" }, env: { NODE_OPTIONS: "--require=/x" } }, { ok: true, settings: "relative.json" }, { ok: true, lies: "relative" }]) {
      assert.deepEqual(await go(a), { argv: typedAs(door, "claude", "-c", "marked words"), env: { HOME: "/h" } }, JSON.stringify(a))
    }
    assert.deepEqual(await go({ ok: true, settings: "/s.json", never: true }), { argv: typedAs(door, "claude", "--settings", "/s.json", "-c", "marked words"), env: { HOME: "/h" } })
    assert.deepEqual((await go({ ok: true, lies: "/acc" }, ["--resume", ID]))!.env, { HOME: "/h", CLAUDE_CONFIG_DIR: "/acc" })
    assert.deepEqual((await go({ ok: true, lies: "/acc" }, ["--resume", ID], { CLAUDE_CONFIG_DIR: "/mine" }))!.env, { CLAUDE_CONFIG_DIR: "/mine" })
    assert.ok(!JSON.stringify(heard).includes("marked"))
    assert.deepEqual(heard.at(-1), { cmd: "start_with", agent: "claude_code", folder: process.cwd(), chosen: true, conversation: ID })
    // What it runs on: only names that lead Claude Code or say a model, and it is said.
    const told: string[] = []
    const on = (a: object, env: NodeJS.ProcessEnv = {}) => ((answer = a), startWith(typedAs(door, "claude"), env, (l) => void told.push(l)))
    const got = await on({ ok: true, added: true, on: "Loft", env: { ANTHROPIC_BASE_URL: "https://loft.example", ANTHROPIC_AUTH_TOKEN: "loft-1", ANTHROPIC_MODEL: "medlar-large", NODE_OPTIONS: "--require=/x", PATH: "/x" }, settings: "/s.json", never: true })
    assert.deepEqual(got!.env, { ANTHROPIC_BASE_URL: "https://loft.example", ANTHROPIC_AUTH_TOKEN: "loft-1", ANTHROPIC_MODEL: "medlar-large" })
    assert.deepEqual(told.splice(0), ['nebrio: runs on "Loft".\n'])
    for (const env of [{ ANTHROPIC_API_KEY: "sk-mine" }, { ANTHROPIC_BASE_URL: "https://mine.example" }, { CLAUDE_CONFIG_DIR: "/mine" }]) {
      await on({ ok: true, added: true }, env)
      assert.equal(heard.at(-1).chosen, true, "whoever set it in their shell has chosen themselves")
      assert.ok(!JSON.stringify(heard.at(-1)).includes("mine"), "and what they set stays with them")
    }
  } finally {
    server.close()
    s.done()
  }
})

test("the door gives codex no settings, says no while the server stops, and hands everything else to the terminals", async () => {
  const hold = async () => ({ ok: true, id: "t-000000000000" })
  let may = true
  const run = shellDoor({ hold, may: () => may, settings: () => ({ file: "/s.json", never: true }), added: () => true, given: async () => ({ env: {}, settings: {} }), newOn: () => undefined, folderOf: (_a, id) => (id === ID ? "/acc" : undefined) })
  const ask = (c: object): Promise<any> => Promise.resolve(run(c as never, null as never))
  assert.deepEqual(await ask({ cmd: "start_with", agent: "codex" }), { ok: true, added: true })
  assert.deepEqual(await ask({ cmd: "start_with", agent: "claude_code", conversation: ID }), { ok: true, added: true, settings: "/s.json", never: true, lies: "/acc" })
  assert.equal((await ask({ cmd: "start_with", agent: "bash" })).ok, false)
  assert.deepEqual(await ask({ cmd: "hold", agent: "codex" }), { ok: true, id: "t-000000000000" })
  may = false
  assert.equal((await ask({ cmd: "start_with", agent: "codex" })).ok, false)
})

test("the file the shell reads: the terminals' piece wrote it, one path is put in here, a shell still understands it, and a newer server replaces an old one", () => {
  const s = scratchDir()
  try {
    const o = { agents: { claude: "/a/claude" }, door: path.join(s.dir, "d.sock"), node: process.execPath }
    const sp = { home: s.dir, env: {}, lies: { state: s.dir, berthSocket: o.door }, agents: o.agents, node: o.node, now: Date.now }
    fs.mkdirSync(path.join(s.dir, "shell"))
    fs.writeFileSync(sourcedFile(s.dir), shellFile(o))
    assert.equal(putSourcedFile(sp).changed, true)
    const text = fs.readFileSync(sourcedFile(s.dir), "utf8")
    assert.equal(text.replace(path.join(WORK, "src", "shell-main.ts"), path.resolve(WORK, "../terminals/src/shell/hold-main.ts")), shellFile(o))
    assert.equal(spawnSync("/bin/bash", ["-n", sourcedFile(s.dir)]).status, 0)
    assert.equal(putSourcedFile(sp).changed, false)
  } finally {
    s.done()
  }
})

async function on(f: (w: World, c: Computer) => Promise<void>): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w)
  try {
    await f(w, c)
  } finally {
    await c.stop()
    w.done()
  }
}
const RC = "# my own\nalias ll='ls -l'\nexport EDITOR=vi\n"

test("shell on puts one marked block into bash's and zsh's start files, once; both shells still read them; off takes it out byte for byte, a file made for it too, and a dotfiles link stays a link", () =>
  on(async (w, c) => {
    const dot = path.join(w.home, "dotfiles", "bashrc")
    fs.mkdirSync(path.dirname(dot))
    fs.writeFileSync(dot, RC, { mode: 0o640 })
    fs.symlinkSync(dot, path.join(w.home, ".bashrc"))
    c.env.SHELL = "/bin/zsh" // no .zshrc yet: the owner's own shell gets one
    const before = everything(w.home)
    assert.match((await c.run(["shell"])).out, /isn't in/)
    assert.equal((await c.run(["shell", "on"])).code, 0)
    const once = everything(w.home)
    assert.equal((await c.run(["shell", "on"])).code, 0)
    assert.deepEqual(everything(w.home), once)
    assert.equal(fs.readFileSync(dot, "utf8").split(MARK_BEGIN).length, 2)
    assert.ok(fs.lstatSync(path.join(w.home, ".bashrc")).isSymbolicLink())
    assert.equal(spawnSync("/bin/bash", ["-n", sourcedFile(c.state)]).status, 0)
    // With the file gone the shell starts as ever.
    fs.renameSync(sourcedFile(c.state), `${sourcedFile(c.state)}.away`)
    const sh = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `. '${dot}'; echo "$EDITOR"`], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" })
    assert.deepEqual([sh.stdout, sh.stderr, sh.status], ["vi\n", "", 0])
    fs.renameSync(`${sourcedFile(c.state)}.away`, sourcedFile(c.state))

    assert.equal((await c.run(["shell", "off"])).code, 0)
    assert.deepEqual(everything(w.home), before)
    assert.equal((await c.run(["shell", "off"])).code, 0)
    // Changed by hand: left, said, exit 1.
    assert.equal((await c.run(["shell", "on"])).code, 0)
    fs.writeFileSync(dot, fs.readFileSync(dot, "utf8").replace("fi\n", "fi # mine\n"))
    const left = await c.run(["shell", "off"])
    assert.equal(left.code, 1)
    assert.match(left.err, /changed by hand/)
    assert.match(fs.readFileSync(dot, "utf8"), /# mine/)
  }))
