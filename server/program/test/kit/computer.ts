/**
 * A made-up computer for the owner's commands: a throwaway home folder, an unpacked release, and a service manager that starts this program's
 * server in the test's own process. Nothing of the real computer is asked or run.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { runCli } from "../../src/cli.ts"
import type { Host } from "../../src/host.ts"
import { usualState, below, whileRunning } from "../../src/whereabouts.ts"
import type { RunningServer, ServerOptions } from "../../src/server.ts"
import { servicePath } from "../../src/service.ts"
import { fakeIo, type FakeIo, type More, type Ran } from "./cli-io.ts"
import { startTestServer, type World } from "./scratch.ts"

export type Shape = "container" | "linux" | "mac" | "no_manager"

export interface Computer {
  host: Host
  shape: Shape
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  state: string
  /** What programs were run, in order. */
  told: string[]
  server(): RunningServer | null
  /** The older program to the service manager, to its own `nb ls` (null: it fails) and to Docker (`docker`: containers that run, volumes). */
  older: { running: boolean; enabled: boolean; sessions: string | null; containers: string[]; volumes: string[]; mark: string }
  /** A program's call that fails. */
  fails: { when?: (told: string) => boolean }
  /** What the system says of this user staying on after they signed out. */
  lingers: { is: "no" | "yes" | null }
  /** The folders of programs that start and never answer. */
  dead: Set<string>
  begin(args: string[], more?: More): { io: FakeIo; done: Promise<number> }
  /** Runs `nebrio <args>` as the owner. */
  run(args: string[], more?: More): Promise<Ran>
  stop(): Promise<void>
}

