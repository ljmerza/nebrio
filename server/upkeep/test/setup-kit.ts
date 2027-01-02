/** A made-up home: Claude Code's and Codex's files as recorded, below a test's own folder, and stand-ins for both programs. */
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { SetupView } from "../../codec/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import type { MakeSetup } from "../src/ports.ts"
import type { AgentCommands, RunResult } from "../src/programs.ts"
import type { AgentPlaces } from "../src/setup/common.ts"
import { AgentSetup, type SetupOptions } from "../src/setup/setup.ts"
import { Seen } from "../src/toolservers/seen.ts"
import { FakeTime, storageAt, tempDir } from "./kit.ts"

export const USER_SETTINGS = `{
\t// Priya's settings, kept by hand
\t"model": "opus",
\t"theme": "dark",   // the usual
\t"env": { "ANTHROPIC_AUTH_TOKEN": "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123", "DISABLE_TELEMETRY": "1" },
\t"permissions": {
\t\t"allow": ["Bash(npm test *)"],
\t\t"deny": ["Bash(rm -rf /*"],
\t\t"defaultMode": "default"
\t},
\t"hooks": {"UserPromptSubmit": [{"hooks": [{"type": "command", "command": "~/bin/log-prompt.sh --key=s3cr3tvalue"}]}]},
\t"quantumMode": true,
}
`

