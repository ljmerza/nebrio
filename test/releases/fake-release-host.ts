/**
 * The fake release host: answers as the code host that holds the project's releases does (its interface, its pages, and the
 * other name its files come from), and as the site Node.js is fetched from. Each of the names is a listener of its own on
 * this computer, with one certificate that is good for all of them, so that code under test can check names as it would
 * outside: it is given `lookup` (which place stands for a name) and the certificate to trust.
 *
 * A repository has a name and a number. After a rename the old name leads, by a redirect, to the address with the number.
 */
import { createServer, type Server } from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { createHash } from "node:crypto"
import { makeCertificate, type Certificate } from "../network/certificates.ts"
import { sha256, type Release } from "./made-up-release.ts"
import { tarGz } from "./archive.ts"

export const HOSTS = { api: "api.github.com", web: "github.com", files: "release-assets.githubusercontent.com", node: "nodejs.org", elsewhere: "downloads.example.com" } as const
type Host = keyof typeof HOSTS

/** What goes wrong with a file that is fetched. */
export type Fault =
  /** Other bytes of the same length: only the sum tells. */
  | { other: true }
  /** The line breaks after so many bytes. */
  | { cutAt: number }
  /** Half comes, then nothing until this. */
  | { waits: Promise<unknown> }
  | { status: number }
  /** More bytes than were promised, without end until the other side has had enough. */
  | { endless: true }

export interface Asked { host: string; method: string; path: string; headers: IncomingMessage["headers"] }
interface Repository { id: number; name: string; formerly: string[]; releases: Release[] }

export class FakeReleaseHost {
  readonly certificate: Certificate
  /** Everything that was asked for, whichever name it was asked of. */
  readonly asked: Asked[] = []
  readonly faults = new Map<string, Fault>()
  /** Set: the interface refuses, until then (seconds since 1970). */
  refusesUntil: number | undefined
  /** Set: the interface answers with this instead of anything else. */
  sends: { status: number; body?: string; location?: string } | undefined
  readonly #repositories: Repository[] = []
  readonly #servers = new Map<Host, Server>()
  readonly #ports = new Map<Host, number>()
  readonly #node = new Map<string, Buffer>()

