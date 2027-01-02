/**
 * Laying a copy's work on top of the real folder, whole or not at all (DESIGN §10.3, SAFETY TS-9, TS-10, TS-12).
 *
 * In this order, each step on the disk before the next: a list of every step (`bringing.json`); the new files, each
 * beside its place under a name of its own, checked against what the person saw; the old ones, kept under `before/`; the
 * list again, saying that they are kept; then the files put in place one by one. The work is brought in the moment the
 * list says when it was over (`overAt`); it goes once that was noted elsewhere (`settle`). If anything fails before that, or the server stops, `undo` puts back what was there.
 *
 * The list has the contract's fields and no others (`BringingFile`). What else `undo` must know follows from them: the names beside
 * the places from the digest and the moment, whether the old files are all kept from the steps being filled in, and what an old file
 * held, and when it was written, from the file under `before/`.
 *
 * `bringing.json` and `before/` are kept outside the copy: the session can write everything in the copy, and what
 * `undo` goes by must never be its words.
 */
import { createHash } from "node:crypto"
import * as path from "node:path"
import type { BringingFile } from "../../../../contract/ts/storage.ts"
import { Budget, fromText, inside, NotPlain, Place, readAt, realOf, toText } from "../changes/disk.ts"
import { goodPath } from "../changes/gitindex.ts"
import { shownPath } from "../changes/look.ts"
import { blobId, LINK } from "../changes/objects.ts"
import { bringBranch } from "./branch.ts"
import { dirOf, Hands, nameOf, randomWord, stamp, writeAll, type Held } from "./hands.ts"
import { bringable, gather, JobBudget, joined, leftOut, type Net, notDone, octal, readProjectNow, type ProjectNow, type Work, type WorkKit } from "./reader.ts"
import { MB, REPO, WORK } from "../values.ts"
import type { Bringing, Undone, WorkJob } from "./types.ts"

/** Something stands otherwise than when it was looked at. */
class Moved extends Error {}

/** Tests: called before each step, to change something there or to end the process. */
export interface Hook {
  at?(step: "kept" | "listed" | "over" | "placed" | "placing" | "staged" | "undoing" | "undone_one", n: number): void
}

const JOURNAL = "bringing.json"
const KEPT = "before"

/** What stands at a place. The bytes of a link are what it says. */
interface What {
  kind: "file" | "link"
  sha256: string
  exec: boolean
}

/** One of `BringingFile.steps`, its path and link raw. Only a path: what stood there isn't kept yet. */
type Step = BringingFile["steps"][number]
/** The list with every path raw. */
type Journal = BringingFile

const sha256 = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex")
/** Of this one bringing alone: what the names of its own files are made from. */
const wordOf = (j: Pick<Journal, "begunAt" | "digest">): string => sha256(`${j.digest} ${j.begunAt}`).slice(0, 12)
const filled = (s: Step): boolean => s.before !== undefined || s.link !== undefined || s.afterSha256 !== undefined
/** The old files are all under `before/`: only then may anything in the folder have been changed. */
const allKept = (j: Journal): boolean => j.steps.every(filled)
const wasThere = (s: Step): boolean => s.before !== undefined || s.link !== undefined
/** Where the new one of a step waits: in the nearest folder that was there before, under a name of its own. */
function besideOf(j: Journal, n: number): { dir: string; name: string } {
  const made = new Set(j.dirs)
  let dir = dirOf(j.steps[n]!.path)
  while (dir !== "" && made.has(dir)) dir = dirOf(dir)
  return { dir, name: `.nebrio-${wordOf(j)}-${n}` }
}

// =====================================================================================================================

