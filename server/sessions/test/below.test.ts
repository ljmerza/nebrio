/** What runs below a session's own process, on made-up computers, Linux's and macOS's (DESIGN §10.31): commands, agent programs, what is left running. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { agentHere, BelowSession, isCommandShell, markOf, ProcessTree, RealPaths } from "../src/below.ts"
import { linuxComputer, macComputer, parsePs, type MacProgram, type ProcessInfo } from "../src/computer.ts"
import { SCRATCH } from "./helpers/world.ts"

const p = (pid: number, ppid: number, argv: string[] = ["sleep", "9"], start = `${pid}s`): ProcessInfo => ({ pid, ppid, argv, start })
const shell = (pid: number, ppid: number, command = "x") => p(pid, ppid, ["/bin/bash", "-c", command])
const none = () => false
const marks = (b: BelowSession) => [...b.all()].map((x) => x.p.pid).sort((a, c) => a - c)

test("a process keeps the place it was first seen in, also when its parents are gone; a number used again is another", () => {
  const b = new BelowSession()
  const all = [p(1, 0), p(10, 1, ["claude"]), shell(20, 10), p(30, 20), p(40, 30, ["codex"]), p(99, 1)]
  b.look(new ProcessTree(all), [10], none, 0)
  assert.deepEqual(marks(b), [20, 30, 40])
  assert.deepEqual(b.get("40:40s")!.above, ["30:30s", "20:20s"])
  // The shell and the one between are gone; what it starts now stands under it.
  b.look(new ProcessTree([p(1, 0), p(10, 1, ["claude"]), p(40, 1, ["codex"]), p(41, 40), p(30, 1, ["sleep"], "again")]), [10], none, 1)
  assert.deepEqual(marks(b), [40, 41])
  assert.deepEqual([b.get("40:40s")!.above, b.get("41:41s")!.above], [["30:30s", "20:20s"], ["40:40s", "30:30s", "20:20s"]])
  b.look(new ProcessTree([p(10, 1, ["claude"])]), [10], none, 2)
  assert.deepEqual(marks(b), [])
})

test("what a command left running: only once its shell is gone, only the topmost, and nothing of an MCP server's", () => {
  const b = new BelowSession()
  const claude = p(10, 1, ["claude"])
  b.look(new ProcessTree([claude, shell(20, 10, "npm run stall &"), p(30, 20, ["npm"]), p(31, 30, ["node"]), p(50, 10, ["node", "server.js"]), p(51, 50)]), [10], none, 0)
  assert.deepEqual(b.left(), [])
  b.look(new ProcessTree([claude, p(30, 1, ["npm"]), p(31, 30, ["node"]), p(51, 1)]), [10], none, 7)
  assert.deepEqual(b.left().map((x) => [x.at.p.pid, x.since]), [[30, 7]])
  b.look(new ProcessTree([claude, p(31, 1, ["node"])]), [10], none, 9)
  assert.deepEqual(b.left().map((x) => [x.at.p.pid, x.since]), [[31, 7]], "then what that one left")
})

test("below another session of the list everything is that one's", () => {
  const b = new BelowSession()
  const all = [p(10, 1, ["claude"]), shell(20, 10), p(30, 20, ["claude"]), shell(40, 30), p(41, 40)]
  b.look(new ProcessTree(all), [10], (pid) => pid === 30, 0)
  assert.deepEqual(marks(b), [20, 30])
})

test("a shell given a command, as both agents run theirs", () => {
  for (const argv of [["/bin/bash", "-c", "x"], ["bash", "-lc", "x"], ["/bin/zsh", "-l", "-c", "x"], ["sh", "-c", "x"]]) assert.ok(isCommandShell({ argv }), argv.join(" "))
  for (const argv of [["bash"], ["bash", "run.sh"], ["node", "-c", "x"], [""], []]) assert.ok(!isCommandShell({ argv }), argv.join(" "))
})

test("LISTS 3 and 5: an agent is known by its real path and its words, never by a name alone", () => {
  const at = (argv: string[], real?: string) => {
    const a = agentHere(p(1, 0, argv), real)
    return a && `${a.program} ${a.role}`
  }
  const cli = "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"
  assert.equal(at(["claude", "-p", "Build it"], "/home/a/.local/share/claude/versions/2.1.345"), "claude_code print")
  assert.equal(at(["node", "/usr/bin/claude", "-p", "x"], cli), "claude_code print")
  assert.equal(at(["codex", "exec", "x"], "/opt/x/@openai/codex/bin/codex.js"), "codex print")
  assert.equal(at(["codex", "app-server"], "/usr/local/bin/codex"), "codex tool")
  assert.equal(at(["claude", "mcp", "list"], cli), "claude_code tool")
  // Another program of that name, and one that calls itself something else.
  assert.equal(at(["claude", "-p", "x"], "/usr/bin/sleep"), undefined)
  assert.equal(at(["worker", "-p", "x"], "/home/a/.local/share/claude/versions/2.1.345"), "claude_code print")
  // Its path can't be read: its arguments tell.
  assert.equal(at(["claude", "-p", "x"]), "claude_code print")
  assert.equal(at(["vim", "claude"]), undefined)
  // Copilot is GitHub's by its place only.
  for (const real of ["/opt/homebrew/Caskroom/copilot-cli/1.0.2/copilot", "/opt/homebrew/Caskroom/copilot-cli@prerelease/1.0/copilot", "/usr/lib/node_modules/@github/copilot/npm-loader.js", "/x/node_modules/@github/copilot-linux-x64/copilot"]) {
    assert.equal(at(["copilot", "-p", "x"], real), "copilot session", real)
    assert.equal(at(["copilot", "--version"], real), "copilot tool", real)
  }
  for (const real of ["/usr/local/bin/copilot", "/home/a/.config/Code/User/globalStorage/github.copilot-chat/copilotCli/copilot"]) assert.equal(at(["copilot", "-p", "x"], real), undefined, real)
  // The id of a copy is the old conversation's; the words it was started with.
  assert.equal(agentHere(p(1, 0, ["claude", "--resume", "quince", "--fork-session"]), undefined)!.sessionId, undefined)
  assert.equal(agentHere(p(1, 0, ["claude", "-p", "Build the organ part", "--session-id", "quince"]), undefined)!.sessionId, "quince")
  assert.equal(agentHere(p(1, 0, ["claude", "-p", "Build the organ part"]), undefined)!.prompt, "Build the organ part")
  assert.equal(agentHere(p(1, 0, ["codex", "exec", "--json", "Build the choir part"]), undefined)!.prompt, "Build the choir part")
})

test("Linux: the program behind every link, a runtime's script, one that an update took away under it, and one that isn't ours to read", async () => {
  await mkdir(SCRATCH, { recursive: true })
  const root = await mkdtemp(join(SCRATCH, "below-"))
  try {
    const proc = join(root, "proc")
    const pkg = join(root, "lib/@anthropic-ai/claude-code")
    await mkdir(pkg, { recursive: true })
    await mkdir(join(root, "bin"))
    await writeFile(join(pkg, "cli.js"), "")
    await symlink(join(pkg, "cli.js"), join(root, "bin/claude"))
    const mk = async (pid: number, argv: string[], exe?: string, cwd?: string): Promise<ProcessInfo> => {
      await mkdir(join(proc, `${pid}`), { recursive: true })
      if (exe) await symlink(exe, join(proc, `${pid}`, "exe"))
      if (cwd) await symlink(cwd, join(proc, `${pid}`, "cwd"))
      return p(pid, 1, argv)
    }
    const all = [
      await mk(11, ["node", "--no-warnings", join(root, "bin/claude"), "-p", "x"], "/usr/bin/node"),
      await mk(12, ["node", "./bin/claude"], "/usr/bin/node", root),
      await mk(13, ["claude"], "/home/a/.local/share/claude/versions/2.1.340 (deleted)"),
      await mk(14, ["claude"]),
      await mk(15, ["node", "-e", "1"], "/usr/bin/node"),
    ]
    const got = await linuxComputer({ proc }).programs!(all)
    assert.deepEqual([...got].sort((a, b) => a[0] - b[0]), [[11, join(pkg, "cli.js")], [12, join(pkg, "cli.js")], [13, "/home/a/.local/share/claude/versions/2.1.340"], ...(got.has(15) ? [[15, got.get(15)!] as [number, string]] : [])])
    assert.ok(!got.has(14) && agentHere(all[4], got.get(15)) === undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("macOS: ps gives the program's own path, blanks in it and all; a bare name tells nothing", async () => {
  const ran: string[][] = []
  const run = async (program: MacProgram, args: string[]) => {
    ran.push([program, ...args])
    return "  777 /Users/a b/.local/share/claude/versions/2.1.345\n  778 claude\n  779 /bin/zsh\n"
  }
  const list = parsePs(["  777   501 Mon Dec 14 18:41:00 2026     claude -p Build it", "  778   501 Mon Dec 14 18:41:00 2026     claude", "  779     1 Mon Dec 14 18:41:00 2026     /bin/zsh -c x"].join("\n"))
  const got = await macComputer(run).programs!(list)
  assert.deepEqual([...got], [[777, "/Users/a b/.local/share/claude/versions/2.1.345"], [779, "/bin/zsh"]])
  assert.deepEqual(ran, [["ps", "-ww", "-o", "pid=,comm=", "-p", "777,778,779"]])
  assert.ok(list[0].oneLine)
  assert.deepEqual((await macComputer(run).programs!([])).size, 0)
  assert.equal(ran.length, 1)
})

test("each program's path is read once in its life; that it can't be read costs only that", async () => {
  let reads = 0
  const said: unknown[] = []
  const paths = new RealPaths({ processes: async () => [], bootId: async () => "b", programs: async (of) => (reads++, new Map(of.map((x) => [x.pid, `/bin/${x.pid}`]))) }, (x) => void said.push(x))
  const all = [p(1, 0), p(2, 1)]
  await paths.read(all, new ProcessTree(all))
  await paths.read(all, new ProcessTree(all))
  assert.deepEqual([reads, paths.of(all[1])], [1, "/bin/2"])
  await paths.read([], new ProcessTree([all[0]]))
  assert.equal(paths.of(all[1]), undefined)
  const broken = new RealPaths({ processes: async () => [], bootId: async () => "b", programs: async () => Promise.reject(new TypeError("/secret/path")) }, (x) => void said.push(x))
  await broken.read(all, new ProcessTree(all))
  assert.deepEqual(said, [{ kind: "scan_failed", what: "programs", errorName: "TypeError" }])
  assert.equal(markOf(all[0]), "1:1s")
})
