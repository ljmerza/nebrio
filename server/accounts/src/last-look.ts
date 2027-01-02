/**
 * The last look before an agent is started: told an address that isn't its maker's and given no key, an agent signs with the person's own
 * sign-in there. Such a start is refused, whatever the reason the key is missing.
 *
 * What the agent gets is its environment with the `env` of its settings files laid over it: the person's, the folder's, the start's own
 * (`--settings`) and the organisation's. Only those are read, and only these names are looked at; no address or key is ever reported or said.
 *
 * - A key is `ANTHROPIC_AUTH_TOKEN` alone. About `ANTHROPIC_API_KEY` Claude Code asks the person first, and a no leaves the sign-in;
 *   `apiKeyHelper` is a program that may give nothing.
 * - A folder's settings hold only once it is trusted: it has to be right with them and without them. And what is somebody else's than the folder's goes
 *   nowhere by the folder's word (`#byFolder`): no key of the start or of the person's settings, no cloud's sign-in, and nothing past a proxy that is
 *   let read along. A program of the folder's (`apiKeyHelper`, hooks, what `NODE_OPTIONS` loads) isn't looked at: outside a container each of them runs
 *   with the person's rights once the folder is trusted, and that is what the trust is asked for.
 * - What the session was chosen to run on (`given.ts`) has to be what counts in the end: its address, and its key or none. What a folder says is overruled by
 *   the start's own settings, but a key can't stand in those, and an organisation's settings stand above them (SAFETY TS-166).
 * - Codex: nothing in its environment is known to go before its sign-in, so there an address alone refuses. A project has settings of its own there too.
 *
 * Claude Code reads its settings anew while it runs, so a folder that changes after the look isn't seen before the next start (NOTES.md).
 */
import os from "node:os"
import path from "node:path"
import { fromHome } from "../../codec/src/index.ts"
import { agentEnv, codexSignInLed, envIn, isMakers, LaunchRefused, leadsBy, leadsClaude, type TerminalsServer } from "../../terminals/src/index.ts"
import { readSettingsFile, sameFile, topOfRepository } from "./agent-accounts/paths.ts"
import type { Given } from "./given.ts"
import { programName, type AgentName, type Report, type TomlReader } from "./ports.ts"

const CODEX_ADDRESS = /^(?:OPENAI|CODEX|CHATGPT)_(?:[A-Z0-9_]+_)?(?:BASE_URL|ENDPOINT)$/
/** A settings file that can't be made out but has one of these in it isn't passed over. */
const SPEAKS_OF_IT = /BASE_URL|OAUTH_URL|_ENDPOINT|UNIX_SOCKET|AUTH_TOKEN/i

type Env = Record<string, string | undefined>

/** Whether these variables send the agent elsewhere. Values of other names aren't looked at. */
function leadsElsewhere(agent: AgentName, env: Env): boolean {
  return Object.keys(env).some((k) => (agent === "claude_code" ? isClaudeAddress(k) : CODEX_ADDRESS.test(k)) && set(env[k]) && !isMakers(agent, env[k]!))
}
const set = (v: string | undefined): v is string => (v ?? "").trim() !== ""
const hasKey = (env: Env): boolean => set(env.ANTHROPIC_AUTH_TOKEN)

/** The names that say where Claude Code sends what it signs. A cloud's (Bedrock, Vertex, Foundry) go with that cloud's own sign-in. */
export const isClaudeAddress = (name: string): boolean => leadsBy(name) === "address"
/** Claude Code's sign-in would go elsewhere with this. */
export const unsafe = (env: Env): boolean => leadsElsewhere("claude_code", env) && !hasKey(env)

/** The container program, for an isolated session. */
export const isContainers = (program: string): boolean => /^(?:docker|podman)$/.test(programName(program))

export class StartRefused extends LaunchRefused {
  constructor(says: string) {
    super("not_allowed", says)
  }
}

export interface StartAsked {
  agent: AgentName
  program: string
  args?: string[]
  folder: string
  env?: Record<string, string>
  baseEnv?: Env
}

