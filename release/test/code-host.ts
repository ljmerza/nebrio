/**
 * A made-up code host on the loopback address, with one repository: what the release asks, writes and uploads there, and what servers ask for afterwards. Whoever
 * has no right to write is refused, as the build service's own word for a job decides it.
 *
 * Jobs reach it by `GITHUB_API_URL`; the program's own readers, which know only the real names, are led here by `only-here.ts`.
 */
import { createHash } from "node:crypto"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

export const REPOSITORY = "quaver/nebrio-made-up"
export const NUMBER = 730_016

interface Asset { id: number; name: string; state: string; bytes: Buffer }
export interface Kept { id: number; tag: string; commit: string; name: string; body: string; draft: boolean; latest: boolean; assets: Asset[]; at: string }

export class CodeHost {
  readonly releases: Kept[] = []
  readonly tags = new Set<string>()
  /** `GET /repositories/…`, in order. */
  readonly asked: string[] = []
  /** Which token may do what; any other may only read what everybody may. */
  readonly rights = new Map<string, "read" | "write">()
  /** Keeps other bytes than it was sent, for a file. */
  spoils: string | undefined
  /** Fails at the upload of this file. */
  breaksAt: string | undefined
  /** Files that the made-up nodejs.org has, by their path. */
  readonly node = new Map<string, Buffer>()
  #id = 1000
  readonly #server: Server
  url = ""

