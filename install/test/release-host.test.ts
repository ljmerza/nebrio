/** The release host for real containers, asked as curl asks it: through its proxy, over TLS, following by hand. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { join } from "node:path"
import { test } from "node:test"
import { connect as connectTls } from "node:tls"
import { fileURLToPath } from "node:url"
import { run } from "../try/program.ts"
import { NUMBER, startReleaseHost, type ReleaseHost } from "../try/release-host.ts"
import { readReleaseManifest, strictly } from "./contract.ts"
import { PLACE } from "../../test/place.ts"


function ask(host: ReleaseHost, address: string): Promise<{ status: number; next: string; body: Buffer }> {
  const { hostname, pathname } = new URL(address)
  return new Promise((resolve, reject) => {
    const way = request({ host: "127.0.0.1", port: host.port, method: "CONNECT", path: `${hostname}:443` })
    way.on("error", reject)
    way.on("connect", (answer, socket) => {
      if (answer.statusCode !== 200) {
        socket.destroy()
        reject(new Error(`the proxy said ${answer.statusCode}`))
        return
      }
      // Written by hand into the tunnel: an HTTP client could open a connection of its own, past it.
      const inside = connectTls({ socket, servername: hostname, ca: host.maker }, () => inside.write(`GET ${pathname} HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`))
      const pieces: Buffer[] = []
      inside.on("error", reject)
      inside.on("data", (piece: Buffer) => pieces.push(piece))
      inside.on("end", () => {
        const all = Buffer.concat(pieces)
        const end = all.indexOf("\r\n\r\n")
        const heads = String(all.subarray(0, end))
        resolve({ status: Number(heads.slice(9, 12)), next: /^location: (.*)$/im.exec(heads)?.[1]?.trim() ?? "", body: all.subarray(end + 4) })
      })
    })
    way.end()
  })
}

test("it leads from the repository's number to the release's files, and to no other host", { timeout: 180_000 }, async (t) => {
  const folder = mkdtempSync(join(PLACE, "install-host-"))
  t.after(() => rmSync(folder, { recursive: true }))
  const host = await startReleaseHost(folder, "127.0.0.1")
  t.after(() => host.close())
  host.publish("1.0.0", new Map([["nebrio-host-1.0.0.tar.gz", Buffer.from("an archive")]]))
  host.asked.length = 0
  const latest = JSON.parse(String((await ask(host, `https://api.github.com/repositories/${NUMBER}/releases/latest`)).body)) as { assets: { browser_download_url: string }[] }
  assert.deepEqual(host.asked, [`https://api.github.com/repositories/${NUMBER}/releases/latest`])
  const [archive = "", list = ""] = latest.assets.map((one) => one.browser_download_url)
  const leads = await ask(host, list)
  assert.equal(leads.status, 302)
  const manifest = strictly(readReleaseManifest, JSON.parse(String((await ask(host, leads.next)).body)))
  assert.equal(manifest.files[0]?.size, 10)
  host.spoil = true
  assert.notEqual(String((await ask(host, (await ask(host, archive)).next)).body), "an archive")
  await assert.rejects(ask(host, "https://example.org/"), /403/)
})

test("it answers what a container asks while the try waits for that container", { timeout: 180_000 }, async (t) => {
  const folder = mkdtempSync(join(PLACE, "install-host-"))
  t.after(() => rmSync(folder, { recursive: true }))
  const host = await startReleaseHost(folder, "127.0.0.1")
  t.after(() => host.close())
  const asks = `require("net").connect(${host.port}, "127.0.0.1").on("data", (d) => { process.stdout.write(d); process.exit(7) }).write("GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n")`
  const ran = await run(process.execPath, ["-e", asks], { longest: 10_000 })
  assert.equal(ran.code, 7, ran.all)
  assert.match(ran.all, /^HTTP\/1\.1 405/)
  const late = await run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { longest: 300 })
  assert.equal(late.code, null)
  assert.match(late.all, /took longer than/)
  assert.equal((await run("/not/there", [], { longest: 1_000 })).code, null)
  assert.equal((await run("/bin/cat", [], { input: "from outside", longest: 5_000 })).all, "from outside")
})

test("NEBRIO_TRY_AT says where containers reach the release host; without it the container program's own word for this computer does", { timeout: 180_000 }, (t) => {
  const folder = mkdtempSync(join(PLACE, "install-words-"))
  t.after(() => rmSync(folder, { recursive: true }))
  const [docker, log] = [join(folder, "docker"), join(folder, "log")]
  // It starts what it is told to, and nothing can be done in it.
  writeFileSync(docker, `#!/bin/sh\necho "$*" >>'${log}'\n[ "$1" != exec ]\n`, { mode: 0o755 })
  const leads = (more: NodeJS.ProcessEnv): string[] => {
    rmSync(log, { force: true })
    const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../try/containers.ts", import.meta.url)), docker, "debian:13"], { encoding: "utf8", env: { ...process.env, ...more } })
    assert.equal(ran.status, 1, ran.stdout + ran.stderr)
    return [...new Set([...readFileSync(log, "utf8").matchAll(/--add-host made-up-releases:(\S+)/g)].map((m) => m[1]!))]
  }
  assert.deepEqual(leads({ NEBRIO_TRY_AT: "192.0.2.7" }), ["192.0.2.7"])
  assert.deepEqual(leads({ NEBRIO_TRY_AT: "" }), ["host-gateway"])
})

test("without a container program that answers, the script says so and tries nothing", { timeout: 180_000 }, () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../try/containers.ts", import.meta.url)), "/not/there/docker"], { encoding: "utf8" })
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [69, "", "/not/there/docker doesn't answer. Nothing was tried.\n"])
})
