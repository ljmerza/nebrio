/**
 * Claude Code's own `auth login`, done from a phone (`signin.*`). It runs in a terminal nobody sees, in the folder of
 * the account that was in use at its beginning. There is one attempt for the server, the same on every device.
 *
 * The person must be able to tell at any time which of three it is: wait, go to the page, or begin again and why. So:
 * - done is what Claude Code calls done (AS-33);
 * - a code that can't be right (half copied, from an earlier page) costs nothing, since it is seen before anything is
 * tried;
 * - a page that has become useless, by a refused code or because the program went, ends the attempt and says so. A new one is opened
 * only when the person asks for it;
 * - whoever isn't allowed in reads the agent's own words, and the matter ends there.
 *
 * Secrets: the code is typed into Claude Code and forgotten; neither it nor the page's address nor anything Claude
 * Code prints reaches a log (AS-6). The attempt lives in memory. After a restart its terminal is found by its name and
 * ended, and the person begins again.
 *
 * If Claude Code wants to know whether the folder of the sign-in is trusted, it gets the answer the look-ups give
 * (`claude/trust.ts`).
 */
import type { CodeOutcome, SignIn } from "../../codec/src/index.ts"
import { createTypist } from "../../terminals/src/index.ts"
import type { Clock, Picture, Program, Report, Runner, TerminalsServer, Timer, Typist } from "./ports.ts"
import { pageState, readLogin } from "./claude/screens.ts"
import { HIDDEN, rowsOf } from "./claude/lookup.ts"
import { answerTrust, folderNames, TRUST_WORDS } from "./claude/trust.ts"
import { ANSWER_WAIT, CODE_PART, HIDDEN_UNWATCHED, SECOND, SIGN_IN_CODE_WAIT, SIGN_IN_LIFE, SIGN_IN_PAGE_WAIT, SIGN_IN_SHOWN } from "./limits.ts"
import { CODE_BEING_CHECKED, CODE_UNANSWERED, ENDED_BEFORE, KEYCHAIN_LOCKED, NO_PAGE, noWindow, notInstalled, PAGE_NOT_READY, SIGN_IN_OVER, TRUST_NOT_OURS, noTerminal } from "./says.ts"
import { newId, says as guard, sleep } from "./util.ts"
import { ownSignInEnv } from "./env.ts"
import { StartRefused } from "./last-look.ts"

const SIGNIN_MARK = "nebrio-signin"

/** Wide, so that the page's address takes few rows; rows for a long address and what comes after it. */
const COLS = 200
const ROWS = 40
/** Somebody waits: the screen is looked at ten times a second. */
const LOOK_EVERY = 100
/** Between a paste and its Enter: a program that gets both at once may take the Enter as part of the paste. */
const PASTE_SETTLES = 80
/** A code that is being checked at the attempt's end gets its answer first; then it is looked again. */
const CHECKED_FIRST = 5 * SECOND
/** For the agent to end by itself after an Esc. */
const ENDS_BY_ITSELF = SECOND

export type SignInKind = "api_billing" | "plan"

/** How long is waited for the program; tests with a program that never answers hand in less. */
export interface SignInWaits {
  page: number
  code: number
}

type Ended = "agent_failed" | "cancelled" | "code_refused" | "not_allowed" | "out_of_time" | "server_restarted"

interface Attempt {
  /** Which folder; every page of the attempt is opened with the same. */
  env: Record<string, string>
  signIn: SignIn
  terminalId?: string
  /** The page the person is to go to. */
  page?: { address: string; state?: string }
  /** A code is being checked. */
  busy: boolean
  over: boolean
  cancelTimer?: () => void
  whenOver: (() => void)[]
}

export interface SignInsOptions {
  clock: Clock
  timer: Timer
  report: Report
  picture: Picture
  terminals: TerminalsServer
  claude: () => Program | null
  /** The variable that names the folder of the account in use at this moment. */
  env: () => Record<string, string>
  /** A folder of the server's own to run the sign-in in. */
  folder: string
  /** What the computer is called. */
  computer: () => string
  /** Whether this computer can open the page in a window of its own: a Mac. */
  window: boolean
  runner: Runner
  /** Claude Code said that it is signed in. `env`: with which folder. */
  signedIn: (kind: SignInKind, env: Record<string, string>) => Promise<void>
  waits?: Partial<SignInWaits>
}

export type CodeReply = { ok: CodeOutcome } | { refused: "busy"; says: string }

