/**
 * A stand-in for Docker's command line, keeping containers, mounts, images and volumes as the real one reports them: `container inspect` gives
 * the mounts with the source as Docker resolved it (links followed, as the real daemon does) and `HostConfig` from the flags given; it says what
 * the real one says of networks, users and processes; a container that comes up says so on the porch's socket, and the check's look asks the real
 * door behind the porch's mount. It never runs anything. `failAt` makes one call (counted from 0) fail; `before` lets a test act just before a
 * call; `tweak` and `saw` make single things look wrong.
 */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { SOCK_IN } from "../../src/container.ts"
import type { DockerPort, DockerResult } from "../../src/ports.ts"
import { sessionVolume } from "../../src/session-volumes.ts"
import { line, plainAsk } from "./lab.ts"

export interface FakeContainer {
  name: string
  id: string
  image: string
  labels: Record<string, string>
  env: Record<string, string>
  Mounts: { Type: string; Name?: string; Source: string; Destination: string; RW: boolean }[]
  HostConfig: Record<string, unknown>
  running: boolean
  /** Its programs stand still. */
  paused?: boolean
  execs: string[][]
}

/** Not one of the calls that are listened to in a test. */
const there = (p: string): boolean => {
  try {
    fs.accessSync(p)
    return true
  } catch {
    return false
  }
}

/** As the counter sees a folder: blocks and files, and each folder at its top with what lies in it. */
function sizeOf(dir: string, says?: (bytes: number, where: string) => void): [bytes: number, files: number] {
  let [bytes, files] = [0, 0]
  const own = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (!own) return [0, 0]
  bytes += own.blocks * 512
  files++
  if (!own.isDirectory()) return [bytes, files]
  let loose = 0
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    // The real one may look into what its owner shut; this one can't.
  }
  for (const e of names) {
    const [b, n] = sizeOf(path.join(dir, e))
    bytes += b
    files += n
    if (n > 1) says?.(b, e)
    else loose += b
  }
  says?.(loose, "")
  return [bytes, files]
}

class Kept {
  calls: string[][] = []
  containers = new Map<string, FakeContainer>()
  images = new Map<string, string>()
  /** Each volume with its labels. */
  volumes = new Map<string, Record<string, string>>()
  /** Where the files of the one volume a test looks into lie; null: there are none, and nothing is asked of them. */
  volumeFiles: string | null = null
  /** A Docker from before one file of a volume could be mounted. */
  noSubpath = false
  failAt = -1
  /** What the counter beside a session finds in the session's own folder with Docker, by session; `du`: for all others. What it finds on this computer is what lies there. */
  readonly duOf = new Map<string, { bytes: number; inodes: number }>()
  du = { bytes: 4096, inodes: 3 }
  /** Files without a name that are held open. */
  held: [bytes: number, files: number] = [0, 0]
  signin = 400
  /** Where Docker keeps its volumes; null: as much as nobody could fill. */
  room = { total: 2e15, bytes: 1e15, files: 1e9, ffree: 1e9 }
  /** Of the machine the containers run in. */
  memory: { total: number; free: number } | null = null
  /** Whether it counts at all, and how long it says that took. */
  counts = true
  tookMs = 5
  /** How often it was asked. */
  counted = 0
  /** Fails every call this says. */
  failWhen: ((args: string[]) => boolean) | null = null
  info: Record<string, unknown> = { OSType: "linux", Runtimes: { runc: {} }, Plugins: { Network: ["bridge", "host", "null"] } }
  /** Adds an extra mount to every container made (what a changed daemon might do). */
  extraMount: { Type: string; Source: string; Destination: string; RW: boolean } | null = null
  private n = 0

  plain(args: string[]): DockerResult {
    if (this.calls.length - 1 === this.failAt || this.failWhen?.(args)) return { code: 1, stdout: "", stderr: "Error response from daemon: made to fail" }
    return this.answer(args)
  }

