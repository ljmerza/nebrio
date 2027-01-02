/**
 * The shell line (DESIGN §9.2, SAFETY NS-7): a block between two marks at the end of `~/.bashrc` and `~/.zshrc` that sources one file of the
 * server's, by its whole path. The texts are the terminals' (`shellFile`, `shellBlock`); here they are put in once and taken out again. A block
 * somebody changed by hand is left alone, and said.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { blockStands, shellBlock, shellFile, withBlock, withoutBlock } from "../../terminals/src/index.ts"
import { forget, readInstalled, remember, writeWhole } from "./installed.ts"
import type { Whereabouts } from "./whereabouts.ts"

export interface ShellPlaces {
  home: string
  env: NodeJS.ProcessEnv
  lies: Pick<Whereabouts, "beside" | "berthSocket" | "state">
  /** Each agent as it was found; without one, its name isn't touched. */
  agents: { claude?: string; codex?: string }
  node?: string
  now: () => number
}

export const sourcedFile = (state: string): string => path.join(state, "shell", "claude-and-codex.sh")

/** The start files in question: those that are there, and the one of the owner's own shell. */
export function startFiles(home: string, env: NodeJS.ProcessEnv): string[] {
  const bash = path.join(home, ".bashrc")
  const zsh = path.join(home, ".zshrc")
  const shell = path.basename(env.SHELL ?? "")
  const own = shell === "zsh" ? zsh : shell === "bash" ? bash : null
  const files = [bash, zsh].filter((f) => fs.existsSync(f) || f === own)
  return files.length > 0 ? files : [bash]
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
    throw e
  }
}

/** Written whole where the file really is (the person's own link to it is followed), its rights kept. */
function writeStartFile(file: string, text: string): void {
  let real = file
  let mode = 0o644
  try {
    real = fs.realpathSync(file)
    mode = fs.statSync(real).mode & 0o777
  } catch {
    /* new */
  }
  writeWhole(real, text, mode)
}

/** What stands between the marks, as `installed.json` keeps it; and the block again from it. */
const [BEGINS, , ENDS] = shellBlock("/x").split("\n") as [string, string, string]
const lineOf = (block: string): string => block.split("\n")[1]!
const blockOf = (line: string): string => `${BEGINS}\n${line}\n${ENDS}\n`

/** The blocks `installed.json` says were put in, by start file. */
function recorded(state: string): Map<string, string> {
  const r = readInstalled(state)
  return new Map(r.state === "ok" ? r.items.filter((i) => i.kind === "shell_line").map((i) => [i.path, i.line === undefined ? shellBlock(sourcedFile(state)) : blockOf(i.line)]) : [])
}

export type RcState = "edited" | "off" | "on" | "unreadable"

/** How each start file stands. `edited`: the marks are there, and what is between them isn't what was put there. */
export function shellState(o: Pick<ShellPlaces, "env" | "home" | "lies">): { file: string; state: RcState }[] {
  const known = recorded(o.lies.state)
  const files = [...new Set([...startFiles(o.home, o.env), ...known.keys()])]
  return files.map((file) => {
    try {
      return { file, state: blockStands(readText(file) ?? "", known.get(file) ?? shellBlock(sourcedFile(o.lies.state))) }
    } catch {
      return { file, state: "unreadable" as const }
    }
  })
}

const HOLD = fileURLToPath(new URL("../../terminals/src/shell/hold-main.ts", import.meta.url))
const START = fileURLToPath(new URL("./shell-main.ts", import.meta.url))

/** Writes the sourced file if it isn't as it should be. The agents' places and this program's change with updates. */
export function putSourcedFile(o: ShellPlaces): { changed: boolean } {
  const file = sourcedFile(o.lies.state)
  // The terminals' client is started by `shell-main.ts`, which gives the start what every start of Nebrio's gets.
  const parts = shellFile({ agents: o.agents, door: o.lies.berthSocket, ...(o.node ? { node: o.node } : {}) }).split(HOLD)
  if (parts.length !== 2) throw new Error("the shell file names its client once")
  const text = parts.join(START)
  if (readText(file) === text) return { changed: false }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeWhole(file, text, 0o600)
  return { changed: true }
}

export interface ShellChange {
  /** What each start file got: `put`, `already`, `left` (somebody changed the block) or `failed`. */
  files: { file: string; did: "already" | "failed" | "left" | "put" }[]
}

export function shellOn(o: ShellPlaces): ShellChange {
  const { state } = o.lies
  putSourcedFile(o)
  const block = shellBlock(sourcedFile(state))
  const files: ShellChange["files"] = []
  for (const file of startFiles(o.home, o.env)) {
    try {
      const there = readText(file)
      const was = there ?? ""
      const next = withBlock(was, block)
      if (next === null) {
        files.push({ file, did: "left" })
        continue
      }
      // Remembered first: stopped in between, a line that isn't there is easier to put right than one nobody knows of.
      if (there === null) remember(state, { kind: "file", path: file }, o.now())
      remember(state, { kind: "shell_line", path: file, line: lineOf(block) }, o.now())
      if (next !== was) writeStartFile(file, next)
      files.push({ file, did: next === was ? "already" : "put" })
    } catch {
      files.push({ file, did: "failed" })
    }
  }
  return { files }
}

export interface ShellTaken {
  files: { file: string; did: "failed" | "left" | "none" | "taken" }[]
}

/** Takes the block out of every start file it was put in, or might be in when nothing says where. */
export function shellOff(o: Pick<ShellPlaces, "home" | "lies">): ShellTaken {
  const { state } = o.lies
  const known = recorded(state)
  const r = readInstalled(state)
  const made = new Set(r.state === "ok" ? r.items.filter((i) => i.kind === "file").map((i) => i.path) : [])
  const files: ShellTaken["files"] = []
  for (const file of new Set([...known.keys(), path.join(o.home, ".bashrc"), path.join(o.home, ".zshrc")])) {
    try {
      const was = readText(file) ?? ""
      const next = withoutBlock(was, known.get(file) ?? shellBlock(sourcedFile(state)))
      if (next === null) {
        files.push({ file, did: "left" })
        continue
      }
      // One that was made for the block goes with it, unless something else is in it by now.
      if (next !== was && next === "" && made.has(file)) fs.rmSync(file)
      else if (next !== was) writeStartFile(file, next)
      if (known.has(file)) forget(state, "shell_line", file)
      if (made.has(file)) forget(state, "file", file)
      files.push({ file, did: next === was ? "none" : "taken" })
    } catch {
      files.push({ file, did: "failed" })
    }
  }
  if (!files.some((f) => f.did === "left")) fs.rmSync(path.dirname(sourcedFile(state)), { recursive: true, force: true })
  return { files }
}