/** An unpacked release: the launcher, the version, and a few files of each kind (a link among them). */
export function unpackedRelease(w: World, version: string): string {
  const dir = path.join(w.dir, `unpacked-${version}`, "nebrio-host")
  fs.mkdirSync(path.join(dir, "src"), { recursive: true })
  fs.writeFileSync(path.join(dir, "version.json"), `${JSON.stringify({ version })}\n`)
  fs.writeFileSync(path.join(dir, "nebrio"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  fs.writeFileSync(path.join(dir, "NOTICES"), "A made-up package 1.2.3, MIT\n")
  fs.writeFileSync(path.join(dir, "src", "main.ts"), "// the program\n")
  fs.symlinkSync("src", path.join(dir, "linked"))
  return dir
}

const HOST_SERVICES = ["nebrio-host-beside.service", "nebrio-host.service", "io.github.ljmerza.nebrio.host"]

export function madeUpComputer(w: World, o: { shape?: Shape; /** The server beside another Nebrio. */ beside?: boolean; programFolder?: string; version?: string; env?: NodeJS.ProcessEnv; server?: Partial<ServerOptions>; host?: Partial<Host> } = {}): Computer {
  const shape = o.shape ?? "linux"
  const platform = shape === "mac" ? "darwin" : "linux"
  const env: NodeJS.ProcessEnv = { ...w.env, ...o.env }
  if (shape === "mac") for (const k of ["XDG_STATE_HOME", "XDG_RUNTIME_DIR"]) delete env[k]
  const state = o.beside ? usualState({ platform, home: w.home, env }, true) : shape === "mac" ? path.join(w.home, "Library", "Application Support", "nebrio-host", "state") : w.state
  const runtime = whileRunning(state, { platform, home: w.home, env })
  const version = o.version ?? "1.0.0"
  const told: string[] = []
  const dead = new Set<string>()
  const olderData = shape === "mac" ? path.join(w.home, "Library", "Application Support", "Nebrio") : path.join(w.home, ".local", "share", "nebrio")
  const older: Computer["older"] = { running: false, enabled: false, sessions: null, containers: [], volumes: [], mark: createHash("sha256").update(olderData).digest("hex").slice(0, 10) }
  const fails: Computer["fails"] = {}
  const lingers: Computer["lingers"] = { is: "no" }
  let server: RunningServer | null = null
  let enabled = false
  /** The program at this place runs as it is there: its folder's own version. One whose folder is in `dead` starts and shows no life. */
  const start = async (launcher?: string): Promise<void> => {
    const programFolder = launcher === undefined ? undefined : path.dirname(fs.realpathSync(launcher))
    if (programFolder !== undefined && dead.has(programFolder)) return
    const its = programFolder === undefined ? version : (JSON.parse(fs.readFileSync(path.join(programFolder, "version.json"), "utf8")) as { version: string }).version
    if (server) return
    const s = await startTestServer(w, { state, runtime, platform, env, version: its, ...(programFolder !== undefined ? { programFolder } : {}), ...o.server })
    server = s
    // One that was told to stop, by `nebrio stop`, isn't there any more.
    void s.stopped.then(() => {
      if (server === s) server = null
    })
  }
  /** What the service's file runs now. */
  const launched = (): string | undefined => {
    const text = fs.readFileSync(servicePath({ platform, home: w.home, beside: o.beside === true }), "utf8")
    return (platform === "darwin" ? /<string>([^<]*\/nebrio)<\/string>/ : /^ExecStart="?(.*\/nebrio)"? run$/m).exec(text)?.[1]
  }
  const stop = async (): Promise<void> => {
    const s = server
    server = null
    await s?.stop()
  }
  const agent = path.join(w.dir, "agents", "cc")
  fs.mkdirSync(path.dirname(agent), { recursive: true })
  fs.writeFileSync(agent, "#!/bin/sh\nexit 0\n", { mode: 0o755 })

  const systemctl = async (args: string[]): Promise<{ code: number; out: string }> => {
    const [verb, ...rest] = args.filter((a) => !a.startsWith("--"))
    if (verb === "show" || verb === "daemon-reload") return { code: 0, out: "" }
    const its = rest[0] === "nebrio.service"
    if (!its && !HOST_SERVICES.includes(rest[0]!)) return { code: 1, out: `Unit ${rest[0]} not found.` }
    const runs = its ? older.running : server !== null
    if (verb === "is-active") return { code: runs ? 0 : 3, out: runs ? "active\n" : "inactive\n" }
    if (verb === "is-enabled") return { code: (its ? older.enabled : enabled) ? 0 : 1, out: (its ? older.enabled : enabled) ? "enabled\n" : "disabled\n" }
    if (!fs.existsSync(path.join(w.home, ".config", "systemd", "user", rest[0]!))) return { code: 5, out: `Unit ${rest[0]} not found.` }
    const now = args.includes("--now")
    if (its) {
      if (verb === "start") older.running = true
      if (verb === "stop") older.running = false
      if (verb === "enable" || verb === "disable") older.enabled = verb === "enable"
      return { code: 0, out: "" }
    }
    if (verb === "enable" || verb === "disable") enabled = verb === "enable"
    if (verb === "stop" || verb === "restart" || (verb === "disable" && now)) await stop()
    if (verb === "start" || verb === "restart" || (verb === "enable" && now)) await start(launched())
    return { code: 0, out: "" }
  }
  const launchctl = async (args: string[]): Promise<{ code: number; out: string }> => {
    const [verb] = args
    const target = args.at(-1)!
    if (verb === "bootstrap") {
      if (!fs.existsSync(target)) return { code: 5, out: "Bootstrap failed: 5: Input/output error" }
      if (target.endsWith("nebrio.daemon.plist")) older.running = older.enabled = true
      else {
        enabled = true
        await start(launched())
      }
      return { code: 0, out: "" }
    }
    const its = target.endsWith("/io.github.ljmerza.nebrio.daemon")
    if (!(its ? older.enabled : enabled)) return { code: 3, out: "Could not find service" }
    if (verb === "print") return { code: 0, out: `state = ${(its ? older.running : server) ? "running" : "not running"}\n` }
    if (verb === "bootout") {
      if (its) older.running = older.enabled = false
      else {
        enabled = false
        await stop()
      }
    }
    if (verb === "kickstart") {
      if (its) older.running = true
      else {
        if (args.includes("-k")) await stop()
        await start(launched())
      }
    }
    return { code: 0, out: "" }
  }
  const docker = (args: string[]): { code: number; out: string } => {
    if (args[0] === "stop" || args[0] === "start") return { code: 0, out: "" }
    const its = args.includes("label=iso=1") && args.includes(`label=iso.server=${older.mark}`)
    const names = args[0] === "ps" ? older.containers : args[0] === "volume" ? older.volumes : []
    return { code: 0, out: its ? names.map((n) => `${n}\n`).join("") : "" }
  }
  const run = async (program: string, args: string[]): Promise<{ code: number | null; out: string }> => {
    const line = [program, ...args].join(" ")
    told.push(line)
    if (fails.when?.(line)) return { code: 1, out: "Failed to connect to bus." }
    if (program === "systemctl") return shape === "linux" ? systemctl(args) : { code: 1, out: "Failed to connect to bus." }
    if (program === "loginctl") return lingers.is === null ? { code: 1, out: "Failed to look up user." } : { code: 0, out: `Linger=${lingers.is}\n` }
    if (program === "launchctl") return launchctl(args)
    if (program === "docker") return docker(args)
    if (program.startsWith(`${path.join(w.home, ".local", "bin")}/`) && args[0] === "ls") return older.sessions === null ? { code: 1, out: "" } : { code: 0, out: older.sessions }
    throw new Error(`the made-up computer has no ${line}`)
  }

  const root = path.join(w.dir, "root")
  const host: Host = {
    programFolder: o.programFolder ?? unpackedRelease(w, version),
    version,
    node: process.execPath,
    service: (program) => ({ platform, home: w.home, program, pathVar: env.PATH ?? "", env: { NEBRIO_SERVICE: "1" }, uid: 1000, inContainer: shape === "container", run }),
    startAlone: ([launcher]) => {
      void start(launcher)
      return () => void stop()
    },
    portFree: async () => true,
    portHolder: async () => null,
    agents: () => ({ claude: { found: true, path: agent, looked: [], how: "path" }, codex: { found: false, looked: [], how: "searched" } }),
    docker: async () => ({ state: "missing" }),
    newest: async () => ({ kind: "version", version }),
    processes: async () => ({ state: "fine", says: "What runs below a session can be seen." }),
    clock: async () => ({ offMs: 40 }),
    freeBytes: () => 200 * 1024 ** 3,
    addresses: () => ["192.168.214.10"],
    now: () => Date.now(),
    older: { run, root, heldPorts: async (ports) => (older.running ? ports.filter((p) => p >= 47321 && p <= 47323) : []) },
    ...o.host,
  }
  const begin: Computer["begin"] = (args, more = {}) => {
    const io = fakeIo({ env, home: w.home }, { host, platform, ...more })
    return { io, done: runCli(args, io.io) }
  }
  return {
    host, shape, platform, env, state, told, older, fails, lingers, dead, begin, stop,
    server: () => server,
    async run(args, more) {
      const b = begin(args, more)
      const code = await b.done
      return { code, out: b.io.out(), err: b.io.err(), asked: b.io.asked }
    },
  }
}

export const socketsOf = (c: Computer, w: World) => below(c.state, whileRunning(c.state, { platform: c.platform, home: w.home, env: c.env }))

// ---- the older program, as it is known --------------------------------------------------------------------------------

export interface OlderPut {
  data: string
  logs: string
  settings: string
  service: string
  rc: string
  bin: string
}

export const olderHook = (): Record<string, unknown> => ({ hooks: [{ type: "http", url: "http://127.0.0.1:47321/hooks", timeout: 10 }] })
export const olderStart = (data: string): Record<string, unknown> => ({ hooks: [{ type: "command", command: `"${data}/bin/nebrio-session-start.sh"` }] })
export const olderBlock = (data: string): string => `# >>> nebrio shared terminals >>>\nif [ -r "${data}/shell.sh" ]; then . "${data}/shell.sh"; fi\n# <<< nebrio shared terminals <<<\n`
export const OWN_STATUS = "~/bin/my-status --short"

/** Puts the older program into a throwaway home, between things of the person's own. In a container it has no service. */
export function putOlder(w: World, c: Computer, o: { settings?: string; sessions?: string | null } = {}): OlderPut {
  const mac = c.shape === "mac"
  const data = mac ? path.join(w.home, "Library", "Application Support", "Nebrio") : path.join(w.home, ".local", "share", "nebrio")
  const logs = mac ? path.join(w.home, "Library", "Logs", "Nebrio") : path.join(c.env.XDG_STATE_HOME!, "nebrio")
  const service = mac ? path.join(w.home, "Library", "LaunchAgents", "io.github.ljmerza.nebrio.daemon.plist") : path.join(w.home, ".config", "systemd", "user", "nebrio.service")
  const bin = path.join(w.home, ".local", "bin")
  for (const d of [path.join(data, "bin"), logs, path.dirname(service), bin]) fs.mkdirSync(d, { recursive: true })
  for (const f of ["nebrio-session-start.sh", "statusline.sh"]) fs.writeFileSync(path.join(data, "bin", f), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  fs.writeFileSync(path.join(data, "devices.json"), '{"devices":["made up"]}\n', { mode: 0o600 })
  if (c.shape === "linux") fs.writeFileSync(service, `[Unit]\nDescription=Nebrio\n\n[Service]\nExecStart=${data}/versions/2.9.4/nebrio serve\nRestart=always\n\n[Install]\nWantedBy=default.target\n`, { mode: 0o640 })
  if (mac) fs.writeFileSync(service, `<?xml version="1.0"?>\n<plist version="1.0"><dict><key>Label</key><string>io.github.ljmerza.nebrio.daemon</string><key>ProgramArguments</key><array><string>${data}/versions/2.9.4/nebrio</string></array></dict></plist>\n`)
  const settings = path.join(w.claudeConfigDir, "settings.json")
  // Written by hand in part: odd spaces and order, which stay as they are.
  fs.writeFileSync(settings, o.settings ?? `{\n    "model": "opus",\n  "hooks": ${JSON.stringify({ PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "~/bin/my-own-check" }] }, olderHook()], Stop: [olderHook()], SessionStart: [olderStart(data)] }, null, 3)},\n  "statusLine": { "type": "command", "command": ${JSON.stringify(`"${data}/bin/statusline.sh" --then ${Buffer.from(OWN_STATUS).toString("base64")}`)}, "padding": 0 },\n  "env":   {"MINE": "1"}\n}\n`, { mode: 0o644 })
  const rc = path.join(w.home, mac ? ".zshrc" : ".bashrc")
  fs.writeFileSync(rc, `# my own\nalias ll='ls -l'\n\n${olderBlock(data)}\nexport EDITOR=vi`, { mode: 0o600 })
  fs.writeFileSync(path.join(bin, "nebrio"), "#!/bin/sh\n# made up\nexit 0\n", { mode: 0o755 })
  fs.symlinkSync("nebrio", path.join(bin, "nb"))
  const runs = c.shape === "linux" || mac
  Object.assign(c.older, { running: runs, enabled: runs, sessions: o.sessions === undefined ? null : o.sessions })
  return { data, logs, settings, service, rc, bin }
}

/** Every file, folder and link below a folder with what it holds and its rights, to see that nothing changed. */
export function everything(dir: string, skip: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {}
  const go = (rel: string): void => {
    for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
      const r = path.join(rel, name)
      if (skip(r)) continue
      const p = path.join(dir, r)
      const s = fs.lstatSync(p)
      const mode = (s.mode & 0o777).toString(8)
      if (s.isSymbolicLink()) out[r] = `link ${fs.readlinkSync(p)}`
      else if (s.isDirectory()) {
        out[r] = `folder ${mode}`
        go(r)
      } else if (s.isFile()) out[r] = `${mode} ${fs.readFileSync(p).toString("base64")}`
    }
  }
  go("")
  return out
}
