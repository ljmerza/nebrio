/**
 * What a real Claude Code goes by (seen with 2.1.358): the `env` of its settings files is laid over what it was started with, before it asks anything;
 * the later file wins, and an empty value is none. And the settings that name a program of theirs for a sign-in.
 */
export function whatItGoesBy(x: Inside, args: string[], given: Record<string, string>, folder: string): { env: Record<string, string>; helpers: Record<string, string> } {
  const started = Object.fromEntries(args.slice(0, args.indexOf("/opt/claude/claude")).flatMap((a, i, all) => (all[i - 1] !== "-e" ? [] : [a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, given[a] ?? ""]])))
  const files = [`${CONFIG}/settings.json`, `${folder}/.claude/settings.json`, `${folder}/.claude/settings.local.json`, args[args.indexOf("--settings") + 1]!, "/etc/claude-code/managed-settings.json"].map((f) => x.json(f))
  const said = (o: object): Record<string, string> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== ""))
  const helpers = Object.assign({}, ...files.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => /Helper$|Refresh$|Export$/.test(k)))))
  return { env: said(Object.assign({}, started, ...files.map((f) => f.env ?? {}))), helpers: said(helpers) }
}

/** The agent in its box, made up: signed in or not by its own file in a made-up volume; and a container's files as its mounts make them. */
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { boxVolume } from "../../../storage/src/index.ts"
import { LABEL, LABEL_SERVER } from "../../src/container.ts"
import { sessionVolume } from "../../src/session-volumes.ts"
import type { FakeDocker } from "./docker.ts"
import type { DockerResult } from "../../src/ports.ts"
import { WORK } from "./work.ts"

/** The made-up server's own id: its volumes are named and marked by it. */
export const SERVER_ID = "srv-5e1f07ad32c9"
export const VOLUME = boxVolume("claude_code", SERVER_ID)
export const CODEX_VOLUME = boxVolume("codex", SERVER_ID)
export const CONFIG = "/home/sealed/.claude"
/** What the made-up agent signs in with. It lies in the made-up volume, and nowhere in what the server holds or says. */
export const IN_THE_BOX = "made-up-box-sign-in-SECRET-9c1e"

