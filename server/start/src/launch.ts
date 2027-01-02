/**
 * The one way an agent is started here: Claude Code in a held terminal, Codex through its server. Every start of Claude Code outside a container gets
 * one `--settings` file, with what tells this server and asks through it (while "always" is on the gate too, DESIGN §10.30) and with the person's
 * "never" rules, and while "always" is on the go-between `nebrio-runner` by `--agents`. Inside a container there is none of the hooks.
 */
import { createHash } from "node:crypto"
import path from "node:path"
import { LaunchRefused, agentEnv, withoutSignIn } from "../../terminals/src/index.ts"
import type { CodexRefused } from "../../codex/src/index.ts"
import type { Whose } from "./accounts.ts"
import { claudeArgs, type ClaudeLine } from "./claude.ts"
import { isRefusal, refuse, type Core, type Refusal } from "./core.ts"
import type { AccountStart, Agent, Codex, Given, GivenAsked } from "./ports.ts"
import { writeWhole } from "./records.ts"
import { SAYS } from "./says.ts"

/** The go-between's one tool (DESIGN §10.30): it runs `nebrio isolated run` and nothing else. */
const RUNNER_TOOLS = ["Bash"]
export const RUNNER_NAME = "nebrio-runner"

export type Launched = { terminalId: string; account: AccountStart }
type CodexBegin = Omit<Parameters<Codex["start"]>[0], "accountId">
export interface CodexGot {
  sessionId: string
  /** Absent: isolated. */
  accountId?: string
}

export class Launcher {
  readonly #c: Core
  readonly #whose: Whose

  constructor(c: Core, whose: Whose) {
    this.#c = c
    this.#whose = whose
  }

  /** The person's "never" rules as they stand now. Only words of `deny` are taken: nothing that allows gets through here. */
  async neverRules(): Promise<string[] | Refusal> {
    const rules = await this.#c.o.accounts.neverRules().catch(() => null)
    if (rules) return rules.filter((x) => typeof x === "string")
    this.#c.report({ kind: "not_known", request: "start", why: "never_rules" })
    return refuse("busy", SAYS.neverUnread, "later")
  }

