/**
 * The real server of the tree this app lies in for the test bed: `startServer`, as `nebrio run` calls it, on a throwaway home, at ports the system picks, with every
 * program outside it named here: the tree's own fake agents, container program, recogniser, maker, release place and Copilot. Nothing is looked for on
 * this computer: no login shell, no PATH but a folder of links of our own, no Docker, no network but loopback.
 *
 * Its settings are its one argument, as JSON (`Asked`). Orders come in a line of JSON each, `{ id, do, … }`; each is answered with `{ id, ok }` or
 * `{ id, failed }`. It ends when it is told to, or when whoever started it is gone; `end` also ends every terminal and the agents in them.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, readdirSync } from "node:fs"
import { execFile } from "node:child_process"
import os from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { promisify } from "node:util"
import { listen } from "./wire.ts"

const TREE = "../../.."
const asked = JSON.parse(process.argv[2]!) as Asked
/** The computer's name is the bed's: before anything asks for it. */
os.hostname = () => asked.name

export interface Asked {
  /** All of it lies in here. */
  root: string
  /** What passed over the wire is written down in this folder. */
  wire: string
  name: string
  /** 0: the system picks. */
  port: number
  web: boolean
  codex: boolean
  /** The fake container program, and isolated sessions with it. */
  docker: boolean
  /** A recogniser that is on this computer already; one that can be fetched. */
  recogniser: boolean
  fetches: boolean
  copilot: boolean
  releases: boolean
  version: string
  /** What the computer is said to be. */
  machine: "linux" | "container"
  /** The server's clock against the computer's. */
  skew: number
  /** How often this computer was started anew. */
  boots: number
  /** The battery's charge. */
  battery: number | null
  /** So slow that typing a message takes seconds. */
  slow: boolean
}

/** One made-up network that leads here. */
const onLoopback = () => ({ eth9: [{ address: "127.0.0.1", family: "IPv4", internal: false, netmask: "255.0.0.0", mac: "02:00:00:00:00:01", cidr: "127.0.0.1/8" }] })
const { startServer } = await import(`${TREE}/server/program/src/server.ts`)
const { CLOSE } = await import(`${TREE}/server/way-in/src/index.ts`)
const { classifyProcess, thisComputer } = await import(`${TREE}/server/sessions/src/index.ts`)
const scratch = await import(`${TREE}/server/program/test/kit/scratch.ts`)
const { endAllTerminals, claudeStandIn } = scratch
const { fakeIo } = await import(`${TREE}/server/program/test/kit/cli-io.ts`)
const { runCli } = await import(`${TREE}/server/program/src/cli.ts`)
const { installClaude, installCodex } = await import(`${TREE}/test/agents/fake-agent.ts`)

const { GitMaker } = await import(`${TREE}/server/files/test/changes/git-maker.ts`)
const { RealWindow } = await import(`${TREE}/test/agents/berth.ts`)

const root = asked.root
const at = (...p: string[]): string => join(root, ...p)
const [home, state, runtime, bin] = [at("home"), at("st/nebrio-host"), at("r/nebrio-host"), at("bin")]
const wire = listen(asked.wire)
const say = (o: Record<string, unknown>): void => void process.stdout.write(`${JSON.stringify(o)}\n`)

// ---- the throwaway computer
for (const d of [home, at("home/.claude"), at("home/.codex"), at("home/projects"), at("st"), runtime, bin, at("tmp")]) mkdirSync(d, { recursive: true, mode: 0o700 })
/** All the programs there are on it. */
for (const p of ["sh", "sleep", "cat", "seq", "touch", "mkdir", "rm", "env", "tr", "sed", "true", "stty", "ls", "id", "uname", "tar", "gzip", "readlink", "dirname"]) if (!existsSync(join(bin, p)) && existsSync(`/usr/bin/${p}`)) symlinkSync(`/usr/bin/${p}`, join(bin, p))
if (!existsSync(join(bin, "node"))) symlinkSync(process.execPath, join(bin, "node"))
const env: NodeJS.ProcessEnv = {
  HOME: home, PATH: bin, SHELL: "/bin/sh", TERM: "xterm-256color", LANG: "C.UTF-8", TMPDIR: at("tmp"), XDG_RUNTIME_DIR: at("r"), XDG_STATE_HOME: at("st"),
  HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost",
}
for (const k of Object.keys(process.env)) delete process.env[k]
Object.assign(process.env, env)