  private answer(a: string[]): DockerResult {
    const okr = (stdout = ""): DockerResult => ({ code: 0, stdout, stderr: "" })
    const no = (stderr: string): DockerResult => ({ code: 1, stdout: "", stderr })
    switch (a[0]) {
      case "info":
        return okr(JSON.stringify(this.info))
      case "image": {
        if (a[1] !== "inspect") return no("unknown")
        const ref = a[a.length - 1]
        const id = this.images.get(ref) ?? ([...this.images.values()].includes(ref) ? ref : undefined)
        return id ? okr(`${id}\n`) : no(`Error: No such image: ${ref}`)
      }
      case "build": {
        const t = a[a.indexOf("-t") + 1]
        const dir = a[a.length - 1]
        if (!fs.existsSync(a.includes("-f") ? a[a.indexOf("-f") + 1] : path.join(dir, "Dockerfile"))) return no("no Dockerfile")
        const id = `sha256:${createHash("sha256").update(`${t}${this.n++}`).digest("hex")}`
        this.images.set(t, id)
        return okr(`${id}\n`)
      }
      case "run":
        return this.run(a)
      case "exec": {
        let k = 1
        while (k < a.length && a[k].startsWith("-")) k += a[k] === "-u" || a[k] === "-w" || a[k] === "-e" ? 2 : 1
        const c = this.containers.get(a[k])
        if (!c || !c.running) return no(`Error response from daemon: No such container: ${a[k]}`)
        if (c.paused) return no(`Error response from daemon: Container ${a[k]} is paused, unpause the container before exec`)
        c.execs.push(a.slice(k + 1))
        return okr("")
      }
      case "container": {
        if (a[1] !== "inspect") return no("unknown")
        const c = this.containers.get(a[2])
        if (!c) return no(`Error: No such container: ${a[2]}`)
        return okr(JSON.stringify([{ Name: `/${c.name}`, Id: c.id, Image: c.image, Config: { Labels: c.labels }, Mounts: c.Mounts, HostConfig: c.HostConfig, State: { Running: c.running } }]))
      }
      case "pause": case "unpause": {
        const c = this.containers.get(a[1]!)
        if (!c) return no(`Error response from daemon: No such container: ${a[1]}`)
        const still = a[0] === "pause"
        if ((c.paused === true) === still) return no(`Error response from daemon: Container ${a[1]} is ${still ? "already paused" : "not paused"}`)
        c.paused = still
        return okr(`${a[1]}\n`)
      }
      case "rm": {
        const name = a[a.length - 1]
        this.containers.delete(name)
        return okr(`${name}\n`)
      }
      case "ps": {
        const filters: [string, string][] = []
        const vol = a.find((x) => x.startsWith("volume="))?.slice(7)
        if (vol !== undefined) return okr([...this.containers.values()].filter((c) => c.Mounts.some((m) => m.Name === vol)).map((c) => `${c.name}\n`).join(""))
        for (let k = 0; k < a.length; k++) if (a[k] === "--filter") {
          const f = a[k + 1].replace(/^label=/, "")
          const eq = f.indexOf("=")
          filters.push([f.slice(0, eq), f.slice(eq + 1)])
        }
        const names = [...this.containers.values()].filter((c) => filters.every(([k, v]) => c.labels[k] === v)).map((c) => c.name)
        return okr(names.map((n) => `${n}\n`).join(""))
      }
      case "volume": {
        const name = a[a.length - 1]
        if (a[1] === "ls") {
          const [k, v] = (a.find((x) => x.startsWith("label="))?.slice(6) ?? "").split("=")
          return okr([...this.volumes].filter(([, l]) => l[k] === v).map(([x]) => `${x}\n`).join(""))
        }
        if (a[1] === "create") {
          // As the real one: one that is there is given as it is, whatever labels are asked for.
          if (!this.volumes.has(name)) this.volumes.set(name, Object.fromEntries(a.flatMap((x, i) => (a[i - 1] === "--label" ? [[x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]] : []))))
          return okr(`${name}\n`)
        }
        if (a[1] === "inspect" || a[1] === "rm") {
          if (!this.volumes.has(name)) return no(`Error response from daemon: get ${name}: no such volume`)
          if (a[1] === "rm") {
            if ([...this.containers.values()].some((c) => c.Mounts.some((m) => m.Name === name))) return no(`Error response from daemon: remove ${name}: volume is in use`)
            this.volumes.delete(name)
            // By another program: what this one opens is listened to in a test.
            if (this.volumeFiles && !name.startsWith(sessionVolume(""))) spawnSync("find", [this.volumeFiles, "-mindepth", "1", "-delete"])
            return okr(`${name}\n`)
          }
          if (a.includes("{{json .}}")) return okr(`${JSON.stringify({ Name: name, Driver: "local", CreatedAt: "2026-12-23T10:00:00Z", Labels: this.volumes.get(name), Mountpoint: `/var/lib/docker/volumes/${name}/_data` })}\n`)
          return okr(`${name}\n`)
        }
        return okr("")
      }
      default:
        return no(`unknown command ${a[0]}`)
    }
  }