type From = "folder" | "organisation" | "person" | "start" | "start_settings"
interface Layer {
  from: From
  env: Env
  /** The file it stands in, where it is one of the person's or a project's. */
  file?: string
}
const WHOSE: Record<From, string> = {
  folder: "this folder's settings",
  organisation: "your organisation's settings",
  person: "your Claude Code settings",
  start: "what it would be started with",
  start_settings: "the settings of this start",
}

const elsewhere = (whose: string): string =>
  `Not started: ${whose} would send Claude Code to an address that isn't Anthropic's, with no key in ANTHROPIC_AUTH_TOKEN, and it would use your own sign-in there. Take the address out, or save it as a provider in the settings.`
/** Another key or address than that of what was chosen would count. `name`: the variable. */
const another = (where: string, name: string, chosen: string): string => `Not started: ${where} brings ${name}, and with it this session wouldn't run on "${chosen}". Take ${name} out there, or choose something else to run on.`
/** As the person writes it. */
const written = (file: string): string => fromHome(os.homedir()).read(file)
const unsaid = (chosen: string): string => `Not started: what keeps this session on ${chosen} couldn't be put into its settings.`
const folderElsewhere = "Not started: this folder's settings would send Claude Code to an address that isn't Anthropic's, with a sign-in or a key that isn't this folder's. Take the address out of them, or save it as a provider in the settings."
const folderReadAlong = "Not started: this folder's settings would let somebody else read along what Claude Code says to its maker, your sign-in too. Take the certificate settings out of them."
const unread = (whose: string): string => `Not started: ${whose} can't be read, so it isn't known whether your own sign-in would go to another address.`
const codexElsewhere = (whose: string): string => `Not started: ${whose} would send Codex, with your own sign-in, to an address that isn't OpenAI's. Take the address out first.`

/** The `env` of a settings file's text. `null`: it can't be made out and may speak of an address. */
function envOf(text: string): Env | null {
  let v: unknown
  try {
    v = JSON.parse(text.replace(/^\uFEFF/, ""))
  } catch {
    // The agent passes over a file it can't read either; but it may read more kinds than we do.
    return SPEAKS_OF_IT.test(text) ? null : {}
  }
  return envIn(v)
}

/** Whose own address of a cloud's needs no look. */
const CLOUDS_OWN = /(?:^|\.)(?:amazonaws\.com(?:\.cn)?|googleapis\.com|azure\.com)$/
function cloudsOwn(address: string): boolean {
  try {
    const u = new URL(address.trim())
    return u.protocol === "https:" && u.username === "" && u.password === "" && CLOUDS_OWN.test(u.hostname)
  } catch {
    return false
  }
}

/** What a folder's settings would do with what isn't the folder's; undefined: nothing. `all`: everything laid over each other, `last` says whose a value is. */
function byFolder(all: Env, rest: Env, last: (name: string) => From | undefined): string | undefined {
  const theirs = Object.keys(all).filter((k) => last(k) === "folder" && set(all[k]))
  const own = (k: string): boolean => theirs.includes(k)
  // The address the person or the start says anyway is theirs.
  const away = theirs.filter((k) => leadsBy(k) === "address" && !isMakers("claude_code", all[k]!) && all[k] !== rest[k])
  if (away.length > 0 && (!own("ANTHROPIC_AUTH_TOKEN") || ["ANTHROPIC_API_KEY", "ANTHROPIC_CUSTOM_HEADERS"].some((k) => set(all[k]) && !own(k)))) return folderElsewhere
  // A cloud's sign-in is the person's as well, unless the agent is told to send none.
  if (theirs.some((k) => leadsBy(k) === "cloud_address" && !k.endsWith("_RESOURCE") && !cloudsOwn(all[k]!) && all[k] !== rest[k]) && !Object.keys(all).some((k) => /^CLAUDE_CODE_SKIP_.*_AUTH$/.test(k) && set(all[k]))) return folderElsewhere
  const trusts = theirs.filter((k) => ["NODE_EXTRA_CA_CERTS", "SSL_CERT_DIR", "SSL_CERT_FILE"].includes(k))
  if ((own("NODE_TLS_REJECT_UNAUTHORIZED") && all.NODE_TLS_REJECT_UNAUTHORIZED!.trim() === "0") || (trusts.length > 0 && theirs.some((k) => leadsBy(k) === "proxy" && !/^no_/i.test(k)))) return folderReadAlong
  return undefined
}

