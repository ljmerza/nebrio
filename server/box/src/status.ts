/**
 * Whether this computer's container program can hold isolated sessions (`SealedStatus.container`, PROTOCOL §10.3), as its own
 * `docker info` says it. Every sentence is this server's own: nothing Docker prints is passed on, only its version, checked for shape.
 */
import type { SealedStatus } from "../../codec/src/index.ts"
import type { DockerResult } from "./ports.ts"
import { isObj, type Json } from "./util.ts"
import { SAYS } from "./words.ts"
import { DOCKER_OLDEST } from "./values.ts"


export type DockerCan = { ok: true } | { ok: false; why: "no_container_tool" | "cannot_isolate_network"; says: string }

export interface DockerFacts {
  container: SealedStatus["container"]
  can: DockerCan
  at: number
  /** The group of the kernel's tree the person's own programs are in, when containers can be put there too. */
  group?: string
  /** The memory of the machine it runs in, and that machine's system: another than this computer's where it has one of its own. */
  memTotal?: number
  system?: string
  /** The folder it keeps volumes and images in, in that machine. */
  storage?: string
}

const REFUSED = /permission denied/i

/** Reads the answer of `docker info --format '{{json .}}'`. */
export function dockerFacts(r: DockerResult & { asked: boolean }, at: number): DockerFacts {
  const not = (state: "missing" | "not_running" | "no_permission" | "too_old", says: string, cannot: string, version?: string): DockerFacts =>
    ({ container: { state, ...(version ? { version } : {}), says }, can: { ok: false, why: "no_container_tool", says: cannot }, at })
  if (!r.asked || r.missing) return not("missing", SAYS.docker.missing, SAYS.noContainerTool)
  let info: Json | null = null
  try {
    const v: unknown = JSON.parse(r.stdout)
    info = isObj(v) ? v : null
  } catch {
    info = null
  }
  // An older command answers with a good exit code and the trouble inside.
  const errors = info && Array.isArray(info.ServerErrors) ? info.ServerErrors.filter((x) => typeof x === "string").join("\n") : ""
  if (r.code !== 0 || !info || errors !== "") {
    return REFUSED.test(`${r.stderr}\n${errors}`)
      ? not("no_permission", SAYS.docker.noPermission, SAYS.docker.noPermission)
      : not("not_running", SAYS.docker.notRunning, SAYS.noContainerTool)
  }
  const said = typeof info.ServerVersion === "string" && /^\d[0-9A-Za-z.+_~-]{0,39}$/.test(info.ServerVersion) ? info.ServerVersion : undefined
  const major = said ? Number.parseInt(said, 10) : undefined
  if (said && major !== undefined && major < DOCKER_OLDEST) {
    const words = SAYS.docker.olderThanNeeded(said.split(".").slice(0, 2).join("."))
    return not("too_old", words, words, said)
  }
  const runtimes = isObj(info.Runtimes) ? Object.keys(info.Runtimes) : []
  const plugins = isObj(info.Plugins) && Array.isArray(info.Plugins.Network) ? (info.Plugins.Network as unknown[]) : []
  const isolates = info.OSType === "linux" && runtimes.includes("runc") && plugins.includes("bridge")
  return {
    container: { state: "ready", ...(said ? { version: said } : {}), says: isolates ? SAYS.docker.running(said) : SAYS.docker.cannotIsolate(said) },
    can: isolates ? { ok: true } : { ok: false, why: "cannot_isolate_network", says: SAYS.cannotIsolate },
    at,
    ...(typeof info.MemTotal === "number" && info.MemTotal > 0 ? { memTotal: info.MemTotal } : {}), ...(typeof info.OperatingSystem === "string" ? { system: info.OperatingSystem } : {}),
    ...(typeof info.DockerRootDir === "string" && info.DockerRootDir.startsWith("/") ? { storage: info.DockerRootDir } : {}),
    ...(info.CgroupDriver === "systemd" && String(info.CgroupVersion) === "2" ? { group: "user.slice" } : {}),
  }
}
