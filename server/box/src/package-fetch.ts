/**
 * Fetching a package for the store (DESIGN §10.18, SAFETY TS-78): one file, at an address made here from its
 * name and version, at the registry its kind of lock file belongs to. No address out of a lock file is ever seen here, no
 * sign-in or cookie sent, and nothing followed but to that registry's own file host. What comes is written down and summed,
 * never opened. As the door does it, a name is judged by where it points at that moment, and the other side has to prove it.
 */
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import tls from "node:tls"
import { createHash } from "node:crypto"
import type { LockedPackage } from "../../files/src/work/types.ts"
import { Addresses, type Own } from "./door/addresses.ts"
import type { DoorNet } from "./door/door.ts"
import { fetchAsk, registryOf } from "./door/registries.ts"
import { isObj } from "./util.ts"

export type From = LockedPackage["registry"]
type LockedFile = LockedPackage["files"][number]

/** The hosts of each registry: `ask` says where a file is, `files` has them. Both have to be on a session's list. */
export const HOSTS_OF: Record<From, { ask: string; files: string }> = {
  npm: { ask: "registry.npmjs.org", files: "registry.npmjs.org" },
  pypi: { ask: "pypi.org", files: "files.pythonhosted.org" },
  crates: { ask: "index.crates.io", files: "static.crates.io" },
}

export interface FetchTimes {
  /** One file, whole; how long nothing may come; everything for one session. */
  oneMs: number
  idleMs: number
  allMs: number
}
/** 200 MB in two minutes is an ordinary home's line; a registry that says nothing for 20 s has stopped; a large project's packages take minutes. */
export const FETCH_TIMES: FetchTimes = { oneMs: 120_000, idleMs: 20_000, allMs: 20 * 60_000 }
/** DESIGN §10.18. A compiler or a browser packed as a package has some tens of MB; one that is larger is fetched by the session itself, and only this place stays empty. */
export const EACH_MAX = 200 * 1024 * 1024
/** PyPI's list of one version's files: a kilobyte each, and some have thousands. */
const LIST_MAX = 16 * 1024 * 1024
/** A registry sends on to its file host once, and that perhaps to its mirror. */
const TURNS_MAX = 3
/** Python in the session's image (`src/image/Dockerfile`: Ubuntu 24.04). */
const PYTHON = 312

export interface FetchDeps {
  net: DoorNet
  own: () => Own
  times: FetchTimes
  eachBytes: number
  /** This computer's processor, as Node calls it. */
  arch: string
}

/** The path of a package's file at its registry; null when name or version aren't what it takes. PyPI's has to be asked for. */
export function pathOf(p: Pick<LockedPackage, "registry" | "name" | "version">): string | null {
  const at = p.registry === "npm" ? `/${p.name}/-/${p.name.slice(p.name.lastIndexOf("/") + 1)}-${p.version}.tgz` : p.registry === "crates" ? `/crates/${p.name}/${p.version}/download` : `/pypi/${p.name}/${p.version}/json`
  return fetchAsk(registryOf(HOSTS_OF[p.registry][p.registry === "pypi" ? "ask" : "files"])!, null, { method: "GET", url: at, accept: "", gitProtocol: "" })?.path ?? null
}

/** How well a file from PyPI fits the session's computer; 0: not at all. */
export function fits(file: string, arch: string): number {
  if (/\.(tar\.gz|zip)$/.test(file)) return 1
  const m = /-([^-]+)-([^-]+)-([^-]+)\.whl$/.exec(file)
  if (!m) return 0
  const [py, abi, on] = m.slice(1).map((x) => x.split(".")) as [string[], string[], string[]]
  const cpu = arch === "arm64" ? "aarch64" : arch === "x64" ? "x86_64" : arch
  if (!on.some((x) => x === "any" || (/^(manylinux|linux)/.test(x) && x.endsWith(`_${cpu}`)))) return 0
  if (py.includes(`cp${PYTHON}`)) return 4
  if (abi.includes("abi3") && py.some((x) => /^cp3\d+$/.test(x) && Number(x.slice(2)) <= PYTHON)) return 3
  return py.includes("py3") ? 2 : 0
}

/**
 * Fetches one of a package's files to `to` (a path of the store's own, not there yet). Gives which of them it is, how many
 * bytes, and what it is called at PyPI; null: none of them came as it was asked for.
 */
