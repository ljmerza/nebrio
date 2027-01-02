/**
 * The reader and the one writer of repositories, for whoever keeps copies. Nothing here speaks to a
 * device: what a session on a copy did, a copy, a patch, bringing and putting back are asked for by the server itself, and
 * the answers say what happened, not what to tell the person.
 *
 * Everything runs in threads of its own. Copies and patches take long and go one at a time, so that a thread is always
 * left for what a person waits for. One bringing at a time for each real folder; a second one is told `busy`.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import { createHash } from "node:crypto"
import type { DiffView } from "../../../codec/src/index.ts"
import type { Opened } from "../judge.ts"
import type { Judge } from "../judge.ts"
import type { Pool } from "../changes/pool.ts"
import type { FilesProblem, Timer } from "../ports.ts"
import { pictureTicket, type Tickets } from "../tickets.ts"
import { bytesFrom } from "../view.ts"
import { cleanUploadName } from "../uploads.ts"
import { NOTHING_FROM_HERE, STOPPED, cannotRead, cannotTell } from "./says.ts"
import { LOOK, WORK } from "../values.ts"
import type { BringWay, Bringing, CopyAt, CopyMade, Leaving, LocksRead, OutgoingHow, OutgoingMade, PatchMade, PlaceFound, Protects, Removed, StopFlag, Undone, WorkBack, WorkJob, WorkRead, WorkResult } from "./types.ts"

export interface WorkOptions {
  judge: Judge
  tickets: Tickets
  /** Its program is `worker.ts` beside this file. */
  pool: Pool
  timer: Timer
  report(p: FilesProblem): void
}

export type WorkDiffed =
  | { r: "view"; view: DiffView }
  /** The work isn't the one with this digest any more. */
  | { r: "stale" }
  /** The copy isn't there. */
  | { r: "no_copy" }
  | { r: "gone"; what: "commit" }
  | { r: "cant"; why: "busy" | "time" | "other" }

/** Ends a job when the device that asked is removed, or for any reason of the caller's. */
export interface Ends {
  signal?: AbortSignal
}

export interface WorkJobs {
  /**
   * Makes a copy of the repository `folder` is in, at the commit checked out there, in `to`: a folder that isn't there yet,
   * in one that is. All of it, or nothing is left. `refused`: the judge doesn't let a session work in that folder.
   */
  copy(o: { folder: string; to: string; maxBytes?: number } & Ends): Promise<CopyMade | { r: "refused"; opened: Extract<Opened, { ok: false }> }>
  /** All the copy's work, marked ones first, and how the real folder stands. */
  read(at: CopyAt, protects?: Protects): Promise<WorkRead | { r: "gone" } | { r: "busy" }>
  /** One file since the copy began, or in one commit. `path` as `read` gave it. Pictures get tickets for this device. */
  diff(o: { at: CopyAt; digest: string; path: string; commit?: string; deviceId: string }): Promise<WorkDiffed>
  /**
   * Brings the work with this digest into the real folder with this mark, whole or not at all. `keep`: the folder the copy
   * lies in (`copies/<sessionId>`, after `/clear` the first session's), never one the session can reach.
   */
  bring(o: { at: CopyAt; keep: string; digest: string; mark: string; how: BringWay } & Ends): Promise<Bringing>
  /** At a start, for each copy's `keep`, before anything else is done with it: ends what was cut off. */
  undo(keep: string): Promise<Undone>
  /** Once it is noted elsewhere that the work is brought: the list and the old files go. */
  settle(keep: string): Promise<Undone>
  /** Takes a folder of the server's own away that a session could write, a copy above all: nothing in it is followed. */
  remove(folder: string): Promise<Removed>
  /** What isn't committed in the copy, as one patch in the file `to`. */
  patch(o: { at: CopyAt; to: string; maxBytes?: number } & Ends): Promise<PatchMade>
  /** A ticket for a kept patch whose bytes are still these; null when it isn't there or isn't what was kept. */
  openPatch(o: { file: string; sha256: string; name: string; deviceId: string }): Promise<{ ticket: string; name: string; bytes: number; sha256: string } | null>

