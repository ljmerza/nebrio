/** `nebrio pair` and `nb` at a terminal, through the running server (PROTOCOL §2.2, §11.10). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import * as pty from "node-pty"
import { listHeld } from "../../terminals/src/index.ts"
import { writeCli } from "../../codec/src/index.ts"
import { SEALED_GUIDE } from "../src/agent-note.ts"
import { runCli } from "../src/cli.ts"
import { EXIT } from "../src/numbers.ts"
import { startServer } from "../src/server.ts"
import { fakeIo, run, type FakeIo } from "./kit/cli-io.ts"
import { madeUpComputer } from "./kit/computer.ts"
import { ownKey, pair } from "./kit/device.ts"
import { askYes, pairedAndLive, until, wayInPort } from "./kit/flow.ts"
import { claudeStandIn, endAllTerminals, makeWorld, serverOptions, standInProcesses, type World } from "./kit/scratch.ts"
import { SIZE_START } from "../../terminals/src/numbers.ts"

const LINK = /(nebrio:\/\/\S+|https?:\/\/\S+#\S+)/
/** `nebrio pair`, still running, with its display's text. */
function display(w: World, ...args: string[]): { t: FakeIo; done: Promise<number>; link: () => Promise<string> } {
  const t = fakeIo(w)
  const done = runCli(["pair", ...args], t.io)
  return { t, done, link: () => until(() => LINK.exec(t.out())?.[1], "the code's link") }
}
/** The objects `--json` printed, one after another. */
const objects = (out: string): any[] => (out.trim() ? out.trim().split(/\n(?=\{)/).map((o) => JSON.parse(o)) : [])

test("nebrio pair says that a device has paired; --json gives the same lines", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w))
  assert.ok(r.ok)
  const s = r.server
  try {
    const a = display(w)
    const link = await a.link()
    assert.doesNotMatch(a.t.out(), /no longer works|paired:/)
    await pair(wayInPort(s), link, "Orchard Phone")
    assert.equal(await a.done, EXIT.ok)
    assert.match(a.t.out(), new RegExp(`paired: Orchard Phone \\(Larkspur L2\\)\\.`))
    assert.equal(a.t.err(), "")

    const j = display(w, "--json")
    const jl = String((await until(() => objects(j.t.out())[0], "the first object")).link)
    const jp = await pair(wayInPort(s), jl, "Choir Phone")
    assert.equal(await j.done, EXIT.ok)
    const lines = objects(j.t.out())
    assert.deepEqual(lines.map((l) => l.kind), ["code", "paired"])
    assert.equal(lines[1].name, "Choir Phone")
    assert.equal(lines[1].deviceId, jp.deviceId)
  } finally {
    await s.stop()
    w.done()
  }
})

test("nebrio pair says why a code is over, in plain words for each: another display took over, pairing was stopped; a device that pairs again is the same one or takes the old one's place", async () => {
  const w = makeWorld()
  const r = await startServer(serverOptions(w))
  assert.ok(r.ok)
  const s = r.server
  try {
    // another_display: a second `nebrio pair` while the first's code is unused.
    const one = display(w)
    await one.link()
    const two = display(w, "--json")
    assert.equal(await one.done, EXIT.failed)
    assert.match(one.t.out(), /Another pairing command shows a newer code, so this one no longer works\. Use the newer one\./)
    await until(() => objects(two.t.out())[0]?.kind === "code", "the second display")

    // stopped: the way in turned off at the computer (the --json display says because).
    assert.equal((await run(w, ["way-in", "off"])).code, EXIT.ok)
    assert.equal(await two.done, EXIT.failed)
    const over = objects(two.t.out()).at(-1)
    assert.equal(over.kind, "code_over")
    assert.equal(over.because, "stopped")
    assert.equal((await run(w, ["way-in", "on"])).code, EXIT.ok)

    // The same key: the same device, and nothing takes anything's place.
    const own = ownKey()
    const ids: string[] = []
    for (const [again, name] of [[own, "Garden Tablet"], [own, "Shed Tablet"], [ownKey(), "Barn Tablet"]] as const) {
      const d = display(w)
      ids.push((await pair(wayInPort(s), await d.link(), name, { appMark: "app-6a7264696e303031", own: again })).deviceId)
      assert.equal(await d.done, EXIT.ok)
      assert.match(d.t.out(), new RegExp(`paired: ${name} \\(Larkspur L2\\)\\.${name === "Barn Tablet" ? " It takes the place of Shed Tablet\\." : "\n"}`))
    }
    assert.equal(ids[0], ids[1])
    assert.notEqual(ids[1], ids[2])

    // Ctrl+C: the code ends with its display.
    const five = display(w)
    const late = await five.link()
    five.t.end()
    assert.equal(await five.done, EXIT.ok)
    assert.match(five.t.out(), /the code is ended\.\n$/)
    await assert.rejects(pair(wayInPort(s), late, "Desk Phone"), /410|409/)
  } finally {
    await s.stop()
    w.done()
  }
})

