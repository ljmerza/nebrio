/**
 * The code host's interface, as far as a release needs it. The repository is always addressed by its number, which a rename or a move keeps and nobody else ever
 * gets, and no redirect is followed (SAFETY TS-124). There is nothing here that changes or deletes what is published: both begin with a look that it is a draft.
 */
import { readFileSync } from "node:fs"
import { MANIFEST } from "./files.ts"
import { ANSWER_MS, PAGE, SAID_MOST, UPLOAD_MS } from "./numbers.ts"

export interface HostRelease {
  id: number
  tag_name: string
  draft: boolean
  prerelease: boolean
  body: string | null
  upload_url: string
  /** Its files, as the host lists them with the release. */
  assets?: { name: string }[]
}
export interface HostAsset { id: number; name: string; size: number; state: string; digest?: string | null }

export interface HostPlace {
  /** `GITHUB_API_URL` */
  api: string
  number: number
  token: string
}

export class Host {
  readonly #at: HostPlace
  constructor(at: HostPlace) {
    this.#at = at
  }

  async #ask(method: string, address: string, body?: unknown, bytes?: Buffer): Promise<{ status: number; json: unknown }> {
    let r: Response
    try {
      r = await fetch(address, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(bytes ? UPLOAD_MS : ANSWER_MS),
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "nebrio-release",
          "x-github-api-version": "2022-11-28",
          ...(this.#at.token ? { authorization: `Bearer ${this.#at.token}` } : {}),
          ...(bytes ? { "content-type": "application/octet-stream" } : body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(bytes ? { body: new Uint8Array(bytes) } : body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (e) {
      throw new Error(`${method} ${address}: ${((e as Error).cause as Error | undefined)?.message ?? (e as Error).message}`)
    }
    const text = await r.text()
    if (!r.ok && r.status !== 404) throw new Error(`${method} ${address} was answered with ${r.status}: ${text.slice(0, SAID_MOST)}`)
    return { status: r.status, json: r.status === 404 || text === "" ? null : JSON.parse(text) }
  }
  async #must(method: string, path: string, body?: unknown): Promise<unknown> {
    const { status, json } = await this.#ask(method, this.#address(path), body)
    if (status === 404) throw new Error(`${method} ${path}: there is no such thing, or this job has no right to it`)
    return json
  }
  #address(path: string): string {
    return `${this.#at.api}/repositories/${this.#at.number}${path}`
  }

  /** What the repository with the number is called today. */
  async name(): Promise<string> {
    return ((await this.#must("GET", "")) as { full_name: string }).full_name
  }

  /** Every release there is, drafts too where the token may see them. */
  async releases(): Promise<HostRelease[]> {
    const all: HostRelease[] = []
    for (let page = 1; ; page++) {
      const some = (await this.#must("GET", `/releases?per_page=${PAGE}&page=${page}`)) as HostRelease[]
      all.push(...some)
      if (some.length < PAGE) return all
    }
  }

  async hasTag(tag: string): Promise<boolean> {
    return (await this.#ask("GET", this.#address(`/git/ref/tags/${tag}`))).status !== 404
  }

  async assets(release: number): Promise<HostAsset[]> {
    return (await this.#must("GET", `/releases/${release}/assets?per_page=${PAGE}`)) as HostAsset[]
  }

  async draft(o: { tag: string; commit: string; name: string; notes: string }): Promise<HostRelease> {
    return (await this.#must("POST", "/releases", { tag_name: o.tag, target_commitish: o.commit, name: o.name, body: o.notes, draft: true, prerelease: false })) as HostRelease
  }

  async #onlyDraft(release: number): Promise<void> {
    if (((await this.#must("GET", `/releases/${release}`)) as HostRelease).draft !== true) throw new Error(`release ${release} is published, and nothing published is ever changed`)
  }

  async deleteDraft(release: number): Promise<void> {
    await this.#onlyDraft(release)
    await this.#must("DELETE", `/releases/${release}`)
  }

  async upload(to: HostRelease, name: string, file: string): Promise<void> {
    await this.#onlyDraft(to.id)
    const { status } = await this.#ask("POST", `${to.upload_url.replace(/\{.*$/, "")}?name=${encodeURIComponent(name)}`, undefined, readFileSync(file))
    if (status === 404) throw new Error(`${name} couldn't be uploaded: there is no such release, or this job has no right to it`)
  }

  async publish(release: number): Promise<HostRelease> {
    await this.#onlyDraft(release)
    return (await this.#must("PATCH", `/releases/${release}`, { draft: false, prerelease: false, make_latest: "true" })) as HostRelease
  }
}

export function hostFromEnvironment(number: number, env: NodeJS.ProcessEnv = process.env): Host {
  const api = env.GITHUB_API_URL
  if (!api) throw new Error("GITHUB_API_URL isn't set: this runs on the build service")
  return new Host({ api: api.replace(/\/$/, ""), number, token: env.GITHUB_TOKEN ?? "" })
}

/**
 * Why this version can't be the next one, or nothing. Only a release with `nebrio-release.json` is one of this program: the older Nebrio's may be in the
 * same repository, and their numbers are higher.
 */
export async function whyNotNext(host: Host, version: string, tag: string, code: (v: string) => number): Promise<string[]> {
  const out: string[] = []
  const published = (await host.releases()).filter((r) => !r.draft && (r.assets ?? []).some((a) => a.name === MANIFEST))
  const versions = published.map((r) => r.tag_name.replace(/^v/, "")).filter((v) => /^\d+\.\d+\.\d+$/.test(v))
  const newest = versions.reduce((a, b) => (a !== "" && code(a) >= code(b) ? a : b), "")
  if (newest !== "" && code(version) <= code(newest)) out.push(`version.json says ${version}, and ${newest} is published already; the number only grows`)
  if (await host.hasTag(tag)) out.push(`there is a tag ${tag} already; a version is released once`)
  return out
}
