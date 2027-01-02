/**
 * Whether a copy's work is in the project (DESIGN §10.18, SAFETY TS-81, TS-82). On this answer copies are thrown
 * away together and by themselves, so every doubt counts as "not back".
 *
 * The copy has no word in it. The session could write everything in its `.git`, so its index, its settings, its own
 * lists of ignored files and what its commits say aren't asked: each file is read and compared with the commit the copy
 * began at. Left out is only what the project itself ignored in that commit. What lies on another branch, in a stash or
 * under a tag is work too.
 */
import { NotPlain, Stop, type Budget, type Place } from "../changes/disk.ts"
import { commitsOf } from "../changes/history.ts"
import { ignored, readIgnore, type Rules } from "../changes/ignore.ts"
import { blobId, FOLDER, ID, InTree, LINK, readTree, SUBMODULE } from "../changes/objects.ts"
import type { Repository } from "../changes/repo.ts"
import { remember, Sides } from "../changes/sides.ts"
import { isPlain, standing } from "../changes/status.ts"
import { JobBudget, openCopy, openReal, writtenIn, type CopyOpen, type WorkKit } from "./reader.ts"
import { cannotTell } from "./says.ts"
import { MB, REPO, WORK } from "../values.ts"
import type { WorkBack, WorkJob } from "./types.ts"

/** What is at a path, in a commit or in a folder; null: nothing. */
type State = { mode: number; id: string } | null
const same = (a: State, b: State): boolean => (a === null ? b === null : b !== null && a.id === b.id && a.mode === b.mode)

export function workBack(j: Extract<WorkJob, { kind: "back" }>, kit: WorkKit): WorkBack {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: WORK.lookBytes })
  try {
    budget.check()
    const copy = openCopy(j, budget, kit)
    if (!copy) return { r: "gone" }
    // First the project: without it a copy may be all there is, also one in which nothing changed.
    const real = openReal(j.real, j.judge, budget, kit, WORK.objectBytes)
    if (!real) return cannotTell("folder_gone")
    return compare(copy, real, j.beganAtCommit, budget)
  } catch (e) {
    if (e instanceof Stop) return cannotTell(e.why === "time" || e.why === "too_many_files" ? e.why : "unreadable")
    if (e instanceof NotPlain) return cannotTell("unreadable")
    throw e
  }
}

function compare(copy: CopyOpen, real: Repository, began: string, budget: Budget): WorkBack {
  const { repo, access } = copy
  const branches = [real.head().id, ...real.refsBelow("refs/heads").values()]
  const head = repo.head().id
  const commits = head === undefined || head === began ? [] : commitsOf(repo, head, { notFrom: began, max: WORK.commitsAll + 1 })
  if (commits.length > WORK.commitsAll) throw new Stop("too_large")
  const beganTree = repo.commit(began).tree
  const touched: ReadonlySet<string> = new Set(writtenIn(copy, began, commits).keys())
  const elsewhere = otherWork(repo, new Set([began, ...commits.map((c) => c.id)]))

  // ---- how every file ended ----
  const was = flat(repo, beganTree)
  const last = new InTree(repo.objects, head === undefined ? undefined : repo.commit(head).tree)
  const { now, never } = folder(copy, was, touched, last, budget)
  /** Each file the work changed, as it must be found. */
  const wanted = new Map<string, State>()
  for (const p of new Set([...was.keys(), ...touched, ...now.keys()])) {
    budget.tick()
    const is = now.get(p) ?? null
    const at = was.get(p) ?? null
    if (!same(is, at)) wanted.set(p, is)
    // The folder is as it began, but a commit touched the file: what the last one holds is how it ended.
    else if (touched.has(p)) wanted.set(p, last.at(p))
    if (wanted.size > WORK.files) throw new Stop("too_many_files")
  }
  if (wanted.size === 0 && never.size === 0 && elsewhere.size === 0) return { r: "nothing_changed" }
  for (const [p, s] of wanted) {
    const link = (): string | undefined => repo.objects.get(s!.id)?.data.toString("latin1") ?? repo.found.root.link(p)
    if (access.side(p, s?.mode ?? 0, link)) never.add(p)
  }

  // ---- whether it is there ----
  const missing = (has: (p: string, s: State) => boolean): number => {
    let n = 0
    const gone: string[] = []
    /** Contents that lie at a place they didn't lie at: how often. */
    const placed = new Map<string, number>()
    for (const [p, s] of wanted) {
      budget.tick()
      if (never.has(p) || has(p, s)) continue
      if (s === null) gone.push(p)
      else {
        n++
        if (!was.has(p)) placed.set(s.id, (placed.get(s.id) ?? 0) + 1)
      }
    }
    // One that was moved is one file, as in the list of the work, and not one that went and one that came.
    for (const p of gone) {
      const left = placed.get(was.get(p)?.id ?? "") ?? 0
      if (left > 0) placed.set(was.get(p)!.id, left - 1)
      else n++
    }
    return n
  }
  let fewest = Infinity
  for (const id of new Set(branches)) {
    if (id === undefined || fewest === 0) continue
    const tip = new InTree(real.objects, real.commit(id).tree)
    fewest = Math.min(fewest, missing((p, s) => same(tip.at(p), s)))
  }
  const whole = never.size === 0 && elsewhere.size === 0
  if (whole && fewest === 0) return { r: "back", how: "committed" }
  const lies = inFolder(real, new Sides(real.found.root, budget, real.objects, remember(), WORK.copyBytes))
  fewest = Math.min(fewest, missing(lies))
  if (whole && fewest === 0) return { r: "back", how: "in_files" }
  const lacking = new Set([...commits.map((c) => c.id), ...elsewhere].filter((id) => real.objects.size(id) === undefined))
  return { r: "not_back", files: fewest + never.size, commits: lacking.size }
}

