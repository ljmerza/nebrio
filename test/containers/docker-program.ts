/** The program behind `FakeDocker`. */
import { spawn, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Gates } from "../agents/gates.ts"
import { leaveMark } from "../marks.ts"
import type { DockerPlay, DockerSettings, InImage } from "./fake-docker.ts"
import { DockerState, newId, type Container, type Event, type Kept, type Mounted } from "./state.ts"

const settings: DockerSettings = JSON.parse(process.argv[2])
let argv = process.argv.slice(3)
const play: DockerPlay = JSON.parse(readFileSync(join(settings.folder, "play.json"), "utf8"))
const state = new DockerState(settings.folder)
const gates = new Gates(join(settings.folder, "gates"))
const version = play.version ?? "29.1.0"
const out = (t: string): void => void process.stdout.write(t + "\n")
const fail = (t: string, code = 1): never => {
  process.stderr.write(t + "\n")
  process.exit(code)
}
const daemon = (t: string, code = 1): never => fail(`Error response from daemon: ${t}`, code)
// It ends with the test that made it: its folder is gone then.
setInterval(() => existsSync(settings.folder) || process.exit(0), 250).unref()

// --- options ---------------------------------------------------------------------------------------------------------

const VALUE = 1
const NO_VALUE = 0
const RUN: Record<string, number> = {
  "add-host": VALUE, attach: VALUE, "blkio-weight": VALUE, "cap-add": VALUE, "cap-drop": VALUE, "cgroup-parent": VALUE, cidfile: VALUE, "cpu-shares": VALUE, cpus: VALUE, device: VALUE, dns: VALUE, entrypoint: VALUE, env: VALUE, "env-file": VALUE, "group-add": VALUE, hostname: VALUE, ipc: VALUE, label: VALUE, "log-driver": VALUE, "log-opt": VALUE, memory: VALUE, "memory-reservation": VALUE, "memory-swap": VALUE, mount: VALUE, name: VALUE, network: VALUE, "oom-score-adj": VALUE, pid: VALUE, "pids-limit": VALUE, platform: VALUE, publish: VALUE, pull: VALUE, restart: VALUE, runtime: VALUE, "security-opt": VALUE, "shm-size": VALUE, "stop-signal": VALUE, "stop-timeout": VALUE, "storage-opt": VALUE, sysctl: VALUE, tmpfs: VALUE, ulimit: VALUE, user: VALUE, userns: VALUE, volume: VALUE, workdir: VALUE,
  detach: NO_VALUE, init: NO_VALUE, interactive: NO_VALUE, "no-healthcheck": NO_VALUE, privileged: NO_VALUE, quiet: NO_VALUE, "read-only": NO_VALUE, rm: NO_VALUE, "sig-proxy": NO_VALUE, tty: NO_VALUE,
}
const SHORT: Record<string, string> = { a: "attach", d: "detach", e: "env", f: "force", h: "hostname", i: "interactive", l: "label", m: "memory", p: "publish", q: "quiet", t: "tty", u: "user", v: "volume", w: "workdir" }
/** Options before the first plain word, or everywhere when `mixed`; what follows a plain word belongs to it otherwise. */
function take(args: string[], known: Record<string, number>, o: { mixed?: boolean; short?: Record<string, string> } = {}): { options: Record<string, string[]>; words: string[] } {
  const options: Record<string, string[]> = {}
  const words: string[] = []
  const short = { ...SHORT, ...o.short }
  const put = (name: string, value: string) => (options[name] ??= []).push(value)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === "--") {
      words.push(...args.slice(i + 1))
      break
    }
    if (a.startsWith("--")) {
      const [name, ...rest] = a.slice(2).split("=")
      if (known[name] === undefined) fail(`unknown flag: --${name}\n\nUsage:  docker ${argv[0]} --help`, 125)
      if (known[name] === NO_VALUE) put(name, rest.length ? rest.join("=") : "true")
      else if (rest.length) put(name, rest.join("="))
      else put(name, args[++i] ?? fail(`flag needs an argument: --${name}`, 125))
    } else if (a.startsWith("-") && a !== "-") {
      for (let k = 1; k < a.length; k++) {
        const name = short[a[k]]
        if (known[name] === undefined) fail(`unknown shorthand flag: '${a[k]}' in ${a}`, 125)
        if (known[name] === NO_VALUE) put(name, "true")
        else {
          put(name, a.slice(k + 1).replace(/^=/, "") || (args[++i] ?? fail(`flag needs an argument: '${a[k]}' in ${a}`, 125)))
          break
        }
      }
    } else if (o.mixed) words.push(a)
    else {
      words.push(...args.slice(i))
      break
    }
  }
  return { options, words }
}
const pairs = (list: string[] = []) => Object.fromEntries(list.map((x) => (x.includes("=") ? [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] : [x, ""])))