/** Ends with this process. */
const cleanups: (() => unknown)[] = []
const t = { after: (fn: () => unknown) => void cleanups.push(fn) }

// ---- the fakes. What each does is in files the bed writes, so that it holds over a restart of the server.
const playOf = (agent: string): object => (existsSync(at(`${agent}-play.json`)) ? JSON.parse(readFileSync(at(`${agent}-play.json`), "utf8")) : {})
/** Each lies where npm would have put it, with its link on the search path: the server tells by that what it may keep up to date. */
const installed = (name: string, word: string, install: (where: string, play: object) => any): any => {
  const dir = at("home/npm/lib/node_modules", name)
  mkdirSync(dir, { recursive: true })
  if (!existsSync(join(dir, "package.json"))) writeFileSync(join(dir, "package.json"), JSON.stringify({ name }))
  const a = install(dir, playOf(word))
  // Its own folder by a short way: its jobs listen on sockets there, and a socket's path may have 107 bytes.
  const own = join(dir, "fake-claude-folder")
  const short = at("fc")
  if (word === "claude" && !existsSync(short)) symlinkSync(own, short)
  // Its clock is this computer's too: put on with the server's.
  writeFileSync(a.path, readFileSync(a.path, "utf8").replaceAll(own, short).replace("\nexec ", `\nNODE_OPTIONS='--import ${new URL("clock.ts", import.meta.url).pathname}' NEBRIO_BED_AHEAD='${at("ahead")}' exec `))
  if (!existsSync(join(bin, word))) symlinkSync(a.path, join(bin, word))
  return a
}
const claude = installed("@anthropic-ai/claude-code", "claude", installClaude)
const codex = asked.codex ? installed("@openai/codex", "codex", installCodex) : null
const { FakeCopilot } = await import(`${TREE}/test/programs/found.ts`)
const copilot = asked.copilot ? new FakeCopilot(home, "npm", playOf("copilot")) : null
const speech = await import(`${TREE}/server/upkeep/test/speech-kit.ts`)
const heard = asked.recogniser ? await speech.wyoming(t) : null
const place = asked.fetches ? await speech.fetchPlace(t) : null
const { FakeGithub } = await import(`${TREE}/server/upkeep/test/release-kit.ts`)
const github = asked.releases ? new FakeGithub() : null
if (github) {
  const fetched = github.fetch
  // The one file of a release that the contract has words for, as the server got it.
  github.fetch = async (...a: any[]) => {
    const r: Response = await fetched(...a)
    if (r.ok) {
      const text = await r.clone().text().catch(() => "")
      if (text.startsWith("{") && text.includes('"versionCode"') && text.includes('"leftOut"')) wire.passed("fetched", "release.manifest", text)
    }
    return r
  }
}
const { FakeMaker, plain } = await import(`${TREE}/test/maker/fake-maker.ts`)
const maker = await FakeMaker.start({ tls: false, port: existsSync(at("maker-port")) ? Number(readFileSync(at("maker-port"), "utf8")) : 0 })
writeFileSync(at("maker-port"), String(maker.port))
t.after(() => maker.stop())
/** How the maker's stand-in answers: 0 as it should. */
let makerSays = 0
maker.otherwise = (q: any) => {
  if (makerSays) return plain(makerSays, JSON.stringify({ type: "error", error: { type: "authentication_error", message: "no" } }))
  const p = q.path.split("?")[0]
  if (q.method === "GET" && p.endsWith("/models")) return plain(200, JSON.stringify({ data: ["claude-opus-5-5", "claude-sonnet-5-6"].map((id) => ({ type: "model", id, display_name: id })), has_more: false }))
  if (p.endsWith("/count_tokens")) return plain(200, JSON.stringify({ input_tokens: 100 }))
  return plain(200, JSON.stringify({ id: `msg_${Date.now()}`, type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }))
}

/**
 * The server's own time: the computer's, put on by the bed. What is due by then happens, each in its turn, as it would had the time gone by; what runs
 * outside the server (the agents, the connection's own waits in the app) doesn't hear of it.
 */
