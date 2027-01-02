/**
 * The end check of an isolated session's folder (SAFETY VS-16). Before the container
 * starts, a snapshot of the files that make the owner's own tools run something without being asked: Claude Code's
 * project settings, hooks, skills, commands and helpers, the tool-server list, git's config, hooks and attributes,
 * direnv, npm's settings, editor tasks, dev containers. At the end, with the container gone, every one of them that is
 * new or changed is moved out of the folder into `sealed/<sessionId>/<fileId>/<path>` and the one from before put back;
 * links leading out of the folder and pipes or devices are moved out too; setuid and setgid bits are taken off. The
 * project's own code isn't judged: running it is the owner's choice.
 *
 * Names count whatever the case of their letters, and a file counts by every name it has: links that stay in the folder
 * and what git's settings there took in at the start are known (`Known`), so a change behind one is a change. A folder
 * that git takes for a repository (gitfolder.ts) and wasn't one before is moved out whole, or, where the person had files
 * in it, what is new of the names git goes by.
 *
 * Every folder is looked into, also what was installed, git's own store and those their owner may not list: each gets its rights for that time
 * (rights.ts). Names are bytes (raw.ts). What stood there at the start and couldn't be seen then is known by the time the disk itself keeps of its
 * last change, which no program can set.
 *
 * The moves are planned first and the plan kept on disk (`endcheck.json` in the run's folder), each step marked done,
 * so a server that dies half-way finishes the same moves at its next start, never half of one. Each step stands alone: one that can't be done
 * is in `left`, by its place, and the others are done all the same.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash, randomBytes } from "node:crypto"
import { toText } from "../../files/src/changes/disk.ts"
import { readGitConfig } from "./gitconfig.ts"
import { isInstalled, isOwnFolder, isPart, plainName, repositoryOf, settingOf, takenForRepository } from "./gitfolder.ts"
import { at, bytesOf, codeOf, isIn, kindsIn, linkOf, realOf, statOf, under, type Kind } from "./raw.ts"
import { Rights } from "./rights.ts"
import { inside, readSmall } from "./util.ts"
import type { SetAsideWhy } from "./words.ts"

const RULES: [RegExp, SetAsideWhy][] = [
  [/(^|\/)\.git\/hooks\/.+/, "git_hook"],
  // Submodules' and worktrees' own git folders: their hooks and settings run as the main one's do.
  [/(^|\/)\.git\/(modules|worktrees)\/.+\/hooks\/.+/, "git_hook"],
  [/(^|\/)\.git\/(modules|worktrees)\/.+\/(config|config\.worktree|commondir)$/, "git_config"],
  [/(^|\/)\.git\/(modules|worktrees)\/.+\/info\/attributes$/, "git_attributes"],
  // A `.git` that is a file (`gitdir: …`) sends git to another folder's hooks and settings.
  [/(^|\/)\.git$/, "git_config"],
  // A `commondir` does the same from inside one.
  [/(^|\/)\.git\/(config|config\.worktree|commondir)$/, "git_config"],
  [/(^|\/)\.git\/info\/attributes$/, "git_attributes"],
  [/(^|\/)\.gitattributes$/, "git_attributes"],
  [/(^|\/)\.git(modules|config)$/, "git_config"],
  // Other keepers of history, which a prompt asks just as it asks git.
  [/(^|\/)\.(hg\/(hgrc|hgrc-not-shared|sharedpath)|sl\/(config|sharedpath)|jj\/repo(\/config\.toml)?|bzr\/(branch\/)?branch\.conf)$/, "history_config"],
  [/(^|\/)\.claude\/settings(\.local)?\.json$/, "claude_settings"],
  [/(^|\/)\.claude\/hooks\/.+/, "claude_hook"],
  [/(^|\/)\.claude\/(skills|commands|agents)\/.+/, "claude_extension"],
  [/(^|\/)\.mcp\.json$/, "mcp"],
  [/(^|\/)\.envrc$/, "direnv"],
  [/(^|\/)\.npmrc$/, "npmrc"],
  [/(^|\/)\.vscode\/(tasks|settings|launch)\.json$/, "editor"],
  [/(^|\/)\.idea\/(workspace\.xml|runconfigurations\/.+)$/, "editor"],
  [/(^|\/)\.devcontainer(\/.+|\.json$)/, "devcontainer"],
]
/** Of the walk, which has no other end: ten times what the look sees. And a file is compared whole up to this size. */
const ENTRIES_MAX = 1_000_000
const FILE_MAX = 64 * 1024 * 1024
/** Other work gets its turn after so many entries: some milliseconds. */
const REST_ENTRIES = 1_000
const rest = (): Promise<void> => new Promise((r) => setImmediate(r))
/** What every package brings along, and does nothing where the package lies inside a repository of the person's. */
const BROUGHT_ALONG = /(^|\/)\.git(attributes|modules)$/

