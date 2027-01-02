/**
 * A stand-in Docker for isolated sessions: the port that every call goes through, and the launcher of the program that a session's terminal runs
 * (`docker-standin/docker.ts`). Nothing real is run: no container, no image, no network. What it keeps (containers, images, volumes) is in files under
 * `<dir>`, so it outlives a server's restart as Docker does, and the terminal's program can read it.
 *
 * Each session is a porch with no network and an agent in its network, both described as they were asked for; the look from inside says what `look`
 * says; a volume is a name with whether somebody signed in there, and nothing in it can be had.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { LABEL, LABEL_SERVER, SOCK_IN } from "../../../box/src/container.ts"
import type { AskCounter } from "../../../box/src/own-count.ts"
import type { DockerPort } from "../../../isolated/src/index.ts"
import { WORK } from "./scratch.ts"

const COUNT_IN = "/run/count"
interface Container {
  name: string
  labels: Record<string, string>
  mounts: { src: string; dst: string; readonly: boolean; volume?: true; subpath?: string }[]
  args: string[]
}

export interface StandInDocker {
  port: DockerPort
  /** What the session's terminal runs in place of `docker` (never named docker or claude). */
  program: string
  dir: string
  containers(): Container[]
  /** What holds each session's network. */
  porches(): Container[]
  /** Every call made through the port, in order. */
  calls: string[][]
  /** What the look from inside finds: changed by a test that has something not shut. */
  look: { change?: (seen: Record<string, unknown>) => void }
  /** The closed boxes there are, and whether each is signed in. */
  volumes(): Record<string, Volume>
  /** The volumes the sessions' own folders are, by session. */
  ownVolumes(): string[]
  /** The box, signed in, as after the person did it. */
  signedIn(volume?: string, server?: string): void
  /** No box of this server's was ever made. */
  noBox(): void
  /** What the server asks the counter beside a session: little is written, as long as `written` says nothing else. */
  ask: AskCounter
  written: { bytes: number; files: number }
  /** Docker isn't up: every call says so, until it is put back. */
  down: { now: boolean }
  /** What the terminal's `docker exec` was given: names only. */
  execs(): { name: string; folder: string; before: string[]; names: string[]; given: string[]; args: string[] }[]
}

export interface Volume {
  signedIn: boolean
  labels?: Record<string, string>
  createdAt?: string
}
const OWN = "nebrio-box-home-"
/** The server's own id in these worlds, written before it first starts: its volumes are named and marked by it. */
const SERVER_ID = "srv-5e1f07ad32c9"
export const BOX = `nebrio-box-signin-claude-${SERVER_ID}`
const idOf = (name: string): string => createHash("sha256").update(name).digest("hex")
/** Every value an option was given. */
const all = (args: string[], option: string): string[] => args.flatMap((a, i) => (a === option ? [args[i + 1]!] : []))