/** Commits, or whatever else is held by a name, that aren't among those `HEAD` leads to. */
function otherWork(repo: Repository, known: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  const look = (id: string | undefined): void => {
    if (id === undefined) throw new Stop("repository_unsupported")
    for (let i = 0; !known.has(id!); i++) {
      const o = repo.objects.get(id!)
      if (!o || i > 5) throw new Stop("repository_unsupported")
      const to = o.kind === "tag" ? /^object ([0-9a-f]{40})\n/.exec(o.data.toString("latin1", 0, 60))?.[1] : undefined
      if (to === undefined) {
        out.add(id!)
        if (o.kind === "commit") for (const c of commitsOf(repo, id!, { max: WORK.commitsAll })) if (!known.has(c.id)) out.add(c.id)
        return
      }
      id = to
    }
  }
  for (const id of repo.refsBelow("refs").values()) look(id)
  const { common } = repo.found
  for (const e of common.list("worktrees") ?? []) {
    const said = common.read(`worktrees/${e.name}/HEAD`, REPO.lineBytes)?.toString("latin1").trim()
    if (said !== undefined && ID.test(said)) look(said)
  }
  return out
}

/** Every file of a tree by its path. */
function flat(repo: Repository, tree: string): Map<string, NonNullable<State>> {
  const out = new Map<string, NonNullable<State>>()
  const walk = (id: string, dir: string): void => {
    repo.budget.check()
    for (const e of readTree(repo.objects.need(id, "tree"))) {
      if (e.mode === FOLDER) walk(e.id, `${dir}${e.name}/`)
      else out.set(dir + e.name, { mode: e.mode, id: e.id })
    }
  }
  walk(tree, "")
  return out
}

