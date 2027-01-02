/**
 * The person's own `git`, `gh` and `glab`, as a push uses them (DESIGN §10.17, SAFETY TS-71 to TS-76). Every program is started by the
 * full path it was handed in with, and with arguments, environment and folder of the server's making. What they print is looked
 * through for what happened; of their own words only covered and cut ones go on.
 */
import { randomBytes } from "node:crypto"
import type { PullRequest } from "../../../codec/src/index.ts"
import type { StateFolder } from "../../../storage/src/index.ts"
import { shortText } from "../guard.ts"
import type { FilesProblem, PushTools, Ran, Runner } from "../ports.ts"
import { PUSH } from "../values.ts"
import { readAddress } from "../work/address.ts"
import type { PlaceFound } from "../work/types.ts"

export type PullTool = "gh" | "glab"
export type Place = Extract<PlaceFound, { r: "place" }>

export interface ToolsOptions {
  tools: PushTools
  runner: Runner
  /** The person's home folder: their own settings and sign-in are found by it. */
  home: string
  /** The ssh agent's socket, when there is one. */
  sshAgent?: string
  folder: StateFolder
  report(p: FilesProblem): void
}

/** The system's own folders and no other: nothing is ever found in a project's. */
const SYSTEM_FOLDERS = "/usr/bin:/bin:/usr/sbin:/sbin"

/** Said to git each time, whatever the settings are: no hook, no way but these two, nothing else goes along, no other address. */
const ALWAYS = [
  "core.hooksPath=/dev/null", "http.followRedirects=false", "protocol.allow=never", "protocol.https.allow=always", "protocol.ssh.allow=always", "push.followTags=false",
  "push.gpgSign=false", "push.recurseSubmodules=no",
].flatMap((s) => ["-c", s])

/** A folder that looks like a repository without anything in it, so that git looks for none further up; and an empty one. */
export interface Room {
  repository: string
  empty: string
  leave(): Promise<void>
}

export type PushEnd =
  | { kind: "pushed" }
  /** Nothing was changed there. `taken`: by a branch of that name. */
  | { kind: "refused"; why: "said" | "sign_in" | "taken"; words?: string }
  | { kind: "not_known" }

/** What the person's own settings say of addresses and of who they are. */
export interface OwnSettings {
  name?: string
  email?: string
  rewrites: { to: string; from: string; push: boolean }[]
}

export type PullEnd = { kind: "opened"; pull: PullRequest } | { kind: "refused"; words: string } | { kind: "no_answer" } | { kind: "other" }

export interface PullAsk {
  title: string
  text: string
  base: string
  draft: boolean
}

export class Tools {
  readonly #o: ToolsOptions
  constructor(o: ToolsOptions) {
    this.#o = o
  }

  has(tool: keyof PushTools): boolean {
    return this.#o.tools[tool] !== undefined
  }

  async #run(tool: keyof PushTools, what: string, args: readonly string[], folder: string, ms: number, input?: string): Promise<Ran> {
    const program = this.#o.tools[tool]
    if (program === undefined) return { kind: "not_started", why: "not_there" }
    const env = { HOME: this.#o.home, PATH: SYSTEM_FOLDERS, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", ...(this.#o.sshAgent !== undefined ? { SSH_AUTH_SOCK: this.#o.sshAgent } : {}) }
    const r = await this.#o.runner.run({ program, args, env, folder, ms, ...(input !== undefined ? { input } : {}) })
    if (r.kind !== "ended" || r.code !== 0) this.#o.report({ kind: "program_failed", program: tool, what, code: r.kind === "ended" ? r.code : null, bytes: r.kind === "not_started" ? 0 : r.out.length + r.err.length })
    return r
  }

  async room(sessionId: string): Promise<Room> {
    const { folder } = this.#o
    const rel = `outgoing/${sessionId}/room-${randomBytes(6).toString("hex")}`
    for (const d of ["empty", ".git/objects", ".git/refs"]) await folder.ensureDir(`${rel}/${d}`)
    await folder.writeFile(`${rel}/.git/config`, "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\thooksPath = /dev/null\n")
    await folder.writeFile(`${rel}/.git/HEAD`, "ref: refs/heads/none\n")
    return {
      repository: folder.abs(rel),
      empty: folder.abs(`${rel}/empty`),
      leave: async () => {
        await folder.removeTree(rel)
        if ((await folder.info(`outgoing/${sessionId}`)) && (await folder.list(`outgoing/${sessionId}`)).length === 0) await folder.removeTree(`outgoing/${sessionId}`)
      },
    }
  }

  // ---- git ----