  // For pushing, and for old copies and packages.

  /**
   * Whether the copy's work is in the project, looked at now and by contents alone. For one whose session has ended: ask
   * again right before it is thrown away. One at a time; `cannot_tell` is never "back".
   */
  back(at: CopyAt): Promise<WorkBack>
  /** What the session's own commits would take along, for the proposal of a push of the work with this digest. */
  leaving(o: { at: CopyAt; digest: string }): Promise<Leaving | { r: "busy" }>
  /**
   * Makes the repository a push is made from, in `to`: a folder that isn't there yet, in one that is. It holds what is new
   * of the work and borrows the rest from the real one. All of it, or nothing is left. Nothing is pushed.
   */
  outgoing(o: { at: CopyAt; digest: string; how: OutgoingHow; to: string } & Ends): Promise<OutgoingMade>
  /** Where the code of the project in this real folder is kept, from the folder's own settings. Asks nobody. */
  place(folder: string): Promise<PlaceFound | { r: "refused"; opened: Extract<Opened, { ok: false }> }>
  /**
   * What the lock files of `folder`, and of the folders above it in the repository, name; as `commit` holds them, without
   * it the commit checked out. Data only: it names no address, and nothing is fetched.
   */
  packages(o: { folder: string; commit?: string } & Ends): Promise<LocksRead | { r: "refused"; opened: Extract<Opened, { ok: false }> }>
  /** Tests: threads there now. */
  readonly threads: number
}

/** Nobody looks at a screen meanwhile. */
const UNHURRIED: ReadonlySet<WorkJob["kind"]> = new Set(["copy", "outgoing", "packages", "patch", "remove"])

export class Work implements WorkJobs {
  readonly #o: WorkOptions
  readonly #flags = new Set<StopFlag>()
  readonly #running = new Set<Promise<unknown>>()
  readonly #folders = new Set<string>()
  #heavy: Promise<unknown> = Promise.resolve()
  #stopped = false

  constructor(o: WorkOptions) {
    this.#o = o
  }
  get threads(): number {
    return this.#o.pool.threads
  }

