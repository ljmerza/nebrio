/**
 * The report that `health.read` gives (PROTOCOL §6.8), for the piece that answers it: Claude Code's own `/status`, read in a hidden look-up that
 * starts nothing unapproved (AS-20). "No problems" may be said only of a version whose page was recorded, and when its list was there (`canReport`).
 * A reading that fails gives the one before, with the time it was made. After a sign-in it is read anew without anybody asking.
 */
import fs from "node:fs/promises"
import type { HealthReport } from "../../codec/src/index.ts"
import type { Clock, Report } from "./ports.ts"
import type { HiddenLookups } from "./claude/lookup.ts"
import { readStatus } from "./claude/screens.ts"
import { compareVersions } from "./claude/auth.ts"
import type { Standing } from "./standing.ts"
import { HEALTH_ANEW, HEALTH_NOT_TWICE, STATUS_RECORDED_FROM } from "./limits.ts"
import { says } from "./util.ts"
import { agentPath } from "./agent-accounts/paths.ts"

/** What the contract holds of each. */
const VERSION = 40
const SIGN_IN_CHARACTERS = 200
const MODEL = 120
const PROBLEM = 1_000
const PROBLEMS = 50
const TOOL_SERVERS = 100
/** A name, and a path as long as a system allows one. */
const TOOL_SERVER_NAME = 100
const FILE = 4_096

export interface HealthOptions {
  clock: Clock
  report: Report
  lookups: Pick<HiddenLookups, "look">
  standing: Pick<Standing, "setHealth" | "version">
  /** Claude Code's folder of the account in use. */
  claudeFolder(): string
  /** Where an organisation's settings lie on this computer. */
  managedSettings: readonly string[]
  /** The first version whose page was recorded. */
  recordedFrom?: string
}

export class Health {
  readonly o: HealthOptions
  #last?: { folder: string; signIns: number; report: HealthReport }
  #running?: Promise<HealthReport | undefined>
  /** Sign-ins so far: what was read before the last one isn't given as new. */
  #signIns = 0

  constructor(o: HealthOptions) {
    this.o = o
  }

  /**
   * `anew`: the person's tap; else the page was opened. Several who ask at once share one reading. Undefined: it can't be read, and there is none
   * from before.
   */
  async read(anew: boolean): Promise<HealthReport | undefined> {
    const kept = this.#kept()
    if (kept && this.#last!.signIns === this.#signIns && this.o.clock.now() - kept.readAt < (anew ? HEALTH_NOT_TWICE : HEALTH_ANEW)) return kept
    this.#running ??= this.#read().finally(() => {
      this.#running = undefined
    })
    return (await this.#running) ?? this.#kept()
  }

  /** Claude Code was signed in to with the account in use. A reading that had begun before doesn't count. */
  async signedIn(): Promise<void> {
    this.#signIns++
    if (this.#running) await this.#running
    await this.read(true)
  }

  /** The last one, as long as the same account is in use. */
  #kept(): HealthReport | undefined {
    return this.#last?.folder === this.o.claudeFolder() ? this.#last.report : undefined
  }

  async #read(): Promise<HealthReport | undefined> {
    const folder = this.o.claudeFolder()
    const signIns = this.#signIns
    const r = await this.o.lookups.look("/status", (rows) => {
      const s = readStatus(rows)
      // It draws its problems a moment after the rest.
      return s && (s.problems !== undefined || s.version !== undefined) ? s : undefined
    })
    if (r.kind !== "read") {
      this.o.report({ kind: "lookup_failed", what: "status", why: r.why })
      return undefined
    }
    const s = r.value
    const version = s.version ?? this.o.standing.version("claude_code")
    const from = this.o.recordedFrom ?? STATUS_RECORDED_FROM
    const canReport = from !== undefined && s.problems !== undefined && version !== undefined && compareVersions(version, from) >= 0
    const all = canReport ? s.problems! : []
    const signIn = s.signIn && withoutAddress(s.signIn)
    const report: HealthReport = {
      readAt: this.o.clock.now(),
      version: says(version ?? "unknown", VERSION),
      canReport,
      problems: all.slice(0, PROBLEMS).map((p) => ({ ...(p.file ? { file: says(p.file, FILE) } : {}), says: says(p.says, PROBLEM) || "A problem" })),
      moreProblems: canReport ? s.more + Math.max(0, all.length - PROBLEMS) : 0,
      ...(signIn ? { signIn } : {}),
      ...(s.model ? { model: says(s.model, MODEL) } : {}),
      settingsInForce: await this.#settings(folder),
      toolServers: s.toolServers.slice(0, TOOL_SERVERS).map((t) => ({ name: says(t.name, TOOL_SERVER_NAME), state: t.state })),
    }
    if (this.o.claudeFolder() === folder) this.#last = { folder, signIns, report }
    this.o.standing.setHealth("claude_code", { readAt: report.readAt, canReport, problems: report.problems.length + report.moreProblems })
    return report
  }

  async #settings(folder: string): Promise<HealthReport["settingsInForce"]> {
    const found = [...this.o.managedSettings.map((path) => ({ level: "managed", path })), { level: "user", path: agentPath("claude_code", folder, "settings.json") }]
    const there = await Promise.all(found.map((f) => fs.stat(f.path).then((s) => s.isFile(), () => false)))
    return found.filter((_, i) => there[i])
  }
}

/** How it is signed in, never by whom (AS-7). */
function withoutAddress(text: string): string {
  return says(text.replace(/\([^)]*@[^)]*\)/g, "").replace(/\S*@\S*/g, ""), SIGN_IN_CHARACTERS).trim()
}