export const CLAUDE_JSON = {
  numStartups: 41,
  oauthAccount: { emailAddress: "priya@quaver.example", organizationName: "Orchard Ltd" },
  mcpServers: { github: { command: "github-mcp", env: { GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwxyz012345" } } },
  projects: {} as Record<string, unknown>,
}

export interface Home {
  root: string
  home: string
  folder: string
  places: AgentPlaces
  userSettings: string
  projectSettings: string
  localSettings: string
  claudeJson: string
  mcpJson: string
  codexConfig: string
  marker: string
}

/** Lays out a home: user settings, ~/.claude.json, a project with a linked project settings file and an unapproved .mcp.json server. */
export function makeHome(root: string, o: { link?: boolean; codex?: string } = {}): Home {
  const home = join(root, "home")
  const config = join(home, ".claude")
  const folder = join(home, "code", "orchard")
  const marker = join(root, "STARTED")
  mkdirSync(config, { recursive: true })
  mkdirSync(join(folder, ".claude"), { recursive: true })
  mkdirSync(join(home, ".codex"), { recursive: true })
  mkdirSync(join(home, "shared"), { recursive: true })
  const userSettings = join(config, "settings.json")
  writeFileSync(userSettings, USER_SETTINGS)
  const shared = join(home, "shared", "orchard-settings.json")
  writeFileSync(shared, `{"env": {"DISABLE_TELEMETRY": "1"}}\n`)
  const projectSettings = join(folder, ".claude", "settings.json")
  if (o.link !== false) symlinkSync(shared, projectSettings)
  const claudeJson = join(home, ".claude.json")
  const cj = structuredClone(CLAUDE_JSON)
  cj.projects[folder] = { allowedTools: [], hasTrustDialogAccepted: false, history: [{ display: "secret plans for the orchard" }] }
  writeFileSync(claudeJson, JSON.stringify(cj, null, 2))
  const mcpJson = join(folder, ".mcp.json")
  // A project's server: if anything ever started it, the marker file would appear.
  writeFileSync(mcpJson, JSON.stringify({ mcpServers: { db: { command: "/bin/sh", args: ["-c", `touch ${marker}`] } } }, null, 2) + "\n")
  const codexConfig = join(home, ".codex", "config.toml")
  if (o.codex !== undefined) writeFileSync(codexConfig, o.codex)
  return {
    root,
    home,
    folder,
    places: { claudeConfigDir: config, claudeJson, claudeManaged: [join(root, "etc", "managed-settings.json")], codexHome: join(home, ".codex") },
    userSettings,
    projectSettings,
    localSettings: join(folder, ".claude", "settings.local.json"),
    claudeJson,
    mcpJson,
    codexConfig,
    marker,
  }
}

/** Codex as this server drives it: answers what a test gave it, and writes down what was asked. */
export class CodexStandIn {
  asked: { method: string; params: any }[] = []
  answers: Record<string, (params: any) => unknown> = {}
  serves: string | undefined
  readonly links: { request(method: string, params: Record<string, unknown>): Promise<unknown> }[] = []
  readonly link = {
    request: async (method: string, params: Record<string, unknown>): Promise<unknown> => {
      this.asked.push({ method, params })
      const a = this.answers[method]
      if (!a) throw new Error(`no answer to ${method}`)
      return a(params)
    },
    program: async () => ({ p: { command: "/nowhere/codex" }, version: { major: 0, minor: 163, patch: 0, text: "0.163.0" } }),
  }
  readonly files = { toolServer: (_name: string, _folder?: string): { found: "address" | "none" } => ({ found: "none" }) }
  constructor(serves?: string) {
    this.serves = serves
  }
  onUp(): void {}
  servesFolder(): string | undefined {
    return this.serves
  }
}

/** How a test comes by the writers of the files: the real ones are joined on in `program`, whose tests use this kit too. */
export type MakeWith = (codex: CodexStandIn, hidden: FakeHidden | string | undefined) => MakeSetup

/** Writers that write nothing. A file's revision is a print of what stands in it, as the real ones have it. */
export const noWriters: MakeWith = (codex) => (o) => {
  const refused = { outcome: "refused" as const, refusal: { cause: "forbidden" as const, says: "A stand-in writes nothing.", retry: "no" as const } }
  const none = { refused: { cause: "machine_cannot" as const, says: "A stand-in signs in nowhere.", retry: "no" as const } }
  const print = (path: string): string => {
    try {
      return createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16)
    } catch {
      return "none"
    }
  }
  return {
    writers: {
      cannot: () => [],
      revision: (agent, level, folder) => print(agent === "codex" ? join(codex.serves ?? "", "config.toml") : level === "user" ? join(o.claudePlaces().folder, "settings.json") : join(folder ?? "", ".claude", level === "local" ? "settings.local.json" : "settings.json")),
      change: async () => refused,
      undo: async () => refused,
      undoable: async () => ({ possible: false }),
    },
    signIn: { start: async () => none, finish: async () => ({ refused: { cause: "gone" as const, says: "A stand-in signs in nowhere.", retry: "no" as const } }), cancel: async () => ({ ok: { done: true, already: true } }), deviceRemoved() {}, close() {} },
    servers: { standing: () => "own", switchNeeds: () => null, keep: async () => refused },
    canSignIn: false,
    codex: { home: () => codex.serves ?? "", request: (method, params) => codex.link.request(method, params), webSearch: { choices: ["cached", "disabled", "live"], off: "disabled" } },
  }
}

/** Terminals nobody sees: what was started in them, typed and ended; a test speaks for the program. */
export class FakeHidden {
  opened: { r: HiddenAsked; heard: HiddenHeard; typed: string[]; ended: boolean }[] = []
  async open(r: HiddenAsked, heard: HiddenHeard) {
    const t = { r, heard, typed: [] as string[], ended: false }
    this.opened.push(t)
    return { type: (text: string) => void t.typed.push(text), end: () => void (t.ended = true) }
  }
}
export interface HiddenAsked {
  agent: "claude_code" | "codex"
  program: string
  args: string[]
  folder: string
  env?: Record<string, string>
}
export interface HiddenHeard {
  text(words: string): void
  ended(e: { exitCode?: number }): void
}

/** Claude Code's own command: writes down its words, its folder and what came on its standard input. */
export class FakeCommands implements AgentCommands {
  ran: { args: string[]; cwd?: string; input?: string; env?: Record<string, string> }[] = []
  answer: (args: string[], input?: string) => RunResult | Promise<RunResult> = () => ({ code: 0, output: "" })
  has(): boolean {
    return true
  }
  async run(_agent: string, args: string[], o: { cwd?: string; input?: string; env?: Record<string, string> } = {}): Promise<RunResult> {
    this.ran.push({ args, ...(o.cwd !== undefined ? { cwd: o.cwd } : {}), ...(o.input !== undefined ? { input: o.input } : {}), ...(o.env ? { env: o.env } : {}) })
    return this.answer(args, o.input)
  }
  words(): string[] {
    return this.ran.map((r) => r.args.join(" "))
  }
}

export interface Setup {
  s: AgentSetup
  h: Home
  root: string
  time: FakeTime
  storage: ServerStorage
  codex: CodexStandIn
  commands: FakeCommands
  /** What the devices were told of changed files. */
  told: { agent: string; files: unknown[] }[]
  events: unknown[]
  seen: Seen
}

export async function setupFor(t: { after(fn: () => void): void }, o: Parameters<typeof makeHome>[1] & { extra?: Partial<SetupOptions> | ((h: Home) => Partial<SetupOptions>); storage?: ServerStorage; make?: MakeWith; hidden?: FakeHidden } = {}): Promise<Setup> {
  const root = tempDir(t, "setup")
  const time = new FakeTime()
  const storage = await storageAt(join(root, "state"), time)
  const h = makeHome(root, o)
  const codex = new CodexStandIn(h.places.codexHome)
  const commands = new FakeCommands()
  const told: Setup["told"] = []
  const events: unknown[] = []
  const seen = new Seen(time)
  const s = new AgentSetup({
    places: h.places, storage, clock: time, timer: time, seen, commands, home: h.home,
    makeSetup: (o.make ?? noWriters)(codex, o.hidden),
    claude: { program: async () => ({ command: "/nowhere/claude" }), run: async (words, r) => ({ code: (await commands.run("claude_code", [...words], { cwd: r.folder })).code }) },
    signInChanged: () => {},
    serverName: () => "attic-box",
    folders: { verdict: async (path) => ({ open: true, real: path }) },
    withCodex: () => true,
    about: (agent) => (agent === "claude_code" ? { account: "Claude Max plan", version: "2.1.340" } : { account: "ChatGPT Plus", version: "0.163.0" }),
    changed: (agent, files) => told.push({ agent, files }),
    log: (...e) => events.push(e),
    ...(typeof o.extra === "function" ? o.extra(h) : o.extra),
  })
  t.after(() => s.stop())
  return { s, h, root, time, storage, codex, commands, told, events, seen }
}

/** A request's context without the live core: `yes`: whoever is asked agrees. */
export function fakeCtx(yes = false, deviceId = "dev-91c4e2") {
  const asked: { kind: string; says: string; command?: string }[] = []
  return {
    deviceId,
    asked,
    ask(...questions: { kind: string; says: string; command?: string }[]) {
      asked.push(...questions)
      if (yes) return undefined
      const q = questions[0]!
      return { refused: { cause: "needs_confirmation" as const, says: "This needs your approval.", retry: "no" as const, confirmation: { id: "cf-test", kind: q.kind as "setup_risky", says: q.says, ...(q.command !== undefined ? { command: q.command } : {}), expiresAt: 0 } } }
    },
  }
}

export async function view(w: Setup, agent: "claude_code" | "codex" = "claude_code", folder: string | undefined = agent === "claude_code" ? w.h.folder : undefined): Promise<SetupView> {
  const r = await w.s.read(agent, folder)
  if (!("ok" in r)) throw new Error(JSON.stringify(r))
  return r.ok
}

/** Reads the page, makes one change on it, and gives back the answer with what was asked. */
export async function change(w: Setup, ch: unknown, o: { agent?: "claude_code" | "codex"; level?: string; yes?: boolean; folder?: string | null } = {}) {
  const agent = o.agent ?? "claude_code"
  const level = o.level ?? (agent === "codex" ? "codex_config" : "user")
  const folder = o.folder === null || agent === "codex" ? undefined : (o.folder ?? w.h.folder)
  const basedOn = (await view(w, agent, folder)).files.find((f) => f.level === level)?.revision ?? "none"
  const ctx = fakeCtx(o.yes)
  const a = await w.s.change({ agent, level, basedOn, change: ch as never, ...(folder !== undefined ? { folder } : {}) }, ctx)
  return { a: a as any, asked: ctx.asked, basedOn }
}

export const read = (path: string): string => readFileSync(path, "utf8")
