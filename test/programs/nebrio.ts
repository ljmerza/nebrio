/**
 * A stand-in for the command `nebrio`, for the scripts and the go-betweens of fake agents: `nebrio work` (P §11.18), which
 * announces work to books of its own instead of to a server, and `nebrio isolated`, which prints what the test wrote down.
 *
 * Whose work it is, it tells by `NEBRIO_SESSION_KEY` alone, as for a script that let go: going up the processes is the real
 * one's to do. `CLAUDE_CODE_SESSION_ID` is no proof there and none here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Gates } from "../agents/gates.ts"
import { SAMPLES } from "../contract.ts"
import { writeProgram } from "../folder.ts"
import { marksIn, type Mark } from "../marks.ts"

export interface NebrioPlay {
  /** Which session a key stands for. */
  sessions?: Record<string, string>
  /** No server answers. */
  down?: boolean
  /** What `isolated <args>` says. Called again with the same words it says the next one of them, and the last from then on. */
  isolated?: { args: string[]; says: string; exitCode?: number; until?: string }[]
}
export interface Work {
  workId: string
  sessionId: string
  name: string
  /** The process it lives as long as: the one that called, or the one named. */
  pid: number
  at: number
  /** The words said last, and when. */
  said?: { words?: string; done?: number; of?: number; at: number }
  /** What was said less than a second after the last. */
  passedOver: number
  ended?: { how: "done" | "failed" | "stopped"; words?: string; at: number }
}
/** In the order they were begun. `told`: how often each of the `isolated` commands was called. */
export interface Books { work: Work[]; told: Record<string, number> }

const REFUSALS = { no_session: "no-session", not_found: "not-found-work", too_many: "too-many-announced", server_not_running: "server-not-running" }
export type Refusals = Record<keyof typeof REFUSALS, { cause: string; says: string; exitCode: number }>
export interface NebrioSettings { folder: string; refusals: Refusals }

export class FakeNebrio {
  readonly path: string
  readonly folder: string
  readonly gates: Gates

  constructor(where: string, play: NebrioPlay = {}) {
    this.folder = join(where, "fake-nebrio-folder")
    mkdirSync(this.folder, { recursive: true })
    this.gates = new Gates(join(this.folder, "gates"))
    this.play(play)
    const refusals = Object.fromEntries(Object.entries(REFUSALS).map(([cause, sample]) => [cause, JSON.parse(readFileSync(`${SAMPLES}cli.refused~${sample}.json`, "utf8"))])) as Refusals
    this.path = writeProgram(where, "fake-nebrio", fileURLToPath(new URL("nebrio-program.ts", import.meta.url)), { folder: this.folder, refusals } satisfies NebrioSettings)
  }
  play(play: NebrioPlay): void {
    writeFileSync(join(this.folder, "play.json"), JSON.stringify(play))
  }
  get marks(): Mark[] {
    return marksIn(this.folder, "nebrio")
  }
  get books(): Books {
    const at = join(this.folder, "books.json")
    return existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : { work: [], told: {} }
  }
}
