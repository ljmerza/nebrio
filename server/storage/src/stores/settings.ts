/**
 * `settings.json` (STORAGE §2.4): the server's settings, and the guarded switches with the device that chose each.
 *
 * The seal stands over everything but the plain settings (`PLAIN`). Missing → as the host says, every guarded switch off, one
 * isolated session at a time. Wrongly sealed → the plain settings stay, every guarded switch is off or the narrower, and what
 * agents start has no internet. Damaged → the same, and the plain ones as at the beginning with the way in off until the owner
 * turns it on. Taken away though it was written once (`identity/settings.mark`) → as wrongly sealed. `sealed-store.ts` has the rest.
 *
 * Who may do what (TS-1, TS-4, TS-116): the command may turn off, lower and take away; turning on, raising and both ways of
 * `agentsNoInternet` are a paired device's. The yes that some of them need is asked by the caller before. Only `isolatedInternet` may be
 * turned on by the command as well: its caller has the yes typed in the owner's own shell (TS-155), and no device stands beside it then.
 *
 * `isolatedInternet` missing in a good file: it is from before there was such a switch. Off, and the owner is told once (PROTOCOL §11.19);
 * that it was told is that the switch is written from then on.
 *
 * A removed device (TS-6, TS-52, TS-116): its `no_limit` becomes one place, its `always` becomes `may_offer`, the upkeep it
 * turned on goes off, and so does the internet it opened for isolated sessions (TS-156). Its other choices stay, `agentsNoInternet` above all.
 */
import type { KeptCurrent, SettingsFile } from "../../../../contract/ts/storage.ts"
import type { AllowedFolder } from "../../../../contract/ts/connection.ts"
import { SEALED_PLACES, isolatedNotes, type IsolatedNote, type SealedLimit } from "../../../../contract/ts/sealed-work.ts"
import { isolatedWorkflows, type IsolatedWorkflows } from "../../../../contract/ts/turned.ts"
import type { RoomSize, RoomSettings } from "../../../../contract/ts/room.ts"
import { canonical } from "../canonical.ts"
import { OverFile } from "../json-store.ts"
import { SealedStore, type ChangeAnswer, type ChangeBy, type SealedFound } from "../sealed-store.ts"
import type { SealKey } from "../seal.ts"
import type { StateFolder } from "../state-folder.ts"
import { settingsShape } from "../shapes.ts"

export const SETTINGS = "settings.json"
/** Holds nothing: that `settings.json` was written once, which tells "never there" from "taken away". */
export const SETTINGS_MARK = "identity/settings.mark"

/** Why the way in is off after damage (`phoneWayInOffBecause`). */
export const OFF_BECAUSE_DAMAGED = "settings_damaged"

/** The settings that aren't guarded: the owner may also change them in the file. */
export const PLAIN = ["withCodex", "allowedFolders", "continueAfterSignIn", "debugLogEndsAt", "isolatedRoom", "phoneWayIn", "phoneWayInOffBecause", "projectsFolder", "selfUpdate", "statedAddress"] as const
export type PlainKey = (typeof PLAIN)[number]
export type PlainSettings = Pick<SettingsFile, PlainKey>

/** The guarded switches that are on or off and need a device to go on. */
export type GuardedSwitch = "newestModel" | "sealed" | "sealedCommand" | "sealedHomeNetwork"

/** The programs Nebrio can keep current, by the alphabet. */
export const KEPT_CURRENT: readonly KeptCurrent[] = ["claude_code", "codex", "copilot"]

/**
 * Two things a new server can't choose for itself and is told: where the projects are, and whether phones may come in
 * from the start. Where they may not, `phoneWayInOffBecause` says why, in the words of `contract/ts/storage.ts`.
 */
export interface SettingsDefaults {
  projectsFolder: string
  phoneWayIn: boolean
  phoneWayInOffBecause?: string
  withCodex?: boolean
}

const ONE_PLACE: SealedLimit = { kind: "up_to", count: 1 }

type Guarded = Omit<SettingsFile, PlainKey | "format" | "seal">