  /** Null: they couldn't be asked for. */
  async settings(at: string): Promise<OwnSettings | null> {
    const r = await this.#run("git", "settings", ["config", "--null", "--get-regexp", "^(user\\.(name|email)|url\\..*\\.(push)?insteadof)$"], at, PUSH.settingsMs)
    // 1: there are none of these.
    if (r.kind !== "ended" || (r.code !== 0 && r.code !== 1)) return null
    const own: OwnSettings = { rewrites: [] }
    for (const entry of r.out.split("\0")) {
      const cut = entry.indexOf("\n")
      if (cut < 0) continue
      const [key, value] = [entry.slice(0, cut), entry.slice(cut + 1)]
      if (key === "user.name") own.name = value
      else if (key === "user.email") own.email = value
      else {
        const m = /^url\.(.*)\.(push)?insteadof$/s.exec(key)
        if (m) own.rewrites.push({ to: m[1]!, from: value, push: m[2] !== undefined })
      }
    }
    return own
  }

  async push(o: { place: Pick<Place, "address">; commit: string; branch: string; repository: string }): Promise<PushEnd> {
    const ref = `refs/heads/${o.branch}`
    const r = await this.#run("git", "push", [...ALWAYS, "push", "--porcelain", "--no-verify", `--force-with-lease=${ref}:`, "--", o.place.address, `${o.commit}:${ref}`], o.repository, PUSH.pushMs)
    if (r.kind === "not_started") return { kind: "refused", why: "said", words: "`git` couldn't be started" }
    for (const line of r.out.split("\n")) {
      const m = /^([ +\-*=!])\t[^\t]+\t(.*)$/.exec(line)
      if (!m) continue
      if (m[1] !== "!") return r.kind === "ended" && r.code === 0 ? { kind: "pushed" } : { kind: "not_known" }
      const why = /\((.*)\)\s*$/.exec(m[2]!)?.[1] ?? m[2]!
      if (/stale info|already exists|non-fast-forward|fetch first/.test(why)) return { kind: "refused", why: "taken" }
      return { kind: "refused", why: "said", words: said(why) }
    }
    if (r.kind === "ended" && r.code !== 0 && /authentication failed|could not read (?:username|password)|permission denied|terminal prompts disabled|host key verification failed/i.test(r.err)) {
      return { kind: "refused", why: "sign_in" }
    }
    return { kind: "not_known" }
  }

  /** The commit a branch has there; `none`: there is no such branch; null: the place didn't say. */
  async branchThere(o: { address: string; branch: string; at: string }): Promise<string | "none" | null> {
    const ref = `refs/heads/${o.branch}`
    const r = await this.#run("git", "look", [...ALWAYS, "ls-remote", "--", o.address, ref], o.at, PUSH.askMs)
    if (r.kind !== "ended" || r.code !== 0) return null
    for (const line of r.out.split("\n")) {
      const m = /^([0-9a-f]{40}|[0-9a-f]{64})\t(.*)$/.exec(line)
      if (m && m[2] === ref) return m[1]!
    }
    return "none"
  }

  // ---- gh and glab ----

