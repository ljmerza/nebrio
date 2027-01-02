/**
 * The copy a session works on (DESIGN §10.3, SAFETY TS-8): a repository of its own, written from the objects of
 * the real one at the commit checked out there. Nothing leads back: no worktree, no borrowed objects, no remotes, no
 * hooks, none of the real repository's settings, and no file shared with it. It holds that one commit and no history:
 * what was taken out of the project long ago isn't handed to the session either.
 */
import * as path from "node:path"
import { NotPlain, Place, realOf, Stop, toBytes, toWords } from "../changes/disk.ts"
import { Access } from "../changes/access.ts"
import { judgeOf, shownPath } from "../changes/look.ts"
import { FOLDER, LINK, readTree, SUBMODULE } from "../changes/objects.ts"
import { findRepository, Repository } from "../changes/repo.ts"
import { isPlain } from "../changes/status.ts"
import { goodBranch, PackWriter, writeIndex, type IndexRow } from "./gitwrite.ts"
import { dirOf, Hands, nameOf, writeAll } from "./hands.ts"
import { JobBudget, notDone, type WorkKit } from "./reader.ts"
import { removeRaw } from "./remove.ts"
import { WORK } from "../values.ts"
import type { CopyMade, WorkJob } from "./types.ts"

/** Larger than all there is to come. */
class PastTheMost extends Error {
  readonly size: number | undefined
  constructor(size?: number) {
    super("too large")
    this.name = "TooLarge"
    this.size = size
  }
}

const CONFIG = "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n"
const POINTER = Buffer.from("version https://git-lfs.github.com/spec/")

interface Row {
  path: string
  mode: number
  id: string
}

export function makeCopy(j: Extract<WorkJob, { kind: "copy" }>, kit: WorkKit): CopyMade {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: 2 * WORK.copyBytes })
  const judge = judgeOf(j.judge)
  const may = (p: string): boolean => judge.judgeReal(p, "view").open
  let repo: Repository
  let inside: string
  let began: string
  let branch: string | undefined
  const rows: Row[] = []
  const folders = new Set<string>()
  const trees = new Set<string>()
  let bytes = 0
  let submodules = 0
  try {
    const found = findRepository(Place.of(j.folder), may)
    if (!found) return { r: "no_repository" }
    repo = new Repository(found, may, budget, kit.objects, { objectMax: WORK.objectBytes })
    inside = found.prefix
    const at = repo.head()
    if (at.id === undefined) return { r: "no_commit" }
    began = at.id
    branch = at.branch
    // Everything there is, and how large, before anything is written.
    const sizes = new Map<string, number>()
    const walk = (id: string, dir: string): void => {
      budget.check()
      trees.add(id)
      folders.add(dir)
      for (const e of readTree(repo.objects.need(id, "tree"))) {
        const p = dir === "" ? e.name : `${dir}/${e.name}`
        if (e.mode === FOLDER) {
          walk(e.id, p)
          continue
        }
        if (e.mode === SUBMODULE) submodules++
        else {
          let n = sizes.get(e.id)
          if (n === undefined) {
            n = repo.objects.size(e.id)
            if (n === undefined) throw new Stop("repository_unsupported")
            sizes.set(e.id, n)
          }
          bytes += n
          if (bytes > j.max) continue // only counted on, to say how large it is
          rows.push({ path: p, mode: e.mode, id: e.id })
          continue
        }
        rows.push({ path: p, mode: SUBMODULE, id: e.id })
      }
    }
    walk(repo.commit(began).tree, "")
  } catch (e) {
    return { r: "failed", why: notDone(e) }
  }
  if (bytes > j.max) return { r: "too_large", size: bytes, limit: j.max }

  const to = toBytes(path.resolve(j.to))
  if (realOf(path.posix.dirname(to)) !== path.posix.dirname(to)) return { r: "failed", why: "other" }
  let hands: Hands | undefined
  let mine = false
  try {
    newFolder(to, () => (mine = true))
    hands = new Hands(new Place(to), false)
    const pointers = write(hands, { repo, budget, rows, folders, trees, began, branch, max: j.max })
    const access = new Access(judge, repo.found.root)
    const closed = rows.filter((r) => r.mode !== SUBMODULE && access.why(r.path) !== null)
    return {
      r: "made", real: toWords(repo.found.root.raw), inside: toWords(inside), beganAtCommit: began, ...(branch !== undefined ? { beganOnBranch: shownPath(branch).slice(0, 255) } : {}),
      files: rows.length - submodules, bytes, submodules, pointers, closed: closed.slice(0, WORK.listed).map((r) => shownPath(r.path)),
    }
  } catch (e) {
    if (mine) removeRaw(to)
    if (e instanceof PastTheMost) return { r: "too_large", ...(e.size !== undefined ? { size: e.size } : {}), limit: j.max }
    return { r: "failed", why: notDone(e) }
  } finally {
    hands?.close()
  }
}