export function standInDocker(worldDir: string, state = ""): StandInDocker {
  const dir = path.join(worldDir, "docker")
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (state !== "" && !fs.existsSync(path.join(state, "identity"))) {
    fs.mkdirSync(path.join(state, "identity"), { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(state, "identity", "server-id"), `${SERVER_ID}\n`, { mode: 0o600 })
  }
  const file = path.join(dir, "containers.json")
  const imagesFile = path.join(dir, "images.json")
  const read = <T>(f: string, empty: T): T => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8")) as T
    } catch {
      return empty
    }
  }
  const write = (f: string, v: unknown): void => {
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(v))
    fs.renameSync(`${f}.tmp`, f)
  }
  const containers = (): Container[] => read<Container[]>(file, [])
  const volumesFile = path.join(dir, "volumes.json")
  const volumes = (): Record<string, Volume> => read(volumesFile, {})
  const look: StandInDocker["look"] = {}
  const down = { now: false }
  const calls: string[][] = []
  const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" })
  const no = (stderr: string) => ({ code: 1, stdout: "", stderr })

  const port: DockerPort = async (args, o) => {
    calls.push([...args])
    if (down.now) return no("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?")
    const [cmd, ...rest] = args
    if (cmd === "info") return ok(JSON.stringify({ OSType: "linux", Runtimes: { runc: {} }, Plugins: { Network: ["bridge", "host", "null"] } }))
    if (cmd === "build") {
      const tag = rest[rest.indexOf("-t") + 1]!
      const images = read<Record<string, string>>(imagesFile, {})
      images[tag] = `sha256:${createHash("sha256").update(tag).digest("hex")}`
      write(imagesFile, images)
      return ok()
    }
    if (cmd === "image" && rest[0] === "inspect") {
      const want = rest.at(-1)!
      const images = read<Record<string, string>>(imagesFile, {})
      const id = images[want] ?? Object.values(images).find((x) => x === want)
      if (id && rest.includes("{{.Id}} {{.Size}}")) return ok(`${id} ${want.includes("small") ? 900_000_000 : 1_600_000_000}\n`)
      return id ? ok(`${id}\n`) : no(`Error: No such image: ${want}`)
    }
    if (cmd === "volume") {
      const v = volumes()
      if (rest[0] === "ls") {
        const want = all(rest, "--filter").map((f) => f.replace(/^label=/, "").split("="))
        return ok(Object.entries(v).filter(([, x]) => want.every(([k, is]) => x.labels?.[k!] === is)).map(([n]) => `${n}\n`).join(""))
      }
      const name = rest.at(-1)!
      if (rest[0] === "create") {
        v[name] ??= { signedIn: false, labels: Object.fromEntries(all(rest, "--label").map((l) => l.split("=") as [string, string])), createdAt: new Date().toISOString() }
        write(volumesFile, v)
        return ok(`${name}\n`)
      }
      if (!v[name]) return no(`Error: No such volume: ${name}`)
      if (rest[0] === "rm") {
        if (containers().some((c) => c.mounts.some((m) => m.volume && m.src === name))) return no(`Error response from daemon: remove ${name}: volume is in use`)
        delete v[name]
        write(volumesFile, v)
        fs.rmSync(path.join(dir, "volumes", name), { recursive: true, force: true })
        return ok(`${name}\n`)
      }
      return ok(rest.includes("{{json .}}") ? `${JSON.stringify({ Name: name, Labels: v[name].labels ?? null, CreatedAt: v[name].createdAt ?? "2026-12-01T00:00:00Z" })}\n` : `${name}\n`)
    }
    if (cmd === "events") return new Promise((resolve) => o?.signal?.addEventListener("abort", () => resolve({ code: 137, stdout: "", stderr: "" }), { once: true }))
    if (cmd === "run" && rest.includes("/usr/local/lib/nebrio-box/probe.py")) {
      const asked = JSON.parse(all(rest, "-e").find((e) => e.startsWith("NEBRIO_BOX_CHECK="))!.slice("NEBRIO_BOX_CHECK=".length)) as { shut: boolean; hosts: unknown[]; named?: unknown }
      const seen: Record<string, unknown> = {
        v: 1, interfaces: ["lo"], addresses6: [], routes4: [], routes6: [], address: "refused", address6: "refused", hosts: asked.hosts.map(() => "refused"),
        name: "none", proxied: 403, unix: asked.shut ? "refused" : "not_tried", named: asked.named ? 200 : "not_tried", greeting: 200, otherHost: 403, makersWeb: 400,
      }
      look.change?.(seen)
      return ok(`${JSON.stringify(seen)}\n`)
    }
    if (cmd === "run" && rest.includes("/bin/sh") && !rest.includes("-d")) {
      // The server's own shell in the volume of the sign-in.
      return ok("made\n")
    }
    if (cmd === "run" && rest.includes("--rm")) {
      // One command of the agent's with the box: whether it is signed in, or signing out.
      const [what, did] = rest.slice(rest.lastIndexOf("/opt/claude/claude") + 1)
      const name = all(rest, "--mount").find((m) => m.includes("type=volume"))?.match(/src(?:=|ource=)([^,]+)/)?.[1] ?? BOX
      const v = volumes()
      if (what === "auth" && did === "status") {
        return v[name]?.signedIn ? ok(`${JSON.stringify({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: "person@orchard.example", subscriptionType: "max" })}\n`) : { code: 1, stdout: `${JSON.stringify({ loggedIn: false, authMethod: "none", apiProvider: "firstParty" })}\n`, stderr: "" }
      }
      if (what === "auth" && did === "logout") {
        if (v[name]) v[name].signedIn = false
        write(volumesFile, v)
      }
      return ok()
    }
    if (cmd === "run") {
      const name = rest[rest.indexOf("--name") + 1]!
      const labels: Record<string, string> = {}
      const mounts: Container["mounts"] = []
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--label") {
          const [k, v] = rest[++i]!.split("=")
          labels[k!] = v ?? ""
        } else if (rest[i] === "--mount") {
          const parts = Object.fromEntries(rest[++i]!.split(",").map((p) => p.split("=")))
          mounts.push({ src: parts.src ?? parts.source, dst: parts.dst ?? parts.target, readonly: "readonly" in parts, ...(parts.type === "volume" ? { volume: true as const, ...(parts["volume-subpath"] !== undefined ? { subpath: parts["volume-subpath"] } : {}) } : {}) })
        }
      }
      const others = containers().filter((c) => c.name !== name)
      write(file, [...others, { name, labels, mounts, args: [...args] }])
      // The one beside a session that counts what it wrote waits until it is asked (`ask`).
      if (mounts.some((m) => m.dst === COUNT_IN)) return ok(`${idOf(name)}\n`)
      // Each container says once that it is up, on the porch's socket.
      const porch = name.endsWith("-net") ? { mounts } : containers().find((c) => c.name === `${name}-net`)
      const said = net.connect(path.join(porch!.mounts.find((m) => m.dst === SOCK_IN)!.src, "ready.sock"))
      said.on("error", () => {})
      said.end(`${JSON.stringify({ who: name.endsWith("-net") ? "porch" : "agent", said: "ok" })}\n`)
      return ok(`${idOf(name)}\n`)
    }
    if (cmd === "exec") {
      const name = rest.find((a, i) => i > 0 && containers().some((c) => c.name === a)) ?? rest[0]!
      if (!containers().some((c) => c.name === name)) return no(`Error: No such container: ${name}`)
      if (rest.includes("cat") && rest.includes("/tmp/.sealed-ready")) return ok("ok\n")
      return ok()
    }
    if (cmd === "container" && rest[0] === "inspect") {
      const c = containers().find((x) => x.name === rest[1])
      if (!c) return no(`Error: No such container: ${rest[1]}`)
      // As it was asked for: whatever the server left out of the asking shows here as it would at Docker's.
      const network = all(c.args, "--network")[0] ?? "bridge"
      return ok(
        JSON.stringify([
          {
            Id: idOf(c.name),
            Name: `/${c.name}`,
            State: { Running: true },
            Image: c.args.find((a) => a.startsWith("sha256:")) ?? "",
            Config: { User: all(c.args, "--user")[0] ?? "" },
            NetworkSettings: { Networks: network.startsWith("container:") ? {} : { [network]: {} } },
            Mounts: c.mounts.map((m) => (m.volume ? { Type: "volume", Name: m.src, Source: `/var/lib/docker/volumes/${m.src}/_data`, Destination: m.dst, RW: !m.readonly } : { Type: "bind", Source: m.src, Destination: m.dst, RW: !m.readonly })),
            HostConfig: {
              Mounts: c.mounts.map((m) => (m.volume ? { Type: "volume", Source: m.src, Target: m.dst, ...(m.subpath !== undefined ? { VolumeOptions: { Subpath: m.subpath } } : {}) } : { Type: "bind", Source: m.src, Target: m.dst, ReadOnly: m.readonly })),
              Privileged: c.args.includes("--privileged"), ReadonlyRootfs: c.args.includes("--read-only"), Runtime: all(c.args, "--runtime")[0] ?? "runc", NetworkMode: network,
              SecurityOpt: all(c.args, "--security-opt"), CapAdd: all(c.args, "--cap-add"), CapDrop: all(c.args, "--cap-drop"), PortBindings: {},
            },
          },
        ]),
      )
    }
    if (cmd === "rm") {
      const name = rest.at(-1)!
      const there = containers()
      if (!there.some((c) => c.name === name)) return no(`Error: No such container: ${name}`)
      write(file, there.filter((c) => c.name !== name))
      return ok(`${name}\n`)
    }
    if (cmd === "ps") {
      const filters: string[] = []
      const volume = all(rest, "--filter").find((f) => f.startsWith("volume="))?.slice("volume=".length)
      for (let i = 0; i < rest.length; i++) if (rest[i] === "--filter" && !rest[i + 1]!.startsWith("volume=")) filters.push(rest[++i]!.replace(/^label=/, ""))
      const names = containers()
        .filter((c) => volume === undefined || c.mounts.some((m) => m.volume && m.src === volume))
        .filter((c) => filters.every((f) => {
          const [k, v] = f.split("=")
          return c.labels[k!] === v
        }))
        .map((c) => c.name)
      return ok(names.map((n) => `${n}\n`).join(""))
    }
    return ok()
  }

  const bin = path.join(worldDir, "bin")
  fs.mkdirSync(bin, { recursive: true })
  const program = path.join(bin, "standin-container")
  const script = path.join(WORK, "test", "kit", "docker-standin", "docker.ts")
  fs.writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${script}" --world "${dir}" "$@"\n`, { mode: 0o755 })

  const written: StandInDocker["written"] = { bytes: 4096, files: 3 }
  const ask: AskCounter = (runDir, n) => {
    const at = path.join(runDir, "count")
    if (!containers().some((c) => c.mounts.some((m) => m.dst === COUNT_IN && m.src === at))) return false
    const none = [0, 0] as const
    const c = containers().find((x) => x.mounts.some((m) => m.dst === COUNT_IN && m.src === at))!
    const work = c.args.filter((a) => a.startsWith("work=")).map((_, i) => (i === 0 ? [written.bytes, written.files] : none))
    fs.writeFileSync(path.join(at, "count"), JSON.stringify({ n, capped: false, own: [none], also: [none], work, held: none, signin: 400, most: [[written.bytes, "work0", "build"]], tookMs: 1, cpuMs: 1 }))
    return true
  }

  return {
    port,
    ask,
    written,
    program,
    dir,
    // A session's containers count as one, by the agent's; one that is left alone is seen.
    containers: () => containers().filter((c, _i, l) => !(/-(net|count)$/.test(c.name) && l.some((a) => a.name === c.name.replace(/-(net|count)$/, "")))),
    porches: () => containers().filter((c) => c.name.endsWith("-net")),
    calls,
    look,
    down,
    volumes,
    ownVolumes: () => Object.keys(volumes()).filter((n) => n.startsWith(OWN)).map((n) => n.slice(OWN.length)),
    signedIn: (volume = BOX, server = SERVER_ID) => write(volumesFile, { ...volumes(), [volume]: { labels: { [LABEL]: "1", [LABEL_SERVER]: server }, ...volumes()[volume], signedIn: true } }),
    noBox: () => {
      const { [BOX]: _box, ...others } = volumes()
      write(volumesFile, others)
    },
    execs: () => {
      try {
        return fs.readFileSync(path.join(dir, "execs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
      } catch {
        return []
      }
    },
  }
}

/** Memory for many (this computer's own isn't asked). */
export const plentyOfMemory = (): { totalBytes: number; freeBytes: number } => ({ totalBytes: 64 * 1024 ** 3, freeBytes: 60 * 1024 ** 3 })
/** Plenty of room on every disk (this computer's own isn't asked). */
export const plentyOfRoom = (): { bavail: number; bsize: number; files: number; ffree: number } => ({ bavail: 1e9, bsize: 4096, files: 1e8, ffree: 1e8 })
