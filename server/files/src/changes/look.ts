/**
 * One look at what changed (DESIGN §9.1), and one file's comparison. Runs in the worker; also called straight by tests that
 * listen in on every opening. Reads only, starts nothing, and what a device may not open is only named.
 */
import { createHash } from "node:crypto"
import * as path from "node:path"
import type { ChangePlace, CommitItem, DiffView, IncompleteWhy, RepoFacts, SessionFileChange, UncommittedFile } from "../../../codec/src/index.ts"
import { clean, shortText } from "../guard.ts"
import { Judge } from "../judge.ts"
import { pictureMime } from "../names.ts"
import { FILES, LOOK, REPO, SECOND } from "../values.ts"
import { mimeOf } from "../view.ts"
import { counted, wordFor } from "../words.ts"
import { Access, type ClosedWhy } from "./access.ts"
import { Budget, inside, NotPlain, Place, realOf, Stop, toBytes, toText, toWords } from "./disk.ts"
import { aheadBehind, commitChanges, commitsOf, countCommit, type CommitCounts, type CommitRow } from "./history.ts"
import type { DiffResult, Job, JudgeFacts, Kept, Result, SessionAsk, Touched, Window } from "./jobs.ts"
import { compare, countLines, hunksOf } from "./lines.ts"
import { LINK, ObjectCache, SUBMODULE } from "./objects.ts"
import { findRepository, Repository } from "./repo.ts"
import { isBinary, Memory, remember, Sides, type FileChange, type Remembered, type Side } from "./sides.ts"
import { stakeOf, type Stake } from "./stake.ts"
import { standing, status, type Status } from "./status.ts"

/** The names of commits' files as they are sent (`CommitItem.paths`), and what is left of the room for them. */
export class Names {
  #left: number
  readonly #whole: Names | undefined
  constructor(left: number = REPO.namesBytes, whole?: Names) {
    this.#left = left
    this.#whole = whole
  }

