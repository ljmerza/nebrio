/**
 * What a push of a session's work would take along, and the repository it is made from (DESIGN §10.17, SAFETY
 * TS-71, TS-74, TS-75). `git` is only ever run in that repository, and it holds nothing the session or the project could
 * have written but the contents of files: settings of the server's own making, no hooks, no remote, no attributes, no
 * working files. Objects the project has are borrowed from it (`alternates`); those of the work are read by their ids,
 * checked, and written beside.
 *
 * Nothing is pushed here, and nobody is asked anything.
 */
import * as path from "node:path"
import { NotPlain, Place, realOf, Stop, toBytes, toWords } from "../changes/disk.ts"
import { FOLDER, ID, readTree } from "../changes/objects.ts"
import { obeyedBy } from "../names.ts"
import { shownPath, whyOf } from "../changes/look.ts"
import type { Repository } from "../changes/repo.ts"
import { Maker } from "./branch.ts"
import { newFolder } from "./copy.ts"
import { canBeSaid, LooseObjects, wordedCommit, wordsOf } from "./gitwrite.ts"
import { Hands, writeAll } from "./hands.ts"
import { bringable, gather, JobBudget, joined, leftOut, type Net, notDone, openReal, writtenIn, type Work, type WorkKit } from "./reader.ts"
import { removeRaw } from "./remove.ts"
import { REPO, WORK } from "../values.ts"
import type { Leaving, NotAsTheyAre, OutgoingMade, WorkJob } from "./types.ts"

const CONFIG = "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\thooksPath = /dev/null\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n"

const sorted = (paths: Iterable<string>): string[] => [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

type Touched = ReturnType<typeof writtenIn>

/** The commits' words, oldest first, and whether all of them may go as they are. */
function read(w: Work, touched: Touched): { messages: { id: string; message: string }[]; people: Set<string>; not?: NotAsTheyAre } {
  const messages: { id: string; message: string }[] = []
  const people = new Set<string>()
  let whole = true
  let letters = 0
  for (const { id } of w.commits.slice(-WORK.messages).reverse()) {
    const said = wordsOf(w.copy.repo.objects.need(id, "commit"))
    if (!said.whole) whole = false
    const room = Math.max(0, Math.min(WORK.messageBytes, WORK.messagesBytes - letters))
    if (said.message.length > room) whole = false
    messages.push({ id, message: said.message.slice(0, room) })
    letters += said.message.length
    for (const p of said.people) people.add(p)
  }
  const closed = sorted([...touched].filter(([, why]) => why !== undefined).map(([p]) => p))[0]
  const not: NotAsTheyAre | undefined =
    w.commits.length === 0 ? { why: "no_commits" }
    : closed !== undefined ? { why: "closed", path: shownPath(closed) }
    : w.commits.length > WORK.messages ? { why: "too_many" }
    : !whole ? { why: "not_shown" }
    : undefined
  return { messages, people, ...(not ? { not } : {}) }
}

/** Whether the project itself has something the place runs, wherever list 11 has it: at the top, or one folder down. */
function runsThere(repo: Repository, began: string): boolean {
  const at = (name: string): boolean => obeyedBy(toWords(name)).some((o) => o.atThePlace)
  for (const e of readTree(repo.objects.need(repo.commit(began).tree, "tree"))) {
    if (e.mode !== FOLDER) {
      if (at(e.name)) return true
    } else if (e.name.startsWith(".")) {
      for (const f of readTree(repo.objects.need(e.id, "tree"))) if (at(`${e.name}/${f.name}${f.mode === FOLDER ? "/x" : ""}`)) return true
    }
  }
  return false
}

export function leaving(j: Extract<WorkJob, { kind: "leaving" }>, kit: WorkKit): Leaving {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: WORK.lookBytes, read: WORK.lookBytes })
  try {
    const w = gather(j, budget, kit)
    if (!w) return { r: "gone" }
    if (w.stopped !== undefined) return { r: "incomplete" }
    if (w.digest !== j.digest) return { r: "stale" }
    const touched = writtenIn(w.copy, j.beganAtCommit, w.commits)
    const { messages, people, not } = read(w, touched)
    const goes = new Set(w.net.filter(bringable).map((c) => c.path))
    const closed = sorted(new Set([...w.net.filter((c) => !bringable(c)), ...[...touched].filter(([, why]) => why !== undefined).map(([p]) => ({ path: p }))].map((c) => c.path).filter((p) => !goes.has(p))))
    const open = w.open.map((o) => o.c.path)
    return {
      r: "leaving", messages, commitsTotal: w.commits.length, authors: [...people].slice(0, WORK.listed),
      inCommits: sorted(touched.keys()).slice(0, WORK.named).map(shownPath), inCommitsTotal: touched.size,
      closed: closed.slice(0, WORK.listed).map(shownPath), closedTotal: closed.length,
      uncommitted: open.slice(0, WORK.files).map(shownPath), uncommittedTotal: open.length,
      asTheyAre: not ? { can: false, ...not } : { can: true },
      runsThere: runsThere(w.copy.repo, j.beganAtCommit),
    }
  } catch (e) {
    whyOf(e)
    return { r: "incomplete" }
  }
}