  /** Tells everything to end, gives it a moment to put back what it did, and leaves the rest to the next start. */
  async stop(): Promise<void> {
    this.#stopped = true
    for (const f of this.#flags) Atomics.store(new Int32Array(f), 0, 1)
    let cancel = (): void => {}
    await Promise.race([Promise.allSettled([...this.#running]), new Promise<void>((r) => (cancel = this.#o.timer.after(WORK.stopMs, r)))])
    cancel()
    await this.#o.pool.close()
  }

  async copy(o: { folder: string; to: string; maxBytes?: number } & Ends): ReturnType<WorkJobs["copy"]> {
    const opened = await this.#folder(o.folder)
    if (!opened.ok) return { r: "refused", opened }
    const to = await below(o.to)
    if (to === undefined) return { r: "failed", why: "other" }
    return this.#one(async () => {
      const a = await this.#ask({ kind: "copy", judge: this.#o.judge.facts(), ms: WORK.copyMs + WORK.overMs, within: WORK.copyMs, folder: opened.real, to, max: o.maxBytes ?? WORK.copyBytes }, o.signal)
      return a.kind === "done" ? a.result : { r: "failed", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
    })
  }

  async read(at: CopyAt, protects: Protects = { kind: "none" }): ReturnType<WorkJobs["read"]> {
    const a = await this.#ask({ kind: "read", judge: this.#o.judge.facts(), ms: WORK.readMs, within: WORK.readMs - LOOK.graceMs, ...(await placed(at)), protects })
    if (a.kind === "done") return a.result
    if (a.kind === "busy") return { r: "busy" }
    // Its thread was ended: nothing is known, and that is what is said.
    const time = a.kind === "over"
    return {
      r: "read", commits: [], commitsTotal: 0, files: [], filesTotal: 0, bringable: 0, marked: [], closed: [], digest: createHash("sha256").update(at.beganAtCommit).digest("hex"),
      real: { folder: at.real, state: "cannot_tell", sameFiles: [], sameFilesTotal: 0, mark: "cannot-tell" },
      incomplete: { why: time ? "time" : "too_large", says: `${time ? STOPPED : "There is too much here to compare."} ${NOTHING_FROM_HERE}` },
    }
  }

  async diff(o: { at: CopyAt; digest: string; path: string; commit?: string; deviceId: string }): Promise<WorkDiffed> {
    const side = o.commit !== undefined ? ({ kind: "commit", commit: o.commit } as const) : ({ kind: "began" } as const)
    const a = await this.#ask({ kind: "work_diff", judge: this.#o.judge.facts(), ms: WORK.readMs, within: WORK.readMs - LOOK.graceMs, ...(await placed(o.at)), digest: o.digest, path: o.path, side })
    if (a.kind !== "done") return { r: "cant", why: a.kind === "over" ? "time" : a.kind === "busy" ? "busy" : "other" }
    const d = a.result
    switch (d.r) {
      case "view":
        return { r: "view", view: d.view }
      case "picture": {
        const t = (s: { mime: string; bytes: Uint8Array }) => pictureTicket(this.#o.tickets, o.deviceId, s)
        return { r: "view", view: { kind: "picture", path: d.path, how: d.how, ...(d.before ? { before: t(d.before) } : {}), ...(d.after ? { after: t(d.after) } : {}) } }
      }
      case "gone":
        return { r: "gone", what: "commit" }
      case "cant":
        return { r: "cant", why: d.why === "time" ? "time" : "other" }
      default:
        return d
    }
  }

  async bring(o: { at: CopyAt; keep: string; digest: string; mark: string; how: BringWay } & Ends): Promise<Bringing> {
    const keep = await real(o.keep)
    if (keep === undefined) return { r: "gone" }
    const into = (await real(o.at.real)) ?? o.at.real
    return (
      (await this.#alone([`real ${into}`, `keep ${keep}`], async (): Promise<Bringing> => {
        // It ends by itself in time; its thread only when it is stuck, since a thread that is ended puts nothing back.
        const a = await this.#ask(
          { kind: "bring", judge: this.#o.judge.facts(), ms: WORK.bringMs + WORK.undoMs, within: WORK.bringMs, ...(await placed(o.at)), keep, digest: o.digest, mark: o.mark, how: o.how }, o.signal,
        )
        if (a.kind === "done") {
          if (a.result.r === "failed" && a.result.notPutBack) this.#o.report({ kind: "work_not_put_back", files: a.result.notPutBack.length })
          return a.result
        }
        if (a.kind === "busy") return { r: "failed", why: "stopped" }
        const u = await this.#undo(keep)
        if (u.r === "brought") return { r: "brought_untold", time: u.time }
        return { r: "failed", why: a.kind === "over" ? "time" : "other", ...(u.r === "undone" && u.notPutBack.length > 0 ? { notPutBack: u.notPutBack } : {}) }
      })) ?? { r: "busy" }
    )
  }

  async undo(at: string): Promise<Undone> {
    const keep = await real(at)
    if (keep === undefined) return { r: "nothing" }
    return (await this.#alone([`keep ${keep}`], () => this.#undo(keep))) ?? { r: "not_yet", why: "other" }
  }
  async settle(at: string): Promise<Undone> {
    const keep = await real(at)
    if (keep === undefined) return { r: "nothing" }
    return (await this.#alone([`keep ${keep}`], () => this.#undo(keep, "settle"))) ?? { r: "not_yet", why: "other" }
  }
  async #undo(keep: string, kind: "settle" | "undo" = "undo"): Promise<Undone> {
    const a = await this.#ask({ kind, ms: WORK.undoMs + WORK.overMs, keep })
    if (a.kind !== "done") return { r: "not_yet", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
    if (a.result.r === "undone" && a.result.notPutBack.length > 0) this.#o.report({ kind: "work_not_put_back", files: a.result.notPutBack.length })
    return a.result
  }

  async remove(folder: string): Promise<Removed> {
    const at = await below(folder)
    if (at === undefined) return { r: "removed" }
    return this.#one(async () => {
      const a = await this.#ask({ kind: "remove", ms: WORK.removeMs, folder: at })
      return a.kind === "done" ? a.result : { r: "left", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
    })
  }

  async patch(o: { at: CopyAt; to: string; maxBytes?: number } & Ends): Promise<PatchMade> {
    const to = await below(o.to)
    if (to === undefined) return { r: "failed", why: "other" }
    return this.#one(async () => {
      const a = await this.#ask({ kind: "patch", judge: this.#o.judge.facts(), ms: WORK.patchMs + WORK.overMs, within: WORK.patchMs, ...(await placed(o.at)), to, max: o.maxBytes ?? WORK.patchBytes }, o.signal)
      return a.kind === "done" ? a.result : { r: "failed", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
    })
  }

  async openPatch(o: { file: string; sha256: string; name: string; deviceId: string }): ReturnType<WorkJobs["openPatch"]> {
    let handle: fs.promises.FileHandle
    try {
      handle = await fs.promises.open(o.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    } catch {
      return null
    }
    let given = false
    try {
      const st = await handle.stat()
      if (this.#stopped || !st.isFile() || st.size > WORK.patchBytes) return null
      const sum = createHash("sha256")
      for await (const part of bytesFrom(handle, 0, st.size)) sum.update(part)
      if (sum.digest("hex") !== o.sha256) return null
      const name = cleanUploadName(encodeURIComponent(o.name.toWellFormed())) ?? "work.patch"
      const ticket = this.#o.tickets.issue({ deviceId: o.deviceId, what: handle, size: st.size, mime: "text/x-patch", attachment: name })
      given = true
      return { ticket, name, bytes: st.size, sha256: o.sha256 }
    } catch {
      return null
    } finally {
      if (!given) await handle.close().catch(() => {})
    }
  }

  async back(at: CopyAt): Promise<WorkBack> {
    const a = await this.#ask({ kind: "back", judge: this.#o.judge.facts(), ms: WORK.readMs, within: WORK.readMs - LOOK.graceMs, ...(await placed(at)) })
    return a.kind === "done" ? a.result : cannotTell(a.kind === "over" ? "time" : a.kind === "busy" ? "busy" : "unreadable")
  }

  async leaving(o: { at: CopyAt; digest: string }): ReturnType<WorkJobs["leaving"]> {
    const a = await this.#ask({ kind: "leaving", judge: this.#o.judge.facts(), ms: WORK.readMs, within: WORK.readMs - LOOK.graceMs, ...(await placed(o.at)), digest: o.digest })
    return a.kind === "done" ? a.result : a.kind === "busy" ? { r: "busy" } : { r: "incomplete" }
  }

  async outgoing(o: { at: CopyAt; digest: string; how: OutgoingHow; to: string } & Ends): Promise<OutgoingMade> {
    const to = await below(o.to)
    if (to === undefined) return { r: "failed", why: "other" }
    return this.#one(async () => {
      const a = await this.#ask({ kind: "outgoing", judge: this.#o.judge.facts(), ms: WORK.outgoingMs + WORK.overMs, within: WORK.outgoingMs, ...(await placed(o.at)), digest: o.digest, how: o.how, to }, o.signal)
      return a.kind === "done" ? a.result : { r: "failed", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
    })
  }

  async place(folder: string): ReturnType<WorkJobs["place"]> {
    const opened = await this.#folder(folder)
    if (!opened.ok) return { r: "refused", opened }
    const a = await this.#ask({ kind: "place", judge: this.#o.judge.facts(), ms: WORK.placeMs + LOOK.graceMs, within: WORK.placeMs, folder: opened.real })
    return a.kind === "done" ? a.result : cannotRead()
  }

  async packages(o: { folder: string; commit?: string } & Ends): ReturnType<WorkJobs["packages"]> {
    const opened = await this.#folder(o.folder)
    if (!opened.ok) return { r: "refused", opened }
    const a = await this.#ask(
      { kind: "packages", judge: this.#o.judge.facts(), ms: WORK.packagesMs + LOOK.graceMs, within: WORK.packagesMs, folder: opened.real, ...(o.commit !== undefined ? { commit: o.commit } : {}) }, o.signal,
    )
    return a.kind === "done" ? a.result : { r: "failed", why: a.kind === "over" ? "time" : a.kind === "busy" ? "stopped" : "other" }
  }

  // ---- how it is run ----

  /** A folder a session may work in, by its real place. A copy is none: it lies among the server's own files. */
  async #folder(folder: string): Promise<Opened> {
    const opened = await this.#o.judge.openJudged(folder, "session_folder", "folder")
    if (opened.ok) await opened.handle.close().catch(() => {})
    return opened
  }

  /** Copies and patches: one after the other. */
  #one<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.#heavy.then(fn)
    this.#heavy = p.catch(() => {})
    return p
  }

  /** Runs `fn` with these names to itself; undefined when somebody has one of them. */
  async #alone<T>(names: string[], fn: () => Promise<T>): Promise<T | undefined> {
    if (names.some((n) => this.#folders.has(n))) return undefined
    for (const n of names) this.#folders.add(n)
    try {
      return await fn()
    } finally {
      for (const n of names) this.#folders.delete(n)
    }
  }

  async #ask<J extends WorkJob>(job: J, signal?: AbortSignal): Promise<{ kind: "done"; result: WorkResult<J["kind"]> } | { kind: "over" } | { kind: "busy" } | { kind: "failed"; why: string }> {
    if (this.#stopped || signal?.aborted) return { kind: "busy" }
    const stop: StopFlag = new SharedArrayBuffer(4)
    const end = (): void => void Atomics.store(new Int32Array(stop), 0, 1)
    signal?.addEventListener("abort", end, { once: true })
    this.#flags.add(stop)
    // Putting back isn't told to stop.
    const given = (job.kind === "undo" || job.kind === "settle" || job.kind === "remove" ? job : { ...job, stop }) as WorkJob
    const p = this.#o.pool.askFor<WorkResult<J["kind"]>>(given, { urgent: !UNHURRIED.has(job.kind) })
    this.#running.add(p)
    try {
      const a = await p
      if (a.kind === "failed" || a.kind === "over") this.#o.report({ kind: "work_failed", what: job.kind, why: a.kind === "over" ? "time" : a.why })
      return a
    } finally {
      this.#running.delete(p)
      this.#flags.delete(stop)
      signal?.removeEventListener("abort", end)
    }
  }
}

const real = (p: string): Promise<string | undefined> => fs.promises.realpath(p).catch(() => undefined)

/** The copy by its real place. Only what is above it may be reached through links: it itself must be a folder. */
const placed = async (at: CopyAt): Promise<CopyAt> => ({ real: at.real, beganAtCommit: at.beganAtCommit, copy: (await below(at.copy)) ?? at.copy })

/** A new name in a folder that is there, by the folder's real place. */
async function below(p: string): Promise<string | undefined> {
  const dir = path.isAbsolute(p) ? await real(path.dirname(p)) : undefined
  return dir === undefined ? undefined : path.join(dir, path.basename(p))
}