/** Why a file of the folder could run by itself, or null. */
export function runsByItself(rel: string): SetAsideWhy | null {
  const p = plainName(rel)
  if (p.endsWith(".sample") || (BROUGHT_ALONG.test(p) && isInstalled(p))) return null
  for (const [re, why] of RULES) if (re.test(p)) return why
  return null
}

/** `mode` and `changedMs` only of a walk that asks for them. */
type Entry = { rel: string; kind: Kind; mode: number; changedMs: number }
interface Walked {
  entries: Entry[]
  cut: boolean
  /** The folders git takes for a repository, but for a `.git`. */
  repositories: Set<string>
  /** Each folder, and when it was last changed. */
  dirs: Map<string, number>
  /** Of a folder with a name git goes by: all its names of that sort. */
  parts: Record<string, string[]>
  /** Folders that couldn't be looked into, whatever rights were given. */
  unread: string[]
  /** What lies deeper than a path may be long. */
  deep: string[]
}

/** Every entry of `root` (links not followed): what was installed and git's own store last, so that a walk cut short has seen what is near. */
async function walk(root: string, rights: Rights, asks: boolean): Promise<Walked> {
  const w: Walked = { entries: [], cut: false, repositories: new Set(), dirs: new Map(), parts: Object.create(null) as Record<string, string[]>, unread: [], deep: [] }
  const near: { rel: string; changedMs: number }[] = [{ rel: "", changedMs: 0 }]
  const far: typeof near = []
  let sinceRest = 0
  for (let i = 0, j = 0; i < near.length || j < far.length; ) {
    const d = i < near.length ? near[i++]! : far[j++]!
    const dir = path.join(root, d.rel)
    let all: ReturnType<typeof kindsIn>
    try {
      all = rights.with([dir], () => kindsIn(dir))
    } catch (e) {
      const code = codeOf(e)
      if (code === "ENAMETOOLONG") w.deep.push(d.rel)
      else if (code !== "ENOENT" && code !== "ENOTDIR") w.unread.push(d.rel)
      continue
    }
    w.dirs.set(d.rel, d.changedMs)
    if (!isOwnFolder(d.rel)) {
      const parts = all.map((x) => x.name).filter(isPart)
      if (parts.length > 0) w.parts[d.rel] = parts
      if (takenForRepository(parts)) w.repositories.add(d.rel)
    }
    for (const { name, kind: told } of all) {
      if (w.entries.length >= ENTRIES_MAX) return { ...w, cut: true }
      if (++sinceRest >= REST_ENTRIES) {
        sinceRest = 0
        await rest()
      }
      const e: Entry = { rel: under(d.rel, name), kind: told, mode: 0, changedMs: 0 }
      if (asks) {
        try {
          const st = rights.with([dir], () => fs.lstatSync(at(path.join(root, e.rel))))
          e.kind = st.isDirectory() ? "dir" : st.isFile() ? "file" : st.isSymbolicLink() ? "link" : "special"
          e.mode = st.mode & 0o7777
          e.changedMs = st.ctimeMs
        } catch (x) {
          if (codeOf(x) === "ENAMETOOLONG") w.deep.push(e.rel)
          else if (codeOf(x) !== "ENOENT") w.unread.push(e.rel)
          continue
        }
      }
      w.entries.push(e)
      if (e.kind === "dir") (isInstalled(e.rel) || /(^|\/)\.git\/(objects|lfs|logs)$/.test(plainName(e.rel)) || j > 0 ? far : near).push({ rel: e.rel, changedMs: e.changedMs })
    }
  }
  return w
}

// ---- By what other names a file is known ------------------------------------------------------------------------------------

