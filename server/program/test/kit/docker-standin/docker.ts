/**
 * The stand-in Docker's own program, for the one call the server doesn't make through the Docker port: the sealed
 * session's terminal runs `docker exec -i -t -u … -w <folder> -e … <container> /opt/claude/claude <args…>`. Never the real Docker, never anything named claude.
 *
 * It finds the "container" in the stand-in's file (`--world <dir>`, put there by the launcher, since the terminal gets
 * only the environment `prepare` gave), and runs the stand-in Claude Code (`test/kit/claude-code/cli.ts`) as the
 * container would: in the folder, with the container's `~/.claude` (the run's home on this computer) as its
 * configuration folder, posting its hooks through the container's hook socket (`/run/nebrio-box/hooks.sock`, as the forwarder
 * inside does). Variables named with `-e NAME` come from this program's own environment, as with the real `docker exec`.
 * It writes down which names it got (never a value). When the container is removed, what runs in it ends, as Docker's
 * `rm -f` does. Its hooks' socket is the porch's, whose network the agent is in; what stands before Claude Code
 * in the line (giving way, no Unix sockets) is taken as it is and written down.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const argv = process.argv.slice(2)
let world = ""
if (argv[0] === "--world") {
  world = argv[1]!
  argv.splice(0, 2)
}
const fail = (s: string): never => {
  process.stderr.write(`stand-in docker: ${s}\n`)
  process.exit(125)
}
/** The agent's own sign-in with the closed box: a page, a word from the person, and the box is signed in. */
if (argv[0] === "run") {
  if (argv.slice(-3).join(" ") !== "/opt/claude/claude auth login") fail("only the agent's sign-in is run so")
  const volume = argv.find((a) => a.includes("type=volume"))?.match(/src(?:=|ource=)([^,]+)/)?.[1] ?? fail("no box")
  process.stdout.write("Open https://claude.example/oauth/authorize?code=true and paste the code here > ")
  const typed = await new Promise<string>((done) => process.stdin.once("data", (d) => done(String(d).trim())))
  const file = path.join(world, "volumes.json")
  if (typed !== "no") fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), [volume]: { ...JSON.parse(fs.readFileSync(file, "utf8"))[volume], signedIn: true } }))
  process.stdout.write("Login successful.\n")
  process.exit(typed === "no" ? 1 : 0)
}
if (argv[0] !== "exec") fail("only exec is run by the terminal")

let i = 1
let folder = "/"
const names: string[] = []
const fixed: Record<string, string> = {}
for (; i < argv.length; i++) {
  const a = argv[i]!
  if (a === "-i" || a === "-t") continue
  if (a === "-u") {
    i++
    continue
  }
  if (a === "-w") {
    folder = argv[++i]!
    continue
  }
  if (a === "-e") {
    const e = argv[++i]!
    const eq = e.indexOf("=")
    if (eq > 0) fixed[e.slice(0, eq)] = e.slice(eq + 1)
    else names.push(e)
    continue
  }
  break
}
const name = argv[i]!
const at = argv.indexOf("/opt/claude/claude", i)
if (at < 0) fail("not Claude Code's place in the container")
const before = argv.slice(i + 1, at)
let args = argv.slice(at + 1)

interface Container {
  name: string
  mounts: { src: string; dst: string; readonly: boolean; volume?: true }[]
}
const containersFile = path.join(world, "containers.json")
const containers = (): Container[] => {
  try {
    return JSON.parse(fs.readFileSync(containersFile, "utf8")) as Container[]
  } catch {
    return []
  }
}
const c = containers().find((x) => x.name === name) ?? fail(`no such container: ${name}`)
const net = containers().find((x) => x.name === `${name}-net`)
const src = (dst: string): string => [...c.mounts, ...(net?.mounts ?? [])].find((m) => m.dst === dst)?.src ?? fail(`nothing mounted at ${dst}`)
const home = `${fixed.HOME ?? "/home/sealed"}/.claude`
// With the closed box: this session's own parts lie over it, and they are all of it that a session is told apart by.
const box = c.mounts.find((m) => m.dst === home && m.volume)
/** A volume of this session's own: a folder of the stand-in's, with what is mounted over it linked to where it comes from. */
function ownVolume(name: string): string {
  const at = path.join(world, "volumes", name)
  fs.mkdirSync(at, { recursive: true, mode: 0o700 })
  for (const m of c.mounts) {
    if (!m.dst.startsWith(`${home}/`) || m.volume) continue
    const to = path.join(at, m.dst.slice(home.length + 1))
    fs.rmSync(to, { force: true })
    fs.symlinkSync(m.src, to)
  }
  return at
}
const claudeHome = box ? ownVolume(box.src) : src(home)
const sock = path.join(src("/run/nebrio-box"), "hooks.sock")

const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", CLAUDE_CONFIG_DIR: claudeHome, STANDIN_HOOK_SOCKET: sock, STANDIN_SEALED: "1" }
const managed = c.mounts.find((m) => m.dst === "/etc/claude-code/managed-settings.json")
if (managed) env.STANDIN_MANAGED = managed.src
for (const n of names) if (process.env[n] !== undefined) env[n] = process.env[n]!
fs.appendFileSync(path.join(world, "execs.jsonl"), JSON.stringify({ name, folder, before, names, given: names.filter((n) => process.env[n] !== undefined), args }) + "\n")

const inside = (a: string): string => {
  if (a.startsWith("/etc/nebrio/")) return src(a)
  return a.startsWith(`${home}/`) ? path.join(claudeHome, a.slice(home.length + 1)) : a
}
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "claude-code", "cli.ts")
// A test's own wish: the agent takes its time to begin, as on a computer that is busy.
while (fs.existsSync(path.join(world, "slow"))) {
  if (!containers().some((x) => x.name === name)) process.exit(137)
  await new Promise((done) => setTimeout(done, 20))
}
const child = spawn(process.execPath, [cli, ...args.map(inside)], { cwd: folder, env, stdio: "inherit" })
const gone = setInterval(() => {
  if (!containers().some((x) => x.name === name)) child.kill("SIGTERM")
}, 150)
child.on("exit", (code, signal) => {
  clearInterval(gone)
  process.exit(code ?? (signal ? 137 : 0))
})
for (const sig of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(sig, () => child.kill(sig))
