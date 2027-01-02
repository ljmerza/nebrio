/**
 * `folders.suggest` and `folders.create_project` (PROTOCOL §6.7, SAFETY CS-39, CS-48).
 *
 * An offer is a folder a session may start in, by its real path, so that one folder is offered once under however many names it was used. On a Mac a
 * protected place is offered by its path alone (`computerMayAsk`), never touched to find out; `computerAsking` names one the computer is asking about now.
 */
import * as path from "node:path"
import type { FolderToStartIn, RequestOf, Reply } from "../../codec/src/index.ts"
import { readConfig } from "./changes/repo.ts"
import { clean } from "./guard.ts"
import { Judge } from "./judge.ts"
import { CLOSED_ANYWHERE, containsClosedRun, secretName } from "./names.ts"
import { errnoOf, realFs, type Fsx } from "./ports.ts"
import { FOLDERS } from "./values.ts"
import { fileRefused, forbidden, invalid } from "./words.ts"

export interface FolderPlace {
  folder: string
  latestUseAt?: number
}

export interface FoldersDeps {
  judge: Judge
  /** Folders sessions have run in, with when (the watcher's sessions and history). */
  places(): Iterable<FolderPlace>
  fs?: Fsx
}

/** The two ways git's documentation has of writing an address elsewhere ("Git URLs"): one with its scheme, and `who@host:path` as `scp` takes it. */
const WITH_SCHEME = /^(?:git|https?|ssh):\/\/(?:[^/]*@)?([^/\s]+)\/+(\S+)$/i
const AS_SCP = /^(?:[^@/:\s]+@)?([^@/:\s]{2,}):(?!\/\/)\/*(\S+)$/

/** Which repository a remote's address means, without who fetches it or how: `git@github.com:priya/orchard.git` is `github.com/priya/orchard`. */
export function repositoryName(address: string): string | undefined {
  const [, host, where] = WITH_SCHEME.exec(address) ?? AS_SCP.exec(address) ?? []
  if (host === undefined || where === undefined) return undefined
  const name = `${host.toLowerCase()}/${where.replace(/\/+$/, "").replace(/\.git$/, "")}`
  return name.length <= FOLDERS.repositoryLetters ? clean(name, "line").text : undefined
}

/**
 * How near a folder is to what was typed, 0 the nearest; undefined when it isn't meant. The nearer the fewer other folders would do as well: its name
 * begins so, has it in it, has it with one slip of the finger, the path has it, the name has its letters in their order (`gs` for `garden-sensors`).
 */
export function nearness(o: { name: string; path: string }, typed: string): number | undefined {
  const [name, whole, t] = [o.name.toLowerCase(), o.path.toLowerCase(), typed.toLowerCase()]
  const ways = [() => name.startsWith(t), () => name.includes(t), () => t.length >= FOLDERS.slipFrom && hasWithSlip(name, t), () => whole.includes(t), () => hasInOrder(name, t)]
  const n = ways.findIndex((way) => way())
  return n < 0 ? undefined : n
}

/** A letter too many, one left out, one for another, or two that changed places. From wherever it begins, all is right up to the slip and after it. */
function hasWithSlip(name: string, typed: string): boolean {
  for (let from = 0; from < name.length; from++) {
    let same = 0
    while (same < typed.length && name[from + same] === typed[same]) same++
    const there = name.slice(from + same)
    const t = typed.slice(same)
    if (there.startsWith(t.slice(1)) || there.startsWith(t, 1) || there.startsWith(t.slice(1), 1)) return true
    if (t.length > 1 && there.startsWith(t[1]! + t[0]! + t.slice(2))) return true
  }
  return false
}

function hasInOrder(name: string, typed: string): boolean {
  let at = -1
  return [...typed].every((letter) => (at = name.indexOf(letter, at + 1)) >= 0)
}

/** Names as a person sorts them: `row-9` before `row-10`. */
const byName = (a: FolderToStartIn, b: FolderToStartIn): number => a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.path < b.path ? -1 : 1)

/** By name, the working copies of one repository together where the first of them stands. */
function copiesTogether(offers: FolderToStartIn[]): FolderToStartIn[] {
  const groups = new Map<string, FolderToStartIn[]>()
  for (const o of offers.sort(byName)) {
    // A path begins with `/`, a repository's name never does.
    const key = o.repository ?? o.path
    groups.set(key, [...(groups.get(key) ?? []), o])
  }
  return [...groups.values()].flat()
}

/** Folders the search doesn't go into: what was fetched, not made (npm's documentation, 'folders'), and what programs keep (Snapcraft's, 'Data locations'). */
const NOT_SEARCHED: ReadonlySet<string> = new Set(["node_modules", "snap"])

export class Folders {
  readonly #d: FoldersDeps
  readonly #fs: Fsx

  constructor(d: FoldersDeps) {
    this.#d = d
    this.#fs = d.fs ?? realFs
  }

