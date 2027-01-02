/**
 * A made-up home with both agents' settings files, and the writers over it. Claude Code's own program is a stand-in that keeps the words it was given;
 * nothing is started for it. Codex's app-server is a table of answers.
 */
import fs from "node:fs"
import path from "node:path"
import type { SetupChange } from "../../codec/src/index.ts"
import { writeAnswer } from "../../codec/src/index.ts"
import { RpcError } from "../src/codex/rpc.ts"
import type { AgentName, ClaudeProgram } from "../src/ports.ts"
import { ToolServersHere } from "../src/setup/approvals.ts"
import type { SettingsPlaces } from "../src/setup/levels.ts"
import { SetupWriters, type ChangeOutcome, type SetupWritersOptions, type UndoOutcome } from "../src/setup/writers.ts"
import { PROGRAM, removeDir, tempDir } from "./kit.ts"
import { Kept, StandInJudge, StandInReader } from "./setup-stand-ins.ts"
import { TEXTS } from "./texts.ts"

type Obj = Record<string, unknown>
export type LevelName = "local" | "project" | "user" | "codex_config"
/** The time by the tests' own clock. */
export const AT = 1_797_238_800_000

/** Claude Code's program as this part sees it: words in, an end out. */
export class StandInClaude implements ClaudeProgram {
  readonly runs: { words: string[]; folder: string }[] = []
  installed = true
  /** What a command does and how it ends; ended well unless said otherwise. */
  does: (words: readonly string[]) => number | null = () => 0
  async program() {
    return this.installed ? { command: "/stand-in/agent", argsBefore: ["first"], env: { CLAUDE_CONFIG_DIR: "/x" } } : undefined
  }
  async run(words: readonly string[], o: { folder: string }) {
    this.runs.push({ words: [...words], folder: o.folder })
    return { code: this.does(words) }
  }
}

/** Codex's app-server as the writers see it. */
export class StandInCodex {
  readonly calls: { method: string; params: Obj }[] = []
  readonly runs: string[][] = []
  readonly lacks = new Set<string>()
  signsOut = true
  answers: Record<string, (p: Obj) => unknown> = {
    "skills/config/write": (p) => ({ effectiveEnabled: p.enabled }),
    "plugin/list": () => ({ marketplaces: [{ name: "team", path: "/m/team/marketplace.json" }, { name: "far", path: null }, { name: "twice" }, { name: "twice" }] }),
    "marketplace/upgrade": () => ({ errors: [] }),
  }
  async request(method: string, params: Obj): Promise<unknown> {
    this.calls.push({ method, params })
    if (this.lacks.has(method)) throw new RpcError("not_there")
    return this.answers[method]?.(params) ?? {}
  }
}

export class Place {
  readonly dir = fs.realpathSync(tempDir("setup"))
  readonly home = path.join(this.dir, "home")
  readonly folder = path.join(this.dir, "code/choirbook")
  readonly files = {
    user: path.join(this.home, ".claude/settings.json"), state: path.join(this.home, ".claude.json"), codex: path.join(this.home, ".codex/config.toml"),
    project: path.join(this.folder, ".claude/settings.json"), local: path.join(this.folder, ".claude/settings.local.json"), brought: path.join(this.folder, ".mcp.json"),
  }
  readonly judge = new StandInJudge()
  readonly history = new Kept()
  readonly claude = new StandInClaude()
  readonly codex = new StandInCodex()
  readonly places: SettingsPlaces = { claude: () => ({ folder: path.join(this.home, ".claude"), state: this.files.state }), codex: () => ({ folder: path.join(this.home, ".codex") }) }
  readonly writers: SetupWriters
  readonly servers: ToolServersHere

  constructor(o: Partial<SetupWritersOptions> & { signIn?: SetupWritersOptions["signIn"] } = {}) {
    for (const d of [this.places.claude().folder, this.places.codex().folder, path.dirname(this.files.project)]) fs.mkdirSync(d, { recursive: true })
    this.writers = new SetupWriters({
      places: this.places, texts: TEXTS, reading: new StandInReader(), judge: this.judge.judge, history: this.history, claude: this.claude, now: () => AT,
      codex: {
        request: (m, p) => this.codex.request(m, p), program: async () => PROGRAM, signIn: true,
        runner: { run: async (_p, args) => (this.codex.runs.push(args), { end: this.codex.signsOut ? "done" as const : "failed" as const, said: "secret words" }) },
      },
      ...o,
    })
    this.servers = new ToolServersHere({ places: this.places, texts: TEXTS, writers: this.writers })
  }

  write(which: keyof Place["files"], text: string | object): void {
    fs.writeFileSync(this.files[which], typeof text === "string" ? text : `${JSON.stringify(text, null, 2)}\n`)
  }
  text(which: keyof Place["files"]): string {
    return fs.readFileSync(this.files[which], "utf8")
  }
  read(which: "brought" | "local" | "project" | "state" | "user"): Obj {
    return TEXTS.json.read(this.text(which))
  }
  /** Every file there is, for "nothing was written". */
  all(): Record<string, string> {
    const names = (fs.readdirSync(this.dir, { recursive: true }) as string[]).filter((f) => fs.lstatSync(path.join(this.dir, f)).isFile())
    return Object.fromEntries(names.sort().map((f) => [f, fs.readFileSync(path.join(this.dir, f), "utf8")]))
  }

  revision(level: LevelName): string {
    return this.writers.revision(whoseLevel(level), level, folderOf(level, this.folder)) ?? "none"
  }
  change(level: LevelName, change: SetupChange, o: { yes?: boolean; basedOn?: string; folder?: string } = {}): Promise<ChangeOutcome> {
    const folder = o.folder ?? folderOf(level, this.folder)
    return this.writers
      .change({ agent: whoseLevel(level), level, basedOn: o.basedOn ?? this.revision(level), change, ...(folder ? { folder } : {}) }, { deviceId: "dv-pear", yes: o.yes ?? true })
      .then(sendable)
  }
  undo(level: LevelName, o: { yes?: boolean; basedOn?: string } = {}): Promise<UndoOutcome> {
    return this.writers.undo({ agent: whoseLevel(level), basedOn: o.basedOn ?? this.revision(level) }, { deviceId: "dv-pear", yes: o.yes ?? true })
  }
  remove(): void {
    removeDir(this.dir)
  }
}

const whoseLevel = (level: LevelName): AgentName => (level === "codex_config" ? "codex" : "claude_code")
const folderOf = (level: LevelName, folder: string): string | undefined => (level === "project" || level === "local" ? folder : undefined)

/** Every outcome is one the contract can carry to a phone. */
function sendable(r: ChangeOutcome): ChangeOutcome {
  const as = { requestId: "r-1", to: "setup.change", seq: 1, repeat: false } as const
  if (r.outcome === "done") writeAnswer({ ...as, ok: { revision: r.revision, counts: r.counts, undoPossible: r.undoPossible } })
  else if (r.outcome === "refused") writeAnswer({ ...as, refused: r.refusal })
  else writeAnswer({ ...as, refused: { cause: "needs_confirmation", retry: "no", says: r.says, confirmation: { id: "cf-1", kind: "setup_risky", expiresAt: AT, ...r.confirmation } } })
  return r
}

export const causeOf = (r: ChangeOutcome | UndoOutcome): string => (r.outcome === "refused" ? r.refusal.cause : r.outcome)
export const saysOf = (r: ChangeOutcome | UndoOutcome): string => (r.outcome === "refused" ? r.refusal.says : r.outcome === "needs_yes" ? r.says : "")
