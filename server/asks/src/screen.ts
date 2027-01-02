/**
 * What the held terminals' screens say about asks and menus:
 *
 * - A hook ask's dialog seen on the screen, then gone while the hook still waits: a yes at the terminal (recorded).
 * - An ask whose hook has gone (this server was started anew) stands as long as its dialog does. When that has gone, it was answered there.
 * - A permission dialog of a session that asks no other way (no hooks heard, not driven through Codex's server): an ask
 *   read from the screen (`terminal_dialog`). The server has only what the screen shows (`whole: false`),
 *   so from a device it can only be refused; a yes is the menu's own (`menu.choose`), pressed by the person.
 * - Answers pressed on a terminal's dialog, for asks Claude Code no longer waits on by hook and screen asks.
 * - `menu.choose` (PROTOCOL §6.4): presses only on the showing the person saw (VS-4).
 */
import type { Ask, AskReply, MenuPress, RequestOf, Reply, TerminalMenu } from "../../codec/src/index.ts"
import type { Outcome } from "../../terminals/src/index.ts"
import type { SessionTypist } from "./typing.ts"
import type { Showing } from "../../terminals/src/tracker.ts"
import { aboutTool } from "./ask-build.ts"
import type { AskBook, DeliverResult, OpenAsk } from "./asks.ts"
import type { ClaudeHooks } from "./hooks/claude.ts"
import { whyNotHere, whichSession } from "./resolve.ts"
import { DIALOG_DRAWN_MS, DIALOG_GONE_MS, SCREEN_ASK_AFTER_MS, STOP_LOOK_MS } from "./numbers.ts"
import { OUTSIDE_BEGINS } from "./outside.ts"
import type { HeldTerminal, Known, Sessions, Terminals } from "./ports.ts"
import { newId, onOneLine, type Clock, type Log, type Timer } from "./util.ts"

export const AT_TERMINAL = "Answer it in the terminal where the session runs."
const CHOOSE_AT_TERMINAL = "Choose it in the terminal where the session runs."
const MENU_GONE = "The menu has gone; nothing was pressed."
/** The gate's question takes a yes only through its ask, where the whole task is read first (SAFETY TS-126, TS-136). */
export const IS_AN_ASK = "This asks whether work may run on the computer itself. Answer it where the whole task can be read, or at the terminal."
const BLOCKED_CHANGED = "What was blocked is another command now. Nothing was allowed."

/** The trackers of the held terminals (server/terminals `TerminalsServer.tracker`). */
export interface Trackers {
  tracker(terminalId: string): { readonly showing: Showing | undefined } | undefined
}

/**
 * How an open ask stands on its terminal's screen. `behind`: another dialog is in front, and this one was never seen, so its turn may still come;
 * `as_menu`: the agent's own menu for it can be answered as one.
 */
export type Stands = "as_menu" | "behind" | "no" | "not_known" | "yes"

export interface ScreenOptions {
  sessions: Sessions
  terminals?: Terminals
  trackers?: Trackers
  typist?: SessionTypist
  asks: AskBook
  hooks: ClaudeHooks
  /** Words from the server to the agent, kept until they can be typed. */
  say(sessionId: string, words: string): Promise<void>
  /** Whether Codex's server drives the session (its asks come from there). */
  drives(sessionId: string): boolean
  clock: Clock
  timer: Timer
  log: Log
  /** From when a device may sound for a question of this session asked at `at` (DESIGN §4.4). */
  soundsAt?(sessionId: string, at: number): number
}

export class Screens {
  readonly #o: ScreenOptions
  readonly #stop: (() => void)[] = []
  /** Screen asks by terminal: the showing each was read from. */
  readonly #screenAsks = new Map<string, { askId: string; showingId: string; sessionId: string }>()
  readonly #pending = new Map<string, () => void>()
  /** Screen asks whose menu a device is pressing now (its own press settles them). */
  readonly #pressing = new Set<string>()

  constructor(o: ScreenOptions) {
    this.#o = o
    if (o.terminals) {
      this.#stop.push(o.terminals.onChange((id, now) => this.#changed(id, now)))
      for (const t of o.terminals.list()) this.#changed(t.terminalId, t)
    }
  }