const GB = 1024 ** 3
/** What one may write until somebody chooses (PROTOCOL §11.20). */
export const FIRST_DISK_GB = 10
/** What one may take of a computer with `totalBytes` of memory until somebody chooses. A "16 GB" computer says a little less than that. */
export const firstMemoryGb = (totalBytes: number): number => (totalBytes >= 15 * GB ? 4 : 2)

/** A size as it may stand in the file. `null`: none this version understands. */
function sizeIn(v: unknown): RoomSize | null {
  const s = v as { kind?: unknown; gb?: unknown } | null | undefined
  if (s?.kind === "no_limit") return { kind: "no_limit" }
  return s?.kind === "up_to" && Number.isInteger(s.gb) && (s.gb as number) >= 1 && (s.gb as number) <= 1000 ? { kind: "up_to", gb: s.gb as number } : null
}

type BothSizes = RoomSettings & { disk: RoomSize; memory: RoomSize }

function roomIn(d: SettingsFile, memoryBytes: number): BothSizes {
  const r = d.isolatedRoom as { disk?: unknown; memory?: unknown } | undefined
  return { disk: sizeIn(r?.disk) ?? { kind: "up_to", gb: FIRST_DISK_GB }, memory: sizeIn(r?.memory) ?? { kind: "up_to", gb: firstMemoryGb(memoryBytes) } }
}

const guardedAtFirst = (): Guarded => ({
  sealed: { on: false },
  sealedHomeNetwork: { on: false },
  sealedCommand: { on: false },
  sealedLimit: { limit: { ...ONE_PLACE } },
  isolatedNote: { note: "not_told" },
  newestModel: { on: false },
})

function plainAtFirst(d: SettingsDefaults): PlainSettings {
  return {
    projectsFolder: d.projectsFolder,
    selfUpdate: true,
    phoneWayIn: d.phoneWayIn,
    ...(!d.phoneWayIn && d.phoneWayInOffBecause !== undefined ? { phoneWayInOffBecause: d.phoneWayInOffBecause } : {}),
    continueAfterSignIn: true,
    withCodex: d.withCodex ?? false,
  }
}

export function settingsAtFirst(d: SettingsDefaults): SettingsFile {
  return { format: 1, ...plainAtFirst(d), ...guardedAtFirst(), isolatedInternet: { on: false }, seal: "" }
}

function narrow(d: SettingsDefaults, found: SealedFound, read: Readonly<SettingsFile> | null): SettingsFile {
  const plain = read ? (Object.fromEntries(PLAIN.filter((k) => read[k] !== undefined).map((k) => [k, structuredClone(read[k])])) as PlainSettings) : plainAtFirst(d)
  if (!read && found !== "removed") Object.assign(plain, { phoneWayIn: false, phoneWayInOffBecause: OFF_BECAUSE_DAMAGED })
  return { format: 1, ...plain, ...guardedAtFirst(), agentsNoInternet: { on: true }, isolatedInternet: { on: false }, seal: "" }
}

const places = (l: SealedLimit): number => (l.kind === "no_limit" ? Infinity : l.count)
/** A kind of limit this version doesn't know counts as one place. */
const limitIn = (d: SettingsFile): SealedLimit => (d.sealedLimit.limit.kind === "up_to" || d.sealedLimit.limit.kind === "no_limit" ? d.sealedLimit.limit : ONE_PLACE)
/** How much an agent hears of isolated sessions. The contract's own list goes by the alphabet and says nothing of it. */
const TOLD: Record<IsolatedNote, number> = { not_told: 0, may_offer: 1, always: 2 }
/** A note this version doesn't know counts as none. */
const noteIn = (d: SettingsFile): IsolatedNote => (isolatedNotes.includes(d.isolatedNote.note) ? d.isolatedNote.note : "not_told")

/** Only beside `always`. Not said: `ask`. A word this version doesn't know counts as `off`, the narrower: there are none. */
function workflowsIn(d: SettingsFile): IsolatedWorkflows | null {
  if (noteIn(d) !== "always") return null
  const w = d.isolatedNote.workflows ?? "ask"
  return isolatedWorkflows.includes(w) ? w : "off"
}