/** Follows `{{json .A.B}}`, `{{.A.B}}` and the words between them, and nothing else. */
function format(f: string | undefined, v: any): string {
  if (f === undefined || f === "json") return JSON.stringify(v)
  const get = (path: string) => path.split(".").filter(Boolean).reduce((x, k) => (x === undefined || x === null ? x : x[k]), v)
  const said = f.replaceAll(/\{\{\s*(json\s+)?((?:\.[\w-]*)+)\s*\}\}/g, (_m, json, path) => {
    const x = get(path)
    if (json) return JSON.stringify(x === undefined ? null : x)
    if (x === undefined) return fail(`template: :1: can't evaluate field ${path}`)
    if (typeof x === "object" && x !== null) return fail(`the fake container program can only print ${path} with json`)
    return String(x)
  })
  if (said.includes("{{") && f.replaceAll(/\{\{\s*(json\s+)?((?:\.[\w-]*)+)\s*\}\}/g, "").includes("{{")) fail(`the fake container program can't follow the format ${f}`)
  return said.replaceAll("\\t", "\t").replaceAll("\\n", "\n")
}

// --- containers ------------------------------------------------------------------------------------------------------

function mounts(options: Record<string, string[]>, id: string): Mounted[] {
  const list: Mounted[] = []
  const volume = (name: string) => {
    state.change((s) => (s.volumes[name] ??= { name, labels: {}, created: new Date().toISOString() }))
    mkdirSync(state.volumeFolder(name), { recursive: true })
    return state.volumeFolder(name)
  }
  for (const v of options.volume ?? []) {
    const [source, target, mode = ""] = v.split(":")
    if (!target) return fail(`the fake container program wants a source for -v ${v}`, 125)
    if (!source.startsWith("/")) list.push({ type: "volume", name: source, source: volume(source), target, readOnly: /\bro\b/.test(mode) })
    else {
      if (!existsSync(source)) mkdirSync(source, { recursive: true }) // -v makes a folder of what isn't there
      list.push({ type: "bind", source, target, readOnly: /\bro\b/.test(mode) })
    }
  }
  for (const m of options.mount ?? []) {
    const p: Record<string, string> = {}
    for (const part of m.split(",")) {
      const at = part.indexOf("=")
      const [k, x] = at < 0 ? [part, "true"] : [part.slice(0, at), part.slice(at + 1)]
      const name = { src: "source", dst: "target", destination: "target", ro: "readonly" }[k] ?? k
      if (!["bind-propagation", "bind-recursive", "readonly", "source", "target", "tmpfs-mode", "tmpfs-size", "type", "volume-nocopy", "volume-subpath"].includes(name) || (name === "volume-subpath" && Number(version.split(".")[0]) < 26)) fail(`invalid argument "${m}" for "--mount" flag: unexpected key '${k}' in '${part}'`, 125)
      p[name] = x
    }
    if (!p.target) fail(`invalid argument "${m}" for "--mount" flag: target is required`, 125)
    const readOnly = p.readonly === "true" || p.readonly === "1"
    if (p.type === "bind") {
      if (!existsSync(p.source)) daemon(`invalid mount config for type "bind": bind source path does not exist: ${p.source}`, 125)
      list.push({ type: "bind", source: p.source, target: p.target, readOnly })
    } else if (p.type === "tmpfs") list.push({ type: "tmpfs", source: "", target: p.target, readOnly })
    else {
      const at = volume(p.source)
      const sub = p["volume-subpath"]
      if (sub && !existsSync(join(at, sub))) daemon(`cannot access path ${join(at, sub)}: no such file or directory`, 125)
      list.push({ type: "volume", name: p.source, source: sub ? join(at, sub) : at, ...(sub ? { subpath: sub } : {}), target: p.target, readOnly })
    }
  }
  for (const t of options.tmpfs ?? []) list.push({ type: "tmpfs", source: "", target: t.split(":")[0], readOnly: false })
  for (const m of list)
    if (m.type === "tmpfs") {
      m.source = join(settings.folder, "tmpfs", id.slice(0, 12), m.target)
      mkdirSync(m.source, { recursive: true })
    }
  return list
}

