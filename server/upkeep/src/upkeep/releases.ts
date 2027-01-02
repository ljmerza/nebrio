/**
 * The project's releases on GitHub (DESIGN §11.2, SAFETY CS-51, TS-124): where the server's own new version, the phone app and the notes come from, and
 * nowhere else. The address is one setting, `releases.json`: the repository's name and its number. GitHub gives every repository a number that a rename or
 * a move keeps and that no other repository ever gets, so the number is what is trusted, never the name.
 *
 * A release has `nebrio-release.json`, the server's archive and the phone app; without one of these there is none. By that the older Nebrio's releases,
 * which may be in the same repository with higher numbers, are none for anything here: not for an update, not for the app, not for the notes.
 */
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, promises as fsp, readFileSync } from "node:fs"
import { once } from "node:events"
import { readReleaseManifest, type ReleaseManifest } from "../../../../contract/ts/cli.ts"
import { newContext } from "../../../../contract/ts/read.ts"
import { MANIFEST_FILE, fileForPhone, serverArchive, USER_AGENT } from "../names.ts"
import { APP_FILE_MOST, NOTES, NOTES_ANSWER_MOST, REDIRECTS_MOST, RELEASE_ANSWER_MOST, RELEASE_ANSWER_MS, RELEASE_FILE_MS, SERVER_ARCHIVE_MOST } from "../numbers.ts"
import { isPreview, isVersion, versionCode } from "../versions.ts"

/** Where the releases are. */
export interface ReleaseAddress {
  /** `owner/name`. */
  repository: string
  number: number
}

const SETTING = new URL("../../releases.json", import.meta.url)

/** The program's own setting; null as long as the owner hasn't named the repository. */
export function releaseAddress(file: URL | string = SETTING): ReleaseAddress | null {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as Partial<ReleaseAddress>
    return typeof v.repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(v.repository) && Number.isSafeInteger(v.number) && v.number! > 0 ? { repository: v.repository, number: v.number! } : null
  } catch {
    return null
  }
}

export interface ReleaseFile {
  name: string
  size: number
  sha256: string
  /** GitHub's number of it. */
  id: number
}
export interface Release {
  version: string
  server: ReleaseFile
  app: ReleaseFile
}

export type LookResult =
  | { kind: "release"; release: Release }
  /** There is no release, or its files aren't all there. */
  | { kind: "none" }
  | { kind: "no_connection" }
  /** Something else answers at the address, or what came isn't what it says it is. */
  | { kind: "bad_release"; release?: string }

export type FetchResult = "bad_release" | "no_connection" | "no_room" | "not_permitted" | "ok"
export interface PublishedNote {
  version: string
  at?: number
  markdown: string
}

export interface ReleaseSource {
  latest(): Promise<LookResult>
  /** Puts one file of a release at `to`. It is there only when it is exactly the file the release names. */
  fetch(file: ReleaseFile, to: string): Promise<FetchResult>
  /** The notes of the releases, newest first; null: they couldn't be read. */
  notes(): Promise<PublishedNote[] | null>
}

const API = "api.github.com"
/** GitHub's own hosts, by the alphabet, and what a release needs of each. Another one is never followed to. */
const HOSTS: readonly string[] = [
  "api.github.com", // docs.github.com, "REST API endpoints for releases", read 2026-12-24
  "github.com", // the same: a release's page and the addresses of its files
  "objects.githubusercontent.com", // docs.github.com, "About self-hosted runners", hosts that releases are fetched from, read 2026-12-24
  "release-assets.githubusercontent.com", // the same
]

class Bad extends Error {}
class NotReached extends Error {}

