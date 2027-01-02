/**
 * Upkeep files of STORAGE §2.6: `upkeep.json` (the agents), `self-update.json` (the server), `app/offer.json` (the offer; the
 * app's file `app/nebrio-phone-<version>.apk` is written by the piece that fetches it, with the safe operations of
 * `StateFolder`) and `setup-history/<agent>.json` (0600, the last 20 changes).
 */
import type { SelfUpdateFile, AppOfferFile, SetupHistoryFile, UpkeepFile, KeptCurrent } from "../../../../contract/ts/storage.ts"
import type { PastUpdate } from "../../../../contract/ts/accounts.ts"
import { SETUP_CHANGES_MOST, UPDATES_MOST } from "../limits.ts"
import type { AppOffer } from "../../../../contract/ts/connection.ts"
import { JsonStore, OverFile } from "../json-store.ts"
import type { StateFolder } from "../state-folder.ts"
import { selfUpdateShape, appOfferShape, setupHistoryShape, upkeepShape } from "../shapes.ts"

// ---------------------------------------------------------------------------------------------------------------------

export const UPKEEP = "upkeep.json"
export type ProgramUpkeep = UpkeepFile["programs"][number]

/**
 * Missing/damaged: nothing is known, so nothing is updated by itself before the next look (`looked`). Whether a program may
 * be updated by itself at all is a switch in `settings.json`.
 */
export class UpkeepStore extends OverFile<JsonStore<UpkeepFile>> {
  static async open(folder: StateFolder): Promise<UpkeepStore> {
    return new UpkeepStore(
      await JsonStore.open<UpkeepFile>(folder, {
        file: UPKEEP,
        mode: 0o600,
        shape: upkeepShape,
        empty: () => ({ format: 1, programs: [] }),
        limit: (d) => {
          for (const p of d.programs) p.history.splice(UPDATES_MOST) // the newest stands first (`ended`)
        },
      }),
    )
  }
  of(program: KeptCurrent): ProgramUpkeep | undefined {
    return this.store.get().programs.find((p) => p.program === program)
  }
  /** Whether its newest version was looked up since this file began: without that nothing is updated by itself. */
  looked(program: KeptCurrent): boolean {
    return this.of(program)?.checkedAt !== undefined
  }
  /** Changes one program's record, making it if there is none. */
  change<R>(program: KeptCurrent, fn: (p: ProgramUpkeep) => R): Promise<R> {
    return this.store.update((d) => {
      let p = d.programs.find((x) => x.program === program)
      if (!p) d.programs.push((p = { program, history: [] }))
      return fn(p)
    })
  }
  /** Before the updater is started. `false`: one runs already, and nothing may be started. A rejection means the same. */
  begin(program: KeptCurrent, running: NonNullable<ProgramUpkeep["running"]>): Promise<boolean> {
    return this.change(program, (p) => {
      if (p.running) return false
      p.running = { ...running }
      delete p.waiting
      return true
    })
  }
  /** An update is over, however it went; judged by the version found afterwards. */
  ended(program: KeptCurrent, past: PastUpdate): Promise<void> {
    return this.change(program, (p) => {
      delete p.running
      p.history.unshift({ ...past })
      p.seen = past.to
    })
  }}

// ---------------------------------------------------------------------------------------------------------------------

export const SELF_UPDATE = "self-update.json"

/** Missing/damaged: no update in flight is known, so the running version counts as good. */
export class SelfUpdateStore extends OverFile<JsonStore<SelfUpdateFile>> {
  static async open(folder: StateFolder): Promise<SelfUpdateStore> {
    return new SelfUpdateStore(await JsonStore.open<SelfUpdateFile>(folder, { file: SELF_UPDATE, mode: 0o600, shape: selfUpdateShape, empty: () => ({ format: 1 }) }))
  }
  get(): Readonly<SelfUpdateFile> {
    return this.store.get()
  }
  update<R>(fn: (d: SelfUpdateFile) => R): Promise<R> {
    return this.store.update(fn)
  }}

// ---------------------------------------------------------------------------------------------------------------------

export const APP_OFFER = "app/offer.json"

/** Missing/damaged: no offer. */
export class AppOfferStore extends OverFile<JsonStore<AppOfferFile>> {
  static async open(folder: StateFolder): Promise<AppOfferStore> {
    return new AppOfferStore(await JsonStore.open<AppOfferFile>(folder, { file: APP_OFFER, mode: 0o600, shape: appOfferShape, empty: () => ({ format: 1, offer: null }) }))
  }
  get(): Readonly<AppOfferFile> {
    return this.store.get()
  }
  /** Sets the offer (`null`: withdrawn) and the app file's name inside `app/`. */
  set(offer: AppOffer | null, file?: string): Promise<void> {
    return this.store.update((d) => {
      d.offer = structuredClone(offer)
      if (file === undefined) delete d.file
      else d.file = file
    })
  }}

// ---------------------------------------------------------------------------------------------------------------------

export type SetupChangeRecord = SetupHistoryFile["changes"][number]

/** `setup-history/<agent>.json` (0600). Missing/damaged: no undo offered. In `before` covers stand where secrets were (SAFETY NS-24): whoever adds a change puts them there. */
export class SetupHistoryStore extends OverFile<JsonStore<SetupHistoryFile>> {
  static async open(folder: StateFolder, agent: string): Promise<SetupHistoryStore> {
    if (!/^[a-z0-9_]{1,40}$/.test(agent)) throw new Error("not an agent name")
    return new SetupHistoryStore(
      await JsonStore.open<SetupHistoryFile>(folder, {
        file: `setup-history/${agent}.json`,
        mode: 0o600,
        shape: setupHistoryShape,
        empty: () => ({ format: 1, changes: [] }),
        // By the order they were made in, not by the clock, which may have been put back: undoing goes the way they came.
        limit: (d) => void d.changes.splice(0, d.changes.length - SETUP_CHANGES_MOST),
      }),
    )
  }
  /** Oldest first. */
  list(): readonly SetupChangeRecord[] {
    return this.store.get().changes
  }
  last(): SetupChangeRecord | undefined {
    const c = this.list()
    return c[c.length - 1]
  }
  add(c: SetupChangeRecord): Promise<void> {
    return this.store.update((d) => {
      d.changes.push({ ...c })
    })
  }
  /** Removes the newest change (after it was undone). */
  dropLast(): Promise<SetupChangeRecord | null> {
    return this.store.update((d) => d.changes.pop() ?? null)
  }}