type Taken = { rel: string; why: SetAsideWhy; dir: boolean }
/** What was known of the folder at the start, besides the names of its files. */
interface Known {
  /** Links that stay in the folder, by where they end: `[its own place, where it leads]`. */
  links: [string, string][]
  /** What git's settings there take in from the folder, there or not. */
  taken: Taken[]
  repositories: string[]
}

/** Names one file is followed under, files git's settings take in, and the size of one: far beyond what anybody has. */
const NAMES_MAX = 32
const INCLUDES_MAX = 200
const CONFIG_MAX = 1024 * 1024
/** What could stand in a folder that a link makes known by another name. */
const PROBES = ["x", "x/x", "config", "settings.json", "tasks.json", "workspace.xml", "info/attributes", "repo/config.toml", "hgrc"]

/** Judges a path by all the names it has: its own, those by links, and what git's settings take in. */
function judgeBy(k: Known): (rel: string, link?: boolean) => SetAsideWhy | null {
  const links = new Map<string, string[]>()
  for (const [at, to] of k.links) links.set(to, [...(links.get(to) ?? []), at])
  const repositories = new Set(k.repositories)
  const one = (rel: string): SetAsideWhy | null => {
    const why = runsByItself(rel)
    if (why) return why
    const r = repositoryOf(rel, repositories)
    const set = r && settingOf(r.inside)
    if (set) return set
    return k.taken.find((t) => t.rel === rel || (t.dir && rel.startsWith(`${t.rel}/`)))?.why ?? null
  }
  const names = (rel: string): string[] => {
    const all = [rel]
    if (links.size === 0) return all
    for (let i = 0; i < all.length && all.length < NAMES_MAX; i++) {
      const p = all[i]!
      for (let end = p.length; end > 0; end = p.lastIndexOf("/", end - 1)) {
        for (const l of links.get(p.slice(0, end)) ?? []) {
          const name = `${l}${p.slice(end)}`
          if (!all.includes(name)) all.push(name)
        }
      }
    }
    return all
  }
  return (rel, link = false) => {
    for (const n of names(rel)) {
      const why = one(n)
      if (why) return why
      if (!link) continue
      const on = k.taken.find((t) => t.rel.startsWith(`${n}/`))
      if (on) return on.why
      for (const p of PROBES) {
        const w = one(`${n}/${p}`)
        if (w) return w
      }
    }
    return null
  }
}

/** Where a link of the folder ends in it, or null: it leads out, or nowhere that is a file or a folder of its. */
function endsIn(root: string, rel: string): string | null {
  const p = path.join(root, rel)
  let to: string
  try {
    to = realOf(p)
  } catch {
    try {
      to = path.resolve(path.dirname(p), linkOf(p))
    } catch {
      return null
    }
  }
  return to !== root && inside(to, root) ? path.relative(root, to) : null
}

function known(root: string, w: Walked, rights: Rights): Known {
  const k: Known = { links: [], taken: [], repositories: [...w.repositories] }
  for (const { rel, kind } of w.entries) {
    if (kind !== "link") continue
    const to = endsIn(root, rel)
    if (to !== null) k.links.push([rel, to])
  }
  const why = judgeBy(k)
  const queue = w.entries.filter((e) => e.kind !== "dir" && why(e.rel) === "git_config").map((e) => e.rel)
  const seen = new Set<string>()
  while (queue.length > 0 && seen.size < INCLUDES_MAX) {
    const rel = queue.shift()!
    if (seen.has(rel)) continue
    seen.add(rel)
    const file = path.join(root, rel)
    const b = readable(file, rights) ? readSmall(file, CONFIG_MAX) : null
    if (!b) continue
    // Where hooks are looked for from: the work folder, which is beside a `.git` and else the repository itself.
    const from = /^(.*?)\/?\.git\/[^/]+$/i.exec(rel)?.[1] ?? path.dirname(rel)
    const take = (value: string, base: string, why: SetAsideWhy, dir: boolean): void => {
      const abs = value.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : path.resolve(base, value)
      if (abs === root || !inside(abs, root)) return
      const t = path.relative(root, abs)
      k.taken.push({ rel: t, why, dir })
      const real = endsIn(root, t)
      if (real !== null && real !== t) k.taken.push({ rel: real, why, dir })
      if (!dir) queue.push(t)
    }
    for (const s of readGitConfig(toText(b.toString("latin1")))) {
      if (!s.value) continue
      if ((s.section === "include" || s.section === "includeif") && s.key === "path") take(s.value, path.dirname(file), "git_config", false)
      else if (s.section === "core" && s.key === "hookspath") take(s.value, path.join(root, from), "git_hook", true)
      else if (s.section === "core" && s.key === "attributesfile") take(s.value, path.join(root, from), "git_attributes", false)
    }
  }
  return k
}

