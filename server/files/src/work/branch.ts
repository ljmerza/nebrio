/**
 * Bringing a copy's work as a new branch of the real repository (DESIGN §10.3, SAFETY NS-28 as grown): its
 * commits, one more for what wasn't committed, and one new reference. The only thing this server ever writes into a
 * `.git`. The branch is there in the moment its reference is; until then there are only objects nobody names.
 *
 * Every object is read through its own id and checked as `git fsck --strict` would. Closed files and links that lead out
 * never come along: a commit that changed one is made anew without that change, and so are those after it.
 */
import { createHash } from "node:crypto"
import { NotPlain, readAt, Stop, toBytes } from "../changes/disk.ts"
import { treeChanges } from "../changes/history.ts"
import { shownPath } from "../changes/look.ts"
import { FOLDER, LINK, SUBMODULE, type TreeEntry } from "../changes/objects.ts"
import type { Repository } from "../changes/repo.ts"
import { checkCommit, checkModules, checkTree, extraCommit, goodBranch, idOf, LooseObjects, remakeCommit, Unsound, writeTree } from "./gitwrite.ts"
import { dirOf, Hands, nameOf, writeAll } from "./hands.ts"
import { bringable, type JobBudget, joined, type Net, notDone, unsoundModules, type Work } from "./reader.ts"
import { WORK } from "../values.ts"
import type { Bringing } from "./types.ts"

type Edits = Map<string, { mode: number; id: string } | null>

class Taken extends Error {}

export function bringBranch(began: string, name: string, w: Work, real: Repository, budget: JobBudget): Bringing {
  if (!goodBranch(name)) return { r: "bad_name" }
  const ref = `refs/heads/${toBytes(name)}`
  let hands: Hands | undefined
  try {
    if (taken(real, ref)) return { r: "name_taken" }
    if (real.objects.size(began) === undefined) return { r: "failed", why: "unreadable" }
    const m = new Maker(began, w, budget)
    const made = m.commits()
    const rows = joined(w)
    const isBrought = (path: string, closed: unknown, open: boolean, repository: boolean): boolean => !closed && !(open && repository) && path !== ""
    const never = rows.filter((c) => !isBrought(c.path, c.closed, !c.committed, c.after?.mode === SUBMODULE || c.before?.mode === SUBMODULE || c.after?.mode === FOLDER)).map((c) => shownPath(c.path))
    if (made.tip === began) return { r: "nothing", notBrought: never.slice(0, WORK.listed) }

    hands = new Hands(real.found.common)
    const loose = new LooseObjects(hands, (id) => real.objects.size(id) !== undefined)
    m.carry(made.order, loose)
    budget.check()
    makeRef(hands, real, ref, made.tip)
    return {
      r: "brought", how: "branch", branch: name, files: rows.length - never.length, commits: made.order.length,
      notBrought: never.slice(0, WORK.listed), notBroughtTotal: never.length, at: Date.now(),
    }
  } catch (e) {
    if (e instanceof Taken) return { r: "name_taken" }
    return { r: "failed", why: notDone(e) }
  } finally {
    hands?.close()
  }
}

/** Works out the commits as they will be, before anything is written. */
export class Maker {
  readonly #began: string
  readonly #w: Work
  readonly #repo: Repository
  readonly #budget: JobBudget
  readonly #beganTree: string
  /** Folders, commits and files that the copy hasn't got as objects. */
  readonly #fresh = new Map<string, Buffer>()
  readonly #clean = new Map<string, string>()

  constructor(began: string, w: Work, budget: JobBudget) {
    this.#began = began
    this.#w = w
    this.#repo = w.copy.repo
    this.#budget = budget
    this.#beganTree = this.#repo.commit(began).tree
  }