/** The copy's folder, file by file, each read. `never`: what no way of bringing brings. */
function folder(copy: CopyOpen, was: ReadonlyMap<string, NonNullable<State>>, touched: ReadonlySet<string>, last: InTree, budget: Budget): { now: Map<string, NonNullable<State>>; never: Set<string> } {
  const { repo, sides } = copy
  const { root } = repo.found
  const now = new Map<string, NonNullable<State>>()
  const never = new Set<string>()
  const known = (p: string): boolean => was.has(p) || touched.has(p)
  /** Folders with something in them that git knows: an ignored one is looked into for that. */
  const above = new Set<string>()
  for (const p of [...was.keys(), ...touched]) for (let cut = p.lastIndexOf("/"); cut > 0 && !above.has(p.slice(0, cut)); cut = p.lastIndexOf("/", cut - 1)) above.add(p.slice(0, cut))
  /** The project's own list, as it was where the copy began. */
  const rulesAt = (dir: string): Rules | undefined => {
    const e = was.get(`${dir}.gitignore`)
    if (!e || !isPlain(e.mode) || (repo.objects.size(e.id) ?? 0) > MB) return undefined
    return readIgnore(repo.objects.need(e.id, "blob").toString("latin1"), dir.slice(0, -1))
  }
  let fresh = 0
  const walk = (dir: string, lists: readonly Rules[], onlyKnown: boolean): void => {
    budget.check()
    const names = list(root, dir.slice(0, -1))
    if (!names) return void never.add(dir.slice(0, -1))
    const here = rulesAt(dir)
    const rules = here ? [...lists, here] : lists
    for (const n of names) {
      budget.tick()
      const p = dir + n.name
      if (n.name.toLowerCase() === ".git") {
        // The copy's own; any other is a repository with a history of its own.
        if (p !== ".git") never.add(dir === "" ? p : dir.slice(0, -1))
        continue
      }
      const passed = !known(p) && (onlyKnown || ignored(p, n.kind === "folder", rules))
      if (n.kind === "folder") {
        const sub = [was.get(p), last.at(p)].findLast((x) => x?.mode === SUBMODULE)
        if (sub) {
          now.set(p, sub)
          if (list(root, p)?.length !== 0) never.add(p)
        } else if (!passed || above.has(p)) walk(`${p}/`, rules, passed)
        continue
      }
      if (passed) continue
      if (!known(p) && ++fresh > WORK.files) throw new Stop("too_many_files")
      const st = root.lstat(p)
      if (!st || !(st.isFile() || st.isSymbolicLink())) {
        // Git knows nothing of pipes and the like, unless one stands where a file was.
        if (known(p)) never.add(p)
        continue
      }
      const side = standing(st)
      let id: string | undefined
      try {
        id = sides.idNow(p, side)
      } catch (e) {
        if (!(e instanceof NotPlain)) throw e
      }
      if (id === undefined) never.add(p)
      else now.set(p, { mode: side.mode, id })
    }
  }
  walk("", [], false)
  return { now, never }
}

function list(root: Place, dir: string): ReturnType<Place["list"]> {
  try {
    return root.list(dir)
  } catch (e) {
    if (e instanceof NotPlain) return undefined
    throw e
  }
}

/** Whether a file lies in the project as wanted: nothing on the way there may be a link. */
function inFolder(real: Repository, sides: Sides): (p: string, s: State) => boolean {
  const { root } = real.found
  const exec = real.config.get("core.filemode")?.toLowerCase() !== "false"
  const kind = new Map<string, "folder" | "nothing" | "other">()
  const above = (dir: string): "folder" | "nothing" | "other" => {
    if (dir === "") return "folder"
    let k = kind.get(dir)
    if (k === undefined) {
      const up = above(dir.slice(0, Math.max(0, dir.lastIndexOf("/"))))
      const st = up === "folder" ? root.lstat(dir) : undefined
      kind.set(dir, (k = up !== "folder" ? up : !st ? "nothing" : st.isDirectory() ? "folder" : "other"))
    }
    return k
  }
  return (p, s) => {
    try {
      const up = above(p.slice(0, Math.max(0, p.lastIndexOf("/"))))
      const st = up === "folder" ? root.lstat(p) : undefined
      // A folder in its place, or anything but folders above it, isn't the file.
      if (s === null) return !st || st.isDirectory()
      if (!st || !(st.isFile() || st.isSymbolicLink())) return false
      const side = standing(st)
      if (side.mode !== s.mode && (exec || !isPlain(side.mode) || !isPlain(s.mode))) return false
      if (side.mode === LINK) return blobId(Buffer.from(root.link(p) ?? "\0", "latin1")) === s.id
      return sides.idNow(p, side) === s.id || sides.isPointedAt(p, s.id)
    } catch (e) {
      if (e instanceof NotPlain) return false
      throw e
    }
  }
}