/** A session's own volume lies beside the box's. */
export const ownVolumeDir = (box: string, name: string): string => {
  const d = path.join(path.dirname(path.dirname(box)), name, "_data")
  fs.mkdirSync(d, { recursive: true })
  return d
}
/** A container's files, as its mounts make them: the longest place that holds a path decides where it is and whether it may be written. */
export class Inside {
  readonly mounts: { from: string; to: string; ro: boolean; volume: boolean }[]
  constructor(args: string[], volumeDir: string) {
    this.mounts = args.flatMap((a, i) => {
      if (args[i - 1] !== "--mount") return []
      const p = Object.fromEntries(a.split(",").map((x) => (x.includes("=") ? [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)] : [x, "yes"])))
      return [{ from: p.type === "volume" ? path.join(p.src!.startsWith(sessionVolume("")) ? ownVolumeDir(volumeDir, p.src!) : volumeDir, p["volume-subpath"] ?? "") : p.src!, to: p.dst!, ro: p.readonly === "yes", volume: p.type === "volume" }]
    })
  }
  at(p: string): { file: string; ro: boolean } | null {
    const m = this.mounts.filter((x) => p === x.to || p.startsWith(`${x.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]
    return m ? { file: path.join(m.from, p.slice(m.to.length)), ro: m.ro } : null
  }
  read(p: string): string | null {
    const f = this.at(p)?.file
    try {
      return f === undefined ? null : fs.readFileSync(f, "utf8")
    } catch {
      return null
    }
  }
  json(p: string): any {
    try {
      return JSON.parse(this.read(p) ?? "{}")
    } catch {
      return {}
    }
  }
  /** Writes wherever that may be written; false: it may not. */
  write(p: string, text: string): boolean {
    const f = this.at(p)
    if (!f || f.ro) return false
    fs.mkdirSync(path.dirname(f.file), { recursive: true })
    fs.writeFileSync(f.file, text)
    return true
  }
  list(p: string): string[] {
    const f = this.at(p)?.file
    try {
      return f === undefined ? [] : fs.readdirSync(f)
    } catch {
      return []
    }
  }
}

/** What an agent would run and read, by what its maker documents of its files and of the arguments it was started with. */
export function whatItTakes(x: Inside, args: string[], folder: string) {
  const managed = x.json("/etc/claude-code/managed-settings.json")
  const top = args.includes("--settings") ? x.json(args[args.indexOf("--settings") + 1]!) : {}
  const mine = [x.json(`${CONFIG}/settings.json`), x.json(`${folder}/.claude/settings.json`), x.json(`${folder}/.claude/settings.local.json`), top]
  const hooksOf = (s: any): string[] => Object.values(s.hooks ?? {}).flatMap((g: any) => g.flatMap((y: any) => y.hooks.map((h: any) => h.command ?? h.url)))
  const common = x.json(`${CONFIG}/.claude.json`)
  const servers = args.includes("--strict-mcp-config")
    ? x.json(args[args.indexOf("--mcp-config") + 1]!).mcpServers
    : { ...common.mcpServers, ...common.projects?.[folder]?.mcpServers, ...x.json(`${folder}/.mcp.json`).mcpServers }
  return {
    hooks: [managed, ...(managed.allowManagedHooksOnly ? [] : mine)].flatMap(hooksOf),
    allow: managed.allowManagedPermissionRulesOnly ? managed.permissions?.allow ?? [] : mine.flatMap((s) => s.permissions?.allow ?? []),
    model: mine.map((s) => s.model).filter(Boolean),
    servers: Object.keys(servers ?? {}).sort(),
    skills: x.list(`${CONFIG}/skills`).sort(), helpers: x.list(`${CONFIG}/agents`), commands: x.list(`${CONFIG}/commands`), plugins: x.list(`${CONFIG}/plugins`),
    instructions: x.read(`${CONFIG}/CLAUDE.md`) ?? "",
    conversations: x.list(`${CONFIG}/projects`).flatMap((d) => x.list(`${CONFIG}/projects/${d}`)).filter((f) => f.endsWith(".jsonl")),
    prompts: x.read(`${CONFIG}/history.jsonl`) ?? "",
    asksFirst: common.hasCompletedOnboarding !== true,
  }
}

/** The agent in the box: signed in or not by its own file there, as `claude auth …` would say it. */
export class MadeUpAgent {
  readonly dir: string
  /** Each command it was run with. */
  ran: string[][] = []
  /** It can't be started, or says nothing that can be read. */
  broken = false
  /** It doesn't sign out. */
  stays = false
  endsAt: number | undefined
  constructor(root: string) {
    this.dir = path.join(root, "docker-volumes", VOLUME, "_data")
    fs.mkdirSync(this.dir, { recursive: true })
  }
  get file(): string {
    return path.join(this.dir, ".credentials.json")
  }
  signIn(): void {
    fs.writeFileSync(this.file, JSON.stringify({ made: IN_THE_BOX, n: 1 }))
  }
  /** One file that is mounted by itself can't be removed from inside: the agent empties it. */
  signOut(): void {
    fs.writeFileSync(this.file, "")
  }
  /** What the server's own shell did in a container that has the volume whole: really run, on the made-up volume. */
  shells: string[][] = []
  readonly shell = (args: string[]): DockerResult => {
    this.shells.push(args)
    const i = args.indexOf("/bin/sh")
    const at = args.find((a, k) => args[k - 1] === "--mount" && a.includes(`src=${VOLUME}`))?.match(/dst=([^,]+)/)?.[1]
    if (i < 0 || at === undefined) return { code: 125, stdout: "", stderr: "not a shell with the volume" }
    const r = spawnSync("/bin/sh", args.slice(i + 1).map((a) => (a === at ? this.dir : a)), { encoding: "utf8", env: { PATH: "/usr/bin:/bin" }, cwd: this.dir })
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
  }
  readonly run = (args: string[]): DockerResult => {
    const words = args.slice(args.indexOf("/opt/claude/claude") + 1)
    this.ran.push(words)
    if (this.broken) return { code: 127, stdout: "", stderr: "exec format error" }
    if (words.join(" ") === "auth logout") {
      if (!this.stays) this.signOut()
      return { code: 0, stdout: "", stderr: "" }
    }
    const loggedIn = (fs.statSync(this.file, { throwIfNoEntry: false })?.size ?? 0) > 0
    const said = { loggedIn, authMethod: loggedIn ? "claude.ai" : "none", apiProvider: "firstParty", ...(loggedIn ? { email: "priya@orchard.example", subscriptionType: "max", ...(this.endsAt !== undefined ? { expiresAt: this.endsAt } : {}) } : {}) }
    return { code: loggedIn ? 0 : 1, stdout: `${JSON.stringify(said)}\n`, stderr: "" }
  }
}

/** Gives a made-up Docker the made-up agent and the files of its volume. */
export function boxOf(dd: FakeDocker, agent: MadeUpAgent): void {
  dd.agent = agent.run
  dd.shell = agent.shell
  dd.volumeFiles = agent.dir
}
/** What the made-up server writes on its volume at its making. */
export const LABELS: Readonly<Record<string, string>> = { [LABEL]: "1", [LABEL_SERVER]: SERVER_ID }

/** Codex's folder as image/codex.py finds it, really run on the made-up volume of a session. Codex itself is never run. */
export class CodexInside {
  /** What `codex --version` comes to in a container of its own. */
  version: DockerResult = { code: 0, stdout: "codex-cli 0.148.0\n", stderr: "" }
  /** Each part that was read: the container, and what was asked. */
  reads: { container: string; ask: { id: string; file?: string; from: number; most: number } }[] = []
  readonly #docker: FakeDocker
  readonly #agent: MadeUpAgent
  constructor(docker: FakeDocker, agent: MadeUpAgent) {
    this.#docker = docker
    this.#agent = agent
  }
  /** The volume that is Codex's folder in this container. */
  folder(container: string): string {
    return new Inside(this.#docker.runs.get(container)!, this.#agent.dir).at("/home/sealed/.codex")!.file
  }
  readonly run = (args: string[]): DockerResult => {
    if (args[0] === "run") return args.at(-1) === "--version" ? this.version : { code: 125, stdout: "", stderr: "only its version is asked here" }
    const env = Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "-e" ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]] : [])))
    const container = args[args.indexOf("python3") - 1]!
    this.reads.push({ container, ask: JSON.parse(env.NEBRIO_BOX_READ!) })
    return codexPy(["read"], { ...env, CODEX_HOME: this.folder(container) })
  }
}
export function codexPy(words: string[], env: Record<string, string>): DockerResult {
  const r = spawnSync("python3", ["-I", path.join(WORK, "src", "image", "codex.py"), ...words], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { PATH: "/usr/bin:/bin", ...env } })
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
}
