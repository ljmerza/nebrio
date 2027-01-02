/**
 * Claude Code's own word on its sign-in and its version, from its command line: `claude --version` gives `2.1.345 (Claude Code)`;
 * `claude auth status --json` gives `loggedIn`, `authMethod`, `apiProvider`, `subscriptionType`, and from 2.1.318 on the end of the stored
 * sign-in (an ISO date or null).
 *
 * The address and the organisation it prints beside them are dropped as the JSON is read and never kept (AS-7). It only looks at the stored
 * sign-in: it can say signed in while the service refuses, so it never clears a refusal seen in a reply (AS-33).
 */
import { ANSWER_WAIT, SIGN_OUT_WAIT } from "../limits.ts"
import type { Program, Runner, Ran, Report } from "../ports.ts"
import { fieldsOf, textIn } from "../util.ts"

export interface StoredSignIn {
  loggedIn: boolean
  /** `plan` for a Claude plan (`claude.ai`), `api_billing` for a Console key or another API. */
  via?: "api_billing" | "plan"
  /** Bedrock, Vertex, Foundry: no sign-in of Claude Code's own. */
  thirdParty: boolean
  /** The plan's name, as people say it ("Max", "Pro"). */
  plan?: string
  /** The stored sign-in's reported end. */
  endsAt?: number
}

/** A moment in milliseconds since 1970 is larger than this from 2001 on; one in seconds isn't for 30,000 years. */
const IN_MILLISECONDS = 1e12

/** A plan's name as people say it (`max` is Max); undefined when it isn't a plain short word. */
export function planName(word: unknown): string | undefined {
  const plan = textIn(word)?.trim().toLowerCase() ?? ""
  return /^[a-z0-9_ -]{1,30}$/.test(plan) ? plan.replace(/^./, (first) => first.toUpperCase()) : undefined
}

/** The JSON `auth status --json` printed, whatever stands around it; undefined when there is none. For its readers alone: it names a person. */
export function printedStatus(stdout: string): Record<string, unknown> | undefined {
  try {
    return fieldsOf(JSON.parse(stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1)))
  } catch {
    return undefined
  }
}

/** What `auth status --json` says of the sign-in. Undefined when it says nothing of one. Nothing personal is kept. */
export function storedSignIn(printed: Record<string, unknown> | undefined): StoredSignIn | undefined {
  const loggedIn = printed?.loggedIn
  if (typeof loggedIn !== "boolean") return undefined
  const method = textIn(printed!.authMethod)?.toLowerCase() ?? "none"
  const out: StoredSignIn = { loggedIn, thirdParty: /bedrock|foundry|vertex/i.test(textIn(printed!.apiProvider) ?? "") }
  if (method === "claude.ai" || method === "claudeai" || method === "oauth") out.via = "plan"
  else if ((method !== "none" && loggedIn) || out.thirdParty) out.via = "api_billing"
  const plan = planName(printed!.subscriptionType)
  if (plan) out.plan = plan
  // What the field with the end is called isn't recorded: any that names an end and holds a date.
  for (const [k, v] of Object.entries(printed!)) {
    if (!/expir|ends?(at)?$|validuntil|notafter/i.test(k)) continue
    if (typeof v === "string") {
      const t = Date.parse(v)
      if (Number.isFinite(t) && /^\d{4}-\d{2}-\d{2}/.test(v)) out.endsAt = t
    } else if (typeof v === "number" && v > IN_MILLISECONDS) out.endsAt = v
  }
  return out
}

/** `2.1.345 (Claude Code)` → `2.1.345`. */
function readVersion(stdout: string): string | undefined {
  const m = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)/.exec(stdout)
  return m?.[1]
}

/** Below zero: `a` is the older. By the three numbers; what a trial version has behind them isn't looked at. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((version) => (version.match(/\d+/g) ?? []).map(Number)) as [number[], number[]]
  return [0, 1, 2].map((i) => (x[i] ?? 0) - (y[i] ?? 0)).find((apart) => apart !== 0) ?? 0
}

export type Probe<T> = { kind: "ok"; value: T } | { kind: "missing" } | { kind: "failed"; why: "failed" | "not_json" | "timed_out" }

/** Claude Code's command line, with time limits; its output is never logged. */
export class ClaudeCommands {
  readonly program: Program
  readonly #runner: Runner
  readonly #report: Report
  readonly #env: Record<string, string | undefined>
  readonly #inUse: () => Record<string, string>
  /** `inUse`: what names the folder of the account in use, for whatever isn't asked of a folder by name. */
  constructor(program: Program, runner: Runner, report: Report, env: Record<string, string | undefined> = {}, inUse: () => Record<string, string> = () => ({})) {
    this.program = program
    this.#runner = runner
    this.#report = report
    this.#env = env
    this.#inUse = inUse
  }

  async version(): Promise<Probe<string>> {
    const r = await this.#runner.run(this.program, ["--version"], { timeoutMs: ANSWER_WAIT, env: this.#env })
    if (r.end === "not_there") return { kind: "missing" }
    if (r.end === "too_long") return { kind: "failed", why: "timed_out" }
    const v = r.end === "done" ? readVersion(r.said) : undefined
    return v ? { kind: "ok", value: v } : { kind: "failed", why: "failed" }
  }

  async authStatus(): Promise<Probe<StoredSignIn>> {
    const r = await this.#runner.run(this.program, ["auth", "status", "--json"], { timeoutMs: ANSWER_WAIT, env: { ...this.#env, ...this.#inUse() } })
    if (r.end === "not_there") {
      this.#report({ kind: "auth_status_unreadable", why: "missing" })
      return { kind: "missing" }
    }
    if (r.end === "too_long") {
      this.#report({ kind: "auth_status_unreadable", why: "timed_out" })
      return { kind: "failed", why: "timed_out" }
    }
    const s = storedSignIn(printedStatus(r.said))
    if (!s) {
      this.#report({ kind: "auth_status_unreadable", why: "not_json" })
      return { kind: "failed", why: "not_json" }
    }
    return { kind: "ok", value: s }
  }

  /** `claude auth logout`. Whether it worked is judged afterwards by `auth status`, never by the exit code. */
  async logout(folder: Record<string, string> = this.#inUse(), timeoutMs = SIGN_OUT_WAIT): Promise<void> {
    await this.#runner.run(this.program, ["auth", "logout"], { timeoutMs, env: { ...this.#env, ...folder } })
  }

  /** What `auth status --json` prints for the folder named in `folder` (empty: the usual one). Its reader drops what is personal. */
  statusText(folder: Record<string, string>, timeoutMs: number): Promise<Ran> {
    return this.#runner.run(this.program, ["auth", "status", "--json"], { timeoutMs, env: { ...this.#env, ...folder } })
  }
}
