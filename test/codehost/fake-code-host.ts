/**
 * The fake code host: takes a push over https as a real one does (git's "smart" protocol), says which branches there are,
 * and refuses, breaks off or loses its answer when a test wants that. What was pushed is unpacked and can be looked at.
 *
 * It doesn't give anything out: a fetch or a clone is refused.
 *
 * The program under test names the real place in its command. The fake one is reached by the *person's own* settings, which
 * the plan lets count: `personalSettings()` is the text of a `.gitconfig` for a made-up home.
 */
import { createServer, type Server } from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { gunzipSync } from "node:zlib"
import { makeCertificate, type Certificate } from "../network/certificates.ts"
import { FLUSH, NONE, line, lines, readCommit, readPack, readTree, type GitObject } from "./pack.ts"

export interface Push { repository: string; ref: string; from: string; to: string; /** `ok`, or the reason it was refused with. */ result: string; options: string[] }

export class FakeRepository {
  /** Branches and tags by their full names. */
  readonly refs = new Map<string, string>()
  readonly objects = new Map<string, GitObject>()
  /** Ids it is taken to have without holding them: the history from before. */
  readonly has = new Set<string>()
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
  branch(name: string, id: string): this {
    this.refs.set(`refs/heads/${name}`, id)
    this.has.add(id)
    return this
  }
  /** The files of a commit it was given: path → words. */
  files(id: string): Record<string, string> {
    const out: Record<string, string> = {}
    const walk = (tree: string, at: string) => {
      for (const e of readTree(this.objects.get(tree)!)) {
        if (e.mode === "40000") walk(e.id, `${at}${e.name}/`)
        else out[at + e.name] = this.objects.get(e.id)?.body.toString("utf8") ?? ""
      }
    }
    walk(readCommit(this.objects.get(id)!).tree, "")
    return out
  }
  /** Whether a commit and all it names is here; else what is missing. */
  missing(id: string, objects: Map<string, GitObject>): string | undefined {
    const seen = new Set<string>()
    const look = (x: string): string | undefined => {
      if (seen.has(x) || this.has.has(x) || this.objects.has(x)) return undefined
      seen.add(x)
      const o = objects.get(x)
      if (!o) return x
      const next = o.kind === "commit" ? [readCommit(o).tree, ...readCommit(o).parents] : o.kind === "tree" ? readTree(o).filter((e) => e.mode !== "160000").map((e) => e.id) : []
      for (const n of next) {
        const m = look(n)
        if (m) return m
      }
      return undefined
    }
    return look(id)
  }
}

export class FakeCodeHost {
  readonly certificate: Certificate
  readonly pushes: Push[] = []
  readonly asked: { method: string; path: string; headers: IncomingMessage["headers"] }[] = []
  readonly #repositories = new Map<string, FakeRepository>()
  readonly #server: Server
  /** Who may push. None: everybody. */
  signIn: { name: string; password: string } | undefined
  /** Refuses a branch with these words, as a protected one. */
  refuses: { ref: RegExp; why: string } | undefined
  /**
   * What happens to the next push only: it is taken and the answer lost; the line breaks before anything is taken; it is
   * redirected to another address; or the answer waits.
   */
  next: "answer lost" | "breaks before" | { status: number; location?: string } | { waits: Promise<unknown> } | undefined
  port = 0

