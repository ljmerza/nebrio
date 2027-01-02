/** The fake Claude Code's window: draws the recorded screens and does with keys what the recorded program does. */
import { Keys, type Key } from "../keys.ts"
import type { Ask, Play } from "../play.ts"
import type { PermissionMode } from "./conversation.ts"
import * as S from "./screens.ts"
import type { ClaudeSession, Face } from "./session.ts"

/** Where it draws: this process's own terminal, or the windows attached to a job. */
export interface Window { cols: number; rows: number; write(text: string): void }

/** A paste is folded from so many lines, or so many characters in one line, on. */
const FOLD_LINES = 5
const FOLD_CHARACTERS = 1586
/** Two Ctrl+C within this end the program; the real limit wasn't measured, 600 ms always did. */
const TWICE_MS = 1000
const FRAME_MS = 120
const MODES: PermissionMode[] = ["default", "acceptEdits", "plan", "bypassPermissions", "auto"]

interface Dialog {
  rows(w: number): string[]
  key(k: Key): void
  shownAt: number
}

export class ClaudeTerminal implements Face {
  session!: ClaudeSession
  readonly #window: Window
  readonly #play: Play
  readonly #keys: Keys
  #entries: string[] = []
  #box = ""
  readonly #folds = new Map<string, string>()
  #pastes = 0
  #shell = false
  #verb: string | undefined
  #frame = 0
  #began = 0
  #ticking: NodeJS.Timeout | undefined
  #dialog: Dialog | undefined
  readonly #later: Dialog[] = []
  #lastCtrlC = 0
  #answered = false
  #ctrlX = false
  #replies = 0
  name: string | undefined
  modelName = "Opus 5.5"
  effort = "medium"
  mayBypass: boolean
  readonly #o: { version: string; billing: string }
  /** The person ends it. */
  onQuit: () => void = () => {}
  /** ← in the empty box: the list of agents. */
  onAgents: () => void = () => {}

  constructor(o: { window: Window; play: Play; version: string; billing?: string; name?: string; mayBypass?: boolean }) {
    this.#window = o.window
    this.#play = o.play
    this.#o = { version: o.version, billing: o.billing ?? "API Usage Billing" }
    this.name = o.name
    this.mayBypass = o.mayBypass ?? false
    this.#keys = new Keys((k) => this.#key(k))
  }

  // --- drawing -------------------------------------------------------------------------------------------------------

