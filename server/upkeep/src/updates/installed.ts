/**
 * Which program lies under a name on the person's search path, and how it came there: told by its real path after every link, by the package around it
 * and, for a bare file, by its contents (LISTS §5, DESIGN §11.5). Nothing is ever run to find that out (SAFETY TS-120, TS-121): what can't be told
 * isn't run at all.
 */
import { accessSync, constants, promises as fsp, readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join } from "node:path"
import { liesOnDriveOfWindows, thisIsUnderWindows } from "../../../codec/src/index.ts"
import { MARK_PIECE } from "../numbers.ts"
import type { Program } from "../ports.ts"

/** The word a person types for each. */
export const WORDS: Record<Program, string> = { claude_code: "claude", codex: "codex", copilot: "copilot" }

export type Way = "apk" | "apt" | "bare_file" | "dnf" | "homebrew" | "npm" | "other_node_manager" | "own_installer"

export interface Installed {
  program: Program
  /** As the person's terminal finds it: a link stays one, so an update that changes the link is followed. */
  path: string
  /** After every link. */
  real: string
  way: Way
  /** What an update of this installation changes on disk: looked at to see whether one has just happened. */
  touched: string[]
  /** Where its own updater keeps its lock, when it is known. */
  locks?: string
  /** The person's command for it, where its own updater can't do it. Absent: `update` does it. */
  byHand?: string
}

/** Something of that name lies there, and it isn't known to be that program. */
export interface Other {
  path: string
  /** In our own words: never a name out of the file. */
  what: "a file that can't be read" | "a script" | "another program" | "nothing"
}
export const isInstalled = (x: Installed | Other | null): x is Installed => x !== null && "way" in x

/** Read from the package's own files; a stand-in in tests. */
export interface SystemPackages {
  /** The name of the system package a file belongs to, and whose tool it is; null when none has it. */
  owner(real: string): Promise<{ by: "apk" | "apt" | "dnf"; name: string } | null>
}

/** The first of that name on the search path, as a shell finds it. */
export function onPath(word: string, path: string | undefined, underWindows = thisIsUnderWindows()): string | null {
  for (const dir of (path ?? "").split(":")) {
    // The rule by which the agents are found (`program/src/agents-found.ts`): an updater must never be led to a program of Windows'.
    if (!isAbsolute(dir) || (underWindows && liesOnDriveOfWindows(dir))) continue
    const file = join(dir, word)
    try {
      if (!statSync(file).isFile()) continue
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // not here
    }
  }
  return null
}