  private run(a: string[]): DockerResult {
    const c: FakeContainer = { name: "", id: createHash("sha256").update(`c${this.n++}`).digest("hex"), image: a[a.length - 1], labels: {}, env: {}, Mounts: [], HostConfig: {}, running: true, execs: [] }
    const hc: Record<string, unknown> = { Privileged: false, ReadonlyRootfs: false, Runtime: "runc", NetworkMode: "default", SecurityOpt: [], CapAdd: [], CapDrop: [], PidMode: "", Devices: [], DeviceRequests: null, Tmpfs: {} }
    for (let k = 1; k < a.length - 1; k++) {
      const v = a[k + 1]
      switch (a[k]) {
        case "--name": c.name = v; k++; break
        case "--label": { const eq = v.indexOf("="); c.labels[v.slice(0, eq)] = v.slice(eq + 1); k++; break }
        case "-e": { const eq = v.indexOf("="); c.env[v.slice(0, eq)] = v.slice(eq + 1); k++; break }
        case "--runtime": hc.Runtime = v; k++; break
        case "--network": hc.NetworkMode = v; k++; break
        case "--security-opt": (hc.SecurityOpt as string[]).push(v); k++; break
        case "--cap-add": (hc.CapAdd as string[]).push(`CAP_${v}`); k++; break
        case "--cap-drop": (hc.CapDrop as string[]).push(v); k++; break
        case "--read-only": hc.ReadonlyRootfs = true; break
        case "--privileged": hc.Privileged = true; break
        case "--tmpfs": { const i = v.indexOf(":"); (hc.Tmpfs as Record<string, string>)[v.slice(0, i)] = v.slice(i + 1); k++; break }
        case "--mount": {
          const parts = Object.fromEntries(v.split(",").map((p) => (p.includes("=") ? [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)] : [p, "true"])))
          if (parts.type === "volume") {
            // As the real one: a volume that isn't there is made by being mounted, and where it lies is none of the caller's.
            if (!this.volumes.has(parts.src)) this.volumes.set(parts.src, {})
            const sub = parts["volume-subpath"]
            if (sub !== undefined && this.noSubpath) return { code: 125, stdout: "", stderr: `invalid argument "${v}" for "--mount" flag: unexpected key 'volume-subpath' in 'volume-subpath=${sub}'` }
            if (sub !== undefined && this.volumeFiles && path.dirname(this.volumeFiles).endsWith(parts.src) && !there(path.join(this.volumeFiles, sub))) return { code: 125, stdout: "", stderr: `Error response from daemon: cannot access path /${sub}: no such file or directory` }
            ;((hc.Mounts ??= []) as object[]).push({ Type: "volume", Source: parts.src, Target: parts.dst, ...(sub !== undefined ? { VolumeOptions: { Subpath: sub } } : {}) })
            c.Mounts.push({ Type: "volume", Name: parts.src, Source: `/var/lib/docker/volumes/${parts.src}/_data`, Destination: parts.dst, RW: parts.readonly !== "true" })
            k++
            break
          }
          if (parts.type !== "bind") return { code: 125, stdout: "", stderr: "only binds here" }
          let source: string
          try {
            // The daemon follows links in a bind's source, as the real one does.
            source = fs.realpathSync(parts.src)
          } catch {
            return { code: 125, stdout: "", stderr: `invalid mount config: bind source path does not exist: ${parts.src}` }
          }
          c.Mounts.push({ Type: "bind", Source: source, Destination: parts.dst, RW: parts.readonly !== "true" })
          k++
          break
        }
        case "-d": case "--init": break
        default:
          if (a[k].startsWith("--") && !a[k].includes("=") && k + 1 < a.length - 1 && !a[k + 1].startsWith("-")) k++
          else if (["-w", "--hostname", "--memory", "--memory-swap", "--pids-limit", "--cpus", "--ulimit", "--log-driver", "--sysctl", "--dns", "--dns-search", "--entrypoint", "--oom-score-adj"].includes(a[k])) k++
      }
    }
    if (this.containers.has(c.name)) return { code: 125, stdout: "", stderr: `Conflict. The container name "/${c.name}" is already in use` }
    if (this.extraMount) c.Mounts.push(this.extraMount)
    c.HostConfig = hc
    this.containers.set(c.name, c)
    return { code: 0, stdout: `${c.id}\n`, stderr: "" }
  }
  names(): string[] {
    return [...this.containers.keys()]
  }

  /** Where a container's mount comes from on this computer. */
  source(name: string, dst: string): string {
    const c = this.containers.get(name)
    const m = c?.Mounts.find((x) => x.Destination === dst)
    if (!m) throw new Error(`no mount ${dst} in ${name}`)
    return m.Source
  }

}

