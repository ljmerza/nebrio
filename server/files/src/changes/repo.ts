/**
 * Finding a folder's repository and what its small files say: `HEAD`, refs, the settings that matter for reading, a
 * worktree's own folder. Nothing a repository names is followed but to where git itself would have put it (NS-3): its
 * own `.git`, a worktree's own main repository (which must know the worktree), a submodule's place in the repository
 * above it. Each is judged as a file asked for would be, before it is touched.
 */
import * as path from "node:path"
import { FILES, REPO } from "../values.ts"
import { inside, NotPlain, Place, realOf, Stop, toWords, type Budget } from "./disk.ts"
import { goodPath } from "./gitindex.ts"
import { ID, Objects, readCommit, type Commit, type ObjectCache } from "./objects.ts"

/** Whether a device may open what is at this real path. */
export type May = (real: string) => boolean

export interface Found {
  /** The working files' first folder. */
  root: Place
  /** The folder looked at, below `root` (raw, "" for the root itself). */
  prefix: string
  /** Where `HEAD` and the index are. */
  own: Place
  /** Where refs, objects and settings are. */
  common: Place
  worktree: boolean
}

const unsupported = (): Stop => new Stop("repository_unsupported")

/** The repository a folder is in; null when it is in none. Throws `Stop` when there is one that can't be read. */
export function findRepository(folder: Place, may: May): Found | null {
  let root = folder
  for (;;) {
    const st = root.lstat(".git")
    if (st) {
      const f = st.isDirectory() ? plain(root) : st.isSymbolicLink() ? linked(root, may) : st.isFile() ? pointed(root, may) : undefined
      if (!f) throw unsupported()
      return { ...f, root, prefix: folder.raw === root.raw ? "" : folder.raw.slice(root.raw === "/" ? 1 : root.raw.length + 1) }
    }
    const up = path.dirname(root.raw)
    if (up === root.raw || !may(toWords(up))) return null
    root = new Place(up)
  }
}

type Dirs = Pick<Found, "common" | "own" | "worktree">

function plain(root: Place): Dirs {
  const own = root.sub(".git")
  if (own.lstat("commondir")) throw unsupported()
  return { own, common: own, worktree: false }
}

function linked(root: Place, may: May): Dirs {
  const to = realOf(root.at(".git"))
  if (to === undefined || !inside(to, root.raw) || !may(toWords(to))) throw unsupported()
  const own = new Place(to)
  if (own.lstat("commondir")) throw unsupported()
  return { own, common: own, worktree: false }
}

/** A path another file names: judged as it stands, then where it really leads. Never touched when it may not be opened. */
function follow(from: Place, said: string, may: May): string {
  if (said === "" || said.includes("\0")) throw unsupported()
  const asked = path.resolve(from.raw, said)
  if (!may(toWords(asked))) throw unsupported()
  const to = realOf(asked)
  if (to === undefined || !may(toWords(to))) throw unsupported()
  return to
}

function line(p: Place, name: string): string | undefined {
  try {
    return p.read(name, REPO.lineBytes)?.toString("latin1").replace(/[\r\n]+$/, "")
  } catch (e) {
    if (e instanceof NotPlain || e instanceof Stop) throw unsupported()
    throw e
  }
}

/** `.git` is a file that says where: a worktree or a submodule. */
function pointed(root: Place, may: May): Dirs {
  const said = /^gitdir: (.+)$/.exec(line(root, ".git") ?? "")?.[1]
  if (said === undefined) throw unsupported()
  const own = new Place(follow(root, said, may))
  // Outside this folder only what has a worktree's own place is asked for more.
  const common = inside(own.raw, root.raw) || path.basename(path.dirname(own.raw)) === "worktrees" ? line(own, "commondir") : undefined
  if (common !== undefined) {
    // A worktree: the main repository must know this very folder as one of its own.
    const main = new Place(follow(own, common, may))
    const back = line(own, "gitdir")
    const known = back !== undefined && path.resolve(own.raw, back) === root.at(".git")
    const real = back !== undefined && !known ? realOf(path.dirname(path.resolve(own.raw, back))) === root.raw && path.basename(back) === ".git" : known
    if (!real || path.dirname(own.raw) !== main.at("worktrees") || !main.lstat("objects")?.isDirectory()) throw unsupported()
    return { own, common: main, worktree: true }
  }
  if (inside(own.raw, root.raw)) return { own, common: own, worktree: false }
  // A submodule: its files are kept by the repository above.
  const m = /^(.*)\/\.git\/modules\/.+$/.exec(own.raw)
  if (m && m[1] !== "" && inside(root.raw, m[1]!) && may(toWords(m[1]!))) return { own, common: own, worktree: false }
  throw unsupported()
}

// ---------------------------------------------------------------------------------------------------------------------

