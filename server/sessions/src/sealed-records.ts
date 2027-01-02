/**
 * The records of isolated sessions, `sealed/<sessionId>.json` (STORAGE §2.8 to §2.10), only ever read here: the piece that runs them
 * writes them.
 *
 * - `sealedFromRecord`: what of a record the session's card shows. The task only names it (`taskOf`); the read folders, the project's list and the patch's
 *   sum stay where they are.
 * - `SealedRecords`: the watcher's source of them, and the names a project's sessions reached before (DESIGN §10.15).
 */
import { eachOf } from "../../conversations/src/index.ts"
import type { StateFolder } from "../../storage/src/index.ts"
import { FINISH_AFTER_MINUTES, RECORD_BYTES_MOST, RECORDS_AT_ONCE } from "./limits.ts"
import type { RecordSource, Report } from "./ports.ts"
import type { Parts } from "./sessions.ts"
import { finishOf, isObj, notCounted, reachedOf } from "./reach.ts"

type Sealed = Parts["sealed"]
type Obj = Record<string, unknown>

const DIR = "sealed"

/** Fields that go to the card as they are, guarded there with those the other parts hand in. */
const TAKEN = ["answeredAlone", "browser", "copy", "overBecause", "endsAt", "endToldAt", "heldOff", "image", "leftWork", "look", "mayReach", "preset", "signIn", "tried", "writeFolders"]

/**
 * What a record says of its session, not guarded yet (`sealedOf` does). `at`: when the record was written.
 *
 * Missing is said as STORAGE has it: `finish` is ten minutes, `reached` a count that isn't complete. A look that is missing is absent,
 * never "nothing found".
 */
export function sealedFromRecord(record: unknown, at: number): Sealed | undefined {
  if (!isObj(record) || typeof record.network !== "string") return undefined
  const setAside = (Array.isArray(record.setAside) ? record.setAside : [])
    .filter((f): f is Obj => isObj(f) && f.putBackAt === undefined)
    .map((f) => ({ id: f.id, path: f.originalPath, why: f.why, at: f.at }))
  const out: Obj = { network: record.network, setAside }
  for (const k of TAKEN) if (record[k] !== undefined) out[k] = record[k]
  // It waits for the person: no moment is its end while its time stands still, only how much of it is left (PROTOCOL §11.1).
  if (typeof record.endsAt === "number" && typeof record.waitsSince === "number" && record.overBecause === undefined) {
    delete out.endsAt
    out.minutesLeft = Math.max(0, Math.ceil((record.endsAt - record.waitsSince) / 60_000))
  }
  if (record.less !== undefined) out.less = record.less
  out.finish = finishOf(record.finish) ?? { kind: "after", minutes: FINISH_AFTER_MINUTES }
  out.reached = reachedOf(record.reached) ? record.reached : notCounted(Math.max(0, Math.round(at)))
  return out as unknown as Sealed
}

/** The project a record's session worked in: the real folder when it had a copy. */
function folderNamed(record: Obj): string | undefined {
  const real = isObj(record.copy) ? record.copy.real : undefined
  return typeof real === "string" ? real : typeof record.writeFolder === "string" ? record.writeFolder : undefined
}
const folderKey = (folder: string) => folder.replace(/(?<=.)\/+$/, "")

/** How names are compared: small, and with the dot at the end gone. */
const nameKey = (name: string) => name.toLowerCase().replace(/\.(?=$|:\d+$)/, "")

/**
 * The names a session went to: let through at least once, since asking for one that is refused must not make it known. One that was
 * covered, cut or cleaned isn't there whole, and another could pass for it.
 */
function wentTo(record: Obj): string[] {
  const names = []
  for (const p of reachedOf(record.reached)?.places ?? []) {
    if ((p.kind === "place" || p.kind === "address") && p.times > 0 && !p.name.covered && !p.name.cut && !p.name.cleaned) names.push(nameKey(p.name.text))
  }
  return names
}

