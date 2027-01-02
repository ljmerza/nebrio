/**
 * Finding `claude` and `codex` on this computer without running either: the PATH first, then the places their
 * installers put them (a service's PATH is usually shorter than the owner's shell's). Says every place it looked. A
 * program is found when an executable file is there; nothing is run to check it.
 *
 * `NEBRIO_CLAUDE` / `NEBRIO_CODEX` name the program outright (an absolute path), or `none` for "not on this
 * computer"; then nothing else is looked at.
 */
import path from "node:path"
import fs from "node:fs"
import { liesOnDriveOfWindows, thisIsUnderWindows } from "../../codec/src/index.ts"
import { compareVersions, isVersion } from "../../upkeep/src/versions.ts"
import { CLAUDE_VARIABLE, CODEX_VARIABLE } from "./names.ts"

export type AgentProgram = "claude" | "codex"

export interface FindInputs {
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  /** Whether `p` is an executable file (following links); default: the real file system. */
  executable?(p: string): boolean
  /** Names in a folder, or [] (for `~/.nvm/versions/node/*`). */
  list?(p: string): string[]
  /** Whether this is Linux under Windows; default: what this computer is. */
  underWindows?: boolean
  /** Where a link finally points, or the path itself. */
  real?(p: string): string
}

export type Found =
  | { found: true; path: string; looked: string[]; how: "known_place" | "override" | "path" }
  | { found: false; looked: string[]; how: "override" | "searched" }

function realExecutable(p: string): boolean {
  try {
    const st = fs.statSync(p)
    if (!st.isFile()) return false
    fs.accessSync(p, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function realList(p: string): string[] {
  try {
    return fs.readdirSync(p).sort()
  } catch {
    return []
  }
}

function realPath(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}

/** nvm's folders, called `v24.3.0`: whoever has several uses the newest. What isn't a version comes last. */
function byVersionDownward(names: readonly string[]): string[] {
  const version = (name: string): string => (isVersion(name.slice(1)) ? name.slice(1) : "0.0.0")
  return [...names].sort((a, b) => compareVersions(version(b), version(a)))
}

/** The places looked at after PATH, in order (the agent's own installer, npm's folders, Homebrew, the system). */
export function knownPlaces(which: AgentProgram, i: Pick<FindInputs, "home" | "platform"> & { list?(p: string): string[] }): string[] {
  const list = i.list ?? realList
  const h = i.home
  const nvm = path.join(h, ".nvm", "versions", "node")
  const nvmBins = byVersionDownward(list(nvm)).map((v) => path.join(nvm, v, "bin"))
  const places = [
    path.join(h, ".local", "bin"),
    ...(which === "claude" ? [path.join(h, ".claude", "local")] : []),
    path.join(h, ".npm-global", "bin"),
    path.join(h, ".bun", "bin"),
    path.join(h, ".volta", "bin"),
    ...nvmBins,
    "/usr/local/bin",
    ...(i.platform === "darwin" ? ["/opt/homebrew/bin"] : []),
    "/usr/bin",
    ...(i.platform === "linux" ? ["/snap/bin"] : []),
  ]
  return places
}

/**
 * Finds the program. On Linux under Windows, the folders on Windows' drives are skipped: a program there isn't one this
 * server can drive. For `codex`, a file that is really Claude Code (a link to it) is skipped.
 */
export function findAgent(which: AgentProgram, i: FindInputs): Found {
  const executable = i.executable ?? realExecutable
  const real = i.real ?? realPath
  const override = i.env[which === "claude" ? CLAUDE_VARIABLE : CODEX_VARIABLE]
  if (override) {
    if (override === "none") return { found: false, looked: [], how: "override" }
    const p = path.resolve(override)
    return executable(p) ? { found: true, path: p, looked: [p], how: "override" } : { found: false, looked: [p], how: "override" }
  }
  const looked: string[] = []
  const fromPath = (i.env.PATH ?? "").split(path.delimiter).filter((d) => d && path.isAbsolute(d))
  const seen = new Set<string>()
  const underWindows = i.underWindows ?? thisIsUnderWindows()
  const tryIn = (dir: string, how: "known_place" | "path"): Found | null => {
    const d = path.resolve(dir)
    if (seen.has(d)) return null
    seen.add(d)
    if (underWindows && liesOnDriveOfWindows(d)) return null
    looked.push(d)
    const p = path.join(d, which)
    if (!executable(p)) return null
    if (which === "codex" && isClaudeCode(real(p))) return null
    return { found: true, path: p, looked: [...looked], how }
  }
  for (const d of fromPath) {
    const f = tryIn(d, "path")
    if (f) return f
  }
  for (const d of knownPlaces(which, i)) {
    const f = tryIn(d, "known_place")
    if (f) return f
  }
  return { found: false, looked, how: "searched" }
}

/** The person's own `git`, `gh` or `glab` by its whole path, from the PATH alone; null: not there. */
export function onThePathOf(name: string, env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) if (path.isAbsolute(dir) && realExecutable(path.join(dir, name))) return path.join(dir, name)
  return null
}

/** Whether a real path is Claude Code's program (its native install keeps versions in `…/claude/versions/<v>`). */
function isClaudeCode(p: string): boolean {
  return /(^|\/)claude[^/]*$/.test(p) || /\/claude\/versions\//.test(p) || /@anthropic-ai\/claude-code/.test(p)
}

/** One line for the owner: where it was found, or where it was looked for. */
export function foundWords(which: AgentProgram, f: Found): string {
  const name = which === "claude" ? "Claude Code" : "Codex"
  if (f.found) return `${name}: ${f.path}`
  if (f.how === "override") return `${name}: turned off for this server (${which === "claude" ? CLAUDE_VARIABLE : CODEX_VARIABLE}${f.looked.length ? `=${f.looked[0]}, not an executable file` : "=none"})`
  return `${name}: not found; looked in ${f.looked.join(", ") || "nowhere (no PATH)"}`
}
