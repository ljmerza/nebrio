/**
 * What the requests about a sealed session's work have in common: finding its record and its copy, the project's list as it was when
 * it began, who has the copy to itself, and noting what became of the work (PROTOCOL §11.2, §11.13).
 */
import * as path from "node:path"
import type { ProtectedList, Refusal, SealedCopy, ServerNotice, WorkMark, Yeses } from "../../../codec/src/index.ts"
import { FILES, closedSide, type JsonStore, type ServerStorage } from "../../../storage/src/index.ts"
import type { SealedFile } from "../../../../contract/ts/storage.ts"
import { sessionRefusal } from "../files.ts"
import { clean, shortText } from "../guard.ts"
import { errorWord, type Clock, type FilesProblem, type IsolatedSession, type IsolatedSessions, type SessionsView } from "../ports.ts"
import { SEALED, WORK } from "../values.ts"
import { busy, counted, gone, invalid } from "../words.ts"
import { patternsOf } from "../work/marks.ts"
import type { BroughtTime, CopyAt, Protects, WorkRead, WorkRow } from "../work/types.ts"
import type { WorkJobs } from "../work/work.ts"

export interface SealedDeps {
  sessions?: SessionsView
  isolated: IsolatedSessions
  storage: Pick<ServerStorage, "files" | "folder" | "isolatedSessions">
  work: WorkJobs
  yeses: Yeses
  clock: Clock
  report(p: FilesProblem): void
  /** For every device, once each (STORAGE §1): what the server found of one of its own files. */
  notice(n: ServerNotice): void
}

export type Refused = { refused: Refusal & { cause: "busy" | "gone" | "invalid" | "moved" } }

export interface Found {
  id: string
  store: JsonStore<SealedFile>
  record: Readonly<SealedFile>
  copy: SealedCopy
  session: IsolatedSession | undefined
  /** Where its copy lies; undefined: nobody knows. */
  lies: Lies | undefined
}
export interface Lies {
  /** Whose folder it is: after `/clear` the first session's. What is done with a copy goes by this and not by the session. */
  with: string
  /** `copies/<with>`, and its place on the disk. */
  rel: string
  keep: string
  at: CopyAt
  /** It is on the disk. */
  there: boolean
}
/** One whose copy is there. */
export type Here = Found & { lies: Lies }

type Under = "bring" | "discard" | "push"

/** An id that is a name for a file of ours; no other can have a record. */
const GOOD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** What a copy is called once it is thrown away, until it is gone. */
export const GOING = "going"

export const IN_THE_FOLDER = "This session works in the folder itself; see what changed there."
/** `26 December`: the day at the computer. */
const dayWords = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })
export const thrownAway = (what: "copy" | "patch", at?: number): string => `The ${what} was deleted${at !== undefined ? ` on ${dayWords(at)}` : ""}.`

export class SealedHost {
  readonly d: SealedDeps
  readonly #under = new Map<string, Under>()
  readonly #seen = new Map<string, WorkRead>()
  readonly #clearing = new Map<string, Promise<void>>()

  constructor(d: SealedDeps) {
    this.d = d
  }

  /** A session's record and copy, or why there is none. `here`: what is said to one that has no copy, and at which field. */
  async find(sessionId: string, here: { says: string; field?: string } = { says: IN_THE_FOLDER, field: "sessionId" }): Promise<Found | Refused> {
    const { sessions, storage, isolated } = this.d
    if (sessions?.movedTo(sessionId)) return sessionRefusal(sessions, sessionId) as Refused
    const store = GOOD_ID.test(sessionId) ? await storage.isolatedSessions.open(sessionId) : null
    const record = store?.get()
    if (!store || !record?.copy) {
      if (record || sessions?.get(sessionId)) return { refused: invalid(here.says, here.field) }
      return { refused: gone(thrownAway("copy")) }
    }
    const { copy } = record
    return { id: sessionId, store, record, copy, session: isolated.get(sessionId), lies: await this.#lies(sessionId, copy) }
  }

  async #lies(sessionId: string, copy: SealedCopy): Promise<Lies | undefined> {
    const { folder } = this.d.storage
    const whose = await this.whose(sessionId)
    if (whose === undefined) return undefined
    const rel = `copies/${whose}`
    return {
      with: whose, rel, keep: folder.abs(rel), there: (await folder.info(`${rel}/copy`))?.kind === "folder",
      at: { copy: folder.abs(`${rel}/copy`), real: copy.real, beganAtCommit: copy.beganAtCommit },
    }
  }

