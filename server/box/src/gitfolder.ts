/**
 * Which folders git takes for a repository, and which files of theirs make it run something. Git
 * looks for `.git`, and failing that takes any folder with `HEAD`, `objects` and `refs` (or `HEAD` and a `commondir` that
 * says where the other two are) for one, whatever its name, and follows its `config`: a prompt or an editor that asks for
 * the state of the folder is enough. Known here by the names alone, never by reading: too many is better than one missed.
 */
/** A name as a file system that doesn't tell letters' case apart has it, without letters nobody sees. */
export const plainName = (n: string): string => n.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").toLowerCase()

/** The bulk of a repository, which starts nothing. */
export const isStore = (inRepository: string): boolean => /^(objects|refs|logs|reftable)(\/|$)/.test(plainName(inRepository))

/** What git keeps at the top of a repository. */
const PARTS = new Set(["head", "objects", "refs", "config", "config.worktree", "commondir", "gitdir", "hooks", "info", "worktrees", "modules", "packed-refs", "index", "logs", "branches", "description", "shallow", "reftable", "fetch_head", "orig_head"])
export const isPart = (name: string): boolean => PARTS.has(plainName(name))

export function takenForRepository(names: Iterable<string>): boolean {
  const has = new Set<string>()
  for (const n of names) if (n.length <= 40) has.add(plainName(n))
  return has.has("head") && ((has.has("objects") && has.has("refs")) || has.has("commondir"))
}

/** Whether a path is a `.git`, or lies in one: those have rules of their own. */
export const inDotGit = (rel: string): boolean => /(^|\/)\.git(\/|$)/.test(plainName(rel))

/** A `.git` itself, or the folder of a submodule or a second work folder in one: what runs in those has rules by its name. Any other folder there may be a repository as anywhere. */
export const isOwnFolder = (rel: string): boolean => /(^|\/)\.git(\/(modules|worktrees)\/.+)?$/.test(plainName(rel))

/** Folders of what was installed or built. Much of it comes and goes, and little of it is ever opened by itself. */
const INSTALLED = new Set(["node_modules", ".venv", "venv", "site-packages", "__pycache__"])
export const isInstalled = (rel: string): boolean => rel.split("/").some((p) => INSTALLED.has(p))

/** What makes git run programs, by its path in a repository: its settings, hooks and attributes, and where it points. */
export function settingOf(inRepository: string): "git_hook" | "git_config" | "git_attributes" | null {
  const p = plainName(inRepository)
  if (p.endsWith(".sample")) return null
  if (/^((modules|worktrees)\/.+\/)?hooks\/.+/.test(p)) return "git_hook"
  if (/^((modules|worktrees)\/.+\/)?(config|config\.worktree|commondir)$/.test(p)) return "git_config"
  return /^((modules|worktrees)\/.+\/)?info\/attributes$/.test(p) ? "git_attributes" : null
}

/** The repository among these folders that a path lies in, the nearest, and the path in it; `""` is the top itself. */
export function repositoryOf(rel: string, folders: ReadonlySet<string>): { at: string; inside: string } | null {
  if (folders.size === 0) return null
  for (let at = up(rel); ; at = up(at)) {
    if (folders.has(at)) return { at, inside: at === "" ? rel : rel.slice(at.length + 1) }
    if (at === "") return null
  }
}
export const up = (rel: string): string => rel.slice(0, Math.max(0, rel.lastIndexOf("/")))