/** A file that stays where another needs its place, or the place of a folder above it. */
function inTheWay(stay: readonly Net[], go: readonly Net[]): string | undefined {
  const stays = new Set(stay.filter((c) => c.before).map((c) => c.path))
  const comes = new Set(go.filter((c) => c.after).map((c) => c.path))
  const above = (p: string, among: ReadonlySet<string>): string | undefined => {
    for (let cut = p.lastIndexOf("/"); cut > 0; cut = p.lastIndexOf("/", cut - 1)) if (among.has(p.slice(0, cut))) return p.slice(0, cut)
    return undefined
  }
  for (const p of stays) if (above(p, comes) !== undefined) return p
  for (const p of comes) {
    const a = above(p, stays)
    if (a !== undefined) return a
  }
  return undefined
}

export function makeOutgoing(j: Extract<WorkJob, { kind: "outgoing" }>, kit: WorkKit): OutgoingMade {
  const { how } = j
  if (how.kind === "one" && !canBeSaid(how.title, how.text)) return { r: "bad_words" }
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: 2 * WORK.copyBytes, read: WORK.copyBytes })
  const to = toBytes(path.resolve(j.to))
  let mine = false
  let hands: Hands | undefined
  try {
    budget.check()
    const w = gather(j, budget, kit)
    if (!w) return { r: "gone" }
    if (w.stopped !== undefined) {
      budget.check()
      return { r: "incomplete" }
    }
    if (w.digest !== j.digest) return { r: "stale" }

    // ---- what goes ----
    const maker = new Maker(j.beganAtCommit, w, budget)
    let made: { tip: string; order: string[] }
    let files: number
    let notSent: string[]
    if (how.kind === "as_they_are") {
      const touched = writtenIn(w.copy, j.beganAtCommit, w.commits)
      const { not } = read(w, touched)
      if (not) return { r: "not_as_they_are", ...not }
      made = maker.commits(false)
      // Not one of them was made anew, or it isn't what the person read.
      if (made.tip !== w.head) return { r: "failed", why: "unsound" }
      files = touched.size
      notSent = w.open.map((o) => shownPath(o.c.path))
    } else {
      const rows = joined(w)
      const picked = leftOut(rows, how.leaveOut)
      if ("missing" in picked) return { r: "cant_leave_out", path: picked.missing }
      const goes = (c: Net): boolean => bringable(c) && !picked.out.has(c.path)
      const [go, stay] = [w.net.filter(goes), w.net.filter((c) => !goes(c))]
      const way = inTheWay(stay, go)
      if (way !== undefined) return { r: "cant_leave_out", path: shownPath(way) }
      notSent = [...picked.names, ...stay.filter((c) => !picked.out.has(c.path)).map((c) => shownPath(c.path))]
      const it = go.length === 0 ? undefined : maker.one(go, (tree) => wordedCommit(tree, j.beganAtCommit, how, Date.now()))
      if (!it) return { r: "nothing", notSent: notSent.slice(0, WORK.listed) }
      made = it
      files = rows.filter(goes).length
    }

    // ---- where it goes ----
    const real = openReal(j.real, j.judge, budget, kit, WORK.objectBytes)
    if (!real || real.objects.size(j.beganAtCommit) === undefined) return { r: "failed", why: "unreadable" }
    const { borrowed, shallow } = fromReal(real)
    if (realOf(path.posix.dirname(to)) !== path.posix.dirname(to)) return { r: "failed", why: "other" }
    newFolder(to, () => (mine = true))
    hands = new Hands(new Place(to), false)
    const h = hands
    const put = (dir: string, name: string, data: Buffer): void => h.in(dir, 0o700, (f) => f.create(name, 0o600, (fd) => writeAll(fd, data)))
    for (const d of ["objects/pack", "refs/heads", "refs/tags"]) h.in(`.git/${d}`, 0o700, () => {})
    put(".git", "config", Buffer.from(CONFIG))
    put(".git/objects/info", "alternates", borrowed)
    if (shallow) put(".git", "shallow", shallow)
    const own = new Hands(new Place(`${to}/.git`), false)
    try {
      maker.carry(made.order, new LooseObjects(own, (id) => real.objects.size(id) !== undefined))
    } finally {
      own.close()
    }
    budget.check()
    // Last: without it nothing takes this for a repository.
    put(".git", "HEAD", Buffer.from(`${made.tip}\n`))
    mine = false
    return { r: "made", commit: made.tip, files, commits: made.order.length, notSent: notSent.slice(0, WORK.listed), notSentTotal: notSent.length }
  } catch (e) {
    return { r: "failed", why: notDone(e) }
  } finally {
    hands?.close()
    if (mine) removeRaw(to)
  }
}

/** What is taken over of the project's own `.git`: where its objects are, and where its history ends. */
function fromReal(real: Repository): { borrowed: Buffer; shallow?: Buffer } {
  const objects = real.found.common.at("objects")
  // Git would go on to wherever that leads, and nobody has judged it; and a line is a path there.
  if (real.borrowsElsewhere || objects.includes("\n") || !real.found.common.lstat("objects")?.isDirectory()) throw new Stop("repository_unsupported")
  const said = real.found.common.read("shallow", REPO.shallowBytes)?.toString("latin1").split("\n").filter((l) => l !== "") ?? []
  if (!said.every((l) => ID.test(l))) throw new NotPlain()
  return { borrowed: Buffer.from(`${objects}\n`, "latin1"), ...(said.length > 0 ? { shallow: Buffer.from(`${said.join("\n")}\n`) } : {}) }
}