export function bring(j: Extract<WorkJob, { kind: "bring" }>, kit: WorkKit, hook: Hook = {}): Bringing {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: 2 * WORK.lookBytes, read: 2 * WORK.lookBytes })
  if (inside(path.resolve(j.keep), path.resolve(j.copy))) return { r: "failed", why: "other" }
  let w: Work | null
  let real: ProjectNow
  try {
    // What was left half done comes first, always.
    const u = undo(j.keep)
    if (u.r === "not_yet") return { r: "failed", why: u.why }
    // Its end was noted before anything new is begun; so the list may go.
    if (u.r === "brought") settle(j.keep)
    w = gather(j, budget, kit)
    if (!w) return { r: "gone" }
    // More files than are compared one by one: laid on top they can't be, but a branch takes them, since it touches none of the person's.
    const many = w.stopped === "too_many_files"
    if (many && j.how.kind === "on_top") return { r: "too_many", files: w.total }
    if (many ? !w.whole : w.stopped !== undefined) return { r: "incomplete" }
    if (w.digest !== j.digest) return { r: "stale" }
    real = readProjectNow(j, w, budget, kit)
    if (real.now.mark !== j.mark || real.now.state === "gone" || (real.now.state === "cannot_tell" && !many) || !real.repo) return { r: "folder_changed", real: real.now }
    if (j.how.kind === "branch") return bringBranch(j.beganAtCommit, j.how.name, w, real.repo, budget)
    if (real.now.state !== "as_it_was" && real.now.state !== "moved_on") return { r: "folder_changed", real: real.now }
  } catch (e) {
    return { r: "failed", why: notDone(e) }
  }
  return onTop(j, j.how.leaveOut, w, real, budget, kit, hook)
}

function onTop(j: Extract<WorkJob, { kind: "bring" }>, leaveOut: string[], w: Work, real: ProjectNow, budget: JobBudget, kit: WorkKit, hook: Hook): Bringing {
  // ---- what goes along ----
  const rows = joined(w)
  const picked = leftOut(rows, leaveOut)
  if ("missing" in picked) return { r: "cant_leave_out", path: picked.missing }
  const { out, names: outNames } = picked
  const never = w.net.filter((c) => !bringable(c) && !out.has(c.path)).map((c) => shownPath(c.path))
  const notBrought = [...outNames, ...never]
  const mine = w.net.filter((c) => bringable(c) && !out.has(c.path))
  const brought = rows.filter((c) => bringable(c) && !out.has(c.path)).length
  if (mine.length === 0) return { r: "nothing", notBrought: notBrought.slice(0, WORK.listed) }

  const root = Place.of(j.real)
  const goes = new Set(mine.filter((c) => !c.after).map((c) => c.path))
  const steps: Step[] = []
  const dirs = new Set<string>()
  // Those taken away first: a new file may need the place, or a folder's.
  const order = [...mine.filter((c) => !c.after), ...mine.filter((c) => c.after)]
  for (const c of order) {
    if (c.after) {
      const parts = c.path.split("/")
      for (let i = 1; i < parts.length; i++) {
        const up = parts.slice(0, i).join("/")
        const st = root.lstat(up)
        if (st?.isDirectory() && !dirs.has(up)) continue
        if (st && !dirs.has(up) && !goes.has(up)) return { r: "cant_leave_out", path: shownPath(up) }
        dirs.add(up)
      }
      if (root.lstat(c.path)?.isDirectory() && w.net.some((x) => x.path.startsWith(`${c.path}/`) && out.has(x.path))) return { r: "cant_leave_out", path: shownPath(c.path) }
    }
    steps.push({ path: c.path })
  }
  const journal: Journal = { format: 1, folder: root.raw, digest: j.digest, begunAt: Date.now(), files: brought, steps, dirs: [...dirs] }
  const beside = order.map((c, n) => (c.after ? besideOf(journal, n) : undefined))

  // ---- doing it ----
  let keep: Hands | undefined
  let hands: Hands | undefined
  let listed = false
  /** So many steps, from the first, changed something at their place. */
  let placed = 0
  try {
    keep = new Hands(Place.of(path.resolve(j.keep)))
    hands = new Hands(root)
    const k = keep
    const there = hands
    k.in("", undefined, (h) => {
      if (h.stat(KEPT)) throw new NotPlain()
    })
    listed = true
    writeJournal(k, journal)
    k.in(KEPT, 0o700, () => {})
    hook.at?.("listed", 0)
    order.forEach((c, n) => {
      budget.check()
      const s = steps[n]!
      if (c.before) Object.assign(s, keepOld(k, there, c.path, n, real.stamps.get(c.path), budget))
      const b = beside[n]
      if (b) s.afterSha256 = there.in(b.dir, undefined, (h) => stage(h, b.name, c, w, budget))
      hook.at?.("staged", n)
    })
    writeJournal(k, journal)
    hook.at?.("kept", 0)
    // The folder is looked at once more, right before the first file changes.
    budget.check()
    const at = real.repo!.head()
    if (at.id !== real.head || at.branch !== real.branch) throw new Moved()
    const touched = new Set<string>()
    order.forEach((c, n) => {
      budget.check()
      hook.at?.("placing", n)
      const b = beside[n]
      const dir = dirOf(c.path)
      if (!b) {
        there.in(dir, undefined, (h) => {
          still(h, c.path, real)
          h.unlink(nameOf(c.path))
          placed = n + 1
        })
        tidy(there, dir, mine)
      } else {
        there.in(b.dir, undefined, (from) =>
          there.in(dir, 0o755, (h) => {
            still(h, c.path, real)
            from.move(b.name, h, nameOf(c.path))
            placed = n + 1
          }),
        )
        touched.add(b.dir)
      }
      touched.add(dir)
      hook.at?.("placed", n)
    })
    for (const d of touched) sync(there, d)
    // From here on it is brought.
    journal.overAt = Date.now()
    writeJournal(k, journal)
    listed = false
    hook.at?.("over", 0)
    return { r: "brought", how: "on_top", files: brought, commits: w.commits.length, notBrought: notBrought.slice(0, WORK.listed), notBroughtTotal: notBrought.length, at: journal.overAt }
  } catch (e) {
    let notPutBack: string[] = []
    if (listed) {
      const u = undo(j.keep, hook, placed)
      if (u.r === "undone") notPutBack = u.notPutBack
      else if (u.r === "not_yet") return { r: "failed", why: u.why }
    }
    const left = notPutBack.length > 0 ? { notPutBack } : {}
    if (e instanceof Stale) return { r: "stale" }
    if ((e instanceof Moved || e instanceof NotPlain) && notPutBack.length === 0) {
      // Said anew, so that the person sees how it stands now.
      try {
        return { r: "folder_changed", real: readProjectNow(j, w, new Budget(WORK.againMs, { inflate: WORK.lookBytes, read: WORK.lookBytes }), kit).now }
      } catch {
        return { r: "folder_changed", real: { ...real.now, state: "cannot_tell", mark: "cannot-tell" } }
      }
    }
    return { r: "failed", why: e instanceof Moved ? "other" : notDone(e), ...left }
  } finally {
    hands?.close()
    keep?.close()
  }
}

