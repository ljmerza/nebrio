/** `nebrio agents` and `nebrio attach <id>` (PROTOCOL §10.7): real berths, and a real terminal for the view. */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { AGENTS_HELP, sayAgents } from "../src/cli.ts"
import { socketPath } from "../src/folder.ts"
import { alive, it, endBerths, removeDir, tempDir, until } from "./helpers.ts"
import { program } from "./phone.ts"
import { Window } from "./window.ts"

const ATTACH = path.join(path.dirname(fileURLToPath(import.meta.url)), "attach-child.ts")
const F9 = "\x1b[20~"

describe("the commands for held sessions", () => {
  let dir: string
  const windows: Window[] = []
  before(() => {
    dir = tempDir("cmd")
  })
  after(async () => {
    for (const w of windows) w.dispose()
    await endBerths()
    removeDir(dir)
  })
  const attach = (id: string, o = {}): Window => {
    const w = new Window(process.execPath, [ATTACH, dir, id], { TERM: "xterm-256color", PATH: "" }, { cols: 80, rows: 24, ...o })
    windows.push(w)
    return w
  }
  const agents = async (): Promise<{ code: number; said: string[] }> => {
    let s = ""
    const code = await sayAgents(dir, { write: (x: string) => (s += x) })
    assert.ok(s.endsWith("\n"))
    return { code, said: s.trimEnd().split("\n") }
  }

  it("lists the sessions held for the owner's shell, one line each, and how to see one; those an app started aren't among them", async () => {
    assert.deepEqual(await agents(), { code: 0, said: ["nebrio: no agent session is held for your shell now."] })
    const folder = path.join(dir, "a \u202efolder")
    fs.mkdirSync(folder)
    const mine = await program(dir, { origin: "owner_shell", folder })
    const apps = await program(dir, { origin: "app" })
    const list = await agents()
    assert.equal(list.code, 0)
    assert.deepEqual(list.said, [
      `nebrio: ${mine.hello.id}  Claude Code  running  ${path.join(dir, "a ⟨U+202E⟩folder")}`,
      "nebrio: `nebrio attach <id>` shows one here. F9 gives you your shell back; that doesn't stop the agent.",
    ])
    const w = attach(mine.hello.id)
    await until(async () => (await agents()).said[0]!.includes("  on 1 screen  "), 30_000, "the screen to be counted")
    w.type(F9)
    await w.exit
    mine.close()
    apps.close()
  })

  it("the help says how to leave", () => {
    assert.ok(AGENTS_HELP.some((l) => l.startsWith("nebrio agents ")))
    assert.ok(AGENTS_HELP.some((l) => l.startsWith("nebrio attach <id> ") && l.endsWith("F9 gives you your shell back; that doesn't stop the agent.")))
  })

  it("shows a session with a first line that says how to leave; F9 leaves it running, with 0", async () => {
    const p = await program(dir, { origin: "owner_shell" })
    await p.write("\x1b[2J\x1b[Hthe agent's own words")
    const w = attach(p.hello.id)
    const text = await w.shows(/F9 gives you your shell back; that doesn't stop the agent/)
    assert.match(text, /^the agent's own words/, "nothing of the agent's is covered")
    assert.match(text, /^nebrio: F9 gives/m)
    w.type(F9)
    assert.equal((await w.exit).exitCode, 0)
    assert.match(await w.text(), new RegExp(`^nebrio: the agent runs on unseen\\. To look: nebrio attach ${p.hello.id}$`, "m"))
    assert.ok(alive(p.hello.pid))
    assert.ok(!p.fake.events.some((e) => e.hex), "the agent got no key of it")
    p.close()
  })

  it("a view whose berth is killed says that the connection is lost, with 1; one that isn't there, with 1", async () => {
    const p = await program(dir, { origin: "owner_shell" })
    const w = attach(p.hello.id)
    await w.shows(/F9 gives/)
    process.kill(p.hello.berthPid, "SIGKILL")
    assert.equal((await w.exit).exitCode, 1)
    assert.match(await w.text(), /^nebrio: the way to the agent broke off here, which says nothing about the agent\./m)
    p.close()
    const none = attach("t-aaaaaaaaaaaa")
    assert.equal((await none.exit).exitCode, 1)
    assert.match(await none.text(), /^nebrio: no such session is held now; `nebrio agents` lists them\.$/m)
    fs.rmSync(socketPath(dir, p.hello.id), { force: true })
  })

  it("a session that ends while it is shown ends the view with 0", async () => {
    const p = await program(dir, { origin: "owner_shell" })
    const w = attach(p.hello.id)
    await w.shows(/F9 gives/)
    p.fake.send({ do: "exit", code: 7 })
    assert.equal((await w.exit).exitCode, 0, "the view did what it was asked; the agent's own code is its shell's")
    p.close()
  })
})