const PACKAGES: Record<Program, { name: string; cask: RegExp; system: string }> = {
  claude_code: { name: "@anthropic-ai/claude-code", cask: /\/Caskroom\/(claude-code(?:@[a-z]+)?)\//, system: "claude-code" },
  codex: { name: "@openai/codex", cask: /\/Caskroom\/(codex)\//, system: "codex" },
  copilot: { name: "@github/copilot", cask: /\/Caskroom\/(copilot-cli(?:@prerelease)?)\//, system: "copilot-cli" },
}

/** Claude Code's own installer keeps one file for each version, named for it (recorded). */
const CLAUDE_VERSIONS = /\/claude\/versions\/\d+\.\d+\.\d+[^/]*$/

/** Both have to stand in a bare file. Copilot's: tried on 1.0.128 to 1.0.130-6. Codex's: the word its version begins with, and the
 *  name of a setting it reads (recorded). */
const MARKS: Partial<Record<Program, readonly string[]>> = {
  codex: ["codex-cli", "check_for_update_on_startup"],
  copilot: ["NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", "COPILOT_CACHE_HOME"],
}
/** Any of these says that it is something else, whatever else stands in it: Visual Studio Code's launcher and Amazon's program (recorded). */
const NOT_IT: Partial<Record<Program, readonly string[]>> = { copilot: ["aws/copilot-cli", "copilotCLIShim.js", "VSCODE_COPILOT_RUST_SHIM_V1"] }

/** What lies at `path`. */
export async function whatLies(program: Program, path: string, o: { packages?: SystemPackages } = {}): Promise<Installed | Other> {
  let real: string
  try {
    real = realpathSync(path)
    if (!statSync(real).isFile()) return { path, what: "another program" }
  } catch {
    return { path, what: "nothing" }
  }
  const p = PACKAGES[program]
  const base = { program, path, real }
  // Visual Studio Code's launcher, by where it lies.
  if (program === "copilot" && /\/(?:copilot-shim|copilotCli)\//.test(real)) return { path, what: "another program" }
  const cask = p.cask.exec(real)
  if (cask && (program !== "copilot" || basename(real) === "copilot")) {
    // Homebrew's Claude Code only prints what to run; the others' updaters do it themselves.
    return { ...base, way: "homebrew", touched: [real, dirname(real)], ...(program === "claude_code" ? { byHand: `brew upgrade --cask ${cask[1]}` } : {}) }
  }
  const pack = packageOf(real, p.name)
  if (pack) {
    if (program === "copilot" && !(real === join(pack.dir, "npm-loader.js") || (pack.name !== p.name && basename(real) === "copilot"))) return { path, what: "a script" }
    const manager = /\/\.pnpm\//.test(real) || /\/pnpm\/global\//.test(real) ? "pnpm add -g" : /\/\.bun\//.test(real) ? "bun install -g" : null
    if (manager) return { ...base, way: "other_node_manager", touched: [real, pack.dir], byHand: `${manager} ${p.name}@latest` }
    return { ...base, way: "npm", touched: [real, pack.dir, join(pack.dir, "package.json")] }
  }
  if (program === "claude_code" && CLAUDE_VERSIONS.test(real)) return { ...base, way: "own_installer", touched: [real, dirname(real)], locks: dirname(real) }
  const owner = await o.packages?.owner(real)
  if (owner) {
    if (owner.name !== p.system) return { path, what: "another program" }
    const byHand = { apt: `sudo apt update && sudo apt install --only-upgrade ${p.system}`, dnf: `sudo dnf upgrade ${p.system}`, apk: `sudo apk upgrade ${p.system}` }[owner.by]
    return { ...base, way: owner.by, touched: [real], byHand }
  }
  const marks = MARKS[program]
  if (!marks) return { path, what: (await isScript(real)) ? "a script" : "another program" }
  const held = await holds(real, [...marks, ...(NOT_IT[program] ?? [])])
  if (held === null) return { path, what: "a file that can't be read" }
  if (held === "script") return { path, what: "a script" }
  if ((NOT_IT[program] ?? []).some((m) => held.has(m)) || !marks.every((m) => held.has(m))) return { path, what: "another program" }
  return { ...base, way: "bare_file", touched: [real] }
}

/** The package a file lies in, when it is that one or one of its builds for a kind of computer. */
function packageOf(real: string, name: string): { dir: string; name: string } | null {
  const [scope, short] = name.split("/") as [string, string]
  const parts = real.split("/")
  for (let i = parts.length - 2; i > 1; i--) {
    if (parts[i - 1] !== scope || parts[i - 2] !== "node_modules") continue
    const is = parts[i]!
    if (is !== short && !(is.startsWith(`${short}-`) && /^[a-z0-9-]+$/.test(is))) return null
    const dir = parts.slice(0, i + 1).join("/")
    try {
      const said = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: unknown }).name
      return said === `${scope}/${is}` || (is !== short && said === name) ? { dir, name: `${scope}/${is}` } : null
    } catch {
      return null
    }
  }
  return null
}

async function isScript(real: string): Promise<boolean> {
  return (await holds(real, [])) === "script"
}

/** Which of `marks` stand in a file. A script is told by its beginning and not read any further. */
async function holds(real: string, marks: readonly string[]): Promise<Set<string> | "script" | null> {
  const wanted = marks.map((m) => Buffer.from(m, "latin1"))
  const overlap = Math.max(0, ...wanted.map((w) => w.length - 1))
  const found = new Set<string>()
  let fh: fsp.FileHandle | undefined
  try {
    fh = await fsp.open(real, "r")
    const b = Buffer.allocUnsafe(MARK_PIECE + overlap)
    let kept = 0
    for (let first = true; ; first = false) {
      const { bytesRead } = await fh.read(b, kept, MARK_PIECE)
      if (first && b.subarray(0, 2).toString("latin1") === "#!" && bytesRead >= 2) return "script"
      if (bytesRead === 0 || wanted.length === 0) return found
      const has = b.subarray(0, kept + bytesRead)
      for (const [i, w] of wanted.entries()) if (!found.has(marks[i]!) && has.includes(w)) found.add(marks[i]!)
      kept = Math.min(overlap, has.length)
      has.copy(b, 0, has.length - kept)
    }
  } catch {
    return null
  } finally {
    await fh?.close().catch(() => {})
  }
}

/** When the installation last changed on disk; 0 when it can't be told. */
export function lastChanged(i: Installed): number {
  return Math.max(0, ...i.touched.map((f) => mtime(f)))
}

/** What the file is now: another one after an update, whatever its version says. */
export function fileMark(i: Installed): string {
  try {
    const s = statSync(i.real)
    return `${i.real} ${s.ino} ${s.size} ${s.mtimeMs}`
  } catch {
    return i.real
  }
}

export function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/** Whether the person's own rights are enough to put a new version there. */
export function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}