function create(args: string[]): Container {
  const { options, words: all } = take(args, RUN)
  const [imageName, ...words] = all
  if (!imageName) fail(`docker ${argv[0]} requires at least 1 argument`, 125)
  const s = state.read()
  const image = s.findImage(imageName) ?? fail(`Unable to find image '${imageName}' locally\ndocker: Error response from daemon: pull access denied for ${imageName.split(":")[0]}, repository does not exist or may require 'docker login'`, 125)
  const id = newId()
  const name = options.name?.at(-1) ?? `made_up_${id.slice(0, 6)}`
  if (s.find(name)) daemon(`Conflict. The container name "/${name}" is already in use by container "${s.find(name)!.id}". You have to remove (or rename) that container to be able to reuse that name.`, 125)
  let networkMode = options.network?.at(-1) ?? "bridge"
  if (networkMode.startsWith("container:")) {
    const other = s.find(networkMode.slice(10)) ?? daemon(`No such container: ${networkMode.slice(10)}`, 125)
    networkMode = `container:${other.id}`
  } else if (!s.networks[networkMode]) daemon(`network ${networkMode} not found`, 125)
  // An `--env NAME` without a value hands on this program's own.
  const env = (options.env ?? []).map((e) => (e.includes("=") ? e : process.env[e] === undefined ? "" : `${e}=${process.env[e]}`)).filter(Boolean)
  const c: Container = {
    id, name, image: imageName, imageId: image.id, options,
    words: [...(options.entrypoint ? options.entrypoint.slice(-1).filter(Boolean) : []), ...(words.length ? words : options.entrypoint ? [] : image.command)],
    env: Object.entries({ ...pairs(image.env), ...pairs(env) }).map(([k, v]) => `${k}=${v}`),
    labels: { ...image.labels, ...pairs(options.label) },
    mounts: mounts(options, id), networkMode, networks: networkMode.startsWith("container:") ? [] : [networkMode],
    user: options.user?.at(-1) ?? image.user, folder: options.workdir?.at(-1) ?? image.folder,
    created: new Date().toISOString(), status: "created", pid: 0, exitCode: 0, startedAt: "0001-01-01T00:00:00Z", finishedAt: "0001-01-01T00:00:00Z",
  }
  state.change((k) => {
    k.containers[id] = c
    state.tell("container", "create", id, { ...c.labels, image: c.image, name })
  })
  if (options.cidfile) writeFileSync(options.cidfile[0], id)
  return c
}
const need = (s: Kept, word: string): Container => s.find(word) ?? daemon(`No such container: ${word}`)

/** A path inside, as the place outside that is mounted there. */
function outside(c: Container, path: string): string {
  const m = [...c.mounts].sort((a, b) => b.target.length - a.target.length).find((x) => path === x.target || path.startsWith(x.target.replace(/\/$/, "") + "/"))
  return m ? join(m.source, path.slice(m.target.length)) : path
}
/** Starts a program of the image, in the container's folder and with its environment alone. */
function start(c: Container, words: string[], stdio: "inherit" | ["ignore" | "inherit", number, number], o: { env?: string[]; folder?: string } = {}): ChildProcess | number {
  const image = state.read().images[c.imageId]
  const [name, ...rest] = words
  const program: InImage | undefined = image?.programs[name] ?? image?.programs[basename(name ?? "")]
  if (!program) {
    process.stderr.write(`docker: Error response from daemon: failed to create task for container: exec: "${name ?? ""}": executable file not found in $PATH\n`)
    return 127
  }
  const within = (text: string) => c.mounts.reduce((t, m) => (t === m.target || t.startsWith(m.target + "/") ? outside(c, t) : t), text)
  // A mount inside another shows there as a link, for a program that comes to it by the folder around it.
  for (const m of c.mounts) {
    const around = c.mounts.find((x) => x !== m && m.target.startsWith(x.target.replace(/\/$/, "") + "/"))
    if (!around) continue
    const at = join(around.source, m.target.slice(around.target.length))
    mkdirSync(dirname(at), { recursive: true })
    if (!lstatSync(at, { throwIfNoEntry: false })) symlinkSync(m.source, at)
  }
  const env = Object.fromEntries(Object.entries(pairs([...c.env, ...(o.env ?? [])])).map(([k, v]) => [k, within(v)]))
  const at = outside(c, o.folder ?? c.folder)
  const [path, args] = "path" in program ? [program.path, [...(program.args ?? []), ...rest.map(within)]] : "waits" in program ? [process.execPath, ["-e", "process.on('SIGTERM', () => process.exit(143)); setInterval(() => {}, 1e6)"]] : [process.execPath, ["-e", `process.stdout.write(${JSON.stringify(program.says)}); process.exitCode = ${program.exitCode ?? 0}`]]
  return spawn(path, args, { stdio, cwd: existsSync(at) && statSync(at).isDirectory() ? at : settings.folder, env })
}
const ends = (p: ChildProcess) => new Promise<number>((d) => p.on("error", () => d(127)).on("close", (code, signal) => d(code ?? (signal === "SIGKILL" ? 137 : 143))))
/** Runs a container to its end, here: this process is the one its program belongs to. */
async function runHere(id: string, stdio: Parameters<typeof start>[2]): Promise<number> {
  const c = state.read().containers[id]
  const p = start(c, c.words, stdio)
  if (typeof p === "number") {
    state.change((s) => Object.assign(s.containers[id], { status: "exited", exitCode: p }))
    return p
  }
  state.change((s) => {
    Object.assign(s.containers[id], { status: "running", oomKilled: false, pid: p.pid, startedAt: new Date().toISOString() })
    state.tell("container", "start", id, { ...c.labels, image: c.image, name: c.name })
  })
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(signal, () => p.kill(signal === "SIGHUP" ? "SIGTERM" : signal))
  const watch = setInterval(() => existsSync(settings.folder) || p.kill("SIGKILL"), 250)
  const code = await ends(p)
  clearInterval(watch)
  if (existsSync(settings.folder)) state.change((s) => s.containers[id] && state.ended(s, s.containers[id], code))
  return code
}
const logOf = (id: string) => join(settings.folder, "logs", id)
/** Starts it behind this process's back and waits until it runs. */
async function runBehind(id: string): Promise<void> {
  mkdirSync(join(settings.folder, "logs"), { recursive: true })
  const log = openSync(logOf(id), "a", 0o600)
  spawn(process.execPath, [fileURLToPath(import.meta.url), JSON.stringify(settings), "--fake-run", id], { detached: true, stdio: ["ignore", log, log] }).unref()
  while (state.read().containers[id]?.status === "created" || (state.read().containers[id]?.status === "exited" && state.read().containers[id].startedAt === "again")) await new Promise((d) => setTimeout(d, 5))
}
async function stop(c: Container, signal: NodeJS.Signals, after: number): Promise<void> {
  const now = () => state.read().containers[c.id]
  if (!c.pid) return
  process.kill(c.pid, signal)
  state.change(() => state.tell("container", "kill", c.id, { ...c.labels, image: c.image, name: c.name, signal: signal === "SIGKILL" ? "9" : "15" }))
  const until = Date.now() + after * 1000
  while (now()?.status === "running") {
    if (Date.now() > until) {
      try {
        process.kill(c.pid, "SIGKILL")
      } catch {
        // gone by itself meanwhile
      }
    }
    await new Promise((d) => setTimeout(d, 5))
    state.change(() => {}) // notices one that is gone
  }
}

