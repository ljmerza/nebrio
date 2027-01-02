/** The far end of the stand-in Claude Code: what each says it was given and did, and what each is told to do. */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { TerminalsServer } from "../../../terminals/src/index.ts"
import type { Computer, ProcessInfo } from "../../../sessions/src/index.ts"
import { until } from "./helpers.ts"

export const STANDIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "claude-standin.ts")
export type Said = Record<string, any> & { pid: number }

export class Control {
  said: Said[] = []
  readonly socketPath: string
  readonly #socks = new Map<number, net.Socket>()
  readonly #server: net.Server

  constructor(dir: string) {
    this.socketPath = path.join(dir, "c")
    fs.rmSync(this.socketPath, { force: true })
    this.#server = net.createServer((s) => {
      let buf = ""
      s.on("data", (d) => {
        buf += d.toString("utf8")
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          if (!line.trim()) continue
          const e = JSON.parse(line) as Said
          this.#socks.set(e.pid, s)
          this.said.push(e)
        }
      })
      s.on("error", () => {})
    }).listen(this.socketPath)
  }

  tell(pid: number, o: object): void {
    const s = this.#socks.get(pid)
    if (!s) throw new Error(`no stand-in ${pid}`)
    s.write(`${JSON.stringify(o)}\n`)
  }
  heard(what: string, from = 0): Said[] {
    return this.said.slice(from).filter((e) => what in e)
  }
  /** The first that says `what`, after `from` of them, and that `also` takes. */
  waitFor(what: string, also: (e: Said) => boolean = () => true, from = 0): Promise<Said> {
    return until(() => this.heard(what, from).find(also), `a stand-in to say "${what}"`)
  }
  close(): void {
    for (const s of this.#socks.values()) s.destroy()
    this.#server.close()
  }
}

/** The computer's process list: the held terminals' own agents, named as what they stand for, and those a test puts beside them. */
export function standinsOf(terminals: () => TerminalsServer, besides: readonly ProcessInfo[]): Computer {
  return {
    async processes() {
      const out: ProcessInfo[] = [...besides]
      for (const h of terminals().list()) {
        if (!h.pid || h.ended) continue
        try {
          const cmd = fs.readFileSync(`/proc/${h.pid}/cmdline`, "utf8").split("\0").filter((x) => x !== "")
          const stat = fs.readFileSync(`/proc/${h.pid}/stat`, "utf8")
          const i = cmd.indexOf(STANDIN)
          const inside = fs.readFileSync(`/proc/${h.pid}/environ`, "utf8").includes("STANDIN_INSIDE=1")
          out.push({ pid: h.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]!, argv: i < 0 ? cmd : inside ? ["docker", "run"] : ["claude", ...cmd.slice(i + 1)], cwd: fs.readlinkSync(`/proc/${h.pid}/cwd`) })
        } catch {
          /* gone */
        }
      }
      return out
    },
    bootId: async () => "a-boot",
  }
}
