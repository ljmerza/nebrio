/** A made-up GitHub with one repository's releases, and the files of a release as the project would publish them. */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { githubReleases, type ReleaseSource } from "../src/upkeep/releases.ts"
import { versionCode } from "../src/versions.ts"
import { apk } from "./apk-kit.ts"
import { SCRATCH } from "./kit.ts"

export const HOME = { repository: "quaver/nebrio", number: 777001 }
export const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex")

export interface ArchiveOptions {
  /** What the program in it says it is. */
  says?: string
  node?: string
  /** Changes the unpacked folder before it is packed. */
  also?: (dir: string) => void
}

/** The server's archive: one folder with `version.json`. */
export function serverFile(version: string, o: ArchiveOptions = {}): Buffer {
  mkdirSync(SCRATCH, { recursive: true })
  const dir = mkdtempSync(join(SCRATCH, "rel-"))
  try {
    const top = `nebrio-host-${version}`
    mkdirSync(join(dir, top))
    writeFileSync(join(dir, top, "version.json"), JSON.stringify({ version: o.says ?? version }))
    writeFileSync(join(dir, top, "package.json"), JSON.stringify({ engines: { node: o.node ?? ">=22" } }))
    o.also?.(join(dir, top))
    execFileSync("/usr/bin/tar", ["-czf", join(dir, "a.tar.gz"), "-C", dir, top])
    return readFileSync(join(dir, "a.tar.gz"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

interface Asset {
  id: number
  name: string
  data: Buffer
}

/** Answers what GitHub would for the addresses a server asks, and counts what was asked. Nothing leaves this process. */
export class FakeGithub {
  asked: string[] = []
  assets: Asset[] = []
  tag = ""
  /** What the repository says its number is. */
  number = HOME.number
  /** Where the repository's address leads on to; null: nowhere, it answers itself. */
  home: string | null = null
  /** The next page of notes, as GitHub lists releases. */
  list: unknown = []
  down = false
  /** Where a file's address leads on to, instead of GitHub's own place for files. */
  leads: ((asset: Asset) => string) | null = null
  #id = 100

  get source(): ReleaseSource {
    return githubReleases(HOME, { fetch: this.fetch })
  }
  count(word: string): number {
    return this.asked.filter((u) => u.includes(word)).length
  }
  /** How often one of the release's files was asked for. */
  fetched(name: RegExp): number {
    const ids = this.assets.filter((a) => name.test(a.name)).map((a) => `/releases/assets/${a.id}`)
    return this.asked.filter((u) => ids.some((i) => u.endsWith(i))).length
  }

  /** Publishes a release; `lie`: the archive isn't the one the manifest tells of. */
  publish(version: string, o: ArchiveOptions & { lie?: boolean; without?: RegExp; app?: Buffer; manifestVersion?: string; tag?: string } = {}): void {
    const server = serverFile(version, o)
    const app = o.app ?? apk("io.github.ljmerza.nebrio", versionCode(version), version)
    const says = o.manifestVersion ?? version
    const files = [
      { name: `nebrio-host-${version}.tar.gz`, kind: "server", size: server.length, sha256: sha256(server) },
      { name: `nebrio-phone-${version}.apk`, kind: "phone_app", size: app.length, sha256: sha256(app) },
    ]
    const manifest = { version: says, versionCode: versionCode(says), publishedAt: 1_797_152_400_000, files, leftOut: [], unsigned: [] }
    const sent = Buffer.from(server)
    if (o.lie) sent[20]! ^= 1
    const all = [["nebrio-release.json", Buffer.from(JSON.stringify(manifest))], [files[0]!.name, sent], [files[1]!.name, app]] as const
    this.tag = o.tag ?? `v${version}`
    this.assets = all.filter(([name]) => !o.without?.test(name)).map(([name, data]) => ({ id: ++this.#id, name, data }))
  }

  readonly fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    this.asked.push(url)
    if (this.down) throw new TypeError("fetch failed")
    const u = new URL(url)
    const json = (v: unknown) => new Response(JSON.stringify(v))
    if (u.pathname === `/repos/${HOME.repository}` && this.home !== null) return new Response(null, { status: 301, headers: { location: this.home } })
    if (u.pathname === `/repos/${HOME.repository}`) return json({ id: this.number, full_name: HOME.repository })
    if (u.pathname === `/repos/${HOME.repository}/releases/latest`) return this.tag ? json({ tag_name: this.tag, assets: this.assets.map(({ id, name }) => ({ id, name })) }) : new Response("{}", { status: 404 })
    if (u.pathname === `/repos/${HOME.repository}/releases`) return json(this.list)
    const id = Number(/\/releases\/assets\/(\d+)$/.exec(u.pathname)?.[1] ?? u.searchParams.get("asset"))
    const asset = this.assets.find((a) => a.id === id)
    if (!asset) return new Response("no", { status: 404 })
    if (u.hostname !== "api.github.com") return new Response(new Uint8Array(asset.data))
    return new Response(null, { status: 302, headers: { location: this.leads?.(asset) ?? `https://release-assets.githubusercontent.com/github-production-release-asset/${HOME.number}/x?asset=${id}` } })
  }) as typeof fetch
}

/** Waits until a guard's process has ended: a test leaves nothing running. */
export async function guardEnded(pid: number | null, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (pid !== null) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    if (Date.now() > end) throw new Error(`guard ${pid} still runs`)
    await new Promise((r) => setTimeout(r, 20))
  }
}