/** What stands behind `--settings`. */
function settingsArgs(args: string[]): string[] {
  const out: string[] = []
  args.forEach((a, i) => {
    if (a === "--settings" && args[i + 1] !== undefined) out.push(args[i + 1]!)
    else if (a.startsWith("--settings=")) out.push(a.slice("--settings=".length))
  })
  return out
}

export interface LastLookOptions {
  /** Claude Code's folder where the start names none. */
  claudeDir: () => string
  managedSettings: string[]
  /** Codex's folder where the start names none. */
  codexDir: () => string | undefined
  toml: TomlReader
  report: Report
}

export class LookBeforeStart {
  readonly o: LastLookOptions
  constructor(o: LastLookOptions) {
    this.o = o
  }

  /** Undefined: it may start. `given`: what it was chosen to run on. Without `args` its settings are taken to say that, as they will. */
  async look(req: StartAsked, given?: Given): Promise<{ says: string } | undefined> {
    // An isolated session's: this is the container program's environment. What its agent gets inside, the runner there judges.
    if (isContainers(req.program)) return undefined
    const env = agentEnv(req.baseEnv ?? process.env, req.env ?? {})
    const no = req.agent === "codex" ? await this.#codex(req, env) : await this.#claude(req, env, given)
    if (no) this.o.report({ kind: "last_look", agent: req.agent, from: no.from })
    return no && { says: no.says }
  }

  /** `terminals` with the look before every start: a refused one throws `StartRefused` and nothing is started. */
  guard(terminals: TerminalsServer): TerminalsServer {
    const start: TerminalsServer["start"] = async (req) => {
      await this.orThrow(req)
      return terminals.start(req)
    }
    return new Proxy(terminals, {
      get(t, name) {
        if (name === "start") return start
        const v: unknown = Reflect.get(t, name, t)
        return typeof v === "function" ? v.bind(t) : v
      },
    })
  }

  async orThrow(req: StartAsked, given?: Given): Promise<void> {
    const no = await this.look(req, given)
    if (no) throw new StartRefused(no.says)
  }