  stop(): void {
    for (const s of this.#stop.splice(0)) s()
    for (const c of this.#pending.values()) c()
    this.#pending.clear()
  }

  sessionOn(terminalId: string): Known | undefined {
    return this.#o.sessions.list().find((k) => k.terminalId === terminalId)
  }

  #showing(terminalId: string): Showing | undefined {
    return this.#o.trackers?.tracker(terminalId)?.showing
  }

  /** The dialog there, waited for while none is: the devices hear of the gate's question before Claude Code has the answer that makes it draw. */
  async #drawn(terminalId: string): Promise<Showing | undefined> {
    for (let left = DIALOG_DRAWN_MS; left > 0 && !this.#showing(terminalId); left -= STOP_LOOK_MS) {
      await new Promise<void>((done) => void this.#o.timer.after(STOP_LOOK_MS, done))
    }
    return this.#showing(terminalId)
  }

  /** Looks at one terminal's screen again (also called when sessions change). */
  look(terminalId: string): void {
    const t = this.#o.terminals?.list().find((x) => x.terminalId === terminalId)
    this.#changed(terminalId, t ?? null)
  }

  #changed(terminalId: string, now: HeldTerminal | null): void {
    const k = now ? this.sessionOn(terminalId) : undefined
    const showing = now && now.screen.kind === "menu" ? this.#showing(terminalId) : undefined
    const perm = showing && showing.menu.which === "permission" ? showing : undefined

    // A screen ask whose dialog has gone: settled at the terminal (or by the menu press that settled it already).
    const sa = this.#screenAsks.get(terminalId)
    if (sa && sa.showingId !== perm?.id) {
      this.#screenAsks.delete(terminalId)
      if (this.#o.asks.get(sa.askId) && !this.#o.asks.answering(sa.askId) && !this.#pressing.has(sa.askId)) this.#o.asks.settle(sa.askId, "gone", { by: "computer" })
    }
    if (!k) return

    // Hook asks: seen on the screen, then gone.
    for (const h of this.#o.hooks.heldFor(k.id)) {
      if (h.state === "left") {
        this.#lookAtLeft(h.askId, terminalId)
        continue
      }
      if (h.state !== "hook") continue
      const words = this.#o.asks.get(h.askId)?.match?.words
      if (!words) continue
      if (perm && onOneLine(perm.menu.question).includes(words)) {
        this.#o.hooks.seenOnScreen(h.askId)
        this.#cancel(`gone:${h.askId}`)
      } else if (h.seenAt !== undefined) {
        this.#later(`gone:${h.askId}`, DIALOG_GONE_MS, () => {
          const again = this.#showing(terminalId)
          if (again && again.menu.which === "permission" && onOneLine(again.menu.question).includes(words)) return
          this.#o.hooks.dialogLeft(h.askId)
        })
      }
    }