/** The copy doesn't hold what was seen. */
class Stale extends Error {}

function still(h: Held, p: string, real: ProjectNow): void {
  if (stamp(h.stat(nameOf(p))) !== (real.stamps.get(p) ?? "-") && !(real.stamps.get(p) !== "-" && h.stat(nameOf(p)) === undefined && wasFolder(real.stamps.get(p)))) throw new Moved()
}
/** A folder whose files all went is gone by the time a file takes its name. */
const wasFolder = (s: string | undefined): boolean => s !== undefined && (Number(s.split(":")[2]) & 0o170000) === 0o040000

function sync(hands: Hands, dir: string): void {
  try {
    hands.in(dir, undefined, (h) => h.sync())
  } catch (e) {
    // It went when its last file did. A disk that can't promise to keep what is done changes nothing about its being done.
    if (dir !== "" && !(e instanceof NotPlain) && (e as { code?: unknown }).code !== "ENOENT") throw e
  }
}

/** Folders that the work emptied go with their last file, as git does; one that still holds anything stays. */
function tidy(hands: Hands, dir: string, mine: Net[]): void {
  for (let d = dir; d !== ""; d = dirOf(d)) {
    if (!mine.some((c) => !c.after && c.path.startsWith(`${d}/`))) return
    try {
      hands.in(dirOf(d), undefined, (h) => h.rmdir(nameOf(d)))
    } catch {
      return
    }
  }
}

/** Copies what stands at a place under `before/`, with the moment it was written, if it is still what was looked at. */
function keepOld(keep: Hands, there: Hands, p: string, n: number, seen: string | undefined, budget: Budget): Pick<Step, "before" | "link" | "mode"> {
  return there.in(dirOf(p), undefined, (h) => {
    const name = nameOf(p)
    const st = h.stat(name)
    if (!st || stamp(st) !== seen) throw new Moved()
    if (st.isSymbolicLink()) return { link: h.linkText(name)! }
    keep.in(KEPT, undefined, (k) =>
      k.create(String(n), 0o600, (to) => {
        if (!h.read(name, (fd) => copyBytes(fd, budget, (part) => writeAll(to, part)))) throw new Moved()
      }, st.mtimeNs),
    )
    if (stamp(h.stat(name)) !== seen) throw new Moved()
    return { before: n, mode: octal(Number(st.mode)) }
  })
}

