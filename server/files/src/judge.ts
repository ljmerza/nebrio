/**
 * The one judge of paths (PROTOCOL §6.7, DESIGN §6.5, SAFETY CS-39 to CS-44, CS-48).
 *
 * - Links and `..` are resolved by walking the path one step at a time (`#walk`, by POSIX's "Pathname Resolution"), so the judge
 *   can stop before it touches a place where macOS would ask its user (CS-48) and is asked about each link before it is followed.
 * - What is judged is the real path, and also the path as it was asked for, both without regard to case for closed
 *   names: a closed place reached under another name or in capitals is still closed.
 * - Allowed: the projects folder (when it is a sound one, CS-44) and each folder under home that has the owner's yes, never home
 *   itself. The rest of home is `ask_first`; choosing where a session starts takes the names of its folders and nothing else.
 *   Nothing outside home and projects, whatever anybody says (CS-39).
 * - Under a name with a dot straight under home programs keep what is theirs, listed or not (LISTS 1): closed, but for a folder a session was
 *   started in.
 * - Opening: `O_NOFOLLOW` on the last part, then the descriptor itself is checked to be the very path that was judged
 *   (`/proc/self/fd`, or a second walk and the inode where there is no `/proc`). A swap between judging and opening is
 *   `swapped` (CS-41).
 * - The same path gives the same answer whoever asks: nothing here depends on the device.
 */
import * as path from "node:path"
import * as fs from "node:fs"
import type { FileHandle } from "node:fs/promises"
import type { JudgeFacts } from "./changes/jobs.ts"
import type { Found } from "./words.ts"
import {
  CLOSED_ANYWHERE, HOME_AGENT_PLACES, HOME_CLOSED, MAC_ASKS_BEFORE, MAC_PERSONS_OWN, MAC_PROGRAMS_OWN, SIGN_IN_FILES, SYSTEM_PLACES, containsClosedRun, secretName,
} from "./names.ts"
import { errnoOf, realFs, systemTimer, type Fsx, type Timer } from "./ports.ts"
import { FILES } from "./values.ts"

/** What a path is asked for. `chooser`: the folder chooser's names. `web`: a page's folder. `session_folder`: where a session starts. */
export type PathUse = "chooser" | "download" | "list" | "session_folder" | "view" | "web"

/** Why something is kept back by where it is or by its name (`Access.why`, PROTOCOL §6.10). */
export type ClosedWhy = "ask_first" | "private_place" | "telling_name" | "out_of_reach"
/** No yes opens these. */
type AlwaysClosed = "private_place" | "telling_name" | "out_of_reach"

export type Judged = { open: true } | { open: false; why: ClosedWhy }

export type PathVerdict = { open: true; real: string } | NotOpen
/** `allowIn`: for `mac_switch_off`. */
export interface NotOpen {
  open: false
  why: Found
  allowIn?: "files_and_folders" | "full_disk_access"
}

export type Resolved =
  | { kind: "ok"; real: string; stat: fs.Stats }
  /** Not there; `at` is where the walk got to, the rest of the path added (judged in place of the path asked). */
  | { kind: "missing"; at: string }
  | { kind: "no_permission" }
  | { kind: "loop" }
  /** macOS: a protected place reached and, as asked, not touched; `at` as for `missing`. */
  | { kind: "protected"; at: string }
  /** macOS: touching a protected place was refused, or the computer is asking its user (no answer in time). */
  | { kind: "privacy"; allowIn: "files_and_folders" | "full_disk_access" }
type Closed = { kind: "closed"; why: AlwaysClosed }

/** One look at the disk that a walk needs; `guarded` is the Mac's protected place it would touch. */
interface Look {
  what: "leads_to" | "stat"
  at: string
  guarded: string | null
}
/** What the look gave: one of the three. */
interface Seen {
  stat?: fs.Stats
  leadsTo?: string
  failed?: Resolved
}

export type Opened =
  | { ok: true; handle: FileHandle; real: string; stat: fs.BigIntStats }
  | { ok: false; why: Found; allowIn?: "files_and_folders" | "full_disk_access" }