  /** Whose folder a session's copy lies in, as the isolated sessions say; only a name for a file of ours is taken. */
  async whose(sessionId: string): Promise<string | undefined> {
    const whose = await this.d.isolated.copyLiesWith(sessionId)
    return whose !== undefined && GOOD_ID.test(whose) ? whose : undefined
  }

  /** The session that has the copy in this folder now: after `/clear` the last one. */
  async sessionWith(whose: string): Promise<Pick<Found, "id" | "store"> | undefined> {
    const { isolatedSessions } = this.d.storage
    const found: Pick<Found, "id" | "store">[] = []
    for (const id of await isolatedSessions.ids()) {
      if (!GOOD_ID.test(id) || this.d.sessions?.movedTo(id) || (await this.whose(id)) !== whose) continue
      const store = await isolatedSessions.open(id).catch(() => null)
      if (store?.get().copy) found.push({ id, store })
    }
    return found.find((f) => f.id !== whose) ?? found[0]
  }

  /** As `find`, for whoever needs the copy itself. */
  async withCopy(sessionId: string, here?: { says: string; field?: string }): Promise<Here | Refused> {
    const f = await this.find(sessionId, here)
    if ("refused" in f) return f
    const over = f.copy.keptUntil !== undefined && f.copy.keptUntil <= this.d.clock.now()
    return f.lies?.there && !over ? { ...f, lies: f.lies } : this.gone(f)
  }

  gone(f: Found): Refused {
    const until = f.copy.keptUntil
    return { refused: gone(thrownAway("copy", until !== undefined && until <= this.d.clock.now() ? until : undefined)) }
  }

  // ---- a patch that isn't what was kept ----