export class SettingsStore extends OverFile<SealedStore<SettingsFile>> {
  static async open(folder: StateFolder, key: SealKey, defaults: SettingsDefaults): Promise<SettingsStore> {
    const store = await SealedStore.open<SettingsFile>(folder, key, {
      file: SETTINGS,
      shape: settingsShape,
      open: PLAIN,
      mark: SETTINGS_MARK,
      begin: () => settingsAtFirst(defaults),
      narrow: (found, read) => narrow(defaults, found, read),
      complete: (v) => {
        for (const [k, first] of Object.entries(guardedAtFirst())) (v as unknown as Record<string, unknown>)[k] ??= first
      },
      forgetDevice(d, deviceId) {
        const ended: string[] = []
        if (d.sealedLimit.limit.kind === "no_limit" && d.sealedLimit.byDevice === deviceId) {
          d.sealedLimit.limit = { ...ONE_PLACE }
          unsign(d.sealedLimit)
          ended.push("sealedLimit")
        }
        if (d.isolatedNote.note === "always" && d.isolatedNote.byDevice === deviceId) {
          d.isolatedNote.note = "may_offer"
          delete d.isolatedNote.workflows
          unsign(d.isolatedNote)
          ended.push("isolatedNote")
        }
        if (d.isolatedInternet?.on && d.isolatedInternet.byDevice === deviceId) {
          turn(d.isolatedInternet, false)
          ended.push("isolatedInternet")
        }
        for (const u of d.upkeep ?? []) {
          if (!u.on || u.byDevice !== deviceId) continue
          turn(u, false)
          ended.push(`upkeep:${u.program}`)
        }
        return ended
      },
      deviceIds: (v) => [v.sealedLimit.byDevice, v.isolatedNote.byDevice, v.isolatedInternet?.byDevice, ...(v.upkeep ?? []).map((u) => u.byDevice)].filter((d) => d !== undefined),
    })
    if (store.found !== "file" && store.get().phoneWayInOffBecause === OFF_BECAUSE_DAMAGED) {
      folder.notify({ kind: "settings_reset", why: store.found === "newer" ? "newer" : "damaged", ...(store.blocked ? { stays: true } : {}) })
    }
    const s = new SettingsStore(store)
    await s.#sayNoInternet()
    return s
  }