/** Whether a plain file can be opened now, with a right lent for it where that is what is missing. */
function readable(p: string, rights: Rights): boolean {
  try {
    rights.with([path.dirname(p), p], () => fs.accessSync(at(p), fs.constants.R_OK))
    return true
  } catch {
    return false
  }
}

function hashOf(p: string, rights: Rights): string {
  const st = rights.with([path.dirname(p)], () => fs.lstatSync(at(p)))
  if (st.isSymbolicLink()) return `link:${linkOf(p)}`
  if (!st.isFile()) return `kind:${st.mode & 0o170000}`
  // Its times but the last are whatever a program says.
  if (st.size > FILE_MAX) return `big:${st.size}:${st.ctimeMs}`
  return `${rights.modeOf(p, st)}:${createHash("sha256").update(rights.with([p], () => fs.readFileSync(at(p)))).digest("hex")}`
}

export interface Snapshot {
  folder: string
  /** When it was begun, by this computer's clock: what was changed later was changed by the session or beside it. */
  at: number
  files: Record<string, string>
  known: Known
  /** Why a file is looked after that its own name doesn't tell of. */
  whys: Record<string, SetAsideWhy>
  dirs: string[]
  parts: Record<string, string[]>
  /** More was there than is looked through. */
  cut: boolean
  /** What couldn't be looked into. */
  unread: string[]
}
const EMPTY = (folder: string, from: number): Snapshot => ({ folder, at: from, files: {}, known: { links: [], taken: [], repositories: [] }, whys: {}, dirs: [], parts: {}, cut: true, unread: [] })
/** The kernel's own clock for files runs a few milliseconds behind. */
const CLOCK_MS = 20

/** Takes the snapshot of `folder` into `into` (made here): hashes, and a copy of each file that could run by itself. */
export async function snapshot(folder: string, into: string, rights: Rights): Promise<Snapshot> {
  fs.mkdirSync(into, { recursive: true, mode: 0o700 })
  const from = Date.now() - CLOCK_MS
  const w = await walk(folder, rights, false)
  const k = known(folder, w, rights)
  const judge = judgeBy(k)
  const snap: Snapshot = { folder, at: from, files: {}, known: k, whys: {}, dirs: [...w.dirs.keys()], parts: w.parts, cut: w.cut, unread: [...w.unread, ...w.deep] }
  for (const { rel, kind } of w.entries) {
    const why = kind === "dir" ? null : judge(rel, kind === "link")
    if (!why) continue
    const p = path.join(folder, rel)
    try {
      const hash = hashOf(p, rights)
      copyEntry(p, path.join(into, "files", rel), rights)
      snap.files[rel] = hash
    } catch (e) {
      if (codeOf(e) !== "ENOENT") snap.unread.push(rel)
      continue
    }
    if (!runsByItself(rel)) snap.whys[rel] = why
  }
  fs.writeFileSync(path.join(into, "snapshot.json"), JSON.stringify(snap), { mode: 0o600 })
  return snap
}

function copyEntry(from: string, to: string, rights: Rights): void {
  const st = fs.lstatSync(at(from))
  fs.mkdirSync(at(path.dirname(to)), { recursive: true, mode: 0o700 })
  if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(at(from), { encoding: "buffer" }), at(to))
  else if (st.isFile()) {
    rights.with([from], () => fs.copyFileSync(at(from), at(to)))
    fs.chmodSync(at(to), 0o600)
  }
}

export interface Finding {
  fileId: string
  rel: string
  why: SetAsideWhy
  /** The snapshot had it: put the one from before back after moving this out. */
  restore: boolean
  /** The rights that one had. */
  mode?: number
  moved: boolean
  restored: boolean
  /** Nothing kept of it (a pipe or a device: removed, not stored). */
  dropped?: boolean
  /** Nothing stood there at the end: the session had taken it away, and the one from before was only put back. */
  gone?: boolean
}

