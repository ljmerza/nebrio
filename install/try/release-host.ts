/**
 * GitHub's hosts, made up, for containers with the real curl and wget: a proxy that leads their names to a TLS server
 * here, with certificates of a maker made for this run. nodejs.org is passed on to the real one, and nothing else is.
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { createServer as createTlsServer } from "node:https"
import { connect, type AddressInfo } from "node:net"
import { join } from "node:path"

export const NUMBER = 730_016
const HOSTS = ["api.github.com", "github.com", "release-assets.githubusercontent.com"]
const PASSED_ON = ["nodejs.org"]
const BASE = "/quaver/nebrio-made-up/releases/download"

export interface ReleaseHost {
  port: number
  /** The certificate a container has to trust. */
  maker: string
  asked: string[]
  publish(version: string, files: Map<string, Buffer>): void
  /** Gives other bytes than the release names, for every file that isn't its list. */
  spoil: boolean
  close(): void
}

/** `openssl` is on every computer that has a container program; Node can't make certificates. */
function certificates(folder: string): { key: string; certificate: string; maker: string } {
  mkdirSync(folder, { recursive: true })
  const run = (...words: string[]): void => void execFileSync("openssl", words, { cwd: folder, stdio: "ignore" })
  // Two days: longer than any run.
  run("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "2", "-subj", "/CN=Made-up maker", "-keyout", "maker.key", "-out", "maker.crt")
  run("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-subj", "/CN=made-up", "-keyout", "host.key", "-out", "host.csr")
  writeFileSync(join(folder, "names"), `subjectAltName=${HOSTS.map((host) => `DNS:${host}`).join(",")}\n`)
  run("x509", "-req", "-in", "host.csr", "-CA", "maker.crt", "-CAkey", "maker.key", "-CAcreateserial", "-days", "2", "-extfile", "names", "-out", "host.crt")
  const read = (name: string): string => readFileSync(join(folder, name), "utf8")
  return { key: read("host.key"), certificate: read("host.crt"), maker: read("maker.crt") }
}

const listen = (server: Server, address: string): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, address, () => resolve((server.address() as AddressInfo).port))
  })

export async function startReleaseHost(folder: string, address: string): Promise<ReleaseHost> {
  const { key, certificate, maker } = certificates(folder)
  const kept = new Map<string, Buffer>()
  let latest: string | undefined
  const host: ReleaseHost = {
    port: 0,
    maker,
    asked: [],
    spoil: false,
    publish(version, files) {
      const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number)
      const list = {
        version,
        versionCode: major * 1_000_000 + minor * 1000 + patch,
        publishedAt: Date.now(),
        files: [...files].map(([name, bytes]) => ({ name, kind: "server", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") })),
        leftOut: [],
        unsigned: [],
      }
      for (const [name, bytes] of [...files, ["nebrio-release.json", Buffer.from(JSON.stringify(list, null, 2))] as const]) kept.set(`/v${version}/${name}`, bytes)
      latest = JSON.stringify({ tag_name: `v${version}`, assets: [...files.keys(), "nebrio-release.json"].map((name) => ({ name, browser_download_url: `https://github.com${BASE}/v${version}/${name}` })) })
    },
    close() {
      proxy.closeAllConnections()
      inside.closeAllConnections()
      proxy.close()
      inside.close()
    },
  }
  const inside = createTlsServer({ key, cert: certificate }, (request, response) => {
    const at = request.headers.host ?? ""
    const path = request.url ?? ""
    host.asked.push(`https://${at}${path}`)
    if (at === "api.github.com" && path === `/repositories/${NUMBER}/releases/latest` && latest !== undefined) response.end(latest)
    else if (at === "github.com" && path.startsWith(`${BASE}/`)) response.writeHead(302, { location: `https://release-assets.githubusercontent.com${path.slice(BASE.length)}` }).end()
    else if (at === "release-assets.githubusercontent.com" && kept.has(path)) {
      const bytes = kept.get(path) as Buffer
      response.end(host.spoil && !path.endsWith(".json") ? Buffer.alloc(bytes.length, 7) : bytes)
    } else response.writeHead(404).end()
  })
  const insidePort = await listen(inside as unknown as Server, "127.0.0.1")
  const proxy = createServer((_request, response) => void response.writeHead(405).end())
  proxy.on("connect", (request, socket) => {
    const [name = "", port] = (request.url ?? "").split(":")
    if (port !== "443" || !(HOSTS.includes(name) || PASSED_ON.includes(name))) {
      host.asked.push(`refused ${request.url}`)
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n")
      return
    }
    const onward = HOSTS.includes(name) ? connect(insidePort, "127.0.0.1") : connect(443, name)
    onward.on("connect", () => {
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n")
      onward.pipe(socket)
      socket.pipe(onward)
    })
    onward.on("error", () => socket.destroy())
    socket.on("error", () => onward.destroy())
  })
  host.port = await listen(proxy, address)
  return host
}