/** Settings by `section.subsection.name`, sections and names in small letters. Nothing in them is ever run or included. */
export function readConfig(text: string): Map<string, string> {
  const out = new Map<string, string>()
  let section = ""
  for (const raw of text.split("\n").slice(0, REPO.configLines)) {
    if (raw.length > FILES.path) continue
    const l = raw.trim()
    if (l === "" || l[0] === "#" || l[0] === ";") continue
    const s = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(l)
    if (s) {
      section = s[1]!.toLowerCase() + (s[2] !== undefined ? `.${s[2].replace(/\\(.)/g, "$1")}` : "")
      continue
    }
    const eq = l.indexOf("=")
    const name = (eq < 0 ? l : l.slice(0, eq)).trim().toLowerCase()
    if (!/^[a-z][a-z0-9-]*$/.test(name)) continue
    let v = eq < 0 ? "true" : l.slice(eq + 1).trim()
    if (v.startsWith('"')) v = v.slice(1, v.indexOf('"', 1) < 0 ? undefined : v.indexOf('"', 1))
    else v = v.replace(/\s+[#;].*$/, "")
    out.set(`${section}.${name}`, v)
  }
  return out
}

/** Extensions that change nothing for whoever only reads. */
const HARMLESS = new Set(["noop", "partialclone", "preciousobjects", "relativeworktrees", "worktreeconfig"])

export class Repository {
  readonly found: Found
  readonly objects: Objects
  readonly config: Map<string, string>
  readonly budget: Budget
  /** It borrows objects from a place that isn't read: what is missing may be there. */
  readonly borrowsElsewhere: boolean
  #packed: Map<string, string> | undefined
  #shallow: ReadonlySet<string> | undefined

  /** `endsAt`: where the history ends, whatever the repository itself says of it. */
  constructor(found: Found, may: May, budget: Budget, cache: ObjectCache, o: { objectMax?: number; endsAt?: ReadonlySet<string> } = {}) {
    this.#shallow = o.endsAt
    this.found = found
    this.budget = budget
    const text = this.#small(found.common, "config", REPO.configBytes)
    this.config = readConfig(text ?? "")
    const version = Number(this.config.get("core.repositoryformatversion") ?? "0")
    if (version !== 0 && version !== 1) throw unsupported()
    for (const [k, v] of this.config) {
      if (!k.startsWith("extensions.")) continue
      const e = k.slice(11)
      if (HARMLESS.has(e) || (e === "objectformat" && v === "sha1") || (e === "refstorage" && v === "files")) continue
      throw unsupported()
    }
    const places = [found.common.sub("objects")]
    let elsewhere = false
    for (let i = 0; i < places.length; i++) {
      const said = this.#small(places[i]!, "info/alternates", 8 * REPO.lineBytes)
      for (const l of (said ?? "").split("\n")) {
        if (l === "" || l[0] === "#") continue
        let to: string | undefined
        try {
          to = follow(places[i]!, l, may)
        } catch {
          to = undefined
        }
        const mine = to !== undefined && (inside(to, found.root.raw) || inside(to, found.common.raw))
        if (!mine || places.length >= 6) elsewhere = true
        else if (!places.some((p) => p.raw === to)) places.push(new Place(to!))
      }
    }
    this.borrowsElsewhere = elsewhere
    this.objects = new Objects(places, budget, cache, o.objectMax)
  }

  #small(p: Place, name: string, max: number): string | undefined {
    try {
      return p.read(name, max)?.toString("latin1")
    } catch (e) {
      if (e instanceof NotPlain || e instanceof Stop) throw unsupported()
      throw e
    }
  }

  /** What `HEAD` says: the branch (raw, without `refs/heads/`) and the commit, each when there is one. */
  head(): { branch?: string; id?: string } {
    const said = this.#small(this.found.own, "HEAD", REPO.lineBytes)?.replace(/[\r\n]+$/, "")
    if (said === undefined) throw unsupported()
    if (ID.test(said)) return { id: said }
    const ref = /^ref: *(refs\/.+)$/.exec(said)?.[1]
    if (ref === undefined || !goodPath(ref)) throw unsupported()
    const id = this.ref(ref)
    return { ...(ref.startsWith("refs/heads/") ? { branch: ref.slice(11) } : {}), ...(id !== undefined ? { id } : {}) }
  }

  /** The commit a ref names, through other refs. */
  ref(name: string, depth = 0): string | undefined {
    const said = this.#refSays(name)
    if (said === undefined) return undefined
    if (ID.test(said)) return said
    const next = /^ref: *(refs\/.+)$/.exec(said)?.[1]
    return next !== undefined && depth < 5 ? this.ref(next, depth + 1) : undefined
  }

  /** The ref another ref stands for (`refs/remotes/origin/HEAD`). */
  symbolic(name: string): string | undefined {
    return /^ref: *(refs\/.+)$/.exec(this.#refSays(name) ?? "")?.[1]
  }

  #refSays(name: string): string | undefined {
    if (!name.startsWith("refs/") || name.length > REPO.refLetters || !goodPath(name)) return undefined
    const loose = this.#small(this.found.common, name, REPO.lineBytes)?.replace(/[\r\n]+$/, "")
    return loose ?? this.#inPacked().get(name)
  }

  #inPacked(): Map<string, string> {
    if (!this.#packed) {
      this.#packed = new Map()
      const text = this.#small(this.found.common, "packed-refs", REPO.packedRefsBytes) ?? ""
      for (const l of text.split("\n")) {
        this.budget.tick()
        if (l[40] === " " && l[0] !== "#") this.#packed.set(l.slice(41), l.slice(0, 40))
      }
    }
    return this.#packed
  }

  /** Whether there is a reference of exactly this name, whatever it says. */
  names(name: string): boolean {
    // A folder of references is none itself.
    if (this.found.common.lstat(name)?.isDirectory()) return this.#inPacked().has(name)
    return this.#refSays(name) !== undefined
  }
  /** Whether there is a reference in the folder of this name. */
  namesBelow(name: string): boolean {
    for (const k of this.#inPacked().keys()) if (k.startsWith(`${name}/`)) return true
    const below = (dir: string): boolean => (this.found.common.list(dir) ?? []).some((e) => (e.kind === "folder" ? below(`${dir}/${e.name}`) : true))
    try {
      return below(name)
    } catch (e) {
      if (e instanceof NotPlain) return this.found.common.lstat(name)?.isDirectory() !== false
      throw e
    }
  }
  /**
   * Every reference below a folder of them (`refs/heads`), by its whole name, with the id it leads to; undefined
   * for one that can't be told. Names git itself wouldn't take are passed over, as it does.
   */
  refsBelow(dir: string, max: number = REPO.refs): Map<string, string | undefined> {
    const names = new Set<string>()
    const put = (n: string): void => {
      this.budget.tick()
      if (!goodPath(n) || n.endsWith(".lock")) return
      names.add(n)
      if (names.size > max) throw new Stop("too_large")
    }
    for (const k of this.#inPacked().keys()) if (k.startsWith(`${dir}/`)) put(k)
    const walk = (d: string): void => {
      for (const e of this.found.common.list(d) ?? []) e.kind === "folder" ? walk(`${d}/${e.name}`) : put(`${d}/${e.name}`)
    }
    walk(dir)
    return new Map([...names].sort().map((n) => [n, this.ref(n)]))
  }
  /** The packed references are read again the next time. */
  forget(): void {
    this.#packed = undefined
  }

  commit(id: string): Commit {
    const c = readCommit(this.objects.need(id, "commit"))
    // Where a shallow copy ends, the parents a commit names were never fetched.
    this.#shallow ??= new Set((this.#small(this.found.common, "shallow", REPO.shallowBytes) ?? "").split("\n"))
    return this.#shallow.has(id) ? { ...c, parents: [] } : c
  }

  remotes(): string[] {
    const out = new Set<string>()
    for (const k of this.config.keys()) {
      const m = /^remote\.(.+)\.[a-z0-9-]+$/.exec(k)
      if (m) out.add(m[1]!)
    }
    return [...out]
  }

  /** What a branch follows: its ref here, and its name as a person says it. */
  upstream(branch: string): { ref: string; name: string; remote: string } | undefined {
    const remote = this.config.get(`branch.${branch}.remote`)
    const merge = this.config.get(`branch.${branch}.merge`)
    if (remote === undefined || merge === undefined || !merge.startsWith("refs/heads/")) return undefined
    const short = merge.slice(11)
    if (remote === ".") return { ref: merge, name: short, remote }
    return { ref: `refs/remotes/${remote}/${short}`, name: `${remote}/${short}`, remote }
  }

  /** The repository's main branch: what its remote calls its head, else `main`, else `master` . */
  mainBranch(branch: string | undefined): string | undefined {
    const all = this.remotes()
    const followed = branch !== undefined ? this.upstream(branch)?.remote : undefined
    const remote = followed !== undefined && followed !== "." ? followed : all.includes("origin") ? "origin" : all.length === 1 ? all[0] : undefined
    if (remote !== undefined) {
      const head = this.symbolic(`refs/remotes/${remote}/HEAD`)
      if (head?.startsWith(`refs/remotes/${remote}/`)) return head.slice(`refs/remotes/${remote}/`.length)
    }
    for (const b of ["main", "master"]) if (b === branch || this.ref(`refs/heads/${b}`) !== undefined) return b
    return undefined
  }
}