/**
 * What the check couldn't deal with. `not_moved`: it still lies there; `bits`: its extra rights couldn't be taken off; `unread`: nobody could look into
 * it; `unsure`: whether it was there before can't be told; `not_back`: what was there before couldn't be put back.
 */
export type LeftHow = "not_moved" | "bits" | "unread" | "unsure" | "not_back"
export interface Left {
  id: string
  rel: string
  how: LeftHow
  why: SetAsideWhy
  /** The session found it so and couldn't get in either. The person hears of it and has nothing to decide. */
  before?: true
}

export interface EndPlan {
  format: 1
  sessionId: string
  folder: string
  at: number
  findings: Finding[]
  stripped: string[]
  cut: boolean
  left?: Left[]
}

const newFileId = (): string => `sa-${randomBytes(5).toString("hex")}`
export const ASIDE_ID = /^sa-[0-9a-f]{10}$/
export const ASIDE_CHARS = 13
export const LEFT_ID = /^left-[0-9a-f]{10}$/
const leave = (plan: EndPlan, rel: string, how: LeftHow, why: SetAsideWhy = "restored_away", before = false): void => {
  const left = (plan.left ??= [])
  if (!left.some((l) => l.rel === rel && l.how === how)) left.push({ id: `left-${randomBytes(5).toString("hex")}`, rel, how, why, ...(before ? { before } : {}) })
}

function snapshotIn(snapDir: string, folder: string, startedAt: number): Snapshot {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(snapDir, "snapshot.json"), "utf8")) as Snapshot
    if (typeof s.files === "object" && Array.isArray(s.dirs)) return { ...EMPTY(folder, startedAt), ...s }
  } catch {
    /* then nothing of it is known, and only the disk's own times tell new from old */
  }
  return EMPTY(folder, startedAt)
}