test("nb: alone it lists the sessions held for the owner's shell, with their names; with one's id or name it puts that on this screen; with anything else it is nebrio", async () => {
  const w = makeWorld()
  const cc = claudeStandIn(w)
  const c = madeUpComputer(w)
  const env = { HOME: w.home, PATH: path.join(w.dir, "nowhere"), TERM: "xterm-256color", CLAUDE_CONFIG_DIR: w.claudeConfigDir, PS1: "ready> " }
  const host = { ...c.host, agents: () => ({ claude: { found: true as const, path: cc.command, looked: [], how: "path" as const }, codex: { found: false as const, looked: [], how: "searched" as const } }) }
  const shells: pty.IPty[] = []
  let stop = async (): Promise<unknown> => undefined
  try {
    const r = await startServer(serverOptions(w, { programs: { claude: cc, codex: null }, computer: standInProcesses() }))
    assert.ok(r.ok)
    const s = r.server
    stop = () => s.stop()
    const { live } = await pairedAndLive(s)
    assert.match((await c.run(["nb"], { host })).out, /no session is held for your shell now/)
    fs.writeFileSync(path.join(w.home, ".bashrc"), "PS1='ready> '\n")
    assert.equal((await c.run(["shell", "on"], { host })).code, 0)
    const ids: string[] = []
    for (const n of ["one", "two"]) {
      const folder = path.join(w.home, "projects", n)
      fs.mkdirSync(folder)
      let seen = ""
      const p = pty.spawn("/bin/bash", ["--noprofile", "-i"], { cwd: folder, env, ...SIZE_START })
      shells.push(p)
      p.onData((d) => void (seen += d))
      await until(() => seen.includes("ready> "), "the shell")
      p.write("claude\r")
      ids.push(await until(() => s.watcher.list().find((k) => k.summary.project.folder === folder && k.terminalId)?.id, `the session: ${seen}`, 30_000))
    }
    // One a device started: held too, and not the owner's shell's.
    const third = path.join(w.home, "projects", "three")
    fs.mkdirSync(third)
    assert.ok((await askYes(live, "session.start", { folder: third, agent: "claude_code", caution: "ask" }, 60_000)).ok)
    // Its first message makes its conversation's file.
    for (const [n, id] of ids.entries()) {
      const sent = await live.ask("message.send", { sessionId: id, messageId: `m-${n}`, text: "hello", attachments: [] }, 30_000)
      assert.ok(sent.ok, JSON.stringify(sent))
      await until(() => s.watcher.get(id)?.at?.path, "its conversation")
    }
    const name = async (id: string, to: string): Promise<void> => {
      // As the agent itself writes a name typed with its own command.
      fs.appendFileSync(s.watcher.get(id)!.at!.path, `${JSON.stringify({ type: "custom-title", customTitle: to, sessionId: id })}\n`)
      await until(() => s.watcher.get(id)?.summary.name?.text.text === to, `the name ${to}`, 30_000)
    }
    await name(ids[0]!, "Fix the pump")
    const held = (await listHeld(s.lies.terminals)).filter((h) => h.origin === "owner_shell")
    assert.equal(held.length, 2)
    const tid = (n: string): string => held.find((h) => h.folder.endsWith(n))!.id

    const list = await c.run(["nb"], { host })
    assert.equal(list.code, 0)
    assert.match(list.out, new RegExp(`^${tid("one")}  Fix the pump  Claude Code  .*one`, "m"))
    assert.ok(!list.out.includes("three"))
    const j = JSON.parse((await c.run(["nb", "--json"], { host })).out)
    assert.deepEqual(j.agents.map((a: any) => a.id).sort(), held.map((h) => h.id).sort())

    const attached: string[] = []
    const screen = { host, tty: true, attach: async (_dir: string, id: string) => (attached.push(id), 7) }
    for (const w_ of [tid("one"), "Fix the pump", "fix the PUMP", ids[0]!]) assert.equal((await c.run(["nb", w_], screen)).code, 7, w_)
    assert.deepEqual(attached, Array(4).fill(tid("one")))
    const none = await c.run(["nb", "Fix the roof"], screen)
    assert.equal(none.code, 1)
    assert.match(none.err, /neither a command nor a session/)
    const noScreen = await c.run(["nb", "Fix the pump", "--json"], { host })
    assert.equal(noScreen.code, 1)
    writeCli("cli.refused", JSON.parse(noScreen.out))
    await name(ids[1]!, "Fix the pump")
    const two = await c.run(["nb", "Fix the pump"], screen)
    assert.equal(two.code, 1)
    assert.ok(two.err.includes(tid("one")) && two.err.includes(tid("two")), "which ones, by their ids")
    // One called like a command: the command is what it means; its id still reaches it.
    await name(ids[1]!, "status")
    assert.match((await c.run(["nb", "status"], screen)).out, /runs on/)
    assert.equal((await c.run(["nb", tid("two")], screen)).code, 7)
    assert.equal((await c.run(["nb", "devices", "--json"], { host })).code, 0)
    assert.equal((await c.run(["nb", "sealed", "guide"], { host })).out, SEALED_GUIDE)
    assert.match((await c.run(["nb", "--help"], { host })).out, /nb <id or name>/)
    live.close()
  } finally {
    for (const p of shells) p.kill()
    await stop()
    await c.stop()
    await endAllTerminals(w.state)
    w.done()
  }
})
