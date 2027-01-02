/**
 * The records of the isolated sessions as server/storage keeps them (`sealed/<sessionId>.json`), read once and then known without waiting: the
 * looks every few seconds, the list and the gate ask for them all the time. Whoever starts a session makes its record and may take it away
 * again; every change goes through the storage's one store of it.
 */
import type { SealedFile } from "../../../contract/ts/storage.ts"
import type { JsonStore, ServerStorage } from "../../storage/src/index.ts"
import type { Left } from "./endcheck.ts"
import { isObj } from "./util.ts"

export type SealedRecord = Readonly<SealedFile>
/** Something the end check couldn't deal with, kept beside the look until the person has: the look is taken away when the session runs again. */
export interface LeftKept extends Left {
  folder: string
  says: string
  at: number
  dealtAt?: number
}
export function leftIn(r: SealedRecord): LeftKept[] {
  const left: unknown = r.left
  return Array.isArray(left) ? left.filter((l): l is LeftKept => isObj(l) && [l.id, l.rel, l.how, l.why, l.folder, l.says].every((x) => typeof x === "string")) : []
}
export function setLeft(r: SealedFile, left: readonly LeftKept[]): void {
  if (left.length === 0) delete r.left
  else r.left = [...left]
}
export function setEndedSays(r: SealedFile, says: string | undefined): void {
  if (says === undefined) delete r.endedSays
  else r.endedSays = says
}

export class Records {
  readonly #sessions: ServerStorage["isolatedSessions"]
  readonly #stores = new Map<string, JsonStore<SealedFile>>()

  constructor(sessions: ServerStorage["isolatedSessions"]) {
    this.#sessions = sessions
  }
  /** Before anything else asks. One that can't be read at all is left out here; the storage told the owner of it. */
  async load(): Promise<void> {
    for (const id of await this.#sessions.ids()) await this.know(id).catch(() => undefined)
  }
  ids(): string[] {
    return [...this.#stores.keys()]
  }
  get(id: string): SealedRecord | undefined {
    return this.#stores.get(id)?.get()
  }
  /** One that somebody else has just made. */
  async know(id: string): Promise<SealedRecord | undefined> {
    const s = this.#stores.get(id) ?? (await this.#sessions.open(id))
    if (s) this.#stores.set(id, s)
    return s?.get()
  }
  /** Settles when the change is on the disk; false: there is no record. */
  async update(id: string, change: (r: SealedFile) => void): Promise<boolean> {
    if (!(await this.know(id))) return false
    await this.#stores.get(id)!.update(change)
    return true
  }
  /** Its record was taken away: the start came to nothing. */
  forget(id: string): void {
    this.#stores.delete(id)
  }
}