/** What the end check will do to `folder`, against the snapshot in `snapDir`. Strips setuid and setgid bits now. `startedAt`: for when the snapshot is lost. */
export async function planEndCheck(o: { folder: string; snapDir: string; sessionId: string; at: number; startedAt?: number; rights: Rights }): Promise<EndPlan> {
  const { rights } = o
  const plan: EndPlan = { format: 1, sessionId: o.sessionId, folder: o.folder, at: o.at, findings: [], stripped: [], cut: false, left: [] }
  // A folder that is gone (or is a link now) holds nothing to check, and nothing is put into it.
  if (!statOf(o.folder)?.isDirectory()) return plan
  const snap = snapshotIn(o.snapDir, o.folder, o.startedAt ?? 0)
  const w = await walk(o.folder, rights, true)
  plan.cut = w.cut || snap.cut
  for (const rel of w.unread) leave(plan, rel, "unread", "restored_away", snap.unread.includes(rel))

  // ---- What couldn't be seen at the start
  const blind = (rel: string): boolean => snap.cut || isIn(rel, snap.unread)
  /** Whether the session can have made or changed it, by when the disk says that it, or a folder on its way, last changed. */
  const touched = (e: Pick<Entry, "rel" | "changedMs">): "yes" | "maybe" | "no" => {
    if (e.changedMs >= snap.at) return "yes"
    for (let up = path.posix.dirname(e.rel); up !== "."; up = path.posix.dirname(up)) if ((w.dirs.get(up) ?? 0) >= snap.at) return "maybe"
    return "no"
  }

  const known = { ...snap.known, repositories: [...snap.known.repositories, ...[...w.repositories].filter((r) => blind(r))] }
  const judge = judgeBy(known)
  const dirsThen = new Set(snap.dirs)
  const deep = [...new Set(w.deep.flatMap((rel) => {
    const top = tooDeep(rel, (a) => dirsThen.has(a) || blind(a))
    if (top === null) leave(plan, rel, "unread")
    return top === null ? [] : [top]
  }))]
  const whole = [...deep, ...newRepositories(snap, dirsThen, known.repositories, w).filter((r) => !isIn(r, deep))]
  const wholeSet = new Set(whole)
  const within = (rel: string): boolean => {
    for (let a = rel; a !== "."; a = path.posix.dirname(a)) if (wholeSet.has(a)) return true
    return false
  }
  const now = new Set<string>()
  // Pipes and devices go first: nothing of them is kept, not in a folder that is moved out whole either.
  for (const { rel, kind } of w.entries) if (kind === "special") plan.findings.push({ ...finding(rel, "special", false), dropped: true })
  for (const rel of whole) plan.findings.push(finding(rel, deep.includes(rel) ? "too_deep" : "git_folder", false))
  let n = 0
  for (const e of w.entries) {
    if (++n % REST_ENTRIES === 0) await rest()
    const { rel, kind } = e
    const p = path.join(o.folder, rel)
    if ((e.mode & 0o6000) !== 0 && (kind === "file" || kind === "dir")) {
      try {
        fs.chmodSync(at(p), (statOf(p)!.mode & 0o1777))
        plan.stripped.push(rel)
      } catch {
        leave(plan, rel, "bits")
      }
    }
    if (kind === "dir" || kind === "special" || within(rel)) continue
    try {
      const why = judge(rel, kind === "link")
      if (why) {
        now.add(rel)
        const before = Object.hasOwn(snap.files, rel) ? snap.files[rel] : undefined
        if (before === undefined && blind(rel)) {
          const how = touched(e)
          if (how === "maybe") leave(plan, rel, "unsure", why)
          if (how !== "yes") continue
        }
        if (before !== undefined && before === hashOf(p, rights)) continue
        plan.findings.push(finding(rel, why, before !== undefined, before))
      } else if (kind === "link" && !isInstalled(rel) && !inside(path.resolve(path.dirname(p), linkOf(p)), o.folder)) plan.findings.push(finding(rel, "outside_link", false))
    } catch {
      // It can't be read, so it can't be said to be what it was: it goes, and comes back from the snapshot.
      plan.findings.push(finding(rel, judge(rel, kind === "link") ?? "outside_link", Object.hasOwn(snap.files, rel), snap.files[rel]))
    }
  }
  // One that was there before and is gone now (or something else stands there): the one from before goes back.
  for (const rel of Object.keys(snap.files)) {
    if (now.has(rel) || isIn(rel, w.unread)) continue
    const p = path.join(o.folder, rel)
    const gone = statOf(p) === undefined
    try {
      // The walk was cut short before it came here.
      if (w.cut && !gone && hashOf(p, rights) === snap.files[rel]) continue
    } catch {
      /* it can't be read: it goes, and comes back */
    }
    plan.findings.push({ ...finding(rel, runsByItself(rel) ?? snap.whys[rel] ?? "restored_away", true, snap.files[rel]), moved: gone, ...(gone ? { gone } : {}) })
  }
  return plan
}

/** What lies further in goes with the folder on its way that is the first so far from the top, and new: what lies nearer is the session's work and stays. Null: none is new. */
const FAR_BYTES = 1000
function tooDeep(rel: string, old: (rel: string) => boolean): string | null {
  const ways: string[] = []
  for (let a = path.posix.dirname(rel); a !== "."; a = path.posix.dirname(a)) ways.unshift(a)
  const fresh = ways.filter((a) => !old(a))
  return fresh.find((a) => bytesOf(a) >= FAR_BYTES) ?? null
}

/**
 * What makes a folder a repository to git that wasn't one before: the whole folder when it is new, else what is new in it
 * of the names git goes by. The first ones only: what lies in one goes with it.
 */
function newRepositories(snap: Snapshot, dirs: ReadonlySet<string>, knownNow: readonly string[], w: Walked): string[] {
  const was = new Set(knownNow)
  const out: string[] = []
  const had = new Set<string>()
  const inOne = (rel: string): boolean => {
    for (let a = path.posix.dirname(rel); a !== "."; a = path.posix.dirname(a)) if (had.has(a)) return true
    return false
  }
  for (const r of [...w.repositories].sort((a, b) => a.length - b.length)) {
    if (was.has(r) || inOne(r)) continue
    const those = r !== "" && !dirs.has(r) ? [r] : w.parts[r]!.filter((n) => !(snap.parts[r] ?? []).includes(n)).map((n) => under(r, n))
    for (const x of those) {
      out.push(x)
      had.add(x)
    }
  }
  return out
}