  /**
   * The one file for `--settings` (0600, named by what is in it, since it holds this server's word to its hooks); undefined: there is nothing to say. What keeps
   * the session on what was chosen stands in it, but never that one's key (AS-1).
   */
  settingsFile(never: readonly string[], given: Given): string | undefined {
    const ours = this.#c.o.desk.claudeSettings() as { env?: Record<string, string> } | null | undefined
    const { env, helpers } = given.settings
    const closed = Object.keys(env).length > 0
    if (!ours && never.length === 0 && !closed) return undefined
    const text = JSON.stringify({ ...(ours ?? {}), ...(closed ? { ...helpers, env: { ...ours?.env, ...env } } : {}), ...(never.length ? { permissions: { deny: never } } : {}) })
    const file = path.join(this.#c.o.privateDir, "settings", `${createHash("sha256").update(text).digest("hex").slice(0, 16)}.json`)
    writeWhole(file, text)
    return file
  }
  agents(): string | undefined {
    const { always } = this.#c.o
    return always.on() ? JSON.stringify({ [RUNNER_NAME]: { ...always.runner(), tools: RUNNER_TOOLS } }) : undefined
  }

  /** What it goes with, asked of the one place right before it starts. */
  async given(asked: GivenAsked): Promise<Given | Refusal> {
    const g = await this.#c.o.accounts.given(asked)
    if (!("no" in g)) return g
    if (g.no === "not_made") return refuse("busy", g.says, "later")
    // Nobody named one: it is the one in use that can't be read, and that may pass.
    if (g.no === "account_gone" && asked.runsOn === undefined && asked.accountId === undefined) return refuse("busy", SAYS.accountUnread, "later")
    return refuse("gone", g.says, "no", { field: g.no === "entry_gone" || asked.runsOn !== undefined ? "runsOn" : "accountId" })
  }

  /**
   * Starts Claude Code in a held terminal, with what the accounts gave for it. `may` is asked once more right before: what was
   * to start may be unwanted by then, or its account at a limit; what it answers is said.
   */
  async claude(o: { folder: string; line: ClaudeLine; startedFor?: string; given: Given; may?: () => Refusal | null }): Promise<Launched | Refusal> {
    const { accounts, claude, terminals } = this.#c.o
    const never = await this.neverRules()
    if (isRefusal(never)) return never
    const { given } = o
    const { account } = given
    const ready = await accounts.ready("claude_code", account.accountId, given)
    if (!ready.ready) return refuse("busy", ready.says, "later")
    const no = o.may?.()
    if (no) return no
    try {
      const settingsFile = this.settingsFile(never, given)
      const agents = this.agents()
      const held = await terminals.start({
        agent: "claude_code", folder: o.folder, program: claude.program,
        args: [...(claude.argsBefore ?? []), ...claudeArgs({ ...o.line, ...(settingsFile ? { settingsFile } : {}), ...(agents ? { agents } : {}) })],
        baseEnv: this.#whose.inherited("claude_code"), env: { ...(claude.env ?? {}) }, given,
        ...(o.startedFor ? { startedFor: o.startedFor } : {}),
      })
      this.#c.terminalAccounts.set(held.terminalId, account)
      if (!o.startedFor) this.#c.unnamed.add(held.terminalId)
      return { terminalId: held.terminalId, account }
    } catch (e) {
      return this.notLaunched(e)
    }
  }

  /** Whether the look before every start would refuse it. For a change that ends a session to start it anew: a no afterwards would leave the person without it. */
  async wouldRefuse(o: { folder: string; given: Given }): Promise<Refusal | null> {
    const { accounts, claude } = this.#c.o
    const no = await accounts.lastLook({
      agent: "claude_code", program: claude.program, folder: o.folder, baseEnv: accounts.clean(o.given, this.#whose.inherited("claude_code")), env: accounts.over(o.given, claude.env ?? {}),
    }, o.given)
    return no ? refuse("forbidden", no.says, "no") : null
  }

  notLaunched(e: unknown): Refusal {
    const why = e instanceof LaunchRefused ? e.why : "failed"
    this.#c.report({ kind: "start_failed", agent: "claude_code", why })
    switch (why) {
      case "folder_gone": return refuse("folder_gone", SAYS.folderAway(this.#c.o.computerName()))
      case "folder_refused": return refuse("file_refused", SAYS.folderNotOpened, "no", { file: { why: "in_words" } })
      case "program_missing": return refuse("busy", SAYS.notInstalled("claude_code"))
      // Asked again it would be the same: something has to change first.
      case "not_allowed": return refuse("forbidden", (e as LaunchRefused).says ?? SAYS.noTerminal, "no")
      default: return refuse("busy", SAYS.noTerminal, "later")
    }
  }

  /** The environment of a job that starts again: Claude Code itself starts it, so this goes past no terminal. Cleaned like a terminal's (LISTS §14). */
  jobEnv(given: Given): Record<string, string> {
    const { accounts, claude } = this.#c.o
    return withoutSignIn(agentEnv(accounts.clean(given, this.#whose.inherited("claude_code")), accounts.over(given, claude.env ?? {})))
  }
  /** Of Claude Code's own commands about a job, which it knows only in its account's folder, also one that was removed since. They start nothing. */
  commandEnv(accountId: string | undefined): Record<string, string> {
    return withoutSignIn(agentEnv(this.#whose.inherited("claude_code"), { ...(this.#c.o.claude.env ?? {}), ...this.#whose.envOf("claude_code", accountId) }))
  }

  /** Whether an agent can start with that account now. */
  async ready(agent: Agent, accountId?: string): Promise<{ ready: true } | { ready: false; says: string }> {
    if (agent === "codex") return (await this.#c.codex()?.ready()) ?? { ready: false, says: SAYS.codexNotUsedHere }
    return this.#c.o.accounts.ready(agent, accountId ?? this.#c.o.accounts.inUseId(agent))
  }

  /** Runs one of Codex's ways to begin, with the account named or the one in use at this moment, and words its refusal. */
  async codex(run: (codex: Codex, accountId: string) => Promise<{ sessionId: string }>, account?: AccountStart): Promise<CodexGot | Refusal> {
    const codex = this.#c.codex()
    if (!codex) return refuse("feature_off", SAYS.codexNotUsedHere)
    const ready = await codex.ready()
    if (!ready.ready) return refuse("busy", ready.says, "later")
    const by = account ?? this.#c.o.accounts.startWith("codex")
    if (!by) return refuse("busy", SAYS.accountUnread, "later")
    try {
      const got = await run(codex, by.accountId)
      return { sessionId: got.sessionId.toLowerCase(), accountId: codex.accountOf(got.sessionId) ?? by.accountId }
    } catch (e) {
      return this.codexRefusal(e)
    }
  }
  startCodex(b: CodexBegin, account?: AccountStart): Promise<CodexGot | Refusal> {
    return this.codex((codex, accountId) => codex.start({ ...b, accountId }), account)
  }

  /** Why Codex didn't start, in its own piece's words where it gave some. */
  codexRefusal(e: unknown): Refusal {
    const x = e as Partial<Pick<CodexRefused, "says" | "why">> | null
    this.#c.report({ kind: "start_failed", agent: "codex", why: typeof x?.why === "string" ? x.why : "failed" })
    if (typeof x?.why !== "string" || typeof x.says !== "string") return refuse("busy", SAYS.codexDidnt, "later")
    switch (x.why) {
      case "account_gone": return refuse("gone", x.says, "no", { field: "accountId" })
      case "folder_gone": return refuse("folder_gone", x.says)
      case "forbidden": return refuse("forbidden", x.says)
      case "cannot": return refuse("machine_cannot", x.says)
      case "not_shut": return refuse("not_shut", x.says, "no", { field: "sealed.less" })
      case "refused": case "not_known": return refuse("busy", x.says)
      default: return refuse("busy", x.says, "later")
    }
  }
}
