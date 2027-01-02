/** Looks at folders and files of the person's that decide nothing by themselves: what is there, what kind it is, what lies under it. */
import fs from "node:fs"
import path from "node:path"
import { at as raw, kindsIn, statOf, under } from "./raw.ts"
import { readSmall } from "./util.ts"

export const exists = (p: string): boolean => statOf(p) !== undefined
export const isDir = (p: string): boolean => statOf(p)?.isDirectory() === true

export function isProgram(p: string): boolean {
  try {
    const st = fs.statSync(p)
    return st.isFile() && (st.mode & 0o111) !== 0
  } catch {
    return false
  }
}
/** The folder it really is; as it was said when it isn't there. */
export function realFolder(f: string): string {
  try {
    return fs.realpathSync.native(f)
  } catch {
    return path.resolve(f)
  }
}

/** The changed folder's git config, hooks and info that are real (no link): mounted read-only over it. */
export function gitGuards(folder: string): string[] {
  const git = path.join(folder, ".git")
  if (!isDir(git)) return []
  return ["config", "hooks", "info"].map((n) => path.join(git, n)).filter((p) => {
    const st = fs.lstatSync(p, { throwIfNoEntry: false })
    return st !== undefined && (st.isFile() || st.isDirectory())
  })
}

/** A repository keeps its branches in one file once they are many. */
const PACKED_BYTES = 64 * 1024 * 1024
const REF_BYTES = 4096
/** The commit checked out in a plain repository (its `.git` a folder of its own); undefined when there is none, or it is kept another way. */
export function headOf(top: string): string | undefined {
  const text = (rel: string, max = REF_BYTES): string | undefined => readSmall(path.join(top, ".git", rel), max)?.toString("latin1")
  const id = (s: string | undefined): string | undefined => (s !== undefined && /^[0-9a-f]{40}$/.test(s.trim()) ? s.trim() : undefined)
  const head = text("HEAD")
  const ref = head?.match(/^ref: (refs\/heads\/[^\0\n]+)\n?$/)?.[1]
  if (ref === undefined) return id(head)
  if (ref.split("/").some((p) => p === "" || p === "." || p === "..")) return undefined
  return id(text(ref)) ?? id(text("packed-refs", PACKED_BYTES)?.split("\n").find((l) => l.endsWith(` ${ref}`))?.slice(0, 40))
}

/** Every file under it, by its path from there; no link is followed. What can't be looked into is passed over. */
export function listUnder(root: string): string[] {
  const out: string[] = []
  const stack = [""]
  while (stack.length > 0) {
    const rel = stack.pop()!
    let all: ReturnType<typeof kindsIn>
    try {
      all = kindsIn(path.join(root, rel))
    } catch {
      continue
    }
    for (const { name, kind } of all) (kind === "dir" ? stack : out).push(under(rel, name))
  }
  return out.sort()
}
/** Removes empty folders from `dir` up to (and with) `top`. */
export function pruneEmpty(dir: string, top: string): void {
  for (let at = dir; at === top || at.startsWith(`${top}/`); at = path.dirname(at)) {
    try {
      fs.rmdirSync(raw(at))
    } catch {
      return
    }
  }
}

/** A real folder, reached through no link; which one it is. */
export function plainDir(p: string): { dev: number; ino: number } | null {
  try {
    if (fs.realpathSync.native(p) !== p) return null
    const st = fs.lstatSync(p)
    return st.isDirectory() ? { dev: st.dev, ino: st.ino } : null
  } catch {
    return null
  }
}

/** The nearest folder from this one up that holds a `.git`: the repository it is in. */
export function repositoryOf(folder: string): string | undefined {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (exists(path.join(at, ".git"))) return at
    if (at === path.dirname(at)) return undefined
  }
}

/** Where in the real folder the agent works, of one whose copy lies at `root`. */
export const approvedFor = (copy: { real: string }, root: string, cwd: string): string => path.join(copy.real, path.relative(root, cwd))