  private constructor() {
    this.#server = createServer((q, r) => void this.#answer(q, r).catch((e: Error) => r.writeHead(500).end(e.message)))
  }
  static async start(): Promise<CodeHost> {
    const h = new CodeHost()
    await new Promise<void>((d) => h.#server.listen(0, "127.0.0.1", d))
    h.url = `http://127.0.0.1:${(h.#server.address() as AddressInfo).port}`
    return h
  }
  async stop(): Promise<void> {
    this.#server.closeAllConnections()
    await new Promise((d) => this.#server.close(d))
  }

  get published(): Kept[] {
    return this.releases.filter((r) => !r.draft)
  }
  /** Puts a release there that was published before. */
  was(tag: string, files: Record<string, Buffer> = {}): Kept {
    const kept: Kept = { id: ++this.#id, tag, commit: "", name: tag, body: "", draft: false, latest: true, at: "2026-12-01T00:00:00Z", assets: Object.entries(files).map(([name, bytes]) => ({ id: ++this.#id, name, bytes, state: "uploaded" })) }
    this.releases.push(kept)
    this.tags.add(tag)
    return kept
  }
  /** Everything that is there, to compare before and after. */
  picture(): string {
    return JSON.stringify(this.releases.map((r) => [r.id, r.tag, r.draft, r.body, r.assets.map((a) => [a.name, createHash("sha256").update(a.bytes).digest("hex")])]))
  }

  async #answer(q: IncomingMessage, r: ServerResponse): Promise<void> {
    const parts: Buffer[] = []
    for await (const b of q) parts.push(b as Buffer)
    const body = Buffer.concat(parts)
    const u = new URL(q.url!, this.url)
    this.asked.push(`${q.method} ${u.pathname}`)
    const say = (v: unknown, status = 200): void => void r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v))
    const none = (): void => say({ message: "Not Found" }, 404)
    const file = this.node.get(u.pathname.replace(/^\/nodejs\.org/, ""))
    if (u.pathname.startsWith("/nodejs.org/")) return file ? void r.writeHead(200, { "content-length": file.length }).end(file) : none()

    const right = this.rights.get(q.headers.authorization?.replace(/^Bearer /, "") ?? "")
    if (q.method !== "GET" && right !== "write") return say({ message: "Resource not accessible by integration" }, 403)
    const told = (x: Kept): object => ({
      id: x.id, tag_name: x.tag, name: x.name, body: x.body, draft: x.draft, prerelease: false, target_commitish: x.commit, published_at: x.at, upload_url: `${this.url}/uploads/${x.id}/assets{?name,label}`,
      assets: x.assets.map((a) => ({ id: a.id, name: a.name })),
    })
    const kept = /^\/release-assets\.githubusercontent\.com\/github-production-release-asset\/\d+\/(\d+)$/.exec(u.pathname)
    if (kept) {
      const a = this.releases.flatMap((x) => x.assets).find((x) => x.id === Number(kept[1]))
      return a ? void r.writeHead(200, { "content-length": a.bytes.length }).end(a.bytes) : none()
    }
    const up = /^\/uploads\/(\d+)\/assets$/.exec(u.pathname)
    if (up) {
      const x = this.releases.find((y) => y.id === Number(up[1]))
      const name = u.searchParams.get("name")
      if (!x || !name) return none()
      if (name === this.breaksAt) return void r.destroy()
      if (x.assets.some((a) => a.name === name)) return say({ message: "already_exists" }, 422)
      x.assets.push({ id: ++this.#id, name, state: "uploaded", bytes: name === this.spoils ? Buffer.concat([body, Buffer.from("x")]) : body })
      return say({}, 201)
    }
    const m = /^(?:\/api\.github\.com)?\/(?:repositories\/(\d+)|repos\/([^/]+\/[^/]+))(\/.*)?$/.exec(u.pathname)
    if (!m || (m[1] !== undefined ? Number(m[1]) !== NUMBER : m[2] !== REPOSITORY)) return none()
    const rest = m[3] ?? ""
    const seen = this.releases.filter((x) => !x.draft || right === "write")
    if (rest === "") return say({ id: NUMBER, full_name: REPOSITORY })
    if (rest === "/releases" && q.method === "GET") {
      const n = Number(u.searchParams.get("per_page") ?? 30)
      const page = Number(u.searchParams.get("page") ?? 1)
      return say([...seen].reverse().slice((page - 1) * n, page * n).map(told))
    }
    if (rest === "/releases/latest") {
      const x = this.published.filter((y) => y.latest).at(-1)
      return x ? say(told(x)) : none()
    }
    const tag = /^\/git\/ref\/tags\/(.+)$/.exec(rest)?.[1]
    if (tag) return this.tags.has(tag) ? say({ ref: `refs/tags/${tag}` }) : none()
    const asset = Number(/^\/releases\/assets\/(\d+)$/.exec(rest)?.[1])
    if (asset) return void r.writeHead(302, { location: `https://release-assets.githubusercontent.com/github-production-release-asset/${NUMBER}/${asset}` }).end()
    if (rest === "/releases" && q.method === "POST") {
      const w = JSON.parse(String(body)) as { tag_name: string; target_commitish: string; name: string; body: string; draft: boolean }
      const x: Kept = { id: ++this.#id, tag: w.tag_name, commit: w.target_commitish, name: w.name, body: w.body, draft: w.draft, latest: false, assets: [], at: new Date().toISOString() }
      this.releases.push(x)
      return say(told(x), 201)
    }
    const of = /^\/releases\/(\d+)(\/assets)?$/.exec(rest)
    const x = of && seen.find((y) => y.id === Number(of[1]))
    if (!x) return none()
    if (of[2]) return say(x.assets.map((a) => ({ id: a.id, name: a.name, size: a.bytes.length, state: a.state, digest: `sha256:${createHash("sha256").update(a.bytes).digest("hex")}` })))
    if (q.method === "GET") return say(told(x))
    if (q.method === "DELETE") {
      this.releases.splice(this.releases.indexOf(x), 1)
      return void r.writeHead(204).end()
    }
    if (q.method === "PATCH") {
      const w = JSON.parse(String(body)) as { draft?: boolean; make_latest?: string }
      if (w.draft === false && x.draft) {
        x.draft = false
        this.tags.add(x.tag)
      }
      if (w.make_latest === "true") for (const y of this.releases) y.latest = y === x
      return say(told(x))
    }
    none()
  }
}