  /** The tool that can open a pull request there, or why none can. */
  async pullTool(host: string, at: string): Promise<{ kind: "can"; with: PullTool } | { kind: "cannot"; why: "host_not_known" | "no_tool" | "not_signed_in"; says: string }> {
    const known = host === "github.com" ? "gh" : host === "gitlab.com" ? "glab" : undefined
    if (known) {
      if (!this.has(known)) return { kind: "cannot", why: "no_tool", says: `\`${known}\` isn't on this computer. The branch can be pushed.` }
      return (await this.#signedIn(known, host, at)) ? { kind: "can", with: known } : { kind: "cannot", why: "not_signed_in", says: `Sign in with \`${known} auth login\` on the computer first.` }
    }
    // A place of somebody's own is known by the tool that is signed in there. Neither takes one by its port.
    const both = /:\d+$/.test(host) ? [] : await Promise.all((["gh", "glab"] as const).map((t) => this.has(t) && this.#signedIn(t, host, at)))
    const i = both.indexOf(true)
    return i < 0 ? { kind: "cannot", why: "host_not_known", says: `Nebrio can't open pull requests at ${plainHost(host)}. The branch can be pushed.` } : { kind: "can", with: i === 0 ? "gh" : "glab" }
  }

  async #signedIn(tool: PullTool, host: string, at: string): Promise<boolean> {
    const r = await this.#run(tool, "signed_in", ["auth", "status", `--hostname=${host}`], at, PUSH.settingsMs)
    return r.kind === "ended" && r.code === 0
  }

  async openPull(tool: PullTool, o: { host: string; path: string; branch: string; empty: string; ms: number } & PullAsk): Promise<PullEnd> {
    const args =
      tool === "gh"
        ? ["pr", "create", `--repo=${o.host}/${o.path}`, `--head=${o.branch}`, `--base=${o.base}`, `--title=${o.title}`, "--body-file=-", ...(o.draft ? ["--draft"] : [])]
        : ["mr", "create", `--repo=https://${o.host}/${o.path}`, `--source-branch=${o.branch}`, `--target-branch=${o.base}`, `--title=${o.title}`, `--description=${o.text}`, "--yes", ...(o.draft ? ["--draft"] : [])]
    const r = await this.#run(tool, "open_pull_request", args, o.empty, o.ms, tool === "gh" ? o.text : undefined)
    if (r.kind === "not_started") return { kind: "other" }
    const at = r.kind === "ended" && r.code === 0 ? pullIn(`${r.out}\n${r.err}`, o.host, o.path) : undefined
    if (at) return { kind: "opened", pull: at }
    const broke = r.kind === "over_time" || /timed? ?out|connection (?:reset|refused)|error connecting|no such host|unexpected eof|tls handshake/i.test(r.err)
    if (broke || r.code === 0 || /already exists/i.test(r.err)) {
      // Never opened twice: it is looked for by its branch before anything is said.
      const there = await this.findPull(tool, o)
      if (there && there !== "none") return { kind: "opened", pull: there }
      return broke && there === null ? { kind: "no_answer" } : { kind: "other" }
    }
    const words = said(r.err.split("\n").map((l) => l.trim()).findLast((l) => l !== "") ?? "")
    return words === "" ? { kind: "other" } : { kind: "refused", words }
  }

  /** The pull request of a branch; `none`: there is none; null: the place didn't say. */
  async findPull(tool: PullTool, o: { host: string; path: string; branch: string; empty: string }): Promise<PullRequest | "none" | null> {
    const args =
      tool === "gh"
        ? ["pr", "list", `--repo=${o.host}/${o.path}`, `--head=${o.branch}`, "--state=all", "--limit=1", "--json=number,url"]
        : ["mr", "list", `--repo=https://${o.host}/${o.path}`, `--source-branch=${o.branch}`, "--all", "--output=json"]
    const r = await this.#run(tool, "find_pull_request", args, o.empty, PUSH.askMs)
    if (r.kind !== "ended" || r.code !== 0) return null
    let list: unknown
    try {
      list = JSON.parse(r.out)
    } catch {
      return null
    }
    if (!Array.isArray(list)) return null
    if (list.length === 0) return "none"
    const url = (list[0] as { url?: unknown; web_url?: unknown } | null)?.[tool === "gh" ? "url" : "web_url"]
    return (typeof url === "string" && pullIn(url, o.host, o.path)) || null
  }
}

// ---- what they say ----

/** Without its port. */
export const plainHost = (host: string): string => host.replace(/:\d+$/, "")

/** One line of a program's, without what programs put around it; covered, cleaned, cut. */
function said(line: string): string {
  const plain = line
    .replace(/^(?:x |error:? |fatal: |pull request create failed: |failed to create merge request[^:]*: |graphql: )+/i, "")
    .replace(/^graphql: /i, "").replace(/ \([A-Za-z]+\)$/, "").replace(/[\s.]+$/, "")
  return shortText(plain, PUSH.words).text
}

/** A pull request's number, and its address put together anew: only one at this very place counts. */
function pullIn(text: string, host: string, path: string): PullRequest | undefined {
  for (const [word] of text.matchAll(/https:\/\/[^\s"'<>]+/g)) {
    let u: URL
    try {
      u = new URL(word)
    } catch {
      continue
    }
    const m = /^\/(.+?)\/(pull|-\/merge_requests)\/([1-9]\d{0,9})\/?$/.exec(u.pathname)
    if (u.username !== "" || u.password !== "" || u.host.toLowerCase() !== host || m?.[1]!.toLowerCase() !== path.toLowerCase()) continue
    return { number: Number(m[3]), url: `https://${host}/${path}/${m[2]}/${m[3]}` }
  }
  return undefined
}

/** Whether the person's own settings would send git from this address to another place than the one that is shown. */
export function ledAway(place: Pick<Place, "address" | "host" | "path">, own: OwnSettings): boolean {
  const longest = (push: boolean): string | undefined => {
    const fits = own.rewrites.filter((r) => r.push === push && r.from !== "" && place.address.startsWith(r.from)).sort((a, b) => b.from.length - a.from.length)[0]
    return fits && fits.to + place.address.slice(fits.from.length)
  }
  // Pushing goes by the ones for pushing, or else as looking does.
  return [longest(true), longest(false)].some((to) => {
    if (to === undefined) return false
    const a = readAddress(to)
    return "r" in a || a.host !== place.host || a.path.toLowerCase() !== place.path.toLowerCase()
  })
}