const skew = { ms: asked.skew }
const now = (): number => Date.now() + skew.ms
const waits = new Set<{ due: number; fn: () => void; t: NodeJS.Timeout | null }>()
const arm = (x: { due: number; fn: () => void; t: NodeJS.Timeout | null }): void => {
  if (x.t) clearTimeout(x.t)
  x.t = setTimeout(() => {
    if (now() < x.due) return arm(x)
    waits.delete(x)
    x.fn()
  }, Math.min(Math.max(0, x.due - now()), 2 ** 31 - 1))
  x.t.unref()
}
const timer = {
  after(ms: number, fn: () => void): () => void {
    const x = { due: now() + ms, fn, t: null as NodeJS.Timeout | null }
    waits.add(x)
    arm(x)
    return () => {
      waits.delete(x)
      if (x.t) clearTimeout(x.t)
    }
  },
}
const putOn = (ms: number): void => {
  skew.ms += ms
  writeFileSync(at("ahead"), String(skew.ms))
  for (const x of [...waits].sort((a, b) => a.due - b.due)) arm(x)
}
const w = { dir: root, state, home, runtime, claudeConfigDir: join(home, ".claude"), codexHome: join(home, ".codex"), env }
const dockers = asked.docker ? await import(`${TREE}/server/program/test/kit/docker.ts`) : null
const docker = dockers?.standInDocker(root, state) ?? null
if (docker && !existsSync(at("docker/volumes.json"))) docker.signedIn()

/**
 * With releases it is installed as the installer does it: a folder for each version and the link `current`, run by a service. What a release brings
 * holds its number alone; the program that runs is the tree this app lies in all the same, under that number. The bed is the service: it starts the server again.
 */
const program = at("program")
if (asked.releases && !existsSync(join(program, "current"))) {
  mkdirSync(join(program, asked.version), { recursive: true })
  writeFileSync(join(program, asked.version, "version.json"), JSON.stringify({ version: asked.version }))
  symlinkSync(join(program, asked.version), join(program, "current"))
}
const version: string = asked.releases ? JSON.parse(readFileSync(join(program, "current/version.json"), "utf8")).version : asked.version