/** `hash`: what the snapshot has of the one from before; it begins with its rights. */
function finding(rel: string, why: SetAsideWhy, restore: boolean, hash?: string): Finding {
  const mode = /^(\d+):/.exec(hash ?? "")?.[1]
  return { fileId: newFileId(), rel, why, restore, ...(restore && mode !== undefined ? { mode: Number(mode) & 0o777 } : {}), moved: false, restored: false }
}

/** Longer ones are kept under their last name alone: with the server's own folders before it the path would be longer than one may be. */
const STORED_BYTES = 2500
export const storedAs = (f: Pick<Finding, "fileId" | "rel">): string => `${f.fileId}/${bytesOf(f.rel) > STORED_BYTES ? path.basename(f.rel) : f.rel}`

/** Up to so many the plan is written after each step; of more, twice a second: a step done twice is done once. */
const SAVED_EACH = 200
const SAVED_MS = 500

/**
 * Carries out `plan` (kept by `save`): each finding moved to `store/<fileId>/<rel>`, the snapshot's copy put back where it had one.
 * Safe to run again on a plan half done. What can't be done is in `plan.left`; only `save` can end it early.
 */
export async function applyEndCheck(plan: EndPlan, o: { snapDir: string; store: string; save: (plan: EndPlan) => void; rights: Rights }): Promise<void> {
  const { rights } = o
  let saved = performance.now()
  const step = (sure: boolean): void => {
    if (!sure && plan.findings.length > SAVED_EACH && performance.now() - saved < SAVED_MS) return
    o.save(plan)
    saved = performance.now()
  }
  let n = 0
  for (const f of plan.findings) {
    if (++n % 50 === 0) await rest()
    if (!f.moved) {
      try {
        const p = path.join(plan.folder, f.rel)
        const st = thereNow(p, rights)
        if (st && f.dropped) rights.with([path.dirname(p)], () => fs.rmSync(at(p), { force: true, recursive: false }))
        else if (st) {
          // A copy left by a stop half-way is started again from the original, which is only removed last.
          if (!st.isDirectory()) fs.rmSync(path.join(o.store, f.fileId), { recursive: true, force: true })
          moveOut(p, st, path.join(o.store, storedAs(f)), rights)
        }
      } catch {
        leave(plan, f.rel, "not_moved", f.why)
        step(false)
        continue
      }
      f.moved = true
      step(f.restore)
    }
    if (f.restore && !f.restored) {
      try {
        restoreFromSnapshot(o.snapDir, plan.folder, f, path.join(o.store, f.fileId, ".way"), rights)
      } catch {
        leave(plan, f.rel, "not_back", f.why)
        step(false)
        continue
      }
      f.restored = true
      step(true)
    }
  }
  o.save(plan)
}

/** Null: nothing is there. Throws where that can't be told. */
function thereNow(p: string, rights: Rights): fs.Stats | null {
  try {
    return rights.with([path.dirname(p)], () => fs.lstatSync(at(p), { throwIfNoEntry: false })) ?? null
  } catch (e) {
    if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") return null
    throw e
  }
}

/** Moves a file, a link (as a link) or a folder out, across file systems too; the original is removed last. */
function moveOut(from: string, st: fs.Stats, to: string, rights: Rights): void {
  fs.mkdirSync(at(path.dirname(to)), { recursive: true, mode: 0o700 })
  const dir = path.dirname(from)
  try {
    // A folder is written in as well when it gets another one above it.
    rights.with(st.isDirectory() ? [dir, from] : [dir], () => fs.renameSync(at(from), at(to)))
    rights.forget(from)
    if (!st.isSymbolicLink()) fs.chmodSync(at(to), (st.mode & 0o777) | (st.isDirectory() ? 0o700 : 0o400))
    return
  } catch (e) {
    if (codeOf(e) !== "EXDEV") throw e
  }
  if (st.isDirectory()) {
    fs.mkdirSync(at(to), { recursive: true, mode: 0o700 })
    let failed: unknown
    for (const { name } of rights.with([from], () => kindsIn(from))) {
      try {
        const p = path.join(from, name)
        moveOut(p, rights.with([from], () => fs.lstatSync(at(p))), path.join(to, name), rights)
      } catch (e) {
        failed ??= e
      }
    }
    if (failed !== undefined) throw failed
    rights.with([dir], () => fs.rmdirSync(at(from)))
    rights.forget(from)
    return
  }
  const tmp = `${to}.part`
  fs.rmSync(at(tmp), { force: true })
  if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(at(from), { encoding: "buffer" }), at(tmp))
  else rights.with([from], () => fs.copyFileSync(at(from), at(tmp)))
  fs.renameSync(at(tmp), at(to))
  rights.with([dir], () => fs.unlinkSync(at(from)))
  rights.forget(from)
}