function told(c: Container): any {
  const o = c.options
  const num = (n: string) => (o[n] ? Number(o[n].at(-1)) : 0)
  const bytes = (n: string) => {
    const m = /^(-?\d+)([bkmg]?)$/i.exec(o[n]?.at(-1) ?? "0")
    return m ? Number(m[1]) * 1024 ** "bkmg".indexOf(m[2].toLowerCase() || "b") : 0
  }
  const yes = (n: string) => o[n]?.at(-1) === "true"
  const v = {
    Id: c.id, Created: c.created, Name: `/${c.name}`, Image: c.imageId, Path: c.words[0] ?? "", Args: c.words.slice(1), Driver: "overlay2", Platform: "linux",
    State: { Status: c.paused ? "paused" : c.status, Running: c.status === "running", Paused: c.paused === true, Restarting: false, OOMKilled: c.oomKilled === true, Dead: false, Pid: c.pid, ExitCode: c.exitCode, Error: "", StartedAt: c.startedAt, FinishedAt: c.finishedAt },
    Config: { Image: c.image, Env: c.env, Cmd: c.words, Entrypoint: o.entrypoint ? o.entrypoint.slice(-1) : null, Labels: c.labels, User: c.user, WorkingDir: c.folder, Tty: yes("tty"), OpenStdin: yes("interactive"), Hostname: o.hostname?.at(-1) ?? c.id.slice(0, 12) },
    HostConfig: {
      NetworkMode: c.networkMode, Privileged: yes("privileged"), CapAdd: o["cap-add"] ?? null, CapDrop: o["cap-drop"] ?? null, SecurityOpt: o["security-opt"] ?? null, Devices: (o.device ?? []).map((d) => ({ PathOnHost: d.split(":")[0], PathInContainer: d.split(":")[1] ?? d.split(":")[0], CgroupPermissions: "rwm" })), ReadonlyRootfs: yes("read-only"), Init: yes("init"), AutoRemove: yes("rm"),
      Binds: o.volume ?? null, Tmpfs: o.tmpfs ? Object.fromEntries(o.tmpfs.map((t) => [t.split(":")[0], t.split(":").slice(1).join(":")])) : undefined, Memory: bytes("memory"), MemorySwap: bytes("memory-swap"), NanoCpus: Math.round(num("cpus") * 1e9), CpuShares: num("cpu-shares"), BlkioWeight: num("blkio-weight"), PidsLimit: o["pids-limit"] ? num("pids-limit") : null, PidMode: o.pid?.at(-1) ?? "", IpcMode: o.ipc?.at(-1) ?? "private", UsernsMode: o.userns?.at(-1) ?? "", PortBindings: {}, Dns: o.dns ?? [], Sysctls: o.sysctl ? pairs(o.sysctl) : undefined, RestartPolicy: { Name: o.restart?.at(-1) ?? "no", MaximumRetryCount: 0 }, GroupAdd: o["group-add"] ?? null, ExtraHosts: o["add-host"] ?? null,
    },
    Mounts: c.mounts.filter((m) => m.type !== "tmpfs").map((m) => ({ Type: m.type, ...(m.name ? { Name: m.name, Driver: "local" } : {}), Source: m.source, Destination: m.target, Mode: "", RW: !m.readOnly, Propagation: m.type === "bind" ? "rprivate" : "" })),
    NetworkSettings: { Networks: Object.fromEntries(c.networks.map((n) => [n, { NetworkID: n, IPAddress: n === "none" || n === "host" ? "" : "172.17.0.2", Gateway: n === "none" || n === "host" ? "" : "172.17.0.1", GlobalIPv6Address: "" }])) },
  }
  for (const l of play.lies ?? []) {
    if (!c.name.includes(l.name)) continue
    const path = l.at.split(".")
    const last = path.pop()!
    ;(path.reduce<any>((x, k) => (x[k] ??= {}), v))[last] = l.value
  }
  return v
}
const filters = (list: string[] = []) => list.map((f) => [f.slice(0, f.indexOf("=")), f.slice(f.indexOf("=") + 1)] as const)
const hasLabel = (labels: Record<string, string>, want: string) => (want.includes("=") ? labels[want.slice(0, want.indexOf("="))] === want.slice(want.indexOf("=") + 1) : want in labels)