  /** `order`: every commit that comes, parents first. `rest: false`: without one for what isn't committed. */
  commits(rest = true): { tip: string; order: string[] } {
    const { commits, head } = this.#w
    const all = new Map(commits.map((c) => [c.id, c]))
    const now = new Map<string, string>([[this.#began, this.#began]])
    const order: string[] = []
    const add = (id: string, data: Buffer): string => {
      this.#fresh.set(id, data)
      order.push(id)
      return id
    }
    // Without going down into itself for each parent: a history can be long.
    const waiting = [...commits].map((c) => c.id)
    while (waiting.length > 0) {
      this.#budget.check()
      const id = waiting[waiting.length - 1]!
      if (now.has(id)) {
        waiting.pop()
        continue
      }
      const data = this.#repo.objects.need(id, "commit")
      const { tree, parents } = checkCommit(data)
      if (parents.some((p) => !now.has(p) && !all.has(p))) throw new Unsound()
      const before = parents.filter((p) => !now.has(p))
      if (before.length > 0) {
        waiting.push(...before)
        continue
      }
      waiting.pop()
      const clean = this.#without(tree)
      const from = parents.map((p) => now.get(p)!)
      const same = clean === tree && from.every((p, i) => p === parents[i])
      const next = same ? data : remakeCommit(data, clean, from)
      now.set(id, add(same ? id : idOf("commit", next), next))
    }
    // What isn't committed.
    let tip = head === undefined ? this.#began : now.get(head)
    if (tip === undefined) throw new Unsound()
    if (!rest) return { tip, order }
    const under = head === undefined ? this.#beganTree : this.#without(this.#repo.commit(head).tree)
    const edits: Edits = new Map()
    // Before a first commit on a branch of its own everything counts as new; where the copy began is what is under it.
    const open = head === undefined ? this.#w.net.map((c) => ({ c, sha256: this.#w.open.find((o) => o.c.path === c.path)?.sha256 })) : this.#w.open
    for (const { c, sha256 } of open) if (bringable(c)) edits.set(c.path, c.after ? { mode: c.after.mode, id: this.#file(c.path, c.after.mode, sha256) } : null)
    const tree = edits.size > 0 ? (this.#edit(under, edits) ?? this.#keep(Buffer.alloc(0))) : under
    if (tree !== under) {
      const data = extraCommit(tree, tip, Date.now())
      tip = add(idOf("commit", data), data)
    }
    return { tip, order }
  }

  /** These files of the work as one commit on where the copy began; undefined when nothing is different by them. */
  one(files: readonly Net[], commit: (tree: string) => Buffer): { tip: string; order: string[] } | undefined {
    const edits: Edits = new Map()
    for (const c of files) {
      const id = (mode: number): string => (c.after!.now ? this.#file(c.path, mode, this.#w.open.find((o) => o.c.path === c.path)?.sha256) : c.after!.id!)
      edits.set(c.path, c.after ? { mode: c.after.mode, id: id(c.after.mode) } : null)
    }
    const tree = this.#edit(this.#beganTree, edits) ?? this.#keep(Buffer.alloc(0))
    if (tree === this.#beganTree) return undefined
    const data = commit(tree)
    const tip = idOf("commit", data)
    this.#fresh.set(tip, data)
    return { tip, order: [tip] }
  }

  /** A file as it lies in the copy, if it still is what was seen. */
  #file(p: string, mode: number, seen: string | undefined): string {
    const root = this.#repo.found.root
    let data: Buffer | undefined
    if (mode === LINK) {
      const said = root.link(p)
      data = said === undefined ? undefined : Buffer.from(said, "latin1")
    } else
      data = root.open(p, (fd, st) => {
        if (st.size > WORK.objectBytes) throw new Stop("too_large")
        this.#budget.check()
        return readAt(fd, 0, st.size)
      })
    if (!data || createHash("sha256").update(data).digest("hex") !== seen) throw new NotPlain()
    const id = idOf("blob", data)
    this.#fresh.set(id, data)
    return id
  }

  /** The same folder without what is never brought: those are as they were where the copy began. */
  #without(tree: string): string {
    const had = this.#clean.get(tree)
    if (had !== undefined) return had
    const edits: Edits = new Map()
    for (const c of treeChanges(this.#repo, this.#beganTree, tree, this.#w.copy.access)) if (c.closed || unsoundModules(c, this.#w.copy.sides)) edits.set(c.path, c.before ? { mode: c.before.mode, id: c.before.id! } : null)
    const out = edits.size > 0 ? (this.#edit(tree, edits) ?? this.#keep(Buffer.alloc(0))) : tree
    this.#clean.set(tree, out)
    return out
  }

  #keep(data: Buffer): string {
    const id = idOf("tree", data)
    this.#fresh.set(id, data)
    return id
  }
  #rows(id: string): TreeEntry[] {
    return checkTree(this.#fresh.get(id) ?? this.#repo.objects.need(id, "tree"))
  }

  /** A folder with some of its files changed; undefined when nothing is left in it. */
  #edit(id: string | undefined, edits: Edits): string | undefined {
    this.#budget.check()
    const rows = new Map((id === undefined ? [] : this.#rows(id)).map((e) => [e.name, e]))
    const below = new Map<string, Edits>()
    const here: Edits = new Map()
    for (const [p, to] of edits) {
      const cut = p.indexOf("/")
      if (cut < 0) here.set(p, to)
      else {
        const dir = p.slice(0, cut)
        if (!below.has(dir)) below.set(dir, new Map())
        below.get(dir)!.set(p.slice(cut + 1), to)
      }
    }
    // A file that went may leave its name to a folder, and the other way round.
    for (const [name, to] of here) if (to === null && rows.get(name)?.mode !== FOLDER) rows.delete(name)
    for (const [name, e] of below) {
      const had = rows.get(name)
      if (had && had.mode !== FOLDER && [...e.values()].every((x) => x === null)) continue
      const next = this.#edit(had?.mode === FOLDER ? had.id : undefined, e)
      if (next === undefined) rows.delete(name)
      else rows.set(name, { name, mode: FOLDER, id: next })
    }
    for (const [name, to] of here) if (to !== null) rows.set(name, { name, ...to })
    return rows.size === 0 ? undefined : this.#keep(writeTree([...rows.values()]))
  }

  /** Puts what the real repository hasn't got into it: files first, then folders, then commits. */
  carry(order: string[], to: LooseObjects): void {
    const seen = new Set<string>()
    const tree = (id: string, against: string | undefined): void => {
      if (id === against || seen.has(id)) return
      seen.add(id)
      this.#budget.check()
      const data = this.#fresh.get(id) ?? this.#repo.objects.need(id, "tree")
      const old = new Map((against === undefined ? [] : this.#rows(against)).map((e) => [e.name, e]))
      for (const e of checkTree(data)) {
        const o = old.get(e.name)
        if (e.mode === SUBMODULE || (o && o.id === e.id && o.mode === e.mode)) continue
        if (e.mode === FOLDER) {
          tree(e.id, o?.mode === FOLDER ? o.id : undefined)
          continue
        }
        const known = to.has(e.id)
        const small = e.mode !== LINK && /mod/i.test(e.name)
        if (known && !small) continue
        const blob = this.#fresh.get(e.id) ?? this.#repo.objects.need(e.id, "blob")
        checkModules(e.name, blob)
        if (!known) to.put("blob", blob)
      }
      if (!to.has(id)) to.put("tree", data)
    }
    for (const id of order) {
      const data = this.#fresh.get(id)!
      const c = checkCommit(data)
      tree(c.tree, this.#beganTree)
      to.put("commit", data)
    }
  }
}

/** Whether a reference is there, or one that would have to be its folder, or one that it would have to be the folder of. */
function taken(real: Repository, ref: string): boolean {
  const parts = ref.split("/")
  for (let i = 3; i <= parts.length; i++) if (real.names(parts.slice(0, i).join("/"))) return true
  return real.namesBelow(ref)
}

/** One new reference, as git makes one: its lock first, which keeps git itself from making the same; never over one that is there. */
function makeRef(hands: Hands, real: Repository, ref: string, id: string): void {
  const name = nameOf(ref)
  const lock = `${name}.lock`
  hands.in(dirOf(ref), 0o777, (h) => {
    try {
      h.create(lock, 0o644, (fd) => writeAll(fd, Buffer.from(`${id}\n`)))
    } catch (e) {
      if ((e as { code?: unknown }).code === "EEXIST") throw new Taken()
      throw e
    }
    try {
      real.forget()
      if (taken(real, ref)) throw new Taken()
      const there = h.stat(name)
      if (there?.isDirectory()) h.rmdir(name) // left empty by a branch that went; one that isn't empty stays, and this fails
      if (!h.place(lock, name)) throw new Taken()
      h.sync()
    } catch (e) {
      if (h.stat(lock)) h.unlink(lock)
      throw e
    }
  })
}