/**
 * Makes the way to `folder/rel`'s parent of real folders. Anything else on the way (a link, a file) is moved to
 * `aside` first, so nothing is ever written through a link. False when the way can't be made.
 */
function makeWay(folder: string, rel: string, aside: string, rights: Rights): boolean {
  let to = folder
  for (const part of rel.split("/").slice(0, -1)) {
    if (part === "" || part === "." || part === "..") return false
    const up = to
    to = path.join(to, part)
    const st = thereNow(to, rights)
    if (st?.isDirectory()) continue
    if (st) moveOut(to, st, path.join(aside, path.relative(folder, to)), rights)
    rights.with([up], () => fs.mkdirSync(at(to), { mode: 0o755 }))
  }
  return true
}

function restoreFromSnapshot(snapDir: string, folder: string, f: Finding, aside: string, rights: Rights): void {
  const from = path.join(snapDir, "files", f.rel)
  const st = fs.lstatSync(at(from))
  if (!makeWay(folder, f.rel, aside, rights)) throw new Error("no way there")
  const to = path.join(folder, f.rel)
  const there = thereNow(to, rights)
  if (there) moveOut(to, there, path.join(aside, f.rel), rights)
  rights.with([path.dirname(to)], () => (st.isSymbolicLink() ? fs.symlinkSync(fs.readlinkSync(at(from), { encoding: "buffer" }), at(to)) : fs.copyFileSync(at(from), at(to))))
  if (st.isFile()) fs.chmodSync(at(to), f.mode ?? 0o600)
}

/**
 * Puts a set-aside file back (the owner's choice, after their yes). Never through a link on the way into the folder;
 * a plain file there now is replaced. Says why not, or "done".
 */
export function putBack(stored: string, folder: string, rel: string, rights: Rights): "done" | "stored_gone" | "way_blocked" | "folder_gone" {
  if (rel.split("/").some((p) => p === "" || p === "." || p === "..")) return "way_blocked"
  const st = statOf(stored)
  if (!st || !(st.isFile() || st.isSymbolicLink() || st.isDirectory())) return "stored_gone"
  if (!statOf(folder)?.isDirectory()) return "folder_gone"
  try {
    let dir = folder
    for (const part of rel.split("/").slice(0, -1)) {
      const up = dir
      dir = path.join(dir, part)
      const there = thereNow(dir, rights)
      if (there && !there.isDirectory()) return "way_blocked"
      if (!there) rights.with([up], () => fs.mkdirSync(at(dir), { mode: 0o755 }))
    }
    const to = path.join(folder, rel)
    const there = thereNow(to, rights)
    if (there && (st.isDirectory() || !there.isFile())) return "way_blocked"
    if (st.isDirectory()) {
      moveOut(stored, st, to, rights)
      return "done"
    }
    const tmp = path.join(dir, `.put-back-${randomBytes(6).toString("hex")}`)
    rights.with([dir], () => (st.isSymbolicLink() ? fs.symlinkSync(fs.readlinkSync(at(stored), { encoding: "buffer" }), at(tmp)) : fs.copyFileSync(at(stored), at(tmp))))
    if (st.isFile()) fs.chmodSync(at(tmp), st.mode & 0o777)
    fs.renameSync(at(tmp), at(to))
    rights.forget(to)
    fs.rmSync(at(stored), { force: true })
    return "done"
  } catch (e) {
    if (["EACCES", "EPERM", "EROFS", "ENOTDIR", "ELOOP", "ENAMETOOLONG"].includes(codeOf(e))) return "way_blocked"
    throw e
  }
}

/** Whether something stands at `folder/rel` now (for the confirmation's words). */
export function standsThere(folder: string, rel: string): boolean {
  return statOf(path.join(folder, rel)) !== undefined
}