// --- the words -------------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  if (argv[0] === "--fake-run") process.exit(await runHere(argv[1], ["ignore", 1, 2]))
  leaveMark(settings.folder, "docker", argv)
  if (argv[0] === "--version" || argv[0] === "-v") return out(`Docker version ${version}, build madeup0`)
  for (const [i, t] of (play.trouble ?? []).entries()) {
    if (!t.args.every((a, k) => argv[k] === a)) continue
    const at = join(settings.folder, "trouble.json")
    const counts: Record<string, number> = existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : {}
    if (t.times !== undefined && (counts[i] ?? 0) >= t.times) continue
    writeFileSync(at, JSON.stringify({ ...counts, [i]: (counts[i] ?? 0) + 1 }))
    if (t.until) await gates.pass(t.until)
    if (t.errors !== undefined) fail(t.errors, t.exitCode ?? 1)
    break
  }
  const groups = ["container", "image", "volume", "network", "system"]
  let word = argv[0]
  let args = argv.slice(1)
  if (groups.includes(word)) {
    word = `${argv[0]} ${argv[1]}`
    args = argv.slice(2)
    const same: Record<string, string> = { "image build": "build", "image rm": "rmi", "image ls": "images", "container ls": "ps", "container inspect": "inspect", "system info": "info", "system events": "events" }
    word = same[word] ?? word.replace(/^container /, "")
  } else if (word === "buildx" && argv[1] === "build") [word, args] = ["build", argv.slice(2)]

  if (word === "version") {
    const { options } = take(args, { format: VALUE }, { short: { f: "format" }, mixed: true })
    const v = { Client: { Version: version, ApiVersion: "1.52", Os: "linux", Arch: "amd64" }, Server: play.down ? null : { Version: version, ApiVersion: "1.52", MinAPIVersion: "1.44", Os: "linux", Arch: "amd64", Platform: { Name: "Made up" } } }
    if (play.down) process.stderr.write("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n")
    out(format(options.format?.at(-1), v))
    process.exit(play.down ? 1 : 0)
  }
  if (play.down) return fail("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?")

  switch (word) {
    case "info": {
      const { options } = take(args, { format: VALUE }, { short: { f: "format" }, mixed: true })
      const s = state.read()
      return out(format(options.format?.at(-1), { ServerVersion: version, OperatingSystem: "Made up", OSType: "linux", Architecture: "x86_64", CgroupVersion: "2", CgroupDriver: "systemd", Driver: "overlay2", SecurityOptions: ["name=seccomp,profile=builtin", "name=cgroupns"], Runtimes: { runc: {} }, DefaultRuntime: "runc", NCPU: 8, MemTotal: play.memory ?? 16_000_000_000, Containers: Object.keys(s.containers).length, Images: Object.keys(s.images).length, Swarm: { LocalNodeState: "inactive" } }))
    }
    case "build": {
      const { options, words } = take(args, { tag: VALUE, file: VALUE, "build-arg": VALUE, label: VALUE, progress: VALUE, target: VALUE, network: VALUE, platform: VALUE, "no-cache": NO_VALUE, pull: NO_VALUE, quiet: NO_VALUE, load: NO_VALUE, rm: NO_VALUE, "force-rm": NO_VALUE }, { short: { t: "tag", f: "file" }, mixed: true })
      let recipe = ""
      if (words[0] === "-" || options.file?.[0] === "-") for await (const d of process.stdin.setEncoding("utf8")) recipe += d
      else recipe = readFileSync(options.file?.at(-1) ?? join(words[0] ?? fail("docker build requires 1 argument"), "Dockerfile"), "utf8")
      appendFileSync(join(settings.folder, "recipes.jsonl"), JSON.stringify(recipe) + "\n")
      process.stderr.write(`${play.build?.says ?? "#1 [1/1] made up"}\n`)
      if (play.build?.until) await gates.pass(play.build.until)
      if (play.build?.errors) return fail(play.build.errors)
      const image = state.change((s) => s.addImage({ name: options.tag?.[0] ?? "made-up", programs: play.programs ?? {}, labels: pairs(options.label), args: pairs(options["build-arg"]) }))
      return out(image.id)
    }
    case "images": {
      const { options } = take(args, { format: VALUE, filter: VALUE, all: NO_VALUE, quiet: NO_VALUE, "no-trunc": NO_VALUE, digests: NO_VALUE }, { short: { a: "all" }, mixed: true })
      for (const i of Object.values(state.read().images)) {
        if (!filters(options.filter).every(([k, v]) => (k === "label" ? hasLabel(i.labels, v) : k === "reference" ? new RegExp(`^${v.replaceAll(/[.+]/g, "\\$&").replaceAll("*", "[^/]*")}(:.*)?$`).test(i.name) : fail(`invalid filter '${k}'`)))) continue
        out(options.quiet ? i.id : format(options.format?.at(-1), { Repository: i.name.split(":")[0], Tag: i.name.split(":")[1], ID: i.id, CreatedAt: i.created, Size: "412MB" }))
      }
      return
    }
    case "rmi": {
      const { words } = take(args, { force: NO_VALUE }, { mixed: true })
      for (const w of words) {
        state.change((s) => {
          const i = s.findImage(w) ?? daemon(`No such image: ${w}`)
          const user = Object.values(s.containers).find((c) => c.imageId === i.id)
          if (user) daemon(`conflict: unable to remove repository reference "${w}" (must force) - container ${user.id.slice(0, 12)} is using its referenced image`)
          delete s.images[i.id]
          state.tell("image", "delete", i.id, { name: i.name })
        })
        out(`Untagged: ${w}`)
      }
      return
    }
    case "image inspect": {
      const { options, words } = take(args, { format: VALUE }, { short: { f: "format" }, mixed: true })
      const found = words.map((w) => state.read().findImage(w) ?? daemon(`No such image: ${w}`)).map((i) => ({ Id: i.id, RepoTags: [i.name], RepoDigests: [], Created: i.created, Size: 412_000_000, Architecture: "amd64", Os: "linux", Config: { Labels: i.labels, Env: i.env, Cmd: i.command, User: i.user, WorkingDir: i.folder } }))
      return options.format ? found.forEach((i) => out(format(options.format.at(-1), i))) : out(JSON.stringify(found, null, 4))
    }
    case "create":
      return out(create(args).id)
    case "run": {
      const c = create(args)
      if (c.options.detach) {
        await runBehind(c.id)
        const now = state.read().containers[c.id]
        if (now?.status === "exited" && now.exitCode === 127) return fail(readFileSync(logOf(c.id), "utf8").trimEnd(), 127)
        return out(c.id)
      }
      return process.exit(await runHere(c.id, c.options.interactive ? "inherit" : ["ignore", 1, 2]))
    }
    case "start": {
      const { options, words } = take(args, { attach: NO_VALUE, interactive: NO_VALUE }, { mixed: true })
      for (const w of words) {
        const c = state.change((s) => need(s, w))
        if (c.status === "running") {
          out(w)
          continue
        }
        if (options.attach || options.interactive) return process.exit(await runHere(c.id, options.interactive ? "inherit" : ["ignore", 1, 2]))
        state.change((s) => (s.containers[c.id].status = "created"))
        await runBehind(c.id)
        out(w)
      }
      return
    }
    case "stop":
    case "kill": {
      const { options, words } = take(args, { time: VALUE, timeout: VALUE, signal: VALUE }, { short: { t: "time", s: "signal" }, mixed: true })
      for (const w of words) {
        const c = state.change((s) => need(s, w))
        if (word === "kill" && c.status !== "running") daemon(`cannot kill container: ${w}: container ${c.id} is not running`)
        const signal = options.signal ? (`SIG${options.signal[0].replace(/^SIG/, "")}` as NodeJS.Signals) : word === "kill" ? "SIGKILL" : "SIGTERM"
        await stop(c, signal, Number(options.time?.[0] ?? options.timeout?.[0] ?? 10))
        if (word === "stop") state.change(() => state.tell("container", "stop", c.id, { ...c.labels, image: c.image, name: c.name }))
        out(w)
      }
      return
    }
    case "pause":
    case "unpause": {
      const stands = word === "pause"
      for (const w of args) {
        state.change((s) => {
          const c = need(s, w)
          if (c.status !== "running") daemon(`Container ${c.id} is not running`)
          if ((c.paused === true) === stands) daemon(`Container ${c.id} is ${stands ? "already" : "not"} paused`)
          process.kill(c.pid, stands ? "SIGSTOP" : "SIGCONT")
          c.paused = stands
          state.tell("container", word, c.id, { ...c.labels, image: c.image, name: c.name })
        })
        out(w)
      }
      return
    }
    case "rm": {
      const { options, words } = take(args, { force: NO_VALUE, volumes: NO_VALUE }, { short: { v: "volumes" }, mixed: true })
      for (const w of words) {
        const c = state.change((s) => s.find(w))
        if (!c) {
          if (options.force) continue
          return daemon(`No such container: ${w}`)
        }
        if (c.status === "running") {
          if (!options.force) daemon(`cannot remove container "${c.name}": container is running: stop the container before removing or force remove`)
          await stop(c, "SIGKILL", 0)
        }
        state.change((s) => {
          if (!s.containers[c.id]) return
          delete s.containers[c.id]
          state.tell("container", "destroy", c.id, { ...c.labels, image: c.image, name: c.name })
        })
        out(w)
      }
      return
    }
    case "wait": {
      for (const w of args) {
        const { id } = state.read().find(w) ?? daemon(`No such container: ${w}`)
        while (state.change((s) => s.containers[id]?.status === "running")) await new Promise((d) => setTimeout(d, 10))
        out(String(state.read().containers[id]?.exitCode ?? 0))
      }
      return
    }
    case "exec": {
      const { options, words } = take(args, { interactive: NO_VALUE, tty: NO_VALUE, detach: NO_VALUE, privileged: NO_VALUE, env: VALUE, user: VALUE, workdir: VALUE })
      const c = state.change((s) => need(s, words[0]))
      if (c.status !== "running") daemon(`container ${c.id} is not running`)
      if (c.paused) daemon(`Container ${c.id} is paused, unpause the container before exec`)
      if (options.tty && !process.stdin.isTTY) fail("the input device is not a TTY")
      const p = start(c, words.slice(1), options.interactive ? "inherit" : ["ignore", 1, 2], { env: options.env ?? [], ...(options.workdir ? { folder: options.workdir[0] } : {}) })
      if (typeof p === "number") return process.exit(p)
      for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(signal, () => p.kill(signal))
      // What runs in a container ends with it.
      const watch = setInterval(() => existsSync(settings.folder) && state.read().containers[c.id]?.status === "running" || p.kill("SIGKILL"), 50)
      const code = await ends(p)
      clearInterval(watch)
      return process.exit(code)
    }
    case "logs": {
      const { options, words } = take(args, { follow: NO_VALUE, tail: VALUE, timestamps: NO_VALUE, since: VALUE }, { short: { f: "follow", n: "tail" }, mixed: true })
      const c = state.read().find(words[0]) ?? daemon(`No such container: ${words[0]}`)
      for (let at = 0; ; ) {
        const running = state.change((s) => s.containers[c.id]?.status === "running")
        const all = existsSync(logOf(c.id)) ? readFileSync(logOf(c.id)) : Buffer.alloc(0)
        process.stdout.write(all.subarray(at))
        at = all.length
        if (!options.follow || !running) return
        await new Promise((d) => setTimeout(d, 20))
      }
    }
    case "inspect": {
      const { options, words } = take(args, { format: VALUE, type: VALUE, size: NO_VALUE }, { short: { f: "format", s: "size" }, mixed: true })
      const s = state.change((k) => k)
      const found = words.map((w) => s.find(w) ?? fail(`Error: No such object: ${w}`)).map(told)
      return options.format ? found.forEach((c) => out(format(options.format.at(-1), c))) : out(JSON.stringify(found, null, 4))
    }
    case "ps": {
      const { options } = take(args, { all: NO_VALUE, quiet: NO_VALUE, "no-trunc": NO_VALUE, filter: VALUE, format: VALUE }, { short: { a: "all", f: "filter" }, mixed: true })
      for (const c of Object.values(state.change((k) => k).containers)) {
        if (!options.all && c.status !== "running") continue
        if (!filters(options.filter).every(([k, v]) => (k === "label" ? hasLabel(c.labels, v) : k === "name" ? c.name.includes(v) : k === "status" ? c.status === v : k === "id" ? c.id.startsWith(v) : fail(`invalid filter '${k}'`)))) continue
        const id = options["no-trunc"] ? c.id : c.id.slice(0, 12)
        out(options.quiet ? id : format(options.format?.at(-1), { ID: id, Names: c.name, Image: c.image, Command: `"${c.words.join(" ")}"`, State: c.paused ? "paused" : c.status, Status: c.status === "running" ? "Up 2 minutes" : c.status === "exited" ? `Exited (${c.exitCode}) 1 second ago` : "Created", Labels: Object.entries(c.labels).map(([k, v]) => `${k}=${v}`).join(","), CreatedAt: c.created, Networks: c.networks.join(","), Mounts: c.mounts.map((m) => m.name ?? m.source).join(",") }))
      }
      return
    }
    case "events": {
      const { options } = take(args, { filter: VALUE, format: VALUE, since: VALUE, until: VALUE }, { short: { f: "filter" }, mixed: true })
      const want = (e: Event) => {
        const by = new Map<string, string[]>()
        for (const [k, v] of filters(options.filter)) by.set(k, [...(by.get(k) ?? []), v])
        // Of one kind any will do; every kind has to be met.
        return [...by].every(([k, vs]) => vs.some((v) => (k === "type" ? e.Type === v : k === "event" ? e.Action === v : k === "label" ? hasLabel(e.Actor.Attributes, v) : k === "container" ? e.Actor.Attributes.name === v || e.Actor.ID.startsWith(v) : fail(`invalid filter '${k}'`))))
      }
      let at = options.since === undefined && existsSync(state.events) ? readFileSync(state.events).length : 0
      for (;;) {
        state.change(() => {}) // a container whose process is gone is told of, too
        const all = existsSync(state.events) ? readFileSync(state.events) : Buffer.alloc(0)
        const end = all.lastIndexOf(10) + 1
        for (const l of all.subarray(at, Math.max(at, end)).toString("utf8").split("\n").filter(Boolean)) {
          const e: Event = JSON.parse(l)
          if (options.since && e.time < Number(options.since[0])) continue
          if (want(e)) out(format(options.format?.at(-1), e))
        }
        at = Math.max(at, end)
        if (options.until && Date.now() / 1000 >= Number(options.until[0])) return
        await new Promise((d) => setTimeout(d, 25))
        if (!existsSync(settings.folder)) return
      }
    }
    case "volume create": {
      const { options, words } = take(args, { label: VALUE, name: VALUE, driver: VALUE }, { short: { d: "driver" }, mixed: true })
      const name = words[0] ?? options.name?.[0] ?? newId()
      mkdirSync(state.volumeFolder(name), { recursive: true })
      state.change((s) => (s.volumes[name] ??= { name, labels: pairs(options.label), created: new Date().toISOString() }))
      return out(name)
    }
    case "volume ls": {
      const { options } = take(args, { filter: VALUE, format: VALUE, quiet: NO_VALUE }, { short: { f: "filter" }, mixed: true })
      for (const v of Object.values(state.read().volumes)) {
        if (!filters(options.filter).every(([k, x]) => (k === "label" ? hasLabel(v.labels, x) : k === "name" ? v.name.includes(x) : fail(`invalid filter '${k}'`)))) continue
        out(options.quiet ? v.name : format(options.format?.at(-1), { Name: v.name, Driver: "local", Scope: "local", Labels: Object.entries(v.labels).map(([a, b]) => `${a}=${b}`).join(","), Mountpoint: `/var/lib/docker/volumes/${v.name}/_data` }))
      }
      return
    }
    case "volume inspect": {
      const { options, words } = take(args, { format: VALUE }, { short: { f: "format" }, mixed: true })
      const found = words.map((w) => state.read().volumes[w] ?? daemon(`get ${w}: no such volume`)).map((v) => ({ Name: v.name, Driver: "local", Scope: "local", Labels: v.labels, CreatedAt: v.created, Mountpoint: `/var/lib/docker/volumes/${v.name}/_data` }))
      return options.format ? found.forEach((v) => out(format(options.format.at(-1), v))) : out(JSON.stringify(found, null, 4))
    }
    case "volume rm": {
      const { options, words } = take(args, { force: NO_VALUE }, { mixed: true })
      for (const w of words) {
        state.change((s) => {
          if (!s.volumes[w] && !options.force) daemon(`get ${w}: no such volume`)
          const user = Object.values(s.containers).find((c) => c.mounts.some((m) => m.name === w))
          if (user) daemon(`remove ${w}: volume is in use - [${user.id}]`)
          delete s.volumes[w]
        })
        removeFolder(state.volumeFolder(w))
        out(w)
      }
      return
    }
    case "network connect":
    case "network disconnect": {
      const { words } = take(args, { ip: VALUE, alias: VALUE, force: NO_VALUE }, { mixed: true })
      return state.change((s) => {
        const c = need(s, words[1])
        if (!s.networks[words[0]]) daemon(`network ${words[0]} not found`)
        const joins = word === "network connect"
        if (joins && (c.networks.includes("none") || c.networkMode.startsWith("container:"))) daemon(c.networks.includes("none") ? "container cannot be connected to multiple networks with one of the networks in private (none) mode" : "container sharing network namespace with another container or host cannot be connected to any other network")
        c.networks = joins ? [...c.networks, words[0]] : c.networks.filter((n) => n !== words[0])
        state.tell("network", joins ? "connect" : "disconnect", words[0], { container: c.id, name: words[0], type: "bridge" })
      })
    }
    case "network create": {
      const { options, words } = take(args, { driver: VALUE, internal: NO_VALUE, label: VALUE }, { short: { d: "driver" }, mixed: true })
      state.change((s) => (s.networks[words[0]] = { name: words[0], driver: options.driver?.[0] ?? "bridge", internal: options.internal !== undefined, labels: pairs(options.label) }))
      return out(newId())
    }
    case "network rm":
      return state.change((s) => args.forEach((n) => (s.networks[n] ? (delete s.networks[n], out(n)) : daemon(`network ${n} not found`))))
    default:
      return fail(`docker: '${argv.slice(0, groups.includes(argv[0]) ? 2 : 1).join(" ")}' is not a docker command.\nSee 'docker --help'`, 125)
  }
}
const removeFolder = (at: string) => rmSync(at, { recursive: true, force: true })

// A leading option that chooses the place it speaks to changes nothing here.
while (argv[0] === "--context" || argv[0] === "--host" || argv[0] === "-H") argv = argv.slice(2)
await main()
