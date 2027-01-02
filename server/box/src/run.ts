/**
 * An isolated session while it has a container: what of it is kept on disk (`sealed/.runs/<sessionId>/`), so that a server that starts again finds
 * the same session behind the same door, or ends it the same way; and which folders and copies are taken. How long it may last, what it is and what
 * became of it stand in its record (`sealed/<sessionId>.json`) alone.
 */
import fs from "node:fs"
import path from "node:path"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import type { AdmitState } from "./admit.ts"
import { CodexCopy, isNamed, type Named } from "./codex-copy.ts"
import { codexReadArgs } from "./door/containers.ts"
import { countLeft, readDoorState, type Counted, type DoorState, type Isolated } from "./door/isolated.ts"
import type { HookSocket } from "./hooks.ts"
import type { OverBecause } from "./halves.ts"
import type { LastWord } from "./last-word.ts"
import { MemoryOf } from "./memory.ts"
import type { Machine } from "./machine.ts"
import { headGuarded, syncConversations, type MirrorState } from "./mirror.ts"
import type { FinishHere, SessionPackagesHere } from "./ports.ts"
import type { Records } from "./records.ts"
import type { Before } from "./room.ts"
import { isDir } from "./small-files.ts"
import { STORES } from "./stores.ts"
import { ensurePrivateDir, isObj, overlaps, readJsonSmall, SESSION_ID, slugOf, writePrivate } from "./util.ts"

/** `preparing`: nothing of the agent's ran yet; `running`; `ending`: its containers go, or are gone and its folders are looked at. */
export type Phase = "preparing" | "running" | "ending"

export interface RunState {
  format: 1
  /** The id it was started with: its containers, its folders here and its place under `less-reach/` carry it, whatever it is called later. */
  sessionId: string
  /** Every id it had since, the newest last. */
  ids: string[]
  /** What it may change: the folder it was given, or the top of its copy; and where in it the agent works. */
  folder: string
  cwd: string
  readFolders: string[]
  writeFolders: string[]
  /** The copy that `folder` is, by the session it was made for. */
  copyOf?: string
  door: DoorState
  /** The word its hooks are known by. */
  secret: string
  phase: Phase
  startedAt: number
  /** The first of the minutes it was given: what the record's `endsAt` is counted from. */
  countsFrom?: number
  /** The session whose own volume the agent's folder is. */
  volumeOf: string
  /** Its agent is Codex; and how it named its conversation, once it did. */
  codex?: { named?: Named; /** Whose conversation is put back into a folder that was lost. */ before?: string }
  /** The sockets lie in a short folder. */
  shortSocks?: true
  browser?: true
  overBecause?: OverBecause
  /** A person ended it, in the app: not its program by itself. */
  byPerson?: true
  /** The sentence that goes with it. */
  says?: string
  /** It ended while no server watched it: how, nobody can say. */
  lost?: true
  /** The shared file with the sign-in was found larger than any sign-in is. */
  signInLarge?: true
  /** This folder of it was lost while it ran: nothing is left to compare its folders with. */
  bare?: true
  /** The kind of helper it was asked for as; there is none of that name inside. */
  notThere?: string
  /** The memory its container was made with, in GB; left out: no limit, or one that an older server made. */
  memoryGb?: number
  /** What the container was made with, for the check after a restart of the server. */
  made?: Made
}
export interface Made {
  image: string
  program: string
  gitGuards: string[]
  org: [from: string, to: string][]
  /** Of the person's own in its agent's folder: what is mounted over it. */
  put: string[]
  /** Files of its folder that an empty one lies over. */
  over: [from: string, to: string][]
  /** The names this conversation had reached before. */
  before: string[]
}

