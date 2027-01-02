/** What the installed fakes have in common: a folder of their own with the program, the play, the gates and the marks. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { writeProgram } from "../folder.ts"
import { marksIn, type Mark } from "../marks.ts"
import { Gates } from "./gates.ts"
import type { Play } from "./play.ts"

export class FakeAgent {
  /** The program's path: what a server under test is given as the agent's program. */
  readonly path: string
  readonly folder: string
  readonly gates: Gates
  readonly #program: string

  constructor(where: string, program: "claude" | "codex", play: Play) {
    this.#program = program
    this.folder = join(where, `fake-${program}-folder`)
    mkdirSync(this.folder, { recursive: true })
    this.gates = new Gates(join(this.folder, "gates"))
    this.play(play)
    this.path = writeProgram(where, `fake-${program}`, fileURLToPath(new URL(`${program}/program.ts`, import.meta.url)), { folder: this.folder, path: join(where, `fake-${program}`) })
  }
  /** Another play, for those started from now on. */
  play(play: Play): void {
    writeFileSync(join(this.folder, "play.json"), JSON.stringify(play))
  }
  /** Every time it was run, whatever for; empty when it never was. */
  get marks(): Mark[] {
    return marksIn(this.folder, this.#program)
  }
  /** What scripted commands were given on their standard input, oldest first. */
  get given(): { args: string[]; text: string }[] {
    return this.#lines("given.jsonl")
  }
  /** Codex only: every message its app server got, from whom and in which order. */
  get heard(): { connection: number; message: any }[] {
    return this.#lines("heard.jsonl")
  }
  #lines(file: string): any[] {
    const at = join(this.folder, file)
    return existsSync(at) ? readFileSync(at, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
  }
  open(gate: string): void {
    this.gates.open(gate)
  }
  /** Waits until the agent stands at a gate. */
  reached(gate: string, stop?: AbortSignal): Promise<void> {
    return this.gates.reached(gate, stop)
  }
}

export const installClaude = (where: string, play: Play = {}): FakeAgent => new FakeAgent(where, "claude", play)
export const installCodex = (where: string, play: Play = {}): FakeAgent => new FakeAgent(where, "codex", play)