export interface JudgeOptions {
  /** The owner's home folder. */
  home: string
  /** `process.platform` unless given (tests play a Mac). */
  platform?: string
  /** The server-wide settings, read at every judgement so a change holds at once for every device. */
  settings(): { projectsFolder: string; allowedFolders: readonly string[] }
  /** Folders sessions have worked in. */
  workedIn(): Iterable<string>
  /**
   * Places closed as private: the agents' own folders (`CLAUDE_CONFIG_DIR` or `~/.claude`, `CODEX_HOME` or `~/.codex`,
   * `~/.claude.json`), Nebrio's state folder, the terminals folder, the admin socket's folder, and where a tool's own variable
   * has moved a place of the list (`movedPlaces`).
   */
  privatePlaces: string[]
  /** Nebrio's `attachments/` folder: its `data` files may be viewed (they came from a device), nothing else there. */
  attachmentsDir?: string
  fs?: Fsx
  timer?: Timer
  /** How long touching a protected place may take before the computer is taken to be asking (`FILES.computerAsksMs`). */
  touchLimitMs?: number
  /** Tests: called between judging and opening, to swap a file for a link. */
  between?(real: string): void | Promise<void>
}

/** The steps of a path, the next one last. */
const stepsUpward = (p: string): string[] => p.split("/").filter((step) => step !== "" && step !== ".").reverse()

export class Judge {
  readonly #o: JudgeOptions
  readonly #fs: Fsx
  readonly #timer: Timer
  readonly #mac: boolean
  readonly #home: string
  /** Protected places being touched now, by root, with how many touches are out (for `folders.suggest`'s `computerAsking`). */
  readonly #asking = new Map<string, number>()

  constructor(o: JudgeOptions) {
    this.#o = o
    this.#fs = o.fs ?? realFs
    this.#timer = o.timer ?? systemTimer
    this.#mac = (o.platform ?? process.platform) === "darwin"
    this.#home = path.resolve(o.home)
  }

  get home(): string {
    return this.#home
  }
  get mac(): boolean {
    return this.#mac
  }

  // ---- comparisons ---------------------------------------------------------------------------------------------------