type Inspected = { Id: string; HostConfig: Record<string, any>; NetworkSettings: { Networks: Record<string, any> }; Mounts: any[]; State: Record<string, any>; Config: Record<string, any>; Image: string; [k: string]: any }
type Seen = Record<string, any>

export class FakeDocker extends Kept {
  /** Changes what `container inspect` says of one of the two. */
  tweak: ((which: "porch" | "agent", c: Inspected) => void) | null = null
  /** Changes what the look inside saw; a string is printed as it is. */
  saw: ((s: Seen) => Seen | string) | null = null
  lookCode = 0
  /** Runs before a call is answered. */
  before: ((args: string[]) => void | Promise<void>) | null = null
  /** Docker doesn't answer at all to what this says. */
  silent: ((args: string[]) => boolean) | null = null
  /** Answers a call in the usual one's place; undefined: as usual. */
  instead: ((args: string[], o?: Parameters<DockerPort>[1]) => Promise<DockerResult> | undefined) | null = null
  hears: ((l: string) => void)[] = []
  /** A command of the agent's own in a container that is gone afterwards; never the real one. */
  agent: ((args: string[]) => DockerResult | Promise<DockerResult>) | null = null
  /** A container that has the volume whole, runs a shell and never the agent. */
  shell: ((args: string[]) => DockerResult | Promise<DockerResult>) | null = null
  /** The image's own program in Codex's folder (image/codex.py): in a session's container, or in one that is gone afterwards. */
  codex: ((args: string[]) => DockerResult | Promise<DockerResult>) | null = null
  /** The container that reads what the agent asks at its first start. */
  first: ((args: string[]) => DockerResult | Promise<DockerResult>) | null = null
  /** The number of a container's first program on this computer, where a test needs one. */
  readonly pids = new Map<string, number>()
  /** What each `run` was asked, by the container's name. */
  runs = new Map<string, string[]>()

  /** What a container says when it is up; null: nothing at all. */
  says: ((who: "porch" | "agent") => string | null) = () => "ok"