export interface Run {
  st: RunState
  dir: string
  /** Settles when its end is finished; null while none was begun. */
  ending: Promise<void> | null
  isolated: Isolated | null
  socket: HookSocket | null
  /** The ids its socket takes: the same set it holds. */
  taken: Set<string>
  mirror: MirrorState
  /** Codex's conversation is copied out of its volume; null: Claude Code's, which lies in a folder of the server's. */
  copy: CodexCopy | null
  admit: AdmitState
  /** Whose name its commits bear, for what is run in it later. */
  author: Record<string, string>
  packages: SessionPackagesHere | null
  /** Of one nobody holds any more: what its file says was counted. */
  counted: Counted | null
  finish: FinishHere | null
  word: LastWord | null
  /** It waits for the person, and its time stands still; and that is being written down now. */
  standsStill?: boolean
  stilling?: boolean
  /** Other words of the server's that are on their way to it: of its room and of its memory. */
  tells: LastWord[]
  memory: MemoryOf
  /** When that word was given, as long as its end stays the same. */
  endTold?: number
  /** By its hooks, whether a turn goes on. Taken for so until it is known. */
  works: boolean
  /** What lay in its folders before it, until its record has it. */
  before: Before
  /** The folders that take the most, as last counted. */
  most: { where: string; bytes: number }[]
  /** Its programs that the kernel ended for want of memory: how many, the last one's name, when; and that name as the kernel has it. */
  stops?: { times: number; program: string; at: number }
  stoppedAt?: number
  stoppedLast?: string | undefined
  /** What its agent does before it works, as far as that is known beforehand: said first of all to whoever follows it. */
  first: readonly string[]
  /** Its agent asks its maker what applies to the account, and has no way there: until it was heard. */
  asksRules: boolean
}

/** Every folder a run may change, its own first. */
export const changes = (st: Pick<RunState, "folder" | "writeFolders">): string[] => [st.folder, ...st.writeFolders]
/** The id it goes by now. */
export const nowId = (st: Pick<RunState, "ids">): string => st.ids.at(-1)!
/** A run's files for its `i`th changeable folder. */
export const nth = (name: string, i: number): string => (i === 0 ? name : name.replace(/^([a-z]+)/, `$1-${i}`))

/** What is being made ready now, from the step in which its folders are taken to the step in which it is a run. */
export interface Preparing {
  sessionId: string
  folder: string
  writeFolders: string[]
  copyOf?: string
  box?: true
  codex?: true
}

const STATE = "state.json"
/** Its conversations are listed by files of their own; the state itself is small. */
const STATE_BYTES = 4 * 1024 * 1024

export class Runs {
  readonly #m: Machine
  readonly #records: Records
  readonly #all = new Map<string, Run>()
  readonly preparing = new Set<Preparing>()

  constructor(m: Machine, records: Records) {
    this.#m = m
    this.#records = records
  }

  // ---- Who is there