function copyBytes(fd: number, budget: Budget, each: (part: Buffer) => void): void {
  for (let at = 0; ; ) {
    budget.check()
    const part = readAt(fd, at, MB)
    if (part.length === 0) return
    each(part)
    at += part.length
  }
}

/** The new contents go into a file next to the old one first, and only if they are what the person was shown is it of use. Gives their SHA-256. */
function stage(h: Held, name: string, c: Net, w: Work, budget: Budget): string {
  const { repo, sides } = w.copy
  const after = c.after!
  const seen = w.open.find((o) => o.c.path === c.path)?.sha256
  if (after.mode === LINK) {
    const said = sides.read(c.path, after, REPO.lineBytes)
    const sum = sha256(said)
    if (seen !== undefined ? sum !== seen : blobId(said) !== after.id) throw new Stale()
    // Judged again: where it leads in the real folder may be another place by now.
    if (w.copy.access.link(c.path, said.toString("latin1"))) throw new Moved()
    h.symlink(name, said.toString("latin1"))
    return sum
  }
  const exec = after.mode === 0o100755
  const sum = createHash("sha256")
  const old = c.before ? modeOf(w, c) : undefined
  h.create(name, rights(old, exec), (to) => {
    if (after.now) {
      const ok = repo.found.root.open(c.path, (fd) => {
        copyBytes(fd, budget, (part) => {
          sum.update(part)
          writeAll(to, part)
        })
        return true
      })
      if (!ok) throw new Stale()
    } else {
      const data = repo.objects.need(after.id!, "blob")
      sum.update(data)
      writeAll(to, data)
    }
  })
  const made = sum.digest("hex")
  if (after.now && made !== seen) throw new Stale()
  return made
}

/** The rights of the file that is replaced, seen in the real folder. */
function modeOf(w: Work, c: Net): number | undefined {
  const st = w.copy.access.root.lstat(c.path)
  return st?.isFile() ? st.mode : undefined
}
/** The replaced file's own rights go on; who may read it may run it where the work says so. Set-user bits never. */
function rights(old: number | undefined, exec: boolean): number {
  if (old === undefined) return exec ? 0o755 : 0o644
  const plain = old & 0o666
  return exec ? plain | ((plain & 0o444) >> 2) : plain
}

function writeJournal(keep: Hands, j: Journal): void {
  const said: Journal = {
    ...j, folder: toText(j.folder), dirs: j.dirs.map(toText),
    steps: j.steps.map((s) => ({ ...s, path: toText(s.path), ...(s.link !== undefined ? { link: toText(s.link) } : {}) })),
  }
  const beside = `${JOURNAL}.tmp-${randomWord()}`
  keep.in("", undefined, (h) => {
    h.create(beside, 0o600, (fd) => writeAll(fd, Buffer.from(JSON.stringify(said))))
    h.move(beside, h, JOURNAL)
    h.sync()
  })
}

/** The bringing is over and noted elsewhere: the list and the old files go. One that isn't over is left alone. */
export function settle(keepAt: string): Undone {
  const place = Place.of(path.resolve(keepAt))
  try {
    const text = place.read(JOURNAL, REPO.indexBytes)
    if (!text || readJournal(text)?.overAt === undefined) return { r: "nothing" }
    withHands(place, (keep) => {
      clearKept(keep)
      keep.in("", undefined, (h) => h.unlink(JOURNAL))
    })
    return { r: "nothing" }
  } catch (e) {
    return { r: "not_yet", why: notDone(e) }
  }
}

function clearKept(keep: Hands): void {
  try {
    keep.in(KEPT, undefined, (h) => {
      for (const n of h.names()) h.unlink(n)
    })
    keep.in("", undefined, (h) => h.rmdir(KEPT))
  } catch {
    // Taken away with the copy; the next bringing tries again.
  }
}

// =====================================================================================================================
// Putting back.

/**
 * Puts a folder back as it was before a bringing that didn't come to its end. Does nothing when there was none. A file that
 * is neither the old nor the new one was changed by somebody since: it is left, and named. One that came to its end just
 * before the server stopped is told as `brought`, until `settle`. `placed`: how many steps were done, when that is known; the others
 * are as they were.
 */
