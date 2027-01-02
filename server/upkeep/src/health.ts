/**
 * What Claude Code says of itself on this server (`health.read`, PROTOCOL §6.8): version, sign-in, model, settings in force and MCP servers. Its own
 * question about the sign-in is asked and the files are read; no session and no MCP server is started, and nothing is spent (SAFETY AS-20, AS-26).
 *
 * The problems it finds in its setup it lists only on the page of `/status` in a session, and nobody has recorded that page yet. So this
 * server reports none and says that it can't (`canReport: false`): an app may then never say "no problems".
 */
import type { AgentOnServer, HealthReport, SetupFile, ToolServerItem } from "../../codec/src/index.ts"
import { ok, refuse } from "../../codec/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import { HEALTH_BY_HAND_MS, HEALTH_FRESH_MS, VERSION_ANSWERS_MS } from "./numbers.ts"
import type { AgentKind, Clock, Log } from "./ports.ts"
import type { RunResult } from "./programs.ts"
import { isObj } from "./setup/doc.ts"
import { guardPlain, shownName } from "./text/shown.ts"

/** What the files say Claude Code goes by, in no folder of a project's. */
export interface InForce {
  files: SetupFile[]
  model?: string
  toolServers: ToolServerItem[]
}

export interface HealthOptions {
  clock: Clock
  /** Its version, once it was found and judged. */
  version: () => string | undefined
  /** The account in use: one's report says nothing of another's. */
  account: () => string | undefined
  /** Claude Code's own command, for the account in use. */
  run: (args: string[], timeoutMs: number) => Promise<RunResult>
  inForce: () => Promise<InForce>
  /** After a reading, for `AgentOnServer.health`. */
  changed: () => void
  log?: Log
}

type Summary = NonNullable<AgentOnServer["health"]>

/** Something read of an account, and how many sign-ins to it were known when that reading began: after another one it is out of date. */
interface Read<T> {
  report: T
  signIns: number
}

export class Health {
  readonly #o: HealthOptions
  /** By account, in memory only. */
  readonly #last = new Map<string, Read<HealthReport>>()
  readonly #reading = new Map<string, Read<Promise<HealthReport | null>>>()
  readonly #signIns = new Map<string, number>()

  constructor(o: HealthOptions) {
    this.#o = o
  }

  readonly handlers: Handlers = {
    "health.read": async (req) => {
      if (req.agent !== "claude_code") return refuse("machine_cannot", "Codex gives no such report of itself.")
      if (this.#o.version() === undefined) return refuse("machine_cannot", "Claude Code couldn't be found here, so there is nothing to report.")
      const key = this.#key
      const last = this.#last.get(key)
      const goodFor = req.refresh ? HEALTH_BY_HAND_MS : HEALTH_FRESH_MS
      if (last && last.signIns === this.#signInsOf(key) && this.#o.clock.now() - last.report.readAt < goodFor) return ok(last.report)
      const report = (await this.#readOnce(key)) ?? last?.report
      return report ? ok(report) : refuse("machine_cannot", "Claude Code was asked how it does and gave no report.", "later")
    },
  }

  /** Somebody has signed in to this account (absent: the one in use). It is read anew now if it is in use, else when it is next looked at. */
  async signedIn(agent: AgentKind, accountId?: string): Promise<void> {
    if (agent !== "claude_code") return
    const key = accountId ?? this.#key
    this.#signIns.set(key, this.#signInsOf(key) + 1)
    if (key === this.#key && this.#o.version() !== undefined) await this.#readOnce(key)
  }

  /** For `AgentOnServer.health`. Undefined: never read. */
  summary(agent: AgentKind): Summary | undefined {
    const r = agent === "claude_code" ? this.#last.get(this.#key)?.report : undefined
    return r && { readAt: r.readAt, canReport: r.canReport, problems: r.problems.length + r.moreProblems }
  }

  get #key(): string {
    return this.#o.account() ?? ""
  }

  #signInsOf(key: string): number {
    return this.#signIns.get(key) ?? 0
  }

  /** One reading for whoever asks meanwhile. One that began before the last sign-in may tell of the time before it: then another follows. */
  async #readOnce(key: string): Promise<HealthReport | null> {
    const signIns = this.#signInsOf(key)
    const now = this.#reading.get(key)
    if (now?.signIns === signIns) return now.report
    if (now) {
      await now.report
      return this.#readOnce(key)
    }
    const report = this.#read(key)
      .catch(() => null)
      .then((r) => {
        this.#reading.delete(key)
        if (r) this.#last.set(key, { report: r, signIns })
        this.#o.log?.("health_read", { read: r !== null })
        if (r) this.#o.changed()
        return r
      })
    this.#reading.set(key, { report, signIns })
    return report
  }

  async #read(key: string): Promise<HealthReport | null> {
    const [auth, inForce] = await Promise.all([this.#o.run(["auth", "status", "--json"], VERSION_ANSWERS_MS), this.#o.inForce()])
    const version = this.#o.version()
    const signIn = signInWords(auth.output)
    // The account was changed meanwhile: the two halves may be of two accounts.
    if (signIn === null || version === undefined || this.#key !== key) return null
    return {
      readAt: this.#o.clock.now(),
      version,
      canReport: false,
      problems: [],
      moreProblems: 0,
      signIn,
      ...(inForce.model !== undefined ? { model: guardPlain(inForce.model) } : {}),
      settingsInForce: inForce.files.filter((f) => f.state !== "missing" && f.state !== "broken").map((f) => ({ level: String(f.level), path: f.path })),
      toolServers: inForce.toolServers.flatMap((s) => (s.state === "not_approved" ? [] : [{ name: shownName(s.name), state: s.state }])).slice(0, TOOL_SERVERS_MOST),
    }
  }
}

/** As many as a report on the wire holds. */
const TOOL_SERVERS_MOST = 100
/**
 * What its answer names a way of signing in or a plan by: one word, so never an address or an organisation's name (SAFETY AS-7).
 * At most 32 characters, which is shorter than a UUID (36) or any key of Anthropic's: neither can pass for a word.
 */
const WORD = /^[a-z0-9][a-z0-9_.-]{0,31}$/i

/** How it is signed in, from the way and the plan alone; nothing else of the answer is looked at. Null: it didn't answer. */
function signInWords(output: string): string | null {
  let v: unknown
  try {
    v = JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1))
  } catch {
    return null
  }
  if (!isObj(v) || typeof v.loggedIn !== "boolean") return null
  if (!v.loggedIn) return "Not signed in"
  const word = (x: unknown): string | undefined => (typeof x === "string" && WORD.test(x) ? x : undefined)
  const [way, plan] = [word(v.authMethod), word(v.subscriptionType)]
  if (way === "claude.ai") return plan === undefined ? "Claude account" : `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)} account`
  return way === undefined ? "Signed in" : `Signed in by ${way}`
}