  /** A part of what is left; what isn't used of it stays for the others. */
  share(part: number): Names {
    return new Names(Math.floor(this.#left * part), this)
  }

  #take(bytes: number): void {
    this.#left -= bytes
    if (this.#whole) this.#whole.#take(bytes)
  }

  /**
   * Those of `raw` that there is room for, each once, below `prefix`. One that is `closed` now isn't named, though it was an
   * ordinary file in the commit: beside a list that says it is closed, it would tell what the lists don't (NS-4).
   */
  of(raw: readonly string[], prefix: string, closed: ReadonlySet<string>): string[] {
    const out = new Set<string>()
    for (const r of raw) {
      const name = shownPath(below(r, prefix))
      if (name === "" || name.length > FILES.path || closed.has(name)) continue
      const bytes = Buffer.byteLength(JSON.stringify(name)) + 1
      if (bytes > this.#left) {
        this.#left = 0 // no smaller one of a later commit instead
        break
      }
      this.#take(bytes)
      out.add(name)
    }
    return [...out]
  }
}

/** Kept between looks in one worker. */
export class Kit {
  readonly objects = new ObjectCache()
  readonly memory: Remembered = remember()
  readonly commits = new Memory<CommitCounts>(REPO.commitsKept)
}

export function judgeOf(f: JudgeFacts): Judge {
  return new Judge({
    home: f.home, platform: f.platform, settings: () => f.settings, workedIn: () => f.workedIn, privatePlaces: f.privatePlaces,
    ...(f.attachmentsDir !== undefined ? { attachmentsDir: f.attachmentsDir } : {}),
  })
}

const sign = (c: string): string => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`
/**
 * A path as it is shown: what can't be seen, ends the line, turns the reading round or is no letter made visible (NS-5), so that two
 * names never read the same; also one that itself holds such a sign.
 */
export const shownPath = (raw: string): string => {
  const whole = wholePath(raw)
  // Made visible, a name can be eight times as long as it is, and longer than an answer may carry. How it begins and its last name stay, and
  // what stands between tells two such from one another.
  return whole.length <= PATH_LETTERS ? whole : `${whole.slice(0, PATH_HEAD)}…${createHash("sha256").update(raw, "latin1").digest("hex").slice(0, 20)}…${whole.slice(-PATH_TAIL)}`.toWellFormed()
}
/** PROTOCOL §9: what a path may be long in an answer. */
const PATH_LETTERS = 4096
/** The longest name there is, made visible. */
const PATH_TAIL = 2048
const PATH_HEAD = PATH_LETTERS - PATH_TAIL - 22
export const wholePath = (raw: string): string =>
  toText(raw).split(/⟨(?=U\+[0-9A-F]{4,6}⟩)/).map((p) => clean(p.replace(/[\t\n\r]/g, sign), "line").text).join("⟨U+27E8⟩")

const LOOK_SECONDS = (LOOK.lookMs + LOOK.graceMs) / SECOND
const SAYS: Record<IncompleteWhy, string> = {
  index_unreadable: "The repository's own list of files couldn't be read, so what isn't committed isn't shown.",
  repository_unsupported: "This repository, or a part of it, is kept in a way the server doesn't read.",
  time: `Stopped after ${LOOK_SECONDS} seconds; not everything was compared.`,
  too_large: "Some of this repository is too large to be read here.",
  too_many_files: "Too many files differ to compare them all.",
}
export function incomplete(why: IncompleteWhy, leftOut?: number): NonNullable<ChangePlace["incomplete"]> {
  const n = leftOut !== undefined && leftOut > 0 ? leftOut : undefined
  const says = why === "time" && n !== undefined ? `Stopped after ${LOOK_SECONDS} seconds; ${counted(n, "file")} not compared.` : SAYS[why]
  return { why, says, ...(n !== undefined ? { leftOut: n } : {}) }
}

export const whyOf = (e: unknown): IncompleteWhy => {
  if (e instanceof Stop) return e.why
  if (e instanceof NotPlain) return "repository_unsupported"
  throw e
}

export function runJob<J extends Job>(job: J, kit: Kit, tell: (places: ChangePlace[]) => void = () => {}): Result<J["kind"]> {
  const j: Job = job
  const r = j.kind === "look" ? look(j, kit, tell) : j.kind === "diff" ? diff(j, kit) : j.kind === "stake" ? stake(j, kit) : j.kind === "where" ? where(j) : head(j, kit)
  return r as Result<J["kind"]>
}

function open(judge: Judge, real: string, budget: Budget, kit: Kit): { repo: Repository; prefix: string } | null {
  const may = (p: string): boolean => judge.judgeReal(p, "view").open
  const found = findRepository(Place.of(real), may)
  return found ? { repo: new Repository(found, may, budget, kit.objects), prefix: found.prefix } : null
}

/** One that can't be read is one of which nothing is known. */
function stake(j: Extract<Job, { kind: "stake" }>, kit: Kit): Stake | null {
  const judge = judgeOf(j.judge)
  const budget = new Budget(j.ms)
  try {
    const r = open(judge, j.real, budget, kit)
    if (!r) return null
    if (r.repo.borrowsElsewhere) throw new Stop("repository_unsupported")
    return stakeOf(r.repo, new Access(judge, r.repo.found.root), new Sides(r.repo.found.root, budget, r.repo.objects, kit.memory))
  } catch (e) {
    whyOf(e)
    return {}
  }
}

function where(j: Extract<Job, { kind: "where" }>): string | null {
  const judge = judgeOf(j.judge)
  try {
    const found = findRepository(Place.of(j.real), (p) => judge.judgeReal(p, "view").open)
    return found ? toWords(found.own.raw) : null
  } catch (e) {
    whyOf(e)
    return null
  }
}

function head(j: Extract<Job, { kind: "head" }>, kit: Kit): string | null {
  try {
    const r = open(judgeOf(j.judge), j.real, new Budget(j.ms), kit)
    return r ? (r.repo.head().id ?? "0".repeat(40)) : null
  } catch (e) {
    whyOf(e)
    return null
  }
}

// =====================================================================================================================
// The look.

function look(j: Extract<Job, { kind: "look" }>, kit: Kit, tell: (places: ChangePlace[]) => void): ChangePlace[] {
  const judge = judgeOf(j.judge)
  const budget = new Budget(j.ms)
  const reals = j.places.map((p) => p.real)
  const places: ChangePlace[] = j.places.map((p) => ({ folder: p.folder, access: "open" as const }))
  const names = new Names()
  // Files changed outside every folder of the session: where they are is a place too.
  const session = j.session ? sort(j.session, reals, judge) : undefined
  for (const f of session?.further ?? []) {
    if (places.length >= LOOK.places) break
    reals.push(f.real)
    places.push({ folder: shownPath(toBytes(f.real)), access: f.access })
  }
  const more = (session?.further.length ?? 0) - (places.length - j.places.length)
  places.forEach((p, i) => {
    if (p.access !== "open") return
    // What is left is shared evenly, so that one enormous folder doesn't take it from the others.
    budget.within(1 / (places.length - i), () => lookAt(p, reals[i]!, j.places[i]?.commits ?? null, session?.at(i), judge, budget, kit, names.share(1 / (places.length - i)), () => tell(places)))
    tell(places)
  })
  const last = places.findLast((p) => p.access === "open")
  if (more > 0 && last) last.incomplete ??= { why: "too_many_files", says: `This session changed files in ${more} more folders, which aren't shown.` }
  return places
}

function lookAt(
  p: ChangePlace, real: string, commits: Extract<Job, { kind: "look" }>["places"][number]["commits"], mine: Mine | undefined, judge: Judge, budget: Budget, kit: Kit, names: Names,
  tell: () => void,
): void {
  const stop = (why: IncompleteWhy, leftOut?: number): void => {
    p.incomplete ??= incomplete(why, leftOut)
  }
  const place = Place.of(real)
  let repo: Repository | undefined
  let prefix = ""
  let headId: string | undefined
  try {
    const r = open(judge, real, budget, kit)
    if (!r) p.repo = null
    else {
      const at = r.repo.head()
      headId = at.id
      p.repo = facts(r.repo, at)
      repo = r.repo
      prefix = r.prefix
      if (repo.borrowsElsewhere) stop("repository_unsupported")
    }
  } catch (e) {
    stop(whyOf(e))
  }
  // The session's own first: cheap, and what the page is opened for.
  let own: Row[] = []
  /** As shown: files that are closed now, whatever they were in a commit. */
  const closed = new Set<string>()
  if (mine) {
    try {
      own = budget.within(0.3, () => ownChanges(mine, place, budget, kit))
    } catch (e) {
      stop(whyOf(e))
    }
    list(p, own)
    for (const o of own) if (o.closed) closed.add(o.path)
  }
  tell()
  if (!repo) {
    if (mine && p.repo === null) {
      try {
        list(p, [...own, ...budget.within(0.8, () => duringCommands(place, mine, judge, budget))])
      } catch (e) {
        stop(whyOf(e))
      }
    }
    return
  }

  // What isn't committed.
  const access = new Access(judge, repo.found.root)
  const sides = new Sides(repo.found.root, budget, repo.objects, kit.memory)
  const r = repo
  const s: Status = budget.within(0.85, () => {
    try {
      return status(r, access, sides, prefix, headId)
    } catch (e) {
      return { stopped: whyOf(e) }
    }
  })
  if (s.files) {
    for (const c of s.files) if (c.closed && under(c.path, prefix)) closed.add(shownPath(below(c.path, prefix)))
    const listed = s.files.slice(0, LOOK.files)
    p.uncommittedTotal = s.files.length
    const rows = listed.map((c): UncommittedFile => row(c, prefix))
    p.uncommitted = rows
    const sum = { added: 0, removed: 0 }
    let all = s.stopped === undefined && listed.length === s.files.length
    try {
      budget.within(0.5, () =>
        listed.forEach((c, i) => {
          if (c.closed) return
          const m = sides.measure(c)
          if (m === "not_counted") return
          if ("binary" in m) rows[i]!.binary = true
          else {
            rows[i]!.added = m.added
            rows[i]!.removed = m.removed
            sum.added += m.added
            sum.removed += m.removed
          }
        }),
      )
    } catch (e) {
      all = false
      stop(whyOf(e))
    }
    if (all && p.repo) p.repo.uncommittedLines = sum
    if (mine) list(p, [...own, ...evident(s.files, rows, mine, place, prefix, own)])
  }
  if (s.stopped) stop(s.stopped, s.leftOut)
  tell()

  // How far it is from what it follows.
  if (headId !== undefined && p.repo) {
    try {
      const at = repo.head()
      const up = at.branch !== undefined ? repo.upstream(at.branch) : undefined
      const theirs = up ? repo.ref(up.ref) : undefined
      if (up && theirs !== undefined) {
        const id = headId
        p.repo.upstream = { name: shownPath(up.name).slice(0, LOOK.branch), ...budget.within(0.4, () => aheadBehind(r, id, theirs)) }
      }
    } catch (e) {
      stop(whyOf(e))
    }
  }

  // Commits.
  if (commits) {
    p.commits = []
    if (headId === undefined) return
    try {
      let from = commits.notFrom
      // Where it began has gone since (tidied away): the commits' own times say it then.
      if (from !== undefined && repo.objects.get(from)?.kind !== "commit") from = undefined
      const rows: CommitRow[] = []
      try {
        budget.within(0.6, () => commitsOf(r, headId!, { max: commits.max, ...(from !== undefined ? { notFrom: from } : commits.since !== undefined ? { since: commits.since } : {}) }, rows))
      } catch (e) {
        stop(whyOf(e))
      }
      const seen = `${real}\0${JSON.stringify(judge.facts().settings.allowedFolders)}`
      for (const c of rows) {
        const key = `${seen}\0${c.id}`
        const n = kit.commits.get(key) ?? countCommit(repo, c.commit, access, sides, prefix)
        if (!n.links && n.named.reduce((sum, x) => sum + x.length, 0) <= REPO.namesKept) kit.commits.put(key, n)
        if (n.partly === "too_many_files") p.incomplete ??= { why: n.partly, says: "One of these commits changes too many files to count them all." }
        else if (n.partly) stop(n.partly)
        p.commits.push(commitRow(c.id, c.commit.firstLine, c.commit.at, n, names.of(n.named, prefix, closed)))
      }
    } catch (e) {
      stop(whyOf(e))
    }
  }
}

function facts(repo: Repository, at: { branch?: string; id?: string }): RepoFacts {
  return {
    ...(at.branch !== undefined ? { branch: shownPath(at.branch).slice(0, LOOK.branch) } : {}),
    head: at.id?.slice(0, 7) ?? "",
    isMain: at.branch !== undefined && repo.mainBranch(at.branch) === at.branch,
    worktree: repo.found.worktree,
  }
}

export function commitRow(id: string, firstLine: string, seconds: number, n: CommitCounts, paths: string[]): CommitItem {
  return { id, short: id.slice(0, 7), firstLine: shortText(firstLine, LOOK.firstLine), at: seconds * SECOND, files: n.files, added: n.added, removed: n.removed, paths }
}

const below = (raw: string, prefix: string): string => (prefix === "" ? raw : raw === prefix ? "" : raw.slice(prefix.length + 1))
const under = (raw: string, prefix: string): boolean => prefix === "" || raw.startsWith(prefix + "/")

function row(c: FileChange, prefix: string): UncommittedFile {
  const from = c.from !== undefined && under(c.from, prefix) ? c.from : undefined
  return {
    path: shownPath(below(c.path, prefix)), how: c.how === "moved" && from === undefined ? "made" : c.how,
    ...(from !== undefined ? { from: shownPath(below(from, prefix)) } : {}), binary: false, closed: c.closed !== undefined,
  }
}

// =====================================================================================================================
// What the session itself changed.

type Row = SessionFileChange & { time: number }

function list(p: ChangePlace, rows: Row[]): void {
  const all = [...rows].sort((a, b) => b.time - a.time)
  p.bySessionTotal = all.length
  p.whoChanged = all.slice(0, LOOK.changesShown).map(({ time: _t, ...r }) => r)
}

interface Mine {
  /** Real raw path of each, inside this place. */
  files: { t: Touched; real: string; origin: string; closed?: ClosedWhy }[]
  windows: Window[]
  kept: Map<string, Kept>
}

/** Where a path the agent named really is, raw, and whether a device may see it. Asked by name before anything is touched. */
function place(judge: Judge, named: string): { real: string; closed?: ClosedWhy } {
  const lexical = path.resolve("/", named)
  const first = judge.judgeReal(lexical, "view")
  if (!first.open) return { real: toBytes(lexical), closed: first.why }
  const raw = toBytes(lexical)
  // Its folder may be reached through a link; so may the file, and the agent's tools write through it.
  const real = realOf(raw) ?? join(realOf(path.dirname(raw)) ?? path.dirname(raw), path.basename(raw))
  const j = judge.judgeReal(toWords(real), "view", lexical)
  return j.open ? { real } : { real: raw, closed: j.why }
}
const join = (dir: string, name: string): string => (dir === "/" ? `/${name}` : `${dir}/${name}`)

/** Where files were changed outside every folder of the session. */
interface Further {
  real: string
  access: "closed" | "gone" | "open"
}

function sort(s: SessionAsk, reals: string[], judge: Judge): { at(i: number): Mine; further: Further[] } {
  const roots = reals.map(toBytes)
  const kept = new Map(s.kept.map((k) => [toBytes(k.real), k]))
  const by = new Map<string, Mine["files"]>()
  const further: Further[] = []
  for (const t of s.workedOn) {
    const p = place(judge, t.path)
    const fit = (list: string[]): string | undefined => list.filter((r) => inside(p.real, r)).sort((a, b) => b.length - a.length)[0]
    let root = fit(roots) ?? fit(further.map((f) => toBytes(f.real)))
    if (root === undefined) {
      root = path.dirname(p.real)
      const open = judge.judgeReal(toWords(root), "list").open
      further.push({ real: toWords(root), access: !open ? "closed" : realOf(root) === root ? "open" : "gone" })
    }
    const origin = t.origin === t.path ? p.real : place(judge, t.origin).real
    by.set(root, [...(by.get(root) ?? []), { t, real: p.real, origin, ...(p.closed ? { closed: p.closed } : {}) }])
  }
  const order = [...roots, ...further.map((f) => toBytes(f.real))]
  return { further, at: (i) => ({ files: by.get(order[i]!) ?? [], windows: s.windows, kept }) }
}

type Before = { is: "absent" } | { is: "copy"; file: string } | { is: "not_known" }

/** What the file was before the session: a copy counts only if it was taken before the first call was over. */
function beforeOf(f: Mine["files"][number], kept: Map<string, Kept>): Before {
  const k = kept.get(f.origin)
  const late = k !== undefined && f.t.firstOverAt !== undefined && k.at > f.t.firstOverAt
  if (k && !late) {
    if (k.state === "absent") return { is: "absent" }
    if (k.state === "copy" && k.file !== undefined) return { is: "copy", file: k.file }
  }
  return f.t.wasMade ? { is: "absent" } : { is: "not_known" }
}

/** The copy's bytes, or undefined when it has gone. */
function readKept(file: string): Buffer | undefined {
  try {
    return Place.of(path.dirname(file)).read(toBytes(path.basename(file)), REPO.countBytes)
  } catch (e) {
    if (e instanceof NotPlain || e instanceof Stop) return undefined
    throw e
  }
}

function ownChanges(mine: Mine, at: Place, budget: Budget, kit: Kit): Row[] {
  const out: Row[] = []
  const rel = (raw: string): string | undefined => (inside(raw, at.raw) && raw !== at.raw ? raw.slice(at.raw === "/" ? 1 : at.raw.length + 1) : undefined)
  for (const f of mine.files) {
    budget.check()
    const name = rel(f.real)
    if (name === undefined) continue
    const time = f.t.at ?? 0
    const from = f.origin !== f.real ? rel(f.origin) : undefined
    const said = f.t.how === "moved" && from === undefined ? "made" : (f.t.how ?? "changed")
    if (f.closed) {
      if (!f.t.maybe) out.push({ path: shownPath(name), how: said, closed: true, certain: true, time })
      continue
    }
    let now: ReturnType<Place["lstat"]>
    try {
      now = at.lstat(name)
    } catch {
      continue
    }
    const there = now?.isFile() === true
    const before = beforeOf(f, mine.kept)
    const base = { path: shownPath(name), closed: false, certain: true, time }
    if (before.is === "not_known") {
      if (!f.t.maybe) out.push({ ...base, how: there ? (said === "removed" ? "changed" : said) : "removed", ...(there && from !== undefined ? { from: shownPath(from) } : {}) })
      continue
    }
    if (before.is === "absent" && !there) continue // made, and gone again
    const old = before.is === "copy" ? readKept(before.file) : undefined
    const lost = before.is === "copy" && old === undefined
    const how = !there ? "removed" : from !== undefined && f.t.how === "moved" ? "moved" : before.is === "absent" ? "made" : "changed"
    const named = { ...base, how, ...(how === "moved" ? { from: shownPath(from!) } : {}) } as const
    const s = there ? standing(now!) : undefined
    const key = s?.sig !== undefined || !there ? `${f.real}\0${before.is === "copy" ? before.file : "-"}\0${s?.sig ?? "gone"}` : undefined
    let m = kit.memory.counts.get(key)
    if (!m) {
      m = "not_counted"
      if (!lost) {
        try {
          const b = there ? new Sides(at, budget).read(name, s!, REPO.countBytes) : undefined
          if ((old && isBinary(old)) || (b && isBinary(b))) m = old && b && old.equals(b) ? { added: 0, removed: 0 } : "not_counted"
          else if (old && b) {
            const d = compare(old, b, budget)
            m = { added: d.added, removed: d.removed }
          } else m = { added: b ? countLines(b) : 0, removed: old ? countLines(old) : 0 }
        } catch (e) {
          if (!(e instanceof NotPlain) && !(e instanceof Stop && e.why === "too_large")) throw e
        }
        kit.memory.counts.put(key, m)
      }
    }
    const same = how === "changed" && typeof m === "object" && "added" in m && m.added === 0 && m.removed === 0
    if (same) continue // as it was before
    out.push({ ...named, ...(typeof m === "object" && "added" in m ? m : {}) })
  }
  return out
}

/** Written by the disk's clock, which goes in steps. */
const STEP_MS = 10
const during = (w: Window, ms: number): boolean => ms >= w.from - STEP_MS && ms <= w.to + STEP_MS

/** What isn't committed and changed while a command ran: evidently its doing, maybe somebody else's (`certain: false`). */
function evident(files: FileChange[], rows: UncommittedFile[], mine: Mine, at: Place, prefix: string, own: Row[]): Row[] {
  const out: Row[] = []
  if (mine.windows.length === 0) return out
  const had = new Set(own.map((r) => r.path))
  // What a tool took somewhere else isn't a command's to take away.
  for (const r of own) if (r.from !== undefined) had.add(r.from)
  const touched = new Set(mine.files.map((f) => f.real))
  files.slice(0, rows.length).forEach((c, i) => {
    const r = rows[i]!
    const name = below(c.path, prefix)
    if (had.has(r.path) || name === "" || touched.has(at.at(name))) return
    let time: number | undefined
    try {
      if (c.how === "removed") {
        const dir = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : ""
        const st = at.lstat(dir)
        const word = toWords(name.slice(name.lastIndexOf("/") + 1))
        const named = mine.windows.findLast((w) => /\b(mv|rm|rmdir|unlink)\b/.test(w.text) && says(w.text, word))
        time = named?.to ?? (st && mine.windows.some((w) => during(w, st.mtimeMs)) ? st.mtimeMs : undefined)
      } else {
        const st = at.lstat(name)
        if (st) time = [st.mtimeMs, st.ctimeMs].find((t) => mine.windows.some((w) => during(w, t)))
      }
    } catch {
      return
    }
    if (time === undefined) return
    out.push({
      path: r.path, how: r.how, ...(r.from !== undefined ? { from: r.from } : {}),
      ...(r.added !== undefined ? { added: r.added } : {}), ...(r.removed !== undefined ? { removed: r.removed } : {}), closed: r.closed, certain: false, time,
    })
  })
  return out
}

/** Whether a command names a file, as a word of its own. */
function says(text: string, word: string): boolean {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    const a = text[i - 1]
    const b = text[i + word.length]
    if ((a === undefined || /[\s/"'=]/.test(a)) && (b === undefined || /[\s"';&|)]/.test(b))) return true
  }
  return false
}

const PASSED_OVER = new Set([".git", ".venv", "__pycache__", "node_modules"])

/** Without a repository there is nothing to compare with: which files changed while a command ran is all that is said. */
function duringCommands(at: Place, mine: Mine, judge: Judge, budget: Budget): Row[] {
  const out: Row[] = []
  if (mine.windows.length === 0) return out
  const access = new Access(judge, at)
  const touched = new Set(mine.files.map((f) => f.real))
  const walk = (dir: string): void => {
    budget.check()
    let names
    try {
      names = at.list(dir)
    } catch (e) {
      if (e instanceof NotPlain) return
      throw e
    }
    for (const n of names ?? []) {
      budget.tick()
      const p = dir === "" ? n.name : `${dir}/${n.name}`
      if (n.kind === "folder") {
        if (!PASSED_OVER.has(n.name) && !access.why(p)) walk(p)
        continue
      }
      if (n.kind !== "file" || touched.has(at.at(p))) continue
      const st = at.lstat(p)
      const w = st && mine.windows.find((x) => during(x, st.mtimeMs) || during(x, st.ctimeMs))
      if (st && w) out.push({ path: shownPath(p), how: during(w, st.birthtimeMs) ? "made" : "changed", closed: access.why(p) !== null, certain: false, time: st.mtimeMs })
    }
  }
  walk("")
  return out
}

// =====================================================================================================================
// One file's comparison.

function diff(j: Extract<Job, { kind: "diff" }>, kit: Kit): DiffResult {
  const judge = judgeOf(j.judge)
  const budget = new Budget(j.ms)
  const at = Place.of(j.folder)
  const asked = toBytes(j.path)
  try {
    if (j.side.kind === "session") {
      const s = ofSession(j, at, asked, judge, budget)
      if (s) return s
    }
    const r = open(judge, j.folder, budget, kit)
    if (!r) return j.side.kind === "uncommitted" ? { r: "view", view: { kind: "unchanged", path: j.path } } : { r: "gone", what: j.side.kind === "commit" ? "commit" : "copy" }
    const { repo, prefix } = r
    const access = new Access(judge, repo.found.root)
    const sides = new Sides(repo.found.root, budget, repo.objects, kit.memory)
    const full = prefix === "" ? asked : `${prefix}/${asked}`
    // By its name; or, for one that is shown otherwise than it is written, by what was shown.
    const pick = (all: FileChange[]): FileChange | undefined =>
      all.find((c) => c.path === full) ?? all.find((c) => under(c.path, prefix) && shownPath(below(c.path, prefix)) === j.path)
    let c: FileChange | undefined
    const more = { files: 0 }
    if (j.side.kind === "commit") {
      const o = repo.objects.get(j.side.commit)
      if (o?.kind !== "commit") return { r: "gone", what: "commit" }
      c = pick(commitChanges(repo, repo.commit(j.side.commit), access, sides, more))
    } else {
      const s = status(repo, access, sides, prefix, repo.head().id)
      c = pick(s.files ?? [])
      if (!c && s.stopped) return { r: "cant", why: s.stopped }
    }
    if (!c) {
      const closed = access.why(full)
      if (!closed && more.files > 0) return { r: "cant", why: "too_many_files" } // it may be one of those that weren't looked at
      return { r: "view", view: closed ? { kind: "closed", path: j.path, how: "changed", why: wordFor(closed) } : { kind: "unchanged", path: j.path } }
    }
    return page(c, prefix, sides, budget)
  } catch (e) {
    return { r: "cant", why: whyOf(e) }
  }
}

export function page(c: FileChange, prefix: string, sides: Sides, budget: Budget): DiffResult {
  const r = row(c, prefix)
  const name = { path: r.path, how: r.how as FileChange["how"] }
  if (c.closed) return { r: "view", view: { kind: "closed", ...name, why: wordFor(c.closed) } }
  const was = c.from ?? c.path
  const size = (p: string, s: Side | undefined): number | undefined => (s && s.mode !== SUBMODULE && s.mode !== LINK ? sides.size(p, s) : undefined)
  const sizeBefore = size(was, c.before)
  const sizeAfter = size(c.path, c.after)
  const limit = LOOK.side
  if ((sizeBefore ?? 0) > limit || (sizeAfter ?? 0) > limit) return { r: "view", view: overTheMost(name, sizeBefore, sizeAfter) }
  const a = c.before ? sides.read(was, c.before, limit) : undefined
  const b = c.after && c.after.mode !== 0o40000 ? sides.read(c.path, c.after, limit) : undefined
  return partShown(name, r.from, a, b, budget, c.how === "changed" && c.before?.mode === c.after?.mode)
}

const overTheMost = (name: { path: string; how: FileChange["how"] }, before: number | undefined, after: number | undefined): Extract<DiffView, { kind: "too_big" }> => ({
  kind: "too_big", ...name, ...(before !== undefined ? { sizeBefore: before } : {}), ...(after !== undefined ? { sizeAfter: after } : {}), limit: LOOK.side,
})

function partShown(name: { path: string; how: FileChange["how"] }, from: string | undefined, a: Buffer | undefined, b: Buffer | undefined, budget: Budget, mayBeSame: boolean): DiffResult {
  if (mayBeSame && a && b && a.equals(b)) return { r: "view", view: { kind: "unchanged", path: name.path } }
  const pa = a && pictureMime(a.subarray(0, 16))
  const pb = b && pictureMime(b.subarray(0, 16))
  if ((pa || pb) && (!a || pa) && (!b || pb)) {
    return { r: "picture", ...name, ...(a && pa ? { before: { mime: pa, bytes: a } } : {}), ...(b && pb ? { after: { mime: pb, bytes: b } } : {}) }
  }
  if ((a && isBinary(a)) || (b && isBinary(b))) {
    const mime = mimeOf(name.path, b ?? a)
    return { r: "view", view: { kind: "binary", ...name, ...(mime ? { mime } : {}), ...(a ? { sizeBefore: a.length } : {}), ...(b ? { sizeAfter: b.length } : {}) } }
  }
  const none = new Uint8Array(0)
  const h = hunksOf(compare(a ?? none, b ?? none, budget, true))
  return {
    r: "view",
    view: { kind: "text", ...name, ...(from !== undefined ? { from } : {}), added: h.added, removed: h.removed, hunks: h.hunks, cut: h.cut, ...(h.cut ? { totalLines: h.totalLines } : {}) },
  }
}

/** The file before the session first touched it against now. Null: no tool of the session's named it (a command may have changed it). */
function ofSession(j: Extract<Job, { kind: "diff" }>, at: Place, asked: string, judge: Judge, budget: Budget): DiffResult | null {
  const s = j.session
  if (!s) return { r: "gone", what: "copy" }
  const full = at.at(asked)
  const kept = new Map(s.kept.map((k) => [toBytes(k.real), k]))
  let hit: Mine["files"][number] | undefined
  for (const t of s.workedOn) {
    const p = place(judge, t.path)
    if (p.real !== full && !(inside(p.real, at.raw) && shownPath(p.real.slice(at.raw.length + 1)) === j.path)) continue
    hit = { t, real: p.real, origin: t.origin === t.path ? p.real : place(judge, t.origin).real, ...(p.closed ? { closed: p.closed } : {}) }
    if (p.real === full) break
  }
  const access = new Access(judge, at)
  const closed = hit?.closed ?? access.why(asked)
  if (closed) return { r: "view", view: { kind: "closed", path: j.path, how: hit?.t.how ?? "changed", why: wordFor(closed) } }
  if (!hit) return null
  const before = beforeOf(hit, kept)
  if (before.is === "not_known") return { r: "gone", what: "copy" }
  const old = before.is === "copy" ? readKept(before.file) : undefined
  if (before.is === "copy" && !old) return { r: "gone", what: "copy" }
  const rel = hit.real.slice(at.raw === "/" ? 1 : at.raw.length + 1)
  const st = at.lstat(rel)
  const there = st?.isFile() === true
  const from = hit.origin !== hit.real && inside(hit.origin, at.raw) ? hit.origin.slice(at.raw.length + 1) : undefined
  const how = !there ? "removed" : hit.t.how === "moved" && from !== undefined ? "moved" : before.is === "absent" ? "made" : "changed"
  const name = { path: j.path, how } as const
  if (!old && !there) return { r: "view", view: { kind: "unchanged", path: j.path } }
  if (there && st!.size > LOOK.side) return { r: "view", view: overTheMost(name, old?.length, st!.size) }
  const now = there ? new Sides(at, budget).read(rel, standing(st!), LOOK.side) : undefined
  return partShown(name, how === "moved" ? shownPath(from!) : undefined, old, now, budget, how === "changed")
}