export async function fetchPackage(d: FetchDeps, p: LockedPackage, to: string, signal: AbortSignal): Promise<{ file: LockedFile; bytes: number; name?: string } | null> {
  const from = HOSTS_OF[p.registry]
  const path = pathOf(p)
  if (path === null || p.files.length === 0) return null
  const over = AbortSignal.any([signal, AbortSignal.timeout(d.times.oneMs)])
  if (p.registry !== "pypi") {
    const file = p.files.find((f) => f.algorithm === "sha512") ?? p.files[0]!
    const bytes = await toFile(d, from.files, from.files, path, file, to, over)
    return bytes === null ? null : { file, bytes }
  }
  const parts: Buffer[] = []
  if ((await get(d, from.ask, from.files, path, LIST_MAX, (b) => void parts.push(b), over)) === null) return null
  let best: { file: LockedFile; name: string; path: string; fit: number } | null = null
  try {
    const v: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"))
    for (const u of isObj(v) && Array.isArray(v.urls) ? v.urls : []) {
      if (!isObj(u) || typeof u.url !== "string" || typeof u.filename !== "string" || !isObj(u.digests)) continue
      const file = p.files.find((f) => f.algorithm === "sha256" && f.sum === (u.digests as Record<string, unknown>).sha256)
      const at = new URL(u.url)
      const fit = fits(u.filename, d.arch)
      // The list says where, but only at the registry's own file host, and only with a path as that has them.
      if (!file || at.protocol !== "https:" || at.host !== from.files || !u.url.startsWith(`https://${from.files}${at.pathname}`) || !at.pathname.endsWith(`/${u.filename}`)) continue
      if (fit > (best?.fit ?? 0)) best = { file, name: u.filename, path: at.pathname, fit }
    }
  } catch {
    return null
  }
  if (!best) return null
  const bytes = await toFile(d, from.files, from.files, best.path, best.file, to, over)
  return bytes === null ? null : { file: best.file, bytes, name: best.name }
}

async function toFile(d: FetchDeps, host: string, on: string, path: string, file: LockedFile, to: string, signal: AbortSignal): Promise<number | null> {
  const fd = fs.openSync(to, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o400)
  const sum = createHash(file.algorithm)
  let bytes: number | null = null
  try {
    bytes = await get(d, host, on, path, d.eachBytes, (b) => {
      sum.update(b)
      for (let at = 0; at < b.length; ) at += fs.writeSync(fd, b, at)
    }, signal)
    if (bytes !== null) fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  // The name of a thing kept is its contents.
  return bytes !== null && sum.digest("hex") === file.sum ? bytes : null
}

/** One GET, through at most a few turns to `on`. Gives how many bytes came, all of them given to `take`; null: not as it should be. */
async function get(d: FetchDeps, host: string, on: string, path: string, max: number, take: (b: Buffer) => void, signal: AbortSignal): Promise<number | null> {
  for (let turns = 0; turns <= TURNS_MAX; turns++) {
    const ask = fetchAsk(registryOf(host)!, null, { method: "GET", url: path, accept: "", gitProtocol: "" })
    if (!ask || signal.aborted) return null
    const r = await once(d, host, ask.path, ask.headers, max, take, signal)
    if (r === null || typeof r === "number") return r
    try {
      const to = new URL(r.to, `https://${host}${path}`)
      if (to.protocol !== "https:" || to.port !== "" || (to.hostname !== on && to.hostname !== host) || to.username !== "" || to.password !== "") return null
      host = to.hostname
      path = `${to.pathname}${to.search}`
    } catch {
      return null
    }
  }
  return null
}

async function once(d: FetchDeps, host: string, path: string, headers: Record<string, string>, max: number, take: (b: Buffer) => void, signal: AbortSignal): Promise<number | null | { to: string }> {
  const all = await d.net.resolve(host).catch(() => [])
  const judge = new Addresses(d.own())
  // One bad answer refuses the name, as at the door.
  if (all.length === 0 || all.some((a) => judge.points(a) !== "public") || signal.aborted) return null
  const [address] = all.sort((a, b) => Number(net.isIPv6(a)) - Number(net.isIPv6(b)))
  const raw = d.net.dial(address!, 443)
  raw.on("error", () => raw.destroy())
  return new Promise((resolve) => {
    let bytes = 0
    let over = false
    const end = (r: number | null | { to: string }): void => {
      if (over) return
      over = true
      clearInterval(still)
      signal.removeEventListener("abort", stop)
      raw.destroy()
      resolve(r)
    }
    const stop = (): void => end(null)
    let last = performance.now()
    const still = setInterval(() => {
      if (performance.now() - last > d.times.idleMs) end(null)
    }, Math.max(20, d.times.idleMs / 4))
    signal.addEventListener("abort", stop)
    if (signal.aborted) return stop()
    raw.once("close", () => setImmediate(stop))
    const up = tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"], rejectUnauthorized: true, ...(d.net.ca !== undefined ? { ca: d.net.ca } : {}) })
    up.on("error", stop)
    up.once("secureConnect", () => {
      if (over || !up.authorized) return stop()
      const q = http.request({ createConnection: () => up, method: "GET", path, headers: { host, ...headers, connection: "close" } }, (m) => {
        last = performance.now()
        const status = m.statusCode ?? 0
        m.on("error", stop)
        if ([301, 302, 303, 307, 308].includes(status)) return end(typeof m.headers.location === "string" ? { to: m.headers.location } : null)
        if (status !== 200 || (m.headers["content-encoding"] ?? "identity") !== "identity" || Number(m.headers["content-length"] ?? 0) > max) return end(null)
        m.on("data", (b: Buffer) => {
          if (over) return
          last = performance.now()
          bytes += b.length
          if (bytes > max) return end(null)
          try {
            take(b)
          } catch {
            // The disk is full, or refuses.
            end(null)
          }
        })
        m.on("end", () => end(m.complete ? bytes : null))
        m.on("close", stop)
      })
      q.on("error", stop)
      q.end()
    })
  })
}