export function undo(keepAt: string, hook: Hook = {}, placed = Infinity): Undone {
  const place = Place.of(path.resolve(keepAt))
  let journal: Journal | null
  try {
    const text = place.read(JOURNAL, REPO.indexBytes)
    if (!text) {
      // Kept files without a list: the bringing was over, or never touched anything.
      if (place.lstat(KEPT)) withHands(place, clearKept)
      return { r: "nothing" }
    }
    journal = readJournal(text)
  } catch (e) {
    return { r: "not_yet", why: notDone(e) }
  }
  if (!journal) return { r: "not_yet", why: "unreadable" }
  const j = journal
  // Without the number its steps are counted, two for a file that moved.
  if (j.overAt !== undefined) return { r: "brought", time: { how: "on_top", digest: j.digest, files: j.files ?? j.steps.length, at: j.overAt } }
  const root = new Place(j.folder)
  if (realOf(root.raw) !== root.raw || !root.lstat("")?.isDirectory()) return { r: "not_yet", why: "other" }
  const budget = new Budget(WORK.undoMs)
  const left: string[] = []
  try {
    withHands(place, (keep) =>
      withHands(root, (there) => {
        hook.at?.("undoing", 0)
        for (const [n, s] of j.steps.entries()) {
          for (const x of [besideOf(j, n), { dir: dirOf(s.path), name: undoName(j, n) }]) quietly(() => there.in(x.dir, undefined, (h) => h.stat(x.name) && h.unlink(x.name)))
        }
        if (allKept(j)) putBack(j, Math.min(placed, j.steps.length), keep, there, budget, left, hook)
        keep.in("", undefined, (h) => {
          h.unlink(JOURNAL)
          h.sync()
        })
        if (left.length === 0) clearKept(keep)
        // Somebody's own change stands where an old file was: that old one is kept as long as the copy is.
        else keep.in("", undefined, (h) => h.move(KEPT, h, `${KEPT}-${wordOf(j)}`))
      }),
    )
  } catch (e) {
    return { r: "not_yet", why: notDone(e) }
  }
  return { r: "undone", notPutBack: left.map(shownPath) }
}

const undoName = (j: Journal, n: number): string => `.nebrio-${wordOf(j)}-u${n}`

function withHands(p: Place, fn: (h: Hands) => void): void {
  const h = new Hands(p)
  try {
    fn(h)
  } finally {
    h.close()
  }
}
function quietly(fn: () => void): void {
  try {
    fn()
  } catch (e) {
    if (!(e instanceof NotPlain) && (e as { code?: unknown }).code !== "ENOENT") throw e
  }
}

/** What stands at a place; null: nothing; undefined: a folder, or what can't be read. */
function standing(there: Hands, p: string, budget: Budget): What | null | undefined {
  try {
    return there.in(dirOf(p), undefined, (h) => {
      const name = nameOf(p)
      const st = h.stat(name)
      if (!st) return null
      if (st.isSymbolicLink()) return { kind: "link", sha256: sha256(Buffer.from(h.linkText(name)!, "latin1")), exec: false }
      if (!st.isFile()) return undefined
      const sum = createHash("sha256")
      if (!h.read(name, (fd) => copyBytes(fd, budget, (part) => sum.update(part)))) return undefined
      return { kind: "file", sha256: sum.digest("hex"), exec: (st.mode & 0o100n) !== 0n }
    })
  } catch (e) {
    // The folder isn't there, or something else stands on the way.
    if ((e as { code?: unknown }).code === "ENOENT") return null
    if (e instanceof NotPlain) return undefined
    throw e
  }
}
/** The old one, from the list and `before/`; undefined: it isn't there to be put back. */
function oldOf(s: Step, keep: Hands, budget: Budget): (What & { mtimeNs?: bigint }) | undefined {
  if (s.link !== undefined) return { kind: "link", sha256: sha256(Buffer.from(s.link, "latin1")), exec: false }
  return keep.in(KEPT, undefined, (k) => {
    const sum = createHash("sha256")
    const name = String(s.before)
    if (!k.read(name, (fd) => copyBytes(fd, budget, (part) => sum.update(part)))) return undefined
    return { kind: "file", sha256: sum.digest("hex"), exec: (modeWanted(s) & 0o100) !== 0, mtimeNs: k.stat(name)!.mtimeNs }
  })
}
const modeWanted = (s: Step): number => (s.mode !== undefined ? Number.parseInt(s.mode, 8) & 0o7777 : 0o644)
const alike = (a: What | null | undefined, b: What): boolean => !!a && a.kind === b.kind && a.sha256 === b.sha256 && a.exec === b.exec
/** What stands there is what was brought. */
const isNew = (now: What | null | undefined, s: Step): boolean => (s.afterSha256 === undefined ? now === null : now?.sha256 === s.afterSha256)

