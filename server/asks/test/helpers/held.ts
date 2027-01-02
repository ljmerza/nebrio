/** A real berth with the made-up agent in it, and the test's line to that agent. */
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { agentEnv, launchBerth } from "../../../terminals/src/berth/launch.ts"
import type { Menu } from "./drawn-agent.ts"

const AGENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "drawn-agent.ts")
export const COLS = 110

export class Drawn {
  readonly events: Record<string, any>[] = []
  readonly #server: net.Server
  #socket: net.Socket | undefined
  readonly #waiters = new Set<() => void>()
  readonly socketPath: string

  constructor(dir: string) {
    this.socketPath = path.join(dir, "ctl")
    this.#server = net.createServer((s) => {
      this.#socket = s
      let came = ""
      s.on("error", () => {})
      s.on("data", (d) => {
        came += d.toString("utf8")
        for (let i = came.indexOf("\n"); i >= 0; i = came.indexOf("\n")) {
          this.events.push(JSON.parse(came.slice(0, i)))
          came = came.slice(i + 1)
        }
        for (const w of [...this.#waiters]) w()
      })
    })
  }
  listen(): Promise<void> {
    return new Promise((resolve) => this.#server.listen(this.socketPath, resolve))
  }
  send(c: { do: "words"; text: string } | { do: "work"; on: boolean } | { do: "menu"; menu: Menu } | { do: "close" }): void {
    this.#socket!.write(JSON.stringify(c) + "\n")
  }
  async waitFor(test: (e: Record<string, any>) => boolean, ms = 30_000): Promise<Record<string, any>> {
    const end = Date.now() + ms
    for (;;) {
      const e = this.events.find(test)
      if (e) return e
      const left = end - Date.now()
      if (left <= 0) throw new Error(`the made-up agent didn't report it in time: ${JSON.stringify(this.events).slice(0, 400)}`)
      await new Promise<void>((resolve) => {
        const go = () => {
          clearTimeout(t)
          this.#waiters.delete(go)
          resolve()
        }
        const t = setTimeout(go, left)
        this.#waiters.add(go)
      })
    }
  }
  /** How often it was given these words as the person's: sent, or in its own queue. */
  timesSaid(words: string): number {
    return this.events.filter((e) => e.sent?.trim() === words.trim() || e.queued?.trim() === words.trim()).length
  }
  close(): void {
    this.#socket?.destroy()
    this.#server.close()
  }
}

/** Starts it, and says how to end it with its berth. */
export async function startDrawn(dir: string): Promise<{ drawn: Drawn; terminalId: string; pid: number; end(): Promise<void> }> {
  const drawn = new Drawn(dir)
  await drawn.listen()
  const hello = await launchBerth(dir, {
    agent: "claude_code", program: process.execPath, args: [AGENT], folder: dir, env: agentEnv({ PATH: process.env.PATH ?? "", TERM: "xterm-256color" }, { FAKE_CONTROL: drawn.socketPath }),
    cols: COLS, rows: 30, lingerMs: 100, killAfterMs: 300,
  })
  const { pid } = await drawn.waitFor((e) => e.ready === true, 30_000)
  return {
    drawn, terminalId: hello.id, pid,
    async end() {
      drawn.close()
      try {
        process.kill(pid, "SIGKILL")
      } catch {
        // It has ended.
      }
    },
  }
}

export const permission = (command: string): Menu => ({ rows: [" Bash command", "", `   ${command}`, "", " Do you want to proceed?"], options: ["Yes", "No"], footer: "Esc to cancel" })
/** The dialog of the gate's question (recorded on 2.1.357). */
export const agentDialog = (label: string, says: string): Menu => ({
  rows: [" Tool use", " │ Launch a new agent", "╌".repeat(COLS), ` ${label}`, "╌".repeat(COLS), " │ Hook PreToolUse:Agent requires confirmation for this tool:", ...(says.match(/.{1,100}/g) ?? []).map((l) => ` │ ${l}`), " Do you want to proceed?"],
  options: ["Yes", "No"], footer: "tab to amend · esc to cancel",
})
export const question = (title: string, options: string[], cursor = 0): Menu => ({ rows: [` ${title}`, ""], options, cursor })
