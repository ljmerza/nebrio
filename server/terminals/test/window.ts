/**
 * A person's terminal window: a real pseudo-terminal whose every byte is kept, drawn on a headless xterm that answers the
 * program's questions as a real terminal does; and a real interactive bash in one, with a PATH that holds nothing at all (so that no agent
 * that may be installed on this computer can ever be found by a test).
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import pty from "node-pty"
import xtermHeadless from "@xterm/headless"
import { gridFromTerminal, lines } from "../src/screen/grid.ts"
import { SIZE_START } from "../src/numbers.ts"
import { until } from "./helpers.ts"

const { Terminal } = xtermHeadless
const HERE = path.dirname(fileURLToPath(import.meta.url))

export class Window {
  readonly p: pty.IPty
  readonly term: InstanceType<typeof Terminal>
  bytes: Buffer = Buffer.alloc(0)
  readonly exit: Promise<{ exitCode: number; signal?: number }>
  closed = false

  constructor(file: string, args: string[], env: Record<string, string>, o: { cols?: number; rows?: number; cwd?: string } = {}) {
    const cols = o.cols ?? 100, rows = o.rows ?? SIZE_START.rows
    this.term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 1_000 })
    this.p = pty.spawn(file, args, { name: env.TERM ?? "xterm-256color", cols, rows, cwd: o.cwd ?? process.cwd(), env, encoding: null })
    this.p.onData((d) => {
      const b = d as unknown as Buffer
      this.bytes = Buffer.concat([this.bytes, b])
      this.term.write(b)
    })
    this.term.onData((d) => this.p.write(d))
    this.exit = new Promise((r) => this.p.onExit((e) => (this.closed = true, r(e))))
  }

  async text(): Promise<string> {
    await new Promise<void>((r) => this.term.write("", r))
    return lines(gridFromTerminal(this.term)).map((l) => l.text).join("\n")
  }

  type(s: string | Buffer): void {
    this.p.write(s as string)
  }

  resize(cols: number, rows: number): void {
    this.p.resize(cols, rows)
    this.term.resize(cols, rows)
  }

  async shows(re: RegExp, ms = 30_000): Promise<string> {
    let t = ""
    try {
      await until(async () => re.test((t = await this.text())), ms, `the window to show ${re}`)
    } catch (e) {
      throw new Error(`${(e as Error).message}; it shows:\n${t}\nlast bytes: ${JSON.stringify(this.bytes.subarray(-300).toString("latin1"))}`)
    }
    return t
  }

  /** What came since `from` (a `bytes.length` taken before). */
  since(from: number): Buffer {
    return this.bytes.subarray(from)
  }

  dispose(): void {
    try {
      if (!this.closed) this.p.kill()
    } catch {
      /* gone */
    }
    this.term.dispose()
  }
}

/** A person's own bash. Its PATH holds one empty folder; its home is the test's. */
export class Shell extends Window {
  #n = 0
  constructor(home: string, env: Record<string, string> = {}, o: { cols?: number; rows?: number; cwd?: string } = {}) {
    const bin = path.join(home, "empty-bin")
    fs.mkdirSync(bin, { recursive: true })
    super("/bin/bash", ["--norc", "--noprofile", "-i"], { HOME: home, PATH: bin, TERM: "xterm-256color", LANG: "C.UTF-8", PS1: "shell$ ", HISTFILE: "", ...env }, { cwd: home, ...o })
  }

  /** Types a command line and waits for its exit code. `during` runs while it goes on. */
  async run(line: string, during?: () => Promise<void>, ms = 30_000): Promise<number> {
    const n = ++this.#n
    this.type(`${line}; echo "[${n}:$?]"\r`)
    await during?.()
    const re = new RegExp(`\\[${n}:(\\d+)\\]`)
    await until(() => re.test(this.bytes.toString("latin1")), ms, `the end of: ${line}\n${JSON.stringify(this.bytes.subarray(-600).toString("latin1"))}`)
    return Number(re.exec(this.bytes.toString("latin1"))![1])
  }
}

/** The made-up program behind a file of its own, as an installed agent is. Never named as a real one. */
export function installed(dir: string, name = "agent-one", program = "plain-agent.ts", first = ""): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${path.join(HERE, program)}' ${first} "$@"\n`, { mode: 0o755 })
  return file
}
