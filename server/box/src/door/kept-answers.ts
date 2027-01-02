/**
 * What the door answers a session's package tools from the packages kept (DESIGN §10.18, SAFETY TS-79, TS-80):
 * the files its own lock file names, by the address its tool asks the registry for them; and, where the registry isn't
 * reached, an index made from the lock file, of what is there. Everything else is null: the door goes on as it does without.
 */
import type { LockedPackage } from "../../../files/src/work/types.ts"
import type { SessionPackagesHere } from "../ports.ts"
import { HOSTS_OF, pathOf, type From } from "../package-fetch.ts"
import type { Registry } from "./registries.ts"

type LockedFile = LockedPackage["files"][number]
export type KeptAnswer = { type: string; body: Buffer } | { type: string; handle: import("node:fs").promises.FileHandle; bytes: number }

/** The hosts of the registries these packages come from, in a fixed order: the plain addresses are made for them. */
export function hostsFor(locked: readonly LockedPackage[]): string[] {
  const from = new Set(locked.map((p) => p.registry))
  return [...new Set((["npm", "pypi", "crates"] as const).filter((r) => from.has(r)).flatMap((r) => [HOSTS_OF[r].ask, HOSTS_OF[r].files]))]
}

/** How PyPI writes a project's name in its index. */
const plainPy = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, "-")

export class KeptAnswers {
  readonly #s: SessionPackagesHere
  /** By registry and the path its tool asks for. */
  readonly #at = new Map<string, LockedPackage>()
  readonly #named = new Map<string, LockedPackage[]>()

  constructor(s: SessionPackagesHere) {
    this.#s = s
    for (const p of s.locked) {
      const at = pathOf(p)
      if (at === null) continue
      if (p.registry !== "pypi") this.#at.set(`${p.registry} ${at}`, p)
      if (p.registry === "crates") this.#at.set(`crates /crates/${p.name}/${p.name}-${p.version}.crate`, p)
      const name = this.#key(p.registry, p.name)
      this.#named.set(name, [...(this.#named.get(name) ?? []), p])
    }
  }
  #key(from: From, name: string): string {
    return `${from} ${from === "pypi" ? plainPy(name) : from === "crates" ? name.toLowerCase() : name}`
  }

  /** `ports`: the porch's plain addresses by host. `alone`: the session doesn't reach this place, so the index is made here. */
  async answer(reg: Registry, path: string, accept: string, alone: boolean, ports: ReadonlyMap<string, number>): Promise<KeptAnswer | null> {
    switch (reg.kind) {
      case "npm":
        return (await this.#file("npm", path)) ?? (alone ? this.#npm(path, ports) : null)
      case "crates":
        return this.#file("crates", path)
      case "files":
        return this.#python(path.slice(path.lastIndexOf("/") + 1))
      case "pypi":
        return alone ? this.#simple(path, accept, ports) : null
      case "crates_index":
        return alone ? this.#cargo(path, ports) : null
      default:
        return null
    }
  }

  async #give(p: LockedPackage, files: LockedFile[]): Promise<KeptAnswer | null> {
    for (const f of files) {
      const h = await this.#s.open(p, f)
      if (h) return { type: "application/octet-stream", ...h }
    }
    return null
  }
  async #file(from: From, path: string): Promise<KeptAnswer | null> {
    const p = this.#at.get(`${from} ${path}`)
    return p ? this.#give(p, this.#s.files(p)) : null
  }
  async #python(name: string): Promise<KeptAnswer | null> {
    for (const p of this.#s.locked) {
      if (p.registry !== "pypi") continue
      const f = this.#s.files(p).filter((x) => this.#s.fileName(x) === name)
      if (f.length > 0) return this.#give(p, f)
    }
    return null
  }

  // ---- An index of what is there ------------------------------------------------------------------------------------------

  #there(from: From, name: string): { p: LockedPackage; files: LockedFile[] }[] {
    return (this.#named.get(this.#key(from, name)) ?? []).map((p) => ({ p, files: this.#s.files(p) })).filter((x) => x.files.length > 0)
  }
  #npm(path: string, ports: ReadonlyMap<string, number>): KeptAnswer | null {
    const name = path.slice(1).replace(/%2f/i, "/")
    const there = this.#there("npm", name)
    if (there.length === 0) return null
    const at = `http://127.0.0.1:${ports.get(HOSTS_OF.npm.files)}`
    const versions = there.map(({ p, files }) => [p.version, { name, version: p.version, dist: { tarball: `${at}${pathOf(p)}`, integrity: files.map((f) => `${f.algorithm}-${Buffer.from(f.sum, "hex").toString("base64")}`).join(" ") } }] as const)
    return json({ name, "dist-tags": { latest: versions.at(-1)![0] }, versions: Object.fromEntries(versions) })
  }
  #simple(path: string, accept: string, ports: ReadonlyMap<string, number>): KeptAnswer | null {
    const name = /^\/simple\/([^/]+)\/?$/.exec(path)?.[1]
    if (name === undefined) return null
    const at = `http://127.0.0.1:${ports.get(HOSTS_OF.pypi.files)}`
    const files = this.#there("pypi", name).flatMap(({ files }) => files.flatMap((f) => {
      const filename = this.#s.fileName(f)
      return filename === undefined || f.algorithm !== "sha256" ? [] : [{ filename, url: `${at}/packages/${f.sum}/${filename}`, hashes: { sha256: f.sum } }]
    }))
    if (files.length === 0) return null
    if (accept.includes("application/vnd.pypi.simple.v1+json")) return { ...json({ meta: { "api-version": "1.0" }, name: plainPy(name), files }), type: "application/vnd.pypi.simple.v1+json" }
    // Names of files are held to letters, digits and `.+!_-`: nothing in them means anything here.
    return { type: "text/html; charset=utf-8", body: Buffer.from(`<!DOCTYPE html><html><body>\n${files.map((f) => `<a href="${f.url}#sha256=${f.hashes.sha256}">${f.filename}</a><br>\n`).join("")}</body></html>\n`) }
  }
  #cargo(path: string, ports: ReadonlyMap<string, number>): KeptAnswer | null {
    if (path === "/config.json") return json({ dl: `http://127.0.0.1:${ports.get(HOSTS_OF.crates.files)}/crates`, api: null })
    // What a crate builds on isn't in the list this is made from.
    const rows = this.#there("crates", path.slice(path.lastIndexOf("/") + 1)).flatMap(({ p, files }) => files.filter((f) => f.algorithm === "sha256").slice(0, 1).map((f) => JSON.stringify({ name: p.name, vers: p.version, deps: [], cksum: f.sum, features: {}, yanked: false })))
    return rows.length === 0 ? null : { type: "text/plain", body: Buffer.from(`${rows.join("\n")}\n`) }
  }
}
const json = (v: unknown): { type: string; body: Buffer } => ({ type: "application/json", body: Buffer.from(JSON.stringify(v)) })
