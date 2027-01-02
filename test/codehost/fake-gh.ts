/**
 * Fakes of the two programs that open a pull request: `gh` and `glab`, given by their paths. Each leaves a mark, keeps
 * what it was told (its words and its standard input) and answers from the pull requests it "opened" before.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { writeProgram } from "../folder.ts"
import { marksIn, type Mark } from "../marks.ts"
import { Gates } from "../agents/gates.ts"

export interface PullRequest { repo: string; head: string; base: string; title: string; body: string; url: string }
/** What `create` does: opens it; fails without having opened it; opens it and fails all the same; or waits at the gate `create` first. */
export type How = "fails" | "opens" | "opens, then fails" | "waits, then opens"
export interface PullRequestSettings { folder: string; program: "gh" | "glab"; host: string }

export class FakePullRequests {
  readonly path: string
  readonly folder: string
  readonly gates: Gates
  readonly #program: string
  constructor(where: string, program: "gh" | "glab" = "gh", host = program === "gh" ? "github.com" : "gitlab.com") {
    this.#program = program
    this.folder = join(where, `fake-${program}-folder`)
    mkdirSync(this.folder, { recursive: true })
    this.gates = new Gates(join(this.folder, "gates"))
    this.path = writeProgram(where, `fake-${program}`, fileURLToPath(new URL("gh-program.ts", import.meta.url)), { folder: this.folder, program, host } satisfies PullRequestSettings)
  }
  /** For all from now on. `says`: what it prints as its error. */
  does(how: How, says = "gh: the code host sent a 500"): this {
    writeFileSync(join(this.folder, "how.json"), JSON.stringify({ how, says }))
    return this
  }
  get opened(): PullRequest[] {
    const at = join(this.folder, "opened.json")
    return existsSync(at) ? JSON.parse(readFileSync(at, "utf8")) : []
  }
  get marks(): Mark[] {
    return marksIn(this.folder, this.#program)
  }
}
