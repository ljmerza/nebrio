/**
 * Lets a server of the version before update itself from the release that is about to go out, with that version's own code. Around it is a code host made up
 * in this process: it answers with the release's files as they lie there, so nothing is fetched and no server of this computer is touched.
 *
 * Then the older program looks at the same release, as it is known to: it must find nothing.
 */
import assert from "node:assert/strict"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { olderTakes, readVersion, serverArchive, tagOf } from "./files.ts"
import { FILES } from "./gather.ts"
import { TRY_PROOF_MS } from "./numbers.ts"
import { run } from "./run.ts"
import { readSettings } from "./settings.ts"

const API = "api.github.com"
const STORE = "release-assets.githubusercontent.com"

/** Answers as the code host does for the addresses a server asks, and refuses every other one. */
export function madeUpHost(repository: string, number: number, version: string, files: string): { fetch: typeof fetch; asked: string[]; names: string[] } {
  const names = readdirSync(files).sort()
  const asked: string[] = []
  const answer = (input: string | URL | Request): Response => {
    const u = new URL(String(input))
    asked.push(u.href)
    const json = (v: unknown): Response => new Response(JSON.stringify(v))
    if (u.hostname === API && u.pathname === `/repos/${repository}`) return json({ id: number, full_name: repository })
    if (u.hostname === API && u.pathname === `/repos/${repository}/releases/latest`) return json({ tag_name: tagOf(version), assets: names.map((name, id) => ({ id: id + 1, name })) })
    const id = Number(/\/releases\/assets\/(\d+)$/.exec(u.pathname)?.[1])
    if (u.hostname === API && names[id - 1]) return new Response(null, { status: 302, headers: { location: `https://${STORE}/github-production-release-asset/${number}/made-up?n=${id}` } })
    const kept = names[Number(u.searchParams.get("n")) - 1]
    if (u.hostname === STORE && kept) return new Response(new Uint8Array(readFileSync(join(files, kept))))
    return new Response("{}", { status: 404 })
  }
  return { fetch: ((input: string | URL | Request) => Promise.resolve(answer(input))) as typeof fetch, asked, names }
}

export interface UpdateWishes {
  root: string
  /** What `gather` put together. */
  folder: string
  /** The archive of the release before; none before the first, and then the new program stands in for it under a smaller number. */
  before?: string
  /** A folder of this try alone. */
  scratch: string
}

type Upkeep = typeof import("../../server/upkeep/src/upkeep/self-update.ts") & typeof import("../../server/upkeep/src/upkeep/releases.ts")

async function programIn(folder: string): Promise<{ upkeep: Upkeep; storage: typeof import("../../server/storage/src/index.ts") }> {
  const from = <T>(path: string): Promise<T> => import(pathToFileURL(join(folder, path)).href) as Promise<T>
  return {
    upkeep: { ...(await from<Upkeep>("server/upkeep/src/upkeep/self-update.ts")), ...(await from<Upkeep>("server/upkeep/src/upkeep/releases.ts")) },
    storage: await from("server/storage/src/index.ts"),
  }
}

export async function tryUpdate(o: UpdateWishes): Promise<{ from: string; to: string }> {
  const to = readVersion(join(o.root, "version.json"))
  const { settings } = readSettings(o.root)
  const files = join(resolve(o.folder), FILES)
  const scratch = resolve(o.scratch)
  if (existsSync(scratch) && readdirSync(scratch).length > 0) throw new Error(`${scratch} holds something already; give a new folder`)
  mkdirSync(scratch, { recursive: true })

  const packed = o.before ?? join(files, serverArchive(to))
  run("tar", ["-xzf", packed, "-C", scratch])
  const top = join(scratch, readdirSync(scratch)[0]!)
  let from = readVersion(join(top, "version.json"))
  if (o.before === undefined) writeFileSync(join(top, "version.json"), `{ "version": "${(from = "0.0.1")}" }\n`)
  const install = join(scratch, "install")
  mkdirSync(install)
  cpSync(top, join(install, from), { recursive: true })
  rmSync(top, { recursive: true })
  symlinkSync(join(install, from), join(install, "current"))

  const host = madeUpHost(settings.repository, settings.number, to, files)
  const clock = { now: () => Date.now() }
  const timer = { after: (ms: number, f: () => void) => { const t = setTimeout(f, ms); t.unref(); return () => clearTimeout(t) } }

  /** One start of the service: whatever `current` leads to, with that program's own code. */
  const start = async () => {
    const folder = realpathSync(join(install, "current"))
    const version = readVersion(join(folder, "version.json"))
    const { upkeep, storage } = await programIn(folder)
    const opened = await storage.openServerStorage({
      root: join(scratch, "state"), disk: storage.realDisk, clock, notify: () => {}, settings: { projectsFolder: join(scratch, "projects"), phoneWayIn: false },
    })
    if (!opened.ok) throw new Error(`the made-up state folder was refused: ${opened.check.says}`)
    let restarts = 0
    const server = new upkeep.SelfUpdate({
      storage: opened.storage, clock, timer, install: { kind: "service", root: install, version, restart: [] }, proofMs: TRY_PROOF_MS,
      releases: upkeep.githubReleases({ repository: settings.repository, number: settings.number }, { fetch: host.fetch }), restartNow: () => void restarts++, look: () => {},
    })
    await server.start()
    return { version, server, look: async () => server.take(await upkeep.githubReleases({ repository: settings.repository, number: settings.number }, { fetch: host.fetch }).latest()), restarts: () => restarts }
  }

  const old = await start()
  assert.equal(old.version, from)
  await old.look()
  assert.equal(old.server.view().failure?.says, undefined, `${from} didn't take ${to}`)
  assert.equal(old.restarts(), 1, `${from} didn't start anew after it had fetched ${to}`)
  old.server.stop()
  const next = await start()
  assert.equal(next.version, to, "the service still leads to the version before")
  const last = next.server.view().last
  assert.deepEqual([last?.from, last?.to], [from, to])
  // The same release again: never the same, never back (SAFETY CS-52).
  const asked = host.asked.length
  await next.look()
  assert.equal(next.restarts(), 0)
  assert.ok(!host.asked.slice(asked).some((a) => a.includes(STORE) && a.endsWith(`n=${host.names.indexOf(serverArchive(to)) + 1}`)), "it fetched its own version again")
  next.server.stop()

  assert.deepEqual(olderTakes(to, host.names), [], "the older program would take this release")
  return { from, to }
}