  /** Allowed places compare by case only where the file system ignores it (a Mac); closed names always ignore it. */
  #same(a: string, b: string): boolean {
    return this.#mac ? a.toLowerCase() === b.toLowerCase() : a === b
  }
  #inside(p: string, root: string): boolean {
    const a = this.#mac ? p.toLowerCase() : p
    const r = this.#mac ? root.toLowerCase() : root
    if (r === "/") return a.startsWith("/")
    return a === r || a.startsWith(r + "/")
  }
  /** Case-insensitive containment, for closing. */
  static #insideAnyCase(p: string, root: string): boolean {
    const a = p.toLowerCase()
    const r = root.toLowerCase()
    if (r === "/") return true
    return a === r || a.startsWith(r + "/")
  }

  #privatePlaces(): string[] {
    return [...this.#o.privatePlaces.map((p) => path.resolve(p)), ...HOME_AGENT_PLACES.map((p) => path.join(this.#home, p))]
  }

  #really: { at: number; places: string[] } | undefined

  /**
   * (SAFETY TS-15) Where the private places and the agents' sign-ins really lie, when they are links: a folder kept among the
   * projects by a keeper of settings files is as closed there. Only links are read for it, none of the files; looked at anew every
   * second. What can't be followed without touching a Mac's protected place is closed from there on.
   */
  #realPlaces(): string[] {
    const now = performance.now()
    if (this.#really && now - this.#really.at < FILES.reallyMs) return this.#really.places
    const places = new Set<string>()
    const own = this.#privatePlaces()
    for (const p of own)
      for (const at of [p, ...SIGN_IN_FILES.map((f) => path.join(p, f))]) {
        const r = this.#resolveNow(at)
        if (r.kind !== "ok" && r.kind !== "protected") continue
        const real = r.kind === "ok" ? r.real : r.at
        if (!own.some((x) => Judge.#insideAnyCase(real, x)) && !Judge.#insideAnyCase(this.#home, real)) places.add(real)
      }
    this.#really = { at: now, places: [...places] }
    return this.#really.places
  }

  /** Every place closed by where it is, for whoever judges many files at once (`changes/access.ts`). */
  closedPlaces(): string[] {
    return [...this.#privatePlaces(), ...this.#realPlaces()]
  }

  /** Why a project folder can't be the projects folder (CS-44), or null when it can. */
  projectsProblem(folder: string): "holds_private" | "home" | "not_absolute" | "private" | null {
    if (typeof folder !== "string" || !path.isAbsolute(folder)) return "not_absolute"
    const f = path.resolve(folder)
    if (Judge.#insideAnyCase(this.#home, f)) return "home"
    if (this.#closedWhy(f) !== null) return "private"
    for (const p of this.#privatePlaces()) if (Judge.#insideAnyCase(p, f)) return "holds_private"
    return null
  }

  #projects(): string | null {
    const s = this.#o.settings()
    if (this.projectsProblem(s.projectsFolder) !== null) return null
    return path.resolve(s.projectsFolder)
  }

  /** Folders sessions worked in, by which a folder is named and one under a dot is a session's own. */
  #worked(): string[] {
    return this.#sound(this.#o.workedIn())
  }

  /** Folders with a yes. */
  #allowed(): string[] {
    return this.#sound(this.#o.settings().allowedFolders)
  }

  /** Those under home, never home itself, not closed: the list of the yeses can be written by hand too. */
  #sound(folders: Iterable<string>): string[] {
    const out: string[] = []
    for (const f of folders) {
      if (typeof f !== "string" || !path.isAbsolute(f)) continue
      const r = path.resolve(f)
      if (!this.#inside(r, this.#home) || this.#same(r, this.#home)) continue
      if (this.#closedWhy(r) !== null) continue
      out.push(r)
    }
    return out
  }

  /** Closed by place or name, above every yes (lists 1 and 2). */
  #closedWhy(p: string): AlwaysClosed | null {
    for (const place of this.closedPlaces()) if (Judge.#insideAnyCase(p, place)) return "private_place"
    const parts = p.split("/").filter((x) => x !== "")
    if (containsClosedRun(parts, CLOSED_ANYWHERE)) return "private_place"
    for (const k of HOME_CLOSED) if (Judge.#insideAnyCase(p, path.join(this.#home, k))) return "private_place"
    // The system's own, unless the owner's home lies in it (`/var/home` on some systems, `/root` for root).
    for (const s of SYSTEM_PLACES) if (Judge.#insideAnyCase(p, s) && !(Judge.#insideAnyCase(this.#home, s) && Judge.#insideAnyCase(p, this.#home))) return "out_of_reach"
    const last = parts[parts.length - 1]
    if (last !== undefined && secretName(last)) return "telling_name"
    return null
  }

  /** `#closedWhy` for a look-up of an agent's, which no yes opens and nobody's forgetting closes. */
  alwaysClosed(p: string): AlwaysClosed | null {
    return this.#closedWhy(path.resolve(p))
  }

  /**
   * LISTS 1, "What the list can't know": under a name with a dot straight under home, where programs keep what is theirs, and on a Mac under its `Library`.
   * `own`: a session's own folder, which is that session's to see, with what is beneath it.
   */
  programsOwn(real: string, own?: string): boolean {
    if (!this.#inside(real, this.#home) || this.#same(real, this.#home)) return false
    const first = path.relative(this.#mac ? this.#home.toLowerCase() : this.#home, this.#mac ? real.toLowerCase() : real).split("/")[0]!
    const library = this.#mac && first === MAC_PROGRAMS_OWN.toLowerCase() && !MAC_PERSONS_OWN.some((p) => this.#inside(real, path.join(this.#home, p)))
    if (!first.startsWith(".") && !library) return false
    return own === undefined || this.#same(own, this.#home) || !this.#inside(real, own)
  }

  /** The attachments' own rule: `<attachments>/<id>/data` opens for viewing; everything else there is private. */
  #attachment(p: string, use: PathUse): Judged | null {
    const dir = this.#o.attachmentsDir
    if (!dir) return null
    const root = path.resolve(dir)
    if (!this.#inside(p, root)) return null
    const rest = p.slice(root.length + 1).split("/")
    if (rest.length === 2 && rest[1] === "data" && (use === "view" || use === "download")) return { open: true }
    return { open: false, why: "private_place" }
  }

  /** Whether `p` is an attachment's data path, kept or not (for `not_kept`). */
  attachmentPath(p: string): boolean {
    const dir = this.#o.attachmentsDir
    if (!dir) return false
    const root = path.resolve(dir)
    const r = path.resolve(p)
    if (!this.#inside(r, root)) return false
    const rest = r.slice(root.length + 1).split("/")
    return rest.length === 2 && rest[1] === "data" && /^[A-Za-z0-9._~-]{1,128}$/.test(rest[0]!)
  }

  /**
   * Judges a real (already resolved) path. Pure and synchronous: listings judge each entry with it. `chooser` is the
   * folder chooser's listing (names only), which sees the folders of home.
   */
  judgeReal(real: string, use: PathUse, asked?: string): Judged {
    const shut = (why: ClosedWhy): Judged => ({ open: false, why })
    const att = this.#attachment(real, use)
    if (att) return att
    const closed = this.#closedWhy(real) ?? (asked !== undefined ? this.#closedWhy(path.resolve(asked)) : null)
    if (closed) return shut(closed)
    if (use === "web" && real.split("/").some((x) => x.startsWith("."))) return shut("out_of_reach")
    const projects = this.#projects()
    if (projects !== null && this.#inside(real, projects)) return { open: true }
    if (this.programsOwn(real) && !this.#worked().some((w) => this.#inside(real, w))) return shut("private_place")
    if (!this.#inside(real, this.#home)) return shut("out_of_reach")
    if (use === "chooser") return { open: true }
    if (this.#same(real, this.#home)) return shut("out_of_reach")
    if (use === "session_folder" || this.#allowed().some((f) => this.#inside(real, f))) return { open: true }
    return shut("ask_first")
  }

  /**
   * Which folder a yes is asked for when somebody wants to see `p`: the one a session works in there, the innermost, since that is what a
   * person knows it by; else the folder itself, or the one the file lies in. `already`: it is open. Everything no yes opens says why.
   */
  async folderToAllow(p: string): Promise<NotOpen | { folder: string; already: boolean }> {
    const v = await this.verdict(p, "list")
    if (v.open) return { folder: this.rootOf(v.real, "list"), already: true }
    if (v.why !== "ask_first") return v
    const r = await this.resolveOpen(p, true)
    if (r.kind !== "ok") return { open: false, why: "gone" }
    const at = r.stat.isDirectory() ? r.real : path.dirname(r.real)
    const around = this.#worked().filter((w) => this.#inside(at, w)).sort((a, b) => b.length - a.length)[0]
    return { folder: around ?? at, already: false }
  }

  /** The folder a listing's crumbs start from: the projects folder, the one with a yes, or home for whoever chooses a folder. */
  rootOf(real: string, use: "chooser" | "list"): string {
    const projects = this.#projects()
    if (projects !== null && this.#inside(real, projects)) return projects
    if (use === "chooser") return this.#inside(real, this.#home) ? this.#home : real
    return this.#allowed().filter((f) => this.#inside(real, f)).sort((a, b) => a.length - b.length)[0] ?? real
  }

  /** All it judges by, as it is now: for the thread that looks at changes, which judges by itself. */
  facts(): JudgeFacts {
    return {
      home: this.#home, platform: this.#o.platform ?? process.platform, settings: { ...this.#o.settings() }, workedIn: [...this.#o.workedIn()],
      privatePlaces: [...this.#o.privatePlaces], ...(this.#o.attachmentsDir !== undefined ? { attachmentsDir: this.#o.attachmentsDir } : {}),
    }
  }

  projectsFolder(): string | null {
    return this.#projects()
  }

  // ---- macOS's protected places ---------------------------------------------------------------------------------------

  /** The protected place `p` is in, if any (Mac only). Judged by the path alone. */
  protectedRoot(p: string): string | null {
    if (!this.#mac) return null
    const roots = MAC_ASKS_BEFORE.map(([place]) => place.replace(/^~(?=\/)/, () => this.#home))
    return roots.find((root) => Judge.#insideAnyCase(p, root)) ?? null
  }

  /** A protected place the computer is asking about now (an access that hasn't come back), if any. */
  computerAsking(): string | undefined {
    for (const [root] of this.#asking) return root
    return undefined
  }

  /** Runs one touch of a protected place within the time limit; the attempt stays noted while it hangs. */
  async #timed<T>(root: string | null, op: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; e: unknown } | { ok: false; timedOut: true }> {
    if (root === null) {
      try {
        return { ok: true, v: await op() }
      } catch (e) {
        return { ok: false, e }
      }
    }
    this.#asking.set(root, (this.#asking.get(root) ?? 0) + 1)
    const p = op().then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, e }),
    )
    void p.finally(() => {
      const n = (this.#asking.get(root) ?? 1) - 1
      if (n <= 0) this.#asking.delete(root)
      else this.#asking.set(root, n)
    })
    let cancel = (): void => {}
    const limit = new Promise<{ ok: false; timedOut: true }>((resolve) => {
      cancel = this.#timer.after(this.#o.touchLimitMs ?? FILES.computerAsksMs, () => resolve({ ok: false, timedOut: true }))
    })
    const r = await Promise.race([p, limit])
    cancel()
    return r
  }

  // ---- resolving ------------------------------------------------------------------------------------------------------

  /**
   * Where a path really leads, one step at a time. It touches nothing itself: it gives out each look it needs, and whoever drives it
   * looks, in its time (`resolve`) or at once (`#resolveNow`).
   */
  *#walk(input: string, touch: boolean, closed?: (link: string) => AlwaysClosed | null): Generator<Look, Resolved | Closed, Seen> {
    // `real` holds no link any more, so that one step up from it is a step up on the disk too.
    let real = "/"
    let stat: fs.Stats | undefined
    let followed = 0
    const ahead = stepsUpward(path.resolve(input))
    // With no step left there may still be nothing known of `real`: it is `/`, or the last step was `..`.
    for (let step = ahead.pop(); step !== undefined || !stat; step = ahead.pop()) {
      if (step === "..") {
        real = path.dirname(real)
        stat = undefined
        continue
      }
      const at = step === undefined ? real : path.join(real, step)
      const andOn = (): string => path.join(at, ...ahead.toReversed())
      const guarded = this.protectedRoot(at)
      if (guarded !== null && !touch) return { kind: "protected", at: andOn() }
      const here = yield { what: "stat", at, guarded }
      if (!here.stat) return here.failed?.kind === "missing" ? { kind: "missing", at: andOn() } : here.failed!
      if (here.stat.isSymbolicLink()) {
        const why = closed?.(at)
        if (why) return { kind: "closed", why }
        if (++followed > FILES.links) return { kind: "loop" }
        const { leadsTo, failed } = yield { what: "leads_to", at, guarded }
        if (leadsTo === undefined) return failed!.kind === "missing" ? { kind: "missing", at: andOn() } : failed!
        if (leadsTo.startsWith("/")) real = "/"
        stat = undefined
        ahead.push(...stepsUpward(leadsTo))
        continue
      }
      if (ahead.length > 0 && !here.stat.isDirectory()) return { kind: "missing", at: andOn() }
      real = at
      stat = here.stat
    }
    return { kind: "ok", real, stat }
  }

  /**
   * Where a path really leads. With `touch: false` a Mac's protected place is never touched: the walk stops there (`protected`).
   * `closed`: asked of each link on the way, before it is followed; an answer ends the walk.
   */
  async resolve(input: string, touch: boolean): Promise<Resolved>
  async resolve(input: string, touch: boolean, closed: (link: string) => AlwaysClosed | null): Promise<Resolved | Closed>
  async resolve(input: string, touch: boolean, closed?: (link: string) => AlwaysClosed | null): Promise<Resolved | Closed> {
    const walk = this.#walk(input, touch, closed)
    let now = walk.next()
    while (!now.done) {
      const { what, at, guarded } = now.value
      const r = await this.#timed(guarded, async (): Promise<Seen> => (what === "stat" ? { stat: await this.#fs.lstat(at) } : { leadsTo: await this.#fs.readlink(at) }))
      now = walk.next(r.ok ? r.v : { failed: "timedOut" in r ? { kind: "privacy", allowIn: "files_and_folders" } : this.#failure(r.e, at, guarded) })
    }
    return now.value
  }

  /** `resolve`, with each link on the way judged as well: one in a closed place, or closed by its name, isn't followed. */
  resolveOpen(input: string, touch: boolean): Promise<Resolved | Closed> {
    return this.resolve(input, touch, (link) => this.#closedWhy(link))
  }

  /** `resolve` at once, for what has to answer at once; a protected place is never touched. */
  #resolveNow(input: string, closed?: (link: string) => AlwaysClosed | null): Resolved | Closed {
    const walk = this.#walk(input, false, closed)
    let now = walk.next()
    while (!now.done) {
      const { what, at } = now.value
      let seen: Seen
      try {
        seen = what === "stat" ? { stat: fs.lstatSync(at) } : { leadsTo: fs.readlinkSync(at) }
      } catch (e) {
        seen = { failed: this.#failure(e, at, null) }
      }
      now = walk.next(seen)
    }
    return now.value
  }

  #failure(e: unknown, at: string, guarded: string | null): Resolved {
    const code = errnoOf(e)
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "missing", at }
    if (code === "ELOOP") return { kind: "loop" }
    if (code === "EPERM" && this.#mac) return { kind: "privacy", allowIn: guarded !== null ? "files_and_folders" : "full_disk_access" }
    return { kind: "no_permission" }
  }

  // ---- verdicts -------------------------------------------------------------------------------------------------------

  /** Whether a path opens for this use, and where it really leads. */
  async verdict(p: string, use: PathUse): Promise<PathVerdict> {
    if (typeof p !== "string" || !p.startsWith("/") || p.includes("\0") || p.length > FILES.path) return { open: false, why: "gone" }
    const asked = path.resolve(p)
    // The path as asked for is judged first, so a closed place is refused without being touched.
    const early = this.#closedWhy(asked)
    const attachment = this.#attachment(asked, use) !== null
    if (early !== null && !attachment) return { open: false, why: early }
    // Each link on the way is judged too (TS-15): one that passes through a closed place is closed, wherever it ends.
    const r = await (attachment ? this.resolve(asked, true) : this.resolveOpen(asked, true))
    switch (r.kind) {
      case "closed":
        return { open: false, why: r.why }
      case "missing":
      case "loop": {
        // Something that isn't there is judged by the path as asked: outside stays outside, and says nothing more.
        const lex = this.judgeReal(r.kind === "missing" ? r.at : asked, use, asked)
        return { open: false, why: lex.open ? "gone" : lex.why }
      }
      case "no_permission":
        return { open: false, why: "no_permission" }
      case "protected":
      case "privacy":
        return { open: false, why: "mac_switch_off", allowIn: r.kind === "privacy" ? r.allowIn : "files_and_folders" }
    }
    const j = this.judgeReal(r.real, use, asked)
    if (j.open) return { open: true, real: r.real }
    // The folder of a file right under home is home, for which no yes is asked.
    return { open: false, why: j.why === "ask_first" && !r.stat.isDirectory() && this.#same(path.dirname(r.real), this.#home) ? "out_of_reach" : j.why }
  }

  /** For the sessions' list: whether a session's folder opens in the file view. Never touches a Mac's protected place. */
  folderAccess(folder: string): "ask_first" | "closed" | "open" {
    if (typeof folder !== "string" || !path.isAbsolute(folder)) return "closed"
    const r = this.#resolveNow(folder, (link) => this.#closedWhy(link))
    if (r.kind !== "ok" && r.kind !== "protected") return "closed"
    const j = this.judgeReal(r.kind === "ok" ? r.real : r.at, "list", folder)
    if (j.open) return "open"
    return j.why === "ask_first" ? "ask_first" : "closed"
  }

  // ---- opening what was judged ----------------------------------------------------------------------------------------

  /**
   * Judges, then opens the very thing judged: `O_NOFOLLOW` on the last part, and the descriptor checked to be that path.
   * The caller closes the handle.
   */
  async openJudged(p: string, use: PathUse, want: "file" | "folder"): Promise<Opened> {
    const v = await this.verdict(p, use)
    if (!v.open) return { ok: false, why: v.why, ...(v.allowIn ? { allowIn: v.allowIn } : {}) }
    return this.openReal(v.real, want)
  }

  /** Opens a real path judged already (`openJudged`, or a listing's entry). */
  async openReal(real: string, want: "file" | "folder"): Promise<Opened> {
    await this.#o.between?.(real)
    // Without waiting: a pipe opened for reading would hold on until somebody writes.
    const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK, O_RDONLY } = fs.constants
    const flags = O_RDONLY | O_NOFOLLOW | O_NONBLOCK | (want === "folder" ? O_DIRECTORY : 0)
    const root = this.protectedRoot(real)
    let late = false
    const opened = await this.#timed(root, async () => {
      const h = await this.#fs.open(real, flags)
      // Nobody waits for it any more: it isn't left open.
      if (late) await h.close()
      return h
    })
    if (!opened.ok) {
      late = true
      if ("timedOut" in opened) return { ok: false, why: "mac_switch_off", allowIn: "files_and_folders" }
      const code = errnoOf(opened.e)
      if (code === "ELOOP") return { ok: false, why: "swapped" }
      if (code === "ENOTDIR") {
        // A file where a folder was asked for, or a part above swapped for something else.
        const again = await this.resolve(real, true)
        return { ok: false, why: again.kind === "ok" && again.real === real && !again.stat.isDirectory() ? "not_folder" : "swapped" }
      }
      if (code === "ENOENT") return { ok: false, why: "gone" }
      if (code === "EPERM" && this.#mac) return { ok: false, why: "mac_switch_off", allowIn: root !== null ? "files_and_folders" : "full_disk_access" }
      return { ok: false, why: "no_permission" }
    }
    const h = opened.v
    let why: Found
    try {
      const stat = await h.stat({ bigint: true })
      if (!(await this.#isStill(h, real))) why = "swapped"
      else if (want === "file" && stat.isDirectory()) why = "is_folder"
      else return { ok: true, handle: h, real, stat }
    } catch {
      why = "no_permission"
    }
    await h.close().catch(() => {})
    return { ok: false, why }
  }

  /** Whether an open descriptor is the path judged. */
  async #isStill(h: FileHandle, real: string): Promise<boolean> {
    const viaProc = await fs.promises.readlink(`/proc/self/fd/${h.fd}`).catch(() => null)
    if (viaProc !== null) return viaProc === real
    // No /proc (a Mac): walk the path again and compare the inode with the descriptor's.
    const again = await this.resolve(real, true)
    if (again.kind !== "ok" || again.real !== real) return false
    const st = await h.stat()
    return st.dev === again.stat.dev && st.ino === again.stat.ino
  }

  /** The path to read an opened folder's entries through: the descriptor itself where the system allows it. */
  static throughHandle(h: FileHandle, real: string): string {
    return fs.existsSync("/proc/self/fd") ? `/proc/self/fd/${h.fd}` : real
  }
}
