/** The places packages come from, made up: each answers with what a test puts there, and writes down what it was asked. */
import { createHash } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import type { LockedPackage } from "../../../files/src/work/types.ts"
import type { Asked, Lab } from "./lab.ts"

export const sha = (algorithm: "sha256" | "sha512", b: string | Buffer): string => createHash(algorithm).update(b).digest("hex")
export const HOSTS = { npm: "registry.npmjs.org", pypi: "pypi.org", files: "files.pythonhosted.org", index: "index.crates.io", crates: "static.crates.io" }
const AT: Record<string, string> = { [HOSTS.npm]: "93.184.216.10", [HOSTS.pypi]: "93.184.216.11", [HOSTS.files]: "93.184.216.12", [HOSTS.index]: "93.184.216.13", [HOSTS.crates]: "93.184.216.14" }

export const npm = (name: string, version: string, contents: string | Buffer): LockedPackage => ({ registry: "npm", name, version, files: [{ algorithm: "sha512", sum: sha("sha512", contents) }] })
export const crate = (name: string, version: string, contents: string): LockedPackage => ({ registry: "crates", name, version, files: [{ algorithm: "sha256", sum: sha("sha256", contents) }] })
export const npmPath = (name: string, version: string): string => `/${name}/-/${name.split("/").pop()}-${version}.tgz`
/** A `package-lock.json` that names these, by default as npm writes it. */
export const lockFile = (packages: { name: string; version: string; contents: string; resolved?: string; more?: object }[]): string =>
  JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "app", version: "1.0.0" }, ...Object.fromEntries(packages.map((p) => [`node_modules/${p.name}`, {
    version: p.version, resolved: p.resolved ?? `https://${HOSTS.npm}${npmPath(p.name, p.version)}`, integrity: `sha512-${Buffer.from(sha("sha512", p.contents), "hex").toString("base64")}`, ...p.more,
  }])) } })

/** Views are closed to their own owner: opened, so that a test's folder can be taken away. */
export function openViews(state: string): void {
  const views = path.join(state, "packages", "views")
  if (fs.existsSync(views)) for (const n of fs.readdirSync(views)) fs.chmodSync(path.join(views, n), 0o700)
}

export interface Registries {
  /** `host/path` → what it answers: contents, or a handler. */
  has: Map<string, string | Buffer | http.RequestListener>
  asked: Record<string, Asked[]>
  /** Every request, as `host/path`. */
  all(): string[]
}
/** The five hosts the packages come from, answering with what `has` holds and with 404 for the rest. */
export async function registries(lab: Lab): Promise<Registries> {
  const has: Registries["has"] = new Map()
  const asked: Registries["asked"] = {}
  for (const host of Object.values(HOSTS)) {
    asked[host] = (await lab.site(host, AT[host]!, (q, r) => {
      const v = has.get(`${host}${q.url}`)
      if (typeof v === "function") return v(q, r)
      if (v === undefined) return void r.writeHead(404).end("not here")
      r.end(v)
    })).asked
  }
  return { has, asked, all: () => Object.entries(asked).flatMap(([h, a]) => a.map((x) => `${h}${x.url}`)) }
}
