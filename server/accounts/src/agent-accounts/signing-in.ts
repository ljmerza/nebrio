/**
 * An agent's own sign-in while it runs (DESIGN §10.5 "Signing in", TS-97): its program, unmodified, in a terminal the person sees, with the folder
 * and nothing else of ours. The terminals' piece keeps nothing of it and gives out one thing, the page the agent asks to open, at a host its maker
 * documents. When the program has ended, the agent is asked how it stands; that alone says whether it is signed in. One at a time for each agent; in
 * memory only.
 */
import type { SigningIn } from "../../../codec/src/index.ts"
import { StartRefused } from "../last-look.ts"
import { SIGN_IN_LIFE, SIGN_IN_SHOWN } from "../limits.ts"
import type { AgentName, Answer, Clock, FolderEnv, Program, Report, SignInTerminals, Timer } from "../ports.ts"
import { CLOSED_EARLY, noTerminal } from "../says.ts"
import { newId } from "../util.ts"

export type Place = { kind: "account"; accountId: string } | { kind: "isolated" }
export const samePlace = (a: Place, b: Place): boolean => (a.kind === "account" ? b.kind === "account" && a.accountId === b.accountId : b.kind === "isolated")

/** What to run: the agent's own words for signing in, and the hosts its maker documents for the page. */
export interface SignInRun {
  program: Program
  args: string[]
  env: FolderEnv
  hosts: readonly string[]
}

interface Attempt {
  agent: AgentName
  place: Place
  shown: SigningIn
  over: boolean
  /** Ends its program; nothing to end before it has started. */
  end?: () => void
  cancelTimer?: () => void
}

export interface SigningInOptions {
  clock: Clock
  timer: Timer
  report: Report
  terminals: SignInTerminals
  /** A folder of the server's own to run it in. */
  folder: string
  computer: () => string
  /** Asks the agent where the sign-in ran, now. */
  ask: (agent: AgentName, place: Place) => Promise<Answer | { kind: "not_made" }>
  /** A step to show; with the device whose person took it, where one did. */
  changed: (deviceId?: string) => void
  /** Signed in, said by the agent itself. */
  signedIn: (agent: AgentName, place: Place) => void
}

export class SigningsIn {
  readonly o: SigningInOptions
  readonly #of = new Map<AgentName, Attempt>()
  #stopped = false

  constructor(o: SigningInOptions) {
    this.o = o
  }

  /** The one running for this agent; undefined when none does. */
  running(agent: AgentName): { place: Place; attemptId: string } | undefined {
    const a = this.#of.get(agent)
    return a && !a.over ? { place: a.place, attemptId: a.shown.attemptId } : undefined
  }

  /** What is shown at `place`: the one running, or how the last ended, for a minute. */
  at(agent: AgentName, place: Place): SigningIn | undefined {
    const a = this.#of.get(agent)
    return a && samePlace(a.place, place) ? a.shown : undefined
  }

  /** Starts it. The caller has seen to it that none runs for this agent. */
  start(agent: AgentName, place: Place, run: SignInRun, deviceId?: string): string {
    const now = this.o.clock.now()
    this.#of.get(agent)?.cancelTimer?.()
    const a: Attempt = { agent, place, over: false, shown: { attemptId: newId("as"), startedAt: now, endsAt: now + SIGN_IN_LIFE, step: { kind: "starting" } } }
    this.#of.set(agent, a)
    a.cancelTimer = this.o.timer.after(SIGN_IN_LIFE, () => this.#fail(a, "timed_out"))
    this.o.report({ kind: "signin_step", step: "started" })
    this.o.changed(deviceId)
    void this.#run(a, run)
    return a.shown.attemptId
  }

  async #run(a: Attempt, run: SignInRun): Promise<void> {
    let t: Awaited<ReturnType<SignInTerminals["start"]>>
    try {
      t = await this.o.terminals.start({
        attemptId: a.shown.attemptId, agent: a.agent, program: run.program.command, args: [...(run.program.argsBefore ?? []), ...run.args],
        folder: this.o.folder, env: run.env, hosts: run.hosts,
      })
    } catch (e) {
      return this.#fail(a, "other", e instanceof StartRefused ? e.says : noTerminal(this.o.computer()))
    }
    if (a.over || this.#stopped) return t.end()
    a.end = () => t.end()
    const show = (page: string | undefined): void => this.#step(a, { kind: "in_terminal", ...(page !== undefined ? { page } : {}) })
    show(t.page())
    const off = t.onPage(show)
    const { how } = await t.ended
    off()
    if (how === "timed_out") this.#fail(a, "timed_out")
    else await this.#check(a)
  }

  async #check(a: Attempt): Promise<void> {
    if (a.over || this.#stopped) return
    this.#step(a, { kind: "checking" })
    const s = await this.o.ask(a.agent, a.place)
    if (a.over) return
    if (s.kind === "signed_in") {
      this.#end(a, { kind: "done", at: this.o.clock.now() })
      this.o.report({ kind: "signin_step", step: "done" })
      this.o.signedIn(a.agent, a.place)
    } else if (s.kind === "not_known") this.#fail(a, "other", s.says)
    else this.#fail(a, "closed", CLOSED_EARLY)
  }

  /** `accounts.signin.stop`. False: that one is over, or was never there. */
  stopAttempt(attemptId: string, deviceId?: string): boolean {
    for (const a of this.#of.values()) {
      if (a.shown.attemptId !== attemptId || a.over) continue
      this.#fail(a, "stopped", undefined, deviceId)
      return true
    }
    return false
  }

  #step(a: Attempt, step: SigningIn["step"]): void {
    if (a.over || this.#stopped) return
    a.shown = { ...a.shown, step }
    this.o.changed()
  }

  #fail(a: Attempt, why: "closed" | "stopped" | "timed_out" | "other", says?: string, deviceId?: string): void {
    if (a.over) return
    this.#end(a, { kind: "failed", why, ...(says ? { says } : {}) }, deviceId)
    this.o.report({ kind: "signin_step", step: why === "timed_out" ? "out_of_time" : why === "stopped" ? "cancelled" : "agent_failed" })
    // It may have got through before it was ended: the agent's own word is asked again, and shown as it is.
    if (!this.#stopped && (why === "timed_out" || why === "stopped")) void this.o.ask(a.agent, a.place).then(() => this.o.changed(), () => undefined)
  }

  #end(a: Attempt, step: SigningIn["step"], deviceId?: string): void {
    a.cancelTimer?.()
    a.shown = { ...a.shown, step }
    a.over = true
    a.end?.()
    a.cancelTimer = this.o.timer.after(SIGN_IN_SHOWN, () => {
      if (this.#of.get(a.agent) !== a) return
      this.#of.delete(a.agent)
      if (!this.#stopped) this.o.changed()
    })
    if (!this.#stopped) this.o.changed(deviceId)
  }

  /** The server stops: no sign-in goes on without it. */
  stop(): void {
    this.#stopped = true
    for (const a of this.#of.values()) {
      a.cancelTimer?.()
      if (!a.over) a.end?.()
    }
  }
}
