/**
 * The fake Codex's window. Of the real one only this is recorded: the trust question's
 * words and its cursor mark `›`, the word `Working` while it works, a title that shows working and waiting, and that
 * messages from elsewhere appear live. **Everything else drawn here is made up**, so nothing may be measured by it.
 */
import { Keys, type Key } from "../keys.ts"
import type { CodexClient, Told } from "./client.ts"

export const trustScreen = (folder: string, on: number): string[] => [`> You are in ${folder}`, "", "  Trust this folder?", "", ...["Trust and continue", "Quit"].map((w, i) => `${i === on ? "›" : " "} ${i + 1}. ${w}`)]

const SPINS = ["⠋", "⠙", "⠹", "⠸"]

interface Screen { columns?: number; rows?: number; write(t: string): unknown }
interface Menu { rows: string[]; on: number; n?: number; pick: (n: number | undefined) => void; ask?: number | string }

export class CodexScreen {
  threadId = ""
  name = ""
  readonly #folder: string
  readonly #out: Screen
  readonly #keys: Keys
  readonly #seen: string[] = []
  #client: CodexClient | undefined
  #turn: string | undefined
  #busy = false
  #frame = 0
  #box = ""
  #menu: Menu | undefined
  readonly #later: Menu[] = []
  readonly #changes = new Map<string, any>()
  onQuit: () => void = () => {}

