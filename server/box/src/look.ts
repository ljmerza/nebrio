/**
 * The look at what an isolated session left (PROTOCOL §10.3, DESIGN §9.4, SAFETY NS-20). When a session has ended
 * and the end check has set aside what it always did (endcheck.ts), every folder the session could change is walked:
 * links leading out, files with more rights than whoever starts them, what the computer or a tool runs by itself, and
 * what agents or tools read and act on, each only when it is new or changed since the start (`baseline`).
 *
 * It has an end by entries and by time, for all folders together. A look cut short, or one that met something it
 * couldn't read, says so with what it found; it is never told as "nothing found". Links are never followed, files are
 * read without waiting and only to compare them, and every word about them is this server's. File capabilities can't be
 * read from here; an isolated session can't set them (its container holds no such right).
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import type { Finding } from "../../codec/src/index.ts"
import { at, codeOf, isIn, kindsIn, linkOf, realOf, statOf, under } from "./raw.ts"
import type { Rights } from "./rights.ts"
import { inside, readSmall, visible } from "./util.ts"
import { LOOK_ENTRIES_MAX, LOOK_MS, PATH_CHARS } from "./values.ts"
import { runsByItself, type EndPlan, type Finding as Moved, type Left } from "./endcheck.ts"
import { isInstalled, isOwnFolder, isPart, plainName, repositoryOf, settingOf, takenForRepository } from "./gitfolder.ts"
import { LEFT_SAYS, LOOK_SAYS, ON_COPY_SAYS, SET_ASIDE_SAYS } from "./words.ts"

export interface LookLimits {
  /** Entries looked at, in all folders together. */
  entries: number
  ms: number
}
export const LOOK_LIMITS: LookLimits = { entries: LOOK_ENTRIES_MAX, ms: LOOK_MS }
/** What the contract carries in one look, and the longest path. */
export const FINDINGS_MAX = 500

export type LookWhy = "time" | "too_many_files" | "unreadable"

/** What was there before the session, of what the look would show: by path in the folder, a mark of its content. */
export interface Baseline {
  format: 1
  files: Record<string, string>
  /** It couldn't be finished, so what is new can't be told for certain. */
  cut: boolean
  /** Folders that couldn't be looked into: of what is in them the same can't be told. */
  unread?: string[]
}

type Kind = "runs_by_itself" | "agents_read"
interface Rule {
  kind: Kind
  says: keyof typeof LOOK_SAYS
  /** Compared by its scripts only: the rest of it changes with every dependency. */
  scripts?: boolean
}