  private constructor(name: string) {
    const now = Date.now()
    this.certificate = makeCertificate({ name, hosts: [name, "127.0.0.1", "localhost"], from: now - 86_400_000, until: now + 86_400_000, use: "server" })
    this.#server = createServer({ cert: this.certificate.pem, key: this.certificate.keyPem }, (q, r) => {
      this.asked.push({ method: q.method!, path: q.url!, headers: q.headers })
      const parts: Buffer[] = []
      q.on("data", (d) => parts.push(d))
      q.on("error", () => {})
      q.on("end", () => {
        const body = Buffer.concat(parts)
        this.#answer(q, q.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body, r).catch((e) => r.headersSent ? r.destroy() : r.writeHead(400).end(String((e as Error).message)))
      })
    })
  }
  static async start(name = "github.com"): Promise<FakeCodeHost> {
    const h = new FakeCodeHost(name)
    await new Promise<void>((d) => h.#server.listen(0, "127.0.0.1", d))
    h.port = (h.#server.address() as AddressInfo).port
    return h
  }
  async stop(): Promise<void> {
    this.#server.closeAllConnections()
    await new Promise((d) => this.#server.close(d))
  }
  /** `owner/name`. */
  repository(name: string): FakeRepository {
    const r = this.#repositories.get(name) ?? new FakeRepository(name)
    this.#repositories.set(name, r)
    return r
  }
  /** A person's `.gitconfig` that leads from the real place's address here. `trust` is a file with this host's certificate. */
  personalSettings(trust: string, real = "https://github.com/"): string {
    return [`[url "https://127.0.0.1:${this.port}/"]`, `\tinsteadOf = ${real}`, "[http]", `\tsslCAInfo = ${trust}`, ...(this.signIn ? ["[credential]", `\thelper = "!f() { echo username=${this.signIn.name}; echo password=${this.signIn.password}; }; f"`] : []), ""].join("\n")
  }

  async #answer(q: IncomingMessage, body: Buffer, r: ServerResponse): Promise<void> {
    const url = new URL(q.url!, "https://x")
    const m = /^\/([^/]+\/[^/]+?)(?:\.git)?\/(info\/refs|git-receive-pack|git-upload-pack)$/.exec(url.pathname)
    const repository = m && this.#repositories.get(m[1])
    if (this.signIn && q.headers.authorization !== `Basic ${Buffer.from(`${this.signIn.name}:${this.signIn.password}`).toString("base64")}`) return void r.writeHead(401, { "www-authenticate": 'Basic realm="made up"' }).end()
    if (!repository) return void r.writeHead(404).end("Repository not found.")
    const service = m[2] === "info/refs" ? url.searchParams.get("service") : m[2]
    if (service !== "git-receive-pack" && service !== "git-upload-pack") return void r.writeHead(403).end("Only the smart protocol.")
    if (m[2] === "info/refs") {
      r.writeHead(200, { "content-type": `application/x-${service}-advertisement`, "cache-control": "no-cache" })
      const can = service === "git-receive-pack" ? "report-status delete-refs no-thin push-options agent=made-up" : "agent=made-up"
      const refs = [...repository.refs].sort(([a], [b]) => (a < b ? -1 : 1))
      const said = refs.length ? refs.map(([ref, id], i) => line(`${id} ${ref}${i ? "" : `\0${can}`}\n`)) : [line(`${NONE} capabilities^{}\0${can}\n`)]
      return void r.end(Buffer.concat([line(`# service=${service}\n`), FLUSH, ...said, FLUSH]))
    }
    if (service === "git-upload-pack") return void r.writeHead(403).end("This made-up host gives nothing out.")
    const how = this.next
    this.next = undefined
    if (how === "breaks before") return void q.socket.destroy()
    if (how && typeof how === "object" && "status" in how) return void r.writeHead(how.status, how.location ? { location: how.location } : {}).end()
    const report = this.#take(repository, body)
    if (how === "answer lost") return void q.socket.destroy()
    if (how && typeof how === "object") await how.waits
    r.writeHead(200, { "content-type": "application/x-git-receive-pack-result", "cache-control": "no-cache" }).end(report)
  }
  #take(repository: FakeRepository, body: Buffer): Buffer {
    const first = lines(body)
    let rest = first.rest
    const wishes = first.lines.map((l, i) => {
      const [command, can = ""] = l.toString("utf8").split("\0")
      const [from, to, ref] = command.trimEnd().split(" ")
      return { from, to, ref, can: i ? "" : can }
    })
    let options: string[] = []
    if (wishes[0]?.can.split(" ").includes("push-options")) ({ options, rest } = ((x) => ({ options: x.lines.map(String), rest: x.rest }))(lines(rest)))
    let objects = new Map<string, GitObject>()
    let unpacked = "ok"
    try {
      if (rest.length) objects = readPack(rest, (id) => repository.objects.get(id))
    } catch (e) {
      unpacked = (e as Error).message
    }
    const told = wishes.map(({ from, to, ref }) => {
      const now = repository.refs.get(ref) ?? NONE
      const missing = to === NONE || unpacked !== "ok" ? undefined : repository.missing(to, objects)
      const result = unpacked !== "ok" ? "unpacker error" : this.refuses?.ref.test(ref) ? this.refuses.why : now !== from ? (from === NONE ? "reference already exists" : "failed to update ref") : missing ? "missing necessary objects" : "ok"
      this.pushes.push({ repository: repository.name, ref, from, to, result, options })
      if (result !== "ok") return line(`ng ${ref} ${result}\n`)
      for (const [id, o] of objects) repository.objects.set(id, o)
      if (to === NONE) repository.refs.delete(ref)
      else repository.refs.set(ref, to)
      return line(`ok ${ref}\n`)
    })
    return Buffer.concat([line(`unpack ${unpacked}\n`), ...told, FLUSH])
  }
}