interface Read {
  /** The file as it was looked at: another mark, another reading. */
  mark: string
  sealed?: Sealed
  project?: string
  /** The task of one a command started. */
  task?: string
  names: string[]
}

export class SealedRecords implements RecordSource {
  readonly #folder: StateFolder
  readonly #report: Report
  readonly #read = new Map<string, Read>()
  #noFolder = false

  constructor(folder: StateFolder, report: Report = () => {}) {
    this.#folder = folder
    this.#report = report
  }

  get(sessionId: string): Sealed | undefined {
    return this.#read.get(sessionId)?.sealed
  }

  taskOf(sessionId: string): string | undefined {
    return this.#read.get(sessionId)?.task
  }

  /** Looks at these sessions' records again, reading those that changed. Never throws. */
  async refresh(sessionIds: Iterable<string>): Promise<void> {
    const there = await this.#names()
    if (!there) return
    const wanted: string[] = []
    for (const id of sessionIds) {
      if (there.has(id)) wanted.push(id)
      else this.#read.delete(id)
    }
    await this.#each(wanted)
  }

  async read(sessionId: string): Promise<void> {
    await this.refresh([sessionId])
  }

  /**
   * Where the sessions of this project have been before, as names or numbers in the form they are compared in, the port
   * with them where there was one. `folder` is the resolved one; `except` leaves out whoever asks. A record that can't
   * be read says nothing, so that in doubt a place counts as new.
   */
  async reachedBefore(folder: string, except?: string): Promise<ReadonlySet<string>> {
    const out = new Set<string>()
    const there = await this.#names()
    if (!there) return out
    for (const id of [...this.#read.keys()]) if (!there.has(id)) this.#read.delete(id)
    await this.#each([...there])
    const project = folderKey(folder)
    for (const id of there) {
      const r = this.#read.get(id)
      if (r && id !== except && r.project === project) for (const n of r.names) out.add(n)
    }
    return out
  }

  /** The sessions that have a record. Undefined: it can't be told, and nothing is forgotten for it. */
  async #names(): Promise<Set<string> | undefined> {
    try {
      const names = await this.#folder.list(DIR)
      this.#noFolder = false
      return new Set(names.flatMap((n) => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/.test(n) ? [n.slice(0, -5)] : [])))
    } catch {
      if (!this.#noFolder) this.#report({ kind: "file_unreadable", what: "sealed_record" })
      this.#noFolder = true
      return undefined
    }
  }

  async #each(ids: readonly string[]): Promise<void> {
    await eachOf(ids, RECORDS_AT_ONCE, (id) => this.#look(id))
  }

  async #look(id: string): Promise<void> {
    const file = `${DIR}/${id}.json`
    const had = this.#read.get(id)
    let mark = "?"
    let value: Obj | undefined
    let at = 0
    try {
      const info = await this.#folder.info(file)
      if (!info) return void this.#read.delete(id)
      mark = `${info.kind}:${info.mtimeMs}:${info.size}`
      if (had?.mark === mark) return
      at = info.mtimeMs
      if (info.kind === "file" && info.size <= RECORD_BYTES_MOST) {
        const r = await this.#folder.readJson(file, (v) => v)
        if (r.kind === "missing") return void this.#read.delete(id)
        if (r.kind === "ok" && r.value.sessionId === id) value = r.value
      }
    } catch {
      if (had?.mark === mark) return
    }
    const sealed = sealedFromRecord(value, at)
    if (value && sealed) {
      const project = folderNamed(value)
      this.#read.set(id, { mark, sealed, project: project === undefined ? undefined : folderKey(project), ...(typeof value.task === "string" && value.task.trim() !== "" ? { task: value.task } : {}), names: wentTo(value) })
      return
    }
    // Damaged, a link, another session's: what was read before stands, and it is said once.
    this.#report({ kind: "file_unreadable", what: "sealed_record" })
    this.#read.set(id, { names: [], ...had, mark })
  }
}