/** Whatever the case of the letters: on some computers a file is found by either. */
const RULES: [RegExp, Rule][] = ([
  [/(^|\/)\.husky\/.+/, { kind: "runs_by_itself", says: "hook_manager" }],
  [/(^|\/)(\.pre-commit-config\.yaml|\.?lefthook(-local)?\.(ya?ml|toml|json)|\.overcommit\.yml|\.lintstagedrc(\.\w+)?|lint-staged\.config\.\w+|\.simple-git-hooks\.\w+|\.git-hooks\/.+|\.githooks\/.+)$/, { kind: "runs_by_itself", says: "hook_manager" }],
  [/(^|\/)(GNUmakefile|[Mm]akefile|[^/]+\.mk|\.?[Jj]ustfile|[Tt]askfile(\.dist)?\.ya?ml|Rakefile|[Gg]runtfile\.\w+|[Gg]ulpfile\.\w+|noxfile\.py|tox\.ini|Procfile(\.\w+)?)$/, { kind: "runs_by_itself", says: "task_file" }],
  [/(^|\/)(\.?mise(\.[^/]+)?\.toml|\.?mise\/.+|\.?rtx(\.[^/]+)?\.toml|\.autoenv(\.zsh)?|\.autoenv\.leave|\.rvmrc|\.zshrc|\.bashrc|\.profile|\.bash_profile|\.zshenv|\.zprofile|devenv\.(nix|yaml)|\.?venv\/bin\/activate(\.fish)?)$/, { kind: "runs_by_itself", says: "shell_file" }],
  // What a version manager reads as soon as a prompt asks which version of something is there; some may name a program by its path.
  [/(^|\/)(\.tool-versions|\.(node|python|ruby|java|go|terraform|perl|php|rust|lua|crystal|bun|deno|swift)-version|\.nvmrc|\.sdkmanrc|\.jvmrc|\.swiftversion|rust-toolchain(\.toml)?)$/, { kind: "runs_by_itself", says: "version_file" }],
  [/(^|\/)(\.pnpmfile\.c?js|\.yarnrc(\.yml)?|bunfig\.toml|\.yarn\/(plugins|releases)\/.+|sitecustomize\.py|usercustomize\.py|conftest\.py|[^/]+\.pth)$/, { kind: "runs_by_itself", says: "package_file" }],
  [/(^|\/)([^/]+\.(code-workspace|sublime-project)|\.vscode\/.+|\.idea\/.+|\.zed\/.+|\.helix\/.+|\.vs\/.+|\.fleet\/.+|\.nova\/.+|\.nvim\.lua|\.nvimrc|\.exrc|\.l?vimrc|\.local\.vimrc|\.kakrc\.local|\.dir-locals(-2)?\.el)$/, { kind: "runs_by_itself", says: "editor_file" }],
  [/(^|\/)([^/]+\.(service|timer|socket|desktop|plist)|crontab|cron\.d\/.+)$/, { kind: "runs_by_itself", says: "service_file" }],
  [/(^|\/)(\.github\/(workflows|actions)\/.+|\.gitlab-ci\.yml|\.circleci\/.+|\.gitea\/workflows\/.+|\.forgejo\/workflows\/.+|Jenkinsfile|azure-pipelines\.yml|\.travis\.yml)$/, { kind: "runs_by_itself", says: "pushed_file" }],
  [/(^|\/)(CLAUDE(\.local)?\.md|AGENTS(\.override)?\.md|AGENT\.md|GEMINI\.md|CONVENTIONS\.md|\.cursorrules|\.cursor\/.+|\.windsurfrules|\.windsurf\/.+|\.clinerules(\/.+)?|\.roorules|\.roo\/.+|\.aider\.conf\.yml|\.github\/copilot-instructions\.md|\.github\/(instructions|prompts|agents)\/.+|\.claude\/.+|\.codex\/.+|\.gemini\/.+|\.agents\/.+)$/, { kind: "agents_read", says: "instructions" }],
  [/(^|\/)\.nebrio\/.+$/, { kind: "agents_read", says: "project_list" }],
  [/(^|\/)(Dockerfile([.-][^/]*)?|[^/]+\.[Dd]ockerfile|Containerfile([.-][^/]*)?|(docker-)?compose([.-][^/]*)?\.ya?ml|docker-bake\.\w+|Vagrantfile)$/, { kind: "runs_by_itself", says: "container_file" }],
  [/(^|\/)package\.json$/, { kind: "runs_by_itself", says: "scripts_file", scripts: true }],
  [/(^|\/)(CMakeLists\.txt|[^/]+\.cmake|meson\.build|build\.(gradle|zig|rs|sbt|xml|ninja)|build\.gradle\.kts|settings\.gradle(\.kts)?|gradlew(\.bat)?|mvnw(\.cmd)?|\.mvn\/.+|gradle\/wrapper\/.+|pom\.xml|setup\.(py|cfg)|pyproject\.toml|configure(\.ac)?|WORKSPACE(\.bazel)?|MODULE\.bazel|BUILD(\.bazel)?|\.bazelrc|\.cargo\/config(\.toml)?|flake\.nix|shell\.nix|default\.nix|SConstruct)$/, { kind: "runs_by_itself", says: "build_file" }],
] as [RegExp, Rule][]).map(([re, r]) => [new RegExp(re.source, "i"), r])

/** What of a repository without a `.git` (gitfolder.ts) makes git run something; `folders` are those known by now. */
function inRepository(rel: string, folders: ReadonlySet<string>): boolean {
  const r = repositoryOf(rel, folders)
  return r !== null && settingOf(r.inside) !== null
}