/** Claude Code's or the service's words for somebody who isn't let in: trying again gives the same. */
const NOT_ALLOWED = /(?:not|isn't|doesn't|does not) (?:allow|permit)|can(?:'t|not) use|no access|disabled|organi[sz]ation/i

const at = (s: SignIn): string => (s.step as { at: string }).at

export class SignIns {
  readonly o: SignInsOptions
  readonly #waits: SignInWaits
  #current: Attempt | undefined
  #clearTimer?: () => void
  #stopped = false
  readonly #unwatch: () => void
  /** For the trust question alone: the code goes into Claude Code's own prompt. */
  readonly #typist: Typist

  constructor(o: SignInsOptions) {
    this.o = o
    this.#waits = { page: SIGN_IN_PAGE_WAIT, code: SIGN_IN_CODE_WAIT, ...o.waits }
    this.#typist = createTypist(o.terminals, HIDDEN)
    this.#unwatch = o.terminals.onChange((id, now) => {
      const a = this.#current
      if (a && !a.over && !a.busy && a.terminalId === id && (!now || now.ended) && at(a.signIn) === "page") this.#end(a, "agent_failed", ENDED_BEFORE)
    })
  }

  /** Ends what a server that is gone left behind, and says of the newest that it has to be begun again. */
  async endLeftovers(): Promise<void> {
    let last: SignIn | undefined
    for (const t of this.o.terminals.list()) {
      if (!t.startedFor?.startsWith(SIGNIN_MARK) || t.ended) continue
      this.o.terminals.end(t.terminalId)
      const left = readMark(t.startedFor)
      if (left && (!last || left.startedAt > last.startedAt)) last = left
    }
    if (!last || this.#current) return
    this.o.report({ kind: "signin_step", step: "server_restarted" })
    this.#current = { env: {}, signIn: last, busy: false, over: true, whenOver: [] }
    this.o.picture.setSignIn(last)
    this.#clearLater(this.#current)
  }

  current(): SignIn | undefined {
    return this.#current?.signIn
  }

  running(): boolean {
    return !!this.#current && !this.#current.over
  }

  /** Starts, or gives the attempt under way. The one way to a page: none is ever opened unasked. */
  start(kind: SignInKind, replacing: boolean): SignIn {
    if (this.#current && !this.#current.over) return this.#current.signIn
    this.#clearTimer?.()
    const now = this.o.clock.now()
    const a: Attempt = {
      env: this.o.env(),
      signIn: { attemptId: newId("at"), kind, startedAt: now, endsAt: now + SIGN_IN_LIFE, replacing, step: { at: "starting" } },
      busy: false,
      over: false,
      whenOver: [],
    }
    this.#current = a
    this.#show(a)
    this.o.report({ kind: "signin_step", step: "started" })
    this.#armTimeout(a)
    void this.#openPage(a)
    return a.signIn
  }

  /** Waits a little for the first page, so that the answer has it when it comes quickly. */
  async settled(attemptId: string, ms: number): Promise<SignIn | undefined> {
    const until = Date.now() + ms
    while (Date.now() < until && this.#current?.signIn.attemptId === attemptId && at(this.#current.signIn) === "starting") await sleep(LOOK_EVERY / 2)
    return this.#current?.signIn.attemptId === attemptId ? this.#current.signIn : undefined
  }

  /** Calls `fn` once the attempt is over; at once when it is already. */
  whenOver(attemptId: string, fn: () => void): void {
    const a = this.#current
    if (!a || a.signIn.attemptId !== attemptId || a.over) fn()
    else a.whenOver.push(fn)
  }

  async #openPage(a: Attempt): Promise<void> {
    const program = this.o.claude()
    if (!program) return this.#end(a, "agent_failed", notInstalled("Claude Code", this.o.computer()))
    let id: string
    try {
      const held = await this.o.terminals.start({
        agent: "claude_code",
        folder: this.o.folder,
        program: program.command,
        args: [...(program.argsBefore ?? []), "auth", "login", a.signIn.kind === "api_billing" ? "--console" : "--claudeai"],
        env: { ...a.env },
        baseEnv: ownSignInEnv(process.env),
        startedFor: markOf(a.signIn),
        unwatchedMs: HIDDEN_UNWATCHED,
        cols: COLS,
        rows: ROWS,
      })
      id = held.terminalId
    } catch (e) {
      return this.#end(a, "agent_failed", e instanceof StartRefused ? e.says : noTerminal(this.o.computer()))
    }
    if (a.over) {
      this.o.terminals.end(id)
      return
    }
    a.terminalId = id
    const until = Date.now() + this.#waits.page
    let trustAsked = false
    while (Date.now() < until && !a.over) {
      const rows = rowsOf(this.o.terminals, id)
      const held = this.o.terminals.get(id)
      if ((held?.screen.kind === "menu" && held.screen.which === "trust") || TRUST_WORDS.test(rows.join("\n"))) {
        // Only the sign-in's own folder, named in a question that can be read, and only once.
        if (trustAsked || (await answerTrust({ terminals: this.o.terminals, typist: this.#typist, terminalId: id, folders: await folderNames(this.o.folder, a.env.HOME) })) !== "yes") {
          if (trustAsked) this.o.terminals.tracker(id)?.client.input("\x1b")
          // Esc ends Claude Code by itself: it gets time to take the key before its terminal is ended.
          for (const end = Date.now() + ENDS_BY_ITSELF; Date.now() < end && !this.o.terminals.get(id)?.ended; ) await sleep(LOOK_EVERY / 2)
          this.o.report({ kind: "signin_step", step: "trust_refused" })
          return this.#end(a, "agent_failed", TRUST_NOT_OURS)
        }
        trustAsked = true
        continue
      }
      const s = readLogin(rows)
      if (s.kind === "page" && s.waiting) {
        a.page = { address: s.url, state: pageState(s.url) }
        a.signIn = { ...a.signIn, endsAt: this.o.clock.now() + SIGN_IN_LIFE }
        this.#armTimeout(a)
        this.#showPage(a)
        this.o.report({ kind: "signin_step", step: "page" })
        return
      }
      if (s.kind === "keychain_locked") return this.#end(a, "agent_failed", KEYCHAIN_LOCKED)
      if (s.kind === "failed") return this.#end(a, NOT_ALLOWED.test(s.says) ? "not_allowed" : "agent_failed", guard(s.says))
      if (!held || held.ended) return this.#end(a, "agent_failed", ENDED_BEFORE)
      await sleep(LOOK_EVERY)
    }
    return this.#end(a, "agent_failed", NO_PAGE)
  }

  #showPage(a: Attempt): void {
    a.signIn = { ...a.signIn, step: { at: "page", address: a.page!.address, windowPossible: this.o.window } }
    this.#show(a)
  }

  /**
   * The pasted code: looked at, then given to Claude Code once. Claude Code asks for the code a second time only where its form is wrong
   * (`needs/accounts-and-usage.md`), and such a one never gets this far. Should it do so all the same, the wait for its answer
   * runs out: that costs the person half a minute and a new page.
   */
  async code(attemptId: string, code: string): Promise<CodeReply> {
    const a = this.#current
    if (!a || a.signIn.attemptId !== attemptId || a.over) return { ok: { kind: "over" } }
    if (a.busy) return { refused: "busy", says: CODE_BEING_CHECKED }
    const { page, terminalId: id } = a
    if (!page || !id) return { refused: "busy", says: PAGE_NOT_READY }
    const pasted = code.trim()
    const [, part, state] = /^([^\s#]+)#([^\s#]+)$/.exec(pasted) ?? []
    if (!part || !state || part.length < CODE_PART) return { ok: { kind: "incomplete" } }
    if (page.state !== undefined && state !== page.state) return { ok: { kind: page.state.startsWith(state) ? "incomplete" : "old_page" } }
    const t = this.o.terminals.tracker(id)
    if (!t) return { refused: "busy", says: PAGE_NOT_READY }
    a.busy = true
    try {
      a.signIn = { ...a.signIn, step: { at: "checking" } }
      this.#show(a)
      t.client.input(pasted)
      await sleep(PASTE_SETTLES)
      t.client.input("\r")
      this.o.report({ kind: "signin_step", step: "code_sent" })
      const until = Date.now() + this.#waits.code
      while (Date.now() < until && !a.over) {
        const ended = this.o.terminals.get(id)?.ended !== undefined || !this.o.terminals.get(id)
        const s = readLogin(rowsOf(this.o.terminals, id))
        if (s.kind === "done") return { ok: await this.#done(a) }
        if (s.kind === "keychain_locked") {
          // Another page would end the same way.
          this.#end(a, "agent_failed", KEYCHAIN_LOCKED)
          return { ok: { kind: "over" } }
        }
        if (s.kind === "failed") return { ok: this.#turnedDown(a, guard(s.says)) }
        if (ended) {
          this.#end(a, "agent_failed", ENDED_BEFORE)
          return { ok: { kind: "over" } }
        }
        await sleep(LOOK_EVERY)
      }
      this.#end(a, "agent_failed", CODE_UNANSWERED)
      return { ok: { kind: "over" } }
    } finally {
      a.busy = false
    }
  }

  async #done(a: Attempt): Promise<CodeOutcome> {
    this.#finish(a, { at: "done" })
    this.o.report({ kind: "signin_step", step: "done" })
    try {
      await this.o.signedIn(a.signIn.kind as SignInKind, a.env)
    } catch {
      /* the account is looked at again at its own times */
    }
    return { kind: "taken" }
  }

  /** Refused or not let in: the page is used up either way, and only the first is worth another. */
  #turnedDown(a: Attempt, says: string): CodeOutcome {
    const barred = NOT_ALLOWED.test(says)
    this.#end(a, barred ? "not_allowed" : "code_refused", says)
    return { kind: barred ? "not_allowed" : "refused", says }
  }

  #end(a: Attempt, why: Ended, says?: string): undefined {
    if (a.over) return
    this.#finish(a, { at: "ended", why, ...(says ? { says } : {}) })
    this.o.report({ kind: "signin_step", step: why })
  }

  #finish(a: Attempt, step: SignIn["step"]): void {
    a.over = true
    a.cancelTimer?.()
    a.signIn = { ...a.signIn, step }
    delete a.page
    if (a.terminalId) this.o.terminals.end(a.terminalId)
    this.#show(a)
    for (const fn of a.whenOver.splice(0)) fn()
    this.#clearLater(a)
  }

  /** Harmless when it is over already. */
  cancel(attemptId: string): { already: boolean } {
    const a = this.#current
    if (!a || a.signIn.attemptId !== attemptId || a.over) return { already: true }
    this.#end(a, "cancelled")
    return { already: false }
  }

  /** Opens the page in a window on the computer itself. */
  async onComputer(attemptId: string): Promise<{ ok: true } | { refused: "gone" | "machine_cannot"; says: string }> {
    const cannot = { refused: "machine_cannot", says: noWindow(this.o.computer()) } as const
    if (!this.o.window) return cannot
    const a = this.#current
    if (!a || a.signIn.attemptId !== attemptId || a.over) return { refused: "gone", says: SIGN_IN_OVER }
    if (!a.page) return { refused: "gone", says: PAGE_NOT_READY }
    const r = await this.o.runner.run({ command: "/usr/bin/open" }, [a.page.address], { timeoutMs: ANSWER_WAIT })
    return r.end !== "done" ? cannot : { ok: true }
  }

  #armTimeout(a: Attempt): void {
    a.cancelTimer?.()
    const fire = (): void => {
      if (a.over) return
      if (a.busy) a.cancelTimer = this.o.timer.after(CHECKED_FIRST, fire)
      else this.#end(a, "out_of_time")
    }
    a.cancelTimer = this.o.timer.after(Math.max(0, a.signIn.endsAt - this.o.clock.now()), fire)
  }

  #show(a: Attempt): void {
    if (!this.#stopped && this.#current === a) this.o.picture.setSignIn(a.signIn)
  }

  #clearLater(a: Attempt): void {
    this.#clearTimer?.()
    this.#clearTimer = this.o.timer.after(SIGN_IN_SHOWN, () => {
      if (this.#current !== a || this.#stopped) return
      this.#current = undefined
      this.o.picture.setSignIn(null)
    })
  }

  /**
   * The server stops. The terminal is left: the next start finds it by its mark, ends it and tells the person. Without a next start it ends by itself
   * after `HIDDEN_UNWATCHED`.
   */
  stop(): void {
    this.#stopped = true
    this.#unwatch()
    this.#current?.cancelTimer?.()
    this.#clearTimer?.()
    // What waits for the page or for the code's answer gives up.
    if (this.#current) this.#current.over = true
  }
}

// ---- What names an attempt goes with its terminal, in the mark it is started with. Nothing of the page or the person is in it.

function markOf(s: SignIn): string {
  return [SIGNIN_MARK, s.attemptId, s.kind, s.startedAt, s.replacing ? "replaces" : "first"].join(" ")
}

function readMark(mark: string): SignIn | undefined {
  const [, attemptId, kind, startedAt, replaces] = mark.split(" ")
  const began = Number(startedAt)
  if (!attemptId?.startsWith("at-") || (kind !== "plan" && kind !== "api_billing") || !Number.isSafeInteger(began)) return undefined
  return { attemptId, kind, startedAt: began, endsAt: began + SIGN_IN_LIFE, replacing: replaces === "replaces", step: { at: "ended", why: "server_restarted" } }
}