  /** Once after an update to a version with the switch. Where isolated sessions are off there is nothing to say: turning them on says it. */
  async #sayNoInternet(): Promise<void> {
    if (this.store.found !== "file" || this.get().isolatedInternet !== undefined) return
    if (this.get().sealed.on) this.store.folder.notify({ kind: "isolated_internet_new" })
    // Not written now: told again at the next start.
    await this.store.update((d) => void (d.isolatedInternet ??= { on: false })).catch(() => {})
  }

  /** The file as it is on disk (what a newer version wrote included): for the plain settings and for showing it. */
  get(): Readonly<SettingsFile> {
    return this.store.get()
  }

  // -------------------------------------------------------------------------------------------------------------------
  // The plain settings

  /**
   * Sets one plain setting. `already: true` when it was already so. `undefined` removes one that may be missing.
   * Turning the way in on clears why it was off.
   */
  set<K extends PlainKey>(key: K, value: SettingsFile[K]): Promise<{ already: boolean }> {
    if (!PLAIN.includes(key)) return Promise.reject(new Error(`${String(key)} is guarded`))
    return this.store.update((d) => {
      if (canonical(d[key]) === canonical(value)) return { already: true }
      if (value === undefined) delete d[key]
      else d[key] = structuredClone(value)
      if (key === "phoneWayIn" && value === true) delete d.phoneWayInOffBecause
      return { already: false }
    })
  }

  /** The folders beside the projects folder that have a yes (PROTOCOL §6.7). */
  allowedFolders(): readonly AllowedFolder[] {
    return this.get().allowedFolders ?? []
  }

  /** Keeps a yes. One for a wider folder says all that those within it said, and they go. */
  allowFolder(one: AllowedFolder): Promise<{ already: boolean }> {
    return this.store.update((d) => {
      const had = d.allowedFolders ?? []
      if (had.some((f) => holds(f.folder, one.folder))) return { already: true }
      d.allowedFolders = [...had.filter((f) => !holds(one.folder, f.folder)), { ...one }].sort((a, b) => (a.folder < b.folder ? -1 : 1))
      return { already: false }
    })
  }

  takeFolderBack(folder: string): Promise<{ already: boolean }> {
    return this.store.update((d) => {
      const left = (d.allowedFolders ?? []).filter((f) => f.folder !== folder)
      if (left.length === (d.allowedFolders ?? []).length) return { already: true }
      d.allowedFolders = left
      return { already: false }
    })
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What holds of the guarded ones

  isOn(which: GuardedSwitch): boolean {
    return this.get()[which].on
  }

  /** How many isolated sessions a command may have running. */
  limit(): SealedLimit {
    return limitIn(this.get())
  }

  /** What new sessions are told of isolated ones. */
  note(): IsolatedNote {
    return noteIn(this.get())
  }

  /** What an agent's own workflows do while the note is `always`; `null`: it isn't. */
  workflows(): IsolatedWorkflows | null {
    return workflowsIn(this.get())
  }

  agentsNoInternet(): boolean {
    return this.get().agentsNoInternet?.on ?? false
  }

  /** Whether isolated sessions may reach anything but their agent's maker. Missing, damaged, wrongly sealed or not understood: they may not. */
  isolatedInternet(): boolean {
    return this.get().isolatedInternet?.on === true
  }

  /** The two sizes for isolated sessions. One that is missing or not understood is the first one, by the memory there is now. */
  isolatedRoom(memoryBytes: number): BothSizes {
    return roomIn(this.get(), memoryBytes)
  }

  /** Whether `program` is updated by itself. */
  upkeep(program: KeptCurrent): boolean {
    return this.get().upkeep?.find((u) => u.program === program)?.on ?? false
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Changing them. Each resolves once it is on disk; a `StorageError` means that nothing was promised.

  #sign(entry: { byDevice?: string; at?: number }, by: ChangeBy): void {
    if (by === "command") delete entry.byDevice
    else entry.byDevice = by.deviceId
    entry.at = this.store.folder.clock.now()
  }

  #switch(entry: { on: boolean; byDevice?: string; at?: number }, on: boolean, by: ChangeBy): void {
    turn(entry, on)
    if (on) this.#sign(entry, by)
  }

  setSwitch(which: GuardedSwitch, on: boolean, by: ChangeBy): Promise<ChangeAnswer> {
    if (typeof on !== "boolean") return invalid()
    return this.store.change(by, (d) => {
      if (d[which].on === on) return { ok: true, already: true }
      if (on && by === "command") return { ok: false, why: "needs_device" }
      this.#switch(d[which], on, by)
      return { ok: true, already: false }
    })
  }

  /** `nebrio sealed off`: no isolated sessions, none with the home network, none by command, all three in one step. */
  isolatedOff(by: ChangeBy): Promise<ChangeAnswer> {
    return this.store.change(by, (d) => {
      const on = (["sealed", "sealedCommand", "sealedHomeNetwork"] as const).filter((k) => d[k].on)
      for (const k of on) this.#switch(d[k], false, by)
      return { ok: true, already: on.length === 0 }
    })
  }

  /** `up_to` one of the numbers there are, or `no_limit` (after the device's yes). */
  setLimit(limit: SealedLimit, by: ChangeBy): Promise<ChangeAnswer> {
    if (!(limit?.kind === "no_limit" || (limit?.kind === "up_to" && (SEALED_PLACES as readonly number[]).includes(limit.count)))) return invalid()
    return this.store.change(by, (d) => {
      const now = limitIn(d)
      if (places(now) === places(limit)) return { ok: true, already: true }
      if (by === "command" && places(limit) > places(now)) return { ok: false, why: "needs_device" }
      d.sealedLimit.limit = limit.kind === "no_limit" ? { kind: "no_limit" } : { kind: "up_to", count: limit.count }
      this.#sign(d.sealedLimit, by)
      return { ok: true, already: false }
    })
  }

  /**
   * What new sessions are told; `always` after the device's yes. The command can only take away. `workflows` only beside `always`:
   * left out it stays as it is, and at first it is `ask`; back from `off` to `ask` after the device's yes. Who said `always` stays
   * the one who said it when another device only changes `workflows`.
   */
  setNote(note: IsolatedNote, by: ChangeBy, workflows?: IsolatedWorkflows): Promise<ChangeAnswer> {
    if (!isolatedNotes.includes(note) || (workflows !== undefined && (note !== "always" || !isolatedWorkflows.includes(workflows)))) return invalid()
    return this.store.change(by, (d) => {
      const now = noteIn(d)
      if (now === note && (workflows === undefined || workflows === workflowsIn(d))) return { ok: true, already: true }
      if (by === "command" && TOLD[note] >= TOLD[now]) return { ok: false, why: "needs_device" }
      if (now !== note) {
        d.isolatedNote.note = note
        delete d.isolatedNote.workflows
        this.#sign(d.isolatedNote, by)
      }
      if (workflows !== undefined) d.isolatedNote.workflows = workflows
      return { ok: true, already: false }
    })
  }

  /** No internet for what agents start: a paired device's word both ways. */
  setAgentsNoInternet(on: boolean, by: ChangeBy): Promise<ChangeAnswer> {
    if (typeof on !== "boolean") return invalid()
    return this.store.change(by, (d) => {
      if ((d.agentsNoInternet?.on ?? false) === on) return { ok: true, already: true }
      if (by === "command") return { ok: false, why: "needs_device" }
      this.#switch((d.agentsNoInternet ??= { on }), on, by)
      return { ok: true, already: false }
    })
  }

  /** On after `isolated_internet_on` from a device, or the yes typed in the owner's own shell (`by` `command`: the caller made sure of that). */
  setIsolatedInternet(on: boolean, by: ChangeBy): Promise<ChangeAnswer> {
    if (typeof on !== "boolean") return invalid()
    return this.store.change(by, (d) => {
      if ((d.isolatedInternet?.on ?? false) === on) return { ok: true, already: true }
      this.#switch((d.isolatedInternet ??= { on }), on, by)
      return { ok: true, already: false }
    })
  }

  /** One of the two sizes; the other is written as it holds now. */
  setRoom(kind: "disk" | "memory", size: RoomSize, memoryBytes: number): Promise<{ already: boolean }> {
    const to = sizeIn(size)
    if (!to) return Promise.reject(new Error("no size"))
    return this.store.update((d) => {
      const now = roomIn(d, memoryBytes)
      if (canonical(now[kind]) === canonical(to)) return { already: true }
      d.isolatedRoom = { ...now, [kind]: to }
      return { already: false }
    })
  }

  /** Whether `program` is updated by itself; on after the device's yes. */
  setUpkeep(program: KeptCurrent, on: boolean, by: ChangeBy): Promise<ChangeAnswer> {
    if (typeof on !== "boolean" || !KEPT_CURRENT.includes(program)) return invalid()
    return this.store.change(by, (d) => {
      let u = d.upkeep?.find((x) => x.program === program)
      if ((u?.on ?? false) === on) return { ok: true, already: true }
      if (on && by === "command") return { ok: false, why: "needs_device" }
      if (!u) {
        u = { program, on }
        d.upkeep = [...(d.upkeep ?? []), u].sort((a, b) => (a.program < b.program ? -1 : 1))
      }
      this.#switch(u, on, by)
      return { ok: true, already: false }
    })
  }
}

const holds = (folder: string, p: string): boolean => p === folder || p.startsWith(`${folder}/`)

/** On or off; off has no device and no moment. */
function turn(entry: { on: boolean; byDevice?: string; at?: number }, on: boolean): void {
  entry.on = on
  unsign(entry)
}

/** Nobody's choice any more: as the program would have it. */
function unsign(entry: { byDevice?: string; at?: number }): void {
  delete entry.byDevice
  delete entry.at
}

const invalid = (): Promise<ChangeAnswer> => Promise.resolve({ ok: false, why: "invalid" })
