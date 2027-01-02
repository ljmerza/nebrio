/**
 * The names (DESIGN §9.2, §10.1; PROTOCOL §11.10): one scheme for everything of ours, and nothing that the older program on a computer goes by
 * so that neither takes the other's for its own.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { attachHeld, sayEnd } from "../src/shell/hold.ts"
import { shellFile } from "../src/shell/file.ts"
import { linesForShell } from "../src/shell/block.ts"
import { endBerths, removeDir, startFake, tempDir, it } from "./helpers.ts"

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src")

const said = (f: (err: NodeJS.WritableStream) => unknown): string => {
  let s = ""
  f({ write: (x: string) => ((s += x), true) } as unknown as NodeJS.WritableStream)
  return s
}

describe("the program's name", () => {
  let dir: string
  before(() => {
    dir = tempDir("names")
  })
  after(async () => {
    await endBerths()
    removeDir(dir)
  })

  it("nothing of ours has a name the older program goes by", () => {
    const older = [
      "nebrio.service", "io.github.ljmerza.nebrio.daemon", "nebrio-server", "nebrio-client", "Nebrio Client", "nebrio-session-start", "statusline.sh", "nebrio shared terminals",
      "# >>> nebrio", "# <<< nebrio", ".local/share/nebrio", ".local/state/nebrio", "Application Support/Nebrio", "Logs/Nebrio", "iso=1", "iso.server", "iso-",
    ]
    const files = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"))
    assert.ok(files.length > 25)
    const made = shellFile({ agents: { claude: "/a/claude", codex: "/a/codex" }, door: "/d/s.sock" }) + linesForShell("/i/shell.sh")
    for (const [name, text] of [...files.map((f) => [f, fs.readFileSync(path.join(SRC, f), "utf8")] as const), ["the shell's file and block", made] as const]) {
      for (const o of older) assert.ok(!text.includes(o), `${name}: ${o}`)
    }
  })

  it("every variable of ours that is named anywhere begins NEBRIO_, and the file for the shell names its commands", () => {
    const file = shellFile({ agents: { claude: "/a/claude", codex: "/a/codex" }, door: "/d/s.sock" })
    assert.deepEqual([...new Set(file.match(/NEBRIO_[A-Z_]+/g))].sort(), ["NEBRIO_BERTH", "NEBRIO_NODE_OPTIONS", "NEBRIO_SEALED"])
    assert.match(file, /^# .*`nebrio shell on`.*`nebrio shell off`/)
    assert.match(file, /'nebrio: this view was ended from outside, the agent wasn'\\''t\. `nebrio agents` shows it\.'/)
  })

  it("the command's own lines begin with it and name its commands", async () => {
    assert.equal(said((e) => sayEnd({ how: "left" }, "nebrio attach t-aaaaaaaaaaaa", e)), "nebrio: the agent runs on unseen. To look: nebrio attach t-aaaaaaaaaaaa\n")
    assert.equal(said((e) => sayEnd({ how: "lost" }, "nebrio attach t-aaaaaaaaaaaa", e)), "nebrio: the way to the agent broke off here, which says nothing about the agent. nebrio attach t-aaaaaaaaaaaa tries again.\n")
    assert.equal(said((e) => sayEnd({ how: "not_reached" }, "", e)), "nebrio: no such session is held now; `nebrio agents` lists them.\n")
    assert.equal(said((e) => sayEnd({ how: "ended", ended: { at: 1, why: "ended_by_request", exitCode: 0 } }, "", e)), "nebrio: this session was ended from elsewhere.\n")
    assert.equal(said((e) => sayEnd({ how: "ended", ended: { at: 1, why: "closed_unwatched" } }, "", e)), "nebrio: this session was closed: for a day nobody watched it and nothing happened in it.\n")
    let bad = ""
    const io = { stdin: process.stdin, stdout: process.stdout, stderr: { write: (s: string) => ((bad += s), true) } as unknown as NodeJS.WritableStream }
    assert.equal(await attachHeld(dir, "../x", { io }), 1)
    assert.equal(bad, "nebrio: that isn't the id of a held session; `nebrio agents` lists them.\n")
  })

  it("a berth is seen under it among the computer's processes", async () => {
    const { hello, fake } = await startFake(dir)
    assert.equal(execFileSync("/bin/ps", ["-o", "args=", "-p", String(hello.berthPid)], { encoding: "utf8" }).trim(), "nebrio-berth")
    fake.close()
  })
})
