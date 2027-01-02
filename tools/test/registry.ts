/** A registry of packages on this computer alone, made of what is installed, so that installing can be tried without a network. */
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { promisify } from "node:util"
import { gzipSync } from "node:zlib"

const run = promisify(execFile)

export type PackageFacts = {
  readonly name: string
  readonly version: string
  readonly [field: string]: unknown
}

/** npm with a home, a cache and settings of the test's own; `registry` is where it asks. */
export function npm(place: string, args: readonly string[], cwd: string, registry: string): Promise<{ stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = {}
  // What an outer npm or test run hands down would change what this one does.
  for (const [name, value] of Object.entries(process.env)) if (!/^(npm_|NODE_)/i.test(name)) env[name] = value
  Object.assign(env, { HOME: place, npm_config_cache: join(place, "cache"), npm_config_userconfig: join(place, "npmrc"), npm_config_registry: registry })
  return run("npm", [...args, "--no-audit", "--no-fund", "--no-update-notifier", "--fetch-retries=0"], { cwd, env })
}

export type Registry = {
  readonly address: string
  /** The paths asked for, in order. */
  readonly asked: readonly string[]
  close(): Promise<void>
}

export const fingerprint = (bytes: Buffer): string => `sha512-${createHash("sha512").update(bytes).digest("base64")}`

/** A package's archive: tar in its ustar form (POSIX.1-1988), every file under `package/`. */
function tarball(files: readonly (readonly [path: string, bytes: Buffer])[]): Buffer {
  const BLOCK = 512
  const blocks: Buffer[] = []
  for (const [path, bytes] of files) {
    const full = `package/${path}`
    // A name takes 100 bytes; of a longer one, the folders before some `/` go into a field of their own.
    const cut = full.length <= 100 ? -1 : full.indexOf("/", full.length - 101)
    const head = Buffer.alloc(BLOCK)
    head.write(full.slice(cut + 1), 0)
    head.write("0000755\0", 100)
    head.write("0000000\0", 108)
    head.write("0000000\0", 116)
    head.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124)
    head.write("00000000000\0", 136)
    head.write("        ", 148)
    head.write("0", 156)
    head.write("ustar\x0000", 257)
    if (cut >= 0) head.write(full.slice(0, cut), 345)
    head.write(`${head.reduce((sum, b) => sum + b, 0).toString(8).padStart(6, "0")}\0 `, 148)
    blocks.push(head, bytes, Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK))
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(2 * BLOCK)]), { level: 1 })
}

/** Serves the packages named; one with a folder under `installed` as it stands there, any other as a package without files. */
export async function registryOf(packages: readonly PackageFacts[], installed: string): Promise<Registry> {
  const asked: string[] = []
  const made = new Map<string, Buffer>()
  const archive = (p: PackageFacts): Buffer => {
    const ready = made.get(p.name)
    if (ready) return ready
    const folder = join(installed, p.name)
    const files: [string, Buffer][] = []
    const look = (path: string): void => {
      for (const entry of readdirSync(join(folder, path), { withFileTypes: true })) {
        const inside = path ? `${path}/${entry.name}` : entry.name
        // What was built on this computer isn't in what is published.
        if (entry.isDirectory()) inside === "build" || entry.name === "node_modules" || look(inside)
        else if (entry.isFile()) files.push([inside, readFileSync(join(folder, inside))])
      }
    }
    if (existsSync(folder)) look("")
    else files.push(["package.json", Buffer.from(JSON.stringify(p))])
    const bytes = tarball(files)
    made.set(p.name, bytes)
    return bytes
  }

  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? "/")
    asked.push(path)
    const found = packages.find((p) => path === `/${p.name}` || path.startsWith(`/${p.name}/-/`))
    if (!found) return void response.writeHead(404).end("{}")
    const bytes = archive(found)
    if (path.includes("/-/")) return void response.writeHead(200, { "content-type": "application/octet-stream" }).end(bytes)
    const file = `${found.name.split("/").at(-1)}-${found.version}.tgz`
    const dist = { tarball: `http://${request.headers.host}/${found.name}/-/${file}`, integrity: fingerprint(bytes) }
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ name: found.name, "dist-tags": { latest: found.version }, versions: { [found.version]: { ...found, dist } } }))
  })
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    asked,
    close: () => new Promise((done) => {
      server.close(() => done())
      server.closeAllConnections()
    }),
  }
}