const real = thisComputer()
const battery = { percent: asked.battery }
const newest: Record<string, string> = {}
const GB = 1024 ** 3
/** The computer's disk and memory, in bytes: plenty, until the bed says otherwise. */
const room = { diskFree: 400 * GB, diskTotal: 500 * GB, memoryFree: 60 * GB, memoryTotal: 64 * GB }
const tools: Record<string, string> = {}
if (asked.docker) {
  for (const tool of ["git", "gh"]) {
    const it = join(bin, tool)
    if (!existsSync(it)) writeFileSync(it, `#!/bin/sh\nexec '${process.execPath}' '${new URL("forge.ts", import.meta.url).pathname}' '${at("forge.json")}' ${tool} "$@"\n`, { mode: 0o755 })
    tools[tool] = it
  }
}
// The owner's command, as the installer links it.
if (!existsSync(join(bin, "nebrio"))) symlinkSync(new URL(`${TREE}/nebrio`, import.meta.url).pathname, join(bin, "nebrio"))
const options = {
  state, home, runtime, env, platform: "linux",
  clock: { now }, timer,
  ports: { wayIn: asked.port, hooks: 0, web: asked.web ? 0 : null },
  bindHost: "127.0.0.1",
  // Its one network is loopback: that is the direct way a link names.
  interfaces: onLoopback,
  machine: { kind: asked.machine, publicAddress: false, battery: asked.battery !== null },
  programs: { claude: { command: claude.path }, codex: codex ? { command: codex.path } : null },
  claudeConfigDir: w.claudeConfigDir, codexHome: w.codexHome,
  tools,
  version,
  install: asked.releases ? { kind: "service", root: program, version, restart: [join(bin, "true")] } : { kind: "unavailable", version, why: "not_a_service", howToUpdate: "Install the new release and restart the server." },
  projectsFolder: join(home, "projects"),
  // Somebody else's sessions on this computer are none of its business: only processes that were given something of this folder.
  computer: {
    processes: async () => (await real.processes()).filter((p: any) => classifyProcess(p.argv) === null || p.argv.some((a: string) => a.includes(`${root}/`))),
    bootId: () => `${real.bootId()}${asked.boots ? `-${asked.boots}` : ""}`,
  },
  docker: docker?.port ?? (async () => ({ code: 127, stdout: "", stderr: "", missing: true })),
  serverFolders: [],
  test: {
    claudeVersion: () => "2.1.346",
    // The fake agent says at once that a call ran for two minutes.
    toolCallsMoveAfterMs: 0,
    ...(asked.slow ? { slowTyping: { betweenKeysMs: 2_500, seenAfterMs: 2_500 } } : {}),
    upkeep: {
      home,
      places: { claudeConfigDir: w.claudeConfigDir, claudeJson: join(home, ".claude.json"), claudeManaged: [], codexHome: w.codexHome },
      shell: async () => ({ HOME: home, PATH: [bin, ...(copilot ? [join(home, "npm/bin")] : [])].join(":") }),
      newest: async (p: string) => newest[p] ?? null,
      packages: { owner: async () => null },
      onNetworkDisk: async () => false,
      releases: github?.source ?? null,
      speech: { foundPort: heard?.port ?? 9, release: place?.release ?? null, memory: () => 8 * 2 ** 30, freeDisk: () => 50 * 2 ** 30, withoutSwap: null },
      battery: { platform: "linux", read: async () => (battery.percent === null ? null : { percent: battery.percent, power: "on_battery" }) },
    },
    ...(docker
      ? {
          sealed: {
            // How much room the computer has, and what the sessions have written, are the bed's (`room`, `written`).
            memory: () => ({ totalBytes: room.memoryTotal, freeBytes: room.memoryFree }), askCounter: docker.ask,
            // Inside a container the kit's own small stand-in runs: the big fake knows nothing of a container's sockets.
            claudeProgram: claudeStandIn(w).command,
            dockerProgram: docker.program, statfs: () => ({ bavail: room.diskFree / 4096, bsize: 4096, blocks: room.diskTotal / 4096, files: 1e8, ffree: 1e8 }), tickMs: 100, lookupHome: async (family: number) => (family === 4 ? "192.31.196.7" : null), ownAddresses: () => ["192.168.214.10"], devOf: () => null, load: () => 0,
            // What Claude Code asks once before it works inside: nothing, or what the bed wrote down.
            readQuestions: async () => ({ version: "2.1.346", questions: [], ...(existsSync(at("questions.json")) ? JSON.parse(readFileSync(at("questions.json"), "utf8")) : {}) }),
          },
        }
      : {}),
  },
}

const started = await startServer(options as any)
if (!started.ok) {
  say({ failed: started.says })
  process.exit(1)
}
const s = started.server
const way = s.wayIn.status()
// It ends by itself to be started anew, after an update.
void s.stopped.then(() => leave(false))

const windows = new Map<string, any>()
/** Every command that still runs, by the order that began it. */
const running = new Map<string, { io: any; done: Promise<number>; code: number | null }>()
const cliMore = (o: any): any => ({
  // Typed in the shell of that session's agent, as the processes above it tell.
  ...(o.below ? { parentPid: () => s.watcher.get(o.below)?.pid, parents: async () => [{ pid: 9_400_002, argv: ["bash"], marked: false }, { pid: s.watcher.get(o.below)?.pid, argv: ["/home/x/.local/bin/claude"], marked: false }] } : {}),
  cwd: () => o.cwd ?? join(home, "projects"),
  ...(o.answers ? { answers: o.answers } : {}),
  ...(o.fromAgent ? { parents: async () => [{ pid: 9_400_001, argv: ["/home/x/.local/bin/an-agent", "--resume"], marked: true }] } : {}),
})

