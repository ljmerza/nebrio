/**
 * Programs a server may find on a computer under the name `copilot`: GitHub's, by the ways it is installed, and others
 * that only have its name. Laid out in a throwaway home as it was recorded; each leaves a mark
 * when it is run, so that a test can show that one was judged by where it lies and what is in it, and never started.
 */
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { marksIn, type Mark } from "../marks.ts"

export type Way = "aws" | "brew" | "npm" | "script" | "somebody's script" | "vscode" | "vscode, older"
export interface CopilotPlay {
  version?: string
  /** The newest there is; `version` and `update` tell of it. */
  newest?: string
  /** No network: the look fails, with the exit codes that were seen. */
  offline?: boolean
  /** What an update does: puts the newest there; nothing; fails, though the next start runs the newest; or leaves somebody else's program in its place. */
  update?: "does nothing" | "fails after changing" | "leaves another program" | "works"
}
export interface CopilotSettings { folder: string; way: Way; file: string }

/** What tells a bare binary of GitHub's from others: both words are in the file. */
const GITHUBS = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2 COPILOT_CACHE_HOME"
const IN_FILE: Record<Way, string> = {
  npm: "", script: GITHUBS, brew: GITHUBS, vscode: "VSCODE_COPILOT_RUST_SHIM_V1", "vscode, older": "unset NODE_OPTIONS ELECTRON_RUN_AS_NODE=1 copilotCLIShim.js", aws: "aws/copilot-cli", "somebody's script": "mine",
}

export class FakeCopilot {
  /** What a person would type the name of: the file or link in a folder of the `PATH`. */
  readonly path: string
  /** Where that leads after all links. */
  readonly real: string
  readonly folder: string

  /** `home`: a made-up home; all of it lies below. */
  constructor(home: string, way: Way, play: CopilotPlay = {}) {
    const version = play.version ?? "1.0.128"
    const at = {
      npm: ["npm/bin/copilot", "npm/lib/node_modules/@github/copilot/npm-loader.js"],
      script: [".local/bin/copilot", ".local/bin/copilot"],
      brew: ["brew/bin/copilot", `brew/Caskroom/copilot-cli/${version}/copilot`],
      vscode: ["code/links/copilot", "code/bin/copilot-shim/copilot"],
      "vscode, older": [".config/Code/User/globalStorage/copilotCli/copilot", ".config/Code/User/globalStorage/copilotCli/copilot"],
      aws: ["aws/bin/copilot", "aws/bin/copilot"],
      "somebody's script": ["bin/copilot", "bin/copilot"],
    }[way]
    this.path = join(home, at[0])
    this.real = join(home, at[1])
    this.folder = join(home, `fake-copilot-${way.replaceAll(/\W+/g, "-")}`)
    for (const d of [this.folder, dirname(this.path), dirname(this.real)]) mkdirSync(d, { recursive: true })
    this.play(play)
    writeCopilot({ folder: this.folder, way, file: this.real })
    if (this.path !== this.real) symlinkSync(this.real, this.path)
    if (way === "npm") writeFileSync(join(dirname(this.real), "package.json"), JSON.stringify({ name: "@github/copilot", version }))
  }
  play(play: CopilotPlay): void {
    writeFileSync(join(this.folder, "play.json"), JSON.stringify(play))
  }
  get marks(): Mark[] {
    return marksIn(this.folder, "copilot")
  }
}
/** The program's file, with the words in it by which its kind is told. */
export function writeCopilot(s: CopilotSettings): void {
  const quoted = (x: string) => "'" + x.replaceAll("'", "'\\''") + "'"
  writeFileSync(s.file, `#!/bin/sh\n# ${IN_FILE[s.way]}\nexec ${quoted(process.execPath)} ${quoted(fileURLToPath(new URL("copilot-program.ts", import.meta.url)))} ${quoted(JSON.stringify(s))} "$@"\n`)
  chmodSync(s.file, 0o755)
}