  constructor(o: { folder: string; out: Screen }) {
    this.#folder = o.folder
    this.#out = o.out
    this.#keys = new Keys((k) => this.#key(k))
    this.#out.write("\u001b[?1049h\u001b[?2004h\u001b[?1004h\u001b[?25l")
    setInterval(() => this.#busy && (this.#frame++, this.draw()), 120).unref()
  }
  close(): void {
    this.#out.write("\u001b[?2004l\u001b[?1004l\u001b[?25h\u001b[?1049l")
  }
  take(data: string): void {
    this.#keys.take(data)
  }
  draw(): void {
    if (!this.#menu && !this.#client) return // nothing yet: the trust question is settled first
    const [w, h] = [this.#out.columns ?? 80, this.#out.rows ?? 24]
    const project = this.#folder.split("/").at(-1)
    const title = [this.#menu?.ask !== undefined ? "Action required" : this.#busy ? SPINS[this.#frame % SPINS.length] : "", this.name, project].filter(Boolean).join(" ")
    const rows = this.#menu && this.#menu.ask === undefined && !this.#client ? this.#menu.rows : ["Codex (made up)", "", ...this.#seen, "", ...(this.#menu ? this.#menu.rows : [...(this.#busy ? ["• Working", ""] : []), `› ${this.#box}`])]
    this.#out.write(`\u001b]0;${title}\u0007\u001b[H${rows.slice(-h).map((r) => r.slice(0, w) + "\u001b[K").join("\r\n")}\u001b[J`)
  }
  /** The trust question; true: go on. */
  trust(): Promise<boolean> {
    return new Promise((done) => this.#choose({ on: 0, rows: [], pick: (n) => done(n === 0) }, (on) => trustScreen(this.#folder, on), 2))
  }
  #choose(m: Menu, draw: (on: number) => string[], n: number): void {
    const menu = Object.defineProperty(m, "rows", { get: () => draw(menu.on) }) as Menu
    menu.n = n
    if (this.#menu) this.#later.push(menu)
    else this.#menu = menu
    this.draw()
  }
  #settle(n: number | undefined, menu = this.#menu): void {
    if (menu === this.#menu) this.#menu = this.#later.shift()
    else this.#later.splice(this.#later.indexOf(menu!), 1)
    this.draw()
    menu?.pick(n)
  }

  /** Shows a thread and follows it. */
  async show(client: CodexClient, start: "fork" | "resume" | "start", o: { cwd: string; id?: string; prompt?: string; params?: Record<string, unknown> }): Promise<void> {
    this.#client = client
    client.on((t) => this.#told(t))
    await client.hello("codex-tui")
    // A temporary thread for a title comes first; it isn't a conversation, and is left again.
    const temporary = await client.ask("thread/start", { cwd: o.cwd, sandbox: "read-only" }, "temporary-1")
    await client.ask("thread/unsubscribe", { threadId: temporary.thread.id }, "temporary-2")
    const got = start === "start" ? await client.ask("thread/start", { cwd: o.cwd, ...o.params }, "startup-thread-start-1") : await client.ask(`thread/${start}`, { threadId: o.id }, `${start}-1`)
    this.threadId = got.thread.id
    this.name = got.thread.name ?? ""
    for (const turn of got.thread.turns ?? []) for (const item of turn.items) this.#item(item)
    this.#busy = got.thread.status.type === "active"
    this.draw()
    if (o.prompt) await this.#send(o.prompt)
  }
  async #send(words: string): Promise<void> {
    try {
      const { turn } = await this.#client!.ask("turn/start", { threadId: this.threadId, input: [{ type: "text", text: words, text_elements: [] }] })
      this.#turn = turn.id
    } catch (e) {
      this.#seen.push(`■ ${(e as Error).message}`)
      this.draw()
    }
  }
  #item(i: any): void {
    if (i.type === "userMessage") this.#seen.push("", `› ${i.content.map((c: any) => c.text ?? c.path ?? "").join("")}`)
    else if (i.type === "agentMessage") this.#seen.push("", ...`• ${i.text}`.split("\n"))
    else if (i.type === "commandExecution") this.#seen.push("", `• Ran ${i.commandActions[0].command}${i.status === "declined" ? " (declined)" : ""}`)
    else if (i.type === "fileChange") this.#seen.push("", ...i.changes.map((c: any) => `• Edited ${c.path}${i.status === "declined" ? " (declined)" : ""}`))
    else if (i.type === "plan") this.#seen.push("", ...i.text.split("\n"))
    else if (i.type === "mcpToolCall") this.#seen.push("", `• Called ${i.server}.${i.tool}`)
  }
  #told({ id, method, params: p }: Told): void {
    if (p.threadId !== this.threadId) return
    if (method === "thread/status/changed") this.#busy = p.status.type === "active"
    else if (method === "thread/name/updated") this.name = p.threadName ?? ""
    else if (method === "turn/started") this.#turn = p.turn.id
    else if (method === "item/started") this.#changes.set(p.item.id, p.item)
    else if (method === "item/completed") this.#item(p.item)
    else if (method === "turn/completed" && p.turn.error) this.#seen.push("", `■ ${p.turn.error.message}`)
    else if (method === "serverRequest/resolved") {
      const m = [this.#menu, ...this.#later].find((x) => x?.ask === p.requestId)
      if (m) {
        m.pick = () => {}
        this.#settle(undefined, m)
      }
    } else if (id !== undefined) this.#asked(id, method, p)
    this.draw()
  }
  #asked(id: number | string, method: string, p: any): void {
    const list = (title: string[], rows: string[], pick: (n: number | undefined) => void) => this.#choose({ on: 0, rows: [], ask: id, pick }, (on) => [...title, "", ...rows.map((r, i) => `${i === on ? "›" : " "} ${i + 1}. ${r}`)], rows.length)
    const decide = (title: string[]) => list(title, ["Yes", "Yes, for this session", "No"], (n) => this.#client!.answer(id, { decision: n === 0 ? "accept" : n === 1 ? "acceptForSession" : n === 2 ? "decline" : "cancel" }))
    if (method === "item/commandExecution/requestApproval") decide(["  Run this command?", ...(p.reason ? [`  ${p.reason}`] : []), "", `  $ ${p.commandActions?.[0].command ?? p.command}`])
    else if (method === "item/fileChange/requestApproval") decide(["  Make these changes?", "", ...(this.#changes.get(p.itemId)?.changes ?? []).map((c: any) => `  ${c.path}`)])
    else if (method === "item/permissions/requestApproval") list(["  Allow more for this turn?", ...(p.reason ? [`  ${p.reason}`] : [])], ["Yes", "No"], (n) => this.#client!.answer(id, { permissions: n === 0 ? Object.fromEntries(Object.entries(p.permissions).filter(([, v]) => v)) : {}, scope: "turn" }))
    else if (method === "item/tool/requestUserInput") {
      const answers: Record<string, { answers: string[] }> = {}
      const page = (at: number) => {
        const q = p.questions[at]
        if (!q) return this.#client!.answer(id, { answers })
        list([`  ${q.question}`], q.options.map((o: any) => o.label), (n) => {
          answers[q.id] = { answers: n === undefined ? [] : [q.options[n].label] }
          page(at + 1)
        })
      }
      page(0)
    }
  }

  #key(k: Key): void {
    const m = this.#menu as (Menu & { n: number }) | undefined
    if (m) {
      if (k.key === "up") m.on = (m.on + m.n - 1) % m.n
      else if (k.key === "down") m.on = (m.on + 1) % m.n
      else if (k.key === "enter") return this.#settle(m.on)
      else if (k.key === "text" && Number(k.text) >= 1 && Number(k.text) <= m.n) return this.#settle(Number(k.text) - 1)
      else if (k.key === "escape" || k.key === "ctrl-c") return this.#settle(undefined)
      return this.draw()
    }
    if (!this.#client) return
    if (k.key === "text" || k.key === "paste") this.#box += k.text
    else if (k.key === "backspace") this.#box = [...this.#box].slice(0, -1).join("")
    else if (k.key === "enter" && this.#box.trim()) {
      const words = this.#box
      this.#box = ""
      void this.#send(words)
    } else if ((k.key === "escape" || k.key === "ctrl-c") && this.#busy && this.#turn) void this.#client.ask("turn/interrupt", { threadId: this.threadId, turnId: this.#turn }).catch(() => {})
    else if (k.key === "ctrl-c") {
      if (!this.#box) return this.onQuit()
      this.#box = ""
    }
    this.draw()
  }
}