  all(): Run[] {
    return [...this.#all.values()]
  }
  /** By any id it had. */
  of(sessionId: string): Run | undefined {
    return this.all().find((r) => r.st.ids.includes(sessionId))
  }
  onCopy(keep: string): Run | undefined {
    return this.all().find((r) => r.st.copyOf === keep)
  }
  copyTaken(keep: string): boolean {
    return this.onCopy(keep) !== undefined || [...this.preparing].some((p) => p.copyOf === keep)
  }
  hold(r: Run): void {
    this.#all.set(r.st.sessionId, r)
  }
  holds(r: Run): boolean {
    return this.#all.get(r.st.sessionId) === r
  }
  dropRun(r: Run): void {
    if (this.holds(r)) this.#all.delete(r.st.sessionId)
  }
  /** Every folder an isolated session can change now, or is being started with. */
  heldFolders(but?: Preparing): string[] {
    return [...this.all().flatMap((r) => changes(r.st)), ...[...this.preparing].filter((p) => p !== but).flatMap(changes)]
  }
  /** Whether another isolated session can change one of these, or something in them. */
  areHeld(folders: readonly string[], but?: Preparing): string | undefined {
    const held = this.heldFolders(but)
    return folders.find((f) => held.some((h) => overlaps(f, h)))
  }

  // ---- Its places on disk

  dirOf(id: string): string {
    return path.join(this.#m.runsDir, id)
  }
  /** Its own place: the conversation, and the door's sockets. */
  lessOf(id: string): string {
    return path.join(this.#m.stateDir, "less-reach", id)
  }
  /** A folder like Claude Code's own, with this one's conversation in it. */
  conversationsOf(id: string): string {
    return path.join(this.lessOf(id), "agent")
  }
  /** What a prepared home is made in, and the parts of it others name. */
  homeOf(r: Run): { dir: string; claude: string; stores: string; resolv: string } {
    const dir = path.join(r.dir, "home")
    return { dir, claude: path.join(dir, "claude"), stores: path.join(dir, STORES), resolv: path.join(dir, "cfg", "resolv.conf") }
  }
  /** The folder with the door's and the hooks' sockets; made where it is missing. Null: none can be. */
  sockDir(r: Run): string | null {
    const own = path.join(this.lessOf(r.st.sessionId), "door")
    const dir = this.#m.socks.make(r.st.sessionId, own, r.st.shortSocks)
    if (dir !== null && dir !== own) r.st.shortSocks = true
    return dir
  }

  make(st: RunState): Run {
    const r: Run = {
      st, dir: this.dirOf(st.sessionId), ending: null, isolated: null, socket: null, taken: new Set(st.ids), mirror: { offsets: {} }, copy: null, admit: { clearedFrom: null }, author: {}, packages: null,
      counted: null, finish: null, word: null, tells: [], memory: new MemoryOf(), before: [], most: [], works: true, first: [], asksRules: false,
    }
    if (st.codex) r.copy = this.#copyOf(r, st.codex)
    return r
  }
  #copyOf(r: Run, codex: NonNullable<RunState["codex"]>): CodexCopy {
    const m = this.#m
    return new CodexCopy({
      read: (ask, ms) => m.ask(codexReadArgs(r.st.sessionId, m, ask), ms), to: (id) => this.conversationsOf(id), now: () => m.o.clock.now(), mirror: r.mirror, ...(codex.named ? { named: codex.named } : {}),
      keep: () => {
        if (r.copy?.named) codex.named = { ...r.copy.named }
        if (!fs.existsSync(r.dir)) return
        writePrivate(path.join(r.dir, "mirror.json"), JSON.stringify(r.mirror))
        this.save(r)
      },
    })
  }
  /** Whether what it needs outside its container is there. */
  isKept(r: Run): boolean {
    return isDir(r.dir) && fs.existsSync(path.join(r.dir, STATE))
  }
  save(r: Run): void {
    writePrivate(path.join(r.dir, STATE), `${JSON.stringify(r.st)}\n`)
  }
  /** Every session this server left on disk. */
  names(): string[] {
    try {
      return fs.readdirSync(this.#m.runsDir).filter((n) => SESSION_ID.test(n) && fs.lstatSync(path.join(this.#m.runsDir, n)).isDirectory() && !n.startsWith("box-"))
    } catch {
      return []
    }
  }
  /** One of them as it was, or null where that can't be read whole: it is taken away then, never guessed at. */
  read(id: string): Run | null {
    const v = readJsonSmall(path.join(this.dirOf(id), STATE), STATE_BYTES)
    if (!isObj(v) || v.format !== 1 || v.sessionId !== id) return null
    const texts = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === "string")
    const folder = (x: unknown): x is string => typeof x === "string" && path.isAbsolute(x) && path.resolve(x) === x
    const st = v as unknown as RunState
    if (!texts(st.ids) || st.ids.length === 0 || !st.ids.every((i) => SESSION_ID.test(i)) || !folder(st.folder) || !folder(st.cwd) || !(st.cwd === st.folder || st.cwd.startsWith(`${st.folder}/`))) return null
    if (!texts(st.readFolders) || !texts(st.writeFolders) || ![...st.readFolders, ...st.writeFolders].every(folder)) return null
    if (readDoorState(st.door) === null || typeof st.secret !== "string" || typeof st.startedAt !== "number") return null
    if (st.phase !== "preparing" && st.phase !== "running" && st.phase !== "ending") return null
    if (st.copyOf !== undefined && (typeof st.copyOf !== "string" || !SESSION_ID.test(st.copyOf) || path.basename(path.dirname(st.folder)) !== st.copyOf)) return null
    if (typeof st.volumeOf !== "string" || !SESSION_ID.test(st.volumeOf)) return null
    if (st.codex !== undefined && !(isObj(st.codex) && (st.codex.named === undefined || isNamed(st.codex.named)) && (st.codex.before === undefined || SESSION_ID.test(String(st.codex.before))))) return null
    if (st.countsFrom !== undefined && typeof st.countsFrom !== "number") return null
    const m = st.made
    if (m !== undefined && !(isObj(m) && typeof m.image === "string" && typeof m.program === "string" && texts(m.gitGuards) && texts(m.put) && texts(m.before) && [m.org, m.over].every((l) => Array.isArray(l) && l.every((x) => texts(x) && x.length === 2)))) return null
    const r = this.make(st)
    const mirror = readJsonSmall(path.join(r.dir, "mirror.json"))
    if (isObj(mirror) && isObj(mirror.offsets)) for (const [k, n] of Object.entries(mirror.offsets)) if (typeof n === "number") r.mirror.offsets[k] = n
    if (isObj(mirror) && isObj(mirror.inLong)) r.mirror.inLong = Object.fromEntries(Object.keys(mirror.inLong).map((k) => [k, true as const]))
    return r
  }
  /** One that is only ended now: what its file says it reached, which is more than its record when the server was cut off. */
  takeCount(r: Run): void {
    if (r.st.phase !== "preparing" && !r.isolated) r.counted = countLeft(r.dir, r.st.door, this.#m.o.clock.now(), this.reachedBefore(r.st))
  }

  // ---- What it said

  /** Its conversations, as far as they are new, under every id it had. */
  sync(r: Run): void {
    if (r.copy) return r.copy.look()
    try {
      let grew = 0
      for (const id of r.st.ids) grew += syncConversations(this.homeOf(r).claude, this.conversationsOf(id), slugOf(r.st.cwd), r.mirror, new Set([id]))
      if (grew > 0) writePrivate(path.join(r.dir, "mirror.json"), JSON.stringify(r.mirror))
    } catch {
      /* copied at the next turn */
    }
  }
  /** The beginning of a conversation file inside, for whether it goes on from one of these. */
  headOf(r: Run, id: string, bytes: number): Buffer | null {
    return headGuarded(this.homeOf(r).claude, ["projects", slugOf(r.st.cwd)], `${id}.jsonl`, bytes)
  }

  // ---- Its record

  /** The newest of its ids that has a record: one it only just went on to gets its own in a moment, from the starting piece. */
  recordId(st: Pick<RunState, "ids">): string {
    return st.ids.findLast((id) => this.#records.get(id) !== undefined) ?? nowId(st)
  }
  record(r: Run): Readonly<SealedFile> | undefined {
    return this.#records.get(this.recordId(r.st))
  }
  /** Settles when it is on disk. */
  async note(r: Run, change: (d: SealedFile) => void): Promise<void> {
    await this.#records.update(this.recordId(r.st), change)
  }
  /** What its door counted, as it goes into the record. */
  countInto(r: Run): (d: SealedFile) => void {
    const c = r.isolated?.said() ?? r.counted
    return (d) => {
      if (!c) return
      d.reached = structuredClone(c.reached)
      if (c.tried) d.tried = structuredClone(c.tried)
    }
  }
  /** The names sessions of the same project reached before, by their records; and this conversation itself, as it was when it was made. */
  reachedBefore(st: RunState): ReadonlySet<string> {
    const real = this.#records.get(st.sessionId)?.copy?.real ?? st.folder
    const out = new Set<string>(st.made?.before)
    for (const id of this.#records.ids()) {
      const rec = this.#records.get(id)!
      if (st.ids.includes(id) || (rec.copy?.real ?? rec.writeFolder) !== real) continue
      for (const n of namesReached(rec)) out.add(n)
    }
    return out
  }
}

export const namesReached = (rec: Readonly<SealedFile> | undefined): string[] => (rec?.reached?.places ?? []).filter((x) => x.kind === "place" && x.times > 0).map((x) => x.name.text)

/** A folder of the server's own, there and empty. */
export function emptyDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
  ensurePrivateDir(dir)
}