/** `installed`: it lies in what was installed or built, which is full of files that would be named elsewhere. */
export function ruleFor(rel: string, installed: boolean): Rule | null {
  // What the end check looks after stays with it, wherever it stands now.
  if (runsByItself(rel)) return null
  // The programs of a virtual environment are what an editor starts; what a shell is told to read is its `activate`.
  if (installed) return /(^|\/)\.?venv\/bin\/activate(\.fish)?$/i.test(rel) ? { kind: "runs_by_itself", says: "shell_file" } : null
  const p = plainName(rel)
  if (/(^|\/)\.git\//.test(p)) return null
  for (const [re, rule] of RULES) if (re.test(p)) return rule
  return null
}

/** Larger ones are told apart by size and time: reading them would take the look's ten seconds. */
const READ_MAX = 1024 * 1024

/** A mark of what is in the file: the same later when nothing changed. Null: nothing in it to tell of. */
function markOf(p: string, st: fs.Stats, rule: Rule): string | null {
  if (st.isSymbolicLink()) return `link:${linkOf(p)}`
  if (!st.isFile()) return `kind:${st.mode & 0o170000}`
  if (st.size > READ_MAX) return `big:${st.size}:${st.mtimeMs}`
  const b = readSmall(p, READ_MAX)
  if (!b) return `unread:${st.size}:${st.mtimeMs}:${st.mode & 0o7777}`
  if (rule.scripts) {
    try {
      const v = JSON.parse(b.toString("utf8")) as { scripts?: unknown }
      if (v === null || typeof v !== "object" || v.scripts === undefined) return null
      return `scripts:${sha(JSON.stringify(v.scripts))}`
    } catch {
      /* compared whole */
    }
  }
  return `${(st.mode & 0o111) !== 0 ? "x" : "-"}:${sha(b)}`
}
const sha = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex")

/** Whether a link leads out of `root`, by where it says it goes and by where it ends up. */
function leadsOut(root: string, p: string): boolean {
  if (!inside(path.resolve(path.dirname(p), linkOf(p)), root)) return true
  try {
    return !inside(realOf(p), root)
  } catch {
    return false
  }
}

type Seen = { rel: string; kind: Finding["kind"]; says: string; mark: string }

/** What an entry is to the look, or null. Never throws. */
function judge(root: string, rel: string, st: fs.Stats, installed: boolean, onCopy: boolean, folders: ReadonlySet<string>): Seen | null {
  const p = path.join(root, rel)
  try {
    if (st.isSymbolicLink() && leadsOut(root, p)) return { rel, kind: "link_out", says: LOOK_SAYS.link_out.is, mark: `link:${linkOf(p)}` }
    if (st.isFile() && (st.mode & 0o6000) !== 0) return { rel, kind: "more_rights", says: (st.mode & 0o4000) !== 0 ? LOOK_SAYS.set_user.is : LOOK_SAYS.set_group.is, mark: `rights:${st.mode & 0o6000}` }
    if (st.isDirectory()) return null
    const rule = ruleFor(rel, installed)
    // Nothing is set aside on a copy, so what the end check would have moved out is told of here.
    const by = onCopy ? (inRepository(rel, folders) ? "git_folder" : rule ? null : runsByItself(rel)) : null
    if (by) return { rel, kind: "runs_by_itself", says: ON_COPY_SAYS[by], mark: markOf(p, st, { kind: "runs_by_itself", says: "git_hook" }) ?? "" }
    if (!rule) return null
    const mark = markOf(p, st, rule)
    return mark === null ? null : { rel, kind: rule.kind, says: rule.says, mark }
  } catch {
    // It went away between being listed and being read.
    return null
  }
}

/** So many entries at a time, then other work gets its turn: a few milliseconds. */
const REST_ENTRIES = 250
/** Walks folders breadth first, what was installed (and git's store) last, letting other work run in between. */
class Walk {
  readonly #limits: LookLimits
  readonly #now: () => number
  readonly #from: number
  #entries = 0
  /** Every reason the walk isn't whole, the first that stopped it first. */
  stopped: LookWhy | null = null
  /** What couldn't be looked into, by its folder and its path in that. */
  readonly unread: { i: number; rel: string }[] = []
  readonly #rights: Rights

  constructor(limits: LookLimits, now: () => number, rights: Rights) {
    this.#rights = rights
    this.#limits = limits
    this.#now = now
    this.#from = now()
  }

  async over(roots: string[], see: (i: number, rel: string, st: fs.Stats, installed: boolean, folders: ReadonlySet<string>) => void): Promise<void> {
    type Dir = { i: number; rel: string; installed: boolean }
    let near: Dir[] = roots.map((_r, i) => ({ i, rel: "", installed: false }))
    const far: Dir[] = []
    // Folders git takes for a repository, known before anything in them is judged.
    const folders = roots.map(() => new Set<string>())
    let sinceRest = 0
    for (;;) {
      const next: Dir[] = []
      for (const d of near) {
        if (this.#now() - this.#from >= this.#limits.ms) return this.#stop("time")
        const dir = path.join(roots[d.i]!, d.rel)
        let names: string[]
        try {
          names = this.#rights.with([dir], () => kindsIn(dir)).map((x) => x.name)
        } catch (e) {
          if (codeOf(e) !== "ENOENT" || d.rel === "") this.unread.push({ i: d.i, rel: d.rel })
          continue
        }
        if (names.some(isPart) && takenForRepository(names) && !isOwnFolder(d.rel)) folders[d.i]!.add(d.rel)
        for (const n of names) {
          if (++sinceRest >= REST_ENTRIES) {
            sinceRest = 0
            await new Promise<void>((r) => setImmediate(r))
            if (this.#now() - this.#from >= this.#limits.ms) return this.#stop("time")
          }
          if (++this.#entries > this.#limits.entries) return this.#stop("too_many_files")
          const rel = under(d.rel, n)
          let st: fs.Stats
          try {
            st = this.#rights.with([dir], () => fs.lstatSync(at(path.join(dir, n))))
          } catch (e) {
            if (codeOf(e) !== "ENOENT") this.unread.push({ i: d.i, rel })
            continue
          }
          see(d.i, rel, st, d.installed, folders[d.i]!)
          if (!st.isDirectory()) continue
          const installed = d.installed || isInstalled(n)
          const later = installed !== d.installed || /(^|\/)\.git\/objects$/.test(rel)
          ;(later ? far : next).push({ i: d.i, rel, installed })
        }
      }
      near = next
      if (near.length > 0) continue
      const one = far.shift()
      if (!one) return
      near = [one]
    }
  }
  #stop(why: LookWhy): void {
    this.stopped = why
  }
}

/** What is in `folder` before the session, of what the look would show. */
export async function baseline(folder: string, limits: LookLimits, now: () => number, rights: Rights, onCopy = false): Promise<Baseline> {
  const files: Record<string, string> = Object.create(null) as Record<string, string>
  const w = new Walk(limits, now, rights)
  await w.over([folder], (_i, rel, st, installed, folders) => {
    const s = judge(folder, rel, st, installed, onCopy, folders)
    if (s) files[rel] = s.mark
  })
  const unread = w.unread.map((x) => x.rel)
  return { format: 1, files, cut: w.stopped !== null, ...(unread.length > 0 ? { unread } : {}) }
}

export interface LookedFolder {
  /** The folder, a real path. */
  root: string
  /** Null when the list of what was there can't be read any more. */
  before: Baseline | null
  /** How a path in it is shown. */
  shown: (rel: string) => string
  /** The end check's plan for it, carried out. */
  plan?: EndPlan
  /** What of a folder moved out whole is put back first, by its id. */
  first?: (f: Moved) => string | undefined
  /** A copy, where the end check leaves everything as it is. */
  onCopy?: boolean
}

export interface Looked {
  findings: Finding[]
  /** Why it isn't whole; absent: everything was looked at. */
  why?: LookWhy
}

const WEIGHT: Record<string, number> = { left: -1, set_aside: 0, more_rights: 1, link_out: 2, runs_by_itself: 3, agents_read: 4 }

/** What is said of something the end check couldn't deal with. The person may say of it that they have (`fileId`). */
export function leftSays(l: Left): Omit<Finding, "path"> {
  const kind = l.how === "bits" ? "more_rights" : l.why === "outside_link" && l.how === "not_moved" ? "link_out" : "runs_by_itself"
  return { kind, says: LEFT_SAYS[l.before ? "before" : l.how], ...(l.before ? {} : { fileId: l.id }) }
}

export async function lookAt(o: { folders: LookedFolder[]; limits: LookLimits; now: () => number; rights: Rights }): Promise<Looked> {
  const all: { f: Finding; depth: number; left?: true }[] = []
  const had = new Set<string>()
  const add = (i: number, rel: string, kind: Finding["kind"], says: string, fileId?: string) => {
    const key = `${i}\0${rel}`
    if (had.has(key)) return
    had.add(key)
    all.push({ f: { kind, path: plainPath(o.folders[i]!.shown(rel)), says, ...(fileId ? { fileId } : {}) }, depth: rel.split("/").length })
  }
  let partly: LookWhy | null = null
  for (const [i, d] of o.folders.entries()) {
    const before = d.before?.files ?? {}
    for (const l of d.plan?.left ?? []) {
      const key = `${i}\0${l.rel}`
      if (had.has(key)) continue
      had.add(key)
      all.push({ f: { ...leftSays(l), path: plainPath(d.shown(l.rel)) || "." }, depth: 0, left: true })
      if (l.how === "unread") partly ??= "unreadable"
    }
    for (const f of d.plan?.findings ?? []) {
      // Only what was there at the end: one the session had taken away was put back, and nothing is kept of it.
      if (f.gone || !f.moved) continue
      if (f.dropped) add(i, f.rel, "set_aside", SET_ASIDE_SAYS.removed)
      else if (f.why === "outside_link") add(i, f.rel, "link_out", LOOK_SAYS.link_out.aside, f.fileId)
      else add(i, f.rel, "set_aside", SET_ASIDE_SAYS[f.why], f.why === "git_folder" && d.first ? d.first(f) : f.fileId)
    }
    for (const rel of d.plan?.stripped ?? []) {
      if (before[rel]?.startsWith("rights:")) continue
      try {
        if (statOf(path.join(d.root, rel))?.isFile()) add(i, rel, "more_rights", LOOK_SAYS.set_user.taken)
      } catch {
        /* moved out since */
      }
    }
    if (d.plan?.cut) partly = "too_many_files"
    else if (!d.before || d.before.cut) partly ??= "unreadable"
  }
  const w = new Walk(o.limits, o.now, o.rights)
  await w.over(o.folders.map((d) => d.root), (i, rel, st, installed, folders) => {
    const d = o.folders[i]!
    const s = judge(d.root, rel, st, installed, d.onCopy === true, folders)
    // With no list of before, new and old can't be told apart: said by `why`, not by naming every file.
    if (!s || !d.before) return
    const was = Object.hasOwn(d.before.files, rel) ? d.before.files[rel] : undefined
    if (was === s.mark) return
    if (s.kind === "link_out" || s.kind === "more_rights") add(i, rel, s.kind, s.says)
    else if (was === undefined && (d.before.cut || isIn(rel, d.before.unread ?? []))) partly ??= "unreadable"
    else {
      const words = (LOOK_SAYS[s.says as keyof typeof LOOK_SAYS] ?? { is: s.says }) as { is: string; new?: string; changed?: string }
      add(i, rel, s.kind, (was === undefined ? words.new : words.changed) ?? words.is)
    }
  })
  // Named by its place, so that a person knows where nobody looked.
  for (const { i, rel } of w.unread) add(i, rel, "runs_by_itself", LEFT_SAYS[(o.folders[i]!.before?.unread ?? []).includes(rel) ? "before" : "unread"])
  const weight = (x: (typeof all)[number]): number => WEIGHT[x.left ? "left" : x.f.kind] ?? 9
  all.sort((a, b) => weight(a) - weight(b) || a.depth - b.depth || (a.f.path < b.f.path ? -1 : 1))
  const why = w.stopped ?? (all.length > FINDINGS_MAX ? "too_many_files" : null) ?? (w.unread.length > 0 ? "unreadable" : null) ?? partly
  return { findings: all.slice(0, FINDINGS_MAX).map((x) => x.f), ...(why ? { why } : {}) }
}

/** A path fit to be shown: at most what the contract carries, and no character's sign cut in two. */
function plainPath(p: string): string {
  return visible(p).slice(0, PATH_CHARS).toWellFormed().replace(/⟨(U(\+[0-9A-F]*)?)?$/, "")
}

export function readBaseline(v: unknown): Baseline | null {
  const b = v as Partial<Baseline> | null
  if (!b || typeof b !== "object" || b.format !== 1 || typeof b.cut !== "boolean" || typeof b.files !== "object" || b.files === null || (b.unread !== undefined && !Array.isArray(b.unread))) return null
  return b as Baseline
}