  private constructor() {
    const now = Date.now()
    this.certificate = makeCertificate({ name: "made-up code host", hosts: [...Object.values(HOSTS), "localhost", "127.0.0.1"], from: now - 86_400_000, until: now + 86_400_000, use: "server" })
  }
  static async start(): Promise<FakeReleaseHost> {
    const h = new FakeReleaseHost()
    for (const host of Object.keys(HOSTS) as Host[]) {
      const server = createServer({ cert: h.certificate.pem, key: h.certificate.keyPem }, (q, r) => {
        h.asked.push({ host: HOSTS[host], method: q.method!, path: q.url!, headers: q.headers })
        q.resume()
        h.#answer(host, q, r)
      })
      await new Promise<void>((d) => server.listen(0, "127.0.0.1", d))
      h.#servers.set(host, server)
      h.#ports.set(host, (server.address() as AddressInfo).port)
    }
    return h
  }
  async stop(): Promise<void> {
    for (const s of this.#servers.values()) {
      s.closeAllConnections()
      await new Promise((d) => s.close(d))
    }
  }
  /** Which place of this computer stands for a name; none for a name nobody made up. */
  lookup(name: string): { host: string; port: number } | undefined {
    const host = (Object.keys(HOSTS) as Host[]).find((h) => HOSTS[h] === name)
    return host && { host: "127.0.0.1", port: this.#ports.get(host)! }
  }
  repository(name: string, id: number, ...releases: Release[]): void {
    this.#repositories.push({ id, name, formerly: [], releases })
  }
  publish(name: string, release: Release): void {
    this.#of(name)!.releases.push(release)
  }
  /** From now on the old name leads to the number. */
  rename(from: string, to: string): void {
    const r = this.#of(from)!
    r.formerly.push(r.name)
    r.name = to
  }
  /** Somebody else has taken a name: the same words, another number. */
  takeName(name: string, id: number, ...releases: Release[]): void {
    for (const r of this.#repositories) {
      r.formerly = r.formerly.filter((n) => n !== name)
      if (r.name === name) r.name = `${name}-gone`
    }
    this.repository(name, id, ...releases)
  }
  /** A made-up Node.js for these systems, with its list of sums. The program in it says its version. */
  node(version: string, systems = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64"]): void {
    const sums = systems.map((s) => {
      const top = `node-${version}-${s}`
      const bytes = tarGz([{ path: `${top}/` }, { path: `${top}/bin/` }, { path: `${top}/bin/node`, body: `#!/bin/sh\necho ${version}\n`, mode: 0o755 }])
      this.#node.set(`/dist/${version}/${top}.tar.gz`, bytes)
      return `${sha256(bytes)}  ${top}.tar.gz\n`
    })
    this.#node.set(`/dist/${version}/SHASUMS256.txt`, Buffer.from(sums.join("")))
  }

  #of(name: string): Repository | undefined {
    return this.#repositories.find((r) => r.name === name)
  }
  #answer(host: Host, q: IncomingMessage, r: ServerResponse): void {
    const url = new URL(q.url!, `https://${HOSTS[host]}`)
    const to = (location: string, status = 302) => void r.writeHead(status, { location }).end()
    const none = () => void r.writeHead(404, { "content-type": "application/json" }).end('{"message":"Not Found"}')
    if (host === "api") return this.#api(url, q, r, to, none)
    if (host === "web") {
      const m = /^\/([^/]+\/[^/]+)\/releases\/(?:latest(?:\/download\/([^/]+))?|download\/([^/]+)\/([^/]+)|tag\/[^/]+)$/.exec(url.pathname)
      if (!m) return none()
      const repository = this.#of(m[1])
      if (!repository) {
        const moved = this.#repositories.find((x) => x.formerly.includes(m[1]))
        return moved ? to(`https://${HOSTS.web}/${moved.name}${url.pathname.slice(m[1].length + 1)}`, 301) : none()
      }
      const release = m[3] ? repository.releases.find((x) => x.tag === m[3]) : latest(repository)
      if (!release) return none()
      const file = m[2] ?? m[4]
      if (url.pathname.endsWith("/latest")) return to(`https://${HOSTS.web}/${repository.name}/releases/tag/${release.tag}`)
      if (!file) return void r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>")
      if (m[2]) return to(`https://${HOSTS.web}/${repository.name}/releases/download/${release.tag}/${file}`)
      return release.files.has(file) ? to(`https://${HOSTS.files}/${repository.id}/${release.tag}/${file}?made=up`) : none()
    }
    if (host === "files") {
      const [, id, tag, file] = url.pathname.split("/")
      return this.#file(file, this.#repositories.find((x) => String(x.id) === id)?.releases.find((x) => x.tag === tag)?.files.get(file), r)
    }
    if (host === "node") return this.#file(url.pathname.split("/").at(-1)!, this.#node.get(url.pathname), r)
    return none()
  }
  #api(url: URL, q: IncomingMessage, r: ServerResponse, to: (l: string, s?: number) => void, none: () => void): void {
    if (this.sends) return void r.writeHead(this.sends.status, { "content-type": "application/json", ...(this.sends.location ? { location: this.sends.location } : {}) }).end(this.sends.body ?? "")
    if (this.refusesUntil) return void r.writeHead(403, { "content-type": "application/json", "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(this.refusesUntil) }).end('{"message":"API rate limit exceeded"}')
    const m = /^\/(?:repos\/([^/]+\/[^/]+)|repositories\/(\d+))(\/.*)?$/.exec(url.pathname)
    if (!m) return none()
    const repository = m[1] ? this.#of(m[1]) : this.#repositories.find((x) => x.id === Number(m[2]))
    if (!repository) {
      const moved = this.#repositories.find((x) => x.formerly.includes(m[1]))
      return moved ? to(`https://${HOSTS.api}/repositories/${moved.id}${m[3] ?? ""}${url.search}`, 301) : none()
    }
    const base = `https://${HOSTS.api}/repos/${repository.name}`
    const say = (v: unknown) => {
      const body = JSON.stringify(v)
      const etag = `W/"${createHash("sha256").update(body).digest("hex")}"`
      if (q.headers["if-none-match"] === etag) return void r.writeHead(304, { etag }).end()
      r.writeHead(200, { "content-type": "application/json; charset=utf-8", etag, "x-ratelimit-remaining": "59" }).end(body)
    }
    const id = (x: Release, file = "") => parseInt(sha256(`${repository.id} ${x.tag} ${file}`).slice(0, 7), 16)
    const told = (x: Release) => ({
      id: id(x), tag_name: x.tag, name: x.version, body: x.notes, draft: false, prerelease: false, published_at: new Date(x.publishedAt).toISOString(), html_url: `https://${HOSTS.web}/${repository.name}/releases/tag/${x.tag}`, url: `${base}/releases/${id(x)}`,
      assets: [...x.files].map(([name, b]) => ({ id: id(x, name), name, size: b.length, state: "uploaded", content_type: "application/octet-stream", digest: `sha256:${sha256(b)}`, url: `${base}/releases/assets/${id(x, name)}`, browser_download_url: `https://${HOSTS.web}/${repository.name}/releases/download/${x.tag}/${name}` })),
    })
    const rest = m[3] ?? ""
    if (rest === "") return say({ id: repository.id, full_name: repository.name, private: false, html_url: `https://${HOSTS.web}/${repository.name}` })
    if (rest === "/releases/latest") return latest(repository) ? say(told(latest(repository)!)) : none()
    if (rest === "/releases") {
      const n = Number(url.searchParams.get("per_page") ?? 30)
      const page = Number(url.searchParams.get("page") ?? 1)
      return say([...repository.releases].reverse().slice((page - 1) * n, page * n).map(told))
    }
    const tag = /^\/releases\/tags\/(.+)$/.exec(rest)?.[1]
    if (tag) {
      const x = repository.releases.find((y) => y.tag === decodeURIComponent(tag))
      return x ? say(told(x)) : none()
    }
    const asset = Number(/^\/releases\/assets\/(\d+)$/.exec(rest)?.[1])
    for (const x of repository.releases) for (const name of x.files.keys()) if (id(x, name) === asset) return to(`https://${HOSTS.files}/${repository.id}/${x.tag}/${name}?made=up`)
    none()
  }
  #file(name: string, bytes: Buffer | undefined, r: ServerResponse): void {
    const f = this.faults.get(name)
    if (!bytes) return void r.writeHead(404).end()
    if (f && "status" in f) return void r.writeHead(f.status).end()
    if (f && "endless" in f) {
      r.writeHead(200, { "content-type": "application/octet-stream" })
      const more = () => {
        while (!r.destroyed && r.write(Buffer.alloc(65536)));
      }
      r.on("drain", more)
      return more()
    }
    r.writeHead(200, { "content-type": "application/octet-stream", "content-length": bytes.length })
    if (!f) return void r.end(bytes)
    if ("other" in f) return void r.end(Buffer.from(bytes.map((b) => b ^ 1)))
    if ("cutAt" in f) return void r.write(bytes.subarray(0, f.cutAt), () => r.destroy())
    const half = bytes.length >> 1
    r.write(bytes.subarray(0, half))
    void f.waits.then(() => r.end(bytes.subarray(half)))
  }
}
/** The one published last, whatever its number says: an older one can come out later. */
const latest = (r: Repository): Release | undefined => r.releases.at(-1)
