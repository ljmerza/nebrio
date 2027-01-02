/**
 * Where a new install looks for the projects folder (LISTS 12, PROTOCOL §10.7). Offered are folders that a system or an editor makes for this
 * purpose; first the one under which most of the agents' conversations of the last 30 days were held, then the one whose repository changed
 * last, then the alphabet.
 */
import fs from "node:fs"
import path from "node:path"
import { RECENT_CONVERSATIONS_MS } from "./numbers.ts"

/** LISTS 12, by the alphabet, each with where it comes from. */
export const PROJECT_FOLDERS = [
  "AndroidStudioProjects", // Android Studio, default place of a project
  "Developer", // Apple: the Finder's own folder for it in the home folder
  "go/src", // Go documentation, GOPATH
  "IdeaProjects", // JetBrains, default place of a project
  "PhpstormProjects", // JetBrains
  "Projects", // freedesktop.org, xdg-user-dirs (or what XDG_PROJECTS_DIR names)
  "PycharmProjects", // JetBrains
  "source/repos", // Visual Studio, default place of a project
  "WebstormProjects", // JetBrains
] as const
/** Made if there is none. */
export const MADE_FOLDER = "Projects"

export interface ProjectsLook {
  home: string
  env: NodeJS.ProcessEnv
  /** Claude Code's folder: the names under its `projects` say in which folders conversations were held. */
  claudeConfigDir: string
  now: number
}

export interface ProjectsFound {
  /** Those that exist, the first one the best. */
  folders: string[]
  /** What `~/Projects`, or the person's own name for it, would be if none exists. */
  otherwise: string
}

const names = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
const changed = (p: string): number | null => {
  try {
    return fs.statSync(p).mtimeMs
  } catch {
    return null
  }
}
const isFolder = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** `XDG_PROJECTS_DIR` of `user-dirs.dirs`: a quoted path that begins with `$HOME/` or `/`. */
function named(o: ProjectsLook): string {
  const config = o.env.XDG_CONFIG_HOME && path.isAbsolute(o.env.XDG_CONFIG_HOME) ? o.env.XDG_CONFIG_HOME : path.join(o.home, ".config")
  let text = ""
  try {
    text = fs.readFileSync(path.join(config, "user-dirs.dirs"), "utf8")
  } catch {
    /* a system without it */
  }
  const said = /^\s*XDG_PROJECTS_DIR="(\$HOME)?(\/[^"\n]*)"/m.exec(text)
  // The home folder itself is what xdg-user-dirs writes for "none".
  const at = said ? path.resolve(said[1] ? o.home + said[2]! : said[2]!) : ""
  return at && at !== path.resolve(o.home) ? at : path.join(o.home, MADE_FOLDER)
}

/** The folders of this name as they are really written: people type `projects`, and to them it is the same. The one spelled as here comes first. */
function written(at: string, [name, ...further]: readonly string[]): string[] {
  if (name === undefined) return [at]
  const same = names(at).filter((n) => n.toLowerCase() === name.toLowerCase() && isFolder(path.join(at, n)))
  return same.sort((a, b) => (a === name ? -1 : b === name ? 1 : a < b ? -1 : 1)).flatMap((n) => written(path.join(at, n), further))
}

/** The name of a conversations' folder, made as Claude Code makes it: the path, with a `-` for everything but letters and digits. */
const historyName = (folder: string): string => folder.replace(/[^A-Za-z0-9]/g, "-")

/** Where the person has worked in the last 30 days, and how much: conversations counted by folder, from the names and dates of their files alone. */
function conversations(folders: string[], o: ProjectsLook): Map<string, number> {
  const count = new Map<string, number>(folders.map((f) => [f, 0]))
  const projects = path.join(o.claudeConfigDir, "projects")
  for (const name of names(projects)) {
    const under = folders.filter((f) => name === historyName(f) || name.startsWith(`${historyName(f)}-`)).sort((a, b) => b.length - a.length)[0]
    if (!under) continue
    const recent = names(path.join(projects, name)).filter((n) => n.endsWith(".jsonl") && (changed(path.join(projects, name, n)) ?? 0) >= o.now - RECENT_CONVERSATIONS_MS)
    count.set(under, count.get(under)! + recent.length)
  }
  return count
}

/** When a repository directly in the folder last changed; 0 without one. */
const lastRepository = (folder: string): number => Math.max(0, ...names(folder).map((n) => (changed(path.join(folder, n, ".git")) === null ? 0 : (changed(path.join(folder, n)) ?? 0))))

export function findProjectsFolders(o: ProjectsLook): ProjectsFound {
  const otherwise = named(o)
  const there = [...new Set(PROJECT_FOLDERS.flatMap((n) => (n === MADE_FOLDER ? written(path.dirname(otherwise), [path.basename(otherwise)]) : written(o.home, n.split("/")))))]
  const held = conversations(there, o)
  const any = [...held.values()].some((n) => n > 0)
  const by = new Map(there.map((f) => [f, any ? held.get(f)! : lastRepository(f)]))
  // An empty one behind those that hold something: a system makes some for everybody. `sort` keeps the order of equal ones, which is the alphabet's.
  const empty = (f: string): number => (names(f).length === 0 ? 1 : 0)
  return { folders: there.sort((a, b) => by.get(b)! - by.get(a)! || empty(a) - empty(b)), otherwise }
}

export const wouldTake = (f: ProjectsFound): string => f.folders[0] ?? f.otherwise

/** The first one offered; only where there is none under any spelling is one made: what `--yes` takes, and a server that starts without `setup`. */
export function takeProjectsFolder(o: ProjectsLook): string {
  const f = findProjectsFolders(o)
  if (!f.folders[0]) {
    try {
      fs.mkdirSync(f.otherwise, { recursive: true })
    } catch {
      /* whoever starts a session there is told what is wrong with it */
    }
  }
  return wouldTake(f)
}