    // A dialog of a session that asks no other way.
    if (perm && !this.#screenAsks.has(terminalId) && !this.#o.hooks.hooked(k.id) && !this.#o.drives(k.id) && !this.#isAsked(k.id)) {
      this.#later(`ask:${terminalId}`, SCREEN_ASK_AFTER_MS, () => {
        const again = this.#showing(terminalId)
        const kk = this.sessionOn(terminalId)
        if (!again || again.id !== perm.id || !kk || kk.id !== k.id) return
        if (this.#screenAsks.has(terminalId) || this.#o.hooks.hooked(k.id) || this.#o.drives(k.id) || this.#isAsked(k.id)) return
        this.#openScreenAsk(terminalId, kk, again)
      })
    }
  }

  /** An ask without a hook: seen, or gone for good once that has stayed so for a moment. */
  #lookAtLeft(askId: string, terminalId: string): void {
    const key = `gone:${askId}`
    const stands = this.stands(askId)
    if (stands === "yes") this.#o.hooks.seenOnScreen(askId)
    if (stands === "as_menu") return this.#o.hooks.dialogLeft(askId)
    if (stands !== "no") return this.#cancel(key)
    this.#later(key, DIALOG_GONE_MS, () => {
      const now = this.stands(askId)
      if (now === "no" || now === "as_menu") this.#o.hooks.dialogLeft(askId)
      else this.look(terminalId)
    })
  }

  /** Whether the dialog on the screen is that of an ask which is open already. */
  #isAsked(sessionId: string): boolean {
    return this.#o.asks.of(sessionId).some((a) => a.source !== "screen" && this.stands(a.ask.id) === "yes")
  }

  /** How an open ask stands on the screen of its session's terminal; undefined where the server holds none. */
  stands(askId: string): Stands | undefined {
    const open = this.#o.asks.get(askId)
    const tid = open && this.#o.sessions.get(open.ask.sessionId)?.terminalId
    const screen = tid === undefined ? undefined : this.#o.terminals?.list().find((t) => t.terminalId === tid && !t.ended)?.screen
    if (!open || tid === undefined || !screen) return undefined
    if (screen.kind === "box") return "no"
    const showing = screen.kind === "menu" ? this.#showing(tid) : undefined
    if (!showing) return "not_known"
    const permission = showing.menu.which === "permission"
    const { kind } = open.ask
    if (!permission && (kind === "plan" || kind === "question")) return "as_menu"
    if (permission && (kind === "tool" || kind === "outside") && this.#names(showing, open)) return "yes"
    return this.#o.hooks.heldFor(open.ask.sessionId).some((h) => h.askId === askId && h.seenAt !== undefined) ? "no" : "behind"
  }

  /** Whether a permission dialog is that of this ask. One that can't be told by its words is the only one it can be of. */
  #names(showing: Showing, open: OpenAsk): boolean {
    const words = open.match?.words
    if (words !== undefined) return onOneLine(showing.menu.question).includes(onOneLine(words))
    return this.#o.asks.of(open.ask.sessionId).filter((a) => a.source !== "screen").length === 1
  }

  #later(key: string, ms: number, fn: () => void): void {
    if (this.#pending.has(key)) return
    const cancel = this.#o.timer.after(ms, () => {
      this.#pending.delete(key)
      fn()
    })
    this.#pending.set(key, cancel)
  }

  #cancel(key: string): void {
    this.#pending.get(key)?.()
    this.#pending.delete(key)
  }

  #openScreenAsk(terminalId: string, k: Known, showing: Showing): void {
    const now = this.#o.clock.now()
    const question = showing.menu.question
    const tool = question.split(" — ")[0]?.trim() || "A permission"
    const ask = aboutTool(
      { id: newId("ask"), sessionId: k.id, openedAt: now, announceAt: this.#o.soundsAt?.(k.id, now) ?? now, silence: { then: "waits" } },
      tool,
      { kind: "other", summary: question, input: null },
      { ruleOffers: [], digestOf: { kind: "screen", showingId: showing.id, identity: showing.menu.identity }, whole: false },
    )
    this.#screenAsks.set(terminalId, { askId: ask.id, showingId: showing.id, sessionId: k.id })
    this.#o.asks.add({
      ask,
      agent: k.summary.agent === "codex" ? "codex" : "claude_code",
      source: "screen",
      showingId: showing.id,
      deliver: (reply) => this.#pressOn(k.id, terminalId, showing.id, reply),
      ended: () => {
        if (this.#screenAsks.get(terminalId)?.askId === ask.id) this.#screenAsks.delete(terminalId)
      },
    })
  }

  /** The screen ask open on a showing, if any (a press on its menu settles it). */
  screenAskOn(terminalId: string, showingId: string): string | undefined {
    const sa = this.#screenAsks.get(terminalId)
    return sa && sa.showingId === showingId ? sa.askId : undefined
  }

  // ---- pressing answers on a dialog

  /** For an ask Claude Code no longer waits on by hook: press the answer on its dialog, if it is still there. */
  async pressAnswer(ask: Ask, reply: AskReply): Promise<DeliverResult> {
    const k = this.#o.sessions.get(ask.sessionId)
    const tid = k?.terminalId
    if (!k || !tid || !this.#o.typist || k.summary.control !== "types") return { ok: false, why: "not_controllable", howAtTerminal: AT_TERMINAL }
    const screen = () => this.#o.terminals?.list().find((t) => t.terminalId === tid)?.screen.kind
    // Right after a start of the server the screen isn't read yet.
    const showing = screen() === "box" ? undefined : await this.#drawn(tid)
    if (!showing || this.stands(ask.id) !== "yes") {
      // The box is back, so it was answered there. Behind another dialog, or on a screen that can't be read, it may still wait.
      return screen() === "box" ? { ok: false, why: "already" } : { ok: false, why: "not_controllable", howAtTerminal: AT_TERMINAL }
    }
    const done = await this.#pressOn(k.id, tid, showing.id, reply)
    // The dialog takes no words: they follow as a message.
    if (done.ok && reply.kind === "refuse" && reply.note !== undefined && reply.note.trim() !== "") void this.#o.say(k.id, reply.note)
    return done
  }

  /**
   * The gate's question stands only in Claude Code's own dialog, which names the call by the tool and its few words. It is answered there when that
   * very dialog shows and no other open question of the gate's has the same name; else it is answered at the terminal.
   */
  async pressOutside(ask: Ask, label: string, reply: AskReply): Promise<DeliverResult> {
    const atTerminal: DeliverResult = { ok: false, why: "not_controllable", howAtTerminal: AT_TERMINAL }
    const k = this.#o.sessions.get(ask.sessionId)
    const tid = k?.terminalId
    if (!k || !tid || !this.#o.typist || k.summary.control !== "types") return atTerminal
    const showing = await this.#drawn(tid)
    const alike = this.#o.asks.of(ask.sessionId).filter((a) => a.match?.words === label)
    if (label.endsWith("()") || alike.length !== 1 || showing?.menu.which !== "permission" || !onOneLine(showing.menu.question).includes(onOneLine(label))) return atTerminal
    return this.#pressOn(k.id, tid, showing.id, reply)
  }

  /** Whether this dialog is the gate's question: by the words it always begins with, also after a restart, or by the name of an open one. */
  #isGates(sessionId: string, showing: Showing): boolean {
    if (showing.menu.which !== "permission") return false
    const words = onOneLine(showing.menu.question)
    return words.includes(onOneLine(OUTSIDE_BEGINS)) || this.#o.asks.of(sessionId).some((a) => a.ask.kind === "outside" && words.includes(onOneLine(a.match?.words ?? OUTSIDE_BEGINS)))
  }

  async #pressOn(sessionId: string, terminalId: string, showingId: string, reply: AskReply): Promise<DeliverResult> {
    const showing = this.#showing(terminalId)
    if (!showing || showing.id !== showingId) return { ok: false, why: "already" }
    const labels = showing.menu.options.map((o) => o.label)
    let index = -1
    if (reply.kind === "allow_once" || reply.kind === "allow_lookups") index = labels.findIndex((l) => /^Yes\b/.test(l) && !/don.t ask again|always/i.test(l))
    else if (reply.kind === "refuse") index = labels.findLastIndex((l) => /^No\b/.test(l))
    if (index < 0 || !this.#o.typist) return { ok: false, why: "not_controllable", howAtTerminal: AT_TERMINAL }
    const r = await this.#o.typist.press(sessionId, terminalId, showingId, { kind: "pick", index })
    return cameOfPress(r)
  }

  // ---- menu.choose

  async choose(req: RequestOf<"menu.choose">, who: { deviceId: string; deviceName: string }): Promise<Reply<"menu.choose">> {
    const r = whichSession(this.#o.sessions, this.#o.clock, req.sessionId, { followCleared: false })
    if (r.kind !== "here") return whyNotHere(r)
    const k = r.known
    const menu = menuShownBy(k)
    if (req.press.kind === "allow" || (menu?.kind === "allow_blocked" && menu.showingId === req.showingId)) return this.#allow(req, req.press, k)
    const changed = { refused: { cause: "menu_changed" as const, says: MENU_GONE, retry: "no" as const } }
    // A wait that can't be read has nothing to press.
    if (req.showingId.startsWith("unreadable-")) return changed
    if (menu?.kind !== "choices" || menu.showingId !== req.showingId) return changed
    const tid = k.terminalId
    if (!tid || !this.#o.typist || k.summary.control !== "types") {
      return { refused: { cause: "not_controllable", says: "This session's menu can only be answered at its terminal.", retry: "no", howAtTerminal: CHOOSE_AT_TERMINAL } }
    }
    const showing = this.#showing(tid)
    if (showing?.id === req.showingId && this.#isGates(k.id, showing)) {
      return { refused: { cause: "not_controllable", says: IS_AN_ASK, retry: "no", howAtTerminal: AT_TERMINAL } }
    }
    const askId = this.screenAskOn(tid, req.showingId)
    const pressed = showing?.id === req.showingId ? showing.menu.options[pressIndex(req.press) ?? -1]?.label : undefined
    if (askId) this.#pressing.add(askId)
    let out: Outcome
    try {
      out = await this.#o.typist.press(k.id, tid, req.showingId, req.press)
    } finally {
      if (askId) this.#pressing.delete(askId)
    }
    if (out.outcome === "not_done") {
      if (out.why === "menu_changed" || out.why === "stale" || out.why === "busy") return changed
      if (out.why === "gone") return whyNotHere({ kind: "gone" })
      if (out.why === "invalid" || out.why === "not_offered") return { refused: { cause: "invalid", says: "That choice isn't on this menu.", retry: "no", field: "press" } }
      return { refused: { cause: "not_controllable", says: "The terminal's screen can't be read well enough to press.", retry: "no", howAtTerminal: CHOOSE_AT_TERMINAL } }
    }
    this.#o.log({ event: "menu_pressed", kind: req.press.kind, outcome: out.outcome })
    // A press on a dialog that was a screen ask settles it, by this device.
    if (askId && pressed !== undefined && req.press.kind === "pick") {
      const outcome = /^No\b/.test(pressed) ? "refused" : /don.t ask again|always/i.test(pressed) ? "allowed_always" : "allowed_once"
      this.#o.asks.settle(askId, outcome, { by: "device", ...who })
    } else if (askId && this.#screenAsks.get(tid)?.askId === askId && this.#showing(tid)?.id !== req.showingId) {
      this.#screenAsks.delete(tid)
      this.#o.asks.settle(askId, "gone", { by: "computer" })
    }
    return { ok: { done: true, already: false } }
  }

  /**
   * The prompt after a turn that offers to allow what was blocked (TS-25, TS-48): only the very prompt the person read, by its
   * showing and by the digest of its words, and only a choice it offers. What was blocked is never logged.
   */
  async #allow(req: RequestOf<"menu.choose">, press: MenuPress, k: Known): Promise<Reply<"menu.choose">> {
    const gone = (): Reply<"menu.choose"> => {
      const now = menuShownBy(this.#o.sessions.get(k.id))
      const another = now?.kind === "allow_blocked" && (now.showingId !== req.showingId || (press.kind === "allow" && now.digest !== press.digest))
      const says = another ? BLOCKED_CHANGED : MENU_GONE
      return { refused: { cause: "menu_changed", says, retry: "no" } }
    }
    const invalid: Reply<"menu.choose"> = { refused: { cause: "invalid", says: "That choice isn't on this menu.", retry: "no", field: "press" } }
    const menu = menuShownBy(k)
    if (!menu || menu.showingId !== req.showingId || menu.kind === "unreadable") return gone()
    if (menu.kind !== "allow_blocked" || press.kind !== "allow") return invalid
    if (press.digest !== menu.digest || !menu.choices.includes(press.choice)) return gone()
    const howAtTerminal = CHOOSE_AT_TERMINAL
    const tid = k.terminalId
    if (!tid || !this.#o.typist || k.summary.control !== "types") {
      return { refused: { cause: "not_controllable", says: "This session's prompt can only be answered at its terminal.", retry: "no", howAtTerminal } }
    }
    const out = await this.#o.typist.press(k.id, tid, req.showingId, press)
    this.#o.log({ event: "menu_pressed", kind: press.kind, outcome: out.outcome })
    if (out.outcome === "done") return { ok: { done: true, already: false } }
    if (out.outcome === "not_known") {
      return { refused: { cause: "not_controllable", says: "The keys went in, but the prompt is still there.", retry: "no", howAtTerminal } }
    }
    if (out.why === "gone") return whyNotHere({ kind: "gone" })
    if (out.why === "invalid" || out.why === "not_offered") return invalid
    if (out.why === "not_controllable") {
      return { refused: { cause: "not_controllable", says: "The terminal's screen can't be read well enough to press.", retry: "no", howAtTerminal } }
    }
    return gone()
  }
}

/** A session's menu, of a kind this server puts there itself. */
function menuShownBy(k: Known | undefined): TerminalMenu | undefined {
  return k?.summary.menu as TerminalMenu | undefined
}

function pressIndex(p: MenuPress): number | undefined {
  return p.kind === "pick" || p.kind === "toggle" ? p.index : undefined
}

function cameOfPress(r: Outcome): DeliverResult {
  if (r.outcome === "done") return { ok: true }
  // Keys went in; what came of them couldn't be seen. The press was the person's: it counts.
  if (r.outcome === "not_known") return { ok: true }
  if (r.why === "menu_changed" || r.why === "stale") return { ok: false, why: "already" }
  if (r.why === "gone") return { ok: false, why: "gone" }
  return { ok: false, why: "not_controllable", howAtTerminal: AT_TERMINAL }
}
