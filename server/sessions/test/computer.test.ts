import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { classifyProcess, linuxComputer, macComputer, macRunner, parseLsofCwd, parsePs, type MacProgram } from "../src/computer.ts"
import { SCRATCH } from "./helpers/world.ts"

test("Linux: processes, parents, start times and agents' folders from a made-up /proc", async () => {
  await mkdir(SCRATCH, { recursive: true })
  const proc = await mkdtemp(join(SCRATCH, "proc-"))
  try {
    await writeFile(join(proc, "stat"), "cpu  1 2 3\nbtime 1797000000\n")
    await mkdir(join(proc, "sys/kernel/random"), { recursive: true })
    await writeFile(join(proc, "sys/kernel/random/boot_id"), "b00t-1\n")
    const mk = async (pid: number, ppid: number, argv: string[], start: number, cwd?: string) => {
      const d = join(proc, String(pid))
      await mkdir(d)
      await writeFile(join(d, "cmdline"), argv.join("\0") + "\0")
      const fields = ["S", String(ppid), ...Array(17).fill("0"), String(start), "0"]
      await writeFile(join(d, "stat"), `${pid} (organ pump) (left) 2) ${fields.join(" ")}`)
      if (cwd) await symlink(cwd, join(d, "cwd"))
    }
    await mk(10, 1, ["/bin/bash"], 100)
    await mk(11, 10, ["node", "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js", "--resume", "quince"], 200, "/srv/orchard")
    await mk(12, 10, ["codex", "resume"], 300, "/srv/hymns")
    const c = linuxComputer({ proc })
    assert.equal(await c.bootId(), "b00t-1")
    const ps = await c.processes()
    const numbered = new Map(ps.map((p) => [p.pid, p]))
    assert.equal(numbered.size, 3)
    assert.equal(numbered.get(11)!.ppid, 10)
    assert.equal(numbered.get(11)!.start, "200")
    assert.equal(numbered.get(11)!.startedAt, 1797000000 * 1000 + 2000)
    assert.equal(numbered.get(11)!.cwd, "/srv/orchard")
    assert.equal(numbered.get(10)!.cwd, undefined) // not an agent: its folder isn't read
  } finally {
    await rm(proc, { recursive: true, force: true })
  }
})

test("macOS: ps and lsof parsed; boot from sysctl; only ps, lsof and sysctl are ever run", async () => {
  const ran: string[] = []
  const run = async (p: MacProgram, args: string[]) => {
    ran.push(p)
    if (p === "ps") return "  501     1 Mon Dec 14 18:40:55 2026     /bin/zsh -l\n  777   501 Mon Dec 14 18:41:00 2026     /Users/a/.local/share/claude/versions/2.1.345 --resume x\n"
    if (p === "lsof") return `p777\nfcwd\nn/Users/a/code/app\n`
    return "{ sec = 1797000000, usec = 0 } Mon Dec 14"
  }
  const c = macComputer(run)
  assert.equal(await c.bootId(), "mac:1797000000")
  const ps = await c.processes()
  assert.equal(ps.length, 2)
  assert.equal(ps[1].cwd, "/Users/a/code/app")
  assert.deepEqual(ran.sort(), ["lsof", "ps", "sysctl"])
  assert.deepEqual(parseLsofCwd("p1\nn/a\np2\nn/b\n"), new Map([[1, "/a"], [2, "/b"]]))
  assert.equal(parsePs("garbage\n").length, 0)
})

test("SAFETY: the real runner refuses any program but ps, lsof and sysctl (claude above all), without starting it", async () => {
  for (const p of ["/opt/claude", "claude", "codex", "sh"]) {
    await assert.rejects(macRunner(p as MacProgram, ["--version"]), /not allowed/)
  }
})

test("which processes are agents' sessions, and which are other uses", () => {
  const cases: [string[], string | null][] = [
    [["claude"], "claude_code/session"],
    [["/home/a/.local/share/claude/versions/2.1.345"], "claude_code/session"],
    [["node", "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"], "claude_code/session"],
    [["claude", "-p", "Count the pears"], "claude_code/print"],
    [["claude", "--version"], "claude_code/tool"],
    [["claude", "mcp", "list"], "claude_code/tool"],
    [["claude", "--resume", "1234"], "claude_code/session"],
    [["codex"], "codex/session"],
    [["codex", "exec", "do it"], "codex/print"],
    [["codex", "e", "do it"], "codex/print"],
    [["codex", "app-server"], "codex/tool"],
    [["claude", "remote-control"], "claude_code/tool"],
    [["claude", "--background", "tidy up"], "claude_code/tool"],
    [["codex", "resume", "01a275e4-1c35-7241-9a39-66ee066c5a05"], "codex/session"],
    [["vim", "claude.md"], null],
    [["/bin/bash"], null],
  ]
  for (const [argv, want] of cases) {
    const a = classifyProcess(argv)
    assert.equal(a ? `${a.agent}/${a.role}` : null, want, argv.join(" "))
  }
  assert.equal(classifyProcess(["claude", "--resume", "quince"])!.sessionId, "quince")
  assert.equal(classifyProcess(["codex", "resume", "01a275e4-1c35-7241-9a39-66ee066c5a05"])!.sessionId, "01a275e4-1c35-7241-9a39-66ee066c5a05")
  // An option that takes a list has every word up to the next option: none of them is what the person said.
  assert.equal(classifyProcess(["claude", "--disallowedTools", "WebSearch", "WebFetch", "--model", "opus", "prune the pears"])!.prompt, "prune the pears")
  for (const [args, prompt] of [
    [["-i", "a.png", "b.png", "-m", "gpt-5.6-luna", "Which pear is this?"], "Which pear is this?"], [["--image", "a.png", "--", "Which pear is this?"], "Which pear is this?"],
    [["-i", "a.png", "review"], undefined], [["--", "exec"], "exec"], [["exec", "-i", "a.png", "--", "Count them"], "Count them"],
  ] as [string[], string | undefined][]) assert.equal(classifyProcess(["codex", ...args])!.prompt, prompt, args.join(" "))
  assert.equal(classifyProcess(["codex", "-i", "a.png", "review"])!.role, "session")
  assert.equal(classifyProcess(["claude", "--", "prune the pears"])!.prompt, "prune the pears")
  assert.equal(classifyProcess(["claude", "--setting-sources", "user", "--disallowedTools", "WebSearch", "WebFetch"])!.prompt, undefined)
})