  /** One folder as an offer, or null when no session may start in it or it isn't one. */
  async #offer(folder: string, latestUseAt?: number): Promise<FolderToStartIn | null> {
    const judge = this.#d.judge
    const asked = path.resolve(folder)
    const made = (at: string, more: { computerMayAsk: boolean; repository?: string }): FolderToStartIn => {
      const name = path.basename(at)
      return { path: at, name, ...(latestUseAt !== undefined ? { latestUseAt } : {}), hidden: name.startsWith("."), ...more }
    }
    const led = await judge.resolveOpen(asked, false)
    if (led.kind === "protected") return judge.judgeReal(led.at, "session_folder", asked).open ? made(asked, { computerMayAsk: true }) : null
    if (led.kind !== "ok" || !led.stat.isDirectory() || !judge.judgeReal(led.real, "session_folder", asked).open) return null
    const repository = await this.#repository(led.real)
    return made(led.real, { computerMayAsk: false, ...(repository !== undefined ? { repository } : {}) })
  }

  /** The repository a working copy belongs to, by the address of its `origin`. No program is run for it (CS-47). */
  async #repository(folder: string): Promise<string | undefined> {
    let at = path.join(folder, ".git")
    const git = await this.#fs.lstat(at).catch(() => null)
    if (!git) return undefined
    // Git's documentation, 'gitrepository-layout': where `.git` is a file it says where the real one is, and `commondir` there where the shared settings are.
    if (git.isFile()) {
      const said = /^gitdir: (.+)$/m.exec((await this.#small(at)) ?? "")?.[1]
      if (said === undefined) return undefined
      at = path.resolve(folder, said)
      at = path.resolve(at, (await this.#small(path.join(at, "commondir")))?.trim() ?? "")
    }
    const address = readConfig((await this.#small(path.join(at, "config"))) ?? "").get("remote.origin.url")
    return address === undefined ? undefined : repositoryName(address)
  }

  /** The beginning of a small file, if the judge opens it. */
  async #small(p: string): Promise<string | undefined> {
    const o = await this.#d.judge.openJudged(p, "view", "file")
    if (!o.ok) return undefined
    try {
      const { buffer, bytesRead } = await o.handle.read(Buffer.alloc(FOLDERS.settingsBytes), 0, FOLDERS.settingsBytes, 0)
      return buffer.toString("utf8", 0, bytesRead)
    } catch {
      return undefined
    } finally {
      await o.handle.close().catch(() => {})
    }
  }

  // ---- folders.suggest ------------------------------------------------------------------------------------------------

  async suggest(req: RequestOf<"folders.suggest">): Promise<Reply<"folders.suggest">> {
    const judge = this.#d.judge
    const typed = (req.query ?? "").trim()
    const meant = (o: FolderToStartIn): boolean => (req.hidden === true || !o.hidden) && nearness(o, typed) !== undefined
    // The nearest first; what is as near stays in its order. With nothing typed all are as near.
    const nearest = (offers: FolderToStartIn[]): FolderToStartIn[] => offers.sort((a, b) => nearness(a, typed)! - nearness(b, typed)!)
    const projectsFolder = judge.projectsFolder()

    const used = await this.#used(req.near)
    const fitting = [...used.values()].filter(meant)
    const recent = nearest([...fitting]).slice(0, FOLDERS.recent)
    const shown = new Set(recent.map((o) => o.path))
    const projects = copiesTogether(await this.#projects(projectsFolder, (at) => (shown.has(at) ? null : this.#offer(at, used.get(at)?.latestUseAt)), meant))
    // Whatever lies in the projects folder has its place there.
    const further = (at: string): boolean => !shown.has(at) && (projectsFolder === null || !`${at}/`.startsWith(`${projectsFolder}/`))
    const elsewhere = fitting.filter((o) => further(o.path)).slice(0, FOLDERS.elsewhere)
    if (typed !== "") {
      for (const o of elsewhere) shown.add(o.path)
      elsewhere.push(...(await this.#search((o) => further(o.path) && meant(o), FOLDERS.elsewhere - elsewhere.length)))
    }
    const computerAsking = judge.computerAsking()
    return { ok: { recent, projects, elsewhere: nearest(elsewhere), ...(computerAsking !== undefined ? { computerAsking } : {}) } }
  }

  /** Every folder sessions ran in that can be offered, by its real path, the last used first; before them the one that is asked from, where no session ran yet. */
  async #used(near: string | undefined): Promise<Map<string, FolderToStartIn>> {
    const places = [...this.#d.places()].filter((p) => path.isAbsolute(p.folder)).sort((a, b) => (b.latestUseAt ?? 0) - (a.latestUseAt ?? 0))
    const out = new Map<string, FolderToStartIn>()
    const tried = new Set<string>()
    for (const { folder, latestUseAt } of places) {
      if (tried.has(path.resolve(folder))) continue
      tried.add(path.resolve(folder))
      const o = await this.#offer(folder, latestUseAt)
      if (o && !out.has(o.path)) out.set(o.path, o)
    }
    const from = near !== undefined && path.isAbsolute(near) ? await this.#offer(near) : null
    return from && !out.has(from.path) ? new Map([[from.path, from], ...out]) : out
  }

  /** What stands in the projects folder. */
  async #projects(folder: string | null, offer: (at: string) => Promise<FolderToStartIn | null> | null, meant: (o: FolderToStartIn) => boolean): Promise<FolderToStartIn[]> {
    const opened = folder === null ? null : await this.#d.judge.openJudged(folder, "list", "folder")
    if (!opened?.ok) return []
    let names: string[]
    try {
      names = await this.#fs.readdir(Judge.throughHandle(opened.handle, opened.real))
    } catch {
      return []
    } finally {
      await opened.handle.close().catch(() => {})
    }
    const out: FolderToStartIn[] = []
    for (const name of names.sort()) {
      const o = await offer(path.join(opened.real, name))
      if (o && meant(o)) out.push(o)
      if (out.length === FOLDERS.projects) break
    }
    return out
  }

  /** Folder names under home that were meant, the least deep first, as many and as long as `FOLDERS` allows. A hidden folder is offered, but not gone into. */
  async #search(meant: (o: FolderToStartIn) => boolean, most: number): Promise<FolderToStartIn[]> {
    const judge = this.#d.judge
    const until = performance.now() + FOLDERS.searchMs
    const out: FolderToStartIn[] = []
    let looked = 0
    let level = [judge.home]
    for (let depth = 0; depth <= FOLDERS.depth; depth++) {
      const next: string[] = []
      for (const folder of level) {
        for (const name of (await this.#fs.readdir(folder).catch(() => [])).sort()) {
          if (out.length >= most || ++looked > FOLDERS.searched || performance.now() > until) return out
          const at = path.join(folder, name)
          if (judge.protectedRoot(at) !== null || !judge.judgeReal(at, "chooser").open) continue
          // Not through a link: what it leads to is found where it is.
          if (!(await this.#fs.lstat(at).catch(() => null))?.isDirectory()) continue
          const o: FolderToStartIn = { path: at, name, hidden: name.startsWith("."), computerMayAsk: false }
          if (meant(o)) out.push(o)
          if (!o.hidden && !NOT_SEARCHED.has(name)) next.push(at)
        }
      }
      level = next
    }
    return out
  }

  // ---- folders.create_project -----------------------------------------------------------------------------------------

  async createProject(req: RequestOf<"folders.create_project">): Promise<Reply<"folders.create_project">> {
    const { name } = req
    const wrong = whyNoFolderName(name)
    if (wrong !== undefined) return { refused: invalid(wrong, "name") }
    const judge = this.#d.judge
    const projects = judge.projectsFolder()
    if (projects === null) return { refused: forbidden("The projects folder isn't set to a safe place, so nothing can be made in it. Set it on the computer.") }
    const into = await judge.resolve(projects, true)
    if (into.kind !== "ok" || !into.stat.isDirectory()) return { refused: fileRefused(into.kind === "no_permission" ? "no_permission" : "gone", { of: "folder" }) }
    const at = path.join(into.real, name)
    try {
      await this.#fs.mkdir(at, 0o755)
    } catch (e) {
      const code = errnoOf(e)
      if (code === "ENAMETOOLONG") return { refused: invalid(TOO_LONG, "name") }
      // One that is there already is the answer to the same asked again.
      if (code !== "EEXIST") return { refused: fileRefused(code === "EACCES" || code === "EPERM" || code === "EROFS" ? "no_permission" : "gone", { of: "folder" }) }
      if ((await this.#fs.lstat(at).catch(() => null))?.isDirectory() === false) return { refused: fileRefused("not_folder") }
    }
    const v = await judge.verdict(at, "list")
    return v.open ? { ok: { path: v.real } } : { refused: fileRefused(v.why, { of: "folder" }) }
  }
}

const TOO_LONG = "That name is too long for the disk your projects are on. Take a shorter one."

/** Why a name makes no good folder (PROTOCOL §6.7: the app says the same as the person types), or undefined. */
function whyNoFolderName(name: string): string | undefined {
  if (name.includes("/")) return "A folder name can't contain '/'."
  if (name.startsWith(".")) return "A folder name can't start with '.'."
  if (/\p{Cc}/u.test(name)) return "A folder name can't contain control characters."
  if ([...name].length > FOLDERS.name) return `A folder name can be at most ${FOLDERS.name} characters.`
  if (name.trim() === "") return "A folder name needs at least one letter."
  if (name !== name.trim()) return "A folder name can't start or end with a space."
  if (secretName(name) || containsClosedRun([name], CLOSED_ANYWHERE)) return "That name is kept for files with secrets."
  return undefined
}