  readonly port: DockerPort = async (args, o) => {
    this.calls.push([...args])
    await this.before?.(args)
    const other = this.instead?.(args, o)
    if (other) return other
    if (this.silent?.(args)) return { code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon at unix:///x. Is the docker daemon running?" }
    if (args[0] === "events") {
      return new Promise((done) => {
        const hear = o!.onLine!
        this.hears.push(hear)
        o!.signal!.addEventListener("abort", () => {
          this.hears = this.hears.filter((h) => h !== hear)
          done({ code: 0, stdout: "", stderr: "" })
        })
      })
    }
    if (args[0] === "update") return { code: 0, stdout: "", stderr: "" }
    if (args[0] === "rm") {
      const name = args[args.length - 1]!
      if (!this.containers.has(name)) return { code: 1, stdout: "", stderr: `Error response from daemon: No such container: ${name}` }
      return this.plain(args)
    }
    const inCodexs = args.includes("/usr/local/lib/nebrio-box/codex.py")
    if (inCodexs && args[0] === "exec") {
      const r = this.plain(args)
      return r.code === 0 && this.codex ? this.codex(args) : r
    }
    if (args[0] === "run") {
      const name = args[args.indexOf("--name") + 1]!
      this.runs.set(name, args)
      if (args.includes("/usr/local/lib/nebrio-box/ask.py")) return this.first ? this.first(args) : { code: 125, stdout: "", stderr: "nothing to ask here" }
      if (inCodexs) return this.codex ? this.codex(args) : { code: 125, stdout: "", stderr: "no Codex here" }
      if (args.includes("/usr/bin/timeout") && !args.includes("/opt/claude/claude")) return this.shell ? this.shell(args) : { code: 125, stdout: "", stderr: "no shell here" }
      if (args.includes("/usr/bin/timeout")) return this.agent ? this.agent(args) : { code: 125, stdout: "", stderr: "no agent here" }
      if (args.includes("--rm")) return this.#look(args)
      const r = this.plain(args)
      if (r.code === 0 && !name.endsWith("-count")) await this.#up(name)
      return r
    }
    if (args[0] === "container" && args[1] === "inspect") {
      const c = this.containers.get(args[2]!)
      if (!c) return this.plain(args)
      return { code: 0, stdout: JSON.stringify([this.#inspected(c)]), stderr: "" }
    }
    return this.plain(args)
  }

  /** The server asks the counter beside a session (`askCounter`): answered at once, as count.py writes it. False: nobody waits there. */
  readonly ask = (runDir: string, n: number, _most: number): boolean => {
    const at = path.join(runDir, "count")
    const c = [...this.containers.values()].find((x) => x.name.endsWith("-count") && x.Mounts.some((m) => m.Destination === "/run/count" && m.Source === at))
    if (!c || !this.counts) return false
    this.counted++
    const said = this.runs.get(c.name)!
    const session = c.name.replace(/^nebrio-box-|-count$/g, "")
    const most: [number, string, string][] = []
    const places = (kind: string): [number, number][] =>
      said.filter((a) => a.startsWith(`${kind}=`)).map((a, i) => {
        const inside = a.slice(kind.length + 1).replace(/^\d+:/, "")
        const m = c.Mounts.find((x) => x.Destination === inside)!
        if (m.Type === "volume") {
          const { bytes, inodes } = this.duOf.get(session) ?? this.du
          most.push([bytes, `${kind}${i}`, ""])
          return [bytes, inodes]
        }
        return sizeOf(m.Source, (bytes, where) => most.push([bytes, `${kind}${i}`, where]))
      })
    const answer = { n, capped: false, own: places("own"), also: places("also"), work: places("work"), held: this.held, signin: this.signin, room: this.room, memory: this.memory, tookMs: this.tookMs, cpuMs: this.tookMs }
    fs.writeFileSync(path.join(at, "count"), JSON.stringify({ ...answer, most: most.sort((a, b) => b[0] - a[0]).slice(0, 64) }))
    return true
  }

  /** Each says once on the porch's socket that it is up. */
  async #up(name: string): Promise<void> {
    const who = name.endsWith("-net") ? "porch" as const : "agent" as const
    const porch = who === "porch" ? name : `${name}-net`
    const said = this.says(who)
    if (said === null || !this.containers.get(porch)?.Mounts.some((m) => m.Destination === SOCK_IN)) return
    await new Promise<void>((done) => {
      const s = net.connect(path.join(this.source(porch, SOCK_IN), "ready.sock"))
      s.on("error", () => done())
      s.on("close", () => done())
      s.on("connect", () => s.end(`${JSON.stringify({ who, said })}\n`))
    })
  }

  #inspected(c: FakeContainer): Inspected {
    const args = this.runs.get(c.name)!
    const network = c.HostConfig.NetworkMode as string
    const v: Inspected = {
      Id: c.id, Name: `/${c.name}`, Image: c.image, Mounts: structuredClone(c.Mounts), State: { Running: c.running, Paused: c.paused === true, Pid: this.pids.get(c.name) ?? 0 },
      Config: { Labels: c.labels, User: args[args.indexOf("--user") + 1] }, HostConfig: { ...structuredClone(c.HostConfig), PortBindings: {}, IpcMode: "private", UTSMode: "", GroupAdd: null, VolumesFrom: null, Links: null },
      NetworkSettings: { Networks: network === "none" ? { none: { IPAddress: "", Gateway: "" } } : {} },
    }
    this.tweak?.(c.name.endsWith("-net") ? "porch" : "agent", v)
    return v
  }

  /** What probe.py says in a container that is as it should be; the door is really asked. */
  async #look(args: string[]) {
    const say = args[args.indexOf("-e") + 1]!
    const ask = JSON.parse(say.slice(say.indexOf("=") + 1)) as { host: string; path: string; named?: [string, number]; word: string; shut: boolean; hosts: unknown[]; asks: object; name: string }
    const porch = [...this.containers.values()].find((c) => `container:${c.id}` === args[args.indexOf("--network") + 1])
    if (!porch) return { code: 125, stdout: "", stderr: "no such network" }
    const door = path.join(this.source(porch.name, SOCK_IN), "door.sock")
    const auth = { authorization: `Bearer ${ask.word}`, host: ask.host }
    const body = JSON.stringify(ask.asks)
    const seen: Seen = {
      v: 1, interfaces: ["lo"], addresses6: [], routes4: [], routes6: ["lo"], address: "refused", address6: "refused",
      name: (await line(door, { t: "name", name: ask.name })).a?.ok === true ? "found" : "none",
      proxied: ["no_answer", "not_open"].includes(String((await line(door, { t: "connect", to: ask.name, port: 443 })).a?.why)) ? 502 : 403,
      hosts: ask.hosts.map(() => "refused"), unix: ask.shut ? "refused" : "not_tried",
      named: ask.named ? (await plainAsk(door, { t: "maker" }, { path: "/door", headers: auth })).status : "not_tried",
      greeting: (await plainAsk(door, { t: "maker" }, { path: "/door", headers: auth })).status,
      otherHost: (await plainAsk(door, { t: "maker" }, { method: "POST", path: ask.path, headers: { ...auth, host: ask.name }, body })).status,
      makersWeb: (await plainAsk(door, { t: "maker" }, { method: "POST", path: ask.path, headers: auth, body })).status,
    }
    const out = this.saw ? this.saw(seen) : seen
    return { code: this.lookCode, stdout: typeof out === "string" ? out : `${JSON.stringify(out)}\n`, stderr: "" }
  }

  /** Docker tells that a container was joined to a network. */
  joined(id: string): void {
    for (const h of this.hears) h(JSON.stringify({ Type: "network", Action: "connect", Actor: { ID: "n1", Attributes: { container: id, name: "bridge", type: "bridge" } } }))
  }
  /** And that a program in it was ended for want of memory. */
  outOfMemory(name: string): void {
    for (const h of this.hears) h(JSON.stringify({ Type: "container", Action: "oom", Actor: { ID: this.containers.get(name)!.id, Attributes: { name } } }))
  }
  /** And that one died. */
  died(id: string): void {
    for (const h of this.hears) h(JSON.stringify({ Type: "container", Action: "die", Actor: { ID: id, Attributes: { name: "x", exitCode: "137" } } }))
  }
}
