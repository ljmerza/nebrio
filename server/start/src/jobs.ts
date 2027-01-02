/**
 * Claude Code's background jobs, which it runs itself and the server only commands: stop one, or start it again on the program installed now. A job
 * has no terminal here, so it always comes back asking (VS-8), with the same settings file and helpers every start gets.
 */
import { spawn } from "node:child_process"
import type { AnyRequest, ModelRef } from "../../codec/src/index.ts"
import type { Whose } from "./accounts.ts"
import { CLAUDE_MODE } from "./caution.ts"
import { isRefusal, ok, refuse, within, type Core, type Ctx, type Refusal, type Reply } from "./core.ts"
import { askAll } from "./isolated.ts"
import type { Launcher } from "./launch.ts"
import type { ModelChoice } from "./model-from.ts"
import type { Known } from "./ports.ts"
import { SAYS } from "./says.ts"

export interface JobHere {
  id: string
  known: Known | undefined
  jobId: string
}
type Came = "again" | "failed" | Refusal

export class Jobs {
  readonly #c: Core
  readonly #launcher: Launcher
  readonly #whose: Whose
  readonly #models: ModelChoice
  readonly #going = new Map<string, Promise<Came>>()
  /** The restart of all those behind that is going on, or whose number nobody heard yet. */
  #all: Promise<number> | undefined

  constructor(c: Core, p: { launcher: Launcher; whose: Whose; models: ModelChoice }) {
    this.#c = c
    this.#launcher = p.launcher
    this.#whose = p.whose
    this.#models = p.models
  }

  /** Runs one of Claude Code's own commands for jobs. False: it failed, or took too long. */
  #run(args: string[], cwd: string | undefined, env: Record<string, string | undefined>): Promise<boolean> {
    const { program, argsBefore = [] } = this.#c.o.claude
    return this.#c.track(new Promise((resolve) => {
      const p = spawn(program, [...argsBefore, ...args], { ...(cwd ? { cwd } : {}), env, stdio: "ignore", timeout: this.#c.t.jobCommandMs })
      p.on("error", () => resolve(false))
      p.on("exit", (code) => resolve(code === 0))
    }))
  }

  /** Stops it in its own account's folder: Claude Code knows its jobs only there. */
  stop(j: JobHere, folder: string | undefined): Promise<boolean> {
    return this.stopById(j.jobId, this.#whose.id(j.id, "claude_code", j.known), folder)
  }
  stopById(jobId: string, accountId: string | undefined, folder?: string): Promise<boolean> {
    return this.#run(["stop", jobId], folder, this.#launcher.commandEnv(accountId))
  }

  /** Once at a time for each job; whoever asks meanwhile hears how it went. */
  restart(j: JobHere, folder: string, modelNow?: ModelRef): Promise<Came> {
    const p = this.#going.get(j.id) ?? this.#restart(j, folder, modelNow).finally(() => this.#going.delete(j.id))
    this.#going.set(j.id, p)
    return p
  }
  async #restart(j: JobHere, folder: string, modelNow: ModelRef | undefined): Promise<Came> {
    // Everything it needs is there before it is stopped.
    const own = this.#whose.own(j.id, "claude_code", j.known)
    if (isRefusal(own)) return own
    const providerId = this.#whose.providerId(j.id, j.known)
    const provider = providerId === undefined ? undefined : this.#c.o.providers.get(providerId)
    if (provider === null) return refuse("machine_cannot", SAYS.providerGone)
    const never = await this.#launcher.neverRules()
    if (isRefusal(never)) return never
    const given = await this.#launcher.given({ accountId: own.accountId, providerId: providerId ?? null })
    if (isRefusal(given)) return given
    // Claude Code starts it itself, so nobody else looks: before the stop, as a no afterwards would leave the person without it.
    const no = await this.#launcher.wouldRefuse({ folder, given })
    if (no) return no
    const settings = this.#launcher.settingsFile(never, given)
    const agents = this.#launcher.agents()
    if (!(await this.stop(j, folder))) return "failed"
    const again = await this.#run([
      "--bg", "--resume", j.id, "--permission-mode", CLAUDE_MODE.ask!, ...(settings ? ["--settings", settings] : []), ...(agents ? ["--agents", agents] : []), ...(modelNow ? ["--model", modelNow.id] : []),
    ], folder, this.#launcher.jobEnv(given))
    if (!again) return "failed"
    this.#c.giveCaution(j.id, "ask")
    if (modelNow) this.#models.chose(j.id, "standard", modelNow.id, modelNow.label)
    return "again"
  }

  async restartBehind(req: Extract<AnyRequest, { type: "jobs.restart_behind" }>, ctx: Ctx): Promise<Reply> {
    if (req.agent === "codex" && !this.#c.codex()) return refuse("feature_off", SAYS.codexNotUsedHere)
    const none = ok({ restarted: 0 })
    // Codex has no jobs of its own: its sessions run in its server.
    if (req.agent !== "claude_code") return none
    if (!this.#all) {
      const behind = this.#c.o.sessions.list().filter((k) => k.summary.agentBehind && k.jobId !== undefined)
      if (behind.length === 0) return none
      const no = askAll(ctx, [{ kind: "restart_outdated_jobs", says: SAYS.behindSays(behind.length) }], () => SAYS.behindShort)
      if (no) return no
      this.#all = this.#restartAll(behind)
      this.#c.background(this.#all)
    }
    const all = this.#all
    const restarted = await within(all, this.#c.t.quickAnswerMs, undefined)
    if (restarted === undefined) return this.#c.stillStarting()
    if (this.#all === all) this.#all = undefined
    return ok({ restarted })
  }
  /** One after the other: each is a program that starts. */
  async #restartAll(behind: readonly Known[]): Promise<number> {
    let n = 0
    for (const k of behind) {
      const w = this.#c.where(k.id)
      const folder = w.kind === "job" ? this.#c.folderOf(w) : undefined
      if (w.kind !== "job" || folder === undefined) continue
      if ((await this.restart(w, folder, await this.#models.movesTo(w))) === "again") n++
      else this.#c.report({ kind: "start_failed", agent: "claude_code", why: "job" })
    }
    return n
  }
}