/** Goes back over the first `placed` steps from the end. */
function putBack(j: Journal, placed: number, keep: Hands, there: Hands, budget: Budget, left: string[], hook: Hook): void {
  const back = [...j.steps.entries()].slice(0, placed).reverse()
  // What is new goes first, then the folders made for it, then the old ones come back.
  for (const [n, s] of back) {
    if (wasThere(s)) continue
    const now = standing(there, s.path, budget)
    if (now === null || (now === undefined && j.steps.some((x) => x.path.startsWith(`${s.path}/`)))) continue
    if (isNew(now, s)) there.in(dirOf(s.path), undefined, (h) => h.unlink(nameOf(s.path)))
    else left.push(s.path)
    hook.at?.("undone_one", n)
  }
  for (const d of [...j.dirs].reverse()) {
    try {
      there.in(dirOf(d), undefined, (h) => h.rmdir(nameOf(d)))
    } catch {
      // not there, or not empty: somebody uses it
    }
  }
  for (const [n, s] of back) {
    if (!wasThere(s)) continue
    const now = standing(there, s.path, budget)
    const old = oldOf(s, keep, budget)
    if (old && alike(now, old)) continue
    if (!old || (now !== null && !isNew(now, s))) {
      left.push(s.path)
      continue
    }
    try {
      there.in(dirOf(s.path), 0o755, (h) => {
        const beside = undoName(j, n)
        if (s.link !== undefined) h.symlink(beside, s.link)
        else {
          const sum = createHash("sha256")
          h.create(beside, modeWanted(s), (to) => {
            const ok = keep.in(KEPT, undefined, (k) => k.read(String(s.before), (fd) => copyBytes(fd, budget, (part) => {
              sum.update(part)
              writeAll(to, part)
            })))
            if (!ok) throw new NotPlain()
          }, old.mtimeNs)
          if (sum.digest("hex") !== old.sha256) {
            h.unlink(beside)
            throw new NotPlain()
          }
        }
        h.move(beside, h, nameOf(s.path))
        h.sync()
      })
    } catch (e) {
      if (!(e instanceof NotPlain)) throw e
      left.push(s.path)
    }
    hook.at?.("undone_one", n)
  }
}

/** The server's own list, but read as strictly as if it weren't: a wrong path in it would be written to. */
function readJournal(text: Buffer): Journal | null {
  try {
    const said = JSON.parse(text.toString("utf8")) as Journal
    const time = (x: unknown): boolean => Number.isSafeInteger(x)
    const hex = (x: unknown): boolean => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)
    const raw = (x: unknown): string => {
      if (typeof x !== "string" || x === "" || x.includes("\0")) throw new NotPlain()
      return fromText(x)
    }
    const below = (x: unknown): string => {
      const p = raw(x)
      if (!goodPath(p)) throw new NotPlain()
      return p
    }
    const step = (s: Step, n: number): Step => {
      const file = s.before !== undefined
      const ok = (!file || (s.before === n && s.link === undefined)) && (s.mode === undefined ? !file : file && /^10[0-7]{4}$/.test(s.mode)) && (s.afterSha256 === undefined || hex(s.afterSha256))
      if (!ok) throw new NotPlain()
      return { ...s, path: below(s.path), ...(s.link !== undefined ? { link: raw(s.link) } : {}) }
    }
    if (said.format !== 1 || !hex(said.digest) || !time(said.begunAt) || (said.overAt !== undefined && !time(said.overAt))) return null
    const j: Journal = { ...said, folder: raw(said.folder), steps: said.steps.map(step), dirs: said.dirs.map(below) }
    // Nothing is put back by this number: a wrong one costs only itself.
    if (!Number.isSafeInteger(j.files) || j.files! < 0) delete j.files
    // All of the old ones were kept, or nothing was begun: between the two nothing is ever written.
    return path.isAbsolute(j.folder) && (allKept(j) || !j.steps.some(filled)) ? j : null
  } catch {
    return null
  }
}