  open(): void {
    // Alternate screen, every mouse move, focus, SGR mouse, bracketed paste; then the question every terminal answers.
    this.#window.write("\u001b[?1049h\u001b[?1003h\u001b[?1006h\u001b[?1004h\u001b[?2004h\u001b[?25l\u001b[c")
    this.title()
    this.draw()
  }
  close(): void {
    clearInterval(this.#ticking)
    this.#window.write("\u001b[?2004l\u001b[?1004l\u001b[?1006l\u001b[?1003l\u001b[?25h\u001b[?1049l")
  }
  title(): void {
    this.#window.write(`\u001b]0;✳ ${this.name ?? "Claude Code"}\u0007`)
  }
  take(data: string): void {
    this.#keys.take(data)
  }

  draw(): void {
    if (!this.#dialog && !this.session) return // the box comes when everything before it is settled
    const { cols: w, rows: h, write } = this.#window
    let rows: string[]
    const seen = [...this.#banner(), ...this.#entries]
    if (this.#dialog) rows = [...seen, ...this.#dialog.rows(w)]
    else {
      const working = this.session?.working ?? false
      const waiting = this.session?.queue ?? []
      const box: S.Box = { words: this.#box, shell: this.#shell, ...(this.name ? { name: this.name } : {}) }
      if (!this.#box && waiting.length) box.placeholder = "Press up to edit queued messages"
      else if (!this.#box && !working && this.#replies >= 2 && this.#play.suggestion) box.suggestion = this.#play.suggestion
      const seconds = Math.floor((Date.now() - this.#began) / 1000)
      rows = [
        ...seen,
        ...waiting.flatMap((q) => S.queued(q.words)),
        ...(this.#verb ? ["", ...S.spinner(this.#frame, this.#verb, seconds >= 1 ? `${seconds}s · ↓ 160 tokens` : "")] : []),
        ...(/^\/\S*$/.test(this.#box) ? this.#commands() : S.effortRow(this.effort, w)),
        ...S.box(box, w),
        ...(this.#play.statusLine ?? []).map((l) => "  " + l),
        ...S.modeLine(this.session?.conversation.permissionMode ?? "default", { working: working && !waiting.length }),
      ]
    }
    const shown = rows.slice(-h).map((r) => (S.plain(r).length > w ? S.plain(r).slice(0, w) : r))
    write.call(this.#window, `\u001b[H${shown.map((r) => `\u001b[0m${r}\u001b[0m\u001b[K`).join("\r\n")}\u001b[J`)
  }
  #banner(): string[] {
    const c = this.session?.conversation
    return S.banner({ version: this.#o.version, model: this.modelName, billing: this.#o.billing, folder: c?.cwd ?? process.cwd() })
  }
  #commands(): string[] {
    const known = [{ name: "clear", what: "Start a new conversation" }, { name: "compact", what: "Shorten the conversation" }, { name: "status", what: "Show version, account, model, MCP servers, and setup warnings" }, { name: "statusline", what: "Set up the status line" }, { name: "stats", what: "Show usage statistics" }, ...(this.#play.skills ?? []).map((s) => ({ name: s.name, what: "A skill" }))]
    return S.commandList(known.filter((k) => k.name.startsWith(this.#box.slice(1))))
  }

  // --- what the session shows ----------------------------------------------------------------------------------------

  say(...rows: string[]): void {
    this.#entries.push(...rows)
    this.draw()
  }
  sent(words: string): void {
    this.say("", ...S.sent(words))
  }
  reply(words: string): void {
    this.#replies++
    this.say("", ...S.reply(words, this.#window.cols))
  }
  working(verb: string | undefined, more?: string): void {
    if (more === "keep") return
    if (verb && verb !== this.#verb) this.#began = Date.now()
    this.#verb = verb
    clearInterval(this.#ticking)
    if (verb)
      this.#ticking = setInterval(() => {
        this.#frame++
        if (!this.#dialog) this.draw()
      }, FRAME_MS).unref()
    this.draw()
  }
  changed(): void {
    this.draw()
  }
  putBack(words: string): void {
    this.#box = words
    this.draw()
  }
  get asking(): boolean {
    return this.#dialog !== undefined
  }

  // --- dialogs -------------------------------------------------------------------------------------------------------

  /**
   * Shows a dialog in the box's place until it is answered or `stop` closes it. Several come one after another. One that lingers has its answer at once,
   * and goes later.
   */
  #ask<T>(make: (done: (t: T) => void) => { rows(w: number): string[]; key(k: Key): void }, stop?: AbortSignal, lingersMs = 0): Promise<T> {
    return new Promise((done, fail) => {
      let gone = false
      const leave = () => {
        if (gone) return
        gone = true
        if (this.#dialog === dialog) this.#dialog = this.#later.shift()
        else this.#later.splice(this.#later.indexOf(dialog), 1)
        if (this.#dialog) this.#dialog.shownAt = Date.now()
        stop?.removeEventListener("abort", stopped)
        this.draw()
      }
      const stopped = () => {
        leave()
        void fail // who stopped it doesn't wait for an answer any more
      }
      const made = make((t) => {
        if (lingersMs > 0) {
          dialog.key = () => {}
          setTimeout(leave, lingersMs)
        } else leave()
        done(t)
      })
      const dialog: Dialog = { ...made, shownAt: Date.now() }
      if (this.#dialog) this.#later.push(dialog)
      else this.#dialog = dialog
      stop?.addEventListener("abort", stopped)
      this.draw()
    })
  }
  /** Rows to choose from: arrows and Enter, a digit where the dialog takes one, Esc for nothing. */
  choose(rows: (on: number, w: number) => string[], n: number, o: { digits?: boolean; across?: boolean; from?: number; keys?: (k: Key, on: number) => number | undefined; stop?: AbortSignal; lingersMs?: number } = {}): Promise<number | undefined> {
    let on = o.from ?? 0
    return this.#ask((done) => ({
      rows: (w) => rows(on, w),
      key: (k) => {
        const own = o.keys?.(k, on)
        if (own !== undefined) return done(own)
        if (k.key === (o.across ? "left" : "up")) on = Math.max(0, on - 1)
        else if (k.key === (o.across ? "right" : "down")) on = Math.min(n - 1, on + 1)
        else if (k.key === "enter") return done(on)
        else if (k.key === "escape" || k.key === "ctrl-c") return done(undefined)
        else if (o.digits && k.key === "text" && /^[1-9]$/.test(k.text) && Number(k.text) <= n) return done(Number(k.text) - 1)
        this.draw()
      },
    }), o.stop, o.lingersMs)
  }
  async anyKey(rows: (w: number) => string[]): Promise<void> {
    await this.#ask<void>((done) => ({ rows, key: () => done() }))
  }

  async permission(o: { tool: string; input: Record<string, unknown>; ask: Ask; from?: string }, stop: AbortSignal): Promise<{ yes: boolean; suggestion?: Record<string, unknown> }> {
    const offers = o.ask.offers ?? []
    const rows = ["Yes", ...offers.map((x) => x.row), "No"]
    const { tool, input } = o
    const command = tool === "Bash" ? String(input.command) : tool === "Edit" ? `${input.file_path}` : JSON.stringify(input)
    const got = await this.choose(
      (on, w) => tool === "Agent" ? S.helperPermission({ description: String(input.description ?? ""), ...(o.ask.reason ? { reason: o.ask.reason } : {}), rows, on }, w) : S.permission({ title: tool === "Bash" ? "Bash command" : tool === "Edit" ? "Edit file" : tool, ...(o.from ? { from: o.from } : {}), ...(this.#later.length ? { count: [1, this.#later.length + 1] as [number, number] } : {}), ...(typeof input.description === "string" ? { description: input.description } : {}), command, ...(o.ask.reason ? { reason: o.ask.reason } : {}), ...(o.ask.hint ? { hint: o.ask.hint } : {}), rows, on, ...(this.name ? { name: this.name } : {}) }, w),
      rows.length,
      { stop, lingersMs: this.#play.dialogsLinger ?? 0 },
    )
    if (got === undefined || got === rows.length - 1) return { yes: false }
    return got === 0 ? { yes: true } : { yes: true, suggestion: offers[got - 1].suggestion }
  }

  async plan(plan: string, stop: AbortSignal): Promise<{ yes: boolean }> {
    return { yes: (await this.choose((on, w) => S.planDialog({ plan, rows: ["Yes", "No"], on }, w), 2, { stop })) === 0 }
  }

  /** The form with one page for each question and, for more than one, a last page to send it. */
  questions(questions: S.Question[], stop: AbortSignal): Promise<Record<string, string> | undefined> {
    const look = this.#play.look ?? "from 2.1.339"
    const many = questions.length > 1
    let at = 0
    let on = 0
    const ticked = questions.map((q) => q.options.map(() => false))
    const typed = questions.map(() => "")
    const chosen = questions.map(() => "")
    const answered = () => questions.map((q, i) => (q.multiSelect ? ticked[i].includes(true) || typed[i] !== "" : chosen[i] !== ""))
    const words = (i: number) => (questions[i].multiSelect ? [...questions[i].options.filter((_o, k) => ticked[i][k]).map((o) => o.label), ...(typed[i] ? [typed[i]] : [])].join(", ") : chosen[i])
    return this.#ask((done) => {
      const send = () => done(Object.fromEntries(questions.flatMap((q, i) => (answered()[i] ? [[q.question, words(i)]] : []))))
      const go = (to: number) => {
        at = Math.max(0, Math.min(many ? questions.length : questions.length - 1, to))
        on = 0
      }
      const next = () => (many ? go(at + 1) : send())
      return {
        rows: (w) => (at === questions.length ? S.review({ questions, answered: answered(), answers: questions.map((_q, i) => words(i)), on, look }, w) : S.question({ questions, at, answered: answered(), ticked: ticked[at], typed: typed[at], on, look, ...(this.name ? { name: this.name } : {}) }, w)),
        key: (k) => {
          if (k.key === "escape" || k.key === "ctrl-c") return done(undefined)
          const q = questions[at]
          if (!q) {
            if (k.key === "up" || k.key === "down") on = 1 - on
            else if (k.key === "left") go(at - 1)
            else if (k.key === "enter") return on === 0 ? send() : done(undefined)
            return this.draw()
          }
          const n = q.options.length
          const last = n + (q.multiSelect ? 1 : 0) + (look === "to 2.1.337" ? 1 : 0)
          // The free-text row is a box as long as the cursor stands on it: arrows and space go into it.
          const inText = on === n
          if (k.key === "up") on = Math.max(0, on - 1)
          else if (k.key === "down") on = Math.min(last, on + 1)
          else if (inText && (k.key === "text" || k.key === "paste")) typed[at] += k.text
          else if (inText && k.key === "backspace") typed[at] = typed[at].slice(0, -1)
          else if (!inText && (k.key === "right" || (k.key === "tab" && look === "to 2.1.337"))) go(at + 1)
          else if (!inText && k.key === "left") go(at - 1)
          else if (on < n && q.multiSelect && (k.key === "enter" || (k.key === "text" && k.text === " "))) ticked[at][on] = !ticked[at][on]
          else if (k.key === "enter") {
            if (on < n) chosen[at] = q.options[on].label
            else if (inText) {
              if (!typed[at]) return
              if (!q.multiSelect) chosen[at] = typed[at]
            }
            if (!(inText && q.multiSelect)) next()
          }
          this.draw()
        },
      }
    }, stop)
  }

  // --- keys ----------------------------------------------------------------------------------------------------------

  #key(k: Key): void {
    if (k.key === "answer") {
      // One answer is expected. A second set is typing, as with several terminals at one program.
      if (!this.#answered) this.#answered = true
      else this.#type(k.text.replaceAll("\u001b", ""))
      return
    }
    if (k.key === "focus-in" || k.key === "focus-out" || k.key.startsWith("wheel") || k.key.startsWith("page") || k.key === "ctrl-end") return
    if (this.#dialog) {
      if (Date.now() - this.#dialog.shownAt < (this.#play.deafMs ?? 0)) return
      return this.#dialog.key(k)
    }
    const s = this.session
    if (this.#ctrlX) {
      this.#ctrlX = false
      if (k.key === "ctrl-s" && s.queue.length) {
        // What waits is sent now: the turn is stopped, and the queue starts the next.
        s.interrupt()
        return
      }
    }
    switch (k.key) {
      case "text":
        return this.#type(k.text)
      case "paste":
        return this.#paste(k.text)
      case "backspace": {
        const fold = [...this.#folds.keys()].find((f) => this.#box.endsWith(f))
        if (!this.#box && this.#shell) this.#shell = false
        this.#box = fold ? this.#box.slice(0, -fold.length) : [...this.#box].slice(0, -1).join("")
        return this.draw()
      }
      case "ctrl-u":
        this.#box = this.#box.includes("\n") ? this.#box.slice(0, this.#box.lastIndexOf("\n")) : ""
        return this.draw()
      case "enter":
        return this.#enter()
      case "escape":
        if (s.interrupt()) return
        if (s.callOff()) return
        return this.#queueBack()
      case "up":
        return this.#box ? undefined : this.#queueBack()
      case "ctrl-c": {
        if (s.interrupt()) return
        const now = Date.now()
        if (this.#box) this.#box = ""
        else if (now - this.#lastCtrlC < TWICE_MS) return this.onQuit()
        this.#lastCtrlC = now
        return this.draw()
      }
      case "shift-tab": {
        const round = MODES.filter((m) => m !== "bypassPermissions" || this.mayBypass)
        return s.setMode(round[(round.indexOf(s.conversation.permissionMode) + 1) % round.length])
      }
      case "ctrl-x":
        this.#ctrlX = true
        return
      case "left":
        return this.#box ? undefined : this.onAgents()
      case "ctrl-z":
        process.kill(process.pid, "SIGTSTP")
        return
      default:
    }
  }
  #type(text: string): void {
    if (!this.#box && !this.#shell && text.startsWith("!")) {
      this.#shell = true
      text = text.slice(1)
    }
    this.#box += text
    this.draw()
  }
  #paste(text: string): void {
    if (text.split("\n").length >= FOLD_LINES || text.length >= FOLD_CHARACTERS) {
      const fold = `[Pasted text #${++this.#pastes}]`
      this.#folds.set(fold, text)
      this.#box += fold
    } else this.#box += text
    this.draw()
  }
  #queueBack(): void {
    const words = this.session.queueBack()
    if (words === undefined) return
    this.#box = words
    this.draw()
  }
  #enter(): void {
    // A mention at the end has its list open, and Enter goes to that.
    if (/(^|\s)@("[^"]*"?|\S+)$/.test(this.#box)) {
      this.#box += " "
      return this.draw()
    }
    if (!this.#box.trim()) return
    let words = this.#box
    const alone = this.#folds.has(words)
    const command = words.startsWith("/")
    for (const [fold, text] of this.#folds) {
      if (!words.includes(fold)) continue
      const id = Math.floor(Math.random() * 65536).toString(16).padStart(4, "0")
      words = words.replace(fold, () => (command ? text : `\n\n<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">\n`))
    }
    if (!alone) words = words.trimEnd()
    this.#folds.clear()
    this.#box = ""
    const shell = this.#shell
    this.#shell = false
    this.draw()
    if (shell) return void this.onShell(words)
    void this.session.submit(words)
  }
  onShell: (command: string) => Promise<void> = async () => {}
}