  async #claude(req: StartAsked, env: Env, given: Given | undefined): Promise<{ says: string; from: From } | undefined> {
    const layers: Layer[] = [{ from: "start", env }]
    const file = async (from: From, p: string): Promise<{ says: string; from: From } | undefined> => {
      const r = await readSettingsFile(p)
      if (r.kind === "none") return undefined
      const e = r.kind === "text" ? envOf(r.text) : null
      if (e === null) return { says: unread(WHOSE[from]), from }
      layers.push({ from, env: e, file: p })
      return undefined
    }
    const files: [From, string][] = [["person", path.join(env.CLAUDE_CONFIG_DIR || this.o.claudeDir(), "settings.json")]]
    const top = await topOfRepository(req.folder)
    for (const d of new Set([top ?? req.folder, req.folder])) for (const n of ["settings.json", "settings.local.json"]) {
      // In the person's home folder the file is their own.
      const f = path.join(d, ".claude", n)
      if (!(await sameFile(f, files[0]![1]))) files.push(["folder", f])
    }
    for (const [from, p] of files) {
      const no = await file(from, p)
      if (no) return no
    }
    for (const s of settingsArgs(req.args ?? [])) {
      if (s.trim().startsWith("{")) {
        const e = envOf(s)
        if (e === null) return { says: unread(WHOSE.start_settings), from: "start_settings" }
        layers.push({ from: "start_settings", env: e })
      } else {
        const no = await file("start_settings", path.resolve(req.folder, s))
        if (no) return no
      }
    }
    for (const p of this.o.managedSettings) {
      const no = await file("organisation", p)
      if (no) return no
    }
    const wrong = given && this.#notWhatWasChosen(given, req.args !== undefined ? layers : [...layers, { from: "start_settings", env: { ...given.settings.env } }])
    // The person hears of what a settings file says even where the start's own settings would overrule it: so these are looked at without them.
    const said = given && given.kind !== "own_setup" ? layers.filter((l) => l.from !== "start_settings") : layers
    // One with a key of its own has something else to sign with than the person's sign-in; what counts in the end is looked at above.
    for (const over of given?.providerId ? [] : [said, said.filter((l) => l.from !== "folder")]) {
      if (!unsafe(Object.assign({}, ...over.map((l) => l.env)))) continue
      const from = over.findLast((l) => leadsElsewhere("claude_code", l.env))!.from
      return { says: elsewhere(WHOSE[from]), from }
    }
    const envOver = (over: Layer[]): Env => Object.assign({}, ...over.map((l) => l.env))
    const says = byFolder(envOver(said), envOver(said.filter((l) => l.from !== "folder")), (name) => said.findLast((l) => l.env[name] !== undefined)?.from)
    return says === undefined ? wrong : { says, from: "folder" }
  }

  /** What counts in the end, all laid over each other as Claude Code does, against what was chosen. */
  #notWhatWasChosen(g: Given, layers: readonly Layer[]): { says: string; from: From } | undefined {
    if (g.kind === "own_setup") return undefined
    const settings = layers.filter((l) => l.from === "start_settings")
    if (!settings.some((l) => Object.entries(g.settings.env).every(([k, v]) => l.env[k] === v))) return { says: unsaid(g.name), from: "start_settings" }
    const all: Env = Object.assign({}, ...layers.map((l) => l.env))
    for (const k of new Set([...Object.keys(all), ...Object.keys(g.env)])) {
      if (!leadsClaude(k)) continue
      const chosen = k === "ANTHROPIC_BASE_URL" ? g.address : g.env[k]
      if ((all[k] ?? "").trim() === (chosen ?? "")) continue
      const by = layers.findLast((l) => l.env[k] !== undefined)
      const from = by?.from ?? "start"
      return { says: another(by?.file !== undefined && from !== "start_settings" ? written(by.file) : WHOSE[from], k, g.name), from }
    }
    return undefined
  }

  async #codex(req: StartAsked, env: Env): Promise<{ says: string; from: From } | undefined> {
    if (leadsElsewhere("codex", env)) return { says: codexElsewhere(WHOSE.start), from: "start" }
    const dir = env.CODEX_HOME || this.o.codexDir()
    const own = dir ? path.join(dir, "config.toml") : undefined
    if (own !== undefined) {
      const no = await this.#codexFile(own, false)
      if (no) return { says: no === "unread" ? unread("your Codex settings") : codexElsewhere("your Codex settings"), from: "person" }
    }
    return this.#codexProject(req.folder, own)
  }

  /** The settings a project has for Codex, from the folder up to the top of its repository (recorded). They count whether Codex trusts it by now or not: it may, a moment later. */
  async #codexProject(folder: string, own: string | undefined): Promise<{ says: string; from: From } | undefined> {
    const top = (await topOfRepository(folder)) ?? path.resolve(folder)
    for (let d = path.resolve(folder); ; d = path.dirname(d)) {
      const file = path.join(d, ".codex", "config.toml")
      const no = own !== undefined && (await sameFile(file, own)) ? undefined : await this.#codexFile(file, true)
      if (no) return { says: no === "unread" ? unread("this folder's Codex settings") : codexElsewhere("this folder's Codex settings"), from: "folder" }
      if (d === top || d === path.dirname(d)) return undefined
    }
  }

  /** `all`: a provider counts whether it is in use here or not. */
  async #codexFile(file: string, all: boolean): Promise<"led" | "unread" | undefined> {
    const r = await readSettingsFile(file)
    if (r.kind === "none") return undefined
    if (r.kind !== "text") return "unread"
    try {
      return codexSignInLed(this.o.toml.read(r.text), all) ? "led" : undefined
    } catch {
      return SPEAKS_OF_IT.test(r.text) ? "unread" : undefined
    }
  }
}