export function githubReleases(address: ReleaseAddress, o: { fetch?: typeof fetch } = {}): ReleaseSource {
  const ask = o.fetch ?? fetch
  const { number } = address

  /** Follows an address only where it stays on GitHub's hosts, over TLS, and with the same repository. */
  async function get(url: string, accept: string, ms: number): Promise<Response> {
    const signal = AbortSignal.timeout(ms)
    for (let hop = 0; hop <= REDIRECTS_MOST; hop++) {
      const u = new URL(url)
      if (u.protocol !== "https:" || u.port !== "" || !HOSTS.includes(u.hostname)) throw new Bad()
      const said = u.hostname === API ? /^\/repositories\/(\d+)(?:\/|$)/.exec(u.pathname) : /^\/github-production-release-asset[^/]*\/(\d+)\//.exec(u.pathname)
      if (said && Number(said[1]) !== number) throw new Bad()
      // A name led to at the end of a redirect says nothing of whose it is.
      if (hop > 0 && !said && (u.hostname === API || u.hostname === "github.com")) throw new Bad()
      let res: Response
      try {
        res = await ask(url, { redirect: "manual", signal, headers: { accept, "user-agent": USER_AGENT } })
      } catch {
        throw new NotReached()
      }
      const next = res.headers.get("location")
      if (res.status >= 300 && res.status < 400 && next !== null) {
        await res.body?.cancel()
        url = new URL(next, url).toString()
        continue
      }
      return res
    }
    throw new Bad()
  }

  async function text(url: string, accept: string, most: number): Promise<string | null> {
    const res = await get(url, accept, RELEASE_ANSWER_MS)
    if (res.status === 404) return null
    if (!res.ok || !res.body) throw new NotReached()
    const parts: Uint8Array[] = []
    let size = 0
    try {
      for await (const b of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += b.length
        if (size > most) throw new Bad()
        parts.push(b)
      }
    } catch (e) {
      throw e instanceof Bad ? e : new NotReached()
    }
    return Buffer.concat(parts).toString("utf8")
  }
  async function json(path: string, most: number): Promise<unknown> {
    const t = await text(`https://${API}${path}`, "application/vnd.github+json", most)
    if (t === null) return null
    try {
      return JSON.parse(t)
    } catch {
      throw new NotReached()
    }
  }

  /** The repository as it is called now, if it is the one with the number. */
  async function home(): Promise<string> {
    const r = (await json(`/repos/${address.repository}`, RELEASE_ANSWER_MOST)) as { id?: unknown; full_name?: unknown } | null
    if (r === null || r.id !== number || typeof r.full_name !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(r.full_name)) throw new Bad()
    return r.full_name
  }

  return {
    async latest() {
      let named: string | undefined
      try {
        const at = await home()
        const r = (await json(`/repos/${at}/releases/latest`, RELEASE_ANSWER_MOST)) as { tag_name?: unknown; assets?: unknown } | null
        const version = typeof r?.tag_name === "string" ? r.tag_name.replace(/^v/, "") : ""
        if (!isVersion(version) || isPreview(version) || !Array.isArray(r!.assets)) return { kind: "none" }
        named = version
        const ids = new Map<string, number>()
        for (const a of r!.assets as { name?: unknown; id?: unknown }[]) if (typeof a?.name === "string" && Number.isSafeInteger(a.id)) ids.set(a.name, a.id as number)
        const wanted = [MANIFEST_FILE, serverArchive(version), fileForPhone(version)]
        if (!wanted.every((n) => ids.has(n))) return { kind: "none" }
        const said = await text(`https://${API}/repos/${at}/releases/assets/${ids.get(MANIFEST_FILE)}`, "application/octet-stream", RELEASE_ANSWER_MOST)
        if (said === null) return { kind: "none" }
        const m = manifestIn(said)
        if (!m || m.version !== version || m.versionCode !== versionCode(version)) throw new Bad()
        const file = (name: string, kind: string, most: number): ReleaseFile | null => {
          const f = m.files.find((x) => x.name === name && x.kind === kind)
          return f && f.size <= most && /^[0-9a-f]{64}$/.test(f.sha256) ? { name, size: f.size, sha256: f.sha256, id: ids.get(name)! } : null
        }
        const server = file(serverArchive(version), "server", SERVER_ARCHIVE_MOST)
        const app = file(fileForPhone(version), "phone_app", APP_FILE_MOST)
        return server && app ? { kind: "release", release: { version, server, app } } : { kind: "none" }
      } catch (e) {
        return e instanceof Bad ? { kind: "bad_release", ...(named !== undefined ? { release: named } : {}) } : { kind: "no_connection" }
      }
    },

    async fetch(file, to) {
      try {
        const res = await get(`https://${API}/repos/${await home()}/releases/assets/${file.id}`, "application/octet-stream", RELEASE_FILE_MS)
        if (!res.ok || !res.body) return "no_connection"
        return await saveChecked(res.body, to, file)
      } catch (e) {
        return e instanceof Bad ? "bad_release" : "no_connection"
      }
    },

    async notes() {
      try {
        const list = await json(`/repos/${await home()}/releases?per_page=${NOTES.kept}`, NOTES_ANSWER_MOST)
        if (!Array.isArray(list)) return null
        const out: PublishedNote[] = []
        for (const r of list as { tag_name?: unknown; body?: unknown; published_at?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown }[]) {
          const version = typeof r?.tag_name === "string" ? r.tag_name.replace(/^v/, "") : ""
          if (!isVersion(version) || r.draft === true || r.prerelease === true || !hasManifest(r.assets)) continue
          const at = typeof r.published_at === "string" ? Date.parse(r.published_at) : NaN
          out.push({ version, ...(Number.isFinite(at) ? { at } : {}), markdown: typeof r.body === "string" ? r.body : "" })
        }
        return out
      } catch {
        return null
      }
    },
  }
}

const hasManifest = (assets: unknown): boolean => Array.isArray(assets) && assets.some((a: { name?: unknown } | null) => a?.name === MANIFEST_FILE)

function manifestIn(text: string): ReleaseManifest | null {
  try {
    return readReleaseManifest(JSON.parse(text), "$", newContext())
  } catch {
    return null
  }
}

/** Keeps a file only if it is exactly as long as it should be and has the fingerprint it should have. */
export async function saveChecked(body: ReadableStream<Uint8Array>, to: string, want: { size: number; sha256: string }): Promise<FetchResult> {
  const hash = createHash("sha256")
  const out = createWriteStream(to, { mode: 0o600, flags: "wx" })
  // An error may come between two writes: kept until it is looked at.
  let broken: NodeJS.ErrnoException | null = null
  out.on("error", (e) => (broken = e))
  let size = 0
  let result: FetchResult = "ok"
  try {
    for await (const b of body as unknown as AsyncIterable<Uint8Array>) {
      size += b.length
      if (size > want.size) break
      hash.update(b)
      if (broken) break
      if (!out.write(b)) await Promise.race([once(out, "drain"), once(out, "close")])
    }
    if (!broken) await new Promise<void>((r) => out.end(r))
    if (size !== want.size || hash.digest("hex") !== want.sha256) result = "bad_release"
  } catch {
    result = "no_connection"
  }
  if (broken) result = writeTrouble(broken)
  if (result !== "ok") {
    out.destroy()
    await fsp.rm(to, { force: true })
  }
  return result
}

/** What the person has to mend when a file can't be written. */
export function writeTrouble(e: unknown): "no_room" | "not_permitted" {
  const code = (e as NodeJS.ErrnoException)?.code ?? ""
  return code === "ENOSPC" || code === "EDQUOT" ? "no_room" : "not_permitted"
}

/** A file's SHA-256. */
export async function fileSha256(path: string): Promise<string> {
  const h = createHash("sha256")
  for await (const b of createReadStream(path)) h.update(b as Buffer)
  return h.digest("hex")
}