/** What the bed can ask of the server's side. Looking and the owner's own commands; nothing here does the server's work for it. */
const orders: Record<string, (o: any) => unknown> = {
  pair: () => {
    const r = s.wayIn.showPairing()
    if (!r.ok) throw new Error(r.says)
    return { link: r.shown.link }
  },
  status: () => s.status(),
  /** The terminals' screens, as text. */
  screens: () => s.terminals.list().map((x: any) => (s.terminals.tracker(x.terminalId)?.grid().cells ?? []).map((row: any[]) => row.map((c) => c.ch).join("").trimEnd()).filter(Boolean).join("\n")),
  wire: () => ({ counts: wire.counts, faults: wire.faults }),
  /** Somebody runs the agent themselves, without the server: a command to its end, or in a window of their own. */
  agent: async (o) => {
    const r = await promisify(execFile)(claude.path, o.args, { cwd: o.cwd, env, timeout: 20_000 }).catch((e: any) => ({ stdout: e.stdout ?? "", stderr: e.stderr ?? String(e) }))
    return { out: r.stdout, err: r.stderr }
  },
  /** A project under version control, with these commits, each with all its files: written by the tree's own maker of repositories, since no git may run here. */
  repo: (o) => {
    const g = existsSync(join(o.dir, ".git")) ? new GitMaker(o.dir) : GitMaker.init(o.dir)
    for (const c of o.commits) {
      const files = Object.fromEntries(Object.entries(c.files as Record<string, string>).map(([p, b]) => [p, Buffer.from(b, "base64")]))
      g.commit(files, c.message)
      g.checkout(files)
      g.index(files)
    }
    return true
  },
  window: (o) => {
    const x = new RealWindow(claude.path, o.args, { cwd: o.cwd, env })
    windows.set(o.as, x)
    cleanups.push(() => x.end("SIGKILL"))
    return true
  },
  windowType: (o) => (windows.get(o.as)!.type(o.text), true),
  windowScreen: (o) => windows.get(o.as)!.screen(),
  windowEnd: (o) => (windows.get(o.as)!.end("SIGHUP"), true),
  /** `nebrio …` in the owner's own shell, to its end. */
  cli: async (o) => {
    const io = fakeIo(w, cliMore(o))
    const code = await runCli(o.args, io.io)
    if (o.args.includes("--json")) wire.printed(io.out())
    return { code, out: io.out(), err: io.err() }
  },
  cliBegin: (o) => {
    const io = fakeIo(w, cliMore(o))
    const r = { io, code: null as number | null, done: runCli(o.args, io.io) as Promise<number> }
    void r.done.then((c) => {
      r.code = c
      if (o.args.includes("--json")) wire.printed(io.out())
    })
    running.set(o.as, r)
    return true
  },
  cliSaid: (o) => {
    const r = running.get(o.as)!
    return { out: r.io.out(), err: r.io.err(), code: r.code }
  },
  cliEnd: async (o) => {
    const r = running.get(o.as)!
    r.io.end()
    return { code: await r.done, out: r.io.out() }
  },
  play: (o) => {
    writeFileSync(at(`${o.agent}-play.json`), JSON.stringify(o.play))
    const a: any = { claude, codex, copilot }[o.agent as string]
    a.play(o.play)
    return true
  },
  marks: (o) => (({ claude, codex, copilot }) as any)[o.agent].marks,
  given: () => claude.given,
  gate: (o) => ((o.agent === "codex" ? codex : claude).open(o.gate), true),
  gateReached: (o) => existsSync(join((o.agent === "codex" ? codex : claude).folder, "gates", `at-${o.gate}`)),
  maker: (o) => {
    if (o.says !== undefined) makerSays = o.says
    return { address: `http://127.0.0.1:${maker.port}`, asked: maker.taken.map((x: any) => `${x.method} ${x.path}`) }
  },
  battery: (o) => ((battery.percent = o.percent), true),
  /** Puts the server's time on by so much. */
  later: (o) => (putOn(o.ms), true),
  now: () => now(),
  newest: (o) => (Object.assign(newest, o.newest), true),
  publish: (o) => (github.publish(o.version), (github.list = (o.notes ?? []).map((n: object) => ({ assets: [{ name: "nebrio-release.json" }], ...n }))), true),
  docker: (o) => {
    if (o.down !== undefined) docker!.down.now = o.down
    return { containers: docker!.containers(), execs: docker!.execs(), volumes: docker!.volumes() }
  },
  /** The computer's disk or memory, in GB. */
  room: (o) => {
    for (const k of Object.keys(room) as (keyof typeof room)[]) if (o[k] !== undefined) room[k] = o[k] * GB
    return true
  },
  /** What an isolated session wrote by now, as the counter beside it finds it; as much less is free on the disk. */
  written: (o) => {
    room.diskFree -= o.gb * GB - docker!.written.bytes
    docker!.written.bytes = o.gb * GB
    return true
  },
  /** What arrived at the place the code is kept at. */
  forge: () => (existsSync(at("forge.json")) ? JSON.parse(readFileSync(at("forge.json"), "utf8")) : { branches: [], pulls: [] }),
  /** The recogniser on this computer ends. */
  deaf: async () => (await heard!.stop(), true),
  /** The place the server's own recogniser is fetched from stops in the middle of the model, until it is let go on. */
  holdFetch: (o) => {
    if (o.on) place!.answer.set("/model.tgz", (_q: unknown, res: any, b: Buffer) => (res.writeHead(200, { "content-length": b.length }), res.write(b.subarray(0, 50))))
    else place!.answer.clear()
    return true
  },
  /** Another computer, with an older Nebrio on it: looked at, set up by `nebrio setup`, looked at by the doctor; its server runs until the end. */
  newComputer: async () => {
    const { madeUpComputer, putOlder } = await import(`${TREE}/server/program/test/kit/computer.ts`)
    const other = scratch.makeWorld()
    const c = madeUpComputer(other, { server: { interfaces: onLoopback, programs: { claude: scratch.claudeStandIn(other), codex: null } } })
    cleanups.push(async () => (await c.stop(), other.done()))
    putOlder(other, c)
    const older = await c.run(["setup", "--look", "--json"])
    wire.printed(older.out)
    const setup = await c.run(["setup", "--yes", "--leave-older-sessions"])
    const doctor = await c.run(["doctor", "--json"])
    wire.printed(doctor.out)
    // The owner states its address, as for the first one: that is the only way in a link names here.
    const wayIn = c.server()?.wayIn
    const in_ = wayIn?.status()
    if (in_?.kind === "on") await wayIn.setStatedAddress({ host: "localhost", port: in_.port })
    const r = wayIn?.showPairing()
    return { older: JSON.parse(older.out), setup: { code: setup.code, out: setup.out + setup.err }, doctor: JSON.parse(doctor.out), link: r?.ok ? r.shown.link : `no link: ${r?.says}` }
  },
  /** The installer's look at a computer that has nothing of Nebrio yet. */
  installLook: async () => {
    const { World } = await import(`${TREE}/install/test/world.ts`)
    const x = new World(t as any, { compiler: false })
    x.release()
    const r = await x.run("install-host.sh", ["--look", "--json"])
    wire.printed(r.out)
    return { code: r.code, found: JSON.parse(r.out) }
  },
  heard: () => ({ seconds: heard?.seconds ?? [], asked: heard?.asked ?? [], fetched: place?.asked ?? [], bytes: place?.bytes ?? 0 }),
  notices: () => s.notices.list(),
  log: () => (existsSync(join(state, "log")) ? readdirSync(join(state, "log")).map((f) => { try { return readFileSync(join(state, "log", f), "utf8") } catch { return "" } }).join("") : ""),
  stop: () => void setImmediate(() => void leave(false)),
  end: () => void setImmediate(() => void leave(true)),
}

