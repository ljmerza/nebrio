/**
 * Two berths of terminals for tests. `FakeBerth` holds no program at all: it writes down what is typed and shows the
 * screens a test wrote. `RealWindow` runs a program (a fake agent) in a real pseudo-terminal and reads its screen back.
 */
import { spawn, type IPty } from "node-pty"
import xterm from "@xterm/headless"
import { TERMINAL_START } from "../numbers.ts"

export interface Typed { data: string; at: number }

export class FakeBerth {
  /** Everything typed, write by write: gaps between keys can be looked at when the clock is the test's. */
  readonly typed: Typed[] = []
  readonly sizes: [number, number][] = []
  readonly #now: () => number
  readonly #answers: { when: string | RegExp; screen: string }[] = []
  readonly #data: ((d: string) => void)[] = []
  readonly #exit: ((e: { exitCode: number; signal: number }) => void)[] = []
  #screen: string
  #since = ""
  ended = false

  constructor(screen = "", now: () => number = Date.now) {
    this.#screen = screen
    this.#now = now
  }
  /** What stands on the screen now. */
  get screen(): string {
    return this.#screen
  }
  /** Shows another screen, as a program would by itself. */
  show(screen: string): void {
    this.#screen = screen
    for (const f of this.#data) f(`\u001b[2J\u001b[H${screen.replaceAll("\n", "\r\n")}`)
  }
  /** Once these keys were typed (since the last such answer), this screen comes. Taken in their order. */
  when(keys: string | RegExp, screen: string): this {
    this.#answers.push({ when: keys, screen })
    return this
  }
  write(data: string): void {
    if (this.ended) return
    this.typed.push({ data, at: this.#now() })
    this.#since += data
    const next = this.#answers[0]
    if (next && (typeof next.when === "string" ? this.#since.includes(next.when) : next.when.test(this.#since))) {
      this.#answers.shift()
      this.#since = ""
      this.show(next.screen)
    }
  }
  /** All that was typed, in one piece. */
  get keys(): string {
    return this.typed.map((t) => t.data).join("")
  }
  resize(cols: number, rows: number): void {
    if (this.ended) throw new Error("ioctl(2) failed, EBADF") // as a real one does after the end
    this.sizes.push([cols, rows])
  }
  onData(f: (d: string) => void): void {
    this.#data.push(f)
  }
  onExit(f: (e: { exitCode: number; signal: number }) => void): void {
    this.#exit.push(f)
  }
  /** The program in it ends. */
  end(exitCode = 0, signal = 0): void {
    if (this.ended) return
    this.ended = true
    for (const f of this.#exit) f({ exitCode, signal })
  }
  kill(): void {
    this.end(0, 1)
  }
}

export class RealWindow {
  readonly #pty: IPty
  readonly #term: InstanceType<typeof xterm.Terminal>
  readonly exited: Promise<{ exitCode: number; signal: number | undefined }>
  #ended = false
  /** Every byte that came out. */
  output = ""
  title = ""

  /** Without a size of its own it has the one the server's terminals start with. */
  constructor(program: string, args: string[], o: { cwd: string; env: Record<string, string>; cols?: number; rows?: number; answers?: boolean }) {
    const cols = o.cols ?? TERMINAL_START.cols
    const rows = o.rows ?? TERMINAL_START.rows
    this.#term = new xterm.Terminal({ cols, rows, allowProposedApi: true })
    this.#pty = spawn(program, args, { name: "xterm-256color", cols, rows, cwd: o.cwd, env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color", LANG: "C.UTF-8", ...o.env } })
    this.#pty.onData((d) => {
      this.output += d
      this.#term.write(d)
    })
    if (o.answers !== false) this.#term.onData((d) => this.#ended || this.#pty.write(d))
    this.#term.onTitleChange((t) => (this.title = t))
    this.exited = new Promise((done) => this.#pty.onExit((e) => ((this.#ended = true), done({ exitCode: e.exitCode, signal: e.signal }))))
  }
  get pid(): number {
    return this.#pty.pid
  }
  async screen(): Promise<string> {
    await new Promise<void>((done) => this.#term.write("", done))
    const b = this.#term.buffer.active
    return Array.from({ length: this.#term.rows }, (_, i) => b.getLine(b.baseY + i)?.translateToString(true) ?? "").join("\n").trimEnd()
  }
  /** The screen once it holds this; the test's own time limit ends a wait for what never comes. */
  async until(what: string | RegExp | ((screen: string) => boolean)): Promise<string> {
    const holds = typeof what === "function" ? what : (s: string) => (typeof what === "string" ? s.includes(what) : what.test(s))
    for (;;) {
      const s = await this.screen()
      if (holds(s)) return s
      if (this.#ended) throw new Error(`the program ended; its last screen:\n${s}`)
      await new Promise((d) => setTimeout(d, 5))
    }
  }
  type(data: string): void {
    this.#pty.write(data)
  }
  resize(cols: number, rows: number): void {
    this.#term.resize(cols, rows)
    this.#pty.resize(cols, rows)
  }
  end(signal?: string): void {
    if (!this.#ended) this.#pty.kill(signal)
  }
}
