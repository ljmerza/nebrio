/**
 * What the commands need of this computer: the service, the agents' places, the container program, the newest release. One port, so that a test
 * hands in a made-up computer and nothing real is run, asked or changed.
 */
import { execFile, spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { realDocker } from "../../box/src/ports.ts"
import { SERVICE_VARIABLE } from "../../upkeep/src/names.ts"
import { lookAtProcesses } from "../../upkeep/src/processes.ts"
import { githubReleases, releaseAddress, type ReleaseAddress } from "../../upkeep/src/upkeep/releases.ts"
import { findAgent, type Found } from "./agents-found.ts"
import { addressesToTell, networksHere, WAY_IN_PORT } from "../../way-in/src/index.ts"
import type { DoctorCheck } from "../../../contract/ts/cli.ts"
import { whoHolds } from "./port-holder.ts"
import { runsInsideContainer, type MachineLook } from "./machine.ts"
import { STATE_VARIABLE } from "./names.ts"
import { ASK_PROGRAM_MS, OUTPUT_BYTES, START_WAIT_MS, MACHINE_FILE_CHARS, VERSION_CHARS } from "./numbers.ts"
import { PROGRAM_FOLDER, programVersion } from "./whereabouts.ts"
import type { OlderHost } from "./older-program.ts"
import type { ServiceInputs, ServiceRun } from "./service.ts"

export interface Host {
  /** This program's own folder and version, and the Node that runs it. */
  programFolder: string
  version: string
  node: string
  /** The service, for a program at this place. */
  service(program: string[]): ServiceInputs
  /** Starts the server by itself, where nothing keeps services: it runs on when this command and its terminal end. Gives what makes it end again. */
  startAlone(program: string[], more?: Record<string, string>): () => void
  /** Whether a port can be opened here now, and who has it, as far as the system says. */
  portFree(port: number): Promise<boolean>
  portHolder(port: number): Promise<string | null>
  agents(): { claude: Found; codex: Found }
  docker(): Promise<{ state: "ok"; version: string } | { state: "missing" | "no_answer" | "refused" }>
  /** `not_published`: this program doesn't know yet where its releases are. */
  newest(): Promise<{ kind: "version"; version: string } | { kind: "none" | "not_published" | "not_reached" }>
  /** Whether what runs below a session can be looked at here. */
  processes(): Promise<{ state: DoctorCheck["state"]; says: string; why?: string }>
  /** How far this computer's clock is off, or whether the system keeps it right by itself. Null: nobody could say. */
  clock(): Promise<{ offMs: number } | { kept: boolean } | null>
  /** Free room where this folder is, or would be. */
  freeBytes(at: string): number | null
  /** The addresses a phone could reach this computer at, as the server would tell them. */
  addresses(): string[]
  now(): number
  older: OlderHost
}

export interface HostInputs {
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
}

/** One program with its words, never through a shell; its output only as far as a message needs it. */
export const run: ServiceRun = (program, args) =>
  new Promise((resolve) => {
    execFile(program, args, { timeout: START_WAIT_MS, killSignal: "SIGKILL", maxBuffer: OUTPUT_BYTES, encoding: "utf8" }, (e, out, err) => {
      const code = (e as { code?: unknown } | null)?.code
      resolve(e === null ? { code: 0, out: out + err } : { code: typeof code === "number" ? code : null, out: code === "ENOENT" ? `${program} isn't there.` : out + err })
    }).stdin?.end()
  })

export function machineLook(o: Pick<HostInputs, "env" | "platform">): MachineLook {
  return {
    ...o,
    exists: (p) => fs.existsSync(p),
    read(p) {
      try {
        return fs.readFileSync(p, "utf8").slice(0, MACHINE_FILE_CHARS)
      } catch {
        return null
      }
    },
    interfaces: () => os.networkInterfaces(),
    list(p) {
      try {
        return fs.readdirSync(p)
      } catch {
        return []
      }
    },
  }
}

export function realHost(o: HostInputs): Host {
  const service = (program: string[]): ServiceInputs => ({
    platform: o.platform,
    home: o.home,
    program,
    pathVar: o.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    env: { [SERVICE_VARIABLE]: "1", ...(o.env[STATE_VARIABLE] ? { [STATE_VARIABLE]: path.resolve(o.env[STATE_VARIABLE]!) } : {}) },
    ...(process.getuid ? { uid: process.getuid() } : {}),
    inContainer: runsInsideContainer(machineLook(o)),
    run,
  })
  /** One question to where the releases are, for the version and for the time in its answer. Nothing of this computer is in it. */
  let asked: Promise<{ newest: Awaited<ReturnType<Host["newest"]>>; offMs?: number }> | undefined
  const releases = () => (asked ??= askReleases(releaseAddress(), fetch, Date.now))
  return {
    programFolder: PROGRAM_FOLDER,
    version: programVersion(),
    node: process.execPath,
    service,
    startAlone(program, more = {}) {
      const i = service(program)
      const { [SERVICE_VARIABLE]: _notOne, ...env } = { ...o.env, ...i.env, ...more }
      const child = spawn(program[0]!, [...program.slice(1), "run"], { cwd: o.home, detached: true, stdio: "ignore", env })
      child.on("error", () => {})
      child.unref()
      return () => void child.kill("SIGTERM")
    },
    portFree,
    portHolder: (port) => whoHolds(port, { platform: o.platform, run }),
    agents: () => ({ claude: findAgent("claude", o), codex: findAgent("codex", o) }),
    async docker() {
      const r = await realDocker()(["version", "--format", "{{.Server.Version}}"], { timeoutMs: ASK_PROGRAM_MS })
      if (r.missing) return { state: "missing" }
      if (r.code === 0) return { state: "ok", version: r.stdout.trim().slice(0, VERSION_CHARS) }
      return { state: r.stderr.trim() === "" ? "no_answer" : "refused" }
    },
    newest: async () => (await releases()).newest,
    processes: () => lookAtProcesses(),
    async clock() {
      const { offMs } = await releases()
      if (offMs !== undefined) return { offMs }
      if (o.platform !== "linux") return null
      const r = await run("timedatectl", ["show", "--property=NTPSynchronized", "--value"])
      return r.code === 0 && /^(yes|no)$/.test(r.out.trim()) ? { kept: r.out.trim() === "yes" } : null
    },
    freeBytes(at) {
      for (let p = at; ; p = path.dirname(p)) {
        try {
          const s = fs.statfsSync(p)
          return s.bavail * s.bsize
        } catch {
          if (p === path.dirname(p)) return null
        }
      }
    },
    addresses() {
      const cards = os.networkInterfaces()
      return addressesToTell(cards, WAY_IN_PORT, networksHere(o.platform)(cards)).map((a) => a.host)
    },
    now: () => Date.now(),
    older: {
      run,
      async heldPorts(ports) {
        const free = await Promise.all(ports.map(portFree))
        return ports.filter((_p, i) => !free[i])
      },
    },
  }
}

/** Tried on every address, as the way in is opened, and on loopback, as the hooks are: a Mac lets the one in beside the other. */
export async function portFree(port: number): Promise<boolean> {
  const opens = (host: string): Promise<boolean> => new Promise((resolve) => {
    const s = net.createServer()
    s.once("error", (e) => resolve((e as NodeJS.ErrnoException).code !== "EADDRINUSE"))
    s.listen({ port, host, exclusive: true }, () => s.close(() => resolve(true)))
  })
  return (await opens("127.0.0.1")) && (await opens("::"))
}

export async function askReleases(at: ReleaseAddress | null, ask: typeof fetch, now: () => number): Promise<{ newest: Awaited<ReturnType<Host["newest"]>>; offMs?: number }> {
  if (at === null) return { newest: { kind: "not_published" } }
  let offMs: number | undefined
  const source = githubReleases(at, {
    fetch: (async (url: string, init: RequestInit) => {
      const before = now()
      const res = await ask(url, init)
      const said = Date.parse(res.headers.get("date") ?? "")
      // The date has whole seconds, and the way takes a moment: half of it is on the way back.
      if (Number.isFinite(said)) offMs = Math.round((before + now()) / 2 - said)
      return res
    }) as typeof fetch,
  })
  const r = await source.latest()
  return { newest: r.kind === "release" ? { kind: "version", version: r.release.version } : { kind: r.kind === "none" ? "none" : "not_reached" }, ...(offMs !== undefined ? { offMs } : {}) }
}