let left: Promise<void> | null = null
/** `all`: the terminals and the agents in them too; else they run on, as over a restart. */
function leave(all: boolean): Promise<void> {
  return (left ??= (async () => {
    await s.stop(CLOSE.restarting)
    if (all) {
      await endAllTerminals(state).catch(() => {})
      codex?.gates && (await endCodex())
    }
    await s.upkeep.logs.flushed().catch(() => {})
    for (const c of cleanups.reverse()) await Promise.resolve().then(c).catch(() => {})
    process.exit(0)
  })())
}
/** Codex's own server is a daemon of its own: it goes when its folder is gone. */
const endCodex = async (): Promise<void> => rmSync(at("home/.codex"), { recursive: true, force: true })

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const o = JSON.parse(line) as { id: number; do: string }
    void Promise.resolve()
      .then(() => {
        const f = orders[o.do]
        if (!f) throw new Error(`the bed has no order ${o.do}`)
        return f(o)
      })
      .then((ok) => say({ id: o.id, ok: ok ?? null }), (e: Error) => say({ id: o.id, failed: e.message }))
  })
  // Whoever started it is gone: so is it, with all it started.
  .on("close", () => void leave(true))
if (way.kind === "on") await s.wayIn.setStatedAddress({ host: "localhost", port: way.port })
say({ port: way.kind === "on" ? way.port : null, pid: process.pid, home, serverId: s.status().serverId })