  readonly #patchesTold = new Set<string>()
  /** PROTOCOL §3.3, STORAGE §2.9: the owner is told, and with them every device; the devices once while the server runs. */
  patchDamaged(f: Found): void {
    this.d.report({ kind: "patch_damaged", sessionId: f.id })
    if (this.#patchesTold.has(f.id)) return
    this.#patchesTold.add(f.id)
    this.d.notice({
      kind: "changed_outside", at: this.d.clock.now(),
      says: `The patch kept of "${nameOf(f)}" isn't as Nebrio wrote it and isn't given out any more.${f.lies?.there ? " The copy it worked on is still there." : ""}`,
    })
  }

  // ---- one thing at a time with each copy ----

  under(lies: Pick<Lies, "with">): Under | undefined {
    return this.#under.get(lies.with)
  }

  /** Runs `fn` with the copy to itself; undefined when something else is under way with it. */
  async alone<T>(lies: Pick<Lies, "with">, what: Under, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.#under.has(lies.with)) return undefined
    this.#under.set(lies.with, what)
    try {
      return await fn()
    } finally {
      this.#under.delete(lies.with)
    }
  }

  // ---- the work as it was read ----

  /** Reads the work and remembers it, so that a yes is asked about what was seen. */
  async read(f: Here): ReturnType<WorkJobs["read"]> {
    const w = await this.d.work.read(f.lies.at, protects(f.record, this.d.clock.now()))
    if (w.r === "read") this.#keep(f.id, w)
    return w
  }

  /** What was read last, if it is this. */
  seen(id: string, digest: string, mark?: string): WorkRead | undefined {
    const w = this.#seen.get(id)
    return w?.digest === digest && (mark === undefined || w.real.mark === mark) ? w : undefined
  }

  #keep(id: string, w: WorkRead): void {
    this.#seen.delete(id)
    this.#seen.set(id, w)
    for (const old of this.#seen.keys()) {
      if (this.#seen.size <= SEALED.worksSeen) break
      this.#seen.delete(old)
    }
  }
  forget(id: string): void {
    this.#seen.delete(id)
  }

  /** Takes away what is left of a copy that was thrown away, while everything else goes on. What a stop leaves, the next start takes. */
  clear({ with: whose, rel, keep }: Pick<Lies, "keep" | "rel" | "with">, sessionId = whose): void {
    const p = (async () => {
      const { files } = this.d.storage
      const r = await this.d.work.remove(`${keep}/${GOING}`)
      if (r.r === "left") return
      await files.removeFolder(rel)
      await this.d.work.remove(`${path.dirname(path.dirname(keep))}/outgoing/${sessionId}`)
    })().catch((e) => this.d.report({ kind: "work_failed", what: "remove", why: errorWord(e) }))
    this.#clearing.set(whose, p)
    void p.finally(() => this.#clearing.get(whose) === p && this.#clearing.delete(whose))
  }
  /** Until nothing is being taken away. */
  async idle(): Promise<void> {
    while (this.#clearing.size > 0) await Promise.all(this.#clearing.values())
  }

  // ---- what became of the work ----

  async note(f: Pick<Found, "id" | "store">, change: (c: SealedCopy) => void): Promise<void> {
    // `/clear` may have come meanwhile: the copy went with the new id, and so does what became of it.
    const whose = this.d.sessions?.movedTo(f.id) ? await this.whose(f.id) : undefined
    const { id, store } = (whose !== undefined ? await this.sessionWith(whose) : undefined) ?? f
    await store.update((r) => {
      if (r.copy) change(r.copy)
    })
    const { copy } = store.get()
    if (copy) this.d.isolated.copyChanged(id, structuredClone(copy) as SealedCopy)
  }

  /** The work is in the real folder: noted in the record and beside the copy; only then the list of the bringing goes. Any part of it may have been done before. */
  async brought(f: Pick<Found, "id" | "store">, lies: Pick<Lies, "keep" | "with">, t: BroughtTime): Promise<void> {
    const times = await this.d.storage.files.open(FILES.brought, lies.with)
    await times.update((b) => {
      if (!b.times.some((x) => x.at === t.at)) b.times.push({ ...t })
    })
    await this.note(f, (c) => {
      c.brought = { at: t.at, how: t.how, ...(t.branch !== undefined ? { branch: t.branch } : {}) }
    })
    await this.d.work.settle(lies.keep)
  }

  /** Ends what a stop cut off in this copy: put back, or noted as brought. False: it couldn't be, and nothing may be begun there. */
  async recover(lies: Pick<Lies, "keep" | "with">): Promise<boolean> {
    const u = await this.d.work.undo(lies.keep)
    if (u.r === "brought") {
      const f = await this.sessionWith(lies.with)
      if (f) await this.brought(f, lies, u.time)
    }
    return u.r !== "not_yet"
  }
}

// ---- the project's list ----

const UNREADABLE = "The list couldn't be read; every file is marked."

export function protects(r: Readonly<SealedFile>, now: number): Protects {
  const list = closedSide(r, now).protectedList
  return list.kind === "read" ? { kind: "patterns", lines: list.lines } : list.kind === "none" ? { kind: "none" } : { kind: "all" }
}

export function listOf(r: Readonly<SealedFile>, now: number): ProtectedList {
  const list = closedSide(r, now).protectedList
  if (list.kind === "read") return { kind: "read", rules: patternsOf(list.lines).length }
  if (list.kind === "none") return { kind: "none" }
  const said = r.protectedList?.kind === "unreadable" ? r.protectedList.says : UNREADABLE
  return { kind: "unreadable", says: shortText(said, SEALED.listSays).text }
}

// ---- names in sentences ----

/** As many names as there is room for, one after the other, and how many more there are. Every one of them was made fit to be seen. */
export function names(all: readonly string[]): string {
  let letters = 0
  const said: string[] = []
  for (const n of all) {
    if (said.length > 0 && letters + n.length > WORK.namesInYes) break
    said.push(n)
    letters += n.length
  }
  const more = all.length - said.length
  return said.join(", ") + (more > 0 ? ` and ${counted(more, "more", "more")}` : "")
}

export const nameOf = (f: Pick<Found, "session">): string => shortText(f.session?.name ?? "Isolated session", SEALED.name).text
export const placeWords = (p: string): string => clean(p, "line").text

/** Those of a row's marks that make it start left out are all of them. */
export const markedNames = (rows: readonly WorkRow[]): string[] => rows.filter((r) => r.marks.length > 0 && !r.closed).map((r) => r.path)
export const hasMark = (r: { marks: readonly WorkMark[] }, kind: WorkMark["kind"]): boolean => r.marks.some((m) => m.kind === kind)
/** What can be laid somewhere at all: `bringable` of the reader, said of a row. */
export const canGo = (r: WorkRow): boolean => !r.closed && !r.leadsOut && !r.repository

export const threadsBusy = () => busy("The server is busy with other copies. Refresh when one of them is done.", "later")