/** A folder of its own for the server's owner alone; never one that is there. `made`: called once it is there. */
export function newFolder(raw: string, made: () => void): void {
  const name = path.posix.basename(raw)
  const above = new Hands(new Place(path.posix.dirname(raw)), false)
  try {
    above.in("", undefined, (h) => {
      if (h.stat(name)) throw new NotPlain()
    })
    above.in(name, 0o700, made)
  } finally {
    above.close()
  }
}

interface What {
  repo: Repository
  budget: JobBudget
  rows: Row[]
  folders: Set<string>
  trees: Set<string>
  began: string
  branch: string | undefined
  max: number
}

/** Gives how many files are pointers to large ones kept elsewhere. */
function write(hands: Hands, w: What): number {
  const { objects } = w.repo
  const put = (dir: string, name: string, data: Uint8Array, mode = 0o600): void => hands.in(dir, 0o700, (h) => h.create(name, mode, (fd) => writeAll(fd, data)))
  const inFolder = new Map<string, Row[]>()
  for (const r of w.rows) {
    const had = inFolder.get(dirOf(r.path))
    if (had) had.push(r)
    else inFolder.set(dirOf(r.path), [r])
  }
  const blobs = new Set(w.rows.filter((r) => r.mode !== SUBMODULE).map((r) => r.id))
  const index: IndexRow[] = []
  let pointers = 0
  let work = 0
  for (const d of ["info", "objects/info", "objects/pack", "refs/heads", "refs/tags"]) hands.in(`.git/${d}`, 0o700, () => {})
  let list: { name: string; list: Buffer } | undefined
  hands.in(".git/objects/pack", undefined, (pack) => {
    pack.create("tmp.pack", 0o400, (fd) => {
      const p = new PackWriter(fd, 1 + w.trees.size + blobs.size)
      p.add(w.began, "commit", objects.need(w.began, "commit"))
      for (const id of w.trees) {
        w.budget.check()
        p.add(id, "tree", objects.need(id, "tree"))
      }
      for (const dir of w.folders) {
        hands.in(dir, 0o755, (h) => {
          for (const r of inFolder.get(dir) ?? []) {
            w.budget.check()
            const name = nameOf(r.path)
            if (r.mode === SUBMODULE) {
              hands.in(r.path, 0o755, () => {})
              index.push({ path: r.path, mode: SUBMODULE, id: r.id })
              continue
            }
            const data = objects.need(r.id, "blob")
            if (blobs.delete(r.id)) p.add(r.id, "blob", data)
            work += data.length
            if (work + p.bytes > w.max) throw new PastTheMost()
            if (r.mode === LINK) h.symlink(name, data.toString("latin1"))
            else if (isPlain(r.mode)) h.create(name, r.mode & 0o100 ? 0o755 : 0o644, (f) => writeAll(f, data))
            else throw new Stop("repository_unsupported")
            if (isPlain(r.mode) && data.length < 1024 && data.subarray(0, POINTER.length).equals(POINTER)) pointers++
            index.push({ path: r.path, mode: r.mode === LINK ? LINK : r.mode & 0o100 ? 0o100755 : 0o100644, id: r.id, st: h.stat(name)! })
          }
        })
      }
      list = p.end()
    })
    pack.move("tmp.pack", pack, `pack-${list!.name}.pack`)
    pack.create(`pack-${list!.name}.idx`, 0o400, (fd) => writeAll(fd, list!.list))
  })
  put(".git", "config", Buffer.from(CONFIG))
  put(".git", "shallow", Buffer.from(`${w.began}\n`))
  // A name git wouldn't take isn't handed on; the copy then stands at the commit alone.
  const branch = w.branch !== undefined && goodBranch(toWords(w.branch)) ? w.branch : undefined
  if (branch !== undefined) put(dirOf(`.git/refs/heads/${branch}`), nameOf(branch), Buffer.from(`${w.began}\n`), 0o600)
  put(".git", "index", writeIndex(index))
  // Last: without it nothing takes this for a repository.
  put(".git", "HEAD", Buffer.from(branch !== undefined ? `ref: refs/heads/${branch}\n` : `${w.began}\n`, "latin1"))
  return pointers
}
